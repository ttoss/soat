---
description: "naturali engine's AWS-inspired IAM engine for authentication and fine-grained authorization with Effect, Action, Resource, and Condition policy statements."
---

# IAM

Authentication, identity, and fine-grained authorization: an AWS IAM-inspired policy engine with `Effect`, `Action`, `Resource`, and `Condition` statements.

## Overview

Every request is authenticated via JWT (users) or an API key, and authorized entirely through attached **policy documents**; there is no separate project membership gate.

- **Users** — identity, roles, JWT ([Users](#users))
- **Policy Documents** — permission rules every [carrier](#grant-and-caps) names ([Policies](./policies.md))
- **Policy Engine** — allow/deny resolution at request time
- **Authorization Model** — policy resolution per caller type ([Authorization Model](#authorization-model))

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Permissions in Practice - Step 4 (Create policies)](/docs/tutorials/permissions#step-4--create-policies)
- [Permissions in Practice - Step 6 (Create API keys)](/docs/tutorials/permissions#step-6--create-api-keys)
- [Permissions in Practice - Step 7 (Verify permissions)](/docs/tutorials/permissions#step-7--verify-permissions)

## Authentication

Every method sends `Authorization: Bearer <token>`.

Every token the server signs states its kind, and each endpoint accepts only its own kinds: a bearer on the REST API and on `/mcp` is a login, OAuth or [IAM token](#iam-tokens), or an [actor access token](#actor-access-tokens); a file download token and an ingestion-callback token are accepted only by the one route they were issued for. Any other token is `401`.

### JWT (Users)

[`POST /api/v1/users/login`](/docs/api/users/login-user) with username and password returns a signed JWT carrying the user's public ID and role. An admin holds the unrestricted grant; a regular user holds its attached [policies](./policies.md) (see [Grant and caps](#grant-and-caps)).

### API Keys

Keys are prefixed `sk_` with a `key_` public ID, always scoped to a single project via `project_id`, optionally with their own policies. With key policies, **intersection semantics** apply: the owning user's policies _and_ the key's must both allow the action, so a key never exceeds its owner. See [API Keys](./api-keys.md) and [Permissions in Practice - Step 7 (Verify permissions)](/docs/tutorials/permissions#step-7--verify-permissions).

### Actor Access Tokens

An [actor token](./actor-tokens.md)'s access token authenticates a request as its [actor](./actors.md), principal `{ "type": "actor", "id": "actor_…" }`, hard-locked to the actor's project. Its grant is its actor token's [`policy_ids`](./actor-tokens.md#the-token-grant), capped by the project's [`actor_policy_ids`](./projects.md#project-actor-cap), both with `${iam:ActorId}` bound to the actor. It is verified against the actor's project issuer: a token another project issued, an expired one, or one whose actor or actor token is gone is `401`. The request serves the actor, so it reaches only that actor's sessions, conversations, memories and playbook cases (see [Actor tokens](./actor-tokens.md#calling-the-api-as-the-actor)).

### IAM Tokens

An API key scoped to a project issues a short-lived token that acts as the key, for a caller the key serves: held to a narrower policy, naming whom it acts for, or both. [`POST /api/v1/iam/tokens`](/docs/api/iam/create-iam-token) needs `iam:CreateToken`:

```json
{
  "policy": {
    "statement": [
      { "effect": "Allow", "action": ["agents:CreateAgentGeneration"] }
    ]
  },
  "principal": { "type": "service", "id": "billing-sync" },
  "ttl_seconds": 300
}
```

It answers `201 { "token", "jti", "expires_at" }`; `jti` is the id the audit log records. A denial by the bound names `principal` in `meta.denied_by` and the message (`denied_by: { "type": "service", "id": "billing-sync" }`), or the token, `iam_token` with its `jti`, when it was minted with none.

- The bound is `policy`, an inline document, or `policy_ids`, policies of the key's project or global ones; at most one. An invalid document or an unknown id is `400 IAM_TOKEN_POLICY_INVALID`.
- A bound is optional when the token names a `principal`: such a token holds the key's grant uncapped and only names its caller. A token with neither a bound nor a `principal` is `400 VALIDATION_FAILED`.
- `ttl_seconds` runs from 30 to 900 (default 300). An expired token is `401`.
- Every request is checked against the key's grant **as it stands at that request** ∩ the bound: an `Allow` beyond the key grants nothing, and a permission removed from the key, or the key deleted, leaves every live token too.
- Work the token starts keeps the bound after the token expires: a generation (its tool calls, approvals and `tool-outputs` continuations), a session turn, a task dispatch, an orchestration run, a playbook version and a manual trigger fire. `policy_ids` are re-read by id; an inline `policy` is kept as a snapshot.
- Only an API key scoped to a project issues one, or an [organization key](./organizations.md#organization-keys) naming `project_id`, a project of its organization: the token acts in that one project. A user login, an unscoped key, a project-scoped token (OAuth or IAM) and a request carrying `On-Behalf-Of` get `403 IAM_TOKEN_ISSUER_NOT_ALLOWED`. A token never creates an API key (`403 CREDENTIAL_NARROWED`).
- Records name the issuing key as the principal; `principal` is opaque, grants nothing, and is recorded with the token's `jti` under `detail.iam_token` on every [audit log](./audit-log.md) entry the token makes, and as [`acts_for`](./audit-log.md#acting-for-a-principal) on every record naming who acted that the token writes.
- An `mcp` tool called on the token, or by work it starts, carries the bound and `principal` encrypted in its [assertion](./tools.md#tool-assertions), and, when the tool sets [`mcp.forward_principal`](./tools.md#tool-assertions), `principal` signed in the clear as its `acts_for` claim; a tool server calling back with that assertion in [`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call) is capped by them, and the records it writes serve `principal` as [`acts_for`](./audit-log.md#acting-for-a-principal).
- A request on the token may itself carry [`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call) of a call made in the token's project: it is held to the token's bound ∩ the assertion's authority, and so is work it starts.

### Pinning a `tool_context` layer

A token may carry `tool_context`, a layer of keys its issuer pins for everything the token does:

```json
{
  "policy": {
    "statement": [
      { "effect": "Allow", "action": ["agents:*", "tools:CallTool"] }
    ]
  },
  "tool_context": { "tenant_id": "acct_42" }
}
```

- On every tool call the token makes, and every call its work starts (a generation's tool calls, nested `builtin` calls, a `call-tool` relay, a manual trigger fire), a caller key the layer names is dropped in any casing and the layer's value is sent instead. A model or caller writing `tenant_id` gets the layer's value.
- A tool server calling back with the [assertion](./tools.md#tool-assertions) of a call the token or its work made, in [`On-Behalf-Of`](./tools.md#writing-on-behalf-of-a-tool-call), carries the layer too, stamped over its own credential's: its tool calls and the work it starts send the layer's value. A scheduled trigger firing carries no layer.
- The stamp happens where the call enters the tool, after [admission](#admission): admission sees the caller's own `tool_context`.
- Keys follow the [`tool_context` key grammar](./tools.md); a server identity key (`session_id`, `actor_id`, `actor_external_id`, `calling_project_id`) is `400 INVALID_TOOL_CONTEXT_KEY`.
- A deployment may reserve a key prefix to token layers (`NATURALI_ENGINE_RESERVED_TOOL_CONTEXT_PREFIX`, see [Configuration](#configuration)). A key under it, in any casing, is `400 INVALID_TOOL_CONTEXT_KEY` on every request that carries a `tool_context` (a generation, a session message, an approval, a trigger firing, a write that stores one, and the same requests made by a `builtin` tool), and in a formation template at validate, plan and deploy, at any depth (a loop node's `item_tool_context`). A direct tool call's `tool_context` is the exception: the key is dropped there, and the token's layer stamped over it. A token layer may carry one only when the issuing key's grant allows `iam:PinReservedToolContext` on `srn:project/<project_id>/iam_token`, else `400 INVALID_TOOL_CONTEXT_KEY`.

### Revoking a principal

Work stores the `principal` it acts for. When the caller's own principal goes away (its user deleted, its key revoked), [`POST /api/v1/iam/principal-revocations`](/docs/api/iam/revoke-iam-principal) revokes it in the project as of that moment; it needs `iam:RevokePrincipal` on `srn:project/<project_id>/iam_principal`:

```json
{ "principal": { "type": "service", "id": "billing-sync" } }
```

It answers `204`, also for a principal already revoked. `project_id` defaults to the credential's project. Every work acting for that principal in the project (a generation and its `tool-outputs` resumes, a session turn, a task dispatch, an orchestration run, a manual trigger firing) that was started on a credential issued at or before the revocation resolves no caller: its next step fails `WORK_AUTHORITY_MISSING`, whoever resumes it. Work for another principal on the same key runs.

- The credential's issue time decides, not when the work was stored: a token minted before the revocation and still live starts no work that runs. Work whose issue time is unknown stays revoked.
- Work started on a credential issued after the revocation runs, so a principal that comes back acts again.
- Revoking again moves the date forward. Nothing un-revokes: work stopped stays stopped.

## Policy Documents

A policy document is a JSON object of statements:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["documents:GetDocument", "documents:ListDocuments"],
      "resource": ["srn:project/proj_ABC/document/doc_XYZ"]
    },
    {
      "effect": "Deny",
      "action": ["secrets:*"],
      "resource": ["srn:project/proj_ABC/secret/sec_PROD_KEY"]
    }
  ]
}
```

### Statement

| Field       | Type       | Required | Description                                                                                    |
| ----------- | ---------- | -------- | ---------------------------------------------------------------------------------------------- |
| `effect`    | `string`   | Yes      | `"Allow"` or `"Deny"`                                                                          |
| `action`    | `string[]` | Yes      | Actions this statement applies to (supports wildcards)                                         |
| `resource`  | `string[]` | No       | SRNs this statement applies to (default: `["*"]`)                                              |
| `condition` | `object`   | No       | Conditions that must be true for the statement to apply                                        |
| `denial`    | `object`   | No       | On a `Deny`: the code and message a refusal it decides answers ([Denial codes](#denial-codes)) |

A policy write refuses a document with `400 VALIDATION_FAILED` (an IAM token's inline `policy`, with `400 IAM_TOKEN_POLICY_INVALID`) when it carries a key other than `statement`, a statement field of the wrong shape, an action the deployment does not enforce, a pattern naming a type no registration declares, a condition key nothing supplies, a non-string condition value, or a `denial.code` the deployment does not declare. An IAM token's inline bound and an `On-Behalf-Of` assertion's policy sets are held to the same rules each time they are read: one naming what the deployment no longer declares is refused.

Documents are managed globally via [Policies](./policies.md) and attached to users or API keys. Worked example: [Permissions in Practice - Step 4 (Create policies)](/docs/tutorials/permissions#step-4--create-policies).

## naturali engine Resource Names (SRNs)

Every addressable entity has an SRN, its containment chain from the top:

```
srn   = "srn:" step *("/" step)
step  = type "/" id            ; the last step may be a type alone, and
                               ; its parent's id "*" (every parent)
alias = "srn:project/" pid "/path" 1*("/" segment)
```

A type alone as the last step names the collection (create, list) or a singleton. A path-addressed resource (a file, a document) also has a path alias: its stored path under `path`, each segment percent-encoded.

| SRN                                     | Description                        |
| --------------------------------------- | ---------------------------------- |
| `srn:project/proj_ABC`                  | A project, and everything in it    |
| `srn:project/proj_ABC/document/doc_XYZ` | A specific document                |
| `srn:project/proj_ABC/document`         | All documents in a project         |
| `srn:project/proj_ABC/path/reports`     | Everything stored under `/reports` |
| `srn:organization/org_ABC/api_key`      | An organization's API keys         |

A formation names a resource it declares with `{ "srn": "LogicalId" }` ([SRN Expressions](./formations.md#srn-expressions)).

### The `srn` field

Every resource response, a read and each row of a list, carries the resource's identity name in a read-only `srn`: a policy `resource` naming that value reaches the resource and everything under it. It is never the path alias, and every caller reads the same value:

| Resource                    | `srn`                                                                     |
| --------------------------- | ------------------------------------------------------------------------- |
| An agent                    | `srn:project/proj_ABC/agent/agent_1`                                      |
| An eval run (a child)       | `srn:project/proj_ABC/eval/eval_1/eval_run/evrun_1`                       |
| A file (path-addressed)     | `srn:project/proj_ABC/file/file_1`                                        |
| A key, under its binding    | `srn:organization/org_ABC/api_key/key_1`, `srn:user/user_1/api_key/key_2` |
| A share, read by a grantee  | `srn:project/<grantee>/received_share/shr_1`                              |
| A shared tool, by a grantee | the publisher's `srn:project/proj_ABC/tool/tool_1`                        |

A body naming `srn` is refused with `400 VALIDATION_FAILED`, like any field the request does not take.

### Project Segment and Policy Scoping

The `<project_id>` segment is the primary project restriction. A [project policy](./policies.md#project-and-global-policies) may name only its own project, and an `Allow` there without `resource` grants every resource of that project; a global policy may name any:

- `resource: ["*"]` — all resources in **all projects**
- `resource: ["srn:project/proj_ABC"]` — `proj_ABC` only
- `resource: ["srn:project/*/document"]` — all documents across all projects
- `resource: ["srn:project/proj_AB*/document"]` — documents in every project whose id matches the glob (`*`, `?`), in a list without `project_id` too

:::tip
Grant a **user** (JWT) a project with `resource: ["srn:project/proj_ABC"]`. API keys are scoped via `project_id` (see [API Keys](./api-keys.md#project-scoping)).
:::

### Resource Types

| Resource Type    | Public ID Prefix | Module          |
| ---------------- | ---------------- | --------------- |
| `document`       | `doc_`           | Documents       |
| `file`           | `file_`          | Files           |
| `actor`          | `actor_`         | Actors          |
| `conversation`   | `conv_`          | Conversations   |
| `project`        | `proj_`          | Projects        |
| `policy`         | `pol_`           | Policies        |
| `api_key`        | `key_`           | API Keys        |
| `agent`          | `agent_`         | Agents          |
| `session`        | `sess_`          | Sessions        |
| `memory_store`   | `mstore_`        | Memories        |
| `tool`           | `tool_`          | Tools           |
| `guardrail`      | `guard_`         | Guardrails      |
| `orchestration`  | `orch_`          | Orchestrations  |
| `dataset`        | `dset_`          | Evaluations     |
| `eval`           | `eval_`          | Evaluations     |
| `decider`        | `dcd_`           | Deciders        |
| `decision`       | `dec_`           | Deciders        |
| `generation`     | `gen_`           | Generations     |
| `trace`          | `trace_`         | Traces          |
| `chain`          | `chain_`         | Chains          |
| `quota`          | `quota_`         | Quotas          |
| `model_route`    | `route_`         | Model Routes    |
| `ingestion_rule` | `igr_`           | Ingestion Rules |
| `audit`          | `audit_`         | Audit Log       |
| `usage`          | `uthr_`          | Usage           |
| `share`          | `shr_`           | Shares          |

A child resource is named under its parent, so a grant or `Deny` on the parent reaches its children:

| Child type          | Parent          | Example                                                                  |
| ------------------- | --------------- | ------------------------------------------------------------------------ |
| `task`              | `workflow`      | `srn:project/proj_ABC/workflow/wf_1/task/task_1`                         |
| `orchestration_run` | `orchestration` | `srn:project/proj_ABC/orchestration/orch_1/orchestration_run/orch_run_1` |
| `eval_run`          | `eval`          | `srn:project/proj_ABC/eval/eval_1/eval_run/evrun_1`                      |
| `dataset_item`      | `dataset`       | `srn:project/proj_ABC/dataset/dset_1/dataset_item/dsit_1`                |
| `trigger_firing`    | `trigger`       | `srn:project/proj_ABC/trigger/trg_1/trigger_firing/trg_fire_1`           |
| `playbook_case`     | `playbook`      | `srn:project/proj_ABC/playbook/pbk_1/playbook_case/pbk_case_1`           |
| `session`           | `agent`         | `srn:project/proj_ABC/agent/agent_1/session/sess_1`                      |

- A list of one parent's children, or a create in it, is checked on that parent's collection: `srn:project/proj_ABC/workflow/wf_1/task`.
- A list across parents ([`GET /api/v1/tasks`](/docs/api/tasks/list-tasks) without `workflow_id`) is checked on the collection of every parent, `*` as the parent id: `srn:project/proj_ABC/workflow/*/task`. `srn:project/proj_ABC/workflow/*/task` and `srn:project/proj_ABC/workflow` reach it; a grant on one workflow does not.
- A list shows only the rows evaluation allows on each row's name: a `Deny` on `srn:project/proj_ABC/workflow/wf_2` drops that workflow's tasks from a list across workflows. Across parents, a pattern with `**` before the parent id is not narrowed per parent: as an `Allow` it shows none of the rows it names, as a `Deny` it hides every row.
- A task's dependencies and dependents show only the edges whose other task the caller may read (`tasks:GetTask`).

### Price books

Each scope holds one price book, id `default`: the global book `srn:price_book/default` and each project's `srn:project/<project_id>/price_book/default`. A `price` sits in its book or under its AI provider:

| A price row                | SRN                                                                      |
| -------------------------- | ------------------------------------------------------------------------ |
| Global                     | `srn:price_book/default/price/<price_id>`                                |
| A project's own            | `srn:project/<project_id>/price_book/default/price/<price_id>`           |
| One AI provider's override | `srn:project/<project_id>/ai_provider/<ai_provider_id>/price/<price_id>` |

A policy on a book reaches its prices and no other book's; a project policy reaches its own book. The project price routes and a formation `price` check `projects:GetProjectPrices` / `projects:ManageProjectPrices` on the project's book, the global ones `usage:ManagePriceBook` on `srn:price_book/default`, and a provider's on the provider. See [Usage - Pricing](./usage.md#pricing).

## Actions

Actions follow `module:Operation`. Full list: [Permissions Reference](../permissions.md).

### Action Surface Mapping

Every action maps to one operation reachable through every client surface, e.g. `actors:CreateActor`:

| Surface           | Convention                               | Example                                                |
| ----------------- | ---------------------------------------- | ------------------------------------------------------ |
| **Permission**    | `module:OperationName`                   | `actors:CreateActor`                                   |
| **REST endpoint** | `METHOD /api/v1/...`                     | [`POST /api/v1/actors`](/docs/api/actors/create-actor) |
| **MCP tool**      | kebab-case operation name                | `create-actor`                                         |
| **CLI command**   | `naturali-engine <kebab-case>`           | `naturali-engine create-actor`                         |
| **SDK method**    | `naturali-engine.<module>.<camelCase>()` | `naturaliEngine.actors.createActor()`                  |

A caller may invoke an operation iff the resolved policy grants the action, on any surface.

### Wildcards

- `*` — matches all actions across all modules
- `module:*` — matches all actions in a specific module (e.g., `documents:*`)

### Deployment-registered Actions

A deployment fronting naturali engine with routes of its own registers their actions and resource types in the file `IAM_REGISTRATIONS_CONFIG` names (see [Configuration](#configuration)). Policies may then name them like built-in ones (`channels:GetChannel`, `channels:*`, `srn:project/<project_id>/channel/<id>`), and the deployment asks the engine before serving its own route with [`POST /api/v1/iam/check`](/docs/api/iam/check-iam-permission):

```json
{
  "action": "channels:GetChannel",
  "resource": "srn:project/proj_V1StGXR8Z5jdHi6B/channel/ch_1",
  "context": { "tags": { "team": "red" } }
}
```

Every type a module names is an SRN type: a built-in one (`model`), or one the file declares in `types`, each with the types it sits under (`parents`, `null` for the top level), its `cardinality` (`collection`, the default, `singleton` or `collection_only`) and whether it carries tags (`tagged`, default `false`). A declared type joins the one SRN registry: names of it parse and are checked like a built-in type's.

A module may also register organization actions in `organization_actions`, each with the [organization](./organizations.md#registered-organization-actions) types it is checked on, `*` for the whole organization. A module declares `actions` (with `resource_types`), `organization_actions`, or both:

```json
{
  "types": [{ "type": "top_up", "parents": ["organization"] }],
  "modules": [
    {
      "module": "billing",
      "organization_actions": [
        { "action": "billing:TopUp", "resource_types": ["top_up"] },
        { "action": "billing:GetPlan", "resource_types": ["*"] }
      ]
    }
  ]
}
```

- The boot fails on a module named like a built-in one (`organizations`, `agents`), an action of another module or declared twice, a type that is neither built in nor declared in `types`, an organization type a built-in organization action is checked on (`api_key`, `statement`) or that another module registered.
- The boot fails on a `types` entry naming a built-in type (`agent`) or one declared twice, a name outside the SRN type grammar (`[a-z][a-z0-9_]*`, so never `channelRoute`), a parent that is no type, or a field other than `type`, `parents`, `cardinality` and `tagged`.
- A policy naming an action no module registered and no built-in module serves is `400`.

- The answer is `200 { "allowed": true | false }`, never `403`: the caller's own policies (owner, key or OAuth boundary, project scope), evaluated as for a built-in route.
- `action` must be a registered `module:Operation` or a built-in action (`agents:DeleteAgent`); an unknown action or a wildcard is `400 VALIDATION_FAILED`.
- The SRN's type must be one the action's module registered, or for a built-in action one its module's routes check it on (`agent` or `session` for `agents:*`); any other type is `400 VALIDATION_FAILED`. Each operation's spec names the type its route checks its action on in `x-iam-resource-type` (`agents:SendSessionMessage` → `session`), beside `x-iam-action`. A route that also checks the action on other types, each needed for the whole answer, lists them in `x-iam-also-checked-on`, each with the parameter that names the resources it is checked on (`pinned_by`; absent is any): `knowledge:SearchKnowledge` on `document`, then `memory`, whose denial leaves the memory half out. `projects:*` is checked on the whole project, `srn:project/<project_id>`, as the project's own routes check it; `users:*` is an admin gate, not a policy, so it is always `400`. A type alone as the last step names the collection, for a create or a list. Every step must be a registered type under a parent the registry places it under (`srn:project/<project_id>/agent/<id>/channel/<id>` is `400 VALIDATION_FAILED` when `channel` sits under `project`). The project and resource are not looked up.
- `context.keys` holds the [action keys](#action-keys) the check supplies (`{ "tasks:Transition": "start" }`), each one `action` declares, with a string value; any other is `400 VALIDATION_FAILED`. An omitted key is absent.
- `context.tags` holds one bag per tagged node of the name, root first (`srn:project/<project_id>/memory_store/<id>/memory/<id>` takes two: the store's, then the memory's), and each node's evaluation must allow: a tag `Deny` on a memory store hides its memories. A type the deployment declares with `tagged: true` carries tags. Any other count is `400 VALIDATION_FAILED`; omitted, every node is untagged. `iam:ResourceType` is the leaf's type.
- An [organization action](./organizations.md#organization-actions), built-in or registered, is checked on a name in its organization, `srn:organization/<organization_id>/<type>[/<id>]` or the whole organization `srn:organization/<organization_id>`, and nowhere else. A credential pinned to a project is never allowed one.
- A check is not an action, so it writes no [audit log](./audit-log.md) entry.

### The writer rule

A resource that acts after the write that made it does no more than whoever writes it. Every create and every edit of an agent, trigger, webhook, user, [organization](./organizations.md), API key, orchestration, share, decider, eval, guardrail, ingestion rule, memory rule, playbook version, tool or [registered formation resource](./formations.md#what-a-write-performs) is checked against the resource as the write leaves it, whichever fields the request names:

| The resource         | The writer must hold                                                                                                                                                                              | Refusal                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| carries `policy_ids` | every grant of each policy, where the resource acts (an API key is instead capped by its owner, see [API keys](./api-keys.md))                                                                    | `403 POLICY_GRANT_NOT_HELD` |
| starts a target      | the target's start action: `agents:CreateAgentGeneration`, `tools:CallTool`, `deciders:CreateDecision`, `tasks:CreateTask`, `orchestrations:StartRun`, `evaluations:RunEval`                      | `403 ACTION_NOT_HELD`       |
| shares a resource    | each share-link action of its type on the shared resource                                                                                                                                         | `403 ACTION_NOT_HELD`       |
| calls actions        | each action calling it performs: a [`builtin` tool](./tools.md#who-may-write-a-tool)'s, or what a [registered MCP server](#registered-mcp-servers) declares for each of an `mcp` tool's `actions` | `403 ACTION_NOT_HELD`       |
| sends a secret       | `secrets:UseSecret` on it                                                                                                                                                                         | `403 FORBIDDEN`             |

An `ACTION_NOT_HELD` refused by a `Deny` carrying a [`denial`](#denial-codes) answers that denial instead. A version restore or a release is an edit. A deployment's own resource deployed through a formation is checked by the runtime from its registration (`writer`, see [Formations](./formations.md#what-a-write-performs)); written through the deployment's own routes, the deployment asks the same of its writer with [`POST /api/v1/iam/check`](/docs/api/iam/check-iam-permission), from the same declaration.

### Registered MCP servers

A deployment serving an MCP server of its own declares, beside its modules, what each of its tools performs (`mcp_tools`, see [Configuration](#configuration)). An `mcp` tool whose `mcp.url` is such a server (compared without a trailing slash) must list its `actions`, each a tool the server declares, else `400 VALIDATION_FAILED`; its writer must hold every action they declare, on the declared type, else `403 ACTION_NOT_HELD`. Each declared action must be one `iam/check` answers on that type, or the boot fails.

### Registered events

A deployment publishing events of its own into projects registers them in `events` (see [Configuration](#configuration)), so [event triggers](./triggers.md#event-triggers) and [webhooks](./webhooks.md) hear them as they hear a platform event:

```json
{
  "events": [
    {
      "resource_type": "repository",
      "read_action": "repositories:GetRepository",
      "events": [
        {
          "event": "repositories.pull_request_merged",
          "description": "A pull request was merged."
        }
      ]
    }
  ]
}
```

- `resource_type` is an SRN type a project holds directly (`srn:project/<project_id>/<type>/<id>`), built in or declared in `types`, or a built-in child type events are named under its parent: `session` (`srn:project/<project_id>/agent/<agent_id>/session/<id>`), `task` under `workflow`, `memory` under `memory_store`, `orchestration_run` under `orchestration`, `eval_run` under `eval`. `read_action` is an action checked on it. A subscriber receives the event only when its `policy_ids` allow `read_action` on the event's resource, so one reading `srn:project/<project_id>/agent/<agent_id>/session/*` hears that agent's session events and no other agent's.
- Each `event` is `<namespace>.<verb>`. It may share a platform namespace (`conversations.started`), never a platform event's name.
- The boot fails on any other type or action, a name outside the grammar, a platform event's name or a name registered twice.
- The deployment's operator publishes each occurrence with [`POST /api/v1/projects/{project_id}/events`](/docs/api/projects/publish-project-event), naming the event, the resource's id, its `data` and, for a child type, its parent's id as `parent_id` (missing on a child type, or sent on a project type, is `400 VALIDATION_FAILED`). Any other credential is `403`; an event the file does not register is `400 EVENT_NOT_REGISTERED`. Registered events are not in the platform's [event catalog](../webhook-events.md).

### The builtin catalog

A deployment declares which actions a [`builtin` tool](./tools.md#builtin) may name (`builtin_actions`, see [Configuration](#configuration)):

- **`allow`**: the native actions offered. Absent offers every one; a name that is not a native action fails the boot. Naming any other native action in a `builtin` tool's `actions` is `400 VALIDATION_FAILED`, over REST, inline on an agent and in a formation.
- **`add`**: actions the deployment serves itself, on one MCP server: `url` and `tools`, shaped like an `mcp_tools` entry (each name → the actions calling it performs). A name that is also a native action fails the boot, and so does `add` without [`TOOL_ASSERTION_PRIVATE_KEY`](./tools.md#tool-assertions): an added action reaches its server only with the signed assertion.

An added action is named in `actions` like a native one; its writer must hold every action it declares, else `403 ACTION_NOT_HELD`.

### Admission

A deployment that gates runtime writes for its own reasons (a plan limit, a cap) registers an admission service (`admission`, see [Configuration](#configuration)) and the runtime writes it is asked about. Before a declared write executes, after its authorization allowed it, the runtime `POST`s the service a signed question (`X-Naturali-Engine-Signature`, the [webhook scheme](./webhooks.md)):

```json
{
  "action": "triggers:CreateTrigger",
  "project_id": "proj_...",
  "resource_type": "trigger",
  "resource_id": null,
  "resource_chain": [
    { "type": "project", "id": "proj_..." },
    { "type": "trigger" }
  ],
  "body": { "name": "nightly", "type": "schedule", "cron": "0 3 * * *" },
  "principal": { "type": "user", "id": "user_..." }
}
```

`project_id` is the project the write lands in: the one the request names, else a project-scoped credential's own. `resource_chain` is the SRN the write was authorized on, step by step from the top (`null` when it named none, or a path), and `resource_id` its last id: the resource an edit targets (`null` on a create); `body` is the write as it will be applied: the request body, or a formation resource's properties once resolved.

`principal.type` is one of `user`, `api_key`, `actor`, `trigger`, `eval`, `decider`, `ingestion_rule`, `memory_rule`, `playbook_version` (`ActingPrincipalType`). The question is the `AdmissionRequest` schema and a refusal's body the `AdmissionRefusal` schema, both in the spec `GET /api/v1/openapi.json` serves (source: `admission.yaml`).

- A `2xx` admits the write.
- A `4xx` with `{ "error": { "code", "message", "hint"?, "meta"? } }` refuses it: the caller receives that status, `code`, `message`, `hint` and `meta` as sent (without a `hint`, the `ADMISSION_REFUSED` one), and a `docs_url` anchoring that `code`, on every write the service can be asked about (each documents it as its `4XX` response). `code` is any identifier matching `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, so a service's own lowercase codes pass unchanged.
- Anything else (unreachable, timed out, `5xx`, a refusal outside that shape) refuses it with `502 ADMISSION_UNAVAILABLE`. An unanswered question is never a pass.

It is asked where the write is decided, so every way in is covered: a REST call, a `builtin` tool call (which runs through the same stack, see [Tools](./tools.md#builtin)) and a formation's create or update ([Formations](./formations.md#admission)). A start is a declared action like any other (`agents:CreateAgentGeneration`, `orchestrations:StartRun`, `triggers:FireTrigger`, `tools:CallTool`): asked before a streamed answer opens. A read and an undeclared action never call it. Admission only refuses: it cannot allow what authorization refused.

#### Steps of internal work

Each step work takes on its own is asked too, after the check that authorizes it: a generation (`agents:CreateAgentGeneration`, or `agents:SendSessionMessage` in a session), a tool call (`tools:CallTool`) and a start (`orchestrations:StartRun`, `evaluations:RunEval`, `deciders:CreateDecision`, `tasks:CreateTask`), whether a trigger firing, an orchestration node, a task's automation, a playbook node, an eval item or a generation's own tool call takes it. The question carries `body: null` and names the principal the work acts as. A step the request itself was asked about ([`POST /api/v1/agents/{agent_id}/generate`](/docs/api/agents/create-agent-generation) and the turn it starts) is not asked again.

A refused step stops what took it:

| Work                   | On a refusal                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Trigger firing         | Recorded `failed` with the refusal as `error`; nothing generates                                                  |
| Orchestration run      | Parks on the operator pause (`awaiting_input`, `required_action.type: paused`), `pause_reason` naming the refusal |
| Task automation        | The task pauses, `pause_reason` naming the refusal; `automation_status: paused`                                   |
| Playbook case          | The case pauses; the node's execution stays `queued` with the refusal as `error`                                  |
| Eval run               | Fails with the refusal as `error`; its other items do not run                                                     |
| Generation's tool call | The call's result carries the refusal, as for any failed call                                                     |

Resuming is the caller's, through the work's own resume route ([`POST /api/v1/orchestration-runs/{orchestration_run_id}/resume`](/docs/api/orchestrations/resume-orchestration-run), [`POST /api/v1/tasks/{task_id}/resume`](/docs/api/tasks/resume-task), [`POST /api/v1/playbook-cases/{case_id}/resume`](/docs/api/playbooks/resume-playbook-case)): the step is asked again when it runs.

A step's ask left unanswered is refused with `ADMISSION_UNAVAILABLE`, unless the registration sets `on_unavailable: "allow"`, which passes it. REST calls, `builtin` calls and formations are refused whatever `on_unavailable` says.

#### Embedding writes

A write that embeds what it stores asks `embeddings:CreateEmbeddings` once, before it writes or embeds anything, however many chunks it embeds: a document create, a content or chunking update, an ingest or re-ingest (asked when it is enqueued; a converter's callback finishes under that ask), a conversation message in a conversation that embeds its turns, a memory write that embeds new text, a `retrieval` change that embeds a conversation's backlog, [`POST /api/v1/embeddings`](/docs/api/embeddings/create-embeddings) and an eval's `embedding_similarity` scorer. The question names the principal the write acts as: the caller, or the authority of the work making it. A refused write raises the refusal and stores nothing; it is never stored unembedded. A write with no principal to name is refused with `WORK_AUTHORITY_MISSING` while the action is declared. A refused eval scorer fails its run, as a refused step does.

## Conditions

Conditions add attribute-based constraints: an operator mapped to key-value pairs that must all hold.

```json
{
  "condition": {
    "StringEquals": {
      "iam:ResourceTag/environment": "production"
    },
    "StringLike": {
      "iam:ResourceTag/team": "engineering-*"
    }
  }
}
```

### Condition Operators

| Operator          | Description                   |
| ----------------- | ----------------------------- |
| `StringEquals`    | Exact string match            |
| `StringNotEquals` | Negated exact match           |
| `StringLike`      | Glob pattern match (`*`, `?`) |

An **absent** key satisfies `StringNotEquals` and fails `StringEquals`: a resource carrying no `team` tag is not `team: finance`, so a `StringNotEquals` rule on that tag leaves it visible. The same holds whether the condition decides one resource or is compiled into a listing.

### Condition Keys

| Key                     | Source        | Description                             |
| ----------------------- | ------------- | --------------------------------------- |
| `iam:ResourceTag/<key>` | Resource tags | Tag value on the target resource        |
| `iam:RequestTag/<key>`  | Request tags  | Tag value the request writes            |
| `iam:ResourceType`      | Request       | The type of the resource being accessed |

With the [action keys](#action-keys), these are the only keys a `condition` may name. Any other key — a typo like `iam:ResourceTags/env`, a different case like `iam:resourcetype`, or a key for a source the platform does not supply — is rejected with `400 VALIDATION_FAILED` when the policy is written, and the error names the key.

The check exists because an unknown key is never present in the evaluation context, so the statement carrying it can never match: an `Allow` silently stops granting, and a `Deny` **silently stops denying**. The second is a fail-open, which is why a typo is refused at authoring time rather than discovered in production. The same rule already applies to [action strings](#actions).

`<key>` after `iam:ResourceTag/` or `iam:RequestTag/` is an opaque tag name and is not checked beyond being non-empty — a condition may name a tag no resource carries yet.

### Action keys

An action key, `<module>:<Key>`, holds a value only the actions declaring it supply; the [Permissions Reference](../permissions.md) lists each action's keys.

| Key                | Action                 | Value                                                                            |
| ------------------ | ---------------------- | -------------------------------------------------------------------------------- |
| `tasks:Transition` | `tasks:TransitionTask` | The transition fired                                                             |
| `tasks:State`      | `tasks:CreateTask`     | The state the task is created in: the named `state`, else the workflow's initial |
| `deciders:SourceType` | `deciders:AnswerDecision` | The work an engine-opened decision holds: `generation`, `orchestration_run` or `task`; absent on a decision opened through the API |

- A statement naming an action key must name only actions that declare it: a wildcard (`tasks:*`, `*`) or any other action is `400 VALIDATION_FAILED` when the policy is written.
- A check that does not carry the key, such as a [playbook](./playbooks.md) executor starting a workflow or the [writer rule](#the-writer-rule) of a carrier that would, treats it as absent: a `Deny` conditioned on it applies and an `Allow` conditioned on it grants nothing.
- Values are single strings: one `Allow` per transition or state.

Allow a credential to start and deliver tasks, never to close them, and to create tasks only in `todo`:

```json
{
  "statement": [
    { "effect": "Allow", "action": ["tasks:GetTask", "tasks:ListTasks"] },
    {
      "effect": "Allow",
      "action": ["tasks:TransitionTask"],
      "condition": { "StringEquals": { "tasks:Transition": "start" } }
    },
    {
      "effect": "Allow",
      "action": ["tasks:TransitionTask"],
      "condition": { "StringEquals": { "tasks:Transition": "deliver" } }
    },
    {
      "effect": "Allow",
      "action": ["tasks:CreateTask"],
      "condition": { "StringEquals": { "tasks:State": "todo" } }
    }
  ]
}
```

Prefer this allow-list to a `Deny` naming the forbidden transition: anyone holding `workflows:UpdateWorkflow` can add a transition of another name to the same state.

Approving an [approval-gated transition](./workflows.md#approval-gated-transitions) needs what firing it needs. The keys do not govern [`tasks:MigrateTask` and `workflows:MigrateWorkflowTasks`](./workflows.md#migrating-a-task-to-a-newer-version) with a `state_map`, or a state's `on_enter` automation. [`PATCH /tasks/{task_id}`](/docs/api/tasks/update-task) writes any `payload` key, including those a guard reads.

### Request tags

`iam:RequestTag/<key>` holds the value a request writes for `<key>`: a create or update body carrying `tags`, a `PUT` or `PATCH` on a resource's `/tags`, a resource a [formation](./formations.md) template declares. It is absent from a request that writes no such tag, reads included, so a condition on it never matches a read and a `Deny` on it reserves one key without touching other tag writes:

```json
{
  "effect": "Deny",
  "action": ["*"],
  "condition": { "StringEquals": { "iam:RequestTag/screened": "clean" } }
}
```

Attached to every principal but a screener, it keeps any other principal from writing `screened: clean`, whichever route or resource the write goes through. A `StringLike` pattern `*` also matches an absent key; use `StringEquals` on the value, or `?*` for any non-empty one.

A formation evaluates the literal tag values of each declared resource before applying anything. A value computed from an intrinsic (`param`, `sub`, `ref`) is known only after that check, so a template computing the value of a key that a `iam:RequestTag/<key>` condition in the caller's policies names is refused with `403 FORBIDDEN` whatever the value resolves to, in an `Allow` or a `Deny` statement.

Operators and keys match **by exact string**; no case conversion applies to a `condition` block or to `tags` (see [Tag keys are stored verbatim](#tag-keys-are-stored-verbatim)).

### Policy Variables

A condition value may name `${iam:ActorId}`, replaced at evaluation time:

| Variable         | Bound to                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `${iam:ActorId}` | The [actor](./actors.md) a generation runs for, in its [agent's `policy_ids`](./agents.md#execution-identity); the token's actor, in an [actor token's `policy_ids`](./actor-tokens.md#the-token-grant) and its project's [`actor_policy_ids`](./projects.md#project-actor-cap) |

Under `run_as: agent`, it stays bound to that actor in every check of the turn and of the work the turn starts. Anywhere else, or in a generation with no actor, the variable is **unbound**: under every operator, `StringNotEquals` included, a key naming it fails in an `Allow`, which then grants nothing, and holds in a `Deny`, which then applies wherever its other keys hold. Any other `${...}` is rejected with `400 VALIDATION_FAILED` when the policy is written.

## Authorization Model

Authorization is **policy-only**: every decision is evaluated against the requested action and target SRN.

### Grant and caps

A request's authority is its **grant** ∩ every **cap**, inside the project its credential is pinned to. Every carrier of policies is one or the other, and its role alone says what holding no policy means: a grant naming none allows nothing, a cap naming none narrows nothing. Whether a write must name policies is each carrier's own rule (**Required**); a required list written empty is `400`. **Required to start** applies only to a write whose resource starts an agent or a tool.

| Carrier                                                           | Role  | Field                                 | Required                               | Empty           |
| ----------------------------------------------------------------- | ----- | ------------------------------------- | -------------------------------------- | --------------- |
| [User](#jwt-users)                                                | grant | `policy_ids`                          | optional                               | allows nothing  |
| [API key](./api-keys.md)                                          | cap   | `policy_ids`                          | optional                               | narrows nothing |
| [OAuth scope](./oauth.md#permission-enforcement)                  | cap   | `scope`                               | required                               | allows nothing  |
| [IAM token bound](#iam-tokens)                                    | cap   | `policy` or `policy_ids`              | optional                               | narrows nothing |
| [On-Behalf-Of bound](./tools.md#writing-on-behalf-of-a-tool-call) | cap   | the assertion's authority             | required                               | allows nothing  |
| [Trigger](./triggers.md#execution-identity)                       | grant | `policy_ids`                          | required                               | allows nothing  |
| [Webhook](./webhooks.md#policy-ids-and-the-read-guard)            | grant | `policy_ids`                          | required                               | allows nothing  |
| [Eval](./evaluations.md#run-authority)                            | grant | `policy_ids`                          | required                               | allows nothing  |
| [Decider](./deciders.md#decision-authority)                       | grant | `policy_ids`                          | required to start                      | allows nothing  |
| [Ingestion rule](./ingestion-rules.md#who-may-write-a-converter)  | grant | `policy_ids`                          | required                               | allows nothing  |
| [Memory rule](./memories.md#memory-rules)                         | grant | `policy_ids`                          | required                               | allows nothing  |
| [Playbook version](./playbooks.md#who-a-node-runs-as)             | grant | `policy_ids`                          | required                               | allows nothing  |
| [Agent, `run_as: agent`](./agents.md#execution-identity)          | grant | `policy_ids`                          | required                               | allows nothing  |
| [Agent, `run_as: caller`](./agents.md#execution-identity)         | cap   | `policy_ids`                          | optional                               | narrows nothing |
| [Project agent cap](./projects.md#project-agent-cap)              | cap   | `agent_policy_ids`                    | optional                               | narrows nothing |
| [Actor token](#actor-access-tokens)                               | grant | `policy_ids`                          | required                               | allows nothing  |
| [Project actor cap](./projects.md#project-actor-cap)              | cap   | `actor_policy_ids`                    | optional                               | narrows nothing |
| [Organization](./organizations.md#who-holds-what)                 | cap   | `policy_ids` and `control_policy_ids` | optional                               | narrows nothing |
| Another holder's grant                                            | cap   | the holder's grant                    | per holder                             | allows nothing  |

- A user's grant also holds the owner's actions on every organization it owns; an `admin` holds the unrestricted grant.
- A policy that no longer resolves allows nothing, on every carrier.
- Another holder's grant caps work started under a different grant, such as a request starting work under a resource's `policy_ids`: the request's grant caps it, read as its own row reads it.

An **unrestricted** credential holds the unrestricted grant with no cap and no pin: a login token, or an `admin`'s key with no `project_id` and no `policy_ids`. Only it lists every project unfiltered, passes the instance-wide admin gates and manages other users' keys.

A request narrowed beyond its key's own `policy_ids` (any token, a token with no bound included, or `On-Behalf-Of`) creates no API key, and only a credential no cap narrows consents to an OAuth client: `403 CREDENTIAL_NARROWED`. A credential never outlives the narrowing it was made under.

### Policy Resolution by Caller Type

| Caller type                 | Policies used                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| **Admin (JWT)**             | The unrestricted grant: every action on every resource                                            |
| **Regular user (JWT)**      | All policies attached to the user (via `User.policyIds`)                                          |
| **API key (no policies)**   | Inherits the owning user's policies, hard-locked to the key's project                             |
| **API key (with policies)** | Intersection of user policies and key policies — both must allow the action                       |
| **OAuth token**             | Intersection of user policies and the consented scope, hard-locked to the token's project         |
| **IAM token**               | Its issuing key's policies ∩ the token's bound, if any, hard-locked to the key's project          |
| **Actor access token**      | Its project's `actor_policy_ids`, `${iam:ActorId}` bound to its actor, hard-locked to the project |

Every API key is hard-locked to its `project_id`, every OAuth token to its `prj`; any other project is denied regardless of policy or role. An `admin` owner cannot cross a scoped credential's project boundary: admin is the grant, which a credential's pin and caps narrow, and passes the instance-wide admin gates (users, policies, project creation, the price book) only through a credential with no project and no policies, so a resource write naming another project returns `403 API_KEY_PROJECT_SCOPE`, and a resource there addressed by id is `404`. See [Project scope is a hard boundary, even for admins](./api-keys.md#project-scope-is-a-hard-boundary-even-for-admins).

### Why Intersection Semantics Matter

A key with policies, or an OAuth token with a consented scope, **never exceeds its owning user's permissions**: the user's policies are the ceiling. This is what makes [API keys](./api-keys.md) and [OAuth tokens](./oauth.md#permission-enforcement) safe to delegate; one evaluator enforces every credential type.

### Authorization by Caller Type

| Scenario                                                            | Result  | Reason                                   |
| ------------------------------------------------------------------- | ------- | ---------------------------------------- |
| Admin accessing any resource                                        | Allowed | The unrestricted grant allows it         |
| User with `resource: ["srn:project/proj_A"]` accessing proj_A       | Allowed | Policy covers the SRN                    |
| User with `resource: ["srn:project/proj_A"]` accessing proj_B       | Denied  | Policy does not cover proj_B SRN         |
| API key scoped to proj_A, accessing proj_B                          | Denied  | Key is hard-locked to proj_A             |
| API key with key policy allowed, but user policy denied             | Denied  | Intersection semantics — both must allow |
| API key without policies, accessing resource allowed by user policy | Allowed | Key inherits user permissions            |

### What a Denial Looks Like

A denial's status code depends on what the route does, not on which policy failed:

| Route shape                                                                                                                                                                                       | Denied response                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **List** ([`GET /agents`](/docs/api/agents/list-agents))                                                                                                                                          | `200` with an empty list — the caller may read zero projects, so nothing matches       |
| **Read one** ([`GET /agents/{id}`](/docs/api/agents/get-agent))                                                                                                                                   | `404 RESOURCE_NOT_FOUND` — existence is not leaked for a resource the caller can't see |
| **Read one the caller already sees through another read** (a `Get<Resource>…` or `List<Resources>…` they hold on it, such as `tools:ListTools` for [`GET /tools/{id}`](/docs/api/tools/get-tool)) | `403 FORBIDDEN` — a `404` would contradict that read                                   |
| **Write / act on one** ([`PATCH /agents/{id}`](/docs/api/agents/patch-agent), `POST .../release/promote`)                                                                                         | `403 FORBIDDEN`                                                                        |
| **Write / act on one, in a project none of the caller's policies name**                                                                                                                           | `404 RESOURCE_NOT_FOUND` — as above, a refusal must not confirm existence either       |
| **Create** ([`POST /agents`](/docs/api/agents/create-agent))                                                                                                                                      | `403 FORBIDDEN`                                                                        |
| Scoped credential naming another project (`project_id`)                                                                                                                                           | `403 API_KEY_PROJECT_SCOPE`, naming both projects                                      |
| Scoped credential addressing, by id, a resource in another project                                                                                                                                | `404` — the module's not-found, as for an id that names nothing                        |
| An organization action ([Refusals](./organizations.md#refusals))                                                                                                                                  | `404` beyond the caller's reach, else `403 FORBIDDEN`                                  |

A list without `project_id` spans every project the caller may read, which for an unrestricted admin is every project; `project_id` narrows it to one. An export reads one project, so without `project_id` it is `400 VALIDATION_FAILED`.

A write is refused **before** body validation, so an unauthorized caller gets `403` whether the body is well-formed or not.

Every `403 FORBIDDEN` has one shape, whoever was refused: the caller's credential, an [agent's `policy_ids`](./agents.md#execution-identity), a [trigger's](./triggers.md), or a [formation's](./formations.md) deployer. `meta` names the action, the resource and whose policies denied it, and the message says the same:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Forbidden: API key key_01HXYZ's policies deny tools:DeleteTool on srn:project/proj_01HXYZ/tool/tool_01HXYZ",
    "meta": {
      "action": "tools:DeleteTool",
      "resource": "srn:project/proj_01HXYZ/tool/tool_01HXYZ",
      "denied_by": { "type": "api_key", "id": "key_01HXYZ" }
    }
  }
}
```

- `denied_by.type` is `user`, `api_key`, `actor` (an [actor access token](#actor-access-tokens), under its project's `actor_policy_ids`), `agent`, `trigger`, `project` (`id` the project, for its [`agent_policy_ids`](./projects.md#project-agent-cap) capping an agent), `group` (`id` the organization, for its [attached policies](./organizations.md#who-holds-what) capping every check in it), or `caller` where the check holds the caller's policies but not its id. A request narrowed beyond its credential names the set that refused: the `principal` an [IAM token](#iam-tokens) was minted for, for its bound, else `iam_token` (`id` its `jti`, `null` for work a token started), `on_behalf_of` for the credential that made the call an `On-Behalf-Of` assertion was sent for (the calling agent's `policy_ids` and its project's `agent_policy_ids` keep their own `agent` and `project` names through it), `generation` (`id` the generation) for that assertion's execution identity. The credential is named first when it refuses too. `denied_by.id` is `null` when it is unknown.
- `resource` is `null` for a check that names none (an admin-only route, a resource-less boundary check). A refusal of several actions (a formation template, several secrets) names the first in `action`/`resource` and every one in the message.
- The same body reaches an agent as a refused tool's result, the [MCP endpoint](../mcp/introduction.md) as an `isError` result whose text is `FORBIDDEN: <message>` and whose `structuredContent` is `{ status: 403, error }` with this body's `error`, and an `mcp` or `http` tool's caller when the server it calls answers this body: that denial is relayed with the same code, action and message.

The `403`/`404` split on a write is about **which project**, not which resource. Being told plainly that one agent in a project you work in is off limits tells you nothing you could not already work out, so that stays `403`. A resource in a project none of your policies name is `404`: a `403` there would confirm it exists to someone with no business knowing it does — including to a caller whose policies name no project at all, for whom every project is someone else's. A denied write never says more than a denied read of the same resource would.

### Denial codes

A `Deny` statement may carry a `denial`, `{ code, message, meta? }`. When that statement decides a refusal, the `403` answers its `code` and `message` instead of `FORBIDDEN`, keeps `action`, `resource` and `denied_by`, and adds `meta`:

```json
{
  "statement": [
    { "effect": "Allow", "action": ["*"] },
    {
      "effect": "Deny",
      "action": ["guardrails:*"],
      "denial": {
        "code": "PLAN_FEATURE_NOT_INCLUDED",
        "message": "Guardrails are not included in this plan.",
        "meta": { "feature": "guardrails" }
      }
    }
  ]
}
```

```json
{
  "error": {
    "code": "PLAN_FEATURE_NOT_INCLUDED",
    "message": "Guardrails are not included in this plan.",
    "hint": "Upgrade the plan to one that includes the feature.",
    "meta": {
      "feature": "guardrails",
      "action": "guardrails:ListGuardrails",
      "resource": null,
      "denied_by": { "type": "api_key", "id": "key_01HXYZ" }
    }
  }
}
```

- The code must be one the deployment declares in `denial_codes` ([Configuration](#configuration)), which supplies its `hint`; any other is `400 VALIDATION_FAILED` at policy write. `meta` keys are snake_case and never `action`, `resource` or `denied_by`.
- Only an unrestricted admin writes a policy carrying a `denial`, over REST or a [formation](./formations.md); anyone else gets `403 POLICY_DENIAL_RESERVED`. An [IAM token](#iam-tokens)'s inline policy carries none (`400 IAM_TOKEN_POLICY_INVALID`).
- The first matching `Deny` in the refusing set decides; a `Deny` without a `denial`, or a refusal no `Deny` matched, answers `FORBIDDEN`. An agent's own `policy_ids` answer `FORBIDDEN`.
- It holds on every path the check runs: REST reads and writes, a read of one resource within the caller's projects (`403`, not `404`), the MCP endpoint, a `builtin` tool's result, a formation's apply, the [writer rule](#the-writer-rule) and a resource's grant refusing the target it starts.

A credential scoped to one project reaches nothing outside it, so every resource elsewhere is beyond it in exactly that sense: addressed by id, it answers the `404` a made-up id gets, and nothing in the response names its project. `403 API_KEY_PROJECT_SCOPE` is kept for a request that names another project itself, which leaks nothing the caller did not send, and for a tool or agent an accepted [share](./shares.md) lets the credential's project read.

## Cross-project shares

A policy grants actions inside the projects it names; it never lets one project act on another's resources. A [share](./shares.md) is the resource-side counterpart: the publishing project records that another project may use one of its tools, agents or AI providers with its type's share-link actions, and the grantee accepts it. An accepted share links the grantee project to the resource's own name for those actions, so the grantee's policies reach it there ([Policies on a shared resource](./shares.md#policies-on-a-shared-resource)).

The two sides authorize in their own projects. The publisher's `shares:*` actions are evaluated against `srn:project/<publisher>/share/<id>`, the grantee's `shares:AcceptShare`, `shares:GetShare` and `shares:RevokeShare` against `srn:project/<grantee>/received_share/<id>`. A scoped key or OAuth token acts for its own project on either side, so it creates shares only for that project and accepts them only into it.

A share carries its [type's share-link actions](./shares.md#shareable-types) — never a write action — and grants nothing while it is unaccepted, suspended or revoked.

## Policy Evaluation

Policy evaluation (Layer 2) follows AWS IAM semantics:

1. **Default deny** — if no statement matches, access is denied.
2. **Explicit deny wins** — if any statement explicitly denies, access is denied regardless of allows.
3. **Allow** — if at least one statement allows and no statement denies, access is granted.

### Statement Matching

A statement matches a request when **all** of the following are true:

1. At least one pattern in `action` matches the requested action.
2. At least one pattern in `resource` matches the target SRN (or `resource` is omitted / `["*"]`). An `Allow` without `resource` in a project policy matches its project only, as `srn:project/<project_id>`.
3. All `condition` blocks evaluate to true (or `condition` is omitted).

### Pattern Matching

- `*` matches everything.
- `module:*` matches all actions in a module.
- `srn:project/proj_ABC/document` matches all documents in a project.
- `*` and `?` glob within one segment, partial ones included: `srn:project/proj_AB*/document/doc_X*`.
- `**` spans whole steps, never last, and the segment after it is a type: `srn:**/memory/*` is every memory.
- A type in a pattern matches only a type, never an id or a path segment: `srn:**/agent` does not reach a collection item keyed `agent`.
- A pattern naming a type no registration declares is `400 VALIDATION_FAILED` when the policy is written. A `Deny` whose pattern is malformed denies.
- **Path-based patterns**: a file or document with a `path` is reached by its id and by its path alias, `srn:project/<project_id>/path/<segments>`; a check tests both and a list filters on both, alike.
  - A path is stored normalized: case-sensitive, `.` resolved, a trailing slash stripped; a `..` segment is `400 VALIDATION_FAILED`.
  - Only a pattern naming `path` reaches an alias (`srn:**/path/reports/*`); a wildcard type and a `**` before `path` never do, so `srn:**/reports/*` reaches no path.
  - After `path`, `*` and `?` stay within one segment; `**` crosses any number of whole segments and is never the last one: `…/path/reports/*.pdf` reaches `/reports/q1.pdf` and not `/reports/2026/q1.pdf`, `…/path/reports/**/*.pdf` both.
  - Each segment is percent-encoded: an escape is a literal character, never a glob, so `…/path/drafts/what%3F.md` names `/drafts/what?.md` only, and `%C3%A9` is one character, `é`. `?` matches one character however many bytes encode it: `…/path/caf?` reaches `/café`. A segment spells each character one way: an unreserved character bare, anything else as its uppercase escape. Creating or updating a policy, a formation's included, with any other spelling — an escape that is not canonical (`%41`, `%2F`), not a whole character (`%C3` alone), or a bare reserved character (`@`) — is `400 VALIDATION_FAILED`, naming the statement and the segment.
  - A path names a place, not a type: `iam:ResourceType` is the resource's own type, so `document` on a path pattern reaches documents and no file, on a read, a list and a write at that path.

## Tags

Tags are key-value pairs on resources, enabling ABAC via conditions. One mechanism serves every resource that carries `tags` ([which ones](#which-resources-carry-which-bag)), so a tag is written, filtered and matched the same way everywhere:

| Surface                                               | Rule                                                                                                                                                                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Write (`tags` on create/update, `PUT`/`PATCH …/tags`) | A flat object of string values; anything else (an array, a nested object, a number) is `400 VALIDATION_FAILED`, never coerced                                                                                                                                      |
| Bounds                                                | At most 50 keys, 128-character keys and 256-character values. A write past a bound is `400 VALIDATION_FAILED` with `meta.limit`, and so is a `PATCH` whose merge would grow the stored bag past the key count. `system.*` keys are the platform's and do not count |
| List filter (`?tags=key:value`, repeatable)           | JSONB containment: every pair present with exactly that value; split on the first colon; a pair without a colon is `400`                                                                                                                                           |
| Knowledge search (`tags` in the body)                 | Same containment rule across documents and memory entries                                                                                                                                                                                                          |
| Policy condition (`iam:ResourceTag/<key>`)            | Same pairs, read from the same column                                                                                                                                                                                                                              |

Every resource that carries `tags` honors `iam:ResourceTag/<key>` in a policy condition.

A memory is the one resource governed by two tag bags — its own, and its memory store's. Both are evaluated, so a memory is never more visible than the store holding it; see [Memories — Tag Conditions](memories.md#tag-conditions).

[Tag-Based Access Control](../tutorials/tag-based-access-control.md) walks the whole mechanism: tag two documents, condition a policy on the tag, and watch the listing and knowledge search narrow.

A condition applies differently to one resource than to a listing:

| Route shape                                                                                  | How the condition applies                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One resource ([`GET /sessions/{id}`](/docs/api/sessions/get-session), the tag sub-endpoints) | The resource is loaded before the policy is evaluated, so its tags are the context: an `Allow` or a `Deny` condition decides the request                                                                                                              |
| A listing ([`GET /sessions?project_id=`](/docs/api/sessions/list-sessions))                  | The caller is authorized for the resource type with no tag context, then the conditions compile into the query, where a `Deny` condition removes rows. Without `?project_id=` the policy of every project in scope compiles, and a row must pass each |

```json
{
  "tags": {
    "environment": "production",
    "team": "engineering",
    "sensitivity": "high"
  }
}
```

Managed via each resource's `tags` field or the tag sub-endpoints:

```
PUT    /api/v1/<resource>/:id/tags    Replace all tags
PATCH  /api/v1/<resource>/:id/tags    Merge tags
GET    /api/v1/<resource>/:id/tags    Get tags
```

The response of all three is the tag map itself, not the resource. Every list endpoint of a tagged resource accepts the same filter:

```
GET /api/v1/<resources>?tags=env:prod&tags=team:finance
```

### Tag keys are stored verbatim

A tag key is an opaque label, **never case-converted**: stored, returned, and matched against `iam:ResourceTag/<key>` exactly as written, on REST, in formation templates, and over MCP.

- `cost_center` and `costCenter` are **two different tags**; a policy naming one does not match a resource carrying only the other.
- `GET .../tags` returns the stored key verbatim; copy it into `iam:ResourceTag/<key>`.

## Tags and metadata

A resource carries two annotation bags, and only one of them is an authorization input.

|                      | `tags`                                                                                      | `metadata`                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Shape                | A flat object of string values, bounded (50 keys, 128-character keys, 256-character values) | Any JSON object, nested, with the types it was written with; bounded by the project's storage quota, not by a count      |
| Governed by          | One mechanism for the write, `?tags=`, knowledge search and `iam:ResourceTag/<key>`         | A [metadata schema](metadata-schemas.md) per resource type and selector, which governs the write only                    |
| Read by the platform | Yes: the IAM context of every access check, containment filters, `system.*` provenance      | Never: not in an IAM context, not in a policy condition, not in a prompt                                                 |
| Filtered by          | `?tags=key:value`, by containment                                                           | The [structured filter grammar](documents.md#metadata-filters) — equality, `in`, ordering — through the same containment |
| Reserved keys        | `system.*`, refused on a caller write                                                       | None, and that is the point: nothing in the bag reaches platform state                                                   |

A label is a string, and a record's fields have types. A report's `revision` is an integer, its `published_at` a date, its `reviewers` a list; stored as strings, `3`, `03` and `3.0` are three values to containment and every consumer parses by convention. So `tags` carry the labels the platform matches on, and `metadata` carries the record, typed at rest.

A record whose bag is unset leaves the field out of its response rather than answering `null`, for both bags on every resource; `null` is only something a write sends, to clear a bag.

A `metadata` bag is refused unless it is a JSON object, with `400 VALIDATION_FAILED`, at every endpoint that stores one — the column would keep a bare string as readily as an object, and a stored string then answers no structured filter, so an accepted bad write reads back as a row that simply matches nothing. The two endpoints that take a bag without storing one are not bound by this: knowledge search reads a filter over bags, and the metadata-schema validator answers with a verdict on a bag rather than keeping it.

Which bag a rule may read follows from who writes it. Any caller who may write a resource may put any JSON in its `metadata`, so a policy condition on that bag would let that caller decide what their own rows match — including out of a `Deny`. `tags` are bounded and their `system.*` keys are refused on a caller write, which is what makes them safe to condition on. A policy therefore names `iam:ResourceTag/<key>` and has no spelling for the other bag.

### Choosing a bag

| A field that…                                                  | Goes in    |
| -------------------------------------------------------------- | ---------- |
| a policy scopes rows by, through `iam:ResourceTag/<key>`       | `tags`     |
| identifies the row, matched by `?tags=` or knowledge search    | `tags`     |
| holds a typed value: a number, a date, a list, a nested object | `metadata` |
| is ordered or compared (`gt`, `lte`, `in`)                     | `metadata` |

The table assumes both bags. A resource that carries one takes every field there: a task's identifier lives in its `metadata` and is found with [`?metadata=`](/docs/api/tasks/list-tasks), and no policy can condition on it.

### Which resources carry which bag

| Resource             | `tags` | `metadata` |
| -------------------- | ------ | ---------- |
| Actor                | ✓      |            |
| Collection item      | ✓      |            |
| Conversation         | ✓      |            |
| Conversation message |        | ✓          |
| Dataset item         |        | ✓          |
| Decision             |        | ✓          |
| Document             | ✓      | ✓          |
| Eval run             |        | ✓          |
| File                 | ✓      | ✓          |
| Formation            |        | ✓          |
| Generation           |        | ✓          |
| Ingestion rule       |        | ✓          |
| Memory               | ✓      | ✓          |
| Memory store         | ✓      |            |
| Orchestration run    |        | ✓          |
| Session              | ✓      |            |
| Task                 |        | ✓          |

## Examples

### Full Access Policy

`resource: ["*"]` matches every SRN across all projects.

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["*"],
      "resource": ["*"]
    }
  ]
}
```

### Project-scoped Read-only Policy

Read access to one project's resources; attach to a user or API key.

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": [
        "projects:GetProject",
        "documents:GetDocument",
        "documents:ListDocuments",
        "files:GetFile",
        "files:ListFiles"
      ],
      "resource": ["srn:project/proj_ABC"]
    }
  ]
}
```

### Allow All File Operations Except Delete

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["files:*"],
      "resource": ["srn:project/proj_ABC/file"]
    },
    {
      "effect": "Deny",
      "action": ["files:DeleteFile"],
      "resource": ["srn:project/proj_ABC/file"]
    }
  ]
}
```

### Condition-based Access

Allow only actors tagged `"internal"`:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["actors:GetActor"],
      "resource": ["srn:project/proj_ABC/actor"],
      "condition": {
        "StringEquals": {
          "iam:ResourceTag/visibility": "internal"
        }
      }
    }
  ]
}
```

---

## Users

For user identity management, roles, authentication, and bootstrap, see the [Users module](./users.md).

## Configuration

| Environment Variable                           | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `IAM_REGISTRATIONS_CONFIG`                     | No       | Path to a JSON file registering [deployment types and actions](#deployment-registered-actions) (`types`, `modules`), [MCP servers](#registered-mcp-servers) (`mcp_tools`), [the builtin catalog](#the-builtin-catalog) (`builtin_actions`), an [admission service](#admission) (`admission`), [denial codes](#denial-codes) (`denial_codes`) and [events](#registered-events) (`events`). Unset (the default) registers none and offers every native action. |
| `NATURALI_ENGINE_RESERVED_TOOL_CONTEXT_PREFIX` | No       | A `tool_context` key prefix (e.g. `platform_`) only an [IAM token's layer](#pinning-a-tool_context-layer) carries: refused on every other carrier, dropped from a direct tool call's bag. It must fit the `tool_context` key grammar, or the server and the worker stop at startup, and matches in any casing. Unset reserves none.                                                                                                                          |

```json
{
  "types": [{ "type": "channel", "parents": ["project"], "tagged": true }],
  "modules": [
    {
      "module": "channels",
      "resource_types": ["channel"],
      "actions": [
        {
          "action": "channels:CreateChannel",
          "description": "Create a channel"
        },
        { "action": "channels:GetChannel", "description": "Get a channel" }
      ]
    }
  ],
  "mcp_tools": [
    {
      "url": "https://platform.internal/mcp",
      "tools": {
        "create-playbook-case": [
          {
            "action": "playbooks:CreatePlaybookCase",
            "resource_type": "playbook_case"
          }
        ]
      }
    }
  ],
  "builtin_actions": {
    "allow": ["list-agents", "search-knowledge"],
    "add": {
      "url": "https://platform.internal/mcp",
      "tools": {
        "send-note": [
          { "action": "channels:CreateChannel", "resource_type": "channel" }
        ]
      }
    }
  },
  "admission": {
    "handler": {
      "url": "https://platform.internal/admission",
      "secret_env": "ADMISSION_SIGNING_SECRET",
      "timeout_seconds": 5
    },
    "actions": ["triggers:CreateTrigger", "triggers:UpdateTrigger"],
    "on_unavailable": "refuse"
  },
  "denial_codes": [
    {
      "code": "PLAN_FEATURE_NOT_INCLUDED",
      "hint": "Upgrade the plan to one that includes the feature."
    }
  ]
}
```

Read once at boot, by the API and the worker alike; an invalid file fails the boot. A module may not reuse a built-in module's name, each action is `<module>:<Operation>`, and several modules may declare actions on one resource type, each only its own. Each `mcp_tools` URL appears once, and each tool declares at least one action `iam/check` answers on its `resource_type`. Each `admission.actions` entry is an action a runtime write operation declares; `secret_env` names the variable holding the signing secret, which must be set; `timeout_seconds` defaults to 30; `on_unavailable` is `refuse` (the default) or `allow`, for [steps of internal work](#steps-of-internal-work) only. Each `denial_codes` entry is an UPPER_SNAKE code no built-in error code uses, once, with a non-empty `hint`.
