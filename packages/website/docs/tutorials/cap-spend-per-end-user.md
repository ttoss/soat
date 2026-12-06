---
description: "Attribute agent spend to individual end users with Actors, then cap each user's monthly budget with one actor-scoped quota."
keywords:
  - per-user budgets
  - LLM spend caps
  - quotas
  - cost attribution
  - actors
sidebar_position: 21
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Cap Spend Per End User

[Actors](/docs/modules/actors) give each end user an identity that [usage events](/docs/modules/usage) are billed to; one actor-scoped [Quota](/docs/modules/quotas) caps each of them.

You bind [sessions](/docs/modules/sessions) to two actors, read spend per user, cap
every user with one quota (one blocked with `429`, one unaffected), raise the cap,
see the case where a cost cap protects nothing (and the
[exception](/docs/modules/exceptions) it files), and finish with monitor mode.

## Prerequisites

- naturali engine running locally ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Configuration](/docs/self-hosting/configuration).
- [Ollama](https://ollama.com) with `qwen2.5:0.5b`; other providers: [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).
- [CLI](/docs/cli) or [SDK](/docs/sdk); server at `http://localhost:5047`.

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

See [Users](/docs/modules/users#examples) for authentication.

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

## Step 2 — Create a project

Quotas are project-scoped; the [project](/docs/modules/projects#examples) is the tenant boundary.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Per-User Spend" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Per-User Spend' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Per-User Spend"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create the provider and agent

A local Ollama [AI provider](/docs/modules/ai-providers#examples) and one [agent](/docs/modules/agents#examples) for both end users. Short answers keep token counts legible.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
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
echo "AGENT_ID: $AGENT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: provider } = await adminNaturaliEngine.aiProviders.createAiProvider({
  body: {
    project_id: PROJECT_ID,
    name: 'Local Ollama',
    provider: 'ollama',
    default_model: 'qwen2.5:0.5b',
  },
});

const { data: agent } = await adminNaturaliEngine.agents.createAgent({
  body: {
    project_id: PROJECT_ID,
    ai_provider_id: provider.id,
    name: 'Support Bot',
    instructions: 'You are a concise assistant. Answer in one short sentence.',
  },
});
const AGENT_ID = agent.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')

AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Support Bot\",\"instructions\":\"You are a concise assistant. Answer in one short sentence.\"}" | jq -r '.id')
echo "AGENT_ID: $AGENT_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Create an actor per end user

An [Actor](/docs/modules/actors) is the identity of an end user. Creation with an `external_id` is idempotent: the same one again returns the existing actor (`200` instead of `201`), so a webhook can call `create-actor` on every message.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADA_ID=$(naturali-engine create-actor --project-id "$PROJECT_ID" \
  --name "Ada" --external-id "+15551230001" | jq -r '.id')
BLAKE_ID=$(naturali-engine create-actor --project-id "$PROJECT_ID" \
  --name "Blake" --external-id "+15551230002" | jq -r '.id')
echo "ADA_ID: $ADA_ID"
echo "BLAKE_ID: $BLAKE_ID"
```

Post Ada again:

```bash
naturali-engine create-actor --project-id "$PROJECT_ID" \
  --name "Ada" --external-id "+15551230001" | jq -r '.id'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: ada } = await adminNaturaliEngine.actors.createActor({
  body: { project_id: PROJECT_ID, name: 'Ada', external_id: '+15551230001' },
});
const { data: blake } = await adminNaturaliEngine.actors.createActor({
  body: { project_id: PROJECT_ID, name: 'Blake', external_id: '+15551230002' },
});

// Idempotent: same external_id returns the same actor.
const { data: again } = await adminNaturaliEngine.actors.createActor({
  body: { project_id: PROJECT_ID, name: 'Ada', external_id: '+15551230001' },
});
console.log(again.id === ada.id); // true
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADA_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/actors" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Ada\",\"external_id\":\"+15551230001\"}" | jq -r '.id')

