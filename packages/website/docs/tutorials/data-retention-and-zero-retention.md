---
description: "Erase prompt and completion content from agent logs on demand, expire it with a retention window, or never store it, while cost and audit records stay."
keywords:
  - GDPR AI agents
  - LGPD AI agents
  - zero data retention LLM
  - delete PII from LLM logs
  - AI observability without storing prompts
  - trace retention
  - data deletion
sidebar_position: 22
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Data Retention and Zero-Retention

naturali engine separates **content** ([trace](/docs/modules/traces) steps, a [generation](/docs/modules/generations)'s `metadata`, `error` and `extraction`) from **skeleton** (ids, timestamps, `status`, `stop_reason`, token counts, cost, usage-attribution fields). Every mechanism here destroys or never writes the first and preserves the second, so an erasure never costs a billing record.

## Prerequisites

- naturali engine running locally. Follow the [Quick Start](/docs/getting-started) guide to bring the stack up with Docker Compose.
- [Ollama](https://ollama.com) running locally with `qwen2.5:0.5b` available. To connect xAI, OpenAI, Anthropic, or Amazon Bedrock instead, see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).
- New to naturali engine? Read [Key Concepts](/docs/getting-started/concepts) to understand projects, agents, and sessions first.
- CLI installed and configured, or SDK set up. See [CLI](/docs/cli) or [SDK](/docs/sdk).
- For production hardening (secrets, env vars), see [Configuration](/docs/self-hosting/configuration).
- Server is at `http://localhost:5047`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
</Tabs>

---

## Step 1 — Log in as admin

Changing a project requires the admin role. See [Users](/docs/modules/users#examples) for authentication details.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADMIN_TOKEN=$(naturali-engine login-user --username admin --password Admin1234! | jq -r '.token')
export NATURALI_ENGINE_TOKEN=$ADMIN_TOKEN
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'http://localhost:5047' });

const { data: login } = await naturaliEngine.users.loginUser({
  body: { username: 'admin', password: 'Admin1234!' },
});

const adminNaturaliEngine = new NaturaliEngineClient({
  baseUrl: 'http://localhost:5047',
  token: login.token,
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/users/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}' | jq -r '.token')
```

</TabItem>
</Tabs>

---

## Step 2 — Create a project, provider, and agent

Retention is scoped to the [project](/docs/modules/projects).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Retention Demo" | jq -r '.id')

AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')

AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Support Bot" \
  --instructions "You are a concise assistant. Answer in one short sentence." | jq -r '.id')

echo "PROJECT_ID: $PROJECT_ID"
echo "AGENT_ID: $AGENT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Retention Demo' },
});

const { data: provider } = await adminNaturaliEngine.aiProviders.createAiProvider({
  body: {
    project_id: project.id,
    name: 'Local Ollama',
    provider: 'ollama',
    default_model: 'qwen2.5:0.5b',
  },
});

const { data: agent } = await adminNaturaliEngine.agents.createAgent({
  body: {
    project_id: project.id,
    ai_provider_id: provider.id,
    name: 'Support Bot',
    instructions: 'You are a concise assistant. Answer in one short sentence.',
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Retention Demo"}' | jq -r '.id')

AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')

AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Support Bot\",\"instructions\":\"You are a concise assistant. Answer in one short sentence.\"}" | jq -r '.id')
```

</TabItem>
</Tabs>

---

## Step 3 — Run a turn, and confirm the content is stored

Send a message with sensitive content, then read the trace back. `content_redacted_at` is `null` while the content is intact.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
SESSION_ID=$(naturali-engine create-session --agent-id "$AGENT_ID" \
  --name "Retention session" --auto-generate false | jq -r '.id')

naturali-engine add-session-message --session-id "$SESSION_ID" \
  --message "My account number is 4455-9982. What are your support hours?" > /dev/null

TURN=$(naturali-engine generate-session-response --wait true --session-id "$SESSION_ID")
GENERATION_ID=$(printf '%s\n' "$TURN" | jq -r '.generation_id')
TRACE_ID=$(printf '%s\n' "$TURN" | jq -r '.trace_id')

naturali-engine get-trace --trace-id "$TRACE_ID" \
  | jq '{id, step_count, content_redacted_at}'
```

Each step is its own [file](/docs/modules/traces#step-storage) under `/.system/traces/$TRACE_ID/`, holding the exchange, account number included:

```bash
TRACE_FILE_ID=$(naturali-engine list-files --project-id "$PROJECT_ID" \
  --path-prefix "/.system/traces/$TRACE_ID/" | jq -r '.data[0].id')
naturali-engine download-file-base64 --file-id "$TRACE_FILE_ID" \
  | jq -r '.content' | base64 -d | jq '.content'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: session } = await adminNaturaliEngine.sessions.createSession({
  body: { agent_id: agent.id, name: 'Retention session', auto_generate: false },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: session.id },
  body: { message: 'My account number is 4455-9982. What are your support hours?' },
});

