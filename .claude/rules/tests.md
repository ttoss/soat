---
paths:
  - "packages/server/**"
  - "packages/postgresdb/**"
  - "tests/**"
  - "scripts/**"
  - ".github/workflows/**"
---

# Server Tests

## Running

Run only the files you touch; CI runs the full suite as a 4-way shard matrix
(`server-tests` in `pr.yml`, thresholds merged by `scripts/mergeCoverage.mjs`
from `tests/unit/jest.config.ts`; pinned by `tests/harness/mergeCoverage.test.mjs`).
Shards are balanced by `tests/unit/testDurations.json`
(`tests/unit/durationSequencer.mjs`); when they drift apart, refresh it from a
green run's `coverage-shard-*` artifacts with `scripts/updateTestDurations.mjs`.

```bash
pnpm --filter @naturali/engine-server test --testPathPatterns=users.test.ts
pnpm --filter @naturali/engine-server test --testPathPatterns="projects.test.ts|agents.test.ts"
pnpm --filter @naturali/engine-server test          # full suite; only for cross-cutting changes
pnpm --filter @naturali/engine-server test:heap     # fails when a test file leaves a handle open
```

`globalSetup` starts one Postgres, builds the schema into a template named per
run, and each file clones it in `beforeAll`. Never connect to the template.
Without Docker, `TEST_DB_HOST` / `TEST_DB_PORT` / `TEST_DB_USERNAME` / `TEST_DB_PASSWORD`
reuse a server whose account has `CREATEDB` and whose pgvector is >= 0.8
(`globalSetup` stops otherwise).

## Location

`packages/server/tests/unit/tests/`, one directory per class:

| Class | Drives | Example |
|---|---|---|
| `rest/<module>.test.ts` | an entry point via supertest (default) | `rest/agents.test.ts` |
| `jobs/<routine>.test.ts` | a background routine no request reaches: a scheduler tick, the queue worker's drivers, the worker healthcheck | `jobs/triggerScheduler.test.ts` |
| `lib/<module>.test.ts` | a function directly, keep-list only (below) | `lib/iam.test.ts` |

Every REST route has a test. A routine is whatever `server.ts`, `worker.ts` or
`workerHealthcheck.ts` starts, plus `lib/scheduler.ts` they all run on; a `lib/`
test importing one fails `tests/harness/serverTestLayout.test.mjs`, which also
holds the directories to these three.

## Test at the entry point

- The stimulus decides the class, not where the outcome is read: tests
  triggered by a tick (`wakeDueRuns`, a retention sweep, the storage snapshot)
  are `jobs/`. Read the outcome back through `GET` whenever the API shows it.
- A tick run as a setup step inside a request-triggered test stays in `rest/`.
- Default to REST, the MCP endpoint or the event flow. Write a `lib/` test only
  when:

  1. a pure algorithm with a large input space is expensive or low-resolution
     through HTTP (`iam`, `policyCompiler`, `orchestrationValidation`,
     `formationsHelpers`, `chunking`, `ingestionRuleMatching`), or
  2. no entry point and no routine reaches the function.

- Never duplicate `rest/` coverage in `lib/` or `jobs/`. Never test a defensive
  branch no entry point reaches: delete the branch.

## Never mock what you own

- Run the DB and every `src/**` module for real; `jest.mock`, `jest.doMock`
  and `jest.spyOn` on internal modules all count as mocking.
- Set up state through the API in `beforeAll`.
- Mock only external I/O that cannot run in CI (LLM calls, embeddings, outbound
  HTTP, email), preferring a local fake server
  (`memoryConsolidationCompletion.test.ts`).

Sanctioned exceptions, documented inline at the mock site:

- `mockCreateGeneration` from `setupTestsAfterEnv.ts` — the LLM boundary.
- The `ai` package (`streamText` / `generateText` are non-configurable, so
  `jest.mock` is used).
- `jest.spyOn(...).mockRejectedValueOnce(...)` solely to drive a `.catch()`
  resilience branch; the happy path still runs on the real DB.

- Prefer `jest.spyOn` over `jest.mock`: modules loaded by `app.ts` in
  `setupFilesAfterEnv` never see a `jest.mock` factory.
- `jest.doMock` + `jest.resetModules()` only for pure lib functions `app.ts`
  does not import.
- Local spies (created in `beforeEach`): `jest.restoreAllMocks()` in
  `afterEach`.
- Shared spies (exported from `setupTestsAfterEnv.ts`): `jest.clearAllMocks()`
  only; restoring disconnects the spy permanently and tests hang.

## Helpers

`tests/unit/testClient.ts`: `testClient`, `authenticatedTestClient(token)`
(also takes a raw `sk_` key), `loginAs(username, password)`.

`tests/unit/fixtures/bootstrap.ts`:

```ts
const setup = await setupProjectWithUsers({
  prefix: 'secrets',
  policyActions: ['secrets:ListSecrets', 'secrets:GetSecret'],
  createOtherProject: true,   // adds otherProjectId
  createNoPermUser: true,     // default
});
// { adminToken, userToken, userId, projectId, otherProjectId?, policyId, noPermToken? }
// policyActions: [] creates no policy (policyId undefined); a refused policy throws
```

## Writing tests

- Nest `describe` by method and path.
- Cover happy path (status + body shape), `401`, `403`, edge cases.
- Assert the body: `id` defined, sensitive fields `toBeUndefined()`, `id` is the
  `publicId`. Fields are snake_case exactly as the spec.
- A value asserted absent from a serialized body is a `secretSentinel` from
  `tests/unit/fixtures/secretSentinel.ts`, never a bare `[A-Za-z0-9]` run a
  generated id can contain (`tests/harness/secretLeakAssertions.test.mjs`).
- Pin exact status codes. A range is allowed only for scheduling or live-LLM
  nondeterminism, with a one-line comment.
- Each test runs alone (`--testNamePattern`): no `let sharedId` chains; shared
  expensive resources go in `beforeAll`, one operation per `test`.
- Prove a test can fail before trusting it.

## Async pitfalls

- Supertest requests are lazy; start the request before awaiting a signal.
- Signal with Promises, not timer polling. Never `await setTimeout(n)` for a
  fire-and-forget path; resolve inside the dispatch boundary or poll a bounded
  predicate on a side effect through `tests/unit/fixtures/poll.ts`, never a
  local loop (`tests/harness/testPollHelper.test.mjs`). Advance an injected
  clock for TTLs.
- Never assert across a wall-clock bucket boundary: counted sequences
  use `calendar_month` (`COUNTED_WINDOW` in `rest/quotas.test.ts`); test
  truncation math against a frozen clock.
- Tear down global listeners (`eventBus.off`) in `finally` / `afterEach`; every
  test passes in isolation and in randomized order.

## MCP tools

All in `tests/unit/tests/rest/mcp.test.ts`, grouped by module under comment
headers; use `mcpCall` and `parseResult`; same coverage as REST. Test every new
or changed tool.

## Smoke and tutorials tests

Read `e2e-tests.md` (loaded with `tests/**`, `.github/workflows/**` and the
tutorials) before adding a smoke step or a tutorial annotation.