BLAKE_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/actors" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Blake\",\"external_id\":\"+15551230002\"}" | jq -r '.id')
echo "ADA_ID: $ADA_ID"
echo "BLAKE_ID: $BLAKE_ID"
```

</TabItem>
</Tabs>

---

## Step 5 — Run a turn through a session bound to the actor

Attribution is set on the [session](/docs/modules/sessions) path. Create the session with `actor_id`, add a user message, and generate.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ADA_SESSION_ID=$(naturali-engine create-session --agent-id "$AGENT_ID" \
  --actor-id "$ADA_ID" --name "Ada session" | jq -r '.id')

naturali-engine add-session-message --session-id "$ADA_SESSION_ID" \
  --message "Name one use for a paperclip."
naturali-engine generate-session-response --wait true --session-id "$ADA_SESSION_ID" | jq '{status}'
```

Expected output (wording varies; the status matters):

```json
{ "status": "completed" }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: adaSession } = await adminNaturaliEngine.sessions.createSession({
  body: { agent_id: AGENT_ID, actor_id: ada.id, name: 'Ada session' },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: adaSession.id },
  body: { message: 'Name one use for a paperclip.' },
});

const { data: turn } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: adaSession.id },
  query: { wait: true },
  body: {},
});
console.log(turn.status); // completed
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ADA_SESSION_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"agent_id\":\"$AGENT_ID\",\"actor_id\":\"$ADA_ID\",\"name\":\"Ada session\"}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"Name one use for a paperclip."}' > /dev/null

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{status}'
```

</TabItem>
</Tabs>

:::note
Only the session path carries an end user. A direct agent generation, a [trigger](/docs/modules/triggers)-initiated run and an [orchestration](/docs/modules/orchestrations) node record `null` for `actor_id` and `session_id` and match no actor quota; cap them with a `project`- or `agent`-scoped quota.
:::

---

## Step 6 — Read spend per end user

The [usage meter](/docs/modules/usage#end-user-attribution) freezes actor and session onto every event at write time; renaming an actor or deleting a session never rewrites recorded spend.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-usage-aggregate --project-id "$PROJECT_ID" --group-by actor | jq '{groups, totals}'
```

One bucket per end user:

```json
{
  "groups": {
    "data": [
      {
        "key": "actor_...",
        "cost_usd": null,
        "event_count": 1,
        "input_tokens": 36,
        "output_tokens": 14,
        "cached_tokens": 0,
        "cache_write_tokens": 0,
        "reasoning_tokens": 0
      }
    ],
    "next_cursor": null
  },
  "totals": {
    "cost_usd": null,
    "event_count": 1,
    "input_tokens": 36,
    "output_tokens": 14,
    "cached_tokens": 0,
    "cache_write_tokens": 0,
    "reasoning_tokens": 0
  }
}
```

The raw event carries the attribution chain, filterable by actor:

```bash
naturali-engine list-usage-events --actor-id "$ADA_ID" \
  | jq '.data[0] | {meter_type, model, actor_id, session_id, agent_id, cost_usd, components}'
```

```json
{
  "meter_type": "llm_tokens",
  "model": "qwen2.5:0.5b",
  "actor_id": "actor_...",
  "session_id": "sess_...",
  "agent_id": "agent_...",
  "cost_usd": null,
  "components": [
    { "component": "input_tokens", "quantity": 36, "unit": "token", "billable": true },
    { "component": "output_tokens", "quantity": 14, "unit": "token", "billable": true }
  ]
}
```

`cost_usd` is `null`: the project has no [price book](/docs/modules/usage#pricing) yet. Step 10 shows why that matters.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: byActor } = await adminNaturaliEngine.usage.getUsageAggregate({
  params: { query: { project_id: PROJECT_ID, group_by: 'actor' } },
});
console.log(byActor.groups.data, byActor.groups.next_cursor);

const { data: meters } = await adminNaturaliEngine.usage.listUsageEvents({
  params: { query: { actor_id: ada.id } },
});
console.log(meters.data[0].actor_id, meters.data[0].components);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/usage/aggregate?project_id=$PROJECT_ID&group_by=actor" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{groups, totals}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/usage/events?actor_id=$ADA_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data[0] | {meter_type, actor_id, session_id, components}'
```

</TabItem>
</Tabs>

---

## Step 7 — One quota, one budget per end user

For `actor` scope, a null `scope_ref` means one budget per actor, not a pooled total; one user exhausting theirs never blocks another ([Quotas](/docs/modules/quotas)).

The 30-token limit is tiny so Step 5's turn already crosses it; production would use `100000` or more.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
QUOTA_ID=$(naturali-engine create-quota --project-id "$PROJECT_ID" \
  --scope actor --metric tokens --window calendar_month --limit 30 | jq -r '.id')
naturali-engine get-quota --quota-id "$QUOTA_ID" \
  | jq '{scope, scope_ref, metric, window, limit, mode}'
```

Expected output:

```json
{
  "scope": "actor",
  "scope_ref": null,
  "metric": "tokens",
  "window": "calendar_month",
  "limit": 30,
  "mode": "enforce"
}
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: quota } = await adminNaturaliEngine.quotas.createQuota({
  body: {
    project_id: PROJECT_ID,
    scope: 'actor',
    metric: 'tokens',
    window: 'calendar_month',
    limit: 30,
  },
});
console.log(quota.scope, quota.scope_ref, quota.mode); // actor null enforce
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
QUOTA_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/quotas" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"scope\":\"actor\",\"metric\":\"tokens\",\"window\":\"calendar_month\",\"limit\":30}" \
  | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/quotas/$QUOTA_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{scope, scope_ref, metric, window, limit, mode}'