const { data: turn } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: session.id },
  query: { wait: true },
  body: {},
});

const { data: trace } = await adminNaturaliEngine.traces.getTrace({
  path: { trace_id: turn.trace_id },
});
console.log(trace.content_redacted_at); // null

const { data: stepFiles } = await adminNaturaliEngine.files.listFiles({
  query: {
    project_id: project.id,
    path_prefix: `/.system/traces/${turn.trace_id}/`,
  },
});
const stepFileId = stepFiles.data[0].id;
const { data: stepFile } = await adminNaturaliEngine.files.downloadFileBase64({
  path: { file_id: stepFileId },
});
const step = JSON.parse(Buffer.from(stepFile.content, 'base64').toString('utf8'));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
SESSION_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"agent_id\":\"$AGENT_ID\",\"name\":\"Retention session\",\"auto_generate\":false}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"My account number is 4455-9982. What are your support hours?"}' > /dev/null

TURN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{}')

GENERATION_ID=$(printf '%s\n' "$TURN" | jq -r '.generation_id')
TRACE_ID=$(printf '%s\n' "$TURN" | jq -r '.trace_id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/traces/$TRACE_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{id, step_count, content_redacted_at}'

TRACE_FILE_ID=$(curl -s -G "$NATURALI_ENGINE_BASE_URL/api/v1/files" \
  --data-urlencode "project_id=$PROJECT_ID" \
  --data-urlencode "path_prefix=/.system/traces/$TRACE_ID/" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.data[0].id')
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/files/$TRACE_FILE_ID/download/base64" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.content' | base64 -d | jq '.content'
```

</TabItem>
</Tabs>

Expected output (ids will differ):

```json
{
  "id": "trace_m9u9kHBRpiZ2BTSg",
  "step_count": 1,
  "content_redacted_at": null
}
```

---

## Step 4 — Purge the trace on request

`purge-trace-content` deletes the trace's step files from storage and clears the trace's content columns. It requires the `traces:PurgeTraceContent` action.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine purge-trace-content --trace-id "$TRACE_ID" \
  | jq '{id, step_count, content_redacted_at, content_redacted_by_principal_type, content_redacted_by_principal_id}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: purgedTrace } = await adminNaturaliEngine.traces.purgeTraceContent({
  path: { trace_id: turn.trace_id },
});

console.log(purgedTrace.content_redacted_at); // '2026-08-06T...'
console.log(purgedTrace.content_redacted_by_principal_type); // 'user'
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X DELETE "$NATURALI_ENGINE_BASE_URL/api/v1/traces/$TRACE_ID/content" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{id, step_count, content_redacted_at, content_redacted_by_principal_type, content_redacted_by_principal_id}'
```

</TabItem>
</Tabs>

Expected output:

```json
{
  "id": "trace_m9u9kHBRpiZ2BTSg",
  "step_count": 1,
  "content_redacted_at": "2026-08-06T15:13:49.096Z",
  "content_redacted_by_principal_type": "user",
  "content_redacted_by_principal_id": "user_vAo7SYeHGV6DewYz"
}
```

Three things happened:

- **The row survived as a skeleton** carrying `content_redacted_at`, so the erasure is provable to an auditor (a `404` would be indistinguishable from a resource that never existed).
- **The bytes are gone.** Every step file and its `File` row were deleted from storage. Fetching one now fails:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# → expect-fail
naturali-engine download-file-base64 --file-id "$TRACE_FILE_ID"
```

Purging again is an idempotent no-op that keeps the original timestamp:

```bash
naturali-engine purge-trace-content --trace-id "$TRACE_ID" | jq '{content_redacted_at}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { error } = await adminNaturaliEngine.files.downloadFileBase64({
  path: { file_id: stepFileId },
});
console.log(error); // 404 — the file and its File row are gone

