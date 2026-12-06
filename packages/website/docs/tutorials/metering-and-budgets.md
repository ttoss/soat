---
description: "Meter an agent's token usage, price it, aggregate per-project spend, and get pushed a webhook alert when a budget threshold is crossed."
keywords:
  - token usage metering
  - LLM cost tracking
  - AI budgets
  - usage thresholds
  - webhook alerts
sidebar_position: 19
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Meter and Budget Your Project's Spend

Every completed generation writes an append-only
[usage event](/docs/modules/usage) with the provider's token counts. This
tutorial prices that ledger, aggregates it per project, and subscribes a webhook
to the `usage_thresholds.crossed` budget alert.

## Prerequisites

- naturali engine running locally ([Quick Start](/docs/getting-started)).
- [Ollama](https://ollama.com) running locally with `qwen2.5:0.5b`.
- [Key Concepts](/docs/getting-started/concepts) if new to naturali engine.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
export NATURALI_ENGINE_BASE_URL=http://localhost:5047
```

</TabItem>
<TabItem value="sdk" label="SDK">

Snippets use the `NaturaliEngineClient` created in Step 1.

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
export NATURALI_ENGINE_URL=http://localhost:5047
```

</TabItem>
</Tabs>

---

## Step 1 — Log in as admin

Admin is the built-in superuser role ([Users](/docs/modules/users#examples)).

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
ADMIN_TOKEN=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/users/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}' | jq -r '.token')
```

</TabItem>
</Tabs>

---

## Step 2 — Create a project

Usage is metered and budgeted per [project](/docs/modules/projects#examples).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Metering Demo" | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Metering Demo' },
});
const PROJECT_ID = project.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Metering Demo"}' | jq -r '.id')
echo "PROJECT_ID: $PROJECT_ID"
```

</TabItem>
</Tabs>

---

## Step 3 — Create an agent and run a generation

Create a local Ollama [AI provider](/docs/modules/ai-providers#examples) and an
[agent](/docs/modules/agents#examples), then run one generation.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')
echo "AI_PROVIDER_ID: $AI_PROVIDER_ID"
AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Metered Agent" \
  --instructions "You are a concise assistant. Keep answers under 20 words." | jq -r '.id')
echo "AGENT_ID: $AGENT_ID"
GENERATION_ID=$(naturali-engine create-agent-generation --wait true \
  --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"Name three uses for a paperclip."}]' | jq -r '.id')
echo "GENERATION_ID: $GENERATION_ID"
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
    name: 'Metered Agent',
    instructions: 'You are a concise assistant. Keep answers under 20 words.',
  },
});