```

</TabItem>
</Tabs>

:::note
`current_usage` is `null` on `tokens` and `cost_usd` quotas: they aggregate the [usage meter](/docs/modules/usage) at check time. Only `requests` keeps a window counter.
:::

A metric that cannot be aggregated by the scope is rejected — `actor` + `requests`:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
# → expect-fail
naturali-engine create-quota --project-id "$PROJECT_ID" --scope actor --metric requests --window rolling_1h --limit 10
```

```json
{
  "status": 400,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "scope \"actor\" is not valid for metric \"requests\"."
  }
}
```

Full table: [Scope × metric validity](/docs/modules/quotas#scope--metric-validity).

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { error } = await adminNaturaliEngine.quotas.createQuota({
  body: {
    project_id: PROJECT_ID,
    scope: 'actor',
    metric: 'requests',
    window: 'rolling_1h',
    limit: 10,
  },
});
console.log(error); // 400 — scope "actor" is not valid for metric "requests".
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/quotas" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"scope\":\"actor\",\"metric\":\"requests\",\"window\":\"rolling_1h\",\"limit\":10}" \
  | jq '{error}'
```

</TabItem>
</Tabs>

---

## Step 8 — One user is blocked, the other is not

Ada is over the 30-token cap, so her next turn is refused before the generation starts with `429 QUOTA_EXCEEDED` ([Quotas](/docs/modules/quotas)). Blake is at zero and runs normally.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine add-session-message --session-id "$ADA_SESSION_ID" --message "And another use?"
```

```bash
# → expect-fail
naturali-engine generate-session-response --wait true --session-id "$ADA_SESSION_ID"
```

The error carries the quota that fired and the window reset:

```json
{
  "status": 429,
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "Quota exceeded for actor.",
    "meta": {
      "quota_id": "quota_...",
      "metric": "tokens",
      "limit": 30,
      "window": "calendar_month",
      "resets_at": "2026-08-01T00:00:00.000Z"
    }
  }
}
```

Blake, same quota:

```bash
BLAKE_SESSION_ID=$(naturali-engine create-session --agent-id "$AGENT_ID" \
  --actor-id "$BLAKE_ID" --name "Blake session" | jq -r '.id')
naturali-engine add-session-message --session-id "$BLAKE_SESSION_ID" \
  --message "Name one use for a rubber band."
naturali-engine generate-session-response --wait true --session-id "$BLAKE_SESSION_ID" | jq '{status}'
naturali-engine get-usage-aggregate --project-id "$PROJECT_ID" --group-by actor | jq '.groups.data'
```

```json
{ "status": "completed" }
```

Separate buckets — Ada capped, Blake spending:

```json
[
  { "key": "actor_...", "input_tokens": 36, "output_tokens": 14, "cost_usd": null },
  { "key": "actor_...", "input_tokens": 36, "output_tokens": 20, "cost_usd": null }
]
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: adaSession.id },
  body: { message: 'And another use?' },
});

const { error } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: adaSession.id },
  query: { wait: true },
  body: {},
});
console.log(error.error.code, error.error.meta.resets_at); // QUOTA_EXCEEDED ...

const { data: blakeSession } = await adminNaturaliEngine.sessions.createSession({
  body: { agent_id: AGENT_ID, actor_id: blake.id, name: 'Blake session' },
});
await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: blakeSession.id },
  body: { message: 'Name one use for a rubber band.' },
});
const { data: blakeTurn } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: blakeSession.id },
  query: { wait: true },
  body: {},
});
console.log(blakeTurn.status); // completed — a separate budget
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"And another use?"}' > /dev/null

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{error}'

BLAKE_SESSION_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"agent_id\":\"$AGENT_ID\",\"actor_id\":\"$BLAKE_ID\",\"name\":\"Blake session\"}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$BLAKE_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"Name one use for a rubber band."}' > /dev/null

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$BLAKE_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{status}'
```

</TabItem>
</Tabs>

:::note
The check runs before a generation starts, never mid-stream, so a budget can overshoot by at most one generation.
:::

---

## Step 9 — Raise the cap

`limit` and `mode` are the only mutable fields on a [quota](/docs/modules/quotas#data-model). The check reads the meter live, so Ada resumes immediately.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-quota --quota-id "$QUOTA_ID" --limit 100000 | jq '{limit, mode}'
naturali-engine generate-session-response --wait true --session-id "$ADA_SESSION_ID" | jq '{status}'
```

Expected output:

```json
{ "limit": 100000, "mode": "enforce" }
{ "status": "completed" }
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.quotas.updateQuota({
  path: { quota_id: quota.id },
  body: { limit: 100000 },
});

const { data: resumed } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: adaSession.id },
  query: { wait: true },
  body: {},
});
console.log(resumed.status); // completed
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/quotas/$QUOTA_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"limit":100000}' | jq '{limit, mode}'

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{status}'
```

</TabItem>
</Tabs>

For a per-user allowance, set `scope_ref` to the actor id. It does not override the null-ref quota: every applicable quota is checked and the tightest breach wins.

---

## Step 10 — A cost cap with no prices protects nothing

An event with no [price-book](/docs/modules/usage#pricing) row contributes `0` to a `cost_usd` quota, so on an unpriced project the cap fails open. A cost check that finds unpriced AI usage files a `quota_unpriced` [exception](/docs/modules/exceptions#severity) naming the rows to price, deduped on the quota; a partially priced project files the same item.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
COST_QUOTA_ID=$(naturali-engine create-quota --project-id "$PROJECT_ID" \
  --scope project --metric cost_usd --window calendar_month --limit 5 | jq -r '.id')

naturali-engine add-session-message --session-id "$BLAKE_SESSION_ID" --message "Another use?"
naturali-engine generate-session-response --wait true --session-id "$BLAKE_SESSION_ID" | jq '{status}'

naturali-engine list-exceptions --project-id "$PROJECT_ID" --kind quota_unpriced \
  | jq '.data[0] | {kind, severity, status, title, occurrence_count, detail}'
```

