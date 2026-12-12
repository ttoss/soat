---
description: 'Grant another project actions on one of your tools or agents, with per-consumer acceptance, suspension and revocation in naturali engine.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Shares

Grant another project actions on one of your project's tools or agents.

## Overview

Every resource belongs to one project. A **share** is the publisher project's record that another project — or any project — may use one of its resources with the share-link actions of its type. It grants nothing until the grantee writes an **acceptance**, so the publisher always has one row per consumer to list and revoke.

A share is the record and its lifecycle. What a share lets a grantee reference and invoke is described on the pages of the resource types it names.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Data Model

### Share

| Field          | Type           | Description                                                                                |
| -------------- | -------------- | ------------------------------------------------------------------------------------------ |
| `id`           | string         | Public identifier (e.g. `shr_…`)                                                           |
| `project_id`   | string         | The publishing project                                                                     |
| `resource`     | string         | SRN of the shared resource, `srn:project/<project_id>/<type>/<id>`                         |
| `actions`      | string[]       | The share-link actions of the resource's type, which an accepted share carries             |
| `grantee`      | string         | The project the share is offered to, or `*`                                                |
| `cap`          | object \| null | `{ calls, window }`: the calls each accepting project may make per window; `null` for none |
| `suspended_at` | string \| null | Set while the share is suspended                                                           |
| `revoked_at`   | string \| null | Set once the publisher revoked the share                                                   |
| `acceptance`   | object \| null | On a grantee's read only: that project's acceptance                                        |
| `projection`   | object \| null | On a single-share read only: what a grantee sees of the resource; `null` once it is gone   |
| `created_at`   | string         | ISO 8601 creation timestamp                                                                |
| `updated_at`   | string         | ISO 8601 last-updated timestamp                                                            |

### ShareAcceptance

| Field         | Type           | Description                          |
| ------------- | -------------- | ------------------------------------ |
| `id`          | string         | Public identifier (e.g. `shr_acc_…`) |
| `share_id`    | string         | The accepted share                   |
| `project_id`  | string         | The accepting project                |
| `status`      | string         | `active` or `revoked`                |
| `revoked_by`  | string \| null | `publisher` or `consumer`            |
| `accepted_at` | string         | When the project last accepted       |
| `revoked_at`  | string \| null | When the acceptance was revoked      |
| `created_at`  | string         | ISO 8601 creation timestamp          |
| `updated_at`  | string         | ISO 8601 last-updated timestamp      |

## Key Concepts

### Shareable types

The types a share may name, and the actions an accepted share of each carries, are one fixed table. Every share of a type carries all of its share-link actions. No write action is a share-link action.

