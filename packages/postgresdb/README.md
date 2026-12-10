# @naturali/engine-postgresdb

Database models and operations for naturali engine packages using [@ttoss/postgresdb](https://ttoss.dev/docs/modules/packages/postgresdb/).

## Installation

This package is part of the naturali engine monorepo. To use it in other packages:

```json
{
  "dependencies": {
    "@naturali/engine-postgresdb": "workspace:*",
    "@ttoss/postgresdb": "^0.1.0"
  }
}
```

## Usage

### Initialize Database

```typescript
import { initializeDatabase } from '@naturali/engine-postgresdb';

const db = await initializeDatabase();
// or with custom config
const db = await initialize({ models /* other sequelize options */ });
```

### Models

You can access the defined models as follows:

```typescript
import { models } from '@naturali/engine-postgresdb';

const { File } = models;
```

### Sync Database Schema

To sync the database schema, you need to define a `env.<your_environment>` file with your database connection settings. Then run:

```bash
pnpm run sync -e <your_environment>
```

To alter the schema, add the flag `--alter`. Check the [@ttoss/postgresdb sync documentation](https://ttoss.dev/docs/modules/packages/postgresdb-cli/#sync) for more details.

### Migrations `sync` cannot perform

`sequelize.sync()` creates missing tables and never alters an existing one: it
will not change a column's type, rename a table, or backfill a value. Even
with `alter`, a foreign-key column keeps its nullability: the models' set of
`NOT NULL` foreign keys is pinned by `tests/unit/tests/foreignKeyNullability.test.ts`,
so changing one fails until a migration makes the same change. Those
changes are **versioned migrations** in `src/migrations/`, run by the ledger
runner in [`@ttoss/postgresdb`](https://ttoss.dev/docs/modules/packages/postgresdb/)
and recorded in a `schema_migrations` table it maintains itself.

The flow they follow is
[PostgreSQL Migrations](https://ttoss.dev/docs/engineering/guidelines/postgres-migrations).
A drop, rename, type change or in-place conversion is an expand and a
contract one release apart: `.claude/rules/postgresdb.md`, first section.

| Migration                                            | Change                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2026-09-11-memory-tags-to-jsonb`                    | `memories.tags` and `memory_entries.tags` from `text[]` to key-value `jsonb`                                                                                                                                                                                                                                                                                                                 |
| `2026-09-16-memories-rename-and-provenance`          | `memories` -> `memory_stores` and `memory_entries` -> `memories`, `source_conversation_id`/`source_generation_id` collapsed into `source_id`                                                                                                                                                                                                                                                 |
| `2026-09-16-memory-assertions-and-shared-content`    | `memories.content`/`embedding` moved to a shared `memory_contents` row, `memory_assertions` added, `generations.conversation_id` and the `memory_stores` threshold pair added                                                                                                                                                                                                                |
| `2026-09-16-memory-rules-from-agent-extraction`      | `memory_rules` added, `memory_assertions.rule_id` made a foreign key into it, and each agent's `knowledge_config.extraction` moved to a rule on its write store                                                                                                                                                                                                                              |
| `2026-09-18-activity-entry-generation-id`            | `activity_entries.generation_id` promoted from the `detail` blob to an indexed column                                                                                                                                                                                                                                                                                                        |
| `2026-09-18-orchestration-run-idempotency-key`       | `orchestration_runs.idempotency_key`, unique per project                                                                                                                                                                                                                                                                                                                                     |
| `2026-09-22-tag-bag-gin-indexes`                     | a GIN index with `jsonb_path_ops` over every `tags` column, so a containment match is a lookup rather than a scan                                                                                                                                                                                                                                                                            |
| `2026-09-24-generation-idempotency-key`              | `generations.idempotency_key`, unique per project, and `generations.idempotency_digest`                                                                                                                                                                                                                                                                                                      |
| `2026-09-24-api-key-sha256`                          | `api_keys.key_hash_sha256`, unique, the SHA-256 a key is verified by; `api_keys.key_hash` nullable                                                                                                                                                                                                                                                                                           |
| `2026-09-24-foreign-key-nullability`                 | `agents.ai_provider_id`, `chats.ai_provider_id`, `api_keys.project_id` and `conversation_messages.actor_id` nullable, as their models declare                                                                                                                                                                                                                                                |
| `2026-09-24-orchestration-output-mapping`            | `orchestrations.output_mapping`, the declared shape of a run's `output`                                                                                                                                                                                                                                                                                                                      |
| `2026-09-25-usage-event-generation-public-id`        | `usage_events.generation_public_id`, the durable generation id `totals.distinct.generations` counts, backfilled from the generation or from a standalone generation's idempotency key                                                                                                                                                                                                        |
| `2026-09-26-usage-event-document-and-memory-store`   | `usage_events.document_id` and `usage_events.memory_store_id`, what an embedding event embedded; not backfilled                                                                                                                                                                                                                                                                              |
| `2026-09-26-usage-event-durable-public-ids`          | a public id beside every other attribution FK on `usage_events` (`agent`, `trace`, `orchestration_run`, `actor`, `session`, `ai_provider`, `tool`, `document`, `memory_store`), which `totals.distinct` counts, backfilled from the rows the FKs still name                                                                                                                                  |
| `2026-09-27-decider-tool-backend`                    | `deciders.tool_id`, the tool backend (`RESTRICT`), and `deciders.agent_id` nullable                                                                                                                                                                                                                                                                                                          |
| `2026-09-29-eval-run-decider-versions`               | `eval_runs.decider_versions`, the decider version each `decider` scorer grades under                                                                                                                                                                                                                                                                                                         |
| `2026-09-29-eval-group-by`                           | `evals.group_by`, the item `metadata` key a run rolls its scores up by                                                                                                                                                                                                                                                                                                                       |
| `2026-09-30-usage-event-publisher-project`           | `usage_events.publisher_project_id` (`SET NULL`) and its durable public id, the project that owns a resource called through a share                                                                                                                                                                                                                                                          |
| `2026-09-30-agent-records-outlive-agent`             | `agent_id` on generations, traces and sessions becomes nullable and `SET NULL`, with a backfilled, not-null `agent_public_id`, so a shared agent's records survive its owner deleting it                                                                                                                                                                                                     |
| `2026-09-30-ingestion-rules-outlive-converter`       | `ingestion_rules.tool_id` and `agent_id` become `SET NULL` on delete, with `tool_public_id` and `agent_public_id` kept beside them                                                                                                                                                                                                                                                           |
| `2026-10-01-share-cap`                               | `shares.cap`, the calls each acceptance may make per window                                                                                                                                                                                                                                                                                                                                  |
| `2026-10-01-price-book-resource`                     | `price_books.resource` and `quantity`, a row pricing one tool by what a call consumed                                                                                                                                                                                                                                                                                                        |
| `2026-10-01-generation-input-modalities`             | `generations.input_modalities`, the part types a turn's input carried                                                                                                                                                                                                                                                                                                                        |
| `2026-10-07-decisions-openai-shape`                  | decider questions and decision answers converted to the OpenAI Decisions API shape (arrays carrying `name`, `predicate` for `boolean`); `decisions.decider_id`/`decider_version` nullable and `decisions.questions` for a decision sent with its own questions                                                                                                                               |
| `2026-10-12-conversation-message-idempotency-digest` | `conversation_messages.idempotency_digest`, the digest of the request a session message's idempotency key names                                                                                                                                                                                                                                                                              |
| `2026-10-17-on-behalf-of`                            | `on_behalf_of` on `playbook_entries`, `playbook_executions`, `playbook_upgrades`, `playbook_exports` and `audit_entries`, the tool call a write was made for                                                                                                                                                                                                                                 |
| `2026-10-17-run-status-vocabulary`                   | run, attempt and delivery statuses renamed to `queued`/`running`/`completed`/`failed`/`cancelled` (enum labels renamed in place, string columns and the statuses inside `formation_operations.events` and `trigger_firings.result` rewritten), and `orchestration_runs.succeeded` → `orchestration_runs.completed` in webhook subscriptions, trigger patterns and stored formation templates |
| `2026-10-17-principal-pairs`                         | every `<verb>_by_user_id` naming who acted (config versions, playbook entries, executions, exports and upgrades, approval and exception resolution) becomes a `<verb>_by_principal_type`/`_id` pair, backfilled as `user`; `task_transitions.principal_kind` becomes `principal_type`                                                                                                        |
| `2026-10-17-failure-reasons-stored-error`            | `documents.failure_reason` to the jsonb `documents.error`, `eval_results.error` to jsonb, and every recorded failure reason — those two, formation event errors, and generation and trace errors with no `code` — to `{ code, message, meta? }`                                                                                                                                              |
| `2026-10-17-event-names`                             | every event name as `<resource type, plural>.<verb>` (`agents.generation.completed` → `generations.completed`, `eval_run.*` → `eval_runs.*`, …) in webhook subscriptions, trigger patterns, memory rule bindings and stored formation templates                                                                                                                                              |
| `2026-10-17-playbook-node-ids`                       | a playbook node's `key` renamed `id` and an input source's `node` renamed `node_id` in `playbooks.definition` and `playbook_versions.config`, field order kept, and `node` renamed `node_id` in each `playbook_upgrades.diff.changed` entry                                                                                                                                                  |
| `2026-10-19-document-pending-end-user`               | `documents.pending_session_id` and `documents.pending_actor_id`, the end user an ingest named, kept across the async-converter round trip                                                                                                                                                                                                                                                    |
| `2026-10-19-task-transition-idempotency-key`         | `idempotency_key`, unique per task, and `idempotency_digest` on `task_transitions` and on `approval_items`, which a parked transition writes instead                                                                                                                                                                                                                                         |
| `2026-10-19-approval-item-task-payload`              | `approval_items.task_payload`, the payload a parked task transition applies when its approval fires it                                                                                                                                                                                                                                                                                       |
| `2026-10-19-task-transition-workflow-versions`       | `task_transitions.from_workflow_version` and `to_workflow_version`, the versions a task migration moves a task between                                                                                                                                                                                                                                                                       |
| `2026-10-19-task-idempotency-key`                    | `tasks.idempotency_key`, unique per project, and `tasks.idempotency_digest`, the key and request digest of the create that wrote the task                                                                                                                                                                                                                                                    |
| `2026-10-20-playbook-case-actor`                     | `playbook_cases.actor_id` (`SET NULL`), the end user a case belongs to, and its index                                                                                                                                                                                                                                                                                                        |
| `2026-10-23-memory-content-normalized-hash`          | `memory_contents.normalized_hash` (`hashNormalizedMemoryContent`), the case- and punctuation-insensitive key spellings of one text share, backfilled, `NOT NULL` and indexed per store; no row is merged or rewritten                                                                                                                                                                        |
| `2026-10-23-list-keyset-indexes`                     | a `(project_id, sort key, public_id)` index on `generations`, `traces`, `audit_entries` and `usage_events`, the keyset a list page reads                                                                                                                                                                                                                                                     |
| `2026-11-01-model-facing-schemas-json`               | `agents.output_schema` and `tools.parameters` from `jsonb` to `json`, so a schema keeps its key order; a stored row keeps the order `jsonb` gave it                                                                                                                                                                                                                                          |
| `2026-11-01-definitions-keep-key-order`              | agent, guardrail, orchestration and workflow definitions and their `*_versions.config` from `jsonb` to `json`, so a write keeps its key order; stored values keep the order `jsonb` gave them                                                                                                                                                                                                |
| `2026-11-01-payloads-keep-key-order`                 | every payload, record and configuration column classified `order` (_JSON or JSONB_) from `jsonb` to `json`, so an object written from then on reads back in its key order                                                                                                                                                                                                                    |
| `2026-11-10-generation-acted-as`                     | `generations.acted_as_principal_type` and `_id`, the principal a turn's latest segment ran its tool calls as, backfilled from `started_by_*`                                                                                                                                                                                                                                                 |
| `2026-11-10-agent-policy-ids`                        | each agent `boundary_policy`, live and in every `agent_versions.config`, becomes a stored policy named in the new `agents.policy_ids` (`jsonb`) and in the version config in its place; `boundary_policy` dropped                                                                                                                                                                            |
| `2026-11-10-trigger-policy-ids`                      | each trigger's `policy_id` and `event_pattern` become `policy_ids` (the creator's grant ∩ that policy), `events` and `event_resources`; a trigger neither list expresses converts to match and allow nothing and gets a `manual` exception; `trigger_firings.acted_as_principal_*` added                                                                                                     |
| `2026-11-10-webhook-policy-ids`                      | each webhook's `policy_id` filter becomes `event_resources` (the resources its `Allow` statements on `*` name); `policy_ids` (`jsonb`, empty: no creator is recorded whose grant a webhook could carry) and `event_data` added; every webhook gets a `manual` exception; `policy_id` dropped                                                                                                 |
| `2026-11-10-policy-project-id`                       | `policies.project_id` (`CASCADE`), the project a policy belongs to, and its index; existing policies stay global                                                                                                                                                                                                                                                                             |
| `2026-11-12-principal-bound`                         | `generations.acted_as_principal_bound`, `orchestration_runs.principal_bound` and `playbook_versions.principal_bound`, the IAM token bound a stored principal acts under                                                                                                                                                                                                                      |
| `2026-11-12-memory-actor`                            | `memories.actor_id` (`SET NULL`), the end user a memory belongs to, and its `(memory_store_id, actor_id)` index                                                                                                                                                                                                                                                                              |
| `2026-11-13-policy-ids-public`                       | `api_keys.policy_ids` and `users.policy_ids` from internal integer ids to policy public ids, the form every other `policy_ids` column stores                                                                                                                                                                                                                                                 |
| `2026-11-13-agent-run-as`                            | `agents.run_as` (`caller` or `agent`), `NOT NULL`, default `caller`, so every existing agent's `policy_ids` keep capping its caller                                                                                                                                                                                                                                                          |
| `2026-11-13-work-authority`                          | `authority` on `generations`, `orchestration_runs`, `tasks`, `playbook_executions`, `eval_runs` and `trigger_firings`, the stored authority the row's work runs under, not backfilled; `triggers.created_by_user_id`, `orchestration_runs.principal_kind`/`_id`/`_bound` and `generations.acted_as_principal_bound` dropped                                                                  |
| `2026-11-14-resource-grants`                         | `policy_ids` (`jsonb`) on `evals`, `deciders`, `ingestion_rules`, `memory_rules` and `playbooks`, the grant their work runs under, not backfilled (a row without one grants nothing); `playbook_versions.principal_kind`/`_id`/`_bound` dropped                                                                                                                                              |
| `2026-11-14-generation-provenance`                   | `tools.trusted_output` (`NOT NULL`, default `false`), and `generations.untrusted_tool_results` and `knowledge_results` (`NOT NULL`, default `0`), the provenance counts `runtime.generations.*` reads                                                                                                                                                                                        |
| `2026-11-15-eval-run-definition`                     | `eval_runs.agent_public_id` and `eval_runs.definition` (`json`), the agent a run executes against and the scorers, threshold and grouping key it is graded by; filled from the Eval for `queued` and `running` runs, left null on terminal ones                                                                                                                                              |
| `2026-11-16-expire-work-without-authority`           | every unfinished generation, orchestration run, playbook execution and task without `authority` ended: generations and playbook executions `failed`, orchestration runs `expired`, each with a `WORK_AUTHORITY_MISSING` error; tasks `closed` in their current state; finished rows untouched, nothing backfilled                                                                            |
| `2026-11-18-eval-run-cancel-action`                  | `evaluations:CancelEvalRun` added beside every `evaluations:RunEval` in a stored policy statement (`policies.document`, `formations.template`, `formation_resources.last_applied_properties`), Allow and Deny alike                                                                                                                                                                          |
| `2026-11-18-usage-event-model-aliases`               | `usage_events.model` under a vendor model id renamed to the one alias of the event's provider that targets it; an id two aliases target, or none, kept; no other column written                                                                                                                                                                                                              |
| `2026-11-21-eval-run-verdict`                        | `evals.evidence` (`json`), the rules a verdict reads beyond the threshold; `eval_runs.verdict` and `eval_runs.verdict_reasons` beside `eval_runs.passed`                                                                                                                                                                                                                                     |
| `2026-11-21-eval-run-drop-passed`                    | `eval_runs.passed` dropped; `eval_runs.verdict` replaces it                                                                                                                                                                                                                                                                                                                                  |
| `2026-11-21-eval-claim`                              | `evals.claim` and `eval_runs.claim` (`json`), the claim an eval's runs test and the copy each run takes at creation; nothing filled                                                                                                                                                                                                                                                          |
| `2026-11-21-agent-version-claims`                    | `agent_versions.released_claims` (`json`), the claims a promotion's release gave up; nothing filled                                                                                                                                                                                                                                                                                          |
| `2026-11-21-agent-version-promotion-claims`          | `agent_versions.claims` (`json`), the claims a promotion stood on; nothing filled                                                                                                                                                                                                                                                                                                            |
| `2026-11-22-eval-result-human-label`                 | `eval_results.human_passed`, `label_note`, `labeled_by_principal_type`, `labeled_by_principal_id`, `labeled_at`, the label a user or API key gave a result; nothing filled                                                                                                                                                                                                                   |
| `2026-11-24-pinned-versions-required`                | `orchestration_runs.orchestration_version` and `tasks.workflow_version` `NOT NULL`; a row without one takes its live row's version                                                                                                                                                                                                                                                           |
| `2026-11-24-eval-criteria`                           | `evals.criteria` (`json`), the properties an eval's claim is made of, each binding scorers and defined by probes; nothing filled                                                                                                                                                                                                                                                             |
| `2026-11-26-task-transition-acts-for`                | `task_transitions.acts_for_type` and `acts_for_id`, whom the move was made for; nothing filled                                                                                                                                                                                                                                                                                               |
| `2026-11-26-lexical-gin-indexes`                     | a partial GIN index over `to_tsvector('simple', content)` on `document_chunks` and `memory_contents` (`lexicalContentIndex`), for the lexical half of knowledge search; a text past 512 KB is left out                                                                                                                                                                                       |
| `2026-11-26-task-transition-link`                    | `task_transitions.link`, the task link a history row records as added or removed; nothing filled                                                                                                                                                                                                                                                                                             |
| `2026-11-30-playbook-case-reusable-subject`          | `playbook_cases.reusable_subject`, the subject of a case created with `reuse_existing`, unique per playbook and actor; nothing filled                                                                                                                                                                                                                                                        |
| `2026-11-30-generation-conversation-window`          | `generations.conversation_window` (`json`), the conversation messages a turn read, from which its input is rebuilt; nothing filled                                                                                                                                                                                                                                                           |
| `2026-12-03-trigger-grant-holder`                    | every stored work `authority` naming a trigger's grant as `{ holder: 'trigger', trigger }`, in `grant` or a grant cap, rewritten to `{ holder: 'resource', carrier: 'triggers', id }`                                                                                                                                                                                                        |
| `2026-12-03-trigger-acts-for-issued-at-dropped`      | drops `triggers.acts_for_issued_at`; nothing reads it                                                                                                                                                                                                                                                                                                                                        |
| `2026-12-09-oauth-consent-grants-dropped`            | drops `oauth_consent_grants` with its index; nothing reads it                                                                                                                                                                                                                                                                                                                                |
| `2026-12-10-session-conversation-actor`              | `conversations.actor_id` of each conversation a session holds set to the session's `actor_id` where the conversation has none; an expand, its contract fills them again                                                                                                                                                                                                                      |
| `2026-12-10-session-conversation-actor-contracted`   | the contract of `2026-12-10-session-conversation-actor`: fills again the `actor_id` of each session conversation the previous release created without one                                                                                                                                                                                                                                    |
| `2026-12-10-actor-token-policy-ids`                  | `actor_tokens.policy_ids` (`jsonb`, `NOT NULL`, default `[]`), the grant every access token of the actor token acts under; a token naming none filled from its project's `actor_policy_ids`; an expand, its contract fills them again                                                                                                                                                        |
| `2026-12-10-actor-token-policy-ids-contracted`       | the contract of `2026-12-10-actor-token-policy-ids`: fills again the `policy_ids` of each actor token the previous release minted naming none, from its project's `actor_policy_ids`                                                                                                                                                                                                         |
| `2026-12-10-oauth-connection-sign-in-actor`          | `oauth_connections.actor_id` nullable: a sign-in's connection has no actor until its callback finds or creates one                                                                                                                                                                                                                                                                           |
| `2026-12-10-approval-item-resolver-kinds-dropped`    | drops `approval_items.resolver_kinds`; nothing reads it                                                                                                                                                                                                                                                                                                                                      |
| `2026-12-10-actor-identities`                        | `actor_identities` created and filled with each actor's `external_id` as an identity; a deferred trigger on `actors` adds the identity of an `external_id` the previous release writes. An expand: its contract drops the trigger and fills them again                                                                                                                                       |
| `2026-12-10-actor-identities-contracted`             | the contract of `2026-12-10-actor-identities`: drops the trigger on `actors` and its function, and fills again the identity of an `external_id` the previous release wrote without one                                                                                                                                                                                                       |

Run them from the server package, which owns the entrypoint:

```bash
node packages/server/dist/migrate.mjs status     # every migration, and when it ran
node packages/server/dist/migrate.mjs run --dry-run
node packages/server/dist/migrate.mjs run        # apply what is pending, then sync
```

#### Migrations run BEFORE the sync, not after

The guideline's default order is `sync` then `migrate`. This package inverts it,
and the entrypoint enforces it: a migration here renames a table the models
already describe under its new name, so a sync running first would create an
empty `memory_stores` beside the populated `memories` and then fail building an
index over a column the old table has not got. A migration that needs the
models' indexes mid-way calls `context.sync()` itself.

#### Adding one

1. A module in `src/migrations/`, built with `defineMigration`, named
   `YYYY-MM-DD-<change>` — the date it is written. Both the file and the
   migration's `name` carry it, so `ls` and `migrate status` read in the order
   they run.
2. Append it to `MIGRATIONS` in `src/migrations/index.ts`. **That array is the
   order**, not the prefix; a test fails if the two disagree. Order is a
   contract, and a name is permanent identity once merged — renaming or
   deleting one that has run anywhere makes the runner refuse to start.
3. Write `isApplied`. It reads the migration's own change back out of the
   schema, so a database that already carries it — one `sync` has just built,
   or one an operator brought to the same shape by hand — records it instead of
   replaying it. `tests/unit/tests/migrations.test.ts` fails on a migration
   without one, which is what keeps a new install from ever needing an operator
   `baseline`.
4. Make it idempotent. The ledger records what _finished_: a migration that
   throws leaves no row and is retried from the top.
5. There is no `down`. Roll forward with a new migration.

Never import a model into a migration: the models describe the schema the
migration is in the middle of changing.

#### Two traps every migration meets

**A step that must not half-land goes in one `context.run`.** `run` executes
through the pool, so two calls can land on different connections and `BEGIN` /
`COMMIT` across them is not a transaction. One multi-statement string is atomic
— Postgres wraps a simple query's statements in an implicit transaction — and
takes no `values`, because bind parameters force the single-statement protocol.

**Every `isApplied` runs before any `up`.** A probe answers for the database as
it stands now, not as an earlier pending migration will leave it.
`2026-09-16-memory-assertions-and-shared-content` has to test
`memory_entries` first for exactly this reason: on a database the rename has
not reached, `memories` is still the container and has no `content` column,
which would otherwise read as "already applied" and skip the databases that
need it.

## Development

### Building

```bash
pnpm build
```

### Testing

```bash
pnpm test
```

The suite runs against `dist`, so build first (`turbo run test` already depends on `build`).

### Adding New Models

1. Create a new model file in `src/models/`
2. Export it from `src/models/index.ts`
3. Register the model's `publicId` prefix in `src/utils/publicId.ts`
4. Declare unique constraints as **named indexes** (see below)
5. Update consuming packages as needed

### Unique Constraints Must Be Named Indexes

Never use column-level `unique: true` or the `@Unique` decorator. Declare every unique constraint as an entry in the model's `indexes` array with an explicit `name`:

```ts
@Table({
  tableName: 'agents',
  indexes: [
    {
      name: 'agents_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
  ],
})
export class Agent extends Model {
  @Column({ type: DataType.STRING(32), allowNull: false })
  declare publicId: string;
}
```

Column-level `unique` emits a bare `UNIQUE` in the column DDL instead of an index Sequelize can recognize later, so every `sync({ alter: true })` re-adds the same constraint until a name collision crashes boot with `42P07`. A named index is matched against the catalog by name and left alone on subsequent syncs.

The name must be explicit: Sequelize derives one from the table and field list when it is omitted, and a derived name silently exceeds Postgres's 63-character identifier limit on wider indexes — Postgres truncates what it stores, the derived name stops matching, and the re-add loop starts over.

Convention: `<table>_<field>_..._unique`, using snake_case column names (models are `underscored`). `tests/unit/tests/modelIndexes.test.ts` enforces all of this.

### Every Index Name Is Written, Never Derived

The same rule applies to **non-unique** indexes, suffixed `_idx`:

```ts
{ name: 'usage_events_project_id_created_at_idx', fields: ['project_id', 'created_at'] }
```

Omitting `name:` does not leave the index unnamed — Sequelize derives one from the table and field list. That derived name is a _function of the fields_, so editing the fields renames the index, and `sync({ alter: true })` responds to a rename by creating the new name and keeping the old one forever. The diff that causes it shows no rename at all, only a changed `fields:` array.

The test compares each name against the one Sequelize would derive, so a name that merely looks explicit does not pass.

### Never Use the `@Index` Decorator

**`@Index` is silently inert in this package.** The models ship compiled, and the bundler's `__decorate` helper invokes property decorators with a third `descriptor` argument; in that call shape sequelize-typescript registers nothing. The decorator reads as an index in review and produces none in the database — seven had accumulated, leaving `traces.agent_id`, `traces.parent_trace_id`, `traces.root_trace_id`, and `usage_events.ai_provider_id` unindexed.

Declare every index in `@Table`, where it demonstrably works.

### Renaming or Removing an Index Strands the Old One

`sync({ alter: true })` has no teardown step for indexes: it creates what the models declare and **never drops** what they stopped declaring. There is no automated cleanup — renaming or removing an index leaves the old one in the catalog of every database the schema has ever been synced against, and it stays there until somebody drops it by hand.

That matters most when a rename **widens a unique index**: the narrower predecessor survives and goes on rejecting rows the new index exists to allow, citing a name that appears nowhere in this repo.

So a rename is a schema change with a manual follow-up. In the same change, write down the previous name — in the PR description and, if the environment is long-lived, wherever your team tracks operational steps. Then drop it in each environment:

```sql
-- a plain index
DROP INDEX CONCURRENTLY IF EXISTS <old_name>;
-- an index owned by a UNIQUE constraint
ALTER TABLE <table> DROP CONSTRAINT IF EXISTS <old_name>;
```

Never use `CASCADE`: a constraint something else depends on should fail loudly rather than take its dependents with it.

Use the name **Postgres actually stored**, which is not always the one you wrote:

| How the index was declared      | Catalog name                                      |
| ------------------------------- | ------------------------------------------------- |
| `@Column({ unique: true })`     | `<table>_<column>_key` (named by Postgres)        |
| `indexes` entry with no `name:` | `<table>_<field>_<field>…`, truncated at 63 chars |
| `indexes` entry with `name:`    | the name as written                               |

`tests/unit/tests/schemaDrift.test.ts` is what finds the leftovers. Run against a **real, long-lived** database it reports every index no model declares — which is exactly the set someone still has to drop. Against a fresh database it passes trivially, since the abandoned predecessor never existed there, so a rename is not something CI can catch for you. It syncs, then asserts no index is undeclared, no two indexes are exact duplicates, a second sync adds nothing, and every index covers the columns its model declares. The suites share one Postgres: the Jest `globalSetup` starts a container, or reuses a running server when `TEST_DB_HOST` is set, and each suite creates databases of its own on it. `TEST_DB_NAME` points this suite at an existing database instead:

```bash
TEST_DB_HOST=127.0.0.1 TEST_DB_USERNAME=postgres TEST_DB_PASSWORD=postgres \
  TEST_DB_NAME=naturali_engine_drift pnpm test --testPathPatterns=schemaDrift
```

### JSON or JSONB

A column's role decides its type:

| Role    | Type    | Holds                                                                                               |
| ------- | ------- | --------------------------------------------------------------------------------------------------- |
| `order` | `JSON`  | a caller-written document whose key order carries meaning: definitions, schemas, inputs and outputs |
| `query` | `JSONB` | a value the server filters on or indexes: `tags`, filtered `metadata`, containment lookups          |

`JSONB` stores an object with its keys sorted, so a schema written
`{ reasoning, answer }` reads back `{ answer, reasoning }`. `JSON` keeps the text
as written but has no `jsonb_*` function, so a server query reads any of these
columns through `asJsonb` / `jsonbFn` (`packages/server/src/lib/jsonbQuery.ts`),
which cast it to `jsonb`.

`tests/harness/jsonColumnRoles.test.mjs` classifies every column and fails on an
unclassified one, on a type its role contradicts, and on a `jsonb_*` call outside
the helper.

### Running Database for Development

To start a PostgreSQL database for development, follow these steps:

1. Create a `.env.dev` file ([why .env.dev?](https://ttoss.dev/docs/modules/packages/postgresdb-cli/#sync)) in the `packages/postgresdb` directory based on `.env.example` and set your database configuration.

2. Start the database using Docker Compose:

```bash
pnpm db-dev:start
```

3. Sync the database schema:

```bash
pnpm sync -e dev
```

4. Stop the database when done:

```bash
pnpm db-dev:stop
```

If you need to remove containers and volumes, use:

```bash
pnpm db-dev:rm
```

## License

MIT
