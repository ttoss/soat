---
description: "Score answers with no single correct string: an llm_judge scorer with a pinned model and rubric, checked against your own grades, run queued."
keywords:
  - LLM as a judge
  - LLM judge scorer
  - grading AI output
  - queued eval run
  - AI evaluation threshold
  - judge calibration
  - cancel eval run
sidebar_position: 27
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Judge Open-Ended Answers

`exact_match` and `contains` need a known right string; summaries, explanations and rewrites have many correct forms. An `llm_judge` [scorer](/docs/modules/evaluations#llm-judge) grades the answer with a tool-less model completion through the same [AI providers](/docs/modules/ai-providers) path, returning a 0–1 score plus reasoning.

Bind an `llm_judge` scorer next to a deterministic one, read each item's `score` and `reasoning`, see why an unparseable verdict is an error rather than a zero, check the judge against your own grades, run the eval queued and poll, and cancel a run mid-flight. Assumes [Evaluate an Agent](/docs/tutorials/evaluate-an-agent).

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

## Step 2 — An agent with open-ended output

A support-reply drafter: no single correct draft exists. See [Agents](/docs/modules/agents) and [Evaluations — Dataset](/docs/modules/evaluations#dataset).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
PROJECT_ID=$(naturali-engine create-project --name "Judge Workshop" | jq -r '.id')

AI_PROVIDER_ID=$(naturali-engine create-ai-provider \
  --project-id "$PROJECT_ID" \
  --name "Local Ollama" \
  --provider "ollama" \
  --default-model "qwen2.5:0.5b" | jq -r '.id')

AGENT_ID=$(naturali-engine create-agent \
  --project-id "$PROJECT_ID" \
  --ai-provider-id "$AI_PROVIDER_ID" \
  --name "Reply Drafter" \
  --instructions "Draft a short, warm reply to the customer message. Two sentences at most." | jq -r '.id')

DATASET_ID=$(naturali-engine create-dataset --project-id "$PROJECT_ID" --name "reply-drafts" | jq -r '.id')

naturali-engine create-dataset-item --dataset-id "$DATASET_ID" \
  --input '[{"role":"user","content":"My package arrived damaged. What now?"}]' \
  --expected-output "Apologize, then offer a replacement or a refund and ask for a photo of the damage." | jq -r '.id'

naturali-engine create-dataset-item --dataset-id "$DATASET_ID" \
  --input '[{"role":"user","content":"I was charged twice this month."}]' \
  --expected-output "Apologize, confirm the duplicate charge will be refunded, and give the expected timeline." | jq -r '.id'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: project } = await adminNaturaliEngine.projects.createProject({
  body: { name: 'Judge Workshop' },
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
    name: 'Reply Drafter',
    instructions:
      'Draft a short, warm reply to the customer message. Two sentences at most.',
  },
});

const { data: dataset } = await adminNaturaliEngine.evaluations.createDataset({
  body: { project_id: project.id, name: 'reply-drafts' },
});