| Type          | Share-link actions                                                        | `projection`                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tool`        | `tools:CallTool`, `tools:GetTool`                                         | `id`, `name`, `description`, `parameters` — never `execute`, `mcp`, headers or `output_mapping`                                                                   |
| `agent`       | `agents:CreateAgentGeneration`, `agents:GetAgent`, `agents:CreateSession` | `id`, `name` — never instructions, provider or tools                                                                                                              |
| `ai_provider` | `ai-providers:UseAiProvider`, `ai-providers:GetAiProvider`                | `id`, `name`, `provider`, `default_model`, `model_alias_names`, `model_input_modalities`, `model_input_limits` — never the secret, `base_url`, `config` or prices |

`resource` names one concrete resource in the publishing project. There is no wildcard: `srn:project/proj_P/tool` would grant tools that do not exist yet, so ten tools are ten shares. A resource in another project is `400 VALIDATION_FAILED`, and one that does not exist is `400 TOOL_NOT_FOUND` / `400 AGENT_NOT_FOUND` / `400 AI_PROVIDER_NOT_FOUND`.

A share grants no more than its writer holds. Creating one, or changing its `cap`, needs every share-link action of its type on the resource and `secrets:UseSecret` on every secret the resource sends (a tool's `execute`, `mcp` and `pipeline`; an agent's inline tools; an AI provider's credential), else `403 ACTION_NOT_HELD` or `403 FORBIDDEN`.

### Policies on a shared resource

An accepted share makes the grantee project an ancestor of the shared resource itself, for the share-link actions of its type and for calls acting in the grantee project only. The resource keeps its one name, `srn:project/<publisher>/<type>/<id>`; there is no grantee-side name.

- A grantee-project policy reaches the resource through that link: `Allow tools:*` with no resource calls and reads a shared tool, and never updates it.
- An `Allow` naming another project's resource grants nothing unless an accepted share links it, and then only the share-link actions.
- A `Deny` naming the resource by its publisher name refuses its use in the grantee project.
- The same name holds for a grantee resource that starts the shared one: an ingestion rule's converter, a trigger's target, a playbook's executor, an orchestration node. Its `policy_ids`, and its writer's policies, name the shared resource as `srn:project/<publisher>/<type>/<id>`, never under the grantee project.

### Grantee and acceptance

`grantee` is a project id, or `*` for a **public share**. A public share is an offer: each consuming project still accepts it, so the publisher can list and revoke consumers one by one. `*` is `403 PUBLIC_SHARES_DISABLED` unless the deployment sets `SHARES_ALLOW_PUBLIC=true`.

[`POST /api/v1/shares/{share_id}/accept`](/docs/api/shares/accept-share) is idempotent. A grantee reads a share addressed to it, or a public one by id, before accepting. There is no cross-project listing of offers: [`GET /api/v1/shares`](/docs/api/shares/list-shares) with `role=grantee` lists what is addressed to the project and the public shares it already accepted. Discovering public shares is the job of the platform built on naturali engine.

### Which side a call acts for

The publisher authorizes against `srn:project/<publisher>/share/<id>`, a grantee against `srn:project/<grantee>/received_share/<id>`, which exists once the share is addressed to the grantee (a public share: every project), accepted or not. The acting project is the one the request names in `project_id`, else the one a scoped credential is bound to. With neither, or when it is the publisher, the call is the publisher's. So a key scoped to the grantee project needs no `project_id`, and a share not addressed to the acting project reads as `404`.

[`GET /api/v1/shares/{share_id}`](/docs/api/shares/get-share) and [`POST /api/v1/shares/{share_id}/revoke`](/docs/api/shares/revoke-share) serve both sides. Suspend, resume, delete and the acceptance routes are the publisher's.

### Suspend and revoke

|                           | Suspend                                                                       | Revoke                           |
| ------------------------- | ----------------------------------------------------------------------------- | -------------------------------- |
| Reversible                | Yes: [`POST /api/v1/shares/{share_id}/resume`](/docs/api/shares/resume-share) | No                               |
| Acceptances               | Kept, and denied while suspended                                              | Marked `revoked`                 |
| Consumer re-accepts after | Never needed                                                                  | Refused with `403 SHARE_REVOKED` |

Revoke applies to one acceptance or to the whole share:

- [`POST /api/v1/shares/{share_id}/revoke`](/docs/api/shares/revoke-share) as the publisher revokes the whole share and every acceptance.
- The same route as a grantee revokes that project's own acceptance (`revoked_by: consumer`). The project may accept again later. While any of the project's own resources still reaches the shared resource, it answers `409 SHARE_IN_USE` with those resources in `meta.references`; `force=true` revokes anyway, and each of them then resolves nothing, as below.
- [`POST /api/v1/shares/{share_id}/acceptances/{acceptance_id}/revoke`](/docs/api/shares/revoke-share-acceptance) is the publisher cutting one consumer (`revoked_by: publisher`). That project's next accept is `403 SHARE_REVOKED` until the publisher deletes the acceptance with [`DELETE /api/v1/shares/{share_id}/acceptances/{acceptance_id}`](/docs/api/shares/delete-share-acceptance).

Accepting a suspended share records the acceptance, which grants nothing until the share is resumed.

[`GET /api/v1/shares/{share_id}/references`](/docs/api/shares/list-share-references), with the grantee project as `project_id`, lists the same resources as `{ type, id }`: every resource of that project a run reaches the shared resource from, directly or through a chain of the project's own resources. A resource is listed when it names the shared resource or a listed one:

| `type`           | Names it in                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `agent`          | `tool_bindings`, `active_tool_ids`, `step_rules`, `guardrail_ids`, `ai_provider_id`, `model_route_id` |
| `chat`           | `ai_provider_id`                                                                                      |
| `model_route`    | a target                                                                                              |
| `tool`           | a `pipeline` step, `preset_parameters`, `guardrail_ids`                                               |
| `guardrail`      | `context_tool_id`                                                                                     |
| `decider`        | `answerer.id`                                                                                         |
| `ingestion_rule` | `agent_id`, `tool_id`                                                                                 |
| `orchestration`  | a node                                                                                                |
| `workflow`       | a state's `dispatch`                                                                                  |
| `playbook`       | a node's `executor`                                                                                   |
| `eval`           | `agent_id`, a scorer                                                                                  |
| `trigger`        | `target_id`                                                                                           |
| `formation`      | `template`                                                                                            |

An agent is also listed when a version its [release](./agents.md#staged-rollout) serves names it; a workflow, an orchestration or a playbook when a version an open task, an unfinished run or a case is pinned to does. Other archived versions are not.

So a shared tool bound by a local agent lists that agent, the orchestrations and workflows running it, and the triggers and playbooks starting those. Each resource is listed once, grouped by `type` in the table's order. The list is paged with `limit` (default 50, max 100) and `cursor` in the [list envelope](../api/index.md#pagination). `409 SHARE_IN_USE` lists every one, unpaged. The publisher's revoke is never refused.

### Cap

A share's `cap` bounds what each accepting project may spend of the publisher's credentials and the target's rate limit: `{ "calls": 1000, "window": "rolling_1h" }` admits 1,000 calls per acceptance per window. `window` is one of `rolling_1m`, `rolling_1h`, `rolling_24h` and `calendar_month`, fixed and aligned like a [quota](./quotas.md)'s window: `rolling_1h` resets on the hour. Set it on create or with [`PATCH /api/v1/shares/{share_id}`](/docs/api/shares/update-share) (`shares:UpdateShare`); `null` removes it, and the next call reads the new value.

A call is one tool call, one agent turn or one model call on a shared AI provider through the share, wherever it starts. A call past the cap reaches nothing and is not metered:

- a direct call answers `429 SHARE_CAP_EXCEEDED` with a `Retry-After` header and `meta.retry_after`;
- inside a generation it is the call's tool error, and the turn goes on;
- in an ingestion converter the document fails with `CONVERTER_FAILED`;
- on a shared AI provider the generation fails with `429 SHARE_CAP_EXCEEDED`.

Each refusal writes a `share_cap_exceeded` [activity](./activity.md) entry in the consumer project, with the share as `ref_id`. The publisher's own calls are never capped.

### Consumers are told

Suspend, resume and every publisher-side revoke write a `share_suspended`, `share_resumed` or `share_revoked` entry in the [activity](./activity.md) feed of each affected consumer project. `ref_id` is the share, and `detail` carries `share_id`, `resource` and `publisher_project_id`. Deleting a share, or an active acceptance, writes `share_revoked` too. A consumer revoking its own acceptance writes nothing.

### Using a shared tool

Once a project accepts a share of a tool, it names that tool by id like one of its own in:

- an agent's `tool_bindings`, `active_tool_ids` and `step_rules[].active_tool_ids`;
- a pipeline step's `tool_id`;
- an orchestration `tool`, `poll` or `approval` node;
- a trigger's tool target;
- an ingestion rule's `tool_id`, including one declared in a [formation](./formations.md) template.

Every other reference to a tool — a decider's or inline decision's `answerer`, an eval scorer, a memory rule, a workflow dispatch, a guardrail's `context_tool_id` — names one of the project's own tools only.

A key or OAuth token scoped to the grantee project also reaches the shared tool on its own routes, when its policies allow the action in that project ([Policies on a shared resource](#policies-on-a-shared-resource)):

- [`POST /api/v1/tools/{tool_id}/call`](/docs/api/tools/call-tool) runs it in the grantee project;
- [`GET /api/v1/tools/{tool_id}`](/docs/api/tools/get-tool) and [`GET /api/v1/agents/{agent_id}`](/docs/api/agents/get-agent) answer the consumer projection: `id`, `name`, `description` and `parameters` for a tool, `id` and `name` for an agent;
- every write answers `403 API_KEY_PROJECT_SCOPE`.

A share that is not accepted, suspended or revoked resolves nothing, and nothing runs, so nothing is metered:

- a write naming it is `400 TOOL_NOT_FOUND`, and a call or read on its own route answers `404`, as for an id that names nothing;
- an agent's binding to it is left out of the turn: the model is told the tool is unavailable, and a `tool_resolution_failed` [activity](./activity.md) entry records why;
- an ingestion rule converting with it fails the document with `CONVERTER_FAILED`;
- a [formation](./formations.md) naming it fails to deploy with `Tool not found: <tool_id>`.

A call already running when the share goes away completes and is metered.

A call through a share:

- **Runs as the publisher's tool**: its endpoint, its `{{secret:...}}` references and its presets resolve in the publisher's project.
- **Is governed by the caller**: the calling project's guardrails apply, and so do the calling agent's; the tool's own `guardrail_ids` name guardrails in the publisher's project and do not.
- **Names the caller**: the tool receives the calling project's id as the `calling_project_id` [tool context](../advanced/tool-context.md) key, so it can refuse by grantee. The key is reserved: a caller cannot set it, and a call in the tool's own project carries none.
- **Is metered in the calling project**: its `tool_execution` event belongs to the caller, with `publisher_project_id` naming the publisher. See [Usage](./usage.md#calls-through-a-share).

### Using a shared agent

Once a project accepts a share of an agent, the agent runs in that project from:

- [`POST /api/v1/agents/{agent_id}/generate`](/docs/api/agents/create-agent-generation), with a key or OAuth token scoped to the grantee project, and [`POST /api/v1/agents/{agent_id}/generate/{generation_id}/tool-outputs`](/docs/api/agents/submit-agent-tool-outputs) to resume a turn it paused there;
- a conversation's generation, naming it as `agent_id`, and a message it authors;
- a [session](./sessions.md), opened with a key or OAuth token scoped to the grantee project;
- an orchestration `agent` node;
- an ingestion rule's `agent_id`, as its converter, including one declared in a [formation](./formations.md) template.

Every other reference to an agent — a decider's or inline decision's `answerer`, an eval, a memory rule, a workflow dispatch — names one of the project's own agents only.

A turn through a share:

- **Runs on the publisher's configuration**: its instructions, provider credential or model route, version and rollout, tools and knowledge resolve in the publisher's project. Its own tools are called through the share, carrying `calling_project_id`: in the agent's turns, `tools:CallTool` on them is checked as if each were shared too, under the turn's authority (the caller's, or the agent's own `policy_ids` under `run_as: agent`). Outside a turn the grantee does not reach them.
- **Is governed by the grantee**: the grantee project's quotas, pause state and guardrails apply; the agent's own `guardrail_ids` name guardrails in the publisher's project and do not. The agent is offered no `write_memory` tool, so the grantee's conversation is never written into the publisher's memory store.
- **Is recorded in the grantee**: its generation, trace and content are the grantee project's, under its zero-retention mode, retention and purge; the publisher holds no copy. The generation listing's `agent_id` filter accepts the shared agent's id.
- **Is metered in the grantee**: its `llm_tokens` events belong to the grantee, with `publisher_project_id` naming the publisher and `ai_provider_id` the publisher's provider, priced from the publisher's price book; `agent_id` on the event listing and the rollup accepts the shared agent's id. See [Usage](./usage.md#calls-through-a-share).

A turn that pauses for client tool outputs or a tool-call approval is resumed on the agent's own routes, which a grantee-scoped credential does not reach.

Deleting the agent in the publisher's project leaves the grantee's records in place: its generations, traces and sessions keep `agent_id`, and a session whose agent is gone answers a new turn with `400 AGENT_NOT_FOUND`.

### Using a shared AI provider

Once a project accepts a share of an AI provider, the project names it by id wherever it names a provider: an agent's `ai_provider_id`, a [model route](./model-routes.md) target, a chat, a chat completion override, a memory rule, an eval judge and a [formation](./formations.md) resource. Without an accepted share the same id is `400 AI_PROVIDER_NOT_FOUND`.

A model call through the share:

- **Runs on the publisher's credential**: its secret, `base_url`, `config` and model aliases.
- **Is governed by the grantee**: the call is recorded in the grantee project, under its quotas and retention.
- **Is metered in the grantee**: its `llm_tokens` events belong to the grantee, with `ai_provider_id` naming the shared provider, priced from the publisher's price book. `require_priced_model` on the provider refuses an unpriced model before the call. See [Usage](./usage.md#calls-through-a-share).
- **Hides the vendor's answer**: a vendor failure is `502 SHARED_AI_PROVIDER_ERROR` with a generic message, without the vendor's status or body.

The grantee reads the provider's projection with [`GET /api/v1/ai-providers/{ai_provider_id}`](/docs/api/ai-providers/get-ai-provider). Updating, deleting, pricing it and listing its vendor models stay the publisher's: those routes answer `404` to the grantee.

### Accepted shares are dependents

[`DELETE /api/v1/tools/{tool_id}`](/docs/api/tools/delete-tool) answers `409 TOOL_HAS_DEPENDENTS`, [`DELETE /api/v1/agents/{agent_id}`](/docs/api/agents/delete-agent) answers `409 AGENT_HAS_DEPENDENTS` and [`DELETE /api/v1/ai-providers/{ai_provider_id}`](/docs/api/ai-providers/delete-ai-provider) answers `409 AI_PROVIDER_HAS_DEPENDENTS` while another project has an active acceptance of a live share, with `meta.accepted_share_count`. `force=true` revokes the shares, then deletes. Any delete of a shared resource revokes its remaining shares, accepted or not.

Deleting a consumer project removes its acceptances; deleting the publisher project with `force=true` removes its shares.

## Configuration

| Environment Variable  | Required | Description                                   |
| --------------------- | -------- | --------------------------------------------- |
| `SHARES_ALLOW_PUBLIC` | No       | `true` allows `grantee: "*"`. Off by default. |

## Examples

### Share a tool with another project

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-share \
  --project-id proj_P \
  --resource "srn:project/proj_P/tool/tool_OCR" \
  --grantee proj_Q
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.shares.createShare({
  body: {
    project_id: 'proj_P',
    resource: 'srn:project/proj_P/tool/tool_OCR',
    grantee: 'proj_Q',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/shares \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_P", "resource": "srn:project/proj_P/tool/tool_OCR", "grantee": "proj_Q"}'
```

</TabItem>
</Tabs>

### Accept it as the grantee

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine accept-share --share-id shr_ABC --project-id proj_Q
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.shares.acceptShare({
  path: { share_id: 'shr_ABC' },
  body: { project_id: 'proj_Q' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/shares/shr_ABC/accept \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_Q"}'
```

</TabItem>
</Tabs>

### Cut one consumer

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-share-acceptances --share-id shr_ABC --status active
naturali-engine revoke-share-acceptance --share-id shr_ABC --acceptance-id shr_acc_XYZ
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: acceptances } = await naturaliEngine.shares.listShareAcceptances({
  path: { share_id: 'shr_ABC' },
  query: { status: ['active'] },
});

const { data, error } = await naturaliEngine.shares.revokeShareAcceptance({
  path: { share_id: 'shr_ABC', acceptance_id: 'shr_acc_XYZ' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/shares/shr_ABC/acceptances?status=active" \
  -H "Authorization: Bearer <token>"

curl -X POST https://api.example.com/api/v1/shares/shr_ABC/acceptances/shr_acc_XYZ/revoke \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