// Idempotent: a second purge keeps the original content_redacted_at.
await adminNaturaliEngine.traces.purgeTraceContent({ path: { trace_id: turn.trace_id } });
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  "$NATURALI_ENGINE_BASE_URL/api/v1/files/$TRACE_FILE_ID/download/base64" \
  -H "Authorization: Bearer $ADMIN_TOKEN"   # 404

curl -s -X DELETE "$NATURALI_ENGINE_BASE_URL/api/v1/traces/$TRACE_ID/content" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{content_redacted_at}'
```

</TabItem>
</Tabs>

- **It cascaded.** Every descendant trace and its generations were purged too; a nested agent call writes its own step files.

---

## Step 5 — Purge a single generation

`purge-generation-content` clears one generation's `metadata`, `error`, `extraction` and the internal recovery state of a paused run, without touching sibling generations. It requires `generations:PurgeGenerationContent`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine purge-generation-content --generation-id "$GENERATION_ID" \
  | jq '{id, status, stop_reason, metadata, content_redacted_at}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: purgedGeneration } =
  await adminNaturaliEngine.generations.purgeGenerationContent({
    path: { generation_id: turn.generation_id },
  });

console.log(purgedGeneration.metadata); // null
console.log(purgedGeneration.status); // 'completed' — skeleton preserved
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X DELETE "$NATURALI_ENGINE_BASE_URL/api/v1/generations/$GENERATION_ID/content" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{id, status, stop_reason, metadata, content_redacted_at}'
```

</TabItem>
</Tabs>

:::warning
A generation purge does **not** delete its step files in the parent trace. To erase a run completely, purge the **trace**.
:::

---

## Step 6 — Confirm the ledger survived

The [usage](/docs/modules/usage) meter for the purged generation is intact.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-usage-events --generation-id "$GENERATION_ID" \
  | jq '.data[0] | {generation_id, model, meter_type, components}'

naturali-engine get-generation --generation-id "$GENERATION_ID" \
  | jq '{id, status, agent_version, created_at, content_redacted_at, metadata}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: meters } = await adminNaturaliEngine.usage.listUsageEvents({
  query: { generation_id: turn.generation_id },
});
console.log(meters.data[0].components); // token counts, still there

const { data: skeleton } = await adminNaturaliEngine.generations.getGeneration({
  path: { generation_id: turn.generation_id },
});
console.log(skeleton.status, skeleton.metadata); // 'completed', null
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/usage/events?generation_id=$GENERATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data[0] | {generation_id, model, meter_type, components}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/generations/$GENERATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{id, status, agent_version, created_at, content_redacted_at, metadata}'
```

</TabItem>
</Tabs>

Ids, timestamps, `status`, `stop_reason`, token counts, cost, and every attribution field (`action_id`, `trigger_id`, `orchestration_run_id`, `node_id`, `agent_version`, `routing`) are preserved. `cost_usd` is `null` above only because this local model has no price rows (see [Metering and Budgets](/docs/tutorials/metering-and-budgets)); the purge does not touch it either way.

---

## Step 7 — Automate it with a retention window

`trace_content_retention_days` on the project makes erasure a policy: a daily sweep content-purges every trace in the project older than the window.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-project --project-id "$PROJECT_ID" \
  --trace-content-retention-days 30 \
  | jq '{id, trace_content_retention_days}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: withRetention } = await adminNaturaliEngine.projects.updateProject({
  path: { project_id: project.id },
  body: { trace_content_retention_days: 30 },
});
console.log(withRetention.trace_content_retention_days); // 30
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/projects/$PROJECT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"trace_content_retention_days":30}' \
  | jq '{id, trace_content_retention_days}'
```

</TabItem>
</Tabs>

What the sweep guarantees:

- **Opt-in.** `null` is the default and disables retention.
- **One purge implementation.** The sweep uses the same code path as Step 4: same cascade, byte deletion, `content_redacted_at` semantics, audit entries and `traces.content_purged` events.
- **A run is purged as a unit.** The sweep selects root traces; the subtree goes with the root.
- **Auditable.** Sweep purges are stamped `content_redacted_by_principal_type: "system"` / `content_redacted_by_principal_id: "retention_sweep"`.