const { data: generation } = await adminNaturaliEngine.agents.createAgentGeneration({
  path: { agent_id: agent.id },
  query: { wait: true },
  body: { messages: [{ role: 'user', content: 'Name three uses for a paperclip.' }] },
});
const GENERATION_ID = generation.id;
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')
AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Metered Agent\",\"instructions\":\"You are a concise assistant. Keep answers under 20 words.\"}" | jq -r '.id')
GENERATION_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/agents/$AGENT_ID/generate?wait=true" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Name three uses for a paperclip."}]}' | jq -r '.id')
echo "GENERATION_ID: $GENERATION_ID"
```

</TabItem>
</Tabs>

---

## Step 4 — Inspect the raw usage meter

Each completed generation records one usage event whose
[**components**](/docs/modules/usage#meter-types-and-components) carry
`input_tokens`, `output_tokens`, `cached_tokens`, `cache_write_tokens` and a
non-billable `reasoning_tokens` detail. `cost_usd` is `null` until prices are registered;
naturali engine ships none by default.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-usage-events --generation-id "$GENERATION_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: meters } = await adminNaturaliEngine.usage.listUsageEvents({
  query: { generation_id: GENERATION_ID },
});
console.log(meters.data);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/events?generation_id=$GENERATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

</TabItem>
</Tabs>

> The meter is written shortly after the response returns; if the list is empty, re-run.

---

## Step 5 — Read the generation receipt

A [**receipt**](/docs/modules/usage#receipts-and-reconciliation) rolls a
generation's events into per-model line items with a `by_meter_type` split and
token totals, for reconciling against a provider invoice. Pass `orchestration_run_id` instead of `generation_id` for the same
shape summed across an orchestration run.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-usage-receipt --generation-id "$GENERATION_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: receipt } = await adminNaturaliEngine.usage.getUsageReceipt({
  query: { generation_id: GENERATION_ID },
});
console.log(receipt.input_tokens, receipt.output_tokens);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/receipt?generation_id=$GENERATION_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

</TabItem>
</Tabs>

---

## Step 6 — Aggregate the project's usage

`get-usage-aggregate` ([Aggregation](/docs/modules/usage#aggregation)) rolls the
project up over an optional `[from, to]` window,
bucketed by one dimension (`model`, `ai_provider`, `agent`, `orchestration_run`,
`day`, `meter_type`, `actor`, `session`, `source`) or by none for totals alone.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine get-usage-aggregate --project-id "$PROJECT_ID" --group-by day
naturali-engine get-usage-aggregate --project-id "$PROJECT_ID" --group-by model
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: byDay } = await adminNaturaliEngine.usage.getUsageAggregate({
  query: { project_id: PROJECT_ID, group_by: 'day' },
});
const { data: byModel } = await adminNaturaliEngine.usage.getUsageAggregate({
  query: { project_id: PROJECT_ID, group_by: 'model' },
});
console.log(byDay.totals, byModel.groups.data);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/aggregate?project_id=$PROJECT_ID&group_by=day" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/aggregate?project_id=$PROJECT_ID&group_by=model" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

</TabItem>
</Tabs>

Each group and `totals` carry summed token counts and `cost_usd` (`null` until
Step 7). Under `group_by=model` each group also carries `ai_provider_id`: two
providers can serve the same model name, so the model dimension buckets on both.

---

## Step 7 — Register prices (they apply going forward)

Cost is computed **at write time** from the price in effect. Prices are
immutable and non-retroactive: `effective_from` must be in the future, and
already-metered usage stays at `null`.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine upsert-price-book \
  --prices '[{"provider":"ollama","model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.0000001,"effective_from":"2099-01-01T00:00:00.000Z"},{"provider":"ollama","model":"qwen2.5:0.5b","component":"output_tokens","unit":"token","unit_price":0.0000002,"effective_from":"2099-01-01T00:00:00.000Z"}]'
naturali-engine get-price-book
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.usage.upsertPriceBook({
  body: {
    prices: [
      { provider: 'ollama', model: 'qwen2.5:0.5b', component: 'input_tokens', unit: 'token', unit_price: 0.0000001, effective_from: '2099-01-01T00:00:00.000Z' },
      { provider: 'ollama', model: 'qwen2.5:0.5b', component: 'output_tokens', unit: 'token', unit_price: 0.0000002, effective_from: '2099-01-01T00:00:00.000Z' },
    ],
  },
});
const { data: prices } = await adminNaturaliEngine.usage.getPriceBook();
console.log(prices.prices);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PUT "$NATURALI_ENGINE_URL/api/v1/usage/prices" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"prices":[{"provider":"ollama","model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.0000001,"effective_from":"2099-01-01T00:00:00.000Z"},{"provider":"ollama","model":"qwen2.5:0.5b","component":"output_tokens","unit":"token","unit_price":0.0000002,"effective_from":"2099-01-01T00:00:00.000Z"}]}'
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/prices" -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

</TabItem>
</Tabs>

> Resolution is most-specific-first: per-provider override, then project +
> provider-slug rate, then this global default ([Usage → Pricing](/docs/modules/usage)).

---

## Step 8 — Set a budget threshold and subscribe to the alert

A [`UsageThreshold`](/docs/modules/usage#usagethreshold) fires the
`usage_thresholds.crossed` [webhook](/docs/modules/webhooks) after any
usage-event write that crosses a project's windowed metric. A `tokens`
threshold works immediately (tokens are always metered); a `cost_usd`
threshold counts priced usage only. Create both, then subscribe a webhook.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-usage-threshold \
  --project-id "$PROJECT_ID" \
  --metric tokens \
  --window rolling_24h \
  --threshold 1
naturali-engine create-usage-threshold \
  --project-id "$PROJECT_ID" \
  --metric cost_usd \
  --window calendar_month \
  --threshold 50
HOOK_POLICY_ID=$(naturali-engine create-policy \
  --name "budget-alerts-reader" \
  --document '{"statement":[{"effect":"Allow","action":["usage:ListThresholds"]}]}' | jq -r '.id')
naturali-engine create-webhook \
  --project-id "$PROJECT_ID" \
  --name "budget-alerts" \
  --url "https://example.com/usage-alerts" \
  --events '["usage_thresholds.crossed"]' \
  --policy-ids '["'"$HOOK_POLICY_ID"'"]'
naturali-engine list-usage-thresholds --project-id "$PROJECT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
await adminNaturaliEngine.usage.createUsageThreshold({
  body: { project_id: PROJECT_ID, metric: 'tokens', window: 'rolling_24h', threshold: 1 },
});
await adminNaturaliEngine.usage.createUsageThreshold({
  body: { project_id: PROJECT_ID, metric: 'cost_usd', window: 'calendar_month', threshold: 50 },
});
const { data: hookPolicy } = await adminNaturaliEngine.policies.createPolicy({
  body: {
    name: 'budget-alerts-reader',
    document: { statement: [{ effect: 'Allow', action: ['usage:ListThresholds'] }] },
  },
});
await adminNaturaliEngine.webhooks.createWebhook({
  body: {
    project_id: PROJECT_ID,
    name: 'budget-alerts',
    url: 'https://example.com/usage-alerts',
    events: ['usage_thresholds.crossed'],
    policy_ids: [hookPolicy.id],
  },
});
const { data: thresholds } = await adminNaturaliEngine.usage.listUsageThresholds({
  query: { project_id: PROJECT_ID },
});
console.log(thresholds.data);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/usage/thresholds" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"metric\":\"tokens\",\"window\":\"rolling_24h\",\"threshold\":1}"
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/usage/thresholds" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"metric\":\"cost_usd\",\"window\":\"calendar_month\",\"threshold\":50}"
HOOK_POLICY_ID=$(curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/policies" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"budget-alerts-reader","document":{"statement":[{"effect":"Allow","action":["usage:ListThresholds"]}]}}' | jq -r '.id')
curl -s -X POST "$NATURALI_ENGINE_URL/api/v1/webhooks" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"budget-alerts\",\"url\":\"https://example.com/usage-alerts\",\"events\":[\"usage_thresholds.crossed\"],\"policy_ids\":[\"$HOOK_POLICY_ID\"]}"
curl -s "$NATURALI_ENGINE_URL/api/v1/usage/thresholds?project_id=$PROJECT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

</TabItem>
</Tabs>

The `tokens`/`rolling_24h` threshold (limit `1`) is already exceeded by Step
3's generation, so the **next** metered generation fires the webhook. Delivery
uses the standard signed envelope with this `data`:

```json
{
  "id": "uthr_V1StGXR8Z5jdHi6B",
  "project_id": "proj_V1StGXR8Z5jdHi6B",
  "metric": "tokens",
  "window": "rolling_24h",
  "threshold": 1,
  "last_fired_at": "2026-07-14T09:30:00.000Z",
  "fired_window_key": null,
  "created_at": "2026-07-14T09:00:00.000Z",
  "observed_value": 62
}
```

`data` is the threshold record as the thresholds listing returns it, plus
`observed_value`. Re-fire hysteresis:

- **`calendar_month`** fires at most once per `YYYY-MM` window
  (`fired_window_key`); re-arms at the month boundary.
- **`rolling_24h`** re-arms once the windowed value drops below 90% of the
  threshold (`fired_window_key` is `null`).

Thresholds are immutable: delete and recreate to change one, which resets its
fire state.

---

[Usage module](/docs/modules/usage): data model, pricing tiers, permissions.