await adminNaturaliEngine.evaluations.createDatasetItem({
  path: { dataset_id: dataset.id },
  body: {
    input: [
      { role: 'user', content: 'My package arrived damaged. What now?' },
    ],
    expected_output:
      'Apologize, then offer a replacement or a refund and ask for a photo of the damage.',
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
PROJECT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Judge Workshop"}' | jq -r '.id')

AI_PROVIDER_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/ai-providers" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"Local Ollama\",\"provider\":\"ollama\",\"default_model\":\"qwen2.5:0.5b\"}" | jq -r '.id')

AGENT_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/agents" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Reply Drafter\",\"instructions\":\"Draft a short, warm reply to the customer message. Two sentences at most.\"}" | jq -r '.id')

DATASET_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/datasets" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"reply-drafts\"}" | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/datasets/$DATASET_ID/items" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"input":[{"role":"user","content":"My package arrived damaged. What now?"}],"expected_output":"Apologize, then offer a replacement or a refund and ask for a photo of the damage."}' | jq -r '.id'
```

</TabItem>
</Tabs>

---

## Step 3 — Bind the judge

The judge's `prompt` has three per-item slots: `{{input}}`, `{{output}}`, `{{expected}}` ([Evaluations — LLM judge](/docs/modules/evaluations#llm-judge)). `pass_threshold` on the scorer is required, no default. Keep a deterministic scorer alongside as a structural floor.

`model` pins the judge, so a change to the provider's default model cannot move the scores. The prompt carries a rubric saying what each score means; a judge asked for "a score" drifts toward the top ([Eval Design — Calibrating a judge](/docs/advanced/eval-design#calibrating-a-judge)).

Each run starts the agent under the eval's `policy_ids` ([Evaluations — Run authority](/docs/modules/evaluations#run-authority)); the policy below allows that and nothing else.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
POLICY_ID=$(naturali-engine create-policy \
  --name "reply-quality-run" \
  --document '{"statement":[{"effect":"Allow","action":["agents:CreateAgentGeneration"]}]}' | jq -r '.id')

EVAL_ID=$(naturali-engine create-eval \
  --project-id "$PROJECT_ID" \
  --name "reply-quality" \
  --policy-ids '["'"$POLICY_ID"'"]' \
  --agent-id "$AGENT_ID" \
  --dataset-id "$DATASET_ID" \
  --scorers '[{"type":"json_logic","name":"non_empty","expression":{"!=":[{"var":"output"},""]}},{"type":"llm_judge","name":"reply_judge","ai_provider_id":"'"$AI_PROVIDER_ID"'","model":"qwen2.5:0.5b","prompt":"You grade a customer support draft against a reference answer. Score 1 when the draft apologizes and offers the fix the reference names, 0.5 when it offers the fix without apologizing, 0 when it offers no fix. Reply with only JSON: {\"score\": <1, 0.5 or 0>, \"reasoning\": \"<one sentence>\"}. Customer message: {{input}} Draft reply: {{output}} Reference answer: {{expected}}","pass_threshold":0.7}]' \
  --pass-threshold 0.5 | jq -r '.id')

naturali-engine get-eval --eval-id "$EVAL_ID" | jq '.scorers | map({type, pass_threshold})'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: policy } = await adminNaturaliEngine.policies.createPolicy({
  body: {
    name: 'reply-quality-run',
    document: {
      statement: [{ effect: 'Allow', action: ['agents:CreateAgentGeneration'] }],
    },
  },
});

const { data: evaluation } = await adminNaturaliEngine.evaluations.createEval({
  body: {
    project_id: project.id,
    name: 'reply-quality',
    policy_ids: [policy.id],
    agent_id: agent.id,
    dataset_id: dataset.id,
    scorers: [
      { type: 'json_logic', name: 'non_empty', expression: { '!=': [{ var: 'output' }, ''] } },
      {
        type: 'llm_judge',
        name: 'reply_judge',
        ai_provider_id: provider.id,
        model: 'qwen2.5:0.5b',
        prompt:
          'You grade a customer support draft against a reference answer. ' +
          'Score 1 when the draft apologizes and offers the fix the reference names, ' +
          '0.5 when it offers the fix without apologizing, 0 when it offers no fix. ' +
          'Reply with only JSON: {"score": <1, 0.5 or 0>, "reasoning": "<one sentence>"}. ' +
          'Customer message: {{input}} Draft reply: {{output}} Reference answer: {{expected}}',
        pass_threshold: 0.7,
      },
    ],
    pass_threshold: 0.5,
  },
});
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
POLICY_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/policies" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"reply-quality-run","document":{"statement":[{"effect":"Allow","action":["agents:CreateAgentGeneration"]}]}}' | jq -r '.id')

EVAL_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_ID\",\"name\":\"reply-quality\",\"policy_ids\":[\"$POLICY_ID\"],\"agent_id\":\"$AGENT_ID\",\"dataset_id\":\"$DATASET_ID\",\"scorers\":[{\"type\":\"json_logic\",\"name\":\"non_empty\",\"expression\":{\"!=\":[{\"var\":\"output\"},\"\"]}},{\"type\":\"llm_judge\",\"name\":\"reply_judge\",\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"model\":\"qwen2.5:0.5b\",\"prompt\":\"You grade a customer support draft against a reference answer. Score 1 when the draft apologizes and offers the fix the reference names, 0.5 when it offers the fix without apologizing, 0 when it offers no fix. Reply with only JSON: {\\\"score\\\": <1, 0.5 or 0>, \\\"reasoning\\\": \\\"<one sentence>\\\"}. Customer message: {{input}} Draft reply: {{output}} Reference answer: {{expected}}\",\"pass_threshold\":0.7}],\"pass_threshold\":0.5}" | jq -r '.id')
```

</TabItem>
</Tabs>

Slots fill in one pass: a value containing `{{output}}` is never re-expanded, and an unrecognized `{{…}}` is left as written.

---

## Step 4 — Run it and read the reasoning

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RUN_ID=$(naturali-engine start-eval-run --eval-id "$EVAL_ID" --wait true | jq -r '.id')

naturali-engine get-eval-run --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" \
  | jq '{status, verdict, completed_count, errored_count, aggregate_scores}'

naturali-engine list-eval-results --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" \
  | jq '.data | map({output, error, scores})'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: run } = await adminNaturaliEngine.evaluations.startEvalRun({
  path: { eval_id: evaluation.id },
  body: { wait: true },
});

const { data: results } = await adminNaturaliEngine.evaluations.listEvalResults({
  path: { eval_id: evaluation.id, eval_run_id: run.id },
});