The sweep schedule is server configuration; see [Traces — Configuration](/docs/modules/traces#configuration) for `CONTENT_RETENTION_SWEEP_INTERVAL_MS` and `CONTENT_RETENTION_SWEEP_DISABLED`.

Clear the window with `null` to keep content until purged on demand:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-project --project-id "$PROJECT_ID" \
  --trace-content-retention-days null \
  | jq '{trace_content_retention_days}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.projects.updateProject({
  path: { project_id: project.id },
  body: { trace_content_retention_days: null },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/projects/$PROJECT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"trace_content_retention_days":null}' | jq '{trace_content_retention_days}'
```

</TabItem>
</Tabs>

---

## Step 8 — Zero-retention for one agent

Retention deletes content after the fact; zero-retention never writes it. Create a second agent with `trace_content_mode: none`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
INTAKE_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Regulated Intake" \
  --instructions "You are a concise intake assistant. Answer in one short sentence." | jq -r '.id')

naturali-engine patch-agent --agent-id "$INTAKE_AGENT_ID" --trace-content-mode none \
  | jq '{id, trace_content_mode}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: intakeAgent } = await adminNaturaliEngine.agents.createAgent({
  body: {
    project_id: project.id,
    ai_provider_id: provider.id,
    name: 'Regulated Intake',
    instructions:
      'You are a concise intake assistant. Answer in one short sentence.',
  },
});

await adminNaturaliEngine.agents.patchAgent({
  path: { agent_id: intakeAgent.id },
  body: { trace_content_mode: 'none' },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
INTAKE_AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Regulated Intake\",\"instructions\":\"You are a concise intake assistant. Answer in one short sentence.\"}" | jq -r '.id')

curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/agents/$INTAKE_AGENT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"trace_content_mode":"none"}' | jq '{id, trace_content_mode}'
```

</TabItem>
</Tabs>

Run a turn through it. The reply still reaches the caller; only the durable record is a skeleton.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
INTAKE_SESSION_ID=$(naturali-engine create-session --agent-id "$INTAKE_AGENT_ID" \
  --name "Intake session" --auto-generate false | jq -r '.id')

naturali-engine add-session-message --session-id "$INTAKE_SESSION_ID" \
  --message "My card ends in 4242. Is my payment late?" > /dev/null

INTAKE_TURN=$(naturali-engine generate-session-response --wait true --session-id "$INTAKE_SESSION_ID")
INTAKE_GENERATION_ID=$(printf '%s\n' "$INTAKE_TURN" | jq -r '.generation_id')
INTAKE_TRACE_ID=$(printf '%s\n' "$INTAKE_TURN" | jq -r '.trace_id')

printf '%s\n' "$INTAKE_TURN" | jq '{status}'

naturali-engine get-trace --trace-id "$INTAKE_TRACE_ID" \
  | jq '{id, content_redacted_at, content_redacted_by_principal_type, content_redacted_by_principal_id}'

naturali-engine get-generation --generation-id "$INTAKE_GENERATION_ID" \
  | jq '{id, status, metadata, content_redacted_by_principal_id}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: intakeSession } = await adminNaturaliEngine.sessions.createSession({
  body: {
    agent_id: intakeAgent.id,
    name: 'Intake session',
    auto_generate: false,
  },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: intakeSession.id },
  body: { message: 'My card ends in 4242. Is my payment late?' },
});

const { data: intakeTurn } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: intakeSession.id },
  query: { wait: true },
  body: {},
});

const { data: intakeTrace } = await adminNaturaliEngine.traces.getTrace({
  path: { trace_id: intakeTurn.trace_id },
});
console.log(intakeTrace.content_redacted_by_principal_id); // 'zero_retention'
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
INTAKE_SESSION_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"agent_id\":\"$INTAKE_AGENT_ID\",\"name\":\"Intake session\",\"auto_generate\":false}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$INTAKE_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"My card ends in 4242. Is my payment late?"}' > /dev/null

INTAKE_TURN=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$INTAKE_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{}')

