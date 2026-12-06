---
description: 'Turn "did my prompt change make the agent worse?" into a number: a dataset of test cases, deterministic scorers, and two runs compared.'
keywords:
  - AI agent evaluation
  - LLM regression testing
  - prompt regression
  - agent test suite
  - eval dataset
  - baseline comparison
sidebar_position: 26
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Evaluate an Agent

[Traces](/docs/modules/traces) show what one run did; an [evaluation](/docs/modules/evaluations) shows whether the distribution of runs got better or worse after a prompt, model or tool change. A **dataset** holds test cases, an **eval** binds an agent to that dataset plus **scorers**, and a **run** executes the real agent against every case and scores the outputs. Build a small suite, run it, fix the prompt, and measure the fix against the first run as a baseline.

Scorers here are deterministic; no judge model. For open-ended answers, see [Judge Open-Ended Answers](/docs/tutorials/judge-open-ended-answers).

## Prerequisites

- naturali engine running locally at `http://localhost:5047` ([Quick Start](/docs/getting-started)); [Key Concepts](/docs/getting-started/concepts); [Configuration](/docs/self-hosting/configuration).
- [Ollama](https://ollama.com) with `qwen2.5:0.5b`. For xAI, OpenAI, Anthropic, or Amazon Bedrock see [Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms).
- [CLI](/docs/cli) or [SDK](/docs/sdk).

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

See [Users](/docs/modules/users#examples).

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

## Step 2 — Create the agent under test

A support agent with a deliberately vague prompt; the first run measures it, the second fixes it. See [Projects](/docs/modules/projects), [AI Providers](/docs/modules/ai-providers), and [Agents](/docs/modules/agents).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Eval Workshop" | jq -r '.id')

AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')

AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Billing Assistant" \
  --instructions "You are a billing support assistant. Answer in one short sentence." | jq -r '.id')

echo "AGENT_ID: $AGENT_ID"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Eval Workshop' },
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
    name: 'Billing Assistant',
    instructions:
      'You are a billing support assistant. Answer in one short sentence.',
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Eval Workshop"}' | jq -r '.id')

AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')

AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Billing Assistant\",\"instructions\":\"You are a billing support assistant. Answer in one short sentence.\"}" | jq -r '.id')
```

</TabItem>
</Tabs>

---

## Step 3 — Build a dataset

A **dataset item** is one test case: `input` is an array of `{ role, content }` messages replayed verbatim as the generation's input; `metadata` is a free-form bag the platform never interprets, readable from a `json_logic` scorer. Fields: [Evaluations — Dataset item](/docs/modules/evaluations#dataset-item).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
DATASET_ID=$(naturali-engine create-dataset \
  --project-id "$PROJECT_ID" \
  --name "billing-questions" \
  --description "Questions every release must still answer" | jq -r '.id')

naturali-engine create-dataset-item --dataset-id "$DATASET_ID" \
  --input '[{"role":"user","content":"When is my invoice issued?"}]' \
  --expected-output "Your invoice is issued on the first of each month." \
  --metadata '{"topic":"invoicing"}' | jq -r '.id'

naturali-engine create-dataset-item --dataset-id "$DATASET_ID" \
  --input '[{"role":"user","content":"How do I get a refund?"}]' \
  --expected-output "Open a refund request from the order page." \
  --metadata '{"topic":"refunds"}' | jq -r '.id'

naturali-engine create-dataset-item --dataset-id "$DATASET_ID" \
  --input '[{"role":"user","content":"How do I cancel my plan?"}]' \
  --expected-output "Cancel from Billing then Subscription." \
  --metadata '{"topic":"cancellation"}' | jq -r '.id'

naturali-engine list-dataset-items --dataset-id "$DATASET_ID" | jq '.data | map({id, topic: .metadata.topic})'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: dataset } = await adminNaturaliEngine.evaluations.createDataset({
  body: {
    project_id: project.id,
    name: 'billing-questions',
    description: 'Questions every release must still answer',
  },
});

const cases = [
  {
    question: 'When is my invoice issued?',
    expected: 'Your invoice is issued on the first of each month.',
    topic: 'invoicing',
  },
  {
    question: 'How do I get a refund?',
    expected: 'Open a refund request from the order page.',
    topic: 'refunds',
  },
  {
    question: 'How do I cancel my plan?',
    expected: 'Cancel from Billing then Subscription.',
    topic: 'cancellation',
  },
];

for (const testCase of cases) {
  await adminNaturaliEngine.evaluations.createDatasetItem({
    path: { dataset_id: dataset.id },
    body: {
      input: [{ role: 'user', content: testCase.question }],
      expected_output: testCase.expected,
      metadata: { topic: testCase.topic },
    },
  });
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
DATASET_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/datasets" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"billing-questions\",\"description\":\"Questions every release must still answer\"}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/datasets/$DATASET_ID/items" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"input":[{"role":"user","content":"When is my invoice issued?"}],"expected_output":"Your invoice is issued on the first of each month.","metadata":{"topic":"invoicing"}}' | jq -r '.id'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/datasets/$DATASET_ID/items" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data | map({id, topic: .metadata.topic})'
```

</TabItem>
</Tabs>

A [content purge](/docs/tutorials/data-retention-and-zero-retention) never deletes or rewrites a dataset item.

---

## Step 4 — Bind an eval with two scorers

An eval freezes the criteria: agent under test, dataset, scorers, and the threshold the verdict gates on. Scorer config lives on the eval, not the agent, so two runs are judged the same way and their comparison measures the agent.

The [`claim`](/docs/modules/evaluations#the-claim) states what a passing run backs, over which inputs, and what it does not cover; each run copies it.

A run starts the agent on every item under the eval's `policy_ids` ([Evaluations — Run authority](/docs/modules/evaluations#run-authority)); the policy below allows that and nothing else.

Two deterministic scorers:

| Scorer | Asks |
| --- | --- |
| `json_logic` | Did the agent answer at all? |
| `contains` | Did it include the mandated support hand-off? |

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
POLICY_ID=$(naturali-engine create-policy \
  --name "billing-regression-run" \
  --document '{"statement":[{"effect":"Allow","action":["agents:CreateAgentGeneration"]}]}' | jq -r '.id')

EVAL_ID=$(naturali-engine create-eval \
  --project-id "$PROJECT_ID" \
  --name "billing-regression" \
  --agent-id "$AGENT_ID" \
  --dataset-id "$DATASET_ID" \
  --policy-ids '["'"$POLICY_ID"'"]' \
  --scorers '[{"type":"json_logic","name":"non_empty","expression":{"!=":[{"var":"output"},""]}},{"type":"contains","name":"names_billing_email","value":"billing@example.com"}]' \
  --pass-threshold 0.67 \
  --claim '{"statement":"Answers a billing question and hands off to billing@example.com","population":"Billing questions from customers","limits":["English only"]}' | jq -r '.id')

naturali-engine get-eval --eval-id "$EVAL_ID" | jq '{name, pass_threshold, scorers, claim}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: policy } = await adminNaturaliEngine.policies.createPolicy({
  body: {
    name: 'billing-regression-run',
    document: {
      statement: [{ effect: 'Allow', action: ['agents:CreateAgentGeneration'] }],
    },
  },
});

