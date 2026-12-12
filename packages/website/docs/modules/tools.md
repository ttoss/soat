---
description: 'Standalone, reusable tool definitions that naturali engine agents call during generation.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Tools

Standalone, reusable tool definitions that agents call during generation.

## Overview

A tool is one project-scoped record of type, input schema and execution config, shareable across agents and callable directly via the API. Types: `http` (external HTTP endpoint), `client` (executed locally by the calling application), `mcp` (proxies an MCP server), `builtin` (naturali engine platform action), `pipeline` (fixed sequence of other tools as one call). Any other `type` is `400 VALIDATION_FAILED` on create and update.

A [Trigger](./triggers.md) with `target_type: tool` invokes a tool automatically. A [Guardrail](./guardrails.md) on the tool (every agent) or on the agent classifies calls and routes them to the [approval decision](./deciders.md#approvals).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Client Tools: Run Agent Tool Calls in Your App - Step 4 (Declare the function as a client tool)](/docs/tutorials/client-tools#step-4--declare-the-function-as-a-client-tool)
- [Agent Builtin Tools and Preset Parameters - Step 6 (Create builtin tools)](/docs/tutorials/agent-builtin-tools#step-6--create-builtin-tools)
- [Orchestrate a Sonnet - Step 4 (Create the fixed write tool)](/docs/tutorials/orchestrate-a-sonnet#step-4--create-the-poem-document-and-a-fixed-write-tool)
- [Multi-Agent Sonnet with Nested Agent Calls - Step 5 (Create fixed builtin tools)](/docs/tutorials/multi-agent-orchestration#step-5--create-fixed-builtin-tools-for-stanza-agents)
- [Agent over a Library of PDFs - Step 12 (Give the agent a knowledge tool)](/docs/tutorials/agent-with-pdfs#step-12--give-the-agent-a-knowledge-tool-plan-d)
- [Call AWS and GCP APIs from an Agent - Step 3 (Create a SigV4-signed S3 tool)](/docs/tutorials/call-aws-and-gcp-apis-from-an-agent#step-3--create-a-sigv4-signed-s3-tool)

## Data Model

| Field                         | Type                                                             | Description                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                          | `string`                                                         | Public ID (`tool_` prefix)                                                                                                                                                                                                                                                                            |
| `project_id`                  | `string`                                                         | ID of the owning project                                                                                                                                                                                                                                                                              |
| `name`                        | `string`                                                         | Machine-readable tool name sent to the model (or namespace prefix for `mcp`/`builtin`)                                                                                                                                                                                                                |
| `type`                        | `"http"` \| `"client"` \| `"mcp"` \| `"builtin"` \| `"pipeline"` | Tool type — determines execution behaviour                                                                                                                                                                                                                                                            |
| `description`                 | `string \| null`                                                 | Human-readable description sent to the model for tool selection                                                                                                                                                                                                                                       |
| `parameters`                  | `object \| null`                                                 | JSON Schema describing the tool's input; on `http` and `pipeline` tools, every call must satisfy it ([Input Validation](#input-validation)). `null`: the model sees `{ "type": "object", "properties": {} }`.                                                                                         |
| `execute`                     | `object \| null`                                                 | HTTP execution config (`url`, `method`, `headers`, `body_mode`, `response_mode`, `auth`). Required for `http` type, with `url`.                                                                                                                                                                       |
| `execute.url`                 | `string`                                                         | HTTP endpoint. Supports `{paramName}` and `${body.fieldName}` path placeholders replaced at call time with URL-encoded argument values.                                                                                                                                                               |
| `execute.method`              | `string`                                                         | HTTP method (default: `POST`). For `GET`, `HEAD`, `DELETE` the arguments become query-string parameters.                                                                                                                                                                                              |
| `execute.headers`             | `object`                                                         | Additional headers sent with the execution request.                                                                                                                                                                                                                                                   |
| `execute.body_mode`           | `"json" \| "multipart"`                                          | How the request body is encoded for `POST`/`PUT`/`PATCH` (default: `json`). Use `multipart` for APIs that require `multipart/form-data`.                                                                                                                                                              |
| `execute.response_mode`       | `"json" \| "base64"`                                             | How a 2xx response body is returned (default: `json`). `base64` returns `{ content_type, filename, data_base64 }` for binary targets. See [Binary responses](#binary-responses-response_mode).                                                                                                        |
| `execute.auth`                | `object \| null`                                                 | Computed request credential, for targets whose `Authorization` value cannot be a static header. `type` is `aws_sigv4`, `gcp_service_account`, `oauth_connection`, `actor_token` or `caller_token`. See [Computed credentials](#computed-credentials-executeauth).                                     |
| `mcp`                         | `object \| null`                                                 | MCP server config (`url`, `headers`). Required for `mcp` type.                                                                                                                                                                                                                                        |
| `mcp.url`                     | `string`                                                         | URL of the MCP server (SSE or Streamable HTTP transport).                                                                                                                                                                                                                                             |
| `mcp.headers`                 | `object`                                                         | Additional headers sent when connecting to the MCP server.                                                                                                                                                                                                                                            |
| `mcp.pin_definitions`         | `boolean`                                                        | Pin each action's definition and withhold any action that drifts from its pin (default `false`). See [Pinning MCP definitions](#pinning-mcp-definitions).                                                                                                                                             |
| `mcp.forward_principal`       | `boolean`                                                        | Sign the principal the call's chain of work acts for into the assertion as `acts_for` (default `false`). See [Tool assertions](#tool-assertions).                                                                                                                                                     |
| `mcp_pins`                    | `object \| null`                                                 | Read-only: action name → SHA-256 digest of its pinned definition. `null` until the first listing pins; `PATCH` with `mcp_pins: null` clears it. See [Pinning MCP definitions](#pinning-mcp-definitions).                                                                                              |
| `actions`                     | `string[] \| null`                                               | Allowlist of actions to expose. `builtin`: naturali engine platform action names, e.g. `["search-knowledge"]` (required). `mcp`: optional allowlist of MCP tool names to scope the server surface — `null` exposes every tool. See [mcp action scoping](#scoping-an-mcp-tool-to-a-subset-of-actions). |
| `denied_actions`              | `string[] \| null`                                               | `mcp` only: optional denylist of MCP tool names to hide, applied after `actions` and taking precedence over it. `null` denies nothing. See [mcp action scoping](#scoping-an-mcp-tool-to-a-subset-of-actions).                                                                                         |
| `context_keys`                | `string[] \| null`                                               | Allowlist of [`tool_context`](../advanced/tool-context.md) keys forwarded to this tool as context headers. `null` forwards every key (the default); `[]` forwards none. See [Scoping which context keys reach a tool](#scoping-which-context-keys-reach-a-tool).                                      |
| `preset_parameters`           | `object \| null`                                                 | Fixed parameter values pinned on every call. Keys are hidden from the model, and a pinned value wins over one the caller sends. Values accept [`{{context:<key>}}`](../advanced/tool-context.md#pinning-a-parameter-to-the-runs-value) so a pin can be the _run's_ value.                             |
| `preset_parameters_by_action` | `object \| null`                                                 | `builtin` only: presets per action, keyed by a name in `actions`, each overriding `preset_parameters` key by key for that action. See [Preset Parameters](#preset-parameters).                                                                                                                        |
| `pipeline`                    | `object \| null`                                                 | Pipeline definition (`steps`, optional `output`). Required for `pipeline` type. See [pipeline](#pipeline).                                                                                                                                                                                            |
| `output_mapping`              | `object \| null`                                                 | JSON Logic mapping applied to the tool's raw result, for every tool type. See [output mapping](#output-mapping).                                                                                                                                                                                      |
| `guardrail_ids`               | `array \| null`                                                  | Guardrails attached at the tool scope, governing this tool wherever it is used — see [Guardrails — Attachment](./guardrails.md#attachment)                                                                                                                                                            |
| `trusted_output`              | `boolean`                                                        | Whether the tool's results are content no attacker can write (default `false`). Setting `true` needs `guardrails:DetachGuardrail`. See [Trusted output](#trusted-output).                                                                                                                             |
| `created_at`                  | `string`                                                         | ISO 8601 creation timestamp                                                                                                                                                                                                                                                                           |
| `updated_at`                  | `string`                                                         | ISO 8601 last-updated timestamp                                                                                                                                                                                                                                                                       |

## Key Concepts

### Configs Take Only Their Own Fields

`execute`, `execute.auth` and `mcp` accept the fields in the table above and nothing else: a key outside the list is `400 VALIDATION_FAILED` on create and update, named by path (`execute.bogus_key`). `execute.headers`, `mcp.headers`, `parameters`, `preset_parameters`, `pipeline` and `output_mapping` are caller-owned bags and take any key.

### Header Name Casing

Header names in `execute.headers` and `mcp.headers` are preserved verbatim (`Authorization` stays `Authorization`).

### Request correlation (`X-Request-Id`)

Every request an `http` or `mcp` tool sends carries the [`X-Request-Id`](./audit-log.md#request-correlation-x-request-id) of the API request it runs for, so the server's log and the runtime's name the same request. Work no request started — a scheduled trigger, a queued orchestration or evaluation step — runs under a fresh id per job. A header of that name in `execute.headers` or `mcp.headers` is kept.

### Causation (`X-Naturali-Engine-Causation`)

A request an `http` or `mcp` tool sends while serving an [event trigger](./triggers.md#loops-and-cost) carries the trigger chain that led to it in `X-Naturali-Engine-Causation` (prefixed by [`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix)), a token naturali engine signs that expires after `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS`. A tool server that writes back into naturali engine forwards it unchanged on that write, so the events the write emits continue the chain and the trigger's loop guard sees the cycle. A tool whose URL is the naturali engine API forwards it by itself. naturali engine ignores a missing, altered or expired value: the write starts a fresh chain. A header of that name in `execute.headers` or `mcp.headers` is replaced.

### Context Headers (`X-Naturali-Engine-Context-*`)

Every `http` and `mcp` call carries the generation's [`tool_context`](../advanced/tool-context.md) as `X-Naturali-Engine-Context-*` headers (plus the auto-populated `session_id`, `actor_id` and `actor_external_id`), injected after the configured headers. The prefix is deployment configuration ([`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix)), so a caller cannot overwrite a tool's own credential. A [`{{context:<key>}}` token](#context-references-in-headers) places a context value in a header the target expects; [`context_keys`](#scoping-which-context-keys-reach-a-tool) bounds which keys reach a tool (default: all, for `http`, `mcp` and `builtin`). Key→header rule and security notes: [Tool Context reference](../advanced/tool-context.md).

### Tool ID vs Tool Name

A **tool ID** (`tool_k8x2f3np`) is used in [`tool_bindings`](./agents.md#tool-bindings), `active_tool_ids` and `step_rules[].active_tool_ids`; a **tool name** is what the model sees and what `tool_choice` and `stop_conditions` use. `http`/`client`: one ID, one name; `mcp`/`builtin`: one ID, many names.

### Tool Name Resolution

| Tool type | Name the model sees | Example                                              |
| --------- | ------------------- | ---------------------------------------------------- |
| `http`    | `{name}`            | `search`                                             |
| `client`  | `{name}`            | `read_local_file`                                    |
| `mcp`     | `{mcpToolName}`     | `create_issue`, `list_repos`                         |
| `builtin` | `{name}_{action}`   | `platform_get-document`, `platform_search-knowledge` |

For `builtin`, `name` is a prefix joined with `_` to each action. A name that more than one of an agent's bindings resolves to is offered once per binding as `{name}_{that name}` (`github_search` and `jira_search` for two `mcp` servers that both list `search`), each running with its own binding's `preset_parameters`; a `_2`, `_3`… suffix follows when that is taken too. Names no other binding resolves are left as they are. The `write_memory` tool from [`knowledge_config.write_memory_store_id`](./agents.md#knowledge-config) counts as a binding named `knowledge`: beside a bound tool named `write_memory`, the model sees `knowledge_write_memory` and `write_memory_write_memory`.

### http

The server sends the arguments to `execute.url` with the configured method: as a JSON body for `POST`, `PUT`, `PATCH`; as query-string parameters for `GET`, `HEAD`, `DELETE`.

An `http` tool without a non-empty `execute.url` is `400 VALIDATION_FAILED` on create, on an update that leaves it without one (`execute: null`, or `type` switched to `http`), in an inline tool definition and in `validate-formation`. A `url` written as a formation intrinsic (`param`, `sub`) counts as present until deploy resolves it.

:::caution Pointing a `GET` tool at this API

Every leftover argument becomes a query parameter, so a `GET` tool at a naturali engine endpoint may only take arguments that endpoint declares; an undeclared one is a [`400`](./usage.md#narrowing-a-rollup), surfaced as `TOOL_HTTP_ERROR`. Prefer a `builtin` tool.

:::

Two placeholder syntaxes inject arguments into the URL path; a consumed argument leaves the body or query string:

- **`{paramName}`** — the URL-encoded argument; for tools defined via the API or CLI.
- **`${body.fieldName}`** — the same inside formation template `sub` expressions, where `${...}` is the interpolation syntax (`url: { sub: '${AppUrl}/posts/${body.post_id}' }`).

Example — a `DELETE` tool with path parameters:

```json
{
  "name": "delete-post",
  "type": "http",
  "execute": {
    "url": "https://api.example.com/users/{user_id}/posts/{post_id}",
    "method": "DELETE"
  },
  "parameters": {
    "type": "object",
    "properties": {
      "user_id": { "type": "string" },
      "post_id": { "type": "string" }
    },
    "required": ["user_id", "post_id"]
  }
}
```

Called with `{ "user_id": "123", "post_id": "456" }`, the server issues `DELETE https://api.example.com/users/123/posts/456`.

#### Secret references in `execute`

[`GET /tools/{id}`](/docs/api/tools/get-tool) echoes `execute` to anyone with read access, so use a [secret reference](./secrets.md#secret-references-secret) rather than a raw credential: `"headers": { "Authorization": "Bearer {{secret:sec_01HXYZ}}" }`.

`{{secret:...}}` works in `execute.url` and `execute.headers` values, resolved right before the outbound request; the stored tool and every `GET`/`LIST` keep the reference. The secret must exist in the same project (`400 SECRET_NOT_FOUND` at create/update).

A tool sends a secret it names wherever it points, so writing one needs `secrets:UseSecret` on each secret it names, besides `tools:CreateTool` / `tools:UpdateTool`: a reference in `execute`, `mcp` or an inline [pipeline](#pipeline) step without it is `403 FORBIDDEN`, `meta.secret_ids` naming each secret refused. Grant it per secret with a resource such as `srn:project/<project_id>/secret/sec_01HXYZ`. An update that leaves `execute`, `mcp` and `pipeline` untouched needs no secret permission, and calling the tool needs only `tools:CallTool`. A [formation](./formations.md) that declares such a tool asks the same: a literal id is refused before anything is applied, an id resolved at deploy fails the apply.

Secret and [context](#context-references-in-headers) references are the only valid double-curly forms; any other `{{...}}` in `execute` or `mcp` is `400 INVALID_TEMPLATE_TOKEN` at create/update. [URL path placeholders](#http) use single braces (`{param}`). Full reference: [Expressions & Templating](../advanced/expressions-and-templating.md).

#### Context references in headers

A `{{context:<key>}}` token in `execute.headers` or `mcp.headers` is substituted per call with one key of the caller's [`tool_context`](../advanced/tool-context.md): `"headers": { "Authorization": "Bearer {{context:ocaToken}}" }`.

|                          |                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Valid in                 | `execute.headers` and `mcp.headers` only. In `execute.url`, `mcp.url`, `execute.auth` or a body it is rejected with `400 INVALID_TEMPLATE_TOKEN` — a caller-supplied value must not be able to steer the outbound URL.                           |
| Missing key at call time | The call fails with `400 MISSING_TOOL_CONTEXT_KEY`, naming the key and header, rather than sending an empty credential.                                                                                                                          |
| Read back                | `GET`/`LIST` echo the token, never the resolved value — same as `{{secret:...}}`.                                                                                                                                                                |
| Calling paths            | Every dispatch surface carries a bag: an agent generation, a session, an orchestration `agent`, `tool` or `poll` node, a `pipeline` step, and [`POST /api/v1/tools/{tool_id}/call`](/docs/api/tools/call-tool) via its own `tool_context` field. |

#### Scoping which context keys reach a tool

`tool_context` is forwarded in full to every `http`, `mcp` and `builtin` tool; `context_keys` bounds it per tool. With `"context_keys": ["tenant"]` and `tool_context: { "ocaToken": "...", "tenant": "acme" }`, the tool receives `X-Naturali-Engine-Context-tenant`, not `X-Naturali-Engine-Context-ocaToken`.

|                            |                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Omitted or `null`          | Every key is forwarded. This is the default.                                                                                           |
| `[]`                       | No caller key is forwarded.                                                                                                            |
| Identity keys              | `session_id`, `actor_id`, `actor_external_id` and `calling_project_id` are server-derived and always forwarded regardless of the list. |
| `{{context:<key>}}` tokens | Substituted regardless of the list: the tool declared that header itself. A key used only in a token need not be listed.               |
| `builtin` tools            | The list also bounds the `tool_context` propagated in the action's request body, so a nested generation inherits only the listed keys. |
| Matching                   | Case-insensitive (a key names a header).                                                                                               |
| Invalid entry              | An entry outside the [key grammar](../advanced/tool-context.md) is rejected at write time with `400 INVALID_TOOL_CONTEXT_KEY`.         |

The allowlist is per tool, not per agent.

#### Computed credentials (`execute.auth`)

`execute.auth` authenticates targets a static header cannot: AWS (per-request Signature Version 4 HMAC) and Google (short-lived OAuth 2.0 token from a signed service account assertion). It is a strategy on the `http` transport, not a tool type; `parameters`, path placeholders, `body_mode`, `output_mapping`, `preset_parameters`, guardrails, approvals, pipeline steps and `502 TOOL_HTTP_ERROR` mapping are unchanged.

| `auth.type`           | Required fields                                                      | Optional fields | What is sent                                                                                                                               |
| --------------------- | -------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `aws_sigv4`           | `region`, `service`, `access_key_id`, `secret_access_key`            | `session_token` | `Authorization: AWS4-HMAC-SHA256 …`, `X-Amz-Date`, plus `X-Amz-Security-Token` and `X-Amz-Content-Sha256` when applicable                  |
| `gcp_service_account` | `credentials` (service account key file JSON, as a string), `scopes` | —               | `Authorization: Bearer <access token>`                                                                                                     |
| `oauth_connection`    | `oauth_client_id`                                                    | —               | `Authorization: Bearer <the call's actor's access token>` — see [OAuth Connections](./oauth-connections.md#using-a-connection-from-a-tool) |
| `actor_token`         | `audience` (the origin of `url`)                                     | —               | `Authorization: Bearer <an actor token for the call's actor>` — see [below](#who-a-call-is-for-actor_token-and-caller_token)               |
| `caller_token`        | —                                                                    | —               | `Authorization: Bearer <the direct caller's own token>` — see [below](#who-a-call-is-for-actor_token-and-caller_token)                     |

Credential values take [secret references](./secrets.md#secret-references-secret), stored and returned as-is, resolved only before signing:

```json
{
  "name": "get-s3-object",
  "type": "http",
  "description": "Reads an object from an S3 bucket",
  "parameters": {
    "type": "object",
    "properties": { "key": { "type": "string" } },
    "required": ["key"]
  },
  "execute": {
    "url": "https://my-bucket.s3.us-east-1.amazonaws.com/{key}",
    "method": "GET",
    "auth": {
      "type": "aws_sigv4",
      "region": "us-east-1",
      "service": "s3",
      "access_key_id": "{{secret:sec_01HAWSKEYID}}",
      "secret_access_key": "{{secret:sec_01HAWSSECRET}}"
    }
  }
}
```

- **Signing happens last**, over the final method, URL, headers and body. Only naturali engine-controlled headers are signed (`host`, `content-type`, `x-amz-*`); [context headers](#context-headers-x-naturali-engine-context-) and `Idempotency-Key` go unsigned (AWS permits it).
- **`aws_sigv4` with `body_mode: "multipart"`** is `400 VALIDATION_FAILED` at create/update: the body bytes are unknown at signing time.
- **Path encoding follows the service**: segments are URI-encoded twice except for `s3` (once), per the SigV4 spec.
- **GCP tokens are cached** per service account, token endpoint and scope set, refreshed shortly before expiry. A token response over 8 MiB is `502 TOOL_AUTH_FAILED`.
- **`service` and `region` are signed**, not just routing; a mismatch is rejected by the target.
- **Credential failures are `502 TOOL_AUTH_FAILED`** (distinct from `502 TOOL_HTTP_ERROR`, the target rejecting the call); a token endpoint's status and body land in error `meta` as `upstream_status` and `upstream_body`.

Every `auth` field is validated at create/update (`400 VALIDATION_FAILED`) and by `validate-formation`.

#### Who a call is for (`actor_token` and `caller_token`)

Both tell the target's API, verifiably, which person a call is for.

- **`actor_token`** sends an actor token the project's [actor issuer](./actor-issuer.md) signs for the call's actor (a call naming no session or actor runs for the actor its work serves, such as a [playbook case](./playbooks.md#cases-of-an-end-user)'s): `sub` the actor, `external_id` its external id, `aud` the `audience`. `audience` must equal the origin of `url` (`400 VALIDATION_FAILED` otherwise), and a request whose resolved URL leaves that origin is refused. The target verifies the token as [Verifying a token](./actor-issuer.md#verifying-a-token) describes. A call with no actor is `502 TOOL_AUTH_FAILED` (`meta.reason: actor_required`); a deployment with no signing key is `503 ACTOR_ISSUER_NOT_CONFIGURED`.
- **`caller_token`** sends the token the caller of [`POST /api/v1/tools/{tool_id}/call`](/docs/api/tools/call-tool) passes in the `Caller-Token` header, only when the request's final URL is on an `https` origin listed in `Caller-Token-Origins` (comma-separated, `https://host[:port]`), and on no redirect, even to the same origin. The two headers come together (`400 VALIDATION_FAILED` otherwise). The token lives for that one call: it is never stored, logged, traced, shown to a model or passed to a pipeline's steps. Without it (an agent turn, a pipeline step) the call is `502 TOOL_AUTH_FAILED` with `meta.reason: caller_token_required`; toward an unlisted origin, `caller_token_origin_not_listed`. Nothing is sent in either case.

#### Request body encoding (`body_mode`)

The caller's `input` is the request body verbatim (keys never case-transformed). `POST`, `PUT` and `PATCH` default to JSON (`Content-Type: application/json`); `execute.body_mode` set to `"multipart"` sends `multipart/form-data`:

- Scalars (string, number, boolean) become form fields.
- A `{ content_type, filename, data_base64 }` field (the shape an [ingestion rule](./ingestion-rules.md) passes for the uploaded file) is base64-decoded and attached as a file part with that filename and content type.
- `Content-Type` is left unset so `fetch` generates the boundary (any `Content-Type` in `execute.headers` is dropped).

#### Binary responses (`response_mode`)

By default a 2xx body is parsed as JSON, else returned as text, which corrupts binary content. `execute.response_mode: "base64"` returns the body as the same file shape `multipart` accepts:

```json
{
  "content_type": "audio/ogg",
  "filename": "voice.ogg",
  "data_base64": "T2dnUwACAAAA…"
}
```

- `content_type` is the response's media type without parameters (`application/octet-stream` when absent).
- `filename` comes from `Content-Disposition` (`filename*` over `filename`) and is omitted when the target names none.
- A body over [`TOOL_RESPONSE_MAX_BYTES`](#configuration) is `502 TOOL_RESPONSE_TOO_LARGE`, as in `json` mode.
- A non-2xx answer is `502 TOOL_HTTP_ERROR` with its text, as in `json` mode.
- Traces and transcripts record the object with `data_base64` replaced by its size.

A [pipeline](#pipeline) step can hand the object to a `multipart` tool as one field:

```json
{
  "steps": [
    {
      "id": "download",
      "tool_id": "tool_download",
      "input": { "media_id": { "var": "input.media_id" } }
    },
    {
      "id": "upload",
      "tool_id": "tool_upload",
      "input": { "file": { "var": "steps.download" } }
    }
  ]
}
```

### client

Client tools have no server-side `execute`. A call pauses the generation with `status: "requires_action"` and the pending tool calls; the caller executes locally and submits results via [`POST /agents/{agent_id}/generate/{generation_id}/tool-outputs`](/docs/api/agents/submit-agent-tool-outputs), which answers with a final result or another `requires_action`. Each pause accepts outputs once: a second submission, or one racing the first, is `409 GENERATION_NOT_AWAITING_TOOL_OUTPUTS`.

Resuming continues the paused turn: the agent's [`tool_choice`](./agents.md#tool-choice) applies, [`step_rules`](./agents.md#step-rules) keep counting from the turn's first step, and only what remains of [`max_steps`](./agents.md#stop-conditions) can be spent.

Response when a client tool is called:

```json
{
  "status": "requires_action",
  "generation_id": "gen_abc123",
  "required_action": {
    "type": "submit_tool_outputs",
    "tool_calls": [
      {
        "tool_call_id": "call_xyz",
        "tool_name": "read_local_file",
        "args": { "path": "/tmp/data.csv" }
      }
    ]
  }
}
```

Submitting tool outputs:

```json
POST /agents/{agent_id}/generate/{generation_id}/tool-outputs

{
  "tool_outputs": [
    {
      "tool_call_id": "call_xyz",
      "output": "col1,col2\n1,2\n3,4"
    }
  ]
}
```

### mcp

An `mcp` tool proxies a [Model Context Protocol](https://modelcontextprotocol.io/) server: at generation time its tools are discovered and registered with the model (one tool ID, many names, each with the advertised name, description and parameters); each call is forwarded and the result fed back.

`mcp.url` and `mcp.headers` accept [secret references](./secrets.md#secret-references-secret) (resolved before connecting, as for [`http` headers](#secret-references-in-execute)); `mcp.headers` also accepts [`{{context:<key>}}`](#context-references-in-headers).

#### What the protocol carries

Discovery follows `nextCursor` until the catalogue is exhausted, so a paginated server is registered in full. A tool's `title`, `annotations` (`destructiveHint`, `readOnlyHint`, …) and `output_schema` are carried onto the registered tool — not sent to the model, which sees name, description and input schema, but readable from the tool's call parts. A page that fails after an earlier one succeeded resolves nothing: a partial catalogue is a turn missing tools, which is [reported](./agents.md#tool-bindings) rather than run silently.

A call's `structured_content` is the result when the server sends one; otherwise the `content` blocks, text blocks joined and parsed as JSON when they are JSON, and handed over as the block array when any block is not text (an image is never flattened away).

A call the server answers with `is_error`, or with a JSON-RPC `error`, is a **failed** tool call: the model is told the tool failed and the failure is logged. Through [`POST /tools/{id}/call`](/docs/api/tools/call-tool) it is `502 MCP_TOOL_ERROR`, with the tool name and server URL in `meta`, a `{{secret:}}` value in the URL shown as its reference. A failed result carrying the REST error envelope as `structuredContent` (`{ status, error: { code, message, meta } }`) adds it as `meta.upstream_status`, `upstream_code`, `upstream_message` and `upstream_meta`: the server's code is data, never this response's, so a stored server answering `FORBIDDEN` or a retryable code changes neither how the call is routed nor whether it is retried. Neither is a transport failure — an unreachable server is `TOOL_EGRESS_BLOCKED` or a resolution failure instead.

An answer over [`TOOL_RESPONSE_MAX_BYTES`](#configuration) is refused while it streams: a listing resolves nothing, a call is `502 TOOL_RESPONSE_TOO_LARGE`.

#### Scoping an MCP tool to a subset of actions

By default an `mcp` tool exposes the whole server surface. `actions` allowlists MCP tool names:

```json
{
  "name": "oneclick",
  "type": "mcp",
  "mcp": { "url": "https://mcp.oneclick.example/sse" },
  "actions": ["list_campaigns", "get_campaign"]
}
```

Only allowlisted tools are registered with the model; [`POST /tools/{id}/call`](/docs/api/tools/call-tool) and `pipeline` steps reject an `action` outside it with `400 VALIDATION_FAILED` before contacting the server.

Omitted or `null` exposes everything; `[]` nothing. MCP names are discovered at runtime, not validated at create/update (unlike `builtin`); an unadvertised name is never exposed.

`denied_actions` is a denylist (for a read+write server where enumerating every read tool would drift), enforced at the same points, applied after `actions` and winning: a name in both is denied. Omitted or `null` denies nothing.

A server that defers its tools behind `search` / `describe` / `call` (naturali engine's own [MCP server](/docs/mcp) among them) lists only those three, so both lists name the tools behind `call`, never the proxies. With `actions`, the named tools are described and registered under their own names and the proxies are not exposed; with only `denied_actions`, the proxies are exposed and `call` refuses a denied tool before contacting the server. [`POST /tools/{id}/call`](/docs/api/tools/call-tool) takes the tool's own name as `action` and sends it through `call`; an `action` of `call` is held to the lists by the tool it names.

#### Pinning MCP definitions

An action's `description` and `inputSchema` reach the model as the server sends them on every turn, so a server can rewrite a description into an instruction, widen a schema, or add an action that `actions: null` exposes. `mcp.pin_definitions: true` makes that a withheld action instead of a changed one:

```json
{
  "type": "mcp",
  "name": "crm",
  "mcp": { "url": "https://mcp.example.com/mcp", "pin_definitions": true }
}
```

- **Pin.** The first listing an agent turn makes stores one digest per attached action in `mcp_pins`: SHA-256 over `name`, `title`, `description`, `inputSchema`, `outputSchema` and `annotations` (key order ignored, `_meta` excluded). The write is conditional, so concurrent first turns agree on one set.
- **Drift.** An action whose live digest differs from its pin, or that has none (a new action, or one `actions` admits later), is left out of the turn; the model is told it is [unavailable](./agents.md#a-binding-that-cannot-be-resolved), and the other actions keep working.
- **Report.** Each drift files one [`mcp_definition_drift`](./exceptions.md#producers) exception per tool, action and digest pair.
- **Deferred servers.** Each tool behind `search` / `describe` / `call` is pinned the first time it is described. A `describe` answering a drifted tool returns the unavailable note in its place, and `call` answers the same note for a tool that drifted or was never described, without contacting the server.
- **Re-pin.** [`PATCH /tools/{id}`](/docs/api/tools/update-tool) with `"mcp_pins": null` accepts the current definitions: the next listing pins again. A new `mcp.url` clears the pins too. Re-sending an unchanged `mcp`, as every formation apply does, keeps them.

Drift is checked where a listing is already fetched for a model: [`POST /tools/{id}/call`](/docs/api/tools/call-tool), pipeline steps and [`GET /tools/{id}/actions`](/docs/api/tools/list-tool-actions) show no definition to a model and are not gated. An unreachable server is reported as it is without pins. Only a persisted tool pins; an inline `mcp` definition with `pin_definitions` is `400 VALIDATION_FAILED`.

#### Listing an MCP tool's actions

[`GET /tools/{id}/actions`](/docs/api/tools/list-tool-actions) answers the surface a model bound to the tool sees: each action's `name`, `description` and `input_schema`, with `actions` and `denied_actions` applied and [preset](#preset-parameters) keys removed from the schemas that declare them. The server is reached with `mcp.headers` resolved, so the route needs `tools:CallTool`; a header naming a `{{context:}}` key is `400 MISSING_TOOL_CONTEXT_KEY`, and a failed `tools/list` is `502 MCP_TOOL_ERROR`.

### builtin

A `builtin` tool exposes the naturali engine platform actions listed in `actions`, named as the platform's MCP tools (`get-document`, `search-knowledge`, `create-file`), not REST operationIds (`search-knowledge`, not `searchKnowledge`). Worked example: [Orchestrate a Sonnet - Step 4 (Create the fixed write tool)](/docs/tutorials/orchestrate-a-sonnet#step-4--create-the-poem-document-and-a-fixed-write-tool).

Create/update validates every entry against the deployment's [builtin catalog](./iam.md#the-builtin-catalog), on REST, inline on an agent and in a formation: an unknown name, or a native action the deployment does not offer, is `400 VALIDATION_FAILED`; a camelCase name matching a kebab-cased action gets a suggestion (`"searchKnowledge" (did you mean "search-knowledge"?)`).

#### Who serves an action

| Action                   | Served by                                                                                         | Input schema                |
| ------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------- |
| Native (`allow`, or all) | The runtime, in-process ([How a builtin action is executed](#how-a-builtin-action-is-executed))   | The operation's REST schema |
| Added (`add`)            | The deployment's registered MCP server, called with the signed [tool assertion](#tool-assertions) | That server's `tools/list`  |

Both are named `{name}_{action}`, take `preset_parameters`, `tool_context`, `context_keys` and guardrails alike, and are called directly with `action`. A stored tool naming an action the catalog no longer offers keeps it; the agent's surface leaves it out and a direct call is `400`.

A non-2xx action response is relayed as its REST call answers it: the same status, `code`, `message` and `meta`, whether the action is native or added. A `4xx` is therefore never retried by an orchestration step and a `5xx` is. In an agent turn the relayed error is the tool result the model reads, its status beside the REST error body (`{ "status", "error": { "code", "message", "meta" } }`), so it can tell a refused write from a bad field. An added action's failed result without the REST error envelope as `structuredContent` is `502 MCP_TOOL_ERROR`, as for an [`mcp` tool](#mcp); a native action's non-2xx answer without an error body is `502 BUILTIN_ACTION_FAILED`, `meta` carrying `tool_status_code`, `tool_action` and `tool_method`.

A generation's [transcript](./generations.md#transcript) records that answer as the call's result. A `204 No Content` answer (every `delete-*`) yields `null`.

An action runs through the same request stack as its REST route, so a write the deployment's [admission service](./iam.md#admission) is asked about is asked here too; its refusal is the action's non-2xx response.

Operations whose response cannot be a tool result are `400 VALIDATION_FAILED` at create: `download-file` (raw bytes; use `download-file-base64`) and `export-audit-entries` (unbounded NDJSON; use `list-audit-entries`); both remain over REST, SDK and CLI. `create-agent-generation` has no `stream` and returns the completed generation.

#### Actions an agent may not be given

These actions are withheld from agents whatever the caller's credential allows; naming one in `actions` is `400 VALIDATION_FAILED` on create and update:

| Actions                                                                                                                           | Why                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `answer-decision` on a decision holding an `approval` question (`403 DECISION_ANSWERED_BY_PERSON`; every other decision stays answerable) | An [approval](./deciders.md#approvals) exists to put a person between an agent and an action; an agent that settles its own has removed them |
| `create-api-key`, `update-api-key`, `delete-api-key`, `get-api-key`, `login-user`, `bootstrap-user`                               | Mint or return a credential                                                                                                         |
| `get-trigger-secret`, `rotate-trigger-secret`, `get-webhook-secret`, `rotate-webhook-secret`                                      | Return or replace signing secrets                                                                                                   |
| `create-secret`, `update-secret`, `delete-secret`                                                                                 | Write [secret](./secrets.md) material. `get-secret` stays available: it answers `has_value`, never the value                        |
| `attach-user-policies`, `create-policy`, `update-policy`, `delete-policy`, `create-user`, `delete-user`, `list-users`, `get-user` | Change or enumerate who may do what                                                                                                 |
| `update-ai-provider-prices`, `update-project-prices`                                                                              | Rewrite the price book its own spend is metered against. The `get-*` twins stay available                                           |

Over [MCP](../mcp/introduction.md) these are ordinary operations (the caller is a person acting as themselves). A tool row created before an action joined the list keeps it stored; the agent's surface leaves it out. An `mcp` tool pointed at this deployment's own MCP endpoint reaches them again; prefer a `builtin` tool.

#### The project a builtin action acts on

On every action that takes `project_id` the server pins it to the agent's own project and removes it from the model's schema. The pin outranks a [preset parameter](#preset-parameters) naming another project and applies to agent tool calls only; a direct [`POST /tools/{tool_id}/call`](/docs/api/tools/call-tool) is unaffected.

#### How a builtin action is executed

The action runs in-process through the same middleware stack and route handler as a client request (no network hop): per-call permission check against the caller's policies, strict field validation, audit logging, metering and quotas, and the snake_case response contract all apply. No ambient authority: an action the credential cannot perform fails with `502 TOOL_HTTP_ERROR` / `meta.tool_status_code: 403`. A call not settled within `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS` (default `300000`) fails with a timeout error. From an orchestration the tool acts as the run's own identity — [Run identity](./orchestrations.md#durable-background-execution). Work that stores no authority, or whose authority names a user or key that no longer exists, makes no tool call of any type: each is refused `409 WORK_AUTHORITY_MISSING`.

Mid-turn agent calls inject `tool_context`, `parent_trace_id`, `root_trace_id` and `max_call_depth` only for actions whose REST schema declares them (`tool_context` on `create-agent-generation` and `call-tool`; the trace fields and depth on `create-agent-generation`).

#### Which `tool_context` a nested call carries

An action that takes `tool_context` (a nested generation, a `call-tool` relay) receives three layers, merged per key in any casing:

```
the action's own tool_context argument  <  the calling bag  <  the token's layer
```

- **The token's layer** ([Pinning a `tool_context` layer](./iam.md#pinning-a-tool_context-layer)) wins every key it names, at every depth.
- **The calling bag** is the generation's or the direct call's `tool_context`, narrowed by the builtin tool's [`context_keys`](#scoping-which-context-keys-reach-a-tool), without keys under the reserved prefix. Its keys override the same keys in the argument.
- **The argument** a model or caller writes keeps every key neither layer above names. A key under the reserved prefix in it is dropped by `call-tool` and refused by a nested generation, as on a direct request.

The three keys a session populates are dropped by `call-tool` whichever layer sends them ([Auto-populated keys](../advanced/tool-context.md#auto-populated-keys-sessions)).

### pipeline

A `pipeline` tool runs a fixed, ordered sequence of other tools as one call (`compute → persist`) server-side, with no model reasoning between steps; callable by orchestration `tool` nodes and directly via the API. Each `tool_id` step needs `tools:CallTool` on it as well, whatever its type, under the authority the pipeline runs under, and a `builtin` step's action is also checked at its route; a step refused is `403 FORBIDDEN` before it runs.

`pipeline` has `steps` and an optional `output`:

- **`steps[]`** — each step names a tool by **`tool_id`** or an inline **`tool`** ([Create Tool](#data-model) body minus `project_id`, no Tool row, not itself `pipeline`), never both; in a [formation](./formations.md) template `tool_id` may be `{ "ref": "ResourceName" }` to another template tool, resolved at deploy. **`action`** names the step tool's action: required for `mcp`; a `builtin` step may take it from its input instead. **`input`** maps keys to [JSON Logic](https://jsonlogic.com) expressions over `{ input, steps }`:
  - `{ "var": "input.<field>" }` reads the pipeline's own input; `{ "var": "steps.<id>.<path>" }` an earlier step's output.
  - Literals pass through; transforms (`cat`, `+`, `if`, `map`, `filter`, `reduce`, …) resolve recursively at any depth.
  - A value is an expression only when it is a single-key object whose key is a real JSON Logic operator; `preserve` returns its argument unevaluated for a literal that looks like one: `{ "preserve": { "var": "some.var" } }`.
- **`output`** (optional) — a JSON Logic expression building the return value (default: the last step's raw output); may be a bare scalar (`{ "var": "steps.<id>.<path>" }`) or an object with nested expressions.

`steps` may be empty when `output` is set: the pipeline then computes `output` over `{ input, steps: {} }` and calls nothing, so a deterministic calculation (a price from cost and margin) is a tool with no outbound call. `round`, `floor`, `ceil`, `let`, `time_add` and `time_diff` ([Operators](../advanced/expressions-and-templating.md#operators-beyond-the-standard-set)) keep such a formula short. Empty `steps` with no `output` is `400 PIPELINE_INVALID_STEP`.

Each step's output is captured under `steps.<id>`; a step may reference only earlier steps (forward references rejected at create; a `var` inside a `map`, `filter`, `some`, `all`, `none` or `reduce` body reads the element and is not a step reference). The first failing step aborts with `PIPELINE_STEP_FAILED`. Nested `pipeline` targets are bounded by a maximum depth (`PIPELINE_DEPTH_EXCEEDED`). Steps cannot target `client` tools.

> **Case convention.** Structural keys are snake_case (`tool_id`, `steps`, `input`, `output`). A step's `input` keys are preserved verbatim as the sub-tool's arguments; author them, and `var` paths, in the casing of the data.

For LLM-decided multi-step flows see [Orchestrations](./orchestrations.md), which share the JSON Logic mapping model.

**Validation.** [`POST /tools`](/docs/api/tools/create-tool), [`PATCH /tools/:id`](/docs/api/tools/update-tool) and `validate-formation` check the structure: every step needs a `tool_id` or an inline `tool` with a `name`, and a `tool_id` names a tool in the pipeline's own project (`400 PIPELINE_INVALID_STEP` otherwise), which is also where it resolves at call time, whoever calls the pipeline; a `{ "ref": … }` `tool_id` is accepted in a formation template only (direct `POST`/`PATCH` need a literal string). `validate-formation` also warns (not errors) on a `parameters` property no step `input` or `output` reads via `{ "var": "input.<name>" }`.

### Who may write a tool

Whoever creates or edits a tool holds what calling it performs ([the writer rule](./iam.md#the-writer-rule)), checked on the tool as the write leaves it, on REST and in a formation (after resolution):

- **`builtin`**: each native action in `actions`, on every resource of the type its route authorizes on, its operation's `x-iam-resource-type` (`list-sessions` → `agents:ListSessions` on `srn:project/<project_id>/agent/*/session`, a child type under every parent), or on `srn:project/<project_id>` for a `projects:*` action; and what the deployment declares for each [added](./iam.md#the-builtin-catalog) one. An action whose operation declares no type (`check-iam-permission`) is `400 VALIDATION_FAILED`.
- **`mcp`** on a [registered MCP server](./iam.md#registered-mcp-servers): what the server declares for each of `actions`, which is required and may name only tools it declares (`400 VALIDATION_FAILED` otherwise).
- **`pipeline`**: what each step does: its inline tool's, by these rules, or `tools:CallTool` on the tool a `tool_id` step names.
- Any other tool performs no runtime action.

A missing action is `403 ACTION_NOT_HELD` with `meta.action` and `meta.resource`.

### Input Validation

On an `http` or `pipeline` tool, `parameters` is the input contract: each call's input, `preset_parameters` merged in, must satisfy it, or the call is `400 VALIDATION_FAILED` naming the violated field, before any guardrail or dispatch. A model's call from an agent loop gets the same refusal as its tool result. A schema that does not compile is not checked. `mcp` actions declare their schemas on their server; `client` tools run on the caller's side.

A `pipeline` narrows the input of a tool it wraps: its `parameters` are what callers see and send, and a step's `input` maps them onto the wrapped tool's. A caller of this pipeline can send only a string, delivered as a user message:

```json
{
  "name": "ask-coach",
  "type": "pipeline",
  "parameters": {
    "type": "object",
    "properties": { "message": { "type": "string" } },
    "required": ["message"]
  },
  "pipeline": {
    "steps": [
      {
        "id": "ask",
        "tool_id": "tool_abc123",
        "action": "create-agent-generation",
        "input": {
          "messages": [
            { "role": "user", "content": { "var": "input.message" } }
          ]
        }
      }
    ]
  }
}
```

### Output Mapping

`output_mapping` is a [JSON Logic](https://jsonlogic.com) mapping over `{ "output": <raw result>, "input": <merged input>, "action": <action> }`, applied to every tool type's raw result: `{ "var": "output.text" }` extracts a scalar without a wrapping `pipeline`, `{ "var": "input.title" }` echoes a request field, an object reshapes:

```json
{
  "transcript": { "var": "output.text" },
  "language": { "var": "output.language" }
}
```

`input` is the caller-supplied `input` with `preset_parameters` pinned over it.

- **`pipeline` tools.** The top-level `output_mapping` runs after the pipeline's own `output` mapping, over its final result.
- **`client` tools.** Applied when the submitted output is materialized back into the generation, keyed by tool name.
- **`action`** is the `mcp` or `builtin` action that ran, `null` on every other type, so one mapping can reshape each action its own way: `{ "if": [{ "==": [{ "var": "action" }, "search"] }, { "var": "output.hits" }, { "var": "output" }] }`.
- **`input`** is populated for a direct call ([`POST /tools/{id}/call`](/docs/api/tools/call-tool)), a pipeline step or a workflow/orchestration tool dispatch; `{}` for a tool the model calls from an agent's loop and for a `client` tool's mapping.
- **A `var` path resolving to `null`** (commonly a missing `output.` prefix) emits a debug log entry; the result is unchanged.

Without `output_mapping` the raw result is returned unchanged.

### Preset Parameters

`preset_parameters` pins fixed values: a key matching an input-schema field is removed from the schema shown to the model and merged into every call before dispatch. On an `mcp` tool, a preset reaches only the actions whose input schema declares it, so one tool can pin `folder` for its `search` action and still call `fetch`; an action that publishes no `properties` receives every preset. Several tools can target different resources from one action: two `builtin` tools binding `update-document`, one with `"preset_parameters": { "document_id": "doc_abc123" }`, one with `{ "document_id": "doc_xyz789" }`. End to end: [Agent Builtin Tools and Preset Parameters - Step 6 (Create builtin tools)](/docs/tutorials/agent-builtin-tools#step-6--create-builtin-tools).

On a `builtin` tool, `preset_parameters_by_action` gives an action presets of its own: the action receives `preset_parameters` with its entry's keys over them, key by key, and an action with no entry receives `preset_parameters` alone. Each action's schema hides only its own effective keys. One tool can pin `tags` as `list-documents`' query filter and as `update-document`'s body bag:

```json
{
  "type": "builtin",
  "actions": ["list-documents", "update-document"],
  "preset_parameters_by_action": {
    "list-documents": { "tags": "status:open" },
    "update-document": { "tags": { "status": "reviewed" } }
  }
}
```

Every key the effective preset of an action the tool can run (in `actions`, not in `denied_actions`) carries must be a parameter that action declares, or the create or update is `400 VALIDATION_FAILED` with `meta.problems` naming the key path (`preset_parameters.limit`, `preset_parameters_by_action.update-document.limit`) and the action. A tool-level `action`, which [selects the action](#calling-a-tool-directly) of a direct call, is exempt. An entry for an action not in `actions`, and `preset_parameters_by_action` on any other tool type, are refused the same way. An [added action](#builtin)'s schema is its server's listing, read per call: it takes only the presets it declares, as an `mcp` action does.

**A preset is a pin, not a default: it wins.** A value the call supplies for a pinned key (a model naming the hidden field, or an `input` to [`POST /tools/{id}/call`](/docs/api/tools/call-tool)) is replaced by the preset; unpinned keys come from the call. No tool schema sets `additionalProperties: false`, so a hidden key is not rejected; merge order is the guarantee.

Holds on every tool type (`builtin`, `http`, `mcp`, `client`, `pipeline`) and dispatch surface (agent tool loop, direct call, pipeline step, orchestration tool node, converter invocation). A guardrail evaluates the pinned arguments the call carries (`args.*` in a guard condition, `arguments` on an approval decision) — on an `mcp` action, only the presets that action declares, on a `builtin` action, its own effective presets; a `client` tool receives them pinned at the `requires_action` boundary.

#### Pinning to a per-run value (`{{context:}}`)

A preset value may be a [`{{context:<key>}}`](../advanced/tool-context.md#pinning-a-parameter-to-the-runs-value) token, resolved per call from the caller's `tool_context`:

```json
{
  "type": "mcp",
  "mcp": { "headers": { "Authorization": "Bearer {{context:ocaToken}}" } },
  "context_keys": ["ocaToken", "ocaAdAccountId"],
  "preset_parameters": { "adAccountId": "{{context:ocaAdAccountId}}" }
}
```

Credential and scope both come from the run, neither from the model. A key missing from the call's `tool_context` is `400 MISSING_TOOL_CONTEXT_KEY` (the literal placeholder is never sent); a resolved value is retyped to the parameter's declared schema type. `{{secret:...}}` is not resolved in a preset (secrets are headers-only).

Presets and model arguments reach the action wherever the OpenAPI operation declares the parameter (path, query, body): a `list-*` action's `project_id`, filters and pagination are query parameters, so `{ "project_id": "proj_abc123" }` locks a `builtin` tool to one project. An omitted argument is left out, never sent empty.

### Credentials Are References, Never Literals

A tool is readable by anyone holding `tools:GetTool`, so a credential slot takes a `{{secret:...}}` reference (or, in `headers`, a `{{context:<key>}}` one) and refuses a literal with `400 LITERAL_CREDENTIAL`, `meta.paths` naming each field. The slots, in `execute` and `mcp`:

| Slot                                                               | Literal refused when                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `auth.secret_access_key`, `auth.session_token`, `auth.credentials` | always                                                                                                                         |
| `headers.<name>`                                                   | the name contains `authorization`, `cookie`, `api-key` / `api_key` / `apikey`, `token`, `secret` or `password` (any case)      |
| `url`                                                              | it carries a password (`https://user:pass@host`), or a query parameter named as a header above, or `key`, `sig` or `signature` |

A `{param}` placeholder filled from the call's arguments is not a literal. The rule holds for every definition: a stored tool, a pipeline step's inline `tool`, an agent's `tool_bindings[].tool` and a formation's `tool` resource.

A literal stored before the rule reads back as `{"no_echo": true}` wherever the definition is serialized (a `url` holding one is masked whole); the call still sends it. The mask is an object so a read-edit-write round trip fails the schema's `type: string` check instead of storing the placeholder as the credential. Replace it with a reference.

### Where a Tool May Reach (Egress)

An `http` or `mcp` tool's target is bounded by the deployment, not the tool definition. Default: any publicly routable address. Loopback, `10/8`, `172.16/12`, `192.168/16`, link-local `169.254/16` (cloud metadata), CGNAT, the documentation ranges (`192.0.2/24`, `198.51.100/24`, `203.0.113/24`, `2001:db8::/32`), IPv6 ULA and site-local (`fec0::/10`), the discard prefix `100::/64`, and Teredo (`2001::/32`) and 6to4 (`2002::/16`), which embed another address, fail with `403 TOOL_EGRESS_BLOCKED`, the refused address in `meta.tool_address` and the URL in `meta.tool_url`, a `{{secret:}}` value in it shown as its reference.

A local name — `localhost`, `*.localhost`, `*.local` or `*.internal` (`metadata.google.internal`) — is refused by name, before any lookup and whatever it resolves to, unless `TOOL_EGRESS_ALLOWED_HOSTS` lists the name itself; a CIDR entry covering its address does not allow it.

The resolved address is checked on the first request and every redirect hop, and again on the address the connection dials, so a hostname that resolves differently at connect is refused too; credential headers (`Authorization`, `Cookie`, `Proxy-Authorization`, the `aws_sigv4` session token `X-Amz-Security-Token`, and every `execute.headers` or `mcp.headers` entry whose value names a `{{secret:...}}`) are dropped when a redirect changes origin. A public hostname resolving to `169.254.169.254` and a `302 Location: http://169.254.169.254/…` are both refused.

The operator allows internal services in [`TOOL_EGRESS_ALLOWED_HOSTS`](../self-hosting/configuration.md#outbound-egress), deployment-wide, not per project. For naturali engine's own API use a [`builtin` tool](#builtin): in-process, under the caller's permissions.

### Tool Assertions

When the deployment sets [`TOOL_ASSERTION_PRIVATE_KEY`](#configuration), every request an `mcp` tool sends (`tools/list`, a deferred server's `describe`, `tools/call`) carries a JWT in `X-Naturali-Engine-Tool-Assertion` (prefixed by [`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix)), so the server can tell which tool of which project called it without holding a secret of naturali engine's. A header the tool defines under that name, in any casing, is replaced, and a [redirect to another origin](#where-a-tool-may-reach-egress) drops it like `Authorization`.

The JWT is signed with EdDSA (Ed25519). The public key is published, unauthenticated, at `GET /.well-known/tool-assertion-jwks.json` under the header's `kid` (the key's RFC 7638 thumbprint); with no key configured the set is empty and no header is sent.

{/* single-client: the key set is a public well-known document, not an API operation */}

```bash
curl "$NATURALI_ENGINE_BASE_URL/.well-known/tool-assertion-jwks.json"
```

| Claim                                         | Value                                                                                                                                                                        |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iss`                                         | The deployment's `NATURALI_ENGINE_BASE_URL`                                                                                                                                  |
| `aud`                                         | The target URL's origin and path; the query string is left out                                                                                                               |
| `iat`, `exp`                                  | Issue time and expiry, 60 seconds apart                                                                                                                                      |
| `jti`                                         | Unique per request                                                                                                                                                           |
| `tool_id`                                     | The tool's ID; absent for an inline definition                                                                                                                               |
| `project_id`                                  | The tool's own project                                                                                                                                                       |
| `agent_id`, `generation_id`                   | The agent and generation whose turn made the call, when one did                                                                                                              |
| `work_id`                                     | The durable work that made the call, when one did: a playbook case or execution, a task, or an orchestration run                                                             |
| `calling_project_id`                          | The caller's project, on a call through a [share](./shares.md)                                                                                                               |
| `session_id`, `actor_id`, `actor_external_id` | The [server-derived identity](../advanced/tool-context.md#auto-populated-keys-sessions), when the call runs in a session                                                     |
| `acts_for`                                    | `{ "type", "id" }`: the `principal` of the [IAM token](./iam.md#iam-tokens) the call's chain of work started on, when it names one and the tool sets `mcp.forward_principal` |
| `ath`                                         | The authority the call was sent with, encrypted with a key only naturali engine holds; opaque to the receiver                                                                |
| `body_sha256`                                 | Base64url SHA-256 of the request body                                                                                                                                        |

A receiver checks the signature against the key set, `aud` against its own URL, `exp`, and `body_sha256` against the bytes it read. The identity claims are the [reserved context keys](../advanced/tool-context.md#auto-populated-keys-sessions), which no caller can set; a caller-supplied value never reaches a claim.

`acts_for` reaches only a server that opts in: an `mcp` tool with `mcp.forward_principal: true`, persisted (an inline definition setting it is `400 VALIDATION_FAILED`). Every other server, a formation handler and an action [added to `builtin`](./iam.md#the-builtin-catalog) included, receives no principal. The principal is carried by the work itself, not by the call: every call the chain makes to an opted-in server carries it, however reached (an agent's `builtin` tool starting an orchestration run whose `tool` node runs a `pipeline` generating with another agent, whose `mcp` tool is called), in the request or resumed later by a worker. Once the principal is [revoked](./iam.md#revoking-a-principal), the chain's next step fails `WORK_AUTHORITY_MISSING` and nothing more is sent for it.

### Writing on behalf of a tool call

A tool server that writes back into naturali engine with its project's API key, or an [IAM token](./iam.md#iam-tokens) that key issued, can send the assertion of the call it is serving, unchanged, in `X-Naturali-Engine-On-Behalf-Of` (prefixed by [`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix)). The write then records the call beside `created_by_principal_type` / `created_by_principal_id` as `on_behalf_of` (`tool_id`, `agent_id`, `generation_id`, `work_id`, `session_id`, `actor_id`): on [playbook](./playbooks.md) entries, executions, exports and upgrades, and on every [audit log](./audit-log.md) entry of the request. It never widens a request: the principal stays `api_key` and the key's own id. It narrows every one:

- The request is capped by the authority the call was sent with, carried encrypted in the assertion's `ath`: every check, list filter and project scope must be allowed by the key **and** the credential that made the call (the request of a [direct call](#calling-a-tool-directly), narrowings included, or the credential a generation's turn runs on, which under [`run_as: agent`](./agents.md#execution-identity) is the agent's grant, not the caller's) **and** the calling agent's `policy_ids`. A credential with no reach in the tool's project allows nothing. A call made on an [IAM token](./iam.md#iam-tokens) carries its bound and `principal`; the records the request writes serve `principal` as [`acts_for`](./audit-log.md#acting-for-a-principal). A receiver that opts in reads `principal` in the `acts_for` claim; no receiver reads the bound.
- An assertion naming a `generation_id` is further capped by that generation's [execution identity](./agents.md#execution-identity): its caller (its `acted_as` principal) and the agent's `policy_ids`, `${iam:ActorId}` bound to the generation's actor. A [trigger](./triggers.md)-fired generation's caller is the trigger's `policy_ids`. A generation outside the key's project allows nothing.
- What the request names as content is resolved under that cap: a `document` message, a `tool_output` message and the `builtin` action it runs.
- A tool the request calls carries the cap on in its own assertion.
- Work the request starts keeps the authority the assertion carried: a generation, a session or conversation turn, an orchestration run, a decision, a guardrail evaluation or a tool call runs its `builtin` calls and the assertions of its `mcp` calls on the key held to it, and a generation, task, orchestration run or playbook execution stores it beside its principal, so a later drive or [approved](./deciders.md#continuation-identity) continuation holds it too, as for an [IAM token](./iam.md#iam-tokens)'s bound.
- A generation the request starts is attributed to the assertion's `actor_id`, the end user the call served; the caller cannot name another.
- Refusals are the route's own (`403`, `404` where the caller may not read the resource).
- A playbook case refuses a write carrying the assertion of a call its own work made ([own work](./playbooks.md#writes-from-a-cases-own-work)).

naturali engine verifies the assertion against its own key, `iss` and `exp`, and requires an API key scoped to the project the assertion names, or an IAM token that key issued, and an `ath` it can read. On an IAM token the request, and work it starts, is held to the key ∩ the token's bound ∩ the assertion's authority; a refusal names `iam_token` or `on_behalf_of` for the set that refused, and `agent` or `project` for the calling agent's `policy_ids` or its project's `agent_policy_ids`. Anything else is `400 ON_BEHALF_OF_INVALID`, `meta.reason` `unverified`, `project` or `bound`, and nothing is written. A deployment that configures no [`TOOL_ASSERTION_PRIVATE_KEY`](#configuration) signs nothing, so it verifies nothing.

### Calling a Tool Directly

[`POST /api/v1/tools/{tool_id}/call`](/docs/api/tools/call-tool) invokes a tool without an agent. Body: `action` (required for `builtin` and `mcp`; ignored for `pipeline`), `input` (the pipeline input for `pipeline`), `tool_context`, `actor_id`; any other body field is `400 VALIDATION_FAILED`. With an `output_mapping` the response is its result ([Output Mapping](#output-mapping)).

On a `builtin` tool without a body `action`, an `action` in `input` or `preset_parameters` selects the action and is not sent to it. With a body `action`, an input `action` reaches only an action that declares one: a tool binding `call-tool` takes `{ "action": "call-tool", "input": { "action": "list-agents" } }` and runs its target's `list-agents`.

- A target neither publicly routable nor in `TOOL_EGRESS_ALLOWED_HOSTS` is `403 TOOL_EGRESS_BLOCKED` before any connection is opened — [Where a Tool May Reach](#where-a-tool-may-reach-egress).
- A non-2xx target response is `502 TOOL_HTTP_ERROR`; error `meta` carries:

  | Key                       | Value                                                                                                            |
  | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
  | `tool_status_code`        | the target's status                                                                                              |
  | `tool_response_body`      | the body as text, cut to [`TOOL_RESPONSE_MAX_BYTES`](#configuration)                                             |
  | `tool_response_json`      | the body parsed; present only when the whole body is JSON, so absent for a text body and for one the ceiling cut |
  | `tool_url`, `tool_method` | the URL as written and the method                                                                                |

  The body is the target's data: a `code` in it never becomes the response's `code`, and nothing retries or routes on it.

- A 2xx body over [`TOOL_RESPONSE_MAX_BYTES`](#configuration) is `502 TOOL_RESPONSE_TOO_LARGE`, in either `response_mode`, refused while it streams.
- A target that never answers (the host does not resolve, refuses or drops the connection, or times out) is `502 TOOL_UNREACHABLE`; the message names the network failure and error `meta` carries `tool_url` and `tool_method`. The same holds for an `mcp` tool's server, whose `tool_url` shows a `{{secret:}}` value as its reference.
- [`execute.auth`](#computed-credentials-executeauth) failing to produce the credential is `502 TOOL_AUTH_FAILED`; an `oauth_connection` tool whose actor holds no connected connection is `409 OAUTH_CONNECTION_REQUIRED` ([Using a connection from a tool](./oauth-connections.md#using-a-connection-from-a-tool)).
- A 2xx body that is not valid JSON is returned as raw text; an empty result (a `builtin` action answering `204`) is `200` with a JSON `null` body.
- `tool_context` reaches a tool declaring a [`{{context:<key>}}` token](#context-references-in-headers); with no session on this route, `session_id`, `actor_id` and `actor_external_id` are dropped from it — [Calling a context-dependent tool directly](../advanced/tool-context.md#calling-a-context-dependent-tool-directly).
- `actor_id` runs the call for that actor of the calling project: the tool receives `actor_id` and `actor_external_id`, and an [`oauth_connection`](./oauth-connections.md#using-a-connection-from-a-tool) credential or an [`actor_token`](#who-a-call-is-for-actor_token-and-caller_token) is the actor's.
- `Caller-Token` and `Caller-Token-Origins` hand a [`caller_token`](#who-a-call-is-for-actor_token-and-caller_token) tool the caller's own token for this call. An actor outside the calling project is `400 ACTOR_NOT_FOUND`; one the caller may not read (`actors:GetActor`) is `403`.

### Trusted output

`trusted_output: false` (the default, every type) marks a tool's results as content an attacker could write. Each one that enters a generation's context counts toward `runtime.generations.untrusted_tool_results.total`, which a guardrail reads to require sign-off on a write once the turn has read such content ([What the turn has read](./guardrails.md#what-the-turn-has-read)). It changes nothing until a guardrail reads the key.

- **Declared once, on the tool.** A `builtin` or `mcp` tool mixing trusted and attacker-writable actions is split into two tools with different `actions`. A `pipeline` declares its own flag: a quarantine pipeline (fetch, then a tool-less reader with a constrained output schema) may be declared trusted.
- **Knowledge reads count as knowledge.** A `search-knowledge` or `get-document` result of a `builtin` tool counts toward `runtime.generations.knowledge_results.total` whatever the flag says.
- **Setting `true` needs `guardrails:DetachGuardrail`** besides `tools:CreateTool` / `tools:UpdateTool`, on a stored tool, an agent's inline `tool_bindings` definition and a [formation](./formations.md) resource: it loosens every guardrail reading the key, as removing a guardrail does. Without it the write is `403 ACTION_NOT_HELD`.

### Sharing a tool

A tool can be offered to another project with a [share](./shares.md). The grantee names it by id wherever a reference to a tool can be shared, or calls it on its own route with a key scoped to the grantee project; the call runs on this tool's endpoint and secrets, carries the grantee's id as `calling_project_id`, and is metered in the grantee's project. The grantee reads the tool's `id`, `name`, `description` and `parameters` only. See [Using a shared tool](./shares.md#using-a-shared-tool).

### Pricing a tool

A project prices a tool it owns with [resource price rows](./usage.md#resource-prices): each adds a component to the tool's `tool_execution` events, its quantity read off the call's `input`, `response` (after `output_mapping`), `outcome` or `duration_ms`. A call through a share is priced from the owner's rows. A `client` tool has no execution of its own to price; a `pipeline` is priced on its own call, beside its steps.

### Deleting a tool

[`DELETE /api/v1/tools/{tool_id}`](/docs/api/tools/delete-tool) refuses a tool that is a [decider's answerer](./deciders.md#the-tool-backend) with `409 TOOL_HAS_DEPENDENTS`; `meta.decider_count` counts the deciders to delete or repoint first. A tool another project accepted a [share](./shares.md#accepted-shares-are-dependents) of is refused the same way, with `meta.accepted_share_count`, until `force=true` revokes the shares. So is a tool one of its own project's [ingestion rules](./ingestion-rules.md#when-the-converter-is-deleted) converts with, with `meta.ingestion_rule_count`, until `force=true`.

### Who may act on a tool

Every route that acts on one tool — read it, change it, delete it, or
[call it](#calling-a-tool-directly) — is authorized against **that tool's** SRN,
`srn:project/<project_id>/tool/<tool_id>`, not against the project. A policy may
therefore name the tools it covers:

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["tools:GetTool", "tools:CallTool"],
      "resource": [
        "srn:project/proj_V1StGXR8Z5jdHi6B/tool/tool_V1StGXR8Z5jdHi6B"
      ]
    }
  ]
}
```

This is the same check an [approval](./deciders.md#approvals) edit makes for
`tools:CallTool`, so a per-tool grant means the same thing whether the call
arrives directly or through an approval.

Every call, whatever starts it (an agent turn, an orchestration node, a trigger, a playbook, a scorer, a decider, a converter or a memory rule) and whatever the tool's type, needs `tools:CallTool` on the tool under the authority the work runs under, checked before the call reaches anything.

Refusals keep the shapes [IAM](./iam.md#what-a-denial-looks-like) defines: a read the caller may not perform, and sees through no other read it holds, is `404` (a tool it may not see does not announce itself), a write or a call is `403`. A resource outside a scoped credential's project is `404` to it on every route unless an accepted [share](./shares.md) reaches it there, and `403 API_KEY_PROJECT_SCOPE` only answers a request that names another project. A write on a resource in a project none of the caller's policies name is `404` too — the same answer their read would get, so a refusal never confirms existence across a tenant boundary.

Listing tools stays project-scoped: [`GET /api/v1/tools`](/docs/api/tools/list-tools) asks whether the caller may list tools in a project at all, so a policy that names individual tools grants no listing.

## Configuration

| Environment Variable         | Required | Description                                                                                                                                                                                                                                                 |
| ---------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TOOL_RESPONSE_MAX_BYTES`    | No       | Ceiling on an http or mcp tool's response body, in bytes. Defaults to `FILE_UPLOAD_MAX_BYTES` (25 MB), so a downloaded file can be uploaded. A larger 2xx body is `502 TOOL_RESPONSE_TOO_LARGE`; a larger non-2xx body is cut to it.                        |
| `TOOL_ASSERTION_PRIVATE_KEY` | No       | PEM (PKCS #8) Ed25519 private key that signs [tool assertions](#tool-assertions) and [actor tokens](./actor-issuer.md); `\n` escapes are accepted. Unset sends no assertion and issues no actor token. Any other key type fails the call before it is sent. |

## Examples

### Create an HTTP tool

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "get-weather" \
  --type http \
  --description "Fetches current weather for a city" \
  --execute '{"url":"https://api.weather.example/v1/current?city={city}","method":"GET"}' \
  --parameters '{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.tools.createTool({
  body: {
    project_id: 'proj_ABC',
    name: 'get-weather',
    type: 'http',
    description: 'Fetches current weather for a city',
    execute: {
      url: 'https://api.weather.example/v1/current?city={city}',
      method: 'GET',
    },
    parameters: {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tools \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "get-weather",
    "type": "http",
    "description": "Fetches current weather for a city",
    "execute": {
      "url": "https://api.weather.example/v1/current?city={city}",
      "method": "GET"
    },
    "parameters": {
      "type": "object",
      "properties": { "city": { "type": "string" } },
      "required": ["city"]
    }
  }'
```

</TabItem>
</Tabs>

### Create a pipeline tool

Step one computes a sum, step two persists it, the first output mapped into the second input (`$CALC_TOOL_ID` and `$SAVE_TOOL_ID` are existing tool IDs).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-tool \
  --project-id "$PROJECT_ID" \
  --name "compute-and-save" \
  --type pipeline \
  --description "Computes a sum and persists the result" \
  --parameters '{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"}},"required":["x","y"]}' \
  --pipeline '{"steps":[{"id":"compute","tool_id":"'"$CALC_TOOL_ID"'","action":"add","input":{"a":{"var":"input.x"},"b":{"var":"input.y"}}},{"id":"persist","tool_id":"'"$SAVE_TOOL_ID"'","input":{"value":{"var":"steps.compute.sum"}}}],"output":{"saved_id":{"var":"steps.persist.id"}}}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tools.createTool({
  body: {
    project_id: 'proj_ABC',
    name: 'compute-and-save',
    type: 'pipeline',
    description: 'Computes a sum and persists the result',
    parameters: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
      required: ['x', 'y'],
    },
    pipeline: {
      steps: [
        {
          id: 'compute',
          tool_id: 'tool_calc',
          action: 'add',
          input: { a: { var: 'input.x' }, b: { var: 'input.y' } },
        },
        {
          id: 'persist',
          tool_id: 'tool_save_record',
          input: { value: { var: 'steps.compute.sum' } },
        },
      ],
      output: { saved_id: { var: 'steps.persist.id' } },
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tools \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "compute-and-save",
    "type": "pipeline",
    "parameters": {"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"}},"required":["x","y"]},
    "pipeline": {
      "steps": [
        {"id":"compute","tool_id":"tool_calc","action":"add","input":{"a":{"var":"input.x"},"b":{"var":"input.y"}}},
        {"id":"persist","tool_id":"tool_save_record","input":{"value":{"var":"steps.compute.sum"}}}
      ],
      "output": {"saved_id":{"var":"steps.persist.id"}}
    }
  }'
```

</TabItem>
</Tabs>

### Call a tool directly

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine call-tool --tool-id "$TOOL_ID" --input '{"city":"São Paulo"}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.tools.callTool({
  path: { tool_id: 'tool_abc' },
  body: { input: { city: 'São Paulo' } },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/tools/tool_abc/call \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"input":{"city":"São Paulo"}}'
```

</TabItem>
</Tabs>
