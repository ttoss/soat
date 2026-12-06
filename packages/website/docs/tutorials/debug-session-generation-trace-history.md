---
description: "A practical workflow for debugging naturali engine by mapping sessions, generations, and traces together."
keywords:
  - debug AI agents
  - LLM tracing
  - observability
  - generations
  - trace history
sidebar_position: 6
title: Debug Session, Generation, and Trace History
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Debug Session, Generation, and Trace History

Build a conversation with a deterministic mapping between session_id, generation_id, and trace_id: list a session's messages and generations, inspect each trace and trace tree, and reverse-look-up from trace_id to generation and session. Uses [Sessions debugging links](/docs/modules/sessions#debugging-session-generation-trace), [Agent traces](/docs/modules/traces), [Trace debugging joins](/docs/modules/traces#debugging-joins-trace-generation-session), and [Files examples](/docs/modules/files#examples).

## Prerequisites

- A running naturali engine instance. Follow [Quick Start](/docs/getting-started) if needed.
- New to the platform? Read [Key Concepts](/docs/getting-started/concepts).
- For production hardening, read [Configuration](/docs/self-hosting/configuration).
- [Ollama](https://ollama.com) available locally for this example.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';

const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'http://localhost:5047' });
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
export NATURALI_ENGINE_URL=http://localhost:5047
```

</TabItem>
</Tabs>

---

## Step 1 - Login as admin

Use the [Users examples](/docs/modules/users#examples) login flow to get a token.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADMIN_TOKEN=$(naturali-engine login-user --username admin --password Admin1234! | jq -r '.token')
export NATURALI_ENGINE_TOKEN=$ADMIN_TOKEN
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: login, error: loginError } = await naturaliEngine.users.loginUser({
  body: { username: 'admin', password: 'Admin1234!' },
});
if (loginError) throw new Error(JSON.stringify(loginError));

const adminNaturaliEngine = new NaturaliEngineClient({
  baseUrl: 'http://localhost:5047',
  token: login.token,
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/users/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}' | jq -r '.token')
```

</TabItem>
</Tabs>

---

## Step 2 - Create project, AI provider, agent, and session

Create the minimum resources from [Projects examples](/docs/modules/projects#examples), [AI Providers examples](/docs/modules/ai-providers#examples), [Agents examples](/docs/modules/agents#examples), and [Sessions examples](/docs/modules/sessions#examples). The provider is local Ollama; for xAI, OpenAI, Anthropic, or Amazon Bedrock see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Debug Graph Demo" | jq -r '.id')

AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')

AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Debug Assistant" \
  --instructions "You are a concise debugging assistant." | jq -r '.id')

SESSION_RESP=$(naturali-engine create-session \
  --agent-id "$AGENT_ID" \
  --name "Debug Session" \
  --auto-generate false)
SESSION_ID=$(printf '%s' "$SESSION_RESP" | jq -r '.id')
CONV_ID=$(printf '%s' "$SESSION_RESP" | jq -r '.conversation_id')

echo "PROJECT_ID=$PROJECT_ID"
echo "AGENT_ID=$AGENT_ID"
echo "SESSION_ID=$SESSION_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Debug Graph Demo' },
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
    name: 'Debug Assistant',
    instructions: 'You are a concise debugging assistant.',
  },
});