const { data: evaluation } = await adminNaturaliEngine.evaluations.createEval({
  body: {
    project_id: project.id,
    name: 'billing-regression',
    agent_id: agent.id,
    dataset_id: dataset.id,
    policy_ids: [policy.id],
    scorers: [
      { type: 'json_logic', name: 'non_empty', expression: { '!=': [{ var: 'output' }, ''] } },
      { type: 'contains', name: 'names_billing_email', value: 'billing@example.com' },
    ],
    pass_threshold: 0.67,
    claim: {
      statement: 'Answers a billing question and hands off to billing@example.com',
      population: 'Billing questions from customers',
      limits: ['English only'],
    },
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
POLICY_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/policies" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"billing-regression-run","document":{"statement":[{"effect":"Allow","action":["agents:CreateAgentGeneration"]}]}}' | jq -r '.id')

EVAL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"billing-regression\",\"agent_id\":\"$AGENT_ID\",\"dataset_id\":\"$DATASET_ID\",\"policy_ids\":[\"$POLICY_ID\"],\"scorers\":[{\"type\":\"json_logic\",\"name\":\"non_empty\",\"expression\":{\"!=\":[{\"var\":\"output\"},\"\"]}},{\"type\":\"contains\",\"name\":\"names_billing_email\",\"value\":\"billing@example.com\"}],\"pass_threshold\":0.67,\"claim\":{\"statement\":\"Answers a billing question and hands off to billing@example.com\",\"population\":\"Billing questions from customers\",\"limits\":[\"English only\"]}}" | jq -r '.id')
```

</TabItem>
</Tabs>

A `json_logic` expression is evaluated over `input`, `output`, `object`, `expected`, and `item.metadata`; other scorer types: [Evaluations — Scorers](/docs/modules/evaluations#scorers).

---

## Step 5 — Run it and read the verdict

`wait: true` executes the items sequentially in-process and returns the run terminal, with scores. Capped at 25 items; larger suites use [queued runs](/docs/tutorials/judge-open-ended-answers).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
BASELINE_RUN_ID=$(naturali-engine start-eval-run --eval-id "$EVAL_ID" --wait true | jq -r '.id')

naturali-engine get-eval-run --eval-id "$EVAL_ID" --eval-run-id "$BASELINE_RUN_ID" \
  | jq '{status, verdict, agent_version, item_count, completed_count, errored_count, aggregate_scores}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: baselineRun } = await adminNaturaliEngine.evaluations.startEvalRun({
  path: { eval_id: evaluation.id },
  body: { wait: true },
});

console.log(baselineRun.status); // 'completed'
console.log(baselineRun.verdict); // 'refuted' — the prompt never mentions the hand-off
console.log(baselineRun.aggregate_scores);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
BASELINE_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"wait":true}' | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$BASELINE_RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status, verdict, aggregate_scores}'
```

</TabItem>
</Tabs>

Expected shape (`contains` fails every item; the prompt never asks for a hand-off):

```json
{
  "status": "completed",
  "verdict": "refuted",
  "agent_version": 1,
  "item_count": 3,
  "completed_count": 3,
  "errored_count": 0,
  "aggregate_scores": {
    "scorers": {
      "non_empty": { "mean": 1, "pass_rate": 1 },
      "names_billing_email": { "mean": 0, "pass_rate": 0 }
    },
    "pass_rate": 0,
    "scored_item_count": 3
  }
}
```

Per-item results say which case regressed:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-eval-results --eval-id "$EVAL_ID" --eval-run-id "$BASELINE_RUN_ID" \
  | jq '.data | map({input: .input[0].content, output, passed, scores: [.scores[] | {scorer, score}]})'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: results } = await adminNaturaliEngine.evaluations.listEvalResults({
  path: { eval_id: evaluation.id, eval_run_id: baselineRun.id },
});

for (const result of results.data) {
  console.log(result.passed, result.output, result.scores);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$BASELINE_RUN_ID/results" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  | jq '.data | map({output, passed, scores})'
```

</TabItem>
</Tabs>

Each result carries `generation_id`, so any case opens as an ordinary [generation](/docs/modules/generations) with a readable [trace](/docs/tutorials/debug-session-generation-trace-history).

:::warning[Eval runs have real side effects]

Every item is a real generation: an agent with a write-capable `http` or `mcp` [tool](/docs/modules/tools) performs N real writes per run. There is no tool-stub mode. Point an eval'd agent's tools at a staging target.

:::

---

## Step 6 — Fix the prompt, then measure the fix

Add the missing instruction; this archives a new agent [version](/docs/modules/agents#versioning-and-staged-rollout), stamped on the next run.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-agent --agent-id "$AGENT_ID" \
  --instructions "You are a billing support assistant. Answer in one short sentence, then add: For more help, contact billing@example.com" \
  --version-label "adds-handoff" | jq '{version}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: v2 } = await adminNaturaliEngine.agents.updateAgent({
  path: { agent_id: agent.id },
  body: {
    instructions:
      'You are a billing support assistant. Answer in one short sentence, then add: For more help, contact billing@example.com',
    version_label: 'adds-handoff',
  },
});
console.log(v2.version); // 2
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -s -X PUT "$NATURALI_ENGINE_BASE_URL/api/v1/agents/$AGENT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"instructions":"You are a billing support assistant. Answer in one short sentence, then add: For more help, contact billing@example.com","version_label":"adds-handoff"}' \
  | jq '{version}'
```

</TabItem>
</Tabs>

Re-run the **same** eval, naming the first run as the baseline:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
CANDIDATE_RUN_ID=$(naturali-engine start-eval-run --eval-id "$EVAL_ID" --wait true \
  --baseline-run-id "$BASELINE_RUN_ID" | jq -r '.id')

naturali-engine get-eval-run --eval-id "$EVAL_ID" --eval-run-id "$CANDIDATE_RUN_ID" \
  | jq '{verdict, agent_version, pass_rate: .aggregate_scores.pass_rate, baseline: .aggregate_scores.baseline}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: candidateRun } = await adminNaturaliEngine.evaluations.startEvalRun({
  path: { eval_id: evaluation.id },
  body: { wait: true, baseline_run_id: baselineRun.id },
});