The generation is not blocked; the dead cap is filed for triage:

```json
{ "status": "completed" }
{
  "kind": "quota_unpriced",
  "severity": "warning",
  "status": "open",
  "title": "Cost quota quota_... cannot be enforced: the window metered usage no price row covered",
  "occurrence_count": 1,
  "detail": {
    "quota_id": "quota_...",
    "scope": "project",
    "scope_ref": null,
    "metric": "cost_usd",
    "window": "calendar_month",
    "limit": 5,
    "metered_event_count": 2,
    "unpriced_event_count": 2,
    "unpriced_rows": [
      { "provider": "ollama", "model": "qwen2.5:0.5b", "component": "input_tokens" },
      { "provider": "ollama", "model": "qwen2.5:0.5b", "component": "output_tokens" }
    ]
  }
}
```

Fix: configure the [price book](/docs/modules/usage#pricing) ([Meter and Budget Your Project's Spend](/docs/tutorials/metering-and-budgets)). A `tokens` quota has no such dependency; when in doubt, cap tokens.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: costQuota } = await adminNaturaliEngine.quotas.createQuota({
  body: {
    project_id: PROJECT_ID,
    scope: 'project',
    metric: 'cost_usd',
    window: 'calendar_month',
    limit: 5,
  },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: blakeSession.id },
  body: { message: 'Another use?' },
});
await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: blakeSession.id },
  query: { wait: true },
  body: {},
});

