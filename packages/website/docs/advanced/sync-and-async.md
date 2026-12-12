---
description: 'The wait toggle: every long-running endpoint runs in the background by default and returns a handle to poll; wait=true blocks until it settles.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Synchronous & Asynchronous Execution

Operations that outlast a request — an LLM generation, a document ingestion, an orchestration run — are controlled by one toggle, **`wait`**:

**An operation runs in the background by default and answers immediately with a handle; `wait=true` blocks until it settles and answers with the result.**

This page is the canonical definition. Module pages describe their own handle and link here.

## The toggle

|              | Value                     | Response                                                                                                            | Use when                                                                                                        |
| ------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Default**  | `wait` omitted or `false` | `202 Accepted` — or `201 Created` when a run is created — plus a handle to poll (see [Status codes](#status-codes)) | The work may take a while and you have somewhere to put the result: a poll loop, a webhook, a UI that refreshes |
| **Blocking** | `wait=true`               | `200`/`201` + the settled result                                                                                    | A script that needs the answer on the next line, or any flow that must observe `requires_action`                |

`wait` is a **query parameter** on the generation and ingestion endpoints, and a **body field** on the run endpoints (`start-orchestration-run`, `start-eval-run`, `create-decision`, `create-inline-decision`, `create-workflow-migration`); same name, same meaning.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# Background (default): returns a handle immediately
naturali-engine create-agent-generation --agent-id agent_01 \
  --messages '[{"role":"user","content":"Summarize Q1"}]'

# Blocking: returns the finished generation
naturali-engine create-agent-generation --agent-id agent_01 --wait true \
  --messages '[{"role":"user","content":"Summarize Q1"}]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

// Background (default): returns a handle immediately
const { data: handle, error } =
  await naturaliEngine.agents.createAgentGeneration({
    path: { agent_id: 'agent_01' },
    body: { messages: [{ role: 'user', content: 'Summarize Q1' }] },
  });
if (error) throw new Error(JSON.stringify(error));

// Blocking: returns the finished generation
const { data: generation, error: waitError } =
  await naturaliEngine.agents.createAgentGeneration({
    path: { agent_id: 'agent_01' },
    query: { wait: true },
    body: { messages: [{ role: 'user', content: 'Summarize Q1' }] },
  });
if (waitError) throw new Error(JSON.stringify(waitError));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
# Background (default): returns a handle immediately
curl -X POST "$NATURALI_ENGINE_URL/api/v1/agents/agent_01/generate" \
  -H "Authorization: Bearer $NATURALI_ENGINE_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"Summarize Q1"}]}'

# Blocking: returns the finished generation
curl -X POST "$NATURALI_ENGINE_URL/api/v1/agents/agent_01/generate?wait=true" \
  -H "Authorization: Bearer $NATURALI_ENGINE_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"Summarize Q1"}]}'
```

</TabItem>
</Tabs>

## Where it applies

| Operation                                                                                                                                                                                                                                                                                                                                                     | Handle returned by default                                                                | Poll it with                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`POST /agents/{agent_id}/generate`](../modules/agents.md#background-generation)                                                                                                                                                                                                                                                                              | `generation_id`, `trace_id`                                                               | [`GET /generations/{generation_id}`](/docs/api/generations/get-generation)                                   |
| [`POST /sessions/{session_id}/generate`](../modules/sessions.md#background-generation)                                                                                                                                                                                                                                                                        | `session_id`                                                                              | [`GET /conversations/{conversation_id}/messages`](/docs/api/conversations/list-conversation-messages)        |
| [`POST /conversations/{conversation_id}/generate`](../modules/conversations.md#generating-the-next-message)                                                                                                                                                                                                                                                   | `conversation_id`                                                                         | [`GET /conversations/{conversation_id}/messages`](/docs/api/conversations/list-conversation-messages)        |
| [`POST /documents/ingest`](../modules/documents.md#async-file-ingestion) and [`POST /documents/{document_id}/ingest`](/docs/api/documents/reingest-document)                                                                                                                                                                                                  | the document, in `status: pending`                                                        | [`GET /documents/{document_id}/status`](/docs/api/documents/get-document-status)                             |
| [`POST /orchestration-runs`](../modules/orchestrations.md#durable-background-execution)                                                                                                                                                                                                                                                                       | the run, in `status: queued`                                                              | [`GET /orchestration-runs/{orchestration_run_id}`](/docs/api/orchestrations/get-orchestration-run)           |
| [`POST /evals/{eval_id}/runs`](../modules/evaluations.md#synchronous-and-queued-runs)                                                                                                                                                                                                                                                                         | the run, in `status: queued`                                                              | [`GET /evals/{eval_id}/runs/{eval_run_id}`](/docs/api/evaluations/get-eval-run)                              |
| [`POST /deciders/{decider_id}/decisions`](../modules/deciders.md#requesting-a-decision)                                                                                                                                                                                                                                                                       | the decision, in `status: queued`; `pending` when asked of a person, whatever `wait` says | [`GET /decisions/{decision_id}`](/docs/api/deciders/get-decision)                                            |
| [`POST /decisions`](../modules/deciders.md#inline-questions)                                                                                                                                                                                                                                                                                                  | the decision, in `status: queued`; `pending` when asked of a person, whatever `wait` says | [`GET /decisions/{decision_id}`](/docs/api/deciders/get-decision)                                            |
| [`POST /playbook-cases/{case_id}/nodes/{node}/run`](../modules/playbooks.md#running-a-node)                                                                                                                                                                                                                                                                   | the execution, in `status: running`                                                       | [`GET /playbook-cases/{case_id}/executions/{execution_id}`](/docs/api/playbooks/get-playbook-case-execution) |
| [`POST /playbook-cases/{case_id}/nodes/{node}/exports`](../modules/playbooks.md#exports)                                                                                                                                                                                                                                                                      | the exports, in `status: running`                                                         | [`GET /playbook-cases/{case_id}/exports/{export_id}`](/docs/api/playbooks/get-playbook-case-export)          |
| [`POST /workflows/{workflow_id}/migrations`](../modules/workflows.md#migrating-every-open-task)                                                                                                                                                                                                                                                               | the migration, in `status: queued`                                                        | [`GET /workflows/{workflow_id}/migrations/{migration_id}`](/docs/api/workflows/get-workflow-migration)       |
| [`POST /playbook-cases/{case_id}/inputs`](/docs/api/playbooks/write-playbook-case-inputs), [`POST /playbook-cases/{case_id}/nodes/{node}/confirmation`](/docs/api/playbooks/confirm-playbook-case-node) and [`POST /playbook-cases/{case_id}/upgrade`](/docs/api/playbooks/upgrade-playbook-case) ([cascade](../modules/playbooks.md#waiting-on-the-cascade)) | the case, in `automation_status: running`                                                 | [`GET /playbook-cases/{case_id}`](/docs/api/playbooks/get-playbook-case)                                     |

## What the default does **not** change

Backgrounding defers the slow part, never the checks. Everything that can reject a request still runs **before** the accepted response:

- **Authentication and permissions** — a caller without the IAM action gets `401`/`403`.
- **Input validation** — a malformed body is `400 VALIDATION_FAILED`.
- **Resource resolution** — an unknown agent, session, or conversation is `404`.
- **Admission control** — a breached [quota](../modules/quotas.md) is `429`, and the agent-to-agent [call-depth guard](../modules/agents.md#nested-agent-calls) still fires.
- **The record write** — the generation record exists before the response is written, so the `generation_id` is immediately readable. It reports `running` until the run reaches `completed` or `failed`.

An accepted response means _admitted_; the only failures discovered by polling are those of the model call itself.

## Status codes

| Family                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Background     | Blocking                    | Why                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work on an existing resource — [agent](../modules/agents.md#background-generation), [session](../modules/sessions.md#background-generation) and [conversation](../modules/conversations.md#generating-the-next-message) generation, [document ingestion](../modules/documents.md#async-file-ingestion)                                                                                                                                                                                  | `202 Accepted` | `200` (`201` for ingestion) | The request is _accepting work_; no new resource's creation to report                                                                                                                                                                                   |
| Run creation — [orchestration runs](../modules/orchestrations.md#durable-background-execution), [eval runs](../modules/evaluations.md#synchronous-and-queued-runs), [decisions](../modules/deciders.md#requesting-a-decision), [inline decisions](../modules/deciders.md#inline-questions), [playbook node runs](../modules/playbooks.md#running-a-node), [playbook exports](../modules/playbooks.md#exports), [workflow migrations](../modules/workflows.md#migrating-every-open-task) | `201 Created`  | `201 Created`               | A run row is created either way and is immediately readable; the mode shows in its `status` (`queued`), not the status code; a decision asked of a person is `pending` in both modes, until [answered](/docs/api/deciders/answer-decision) or `expired` |
| Writes that start a [playbook cascade](../modules/playbooks.md#waiting-on-the-cascade) — inputs, confirmation, upgrade                                                                                                                                                                                                                                                                                                                                                                  | `200`          | `200`                       | The write is done either way; `wait` only holds the answer for the executions it queued, and the mode shows in the case's `automation_status`                                                                                                           |

Branch on `wait` and on the run's own `status` field, never on `202` alone. The uniform rule: the response always carries something you can poll, and a caller that omitted `wait` never receives a settled result.

A [trigger](../modules/triggers.md) firing has no `wait`: it always starts an eval run in the background, and the firing record names the `evrun_…` to poll.

## Two combinations that are resolved for you

**Streaming implies waiting.** `stream: true` holds the response open, so it is a blocking call whether or not you pass `wait`. `stream: true` with `?wait=false` is contradictory and returns `400 VALIDATION_FAILED`. A [session](../modules/sessions.md#streaming-a-turn) or [conversation](../modules/conversations.md#streaming) turn streamed this way opens with the `202` handle as an `accepted` frame, then follows the generation's [events](../modules/generations.md#following-a-generation) until it settles.

**A tool call always waits where the result is the point of the call and the work is bounded.** That is `create-agent-generation`, `generate-conversation-message`, `generate-session-response`, `create-decision`, `create-inline-decision` ([requesting a decision](../modules/deciders.md#requesting-a-decision), [inline questions](../modules/deciders.md#inline-questions)) and `export-playbook-case-node` ([exports](../modules/playbooks.md#exports)), as `builtin` tools and as the MCP tools derived from the same specs: a tool call is one request returning one result, and an agent step or an orchestration `tool` node reading a queued record would find no answer in it. A decision asked of a person answers `pending` all the same. The field is not offered on the tool surface, like `stream`. See [Agent-to-Agent Calls](../modules/agents.md#nested-agent-calls). An agent's nested generation call still waiting after `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS` answers with the running generation, whose outcome reaches the agent as a continuation ([a nested generation that outlives the call](../modules/agents.md#a-nested-generation-that-outlives-the-call)). Runs that can pause or run long keep `wait` on the tool surface, since polling them is the point: `start-orchestration-run`, `start-eval-run`, `run-playbook-case-node`, `write-playbook-case-inputs`, `confirm-playbook-case-node`, `upgrade-playbook-case`, `create-workflow-migration`, `ingest-document` and `reingest-document`.

## Choosing a mode

**`wait=true`** when the result is the next thing you need: a shell script, a smoke test, a tutorial step, or any [client-tool](../tutorials/client-tools.md) flow (`requires_action` is only observable in a blocking response).

The **default** when the work is detached: a UI that renders a pending state, a batch ingestion, a run inspected later.

- [**Webhooks**](../modules/webhooks.md) deliver generation lifecycle events, so you can react to completion instead of polling. [Chat with an LLM](../tutorials/chat-with-llm.md) wires this up.
- **Status endpoints are cheap.** [`GET /documents/{id}/status`](/docs/api/documents/get-document-status) returns only lifecycle fields and advances during processing — see [Polling Ingestion Status](../modules/documents.md#polling-ingestion-status).