INTAKE_TRACE_ID=$(printf '%s\n' "$INTAKE_TURN" | jq -r '.trace_id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/traces/$INTAKE_TRACE_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '{id, content_redacted_at, content_redacted_by_principal_id}'
```

</TabItem>
</Tabs>

Expected output — the marker is set from the moment the row exists:

```json
{
  "id": "trace_ZfPUnZBnUR3JAg1z",
  "content_redacted_at": "2026-08-06T15:13:55.490Z",
  "content_redacted_by_principal_type": "system",
  "content_redacted_by_principal_id": "zero_retention"
}
```

The principal id distinguishes never stored (`zero_retention`) from stored-then-erased (a user, an API key, or `retention_sweep`). The skeleton is written unchanged, so metering is unaffected:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-usage-events --generation-id "$INTAKE_GENERATION_ID" \
  | jq '.data[0] | {model, meter_type, components}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: intakeMeters } = await adminNaturaliEngine.usage.listUsageEvents({
  query: { generation_id: intakeTurn.generation_id },
});
console.log(intakeMeters.data[0].components); // metered exactly as usual
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/usage/events?generation_id=$(printf '%s\n' "$INTAKE_TURN" | jq -r '.generation_id')" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[0] | {model, meter_type, components}'
```

</TabItem>
</Tabs>

:::warning[Trade-off: no recovery after a restart]
The state that resumes a generation paused on a [client tool](/docs/tutorials/client-tools) is content, so it is not persisted in this mode. A generation still pauses and resumes within a running server, but **a generation paused when the server restarts cannot be recovered**. If restart-recovery matters more, use a retention window.
:::

---

## Step 9 — Make it a project-wide mandate

`trace_content_mode: none` on the project applies zero-retention to every agent in it, including agents created later.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
REGULATED_PROJECT_ID=$(naturali-engine create-project --name "Regulated Tenant" | jq -r '.id')

naturali-engine update-project --project-id "$REGULATED_PROJECT_ID" \
  --trace-content-mode none | jq '{id, trace_content_mode}'

REGULATED_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$REGULATED_PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')

REGULATED_AGENT_ID=$(naturali-engine create-agent \
  --project-id "$REGULATED_PROJECT_ID" \
  --ai-provider-id "$REGULATED_PROVIDER_ID" \
  --name "Tenant Agent" \
  --instructions "You are a concise assistant." | jq -r '.id')
```

The project is a floor: an agent may tighten to `none` but cannot loosen back to `full`.

```bash
# → expect-fail
naturali-engine patch-agent --agent-id "$REGULATED_AGENT_ID" --trace-content-mode full
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: regulatedProject } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Regulated Tenant' },
});

await adminNaturaliEngine.projects.updateProject({
  path: { project_id: regulatedProject.id },
  body: { trace_content_mode: 'none' },
});

const { data: regulatedProvider } = await adminNaturaliEngine.aiProviders.createAiProvider(
  {
    body: {
      project_id: regulatedProject.id,
      name: 'Local Ollama',
      provider: 'ollama',
      default_model: 'qwen2.5:0.5b',
    },
  }
);

const { data: tenantAgent } = await adminNaturaliEngine.agents.createAgent({
  body: {
    project_id: regulatedProject.id,
    ai_provider_id: regulatedProvider.id,
    name: 'Tenant Agent',
    instructions: 'You are a concise assistant.',
  },
});

// The project is a floor — loosening back to `full` is refused.
const { error } = await adminNaturaliEngine.agents.patchAgent({
  path: { agent_id: tenantAgent.id },
  body: { trace_content_mode: 'full' },
});
console.log(error); // 400 VALIDATION_FAILED
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
REGULATED_PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Regulated Tenant"}' | jq -r '.id')

curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/projects/$REGULATED_PROJECT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"trace_content_mode":"none"}' | jq '{id, trace_content_mode}'

# ... create a provider and an agent in that project, then:
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/agents/$REGULATED_AGENT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"trace_content_mode":"full"}' | jq '{error, code}'   # 400 VALIDATION_FAILED
```

</TabItem>
</Tabs>

An agent's `null` (the default) inherits the project; resolution fails closed: an unrecognised stored mode resolves to `none`.

---

Read next: [Traces — Content Purge, Retention Policy, Zero-Retention](/docs/modules/traces#content-purge), [Generations — Content Purge](/docs/modules/generations#content-purge), [Projects](/docs/modules/projects), and [Audit Log](/docs/modules/audit-log) for the entries every purge writes.