const { data: filed } = await adminNaturaliEngine.exceptions.listExceptions({
  params: { query: { project_id: PROJECT_ID, kind: 'quota_unpriced' } },
});
console.log(filed.data[0].detail.unpriced_event_count);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
COST_QUOTA_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/quotas" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"scope\":\"project\",\"metric\":\"cost_usd\",\"window\":\"calendar_month\",\"limit\":5}" \
  | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$BLAKE_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"Another use?"}' > /dev/null

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$BLAKE_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{status}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/exceptions?project_id=$PROJECT_ID&kind=quota_unpriced" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[0] | {kind, severity, title, detail}'
```

</TabItem>
</Tabs>

---

## Step 11 — Observe before you enforce

`mode: monitor` runs the same check, fires the `quotas.exceeded` [webhook](/docs/modules/webhooks), writes a `quotas:MonitorBreach` [audit entry](/docs/modules/audit-log#system-originated-entries), and lets the request through.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-quota --quota-id "$QUOTA_ID" --limit 1 --mode monitor | jq '{limit, mode}'

naturali-engine add-session-message --session-id "$ADA_SESSION_ID" --message "One more use?"
naturali-engine generate-session-response --wait true --session-id "$ADA_SESSION_ID" | jq '{status}'
```

A 1-token cap is exceeded and the turn still completes:

```json
{ "limit": 1, "mode": "monitor" }
{ "status": "completed" }
```

The breach is recorded once per window, with no principal:

```bash
naturali-engine list-audit-entries --project-id "$PROJECT_ID" --action "quotas:MonitorBreach" \
  | jq '.data[0] | {action, resource_srn, principal_type, principal_id, detail}'
```

```json
{
  "action": "quotas:MonitorBreach",
  "resource_srn": "srn:project/proj_.../quota/quota_...",
  "principal_type": null,
  "principal_id": null,
  "detail": {
    "kind": "quota_monitor_breach",
    "quota_id": "quota_...",
    "scope": "actor",
    "scope_ref": null,
    "metric": "tokens",
    "window": "calendar_month",
    "window_key": "2026-07",
    "limit": 1,
    "observed_value": 129
  }
}
```

`observed_value` against `limit` sizes a real limit before flipping `mode` back to `enforce`.

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.quotas.updateQuota({
  path: { quota_id: quota.id },
  body: { limit: 1, mode: 'monitor' },
});

await adminNaturaliEngine.sessions.addSessionMessage({
  path: { session_id: adaSession.id },
  body: { message: 'One more use?' },
});
const { data: allowed } = await adminNaturaliEngine.sessions.generateSessionResponse({
  path: { session_id: adaSession.id },
  query: { wait: true },
  body: {},
});
console.log(allowed.status); // completed — monitor mode does not block

const { data: audit } = await adminNaturaliEngine.auditLog.listAuditEntries({
  params: {
    query: { project_id: PROJECT_ID, action: 'quotas:MonitorBreach' },
  },
});
console.log(audit.data[0].detail.observed_value, audit.data[0].detail.limit);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PATCH "$NATURALI_ENGINE_BASE_URL/api/v1/quotas/$QUOTA_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"limit":1,"mode":"monitor"}' | jq '{limit, mode}'

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/messages" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"One more use?"}' > /dev/null

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/sessions/$ADA_SESSION_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{}' | jq '{status}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/audit-log?project_id=$PROJECT_ID&action=quotas:MonitorBreach" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[0] | {action, principal_type, detail}'
```

</TabItem>
</Tabs>

---

## Next Steps

- [Meter and Budget Your Project's Spend](/docs/tutorials/metering-and-budgets) — price usage so `cost_usd` caps bite; webhook before a budget is hit.
- Per-user memory via `knowledge_config.memory_store_ids` — [Give Your Agent Long-Term Memory](/docs/tutorials/memories-agent), [Actors — Per-Actor Memory](/docs/modules/actors#per-actor-memory).
- [Gate a Dangerous Tool with Guardrails](/docs/tutorials/gate-a-tool-with-guardrails) — cap an individual tool call.
- [Exceptions](/docs/modules/exceptions) — triage what a breached cap filed.