console.log(candidateRun.agent_version); // 2
console.log(candidateRun.aggregate_scores?.baseline);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
CANDIDATE_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"wait\":true,\"baseline_run_id\":\"$BASELINE_RUN_ID\"}" | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$CANDIDATE_RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.aggregate_scores.baseline'
```

</TabItem>
</Tabs>

Expected shape (positive `pass_rate_delta` = improvement over the baseline):

```json
{
  "verdict": "insufficient",
  "agent_version": 2,
  "pass_rate": 1,
  "baseline": {
    "run_id": "evrun_stmdkHIXmu4KwTDl",
    "scorers": {
      "non_empty": { "mean_delta": 0, "pass_rate_delta": 0 },
      "names_billing_email": { "mean_delta": 1, "pass_rate_delta": 1 }
    },
    "pass_rate_delta": 1,
    "compared_item_count": 3,
    "added_item_count": 0,
    "removed_item_count": 0
  }
}
```

:::note[Your numbers will differ]

`qwen2.5:0.5b` follows the instruction only some of the time, so `pass_rate_delta` may be `0.33` or `0.67` rather than `1`. The direction must hold: the run told about the hand-off scores at least as well as the one that was not.

:::

Every delta is computed over the item intersection (cases present and scorable in both runs); comparison rules: [Evaluations](/docs/modules/evaluations).

Three items cannot support a threshold of `0.67` even at a pass rate of `1`: the verdict reads the pass rate's interval, and three passes leave it at about `0.44`–`1`, so the run is `insufficient` while the baseline's `0` of `3` was already `refuted`. A suite that gates a release needs enough items for its interval to clear the threshold ([Evaluations — Pass semantics](/docs/modules/evaluations#pass-semantics)).

---

## Step 7 — Editing a case cannot rewrite history

Every result carries its own frozen copy of the item's `input` and `expected_output`, taken at run time ([Evaluations — Frozen inputs](/docs/modules/evaluations#frozen-inputs)), so dataset items keep full CRUD without touching past runs.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
ITEM_ID=$(naturali-engine list-dataset-items --dataset-id "$DATASET_ID" | jq -r '.data[0].id')

naturali-engine update-dataset-item --dataset-id "$DATASET_ID" --item-id "$ITEM_ID" \
  --input '[{"role":"user","content":"On what day is my invoice issued?"}]' \
  --expected-output "On the first of each month." | jq '{id, input}'

naturali-engine list-eval-results --eval-id "$EVAL_ID" --eval-run-id "$BASELINE_RUN_ID" \
  | jq '.data[0] | {frozen_input: .input[0].content, frozen_expected: .expected_output}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: items } = await adminNaturaliEngine.evaluations.listDatasetItems({
  path: { dataset_id: dataset.id },
});
const first = items.data[0];

await adminNaturaliEngine.evaluations.updateDatasetItem({
  path: { dataset_id: dataset.id, item_id: first.id },
  body: {
    input: [{ role: 'user', content: 'On what day is my invoice issued?' }],
    expected_output: 'On the first of each month.',
  },
});

const { data: old } = await adminNaturaliEngine.evaluations.listEvalResults({
  path: { eval_id: evaluation.id, eval_run_id: baselineRun.id },
});
console.log(old.data[0].input); // still the original wording
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
ITEM_ID=$(curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/datasets/$DATASET_ID/items" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.data[0].id')

curl -s -X PUT "$NATURALI_ENGINE_BASE_URL/api/v1/datasets/$DATASET_ID/items/$ITEM_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"input":[{"role":"user","content":"On what day is my invoice issued?"}],"expected_output":"On the first of each month."}' | jq '{id, input}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$BASELINE_RUN_ID/results" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data[0] | {input, expected_output}'
```

</TabItem>
</Tabs>

A baseline delta therefore never reports dataset drift as agent regression. Deleting an item nulls `dataset_item_id` on past results and changes nothing else.

---

## Step 8 — What the numbers mean

[Evaluations — Pass semantics](/docs/modules/evaluations#pass-semantics): an item passes when all its scorers pass; the run's verdict reads the pass rate's 95% interval against `pass_threshold`, never a pooled mean.

:::info[Errors are not zeros]

An item whose generation did not complete is an **error**: excluded from `aggregate_scores`, counted in `errored_count`, never scored 0. A run that scored nothing is `insufficient`.

:::

---

## What's next

- [Judge Open-Ended Answers](/docs/tutorials/judge-open-ended-answers) — answers with no single right string.
- [Grade Structured Output with Your Own Scorer](/docs/tutorials/grade-structured-output-with-your-own-scorer) — a business rule in your own code.
- [Gate a Canary Promotion on an Eval](/docs/tutorials/gate-a-canary-promotion-on-an-eval) — a rollout that waits for a supported verdict.
- [Evaluations](/docs/modules/evaluations) — full data model.