for (const result of results.data) {
  const judge = result.scores?.find((s) => s.scorer === 'reply_judge');
  console.log(judge?.score, judge?.reasoning, result.error);
}
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"wait":true}' | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$RUN_ID/results" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '.data | map({output, error, scores})'
```

</TabItem>
</Tabs>

A judged item (the score gates; `reasoning` is stored for audit):

```json
{
  "output": "I am sorry your package arrived damaged. Send us a photo and we will ship a replacement right away.",
  "error": null,
  "scores": [
    { "scorer": "non_empty", "score": 1, "passed": true },
    {
      "scorer": "reply_judge",
      "score": 0.9,
      "passed": true,
      "reasoning": "Apologizes, asks for a photo, and offers a replacement."
    }
  ]
}
```

:::note[A small judge model may not answer in JSON]

The judge must reply with a JSON object carrying a numeric `score` between 0 and 1. `qwen2.5:0.5b` often ignores that, so items come back with `error` set and no `scores`. An ungraded answer is an error, never a 0; an out-of-range score is rejected, not clamped. Errored items are excluded from `aggregate_scores` and counted in `errored_count`. Use a real judge model ([Connect Third-Party LLMs](/docs/tutorials/connect-third-party-llms)) for a suite you gate on.

:::

Re-run the baseline when you change the judge's `model`. The judge's `ai_provider_id` must belong to the eval's project; the project's default [model route](/docs/modules/model-routes) applies when the scorer pins none.

---

## Step 5 — Check the judge against your own grades

A judge's `pass_threshold` means nothing until the judge agrees with your own verdicts ([Eval Design — Calibrating a judge](/docs/advanced/eval-design#calibrating-a-judge)). Label each draft with your verdict, then read how far the judge agrees.

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
RESULT_IDS=$(naturali-engine list-eval-results --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" | jq -r '.data[].id')
FIRST_RESULT_ID=$(echo "$RESULT_IDS" | sed -n 1p)
SECOND_RESULT_ID=$(echo "$RESULT_IDS" | sed -n 2p)

naturali-engine label-eval-result --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" \
  --eval-result-id "$FIRST_RESULT_ID" --passed true | jq '.human_label | {passed}'

naturali-engine label-eval-result --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" \
  --eval-result-id "$SECOND_RESULT_ID" --passed false \
  --note "Apologizes without resolving anything." | jq '.human_label | {passed, note}'

naturali-engine get-eval-run-calibration --eval-id "$EVAL_ID" --eval-run-id "$RUN_ID" \
  | jq '{labeled_count, scorers}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: graded } = await adminNaturaliEngine.evaluations.listEvalResults({
  path: { eval_id: evaluation.id, eval_run_id: run.id },
});

// Your own verdict per draft, in result order.
const humanPassed = [true, false];

for (const [index, result] of graded.data.entries()) {
  await adminNaturaliEngine.evaluations.labelEvalResult({
    path: {
      eval_id: evaluation.id,
      eval_run_id: run.id,
      eval_result_id: result.id,
    },
    body: { passed: humanPassed[index] ?? false },
  });
}

const { data: calibration } = await adminNaturaliEngine.evaluations.getEvalRunCalibration({
  path: { eval_id: evaluation.id, eval_run_id: run.id },
});
console.log(calibration.labeled_count, calibration.scorers);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
RESULT_IDS=$(curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$RUN_ID/results" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq -r '.data[].id')
FIRST_RESULT_ID=$(echo "$RESULT_IDS" | sed -n 1p)
SECOND_RESULT_ID=$(echo "$RESULT_IDS" | sed -n 2p)

curl -s -X PUT "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$RUN_ID/results/$FIRST_RESULT_ID/label" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"passed": true}' | jq '.human_label | {passed}'

curl -s -X PUT "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$RUN_ID/results/$SECOND_RESULT_ID/label" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"passed": false, "note": "Apologizes without resolving anything."}' | jq '.human_label | {passed, note}'

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$RUN_ID/calibration" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{labeled_count, scorers}'
```

</TabItem>
</Tabs>

```json
{
  "labeled_count": 2,
  "scorers": {
    "reply_judge": { "labeled": 2, "agreement": 0.5, "false_pass": 1, "false_fail": 0 }
  }
}
```

The labels stand in for your review: label each draft with your own verdict. A label never changes the result's `passed`; it is what the judge's agreement is measured against. Items the judge could not grade (Step 4) carry no `reply_judge` outcome and are left out of its count. On each disagreement (a result whose `reply_judge` outcome differs from its `human_label`), read the judge's `reasoning`, then fix the rubric or move `pass_threshold` with [`update-eval`](/docs/api/evaluations/update-eval) and run again. Label 20–30 drafts, borderline ones included, before gating on the judge; `evidence.min_calibration` makes a claim require it ([Evidence](/docs/modules/evaluations#evidence)).