const { data: session } = await adminNaturaliEngine.sessions.createSession({
  body: { agent_id: agent.id, name: 'Debug Session', auto_generate: false },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Debug Graph Demo"}' | jq -r '.id')

AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')

AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Debug Assistant\",\"instructions\":\"You are a concise debugging assistant.\"}" | jq -r '.id')

SESSION_RESP=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/sessions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"agent_id\":\"$AGENT_ID\",\"name\":\"Debug Session\",\"auto_generate\":false}")
SESSION_ID=$(printf '%s' "$SESSION_RESP" | jq -r '.id')
CONV_ID=$(printf '%s' "$SESSION_RESP" | jq -r '.conversation_id')
```

</TabItem>
</Tabs>

---

## Step 3 - Run two generations and capture generation_id + trace_id

Produce assistant replies and capture the correlation IDs ([Sessions debugging links](/docs/modules/sessions#debugging-session-generation-trace), [Sessions background generation](/docs/modules/sessions#background-generation)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine add-session-message \
  --session-id "$SESSION_ID" \
  --message "Explain what a generation is in one sentence." > /dev/null

GEN_1=$(naturali-engine generate-session-response --wait true \
  --session-id "$SESSION_ID")

GEN_1_ID=$(printf '%s\n' "$GEN_1" | jq -r '.generation_id')
TRACE_1_ID=$(printf '%s\n' "$GEN_1" | jq -r '.trace_id')

naturali-engine add-session-message \
  --session-id "$SESSION_ID" \
  --message "Now explain what a trace is in one sentence." > /dev/null

GEN_2=$(naturali-engine generate-session-response --wait true \
  --session-id "$SESSION_ID")

GEN_2_ID=$(printf '%s\n' "$GEN_2" | jq -r '.generation_id')
TRACE_2_ID=$(printf '%s\n' "$GEN_2" | jq -r '.trace_id')

printf '%s\n' "$GEN_1" | jq '{generation_id, trace_id, status}'
printf '%s\n' "$GEN_2" | jq '{generation_id, trace_id, status}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.sessions.addSessionMessage({
  path: { agent_id: agent.id, session_id: session.id },
  body: { message: 'Explain what a generation is in one sentence.' },
});

const { data: gen1 } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { agent_id: agent.id, session_id: session.id },
  query: { wait: true },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { agent_id: agent.id, session_id: session.id },
  body: { message: 'Now explain what a trace is in one sentence.' },
});

const { data: gen2 } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { agent_id: agent.id, session_id: session.id },
  query: { wait: true },
});

const debugLinks = [
  {
    sessionId: session.id,
    generationId: gen1.generation_id,
    traceId: gen1.trace_id,
  },
  {
    sessionId: session.id,
    generationId: gen2.generation_id,
    traceId: gen2.trace_id,
  },
];
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message":"Explain what a generation is in one sentence."}' > /dev/null

GEN_1=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}')

curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message":"Now explain what a trace is in one sentence."}' > /dev/null

GEN_2=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/sessions/$SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}')

printf '%s\n' "$GEN_1" | jq '{generation_id, trace_id, status}'
printf '%s\n' "$GEN_2" | jq '{generation_id, trace_id, status}'
```

</TabItem>
</Tabs>

---

## Step 4 - Retrieve the full session message timeline