---

## Step 6 — Run it queued instead of blocking

A judged suite makes two provider calls per item. `wait` selects the mode; both share one execution path, so runs are comparable.

| `wait` | Behavior |
| --- | --- |
| `true` | Executes items sequentially in-process, returns the run **terminal** with its scores. Capped at **25 items**. |
| `false` (default) | Enqueues one task per item, returns immediately with `status: "queued"`. No item cap. |

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
QUEUED_RUN=$(naturali-engine start-eval-run --eval-id "$EVAL_ID" --wait false)
QUEUED_RUN_ID=$(printf '%s' "$QUEUED_RUN" | jq -r '.id')

printf '%s' "$QUEUED_RUN" | jq '{status, item_count, aggregate_scores}'

# → retry 180
naturali-engine get-eval-run --eval-id "$EVAL_ID" --eval-run-id "$QUEUED_RUN_ID" | jq -e '.status == "completed"'

naturali-engine get-eval-run --eval-id "$EVAL_ID" --eval-run-id "$QUEUED_RUN_ID" \
  | jq '{status, verdict, completed_count, errored_count, pass_rate: .aggregate_scores.pass_rate}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: queued } = await adminNaturaliEngine.evaluations.startEvalRun({
  path: { eval_id: evaluation.id },
  body: { wait: false },
});
console.log(queued.status); // 'queued'

let settled = queued;
while (settled.status === 'queued' || settled.status === 'running') {
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const { data } = await adminNaturaliEngine.evaluations.getEvalRun({
    path: { eval_id: evaluation.id, eval_run_id: queued.id },
  });
  settled = data;
}
console.log(settled.verdict, settled.aggregate_scores);
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
QUEUED_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"wait":false}' | jq -r '.id')

curl -s "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$QUEUED_RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status, verdict, aggregate_scores}'
```

</TabItem>
</Tabs>

Each item is one queued task; the worker draining the last task settles the run and fires the `eval_runs.completed` [webhook](/docs/modules/webhooks) once. Poll the `evrun_…` id or subscribe to the webhook ([Gate a Canary Promotion on an Eval](/docs/tutorials/gate-a-canary-promotion-on-an-eval)).

An empty dataset is rejected in both modes; a `wait: true` run over 25 items is rejected naming the cap.

---

## Step 7 — Cancel a run mid-flight

Cancelling drops the run's outstanding tasks and settles it `cancelled` ([Evaluations — Canceling a run](/docs/modules/evaluations#canceling-a-run)).

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
DOOMED_RUN_ID=$(naturali-engine start-eval-run --eval-id "$EVAL_ID" --wait false | jq -r '.id')

naturali-engine cancel-eval-run --eval-id "$EVAL_ID" --eval-run-id "$DOOMED_RUN_ID" \
  | jq '{status, item_count, completed_count, errored_count, aggregate_scores, verdict}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data: doomed } = await adminNaturaliEngine.evaluations.startEvalRun({
  path: { eval_id: evaluation.id },
  body: { wait: false },
});

const { data: cancelled } = await adminNaturaliEngine.evaluations.cancelEvalRun({
  path: { eval_id: evaluation.id, eval_run_id: doomed.id },
});
console.log(cancelled.status); // 'cancelled'
console.log(cancelled.aggregate_scores); // null — deliberately
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
DOOMED_RUN_ID=$(curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"wait":false}' | jq -r '.id')

curl -s -X POST "$NATURALI_ENGINE_BASE_URL/api/v1/evals/$EVAL_ID/runs/$DOOMED_RUN_ID/cancel" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status, aggregate_scores}'
```

</TabItem>
</Tabs>

Expected shape:

```json
{
  "status": "cancelled",
  "item_count": 2,
  "completed_count": 0,
  "errored_count": 0,
  "aggregate_scores": null,
  "verdict": null
}
```

Written results are kept; `completed_count` / `errored_count` report what ran; `aggregate_scores` stays `null`. A cancelled run fires no lifecycle event; cancelling a finished run is a `400`.

---

## Next steps

- [Grade Structured Output with Your Own Scorer](/docs/tutorials/grade-structured-output-with-your-own-scorer) — a business rule in your own code.
- [Evaluations — Eval spend](/docs/modules/evaluations#eval-spend-is-separable-from-production-spend) — metered as `source: "eval"` / `"eval_judge"`.
- [Gate a Canary Promotion on an Eval](/docs/tutorials/gate-a-canary-promotion-on-an-eval) — a rollout that depends on a green suite.
- [Evaluations — LLM judge](/docs/modules/evaluations#llm-judge) — full contract.