Inspect the canonical conversation history ([Sessions key concepts](/docs/modules/sessions#key-concepts), [Sessions examples](/docs/modules/sessions#examples)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-conversation-messages \
  --conversation-id "$CONV_ID" | jq '.data[] | {position, role, content}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: messagePage } =
  await adminNaturaliEngine.conversations.listConversationMessages({
    path: { conversation_id: session.conversation_id },
    query: { limit: 50 },
  });

const timeline = messagePage.data.map((m) => ({
  position: m.position,
  role: m.role,
  content: m.content,
}));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/conversations/$CONV_ID/messages?limit=50" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[] | {position, role, content}'
```

</TabItem>
</Tabs>

---

## Step 5 - Inspect traces for each generation

Inspect metadata and tree structure ([Traces key concepts](/docs/modules/traces#key-concepts), [Trace ancestry model](/docs/modules/traces#trace-ancestry-model), [Traces examples](/docs/modules/traces#examples)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-trace --trace-id "$TRACE_1_ID" | jq '{id, agent_id, parent_trace_id, root_trace_id, step_count}'
naturali-engine get-trace-tree --trace-id "$TRACE_1_ID" | jq '{id, children: [.children[].id]}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: trace1 } = await adminNaturaliEngine.traces.getTrace({
  path: { trace_id: gen1.trace_id },
});

const { data: traceTree1 } = await adminNaturaliEngine.traces.getTraceTree({
  path: { trace_id: gen1.trace_id },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/traces/$(printf '%s\n' "$GEN_1" | jq -r '.trace_id')" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{id, agent_id, parent_trace_id, root_trace_id, step_count}'

curl -s "$NATURALI_ENGINE_URL/api/v1/traces/$(printf '%s\n' "$GEN_1" | jq -r '.trace_id')/tree" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{id, children: [.children[].id]}'
```

</TabItem>
</Tabs>

---

## Step 6 - Download raw trace steps

Each step is its own file under `/.system/traces/{trace_id}/{generation_id}/` ([Step Storage](/docs/modules/traces#step-storage), [Files examples](/docs/modules/files#examples)); list the trace's directory, then download a step.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
TRACE_FILE_ID=$(naturali-engine list-files --project-id "$PROJECT_ID" \
  --path-prefix "/.system/traces/$TRACE_1_ID/" | jq -r '.data[0].id')
naturali-engine download-file-base64 --file-id "$TRACE_FILE_ID" \
  | jq -r '.content' | base64 -d | jq '.content'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: stepFiles } = await adminNaturaliEngine.files.listFiles({
  query: {
    project_id: project.id,
    path_prefix: `/.system/traces/${gen1.trace_id}/`,
  },
});
const { data: traceFile } = await adminNaturaliEngine.files.downloadFileBase64({
  path: { file_id: stepFiles.data[0].id },
});

const rawTraceStep = JSON.parse(
  Buffer.from(traceFile.content, 'base64').toString('utf8')
);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
TRACE_FILE_ID=$(curl -s -G "$NATURALI_ENGINE_URL/api/v1/files" \
  --data-urlencode "project_id=$PROJECT_ID" \
  --data-urlencode "path_prefix=/.system/traces/$TRACE_1_ID/" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.data[0].id')

curl -s "$NATURALI_ENGINE_URL/api/v1/files/$TRACE_FILE_ID/download/base64" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq -r '.content' | base64 -d | jq '.content'
```

</TabItem>
</Tabs>

---

## Step 7 - Build a reusable debug ledger (reverse lookup)

[Trace debugging joins](/docs/modules/traces#debugging-joins-trace-generation-session) resolve `trace_id -> generation_id[]` directly; keep a ledger only for `generation_id -> session_id`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-generations --trace-id "$TRACE_1_ID" | jq '[.data[].id]'

cat > /tmp/debug-links.json <<EOF
[
  {"session_id":"$SESSION_ID","generation_id":"$GEN_1_ID","trace_id":"$TRACE_1_ID"},
  {"session_id":"$SESSION_ID","generation_id":"$GEN_2_ID","trace_id":"$TRACE_2_ID"}
]
EOF

# Reverse lookup example: trace_id -> generation_id + session_id
jq -r '.[] | select(.trace_id == "'"$TRACE_1_ID"'")' /tmp/debug-links.json
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: traceGenerations } = await adminNaturaliEngine.generations.listGenerations({
  query: { trace_id: gen1.trace_id },
});

// traceGenerations.data.map((g) => g.id) => ['gen_...', 'gen_...']

const linksByTraceId = new Map(debugLinks.map((row) => [row.traceId, row]));
const reverse = linksByTraceId.get(gen1.trace_id);
// reverse => { sessionId, generationId, traceId }
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/generations?trace_id=$TRACE_1_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '[.data[].id]'

cat > /tmp/debug-links.json <<EOF
[
  {"session_id":"$SESSION_ID","generation_id":$(printf '%s\n' "$GEN_1" | jq -r '.generation_id | @json'),"trace_id":$(printf '%s\n' "$GEN_1" | jq -r '.trace_id | @json')},
  {"session_id":"$SESSION_ID","generation_id":$(printf '%s\n' "$GEN_2" | jq -r '.generation_id | @json'),"trace_id":$(printf '%s\n' "$GEN_2" | jq -r '.trace_id | @json')}
]
EOF

jq '.' /tmp/debug-links.json
```

</TabItem>
</Tabs>

## Next Steps

- [Sessions debugging links](/docs/modules/sessions#debugging-session-generation-trace)
- [Trace debugging joins](/docs/modules/traces#debugging-joins-trace-generation-session)
- [Files key concepts](/docs/modules/files#key-concepts)
