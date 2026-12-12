# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

# [0.170.0](https://github.com/naturali-ai/engine/compare/v0.169.0...v0.170.0) (2026-12-12)

* feat(server)!: a decision is answered by an agent, a tool or a person, and can escalate (#2488) ([bd13ddb](https://github.com/naturali-ai/engine/commit/bd13ddb2c684988b66cf7cab23fa5031b3d3d177)), closes [#2488](https://github.com/naturali-ai/engine/issues/2488)

### BREAKING CHANGES

* deciders and inline decisions take `answerer` instead of
  `agent_id` and `tool_id`, which are no longer accepted or returned.

# [0.169.0](https://github.com/naturali-ai/engine/compare/v0.168.0...v0.169.0) (2026-12-12)

### Features

* **server:** every SRN parent is a pin, derived from the SRN registry ([#2486](https://github.com/naturali-ai/engine/issues/2486)) ([4259314](https://github.com/naturali-ai/engine/commit/4259314ab680553ba796162f66ad2971144bcb0e))

# [0.168.0](https://github.com/naturali-ai/engine/compare/v0.167.0...v0.168.0) (2026-12-11)

### Features

* **server:** agent_id pins every session-id operation to one agent ([#2484](https://github.com/naturali-ai/engine/issues/2484)) ([6cbb752](https://github.com/naturali-ai/engine/commit/6cbb752de1759b21e1dfc8220388842ca7c58094))

### BREAKING CHANGES

* **server:** the body field of `POST /sessions/{session_id}/fork` naming
  the agent the fork runs against is `target_agent_id`, not `agent_id`.

# [0.167.0](https://github.com/naturali-ai/engine/compare/v0.166.3...v0.167.0) (2026-12-11)

### Bug Fixes

* **server:** answer 503 DATABASE_UNAVAILABLE when the database cannot be reached ([#2479](https://github.com/naturali-ai/engine/issues/2479)) ([0f4b9f7](https://github.com/naturali-ai/engine/commit/0f4b9f7458f7b48484ec85904698c25a341ee097))

### Features

* **playbooks:** a playbook declares its case subject ([#2480](https://github.com/naturali-ai/engine/issues/2480)) ([b4df9cd](https://github.com/naturali-ai/engine/commit/b4df9cdd49e79994699fad5ce02c33e5ec60b993))
* **server:** a task dependency carries a kind, and readiness reads by kind ([#2481](https://github.com/naturali-ai/engine/issues/2481)) ([8641acb](https://github.com/naturali-ai/engine/commit/8641acb58cf93808ddc0bbeb770cb756b3ecad1f))

## [0.166.3](https://github.com/naturali-ai/engine/compare/v0.166.2...v0.166.3) (2026-12-10)

### Bug Fixes

* **formations:** refuse an undeclared builtin preset key at validate and plan ([#2474](https://github.com/naturali-ai/engine/issues/2474)) ([a80d77b](https://github.com/naturali-ai/engine/commit/a80d77b8ad71de311dc239e71307635b6c2de08f))

## [0.166.2](https://github.com/naturali-ai/engine/compare/v0.166.1...v0.166.2) (2026-12-10)

### Bug Fixes

* **formations:** a ref_attr in a resource property resolves after the resource it names ([#2472](https://github.com/naturali-ai/engine/issues/2472)) ([dbcb306](https://github.com/naturali-ai/engine/commit/dbcb3063f715cd0e76f46e5a753b4021b849345a))

## [0.166.1](https://github.com/naturali-ai/engine/compare/v0.166.0...v0.166.1) (2026-12-10)

### Bug Fixes

* **postgresdb:** contract the actor identities expand ([#2470](https://github.com/naturali-ai/engine/issues/2470)) ([3e0d11d](https://github.com/naturali-ai/engine/commit/3e0d11dbb9b91c1c6c87c8a31c7c4468e860fba4))
* **server:** a deployment registers events on a child resource type ([#2468](https://github.com/naturali-ai/engine/issues/2468)) ([9a8ea66](https://github.com/naturali-ai/engine/commit/9a8ea6662b5c776b028c058aec8e6abe4c3e21f5))

# [0.166.0](https://github.com/naturali-ai/engine/compare/v0.165.1...v0.166.0) (2026-12-10)

* feat(server)!: a session sits under its agent (#2466) ([ef17981](https://github.com/naturali-ai/engine/commit/ef1798106f37f340083daee677da1a572f32dd5d)), closes [#2466](https://github.com/naturali-ai/engine/issues/2466)

### Features

* **server:** a session's streamed generate carries the answer's text ([#2465](https://github.com/naturali-ai/engine/issues/2465)) ([cb55254](https://github.com/naturali-ai/engine/commit/cb552540deff3dba7275ee254bf6daf6d29ae2b1))
* **server:** an actor has several sign-in identities ([#2464](https://github.com/naturali-ai/engine/issues/2464)) ([92eb97d](https://github.com/naturali-ai/engine/commit/92eb97d856bb104ae7e2abc925df7b098d185190))

### BREAKING CHANGES

* policies naming srn:project/<p>/session no longer match
  sessions; name them under their agent, srn:project/<p>/agent/<agent_id>/session.

## [0.165.1](https://github.com/naturali-ai/engine/compare/v0.165.0...v0.165.1) (2026-12-10)

**Note:** Version bump only for package naturali-engine

# [0.165.0](https://github.com/naturali-ai/engine/compare/v0.164.0...v0.165.0) (2026-12-10)

* feat(server)!: an actor token's grant is the policy_ids its minter names (#2457) ([ebe3619](https://github.com/naturali-ai/engine/commit/ebe36199c267e5243852165d987aaff2bf35630e)), closes [#2457](https://github.com/naturali-ai/engine/issues/2457)

### Bug Fixes

* **tasks:** one writer stamps a dispatch's running state, started_at included ([#2456](https://github.com/naturali-ai/engine/issues/2456)) ([c89e3fb](https://github.com/naturali-ai/engine/commit/c89e3fb3323060020ed0d209549996a435241da3))

### Features

* **server:** reuse_existing binds unnamed upstreams to the actor's cases ([#2458](https://github.com/naturali-ai/engine/issues/2458)) ([a14d844](https://github.com/naturali-ai/engine/commit/a14d844886eccfd80c5d0c6b1c01d8ed66f76f24))
* **server:** sign a person in through any oauth provider declaring an identity ([#2459](https://github.com/naturali-ai/engine/issues/2459)) ([e74b4c8](https://github.com/naturali-ai/engine/commit/e74b4c895faacb6c6992160ad4f4c19f67da3a78))

### BREAKING CHANGES

* POST /api/v1/actor-tokens requires policy_ids, and
  actor_policy_ids on a project caps actor tokens instead of granting
  them. An access token without `sid`, or of a revoked actor token, is 401.

# [0.164.0](https://github.com/naturali-ai/engine/compare/v0.163.0...v0.164.0) (2026-12-10)

* feat(server)!: an actor access token authenticates only when its aud names this server (#2453) ([0dc2e9b](https://github.com/naturali-ai/engine/commit/0dc2e9b2224fbfb00a7d252401667fca855f65b4)), closes [#2453](https://github.com/naturali-ai/engine/issues/2453)

### BREAKING CHANGES

* an actor access token whose `aud` is not the configured
  audience is `401` on REST and `/mcp`. A deployment behind a gateway sets
  `ACTOR_TOKEN_AUDIENCE` to the gateway's public URL.

# [0.163.0](https://github.com/naturali-ai/engine/compare/v0.162.0...v0.163.0) (2026-12-10)

* feat(server)!: a session's conversation carries the session's actor (#2450) ([9f658e5](https://github.com/naturali-ai/engine/commit/9f658e59747a02a0d24e3a723f0da900d744c5e7)), closes [#2450](https://github.com/naturali-ai/engine/issues/2450)
* feat(server)!: search a case's knowledge under the playbook's authority (#2449) ([6c67f03](https://github.com/naturali-ai/engine/commit/6c67f0384b74dc3ae419f7bab107213a51cc8c4c)), closes [#2449](https://github.com/naturali-ai/engine/issues/2449)

### BREAKING CHANGES

* a session's conversation is owned by the session's
  actor, so memories extracted from a session's turns are owned by the
  session's actor, and a request serving another actor gets 404 on it.
* the case knowledge search no longer reads under the
  caller's knowledge:SearchKnowledge policies nor asks the caller for
  embeddings:CreateEmbeddings; a caller's own deny no longer narrows it.

# [0.162.0](https://github.com/naturali-ai/engine/compare/v0.161.0...v0.162.0) (2026-12-09)

* feat(server)!: idempotency key and on_interrupted for task and orchestration tool dispatch (#2446) ([ac54413](https://github.com/naturali-ai/engine/commit/ac54413e6b2d3eb849501f641a368162cce25ade)), closes [#2446](https://github.com/naturali-ai/engine/issues/2446)
* feat(server)!: resolving an approval is decided by permission alone (#2444) ([d2b36e8](https://github.com/naturali-ai/engine/commit/d2b36e80dde0c6dde06051956b9807772ceebaee)), closes [#2444](https://github.com/naturali-ai/engine/issues/2444)

### Features

* **server:** authenticate an actor access token as its actor ([#2445](https://github.com/naturali-ai/engine/issues/2445)) ([7e38252](https://github.com/naturali-ai/engine/commit/7e38252067a138b50d010607d8632d9403e39fb8))

### BREAKING CHANGES

* `resolver_kinds` is refused as an unknown field on workflow transitions, orchestration `approval` nodes, guardrails and formation guardrails; the ApprovalItem no longer carries it and `APPROVAL_RESOLVER_NOT_ALLOWED` is gone.
* a task's `kind: tool` dispatch interrupted mid-call is made again under the same `Idempotency-Key`; set `dispatch.on_interrupted: unknown` where a second call is not acceptable.
* **server:** PLAYBOOK_CASE_ACTOR_MISMATCH is renamed ACTOR_MISMATCH and
  also answers sessions, conversations and memories. Under a served actor,
  another actor's or an actorless session, conversation or memory is 404.
  Creating a conversation for an unknown actor is 400 ACTOR_NOT_FOUND.

# [0.161.0](https://github.com/naturali-ai/engine/compare/v0.160.2...v0.161.0) (2026-12-09)

* feat(server)!: knowledge is declared on a playbook and on any node (#2440) ([bdcf8d3](https://github.com/naturali-ai/engine/commit/bdcf8d38749e4b39a2614254259000988f9ef39b)), closes [#2440](https://github.com/naturali-ai/engine/issues/2440)

### Bug Fixes

* **postgresdb:** rewrite sub-template resources in the hierarchical-srn migration ([#2441](https://github.com/naturali-ai/engine/issues/2441)) ([f39b072](https://github.com/naturali-ai/engine/commit/f39b0728dfdf16076366338ec0d2df66349216a0))

### Features

* **server:** search a playbook's and a case's knowledge by node ([#2442](https://github.com/naturali-ai/engine/issues/2442)) ([da0656a](https://github.com/naturali-ai/engine/commit/da0656a2dd01234463b8c4d27c9ba0d2f86a0ad6))

### BREAKING CHANGES

* **server:** `executor.knowledge` is refused; declare it as the node's `knowledge`.
* `executor.knowledge` is refused; declare it as the node's `knowledge`.

## [0.160.2](https://github.com/naturali-ai/engine/compare/v0.160.1...v0.160.2) (2026-12-09)

### Bug Fixes

* **postgresdb:** rerun the hierarchical-srn rewrite on rows the previous release wrote ([#2437](https://github.com/naturali-ai/engine/issues/2437)) ([03f8d16](https://github.com/naturali-ai/engine/commit/03f8d16a3bc10b3fcc515c5874ab89bf73e995b5))

## [0.160.1](https://github.com/naturali-ai/engine/compare/v0.160.0...v0.160.1) (2026-12-09)

**Note:** Version bump only for package naturali-engine

# [0.160.0](https://github.com/naturali-ai/engine/compare/v0.159.5...v0.160.0) (2026-12-09)

### Features

* **website:** take naturali's shared docs header and theme ([#2430](https://github.com/naturali-ai/engine/issues/2430)) ([28c9d0a](https://github.com/naturali-ai/engine/commit/28c9d0a73af5b47e5ca9fadf60f8524f74759888))

## [0.159.5](https://github.com/naturali-ai/engine/compare/v0.159.4...v0.159.5) (2026-12-09)

**Note:** Version bump only for package naturali-engine

## [0.159.4](https://github.com/naturali-ai/engine/compare/v0.159.3...v0.159.4) (2026-12-09)

**Note:** Version bump only for package naturali-engine

## [0.159.3](https://github.com/naturali-ai/engine/compare/v0.159.2...v0.159.3) (2026-12-09)

### Bug Fixes

* **server:** a formation guardrail carries every REST document field ([#2419](https://github.com/naturali-ai/engine/issues/2419)) ([76bf3f0](https://github.com/naturali-ai/engine/commit/76bf3f0875b29a99ddf4feefcf1fb652656cc0fd))

## [0.159.2](https://github.com/naturali-ai/engine/compare/v0.159.1...v0.159.2) (2026-12-09)

### Bug Fixes

* **server:** several guardrails routing to approval apply the shortest expires_in ([#2413](https://github.com/naturali-ai/engine/issues/2413)) ([b55764d](https://github.com/naturali-ai/engine/commit/b55764da1d1d9ef0fa8110d14bea9c406ad55677))
* **server:** spend a refresh token once and bind consent to its approver ([#2414](https://github.com/naturali-ai/engine/issues/2414)) ([199bf28](https://github.com/naturali-ai/engine/commit/199bf28e7458ff32e03bb8c00942d8a0b66fa882))

## [0.159.1](https://github.com/naturali-ai/engine/compare/v0.159.0...v0.159.1) (2026-12-09)

### Bug Fixes

* **server:** the schema step loads without JWT_SECRET ([#2411](https://github.com/naturali-ai/engine/issues/2411)) ([e79a506](https://github.com/naturali-ai/engine/commit/e79a5066deab9e0c0e1a3913a68b3a33f827b04e))

# [0.159.0](https://github.com/naturali-ai/engine/compare/v0.158.0...v0.159.0) (2026-12-08)

### Bug Fixes

* **shares:** a shared provider failure logs the vendor status, vendor and model ([#2408](https://github.com/naturali-ai/engine/issues/2408)) ([ecd4b55](https://github.com/naturali-ai/engine/commit/ecd4b55d65994aeb0f7761c6e5eab7d4f919e52f))

### Features

* **server:** an approval can state which principal kinds may resolve it ([#2406](https://github.com/naturali-ai/engine/issues/2406)) ([b406eb4](https://github.com/naturali-ai/engine/commit/b406eb41d6835ad91d7e27727dad367ddd994bc9))

# [0.158.0](https://github.com/naturali-ai/engine/compare/v0.157.0...v0.158.0) (2026-12-08)

* fix(server)!: a refused approval no edge handles fails its orchestration run (#2404) ([efd083c](https://github.com/naturali-ai/engine/commit/efd083c30b6351f5cb397d9a9a29a1e948c036a5)), closes [#2404](https://github.com/naturali-ai/engine/issues/2404)

### BREAKING CHANGES

* an orchestration run whose approval-gated node is rejected
  or expires with no `rejected` / `expired` edge settles `failed`
  (ORCHESTRATION_APPROVAL_REJECTED / ORCHESTRATION_APPROVAL_EXPIRED) instead of
  `completed`; add the matching edge to keep a quiet end.

# [0.157.0](https://github.com/naturali-ai/engine/compare/v0.156.0...v0.157.0) (2026-12-08)

* fix(server)!: every failed route attempt names its class, and every refusal its credential (#2399) ([6b7d7b0](https://github.com/naturali-ai/engine/commit/6b7d7b05)), closes [#2399](https://github.com/naturali-ai/engine/issues/2399)
* fix(server)!: a task's orchestration dispatch waits while its run awaits input (#2400) ([21c4acf](https://github.com/naturali-ai/engine/commit/21c4acf3a51fcd005965ee53f42ae40a2ec62e32)), closes [#2400](https://github.com/naturali-ai/engine/issues/2400)

### Features

* **server:** JSON Logic time_add and time_diff operators ([#2402](https://github.com/naturali-ai/engine/issues/2402)) ([1bde704](https://github.com/naturali-ai/engine/commit/1bde70497a67a9c5a0037038e0a73a6fde24c4a9))

### BREAKING CHANGES

* a generation's `routing.attempts[].error_class` gains `aborted` (the caller's signal fired) and `rejected` (a deterministic failure); only the serving attempt has no `error_class`.
* a task whose `on_enter` orchestration parks
  `awaiting_input` no longer routes `on_complete` at the park; it stays in its
  state until the run reaches completed/failed/cancelled/expired and routes on
  that final state.

# [0.156.0](https://github.com/naturali-ai/engine/compare/v0.155.0...v0.156.0) (2026-12-07)

### Bug Fixes

* **audit:** store an intent under the project its credential is pinned to ([#2395](https://github.com/naturali-ai/engine/issues/2395)) ([20719a9](https://github.com/naturali-ai/engine/commit/20719a9b2346eede7e953877c57a0bbfe1234076))

### Features

* **postgresdb:** contract the audit-entry-intents expand ([#2397](https://github.com/naturali-ai/engine/issues/2397)) ([bae74bf](https://github.com/naturali-ai/engine/commit/bae74bfd0cebc707340dd3a8c5e1e10270ed58b5))
* **website:** open the docs with naturali's docs header ([#2396](https://github.com/naturali-ai/engine/issues/2396)) ([0b853ad](https://github.com/naturali-ai/engine/commit/0b853ad6dd64753f18144017063755e9e74691a0))

# [0.155.0](https://github.com/naturali-ai/engine/compare/v0.154.0...v0.155.0) (2026-12-07)

### Bug Fixes

* **website:** give every docs section and reference spec a page ([#2390](https://github.com/naturali-ai/engine/issues/2390)) ([9adc3b3](https://github.com/naturali-ai/engine/commit/9adc3b3896569ad610d59a7f44f1badcc6aa6575))

### Features

* **audit:** store an audit intent before every mutation and its result after ([#2393](https://github.com/naturali-ai/engine/issues/2393)) ([8fbf42d](https://github.com/naturali-ai/engine/commit/8fbf42d0138c2a6fc5b5cdc8996ed9496e1d6887))

### BREAKING CHANGES

* **audit:** every mutating request stores an intent row (outcome
  pending, null status) beside its result; audit entries carry outcome and
  intent_id; any authenticated route can answer 503 AUDIT_UNAVAILABLE.

# [0.154.0](https://github.com/naturali-ai/engine/compare/v0.153.1...v0.154.0) (2026-12-07)

### Bug Fixes

* **website:** serve /docs on the static site and gate prefixes without a page ([#2386](https://github.com/naturali-ai/engine/issues/2386)) ([d9c952f](https://github.com/naturali-ai/engine/commit/d9c952f3bf021130f325ec7dbfbae76c3270f166))

### Features

* **website:** restyle the site with the naturali brand ([#2387](https://github.com/naturali-ai/engine/issues/2387)) ([9e7243f](https://github.com/naturali-ai/engine/commit/9e7243f95121c244ca43a0cfa4110bc418472c76))

## [0.153.1](https://github.com/naturali-ai/engine/compare/v0.153.0...v0.153.1) (2026-12-06)

**Note:** Version bump only for package naturali-engine

# [0.153.0](https://github.com/naturali-ai/engine/compare/v0.152.3...v0.153.0) (2026-12-06)

* refactor!: rename every public name of the engine to naturali engine (#2380) ([216e181](https://github.com/naturali-ai/engine/commit/216e181810a073bf215ba69b241baf26c796e48e)), closes [#2380](https://github.com/naturali-ai/engine/issues/2380)

### BREAKING CHANGES

* every public name of the engine changes.
  - npm packages: @soat/sdk -> @naturali/engine-sdk, @soat/cli ->
    @naturali/engine-cli, @soat/server, @soat/postgresdb, @soat/app,
    @soat/website -> @naturali/engine-<name>
  - CLI binary: soat -> naturali-engine; profile file ~/.soat/config.json ->
    ~/.naturali-engine/config.json
  - Docker image: ttoss/soat -> naturali/engine
  - Environment variables: every SOAT_* -> NATURALI_ENGINE_* (BASE_URL,
    TOKEN, PROFILE, ADMIN_USERNAME, ADMIN_PASSWORD, BCRYPT_ROUNDS,
    HEADER_PREFIX, RESERVED_TOOL_CONTEXT_PREFIX, DOCS_BASE_URL,
    OMIT_ERROR_HINTS, OMIT_ERROR_DOCS_URL, ERROR_HINTS_CONFIG,
    ERROR_LOGS_ENABLED, TOOL_CALL_TIMEOUT_MS, GUARDRAIL_CONTEXT_TIMEOUT_MS,
    SCORER_BASE_URL, WEBHOOK_BASE_URL, TOOL_ECHO_BASE_URL, ROUTE_PREFIX, ...)
  - HTTP headers: default prefix X-Soat- -> X-Naturali-Engine- (context
    headers, X-Naturali-Engine-Signature, -Event, -Event-Id, -Delivery,
    -Causation, -On-Behalf-Of, -Tool-Assertion, -Idempotency-Key)
  - OpenAPI extensions: x-soat-* -> x-naturali-engine-* (ref, pin,
    tool-forced, tool-unsupported, server-managed, agent-exclude,
    mcp-exclude)
  - Platform SKU vendor slug: soat -> naturali-engine (price books, usage
    events); model-route provider label soat.model-route ->
    naturali-engine.model-route
  - MCP server name: soat -> naturali-engine
  - SDK client: SoatClient -> NaturaliEngineClient
  - Debug namespaces: soat:* -> naturali-engine:*
  - OpenAPI title: SOAT API -> naturali engine API
  - Web console: localStorage key soat_token -> naturali_engine_token (one
    sign-in again); guide agent soat-app-guide -> naturali-engine-app-guide
  - Site: https://soat.ttoss.dev -> https://naturali.ai/engine/ (Docusaurus
    url https://naturali.ai, baseUrl /engine/); tutorial
    agent-soat-tools -> agent-builtin-tools; advanced/building-on-soat ->
    advanced/building-on-naturali-engine
  - Repository: ttoss/soat -> naturali-ai/engine

## [0.152.3](https://github.com/ttoss/soat/compare/v0.152.2...v0.152.3) (2026-12-06)

**Note:** Version bump only for package ttoss-soat

## [0.152.2](https://github.com/ttoss/soat/compare/v0.152.1...v0.152.2) (2026-12-04)

### Bug Fixes

* **generations:** no stop condition holds once the caller aborted ([#2369](https://github.com/ttoss/soat/issues/2369)) ([2d313f1](https://github.com/ttoss/soat/commit/2d313f164a3574f54bf91b6f891bbb5450cc46af))

## [0.152.1](https://github.com/ttoss/soat/compare/v0.152.0...v0.152.1) (2026-12-04)

### Bug Fixes

* **generations:** stop every in-process route with its caller and record its own abort code ([#2367](https://github.com/ttoss/soat/issues/2367)) ([ec7d309](https://github.com/ttoss/soat/commit/ec7d309e12fe077f15b64249104eaffe729c1883))

# [0.152.0](https://github.com/ttoss/soat/compare/v0.151.0...v0.152.0) (2026-12-04)

### Bug Fixes

* **knowledge:** declare similarity_score as the full cosine range -1 to 1 ([#2363](https://github.com/ttoss/soat/issues/2363)) ([dfe5bf0](https://github.com/ttoss/soat/commit/dfe5bf0741be287d1840e403f4ef4a62d6f5fdba))
* **projects:** an organization key holding listprojects lists its organization's projects ([#2359](https://github.com/ttoss/soat/issues/2359)) ([6d6c5d9](https://github.com/ttoss/soat/commit/6d6c5d99e4f288947ee1ff248174c765a8170440))

### Features

* **generations:** stop a dispatched builtin action with its abandoned segment ([#2365](https://github.com/ttoss/soat/issues/2365)) ([29c5a6e](https://github.com/ttoss/soat/commit/29c5a6e7d6af861d1bfd280a0d64309ef063356e))

# [0.151.0](https://github.com/ttoss/soat/compare/v0.150.0...v0.151.0) (2026-12-04)

### Features

* **tasks:** fire a workflow transition when its task is unblocked or unheld ([#2357](https://github.com/ttoss/soat/issues/2357)) ([13526df](https://github.com/ttoss/soat/commit/13526dfed08d4782314d87467e2b14299a5e4c3e))

# [0.150.0](https://github.com/ttoss/soat/compare/v0.149.1...v0.150.0) (2026-12-03)

* fix(iam)!: a deny naming an unbound policy variable denies (#2355) ([9102404](https://github.com/ttoss/soat/commit/91024041)), closes [#2355](https://github.com/ttoss/soat/issues/2355)
* feat(iam)!: action-scoped condition keys tasks:Transition and tasks:State (#2350) ([ddcda5a](https://github.com/ttoss/soat/commit/ddcda5a240e32b3e5c62738bf23997eb96918909)), closes [#2350](https://github.com/ttoss/soat/issues/2350)
* fix(iam)!: check organization actions only on types an organization SRN names (#2348) ([05971b5](https://github.com/ttoss/soat/commit/05971b5e4f08998d30d8dc8e1da0cd9d11a47415)), closes [#2348](https://github.com/ttoss/soat/issues/2348)
* fix(events)!: name conversation message events by their document (#2347) ([fe31688](https://github.com/ttoss/soat/commit/fe31688ffff04b599d0190efa13b6dd8eab221fc)), closes [#2347](https://github.com/ttoss/soat/issues/2347)
* feat(api-keys)!: serve the partial key update as PATCH /api-keys/{api_key_id} (#2343) ([3d109bd](https://github.com/ttoss/soat/commit/3d109bd4baa7803df1c0298c65bc3d74270155cd)), closes [#2343](https://github.com/ttoss/soat/issues/2343)

### Bug Fixes

* **agents:** a shared agent's own tools reach the grantee through its share ([#2345](https://github.com/ttoss/soat/issues/2345)) ([ff8b0dd](https://github.com/ttoss/soat/commit/ff8b0ddf80f04cdc1242be9d2a2d6322c9aad7cb))
* **errors:** link a relayed refusal's docs_url to the code it answers ([#2352](https://github.com/ttoss/soat/issues/2352)) ([de56000](https://github.com/ttoss/soat/commit/de560006cd2a357923967d3ba5827a20fbda9bdd))
* **formations:** ask a path-addressed update or delete on its stored path ([#2346](https://github.com/ttoss/soat/issues/2346)) ([8786f18](https://github.com/ttoss/soat/commit/8786f180440e7a15fb86c2b795f21e9cc48a4e9d))
* **playbooks:** drop the unreachable non-boolean reuse_existing check ([#2351](https://github.com/ttoss/soat/issues/2351)) ([335d51e](https://github.com/ttoss/soat/commit/335d51e056f66da5ee00df86aeb974ffc951f407))

### Features

* **iam:** let several registered modules declare actions on one type ([#2353](https://github.com/ttoss/soat/issues/2353)) ([603f26a](https://github.com/ttoss/soat/commit/603f26ade358a6dff303faf3e2751b0993da355c))
* **iam:** refuse a policy whose path segment names no path ([#2349](https://github.com/ttoss/soat/issues/2349)) ([7bd1106](https://github.com/ttoss/soat/commit/7bd1106be503e5da6563c3ac030b575996b51ccc))
* **organizations:** organization actions to list projects and list, read and update keys ([#2344](https://github.com/ttoss/soat/issues/2344)) ([4101c73](https://github.com/ttoss/soat/commit/4101c73116e4f772d0b07117878ddc25aff70705))
* **tasks:** preview a transition with the payload it would carry ([#2354](https://github.com/ttoss/soat/issues/2354)) ([174bc1f](https://github.com/ttoss/soat/commit/174bc1f306dbe8bc3afeea5e971c8e08d7849796))

### BREAKING CHANGES

* `PUT /api/v1/api-keys/{api_key_id}` is replaced by
  `PATCH /api/v1/api-keys/{api_key_id}` with the same body and responses.
* a policy naming `organizations:ArchiveProject` is refused
  with `400`; an IAM registration declaring an organization action on a type
  that does not sit under `organization` fails at boot.
* conversation_messages.* events carry
  srn:project/<project>/document/<document_id> as their srn, not
  srn:project/<project>/conversation_message/<document_id>; an event_resources
  pattern naming conversation_message no longer matches them.
* POST /tasks/{task_id}/transitions answers 400 for a body
  naming no transition before any 403, and GET /tasks/{task_id}/transitions
  reports FORBIDDEN for a transition the caller's policies do not let it fire.
* a `Deny` statement whose condition names an unbound
  policy variable or a condition key the check does not supply holds
  (denies); an `Allow` with one fails closed.

## [0.149.1](https://github.com/ttoss/soat/compare/v0.149.0...v0.149.1) (2026-12-03)

**Note:** Version bump only for package ttoss-soat

# [0.149.0](https://github.com/ttoss/soat/compare/v0.148.0...v0.149.0) (2026-12-03)

### Features

* **triggers:** registered events fire triggers, and a trigger can target a workflow ([#2338](https://github.com/ttoss/soat/issues/2338)) ([3bfefd0](https://github.com/ttoss/soat/commit/3bfefd07ec57341efb7938d2a29eca677e563d14))

# [0.148.0](https://github.com/ttoss/soat/compare/v0.147.2...v0.148.0) (2026-12-03)

### Bug Fixes

* **docs:** an organization, a phrase wrapped across lines included ([#2334](https://github.com/ttoss/soat/issues/2334)) ([03f3c12](https://github.com/ttoss/soat/commit/03f3c1289e3a7e2f6b1b5f21ee1d21f3cdac0587))

### Features

* **triggers:** a firing acts as the trigger for nobody, never its author ([#2333](https://github.com/ttoss/soat/issues/2333)) ([ae13db7](https://github.com/ttoss/soat/commit/ae13db7121ac234a588fe19c99f6db9ee509467d))

## [0.147.2](https://github.com/ttoss/soat/compare/v0.147.1...v0.147.2) (2026-12-03)

### Bug Fixes

* **docs:** name organizations in prose wrapped across lines ([#2329](https://github.com/ttoss/soat/issues/2329)) ([2f780cb](https://github.com/ttoss/soat/commit/2f780cb89287c9b74928eb49ff79fae57918272d))

## [0.147.1](https://github.com/ttoss/soat/compare/v0.147.0...v0.147.1) (2026-12-03)

### Bug Fixes

* **iam:** a carried start names a shared resource by its publisher ([#2324](https://github.com/ttoss/soat/issues/2324)) ([d49fb16](https://github.com/ttoss/soat/commit/d49fb16e95add0895d197dcc4bb497114567fc96))

# [0.147.0](https://github.com/ttoss/soat/compare/v0.146.0...v0.147.0) (2026-12-03)

* feat(iam)!: rename project groups to organizations (#2319) ([1dd37f5](https://github.com/ttoss/soat/commit/1dd37f5e23f1421f0753a488995fe0cd668c68f9)), closes [#2319](https://github.com/ttoss/soat/issues/2319)

### Bug Fixes

* **formations:** a plan fills a kept parameter from the last-applied value, as the deploy does ([#2320](https://github.com/ttoss/soat/issues/2320)) ([3596b73](https://github.com/ttoss/soat/commit/3596b73137ab8062a88de53aa3850ca45b5f92cf))

### BREAKING CHANGES

* project groups are organizations: /project-groups routes are
  /organizations, project_group_id is organization_id, srn:project_group/ is
  srn:organization/, project-groups:* actions are organizations:*, error code
  PROJECT_GROUP_HAS_PROJECTS is ORGANIZATION_HAS_PROJECTS and the SDK resource
  is organizations. A deployment's registrations name organization types.

# [0.146.0](https://github.com/ttoss/soat/compare/v0.145.0...v0.146.0) (2026-12-02)

### Features

* **iam:** add project-groups:GetStatement on a project group statement ([#2317](https://github.com/ttoss/soat/issues/2317)) ([502cbbd](https://github.com/ttoss/soat/commit/502cbbdf566e2f7e712c1b7ba6c9a327535b6c35))

# [0.145.0](https://github.com/ttoss/soat/compare/v0.144.0...v0.145.0) (2026-12-02)

* feat(iam)!: every resource has one hierarchical srn (#2306), closes [#2306](https://github.com/ttoss/soat/issues/2306) [#2288](https://github.com/ttoss/soat/issues/2288) [#2309](https://github.com/ttoss/soat/issues/2309) [#2312](https://github.com/ttoss/soat/issues/2312) [#2313](https://github.com/ttoss/soat/issues/2313) [#2308](https://github.com/ttoss/soat/issues/2308) [#2310](https://github.com/ttoss/soat/issues/2310)

### Features

* **sdk:** buildSrn typed on the registry's srn types and parents ([#2315](https://github.com/ttoss/soat/issues/2315)) ([650fecc](https://github.com/ttoss/soat/commit/650fecce272064555b022b81977bc5102d109a5c))
* **api:** every resource response carries its read-only srn ([#2314](https://github.com/ttoss/soat/issues/2314)) ([6c91bea](https://github.com/ttoss/soat/commit/6c91bea55df40f2fc0e5070ac0ea6611434e7475))

### BREAKING CHANGES

* **sdk:** buildSrn in @soat/sdk is typed on the registry's SRN types and parents; a step with an unknown type, a parent the registry does not allow, or a wide `SrnStep[]` no longer typechecks. `createSrnBuilder({ types })` types a deployment's own types.
* an IAM registrations module naming a type that is not built
  in must declare it in the file's `types`; camelCase resource types are refused
  in `mcp_tools`, `builtin_actions.add` and formation writers.

  https://flow.ttoss.dev/app/tasks/task_nvfzmzbjfw
  https://flow.ttoss.dev/app/tasks/task_g2nfvtq3nq
* evaluations run, result and dataset item routes check their own actions (GetEvalRun, ListEvalRuns, ListEvalResults, UpdateEval, UpdateDataset, ListDatasetItems, CreateDatasetItem, UpdateDatasetItem, DeleteDatasetItem); stored grants gain them where their old action reached the route.

  ---------
* resource_srn takes a resource pattern, not a prefix; a create
  entry names the created resource.
* SRNs take the form srn:project/<id>/<type>/<id>; the types
  aiProvider, apiKey, ingestionRule and triggerFiring are snake_case.
* stored policies, bounds, subscriptions, price rows and
  audit rows are rewritten to srn:project/<id>/<type>/<id>; children nest
  under their parent; aiProvider shares become ai_provider; the formation
  type project_price is price. A lossy rewrite (a Deny widened, an Allow
  narrowed, a statement naming a gone type dropped) files a manual
  exception on its project; a pattern nothing maps fails the migration
  naming its row. Tokens minted before it stop working.

# [0.144.0](https://github.com/ttoss/soat/compare/v0.143.0...v0.144.0) (2026-12-02)

### Bug Fixes

* **server:** a client leaving before a stream body is set does not crash ([#2271](https://github.com/ttoss/soat/issues/2271)) ([0697ec2](https://github.com/ttoss/soat/commit/0697ec230e7d8834a688ce119c74c70b85a73e8a))

### Features

* **iam:** one srn grammar, type registry and ancestry evaluator ([#2272](https://github.com/ttoss/soat/issues/2272)) ([a2f6a40](https://github.com/ttoss/soat/commit/a2f6a4045be80b8b7a746b543ffd3f3b95bf06c1))
* **iam:** atomic project group move, creation on the group, fixed key binding ([#2275](https://github.com/ttoss/soat/issues/2275)) ([c1fd1fc](https://github.com/ttoss/soat/commit/c1fd1fcdcfe87f81cebc9a3c08f3fea46a288a2a))
* **sdk:** export the srn path-segment codec and pin the srn exports to the server module ([#2274](https://github.com/ttoss/soat/issues/2274)) ([60d61de](https://github.com/ttoss/soat/commit/60d61de319db93f5b9830620735a49d6b6902502))

### BREAKING CHANGES

* **iam:** `PUT /api-keys/{api_key_id}` refuses `project_id` with `400 VALIDATION_FAILED`. `project-groups:CreateProject` is checked on the project group, so a policy granting it on `project/*` no longer grants it, and `iam/check` with type `project` for that action is `400`.

# [0.143.0](https://github.com/ttoss/soat/compare/v0.142.0...v0.143.0) (2026-11-30)

### Features

* **generations:** a generation a tool starts names its calling generation as initiator ([#2267](https://github.com/ttoss/soat/issues/2267)) ([fc48430](https://github.com/ttoss/soat/commit/fc48430d7579998af8804def181301067a92dca9))
* **generations:** a generation records the session that began its chain ([#2269](https://github.com/ttoss/soat/issues/2269)) ([7c612f4](https://github.com/ttoss/soat/commit/7c612f4bdd5615f4338563c34b7b4b7e8c94c4f0))
* **playbooks:** a case entry records the generation and session that wrote it ([#2266](https://github.com/ttoss/soat/issues/2266)) ([49ba8d9](https://github.com/ttoss/soat/commit/49ba8d9e7ad34bfdd7f3e89a28a5e99881ece573))
* **playbooks:** get-playbook-case-missing without node_id answers every final node ([#2265](https://github.com/ttoss/soat/issues/2265)) ([4d2bb65](https://github.com/ttoss/soat/commit/4d2bb6578dc46f8839fe42e93513ed2e3c9bc19a))
* **traces:** list-traces and list-exceptions filter by actor_id ([#2264](https://github.com/ttoss/soat/issues/2264)) ([dc309bb](https://github.com/ttoss/soat/commit/dc309bbe8a40cf7b7697e4feb2f049a5be11d3fc))
* **triggers:** a trigger acts for whoever last wrote it ([#2268](https://github.com/ttoss/soat/issues/2268)) ([1fcb0c2](https://github.com/ttoss/soat/commit/1fcb0c25b1f471b2611daeb94d6808e1228b3488))

### Performance Improvements

* **generations:** a conversation turn stores its window, not a copy of its history ([#2263](https://github.com/ttoss/soat/issues/2263)) ([3a7d4e1](https://github.com/ttoss/soat/commit/3a7d4e1e41310986e5e0028e452d9d4cfe0f2622))

# [0.142.0](https://github.com/ttoss/soat/compare/v0.141.0...v0.142.0) (2026-11-30)

### Bug Fixes

* **server:** a formation teardown treats any resource already gone as deleted ([#2259](https://github.com/ttoss/soat/issues/2259)) ([37e29d1](https://github.com/ttoss/soat/commit/37e29d16e290d492b40e9ee2efa35889a5f40269))
* **server:** check the path on document formation writes ([#2257](https://github.com/ttoss/soat/issues/2257)) ([ca4aa99](https://github.com/ttoss/soat/commit/ca4aa9971c5f7ec677da2e37954951c023ecad26))

### Features

* **generations:** a transcript's input renders the system prompt the model received ([#2260](https://github.com/ttoss/soat/issues/2260)) ([eda243c](https://github.com/ttoss/soat/commit/eda243c507f20a6765ea582a6d0e6c5d01cea3a5))
* **iam:** name a principal without a bound, and date principal revocations ([#2261](https://github.com/ttoss/soat/issues/2261)) ([5558018](https://github.com/ttoss/soat/commit/5558018d94db222269422553e02e692c038561c9))
* **playbooks:** return an actor's existing case on create with reuse_existing ([#2256](https://github.com/ttoss/soat/issues/2256)) ([03ee338](https://github.com/ttoss/soat/commit/03ee338f9fea26e172df6725c98575ee28a6ee98))
* **playbooks:** refuse an executor the playbook's policy_ids do not grant ([#2258](https://github.com/ttoss/soat/issues/2258)) ([2734ebf](https://github.com/ttoss/soat/commit/2734ebfb1ebf61947211ec3984c246f0ce790f31))

### BREAKING CHANGES

* **playbooks:** a playbook whose `policy_ids` do not grant one of its executors
(an `execute` node's agent, or a transformation's tool) is refused on create and
update with `EXECUTOR_NOT_GRANTED` in `meta.problems`, and `validate-playbook`
reports it. A stored playbook in that state is refused on any update until its
policies grant its executors.

# [0.141.0](https://github.com/ttoss/soat/compare/v0.140.0...v0.141.0) (2026-11-29)

### Bug Fixes

* **postgresdb:** drop the actor_sessions views ([#2255](https://github.com/ttoss/soat/issues/2255)) ([c9f86dd](https://github.com/ttoss/soat/commit/c9f86dd087554932688ba4753d5d235d8713dade))
* **formations:** report a model_route target error at its item path, once ([#2252](https://github.com/ttoss/soat/issues/2252)) ([934f675](https://github.com/ttoss/soat/commit/934f6752e3217b7a0e2dc597245a22ec16edae4e))
* **playbooks:** a request serving an actor reaches only that actor's cases ([#2253](https://github.com/ttoss/soat/issues/2253)) ([136a0f9](https://github.com/ttoss/soat/commit/136a0f960de4aff4f0a3e5297bf6f5548f36aedd))

### Features

* **actors:** work a request starts serves the actor the request serves ([#2251](https://github.com/ttoss/soat/issues/2251)) ([2e66659](https://github.com/ttoss/soat/commit/2e66659265b1d08319b1a5d712208905e9505038))

### BREAKING CHANGES

* **playbooks:** a request serving actor X (a session turn's builtin call, an
`On-Behalf-Of` assertion naming X) reaches only X's playbook cases: another
actor's case or one with no actor is `404`, a case create must name
`actor_id` X, and a listing naming another actor is
`400 PLAYBOOK_CASE_ACTOR_MISMATCH`.

# [0.140.0](https://github.com/ttoss/soat/compare/v0.139.1...v0.140.0) (2026-11-29)

### Bug Fixes

* **server:** scope ingest sources, actorless retrieval and unattended firing refusals ([#2247](https://github.com/ttoss/soat/issues/2247)) ([8b5bae1](https://github.com/ttoss/soat/commit/8b5bae107cc8c8a53c68c06845d1544b5c29f1b0))

### Code Refactoring

* **server:** actor-sessions is actor-tokens ([#2249](https://github.com/ttoss/soat/issues/2249)) ([e72c65c](https://github.com/ttoss/soat/commit/e72c65c469253c38192c8ad8ef846d89c8f6db2b))

### Features

* **server:** configurable actor issuer url (ACTOR_ISSUER_URL_TEMPLATE) ([#2246](https://github.com/ttoss/soat/issues/2246)) ([9dac36c](https://github.com/ttoss/soat/commit/9dac36c881a83312c8451cbb322b1c75d916551a))

### BREAKING CHANGES

* **server:** `/api/v1/actor-sessions` is `/api/v1/actor-tokens`
(`{actor_token_id}`), its IAM actions are `actors:*ActorToken(s)`, new ids
are prefixed `atok_`, `ACTOR_SESSION_INVALID` is `ACTOR_TOKEN_INVALID` and
the SDK binding is `soat.actorTokens`.

## [0.139.1](https://github.com/ttoss/soat/compare/v0.139.0...v0.139.1) (2026-11-28)

### Bug Fixes

* **server:** every 404 reads the same whether the id is absent or hidden ([#2243](https://github.com/ttoss/soat/issues/2243)) ([21444b6](https://github.com/ttoss/soat/commit/21444b62b62226825533adf9db1794a767d647a6))

# [0.139.0](https://github.com/ttoss/soat/compare/v0.138.1...v0.139.0) (2026-11-28)

* feat(server)!: a project group's operator policies are control_policy_ids (#2240) ([f4be5e1](https://github.com/ttoss/soat/commit/f4be5e14bd1d991d8f9f82170d7fd33aa9f794e4)), closes [#2240](https://github.com/ttoss/soat/issues/2240)

### Features

* **server:** actor issuer, actor sessions and http tool auth actor_token / caller_token ([#2239](https://github.com/ttoss/soat/issues/2239)) ([e6ab9f3](https://github.com/ttoss/soat/commit/e6ab9f3924ac47bf48ddbb075aa2a7fccbf294be))

### BREAKING CHANGES

* `fixed_policy_ids` on project groups is `control_policy_ids`.

## [0.138.1](https://github.com/ttoss/soat/compare/v0.138.0...v0.138.1) (2026-11-28)

### Bug Fixes

* **server:** scope=global accepts the caller's project group ([#2237](https://github.com/ttoss/soat/issues/2237)) ([474d31e](https://github.com/ttoss/soat/commit/474d31e3fc221a62830100d9cd836252c7e80f74))

# [0.138.0](https://github.com/ttoss/soat/compare/v0.137.1...v0.138.0) (2026-11-28)

### Bug Fixes

* **server:** every write to a path-addressed resource asks iam on its path ([#2234](https://github.com/ttoss/soat/issues/2234)) ([b0c679b](https://github.com/ttoss/soat/commit/b0c679bdd3d28c7862300393d8b2fb367d9f7fbf))

### Features

* **server:** any tenant credential lists and reads the global policies ([#2235](https://github.com/ttoss/soat/issues/2235)) ([9d76af1](https://github.com/ttoss/soat/commit/9d76af14cdd34b69719dcfe4d49cb79e266b5a12))

## [0.137.1](https://github.com/ttoss/soat/compare/v0.137.0...v0.137.1) (2026-11-28)

### Bug Fixes

* **server:** a group key refuses a policy outside its group ([#2230](https://github.com/ttoss/soat/issues/2230)) ([cd26edb](https://github.com/ttoss/soat/commit/cd26edbc7e868a03f748143f3e2fef8f51a1442d))
* **server:** a key of the group is refused with 403, not 404 ([#2231](https://github.com/ttoss/soat/issues/2231)) ([c3dad31](https://github.com/ttoss/soat/commit/c3dad31afd24fea2efed97d731e2a5a9d352ca2d))
* **server:** file writes ask iam on the written path ([#2232](https://github.com/ttoss/soat/issues/2232)) ([3e289ad](https://github.com/ttoss/soat/commit/3e289ad1c8ac5cc842878001ceb97888c8dd621b))

# [0.137.0](https://github.com/ttoss/soat/compare/v0.136.0...v0.137.0) (2026-11-28)

### Features

* **iam:** a deployment registers its own project group actions ([#2227](https://github.com/ttoss/soat/issues/2227)) ([2d99174](https://github.com/ttoss/soat/commit/2d991742ffc849dd9d69c1942a2db5bed06da529))
* **policies:** policies owned by a project group ([#2228](https://github.com/ttoss/soat/issues/2228)) ([b5d1ab1](https://github.com/ttoss/soat/commit/b5d1ab15f4022fb7bca179da8383f1a659d7a16a))

# [0.136.0](https://github.com/ttoss/soat/compare/v0.135.0...v0.136.0) (2026-11-27)

### Bug Fixes

* **server:** debug log lines write an error only through loggableError ([#2225](https://github.com/ttoss/soat/issues/2225)) ([0139de2](https://github.com/ttoss/soat/commit/0139de2bde6b7b6c4be87fdc0f74fb89a90477dd))

### Features

* **tools:** serve a non-2xx JSON body parsed and keep external content out of error logs ([#2224](https://github.com/ttoss/soat/issues/2224)) ([878ad56](https://github.com/ttoss/soat/commit/878ad568c0ce4db672669b15c9b067c76788a7d0))

# [0.135.0](https://github.com/ttoss/soat/compare/v0.134.0...v0.135.0) (2026-11-27)

### Bug Fixes

* **errors:** follow re-exports and stop at detached calls in the x-raises scan ([#2216](https://github.com/ttoss/soat/issues/2216)) ([89a8427](https://github.com/ttoss/soat/commit/89a84277fffb18042f196cb6bff7ee70ce48e85c))
* **playbooks:** a node's generations run as the case's actor ([#2219](https://github.com/ttoss/soat/issues/2219)) ([ef3f0a9](https://github.com/ttoss/soat/commit/ef3f0a9480cc4ced8c49411785e1d8b2368c1d21))

### Features

* **admission:** ask admission at each step of internal work ([#2220](https://github.com/ttoss/soat/issues/2220)) ([b1861a4](https://github.com/ttoss/soat/commit/b1861a4c979e177cbebaad0ffcae832acee4aeb2))
* **admission:** ask admission once per embedding write ([#2221](https://github.com/ttoss/soat/issues/2221)) ([58b25af](https://github.com/ttoss/soat/commit/58b25af4b9b799f8d23b948a89439028a5617ba6))
* **iam:** project groups, an authorization scope above the project ([#2222](https://github.com/ttoss/soat/issues/2222)) ([5d0a6f2](https://github.com/ttoss/soat/commit/5d0a6f2eb83ba4316ff54fb5d894117d4ff87e3b))
* **playbooks:** a playbook and an agent executor declare knowledge ([#2218](https://github.com/ttoss/soat/issues/2218)) ([ac49739](https://github.com/ttoss/soat/commit/ac497395d37a2e29061218902934baf37ce5f694))
* **tasks:** typed links between tasks that do not gate readiness ([#2214](https://github.com/ttoss/soat/issues/2214)) ([6dae277](https://github.com/ttoss/soat/commit/6dae2779b5c17cb11929c09496b72305ca8c6dbe))
* **tools:** sign the chain's principal as acts_for to a server that opts in ([#2217](https://github.com/ttoss/soat/issues/2217)) ([360df49](https://github.com/ttoss/soat/commit/360df4952d1be91ae5b5e97e2c13229e4ccd72d8))
* **workflows:** a per-state task limit refused at the transition ([#2215](https://github.com/ttoss/soat/issues/2215)) ([620306b](https://github.com/ttoss/soat/commit/620306b884b7ef9fec04b8b3fb064ca34dd831b4))

# [0.134.0](https://github.com/ttoss/soat/compare/v0.133.0...v0.134.0) (2026-11-26)

### Bug Fixes

* **formations:** $ref AgentStepRule and AgentStopCondition from the agent template ([#2209](https://github.com/ttoss/soat/issues/2209)) ([56ebf1a](https://github.com/ttoss/soat/commit/56ebf1a698ca0423d8b9b2573a4f568310ffb87b))
* **formations:** $ref the create route's target, node, edge, state and transition components ([#2212](https://github.com/ttoss/soat/issues/2212)) ([3529320](https://github.com/ttoss/soat/commit/352932085de2e43e87a7dae777e820ab6486b4b7))

### Features

* **principals:** every record naming who acted serves acts_for ([#2208](https://github.com/ttoss/soat/issues/2208)) ([5342313](https://github.com/ttoss/soat/commit/5342313feda267a7b3de092807286c62494088e2))

### BREAKING CHANGES

* **principals:** an audit entry serves the principal an IAM token or
  On-Behalf-Of assertion acted for as acts_for, not detail.on_behalf_of_principal.

# [0.133.0](https://github.com/ttoss/soat/compare/v0.132.0...v0.133.0) (2026-11-26)

### Bug Fixes

* **agents:** refuse a request the provider adapter cannot send with 400 ([#2202](https://github.com/ttoss/soat/issues/2202)) ([0b7c095](https://github.com/ttoss/soat/commit/0b7c0959c3222967e411e64b94194c42c8747d93))
* **agents:** refuse an unrecognised tool_choice on write ([#2199](https://github.com/ttoss/soat/issues/2199)) ([4e74e3e](https://github.com/ttoss/soat/commit/4e74e3e457f86053dbdbaa9f7d8c3011af51c401))
* **evaluations:** one dataset item order for the list and the run ([#2196](https://github.com/ttoss/soat/issues/2196)) ([7389d71](https://github.com/ttoss/soat/commit/7389d71677cda928b931ff0464c3d78e5fb6a180))
* **formations:** keep a reused use_previous_value parameter in resolved_parameters ([#2201](https://github.com/ttoss/soat/issues/2201)) ([ad1ddc3](https://github.com/ttoss/soat/commit/ad1ddc3d8f432496b371e4d6a4978043d1cbf6bd))
* **tools:** refuse an undeclared body field on a direct tool call ([#2200](https://github.com/ttoss/soat/issues/2200)) ([62482dd](https://github.com/ttoss/soat/commit/62482dd4cb0f8b113b33d98f2293dfb43d3640cf))

### Features

* **evaluations:** a failed eval run records why in its error ([#2194](https://github.com/ttoss/soat/issues/2194)) ([e7693ec](https://github.com/ttoss/soat/commit/e7693ec5d984ec0fcd4ff012c396e01d0bfab530))
* **files:** file expiry and single-use files deleted when their generation settles ([#2192](https://github.com/ttoss/soat/issues/2192)) ([f3caf23](https://github.com/ttoss/soat/commit/f3caf2306e2640b89c7663d471514ec2dc0a0b79))
* **generations:** stop the work a cancelled segment abandons ([#2203](https://github.com/ttoss/soat/issues/2203)) ([76478d6](https://github.com/ttoss/soat/commit/76478d606dc54008757842cb95aa42cc0d457bbc))
* **tasks:** a task holds until a date, counted in its readiness ([#2191](https://github.com/ttoss/soat/issues/2191)) ([3bfbb1d](https://github.com/ttoss/soat/commit/3bfbb1d59f7813d405cd5237ab98e40fa07ca85e))
* **tasks:** record acts_for, the principal an IAM token acts for, on task history ([#2193](https://github.com/ttoss/soat/issues/2193)) ([40fd728](https://github.com/ttoss/soat/commit/40fd7284057c40d38e8c3cee342d28dd851497c3))

### Performance Improvements

* **knowledge:** index the lexical channel with a partial gin expression index ([#2195](https://github.com/ttoss/soat/issues/2195)) ([2eb6c29](https://github.com/ttoss/soat/commit/2eb6c29247837259b41c54ccdc1674ca840b38e0))

# [0.132.0](https://github.com/ttoss/soat/compare/v0.131.0...v0.132.0) (2026-11-26)

### Features

* **conversations:** an assistant message carries its turn's citations ([#2188](https://github.com/ttoss/soat/issues/2188)) ([604d962](https://github.com/ttoss/soat/commit/604d9622b410ec050bae0bb98ea7d5b746353661))
* **server:** max_duration_seconds input limit for audio and video parts ([#2187](https://github.com/ttoss/soat/issues/2187)) ([65818a9](https://github.com/ttoss/soat/commit/65818a95049aef9fef370cb7c5f056299a42150a))

# [0.131.0](https://github.com/ttoss/soat/compare/v0.130.0...v0.131.0) (2026-11-25)

### Bug Fixes

* **formations:** share agent citation_config and prompt_caching with the agents spec ([#2183](https://github.com/ttoss/soat/issues/2183)) ([27071e7](https://github.com/ttoss/soat/commit/27071e71fe3bd87f6f34bdb4ecf0fd93d1f60a19))
* **iam:** refuse an empty policy_ids entry on every carrier ([#2182](https://github.com/ttoss/soat/issues/2182)) ([71603b3](https://github.com/ttoss/soat/commit/71603b379786e2f0993814fd56871dbe1e49fd32))
* **iam:** state a refused read the caller already sees in every module ([#2184](https://github.com/ttoss/soat/issues/2184)) ([b5a2bb6](https://github.com/ttoss/soat/commit/b5a2bb63))
* **sessions:** classify Bedrock context overflow as context_too_long ([#2179](https://github.com/ttoss/soat/issues/2179)) ([6cd130e](https://github.com/ttoss/soat/commit/6cd130ec92fb9701bd280dc2873cc6a32afbef3e))

### Features

* **agents:** a tool_output block whose tool returns files sends file parts ([#2180](https://github.com/ttoss/soat/issues/2180)) ([5ef5c5b](https://github.com/ttoss/soat/commit/5ef5c5b24950b528be34f1d37824d48d5b66b540))
* **evaluations:** pin each model-backed scorer's model on the run ([#2181](https://github.com/ttoss/soat/issues/2181)) ([14b539e](https://github.com/ttoss/soat/commit/14b539e421d1a322853544e2e0324c4ad12fe604))

### BREAKING CHANGES

* **iam:** a refused by-id read answers 403, not 404, in every module when
  a Get or List read the caller holds already shows the resource.

# [0.130.0](https://github.com/ttoss/soat/compare/v0.129.0...v0.130.0) (2026-11-25)

### Bug Fixes

* **agents:** a tool_choice none call names no tool, so an output_schema answer step answers ([#2176](https://github.com/ttoss/soat/issues/2176)) ([cdd4ec8](https://github.com/ttoss/soat/commit/cdd4ec8625ee79f21a522ced6368216df60e0311))
* **server:** state a refused read of a collection or item the caller already lists ([#2169](https://github.com/ttoss/soat/issues/2169)) ([d1d8ccd](https://github.com/ttoss/soat/commit/d1d8ccd97731e3506004aae7d94edf0b224cec5b))

### Features

* **agents:** {{generation:now}} instruction tokens and agent timezone ([#2172](https://github.com/ttoss/soat/issues/2172)) ([33006c1](https://github.com/ttoss/soat/commit/33006c121deee8eecffa45d766956fbb730f09f9))
* **agents:** cite pages of attached files on any provider ([#2175](https://github.com/ttoss/soat/issues/2175)) ([320a31f](https://github.com/ttoss/soat/commit/320a31f2e3500a3b7842035f2c5e3911f9d7b2a4))
* **agents:** verified structured citations on agent generations ([#2173](https://github.com/ttoss/soat/issues/2173)) ([e352b3f](https://github.com/ttoss/soat/commit/e352b3fa93e182ebef741d1025d59c5aa6295597))
* **playbooks:** auto_upgrade moves a playbook's cases to each new version ([#2170](https://github.com/ttoss/soat/issues/2170)) ([1e901be](https://github.com/ttoss/soat/commit/1e901be349bcda3e968ae413881c282b4f3eff1c))
* **server:** per-model input limits checked before the provider call and served with the model ([#2171](https://github.com/ttoss/soat/issues/2171)) ([c32def4](https://github.com/ttoss/soat/commit/c32def4a0deade871c675df269e9c9149fd59dee))

### BREAKING CHANGES

* **agents:** a citation's origin may be attached_file, whose
  document_id and chunk_id are null.

# [0.129.0](https://github.com/ttoss/soat/compare/v0.128.0...v0.129.0) (2026-11-25)

### Bug Fixes

* **formations:** an omitted nested use_previous_value param keeps its previous value ([#2165](https://github.com/ttoss/soat/issues/2165)) ([21417b5](https://github.com/ttoss/soat/commit/21417b5ee225b3d4e2bc1c37dd7f965427847a80))
* **formations:** check parameters when an update redeploys the stored template ([#2164](https://github.com/ttoss/soat/issues/2164)) ([1d76f9d](https://github.com/ttoss/soat/commit/1d76f9d5b4dad3d7f86bce14e64488783fd05320))
* **server:** a project key writes without project_id where a schema required it ([#2166](https://github.com/ttoss/soat/issues/2166)) ([2309dca](https://github.com/ttoss/soat/commit/2309dcacac50736ea9b71e2e6ecf0ffb76da0f5b))
* **server:** name a nested required field a REST body leaves out in missing_fields ([#2167](https://github.com/ttoss/soat/issues/2167)) ([284b220](https://github.com/ttoss/soat/commit/284b2202cbd0f0b81548e2c02cb09c5a2622c045))

### Features

* **evals:** criteria on an eval, defined by probes that run before every run and on a dry run ([#1556](https://github.com/ttoss/soat/issues/1556) Part 6, criteria and probes) ([#2129](https://github.com/ttoss/soat/issues/2129)) ([4525f2f](https://github.com/ttoss/soat/commit/4525f2fd0f885b0d23abc04e31cca70a272a88b8))
* **tasks:** update replaces a task's metadata ([#2161](https://github.com/ttoss/soat/issues/2161)) ([233e7d9](https://github.com/ttoss/soat/commit/233e7d9d7a3a7f81a4a319b9f2812d121e614ada))

### BREAKING CHANGES

* **evals:** creating or updating an eval with a scorer that has no
  name is 400 VALIDATION_FAILED.

# [0.128.0](https://github.com/ttoss/soat/compare/v0.127.0...v0.128.0) (2026-11-24)

* feat(files)!: upload tokens fix size and type, and take a raw-body PUT (#2154) ([c095306](https://github.com/ttoss/soat/commit/c09530634e8bcf0e982c614f1e85c82f94bc7e9b)), closes [#2154](https://github.com/ttoss/soat/issues/2154)
* refactor(api)!: a system role and a malformed session message answer from the schema (#2147) ([c9f609d](https://github.com/ttoss/soat/commit/c9f609df3c2430ee679184d40ba95ee47e84928e)), closes [#2147](https://github.com/ttoss/soat/issues/2147)
* fix(formations)!: a plan refuses missing parameters as its deploy does (#2137) ([d730680](https://github.com/ttoss/soat/commit/d730680195b71f0a32b939b9e0dae3e262cfab90)), closes [#2137](https://github.com/ttoss/soat/issues/2137)
* fix(shares)!: a vendor failure on a shared provider is SHARED_AI_PROVIDER_ERROR (#2135) ([40abe89](https://github.com/ttoss/soat/commit/40abe8911aa8dc100e497fe06c40c802f16bb443)), closes [#2135](https://github.com/ttoss/soat/issues/2135)
* feat(evals)!: every scorer has a name, and the name is the outcome key (#1556 Part 6, names) (#2116) ([0036341](https://github.com/ttoss/soat/commit/003634173c9dc98c325e2e7485ac74866e68c410)), closes [#1556](https://github.com/ttoss/soat/issues/1556) [#2116](https://github.com/ttoss/soat/issues/2116) [#1556](https://github.com/ttoss/soat/issues/1556) [#1556](https://github.com/ttoss/soat/issues/1556)

### Bug Fixes

* **admission:** a relayed refusal carries the deciding party's own hint ([#2143](https://github.com/ttoss/soat/issues/2143)) ([d8bd347](https://github.com/ttoss/soat/commit/d8bd347e75e43d3395bbb1026d586e37b1ced695))
* **agents:** output_schema answer under a forced tool_choice fails MAX_STEPS_REACHED ([#2136](https://github.com/ttoss/soat/issues/2136)) ([1595f6f](https://github.com/ttoss/soat/commit/1595f6fcfba6584572e7f76fac677e91a6d46f5c))
* **ci:** previous-release smoke skips a tag whose image is not published ([#2133](https://github.com/ttoss/soat/issues/2133)) ([ecceefe](https://github.com/ttoss/soat/commit/ecceefe19c6a9a463f52ab4f885a13ec74285d32))
* **exceptions:** a child run's failure files no run_failed exception ([#2159](https://github.com/ttoss/soat/issues/2159)) ([df8e802](https://github.com/ttoss/soat/commit/df8e802936a64574154ee898b063a5a59676291c))
* **formations:** a nested template object's required field is checked at validation ([#2141](https://github.com/ttoss/soat/issues/2141)) ([6f5bdb5](https://github.com/ttoss/soat/commit/6f5bdb55e2c66c292d17a5e4fbb926ea50934232))
* **formations:** a rolled-back update re-sends the write-only value the last deploy left ([#2132](https://github.com/ttoss/soat/issues/2132)) ([4af86d4](https://github.com/ttoss/soat/commit/4af86d4167b55082fdc01d2fba0534c0a5d0d7ec))
* **formations:** a trigger's event_data accepts a ref, param or sub ([#2155](https://github.com/ttoss/soat/issues/2155)) ([347f1a6](https://github.com/ttoss/soat/commit/347f1a65fb4c23c21e53d662d6725cde6626df8a))
* **iam:** a denial by an IAM token's bound names the principal it was minted for ([#2130](https://github.com/ttoss/soat/issues/2130)) ([69f9dee](https://github.com/ttoss/soat/commit/69f9dee5c4a30ac3ce6aa6a083644aff7f194127))
* **secrets:** an unset or malformed SECRETS_ENCRYPTION_KEY stops boot ([#2134](https://github.com/ttoss/soat/issues/2134)) ([dd4066d](https://github.com/ttoss/soat/commit/dd4066db3775e6d16dcfb5fbf38c6e6476a79769))
* **server:** name only accepted forms in project policy Allow refusals ([#2131](https://github.com/ttoss/soat/issues/2131)) ([243a6d2](https://github.com/ttoss/soat/commit/243a6d2fbc70aa2d756fb43954d68b73d4bc3246))
* **sessions:** a refused continuation of a paused turn reports replay_refused ([#2153](https://github.com/ttoss/soat/issues/2153)) ([906c031](https://github.com/ttoss/soat/commit/906c031e2d141b94255e6ee4d870cbafbd3333dc))
* **sessions:** a vendor refusal over the context window is context_too_long ([#2139](https://github.com/ttoss/soat/issues/2139)) ([7067cb6](https://github.com/ttoss/soat/commit/7067cb6395961fbf1b8e5e50b9c7123e6c03aa85))
* **tools:** name `action` when a builtin tool call has none ([#2158](https://github.com/ttoss/soat/issues/2158)) ([44b425a](https://github.com/ttoss/soat/commit/44b425aa3d7f5a99abb9cd2f3d9f7105020fabe2))

### Features

* **agents:** a tool result that returns a file reaches the model as a native file part ([#2157](https://github.com/ttoss/soat/issues/2157)) ([6c81d46](https://github.com/ttoss/soat/commit/6c81d46e8ccdd8c4403e7eb1430093e4fe6eac2a))
* **openapi:** each operation declares the error codes it can raise ([#2144](https://github.com/ttoss/soat/issues/2144)) ([984c2dc](https://github.com/ttoss/soat/commit/984c2dcd4003691745513cc211fa0650c43071b0))
* **server:** structured filter gains a prefix operator ([#2160](https://github.com/ttoss/soat/issues/2160)) ([044ef40](https://github.com/ttoss/soat/commit/044ef4091fa793c4da8984ec978b8ff1d38b4be9))

### Performance Improvements

* **files:** stream uploads to storage instead of buffering them in memory ([#2148](https://github.com/ttoss/soat/issues/2148)) ([58af5af](https://github.com/ttoss/soat/commit/58af5af98956c0230f79053aa4e3f80719c39096))

### BREAKING CHANGES

* `POST /formations/plan` answers `400
  FORMATION_MISSING_PARAMETERS` for a parameter with no value, no `default`
  and (with `formation_id`) no `use_previous_value`.
* a `role: "system"` entry in `POST /agents/{agent_id}/generate`
  `messages`, or as the `role` of `POST /conversations/{conversation_id}/messages`,
  answers `400 VALIDATION_FAILED` instead of `400 SYSTEM_MESSAGE_NOT_ALLOWED`.
  `POST /sessions/{session_id}/messages` answers a body matching no variant with
  the schema's `VALIDATION_FAILED` message.
* a token's content_type is enforced on upload: an upload of
  another type is refused with 415 UPLOAD_CONTENT_TYPE_MISMATCH instead of being
  stored with its own type.
* a vendor failure on a provider another project shares
  answers and records `SHARED_AI_PROVIDER_ERROR` instead of `AI_PROVIDER_ERROR`.
* creating or updating an eval with a scorer that has no
  name is 400 VALIDATION_FAILED.

# [0.127.0](https://github.com/ttoss/soat/compare/v0.126.1...v0.127.0) (2026-11-23)

### Bug Fixes

* **agents:** an output_schema agent answers on its last allowed step ([#2118](https://github.com/ttoss/soat/issues/2118)) ([11edd22](https://github.com/ttoss/soat/commit/11edd22fe8526c38178a853e4b74caafd93bfa58))
* **formations:** plan compares nested nulls and stored defaults as the held value ([#2114](https://github.com/ttoss/soat/issues/2114)) ([084d136](https://github.com/ttoss/soat/commit/084d136faaba334c7f1568f0ab356f1ecae063a8))
* **generations:** a replay the provider refuses fails as REPLAY_REFUSED with its cause and window ([#2125](https://github.com/ttoss/soat/issues/2125)) ([d0b1a23](https://github.com/ttoss/soat/commit/d0b1a23b2065bb7382a18e0248e9887f5ea0ee4a))
* **sessions:** a later turn replays a finished turn without its reasoning ([#2115](https://github.com/ttoss/soat/issues/2115)) ([075454c](https://github.com/ttoss/soat/commit/075454c0dace769a09db46ebf419e6147b6517fb))

### Features

* **agents:** send stored files to the model as native message parts ([#2117](https://github.com/ttoss/soat/issues/2117)) ([2117d13](https://github.com/ttoss/soat/commit/2117d1363d9e511ef74280485b9c99492b4067cf))
* **conversations:** send a turn's files to the model natively ([#2126](https://github.com/ttoss/soat/issues/2126)) ([cecd3ea](https://github.com/ttoss/soat/commit/cecd3eaf93173a5df181f1e7ef412c450002afc5))
* **oauth-connections:** emit connected and disconnected events ([#2123](https://github.com/ttoss/soat/issues/2123)) ([9919dd5](https://github.com/ttoss/soat/commit/9919dd545a13ea4564082db35fda0b538add1a90))
* **orchestrations:** a failed node routes along an error edge ([#2119](https://github.com/ttoss/soat/issues/2119)) ([99871a1](https://github.com/ttoss/soat/commit/99871a1bf25054e86b83f8db9ec82b68e6c81b29))
* **orchestrations:** a loop node's input_mapping adds parent state to each child's input ([#2122](https://github.com/ttoss/soat/issues/2122)) ([c3f5486](https://github.com/ttoss/soat/commit/c3f5486308a1ba2d612c91988bcd70707c7081f5))
* **tasks:** upstream_of filter and get task graph route ([#2120](https://github.com/ttoss/soat/issues/2120)) ([5036623](https://github.com/ttoss/soat/commit/503662332ddeec4b8d2fab04dbb9d6b9c0a27b43))
* **tools:** preset_parameters_by_action overrides preset_parameters per builtin action ([#2121](https://github.com/ttoss/soat/issues/2121)) ([ea80802](https://github.com/ttoss/soat/commit/ea80802d6f2cc333ee94b776ba5f2425dece6c44))

### BREAKING CHANGES

* **tools:** a builtin tool whose preset_parameters carry a key one of its
  non-denied actions does not declare is refused with 400 VALIDATION_FAILED on
  its next create or update.

## [0.126.1](https://github.com/ttoss/soat/compare/v0.126.0...v0.126.1) (2026-11-23)

### Bug Fixes

* **admission:** every branch of a declared write authorizes and asks admission ([#2109](https://github.com/ttoss/soat/issues/2109)) ([7133000](https://github.com/ttoss/soat/commit/7133000c54c7808e8a89b695d2a78b9a628274ab))
* **knowledge:** bound every search query with a statement timeout ([#2112](https://github.com/ttoss/soat/issues/2112)) ([f38b3e2](https://github.com/ttoss/soat/commit/f38b3e23c8f557eef7da1b1d525f171555400cf1))
* **memories:** commit a memory write with its assertion ([#2110](https://github.com/ttoss/soat/issues/2110)) ([f1389d4](https://github.com/ttoss/soat/commit/f1389d448c7747ce5e4170dabf028324d3f8a7b4))
* **tasks:** workflow_id pins every by-id task route ([#2111](https://github.com/ttoss/soat/issues/2111)) ([81f9494](https://github.com/ttoss/soat/commit/81f9494734a861f83f7c9c5d90c145139691ab59))

# [0.126.0](https://github.com/ttoss/soat/compare/v0.125.0...v0.126.0) (2026-11-23)

### Bug Fixes

* **admission:** formation and orchestration validate ask admission ([#2105](https://github.com/ttoss/soat/issues/2105)) ([d9402df](https://github.com/ttoss/soat/commit/d9402dfb4f9ea6bd255abd9e2a85c28174b915d1))
* **agents:** the promotion pawl refuses a canary run that carries no claim ([#2100](https://github.com/ttoss/soat/issues/2100)) ([fad731b](https://github.com/ttoss/soat/commit/fad731bd5d0b6bcb7ad705fd02db22d250e56250)), closes [#2091](https://github.com/ttoss/soat/issues/2091)
* **evals:** a decider an eval scorer calls is metered as verification, not production ([#2099](https://github.com/ttoss/soat/issues/2099)) ([d181256](https://github.com/ttoss/soat/commit/d181256376b44b1162898b40f85cacb1b80e9111)), closes [#2092](https://github.com/ttoss/soat/issues/2092)
* **formations:** settle a write-only property resolving as last deployed ([#2107](https://github.com/ttoss/soat/issues/2107)) ([b9c283e](https://github.com/ttoss/soat/commit/b9c283e3a71dc50189421f7580a95a7c114f8b44))
* **formations:** stored templates declare only parameter types plan accepts ([#2106](https://github.com/ttoss/soat/issues/2106)) ([511c583](https://github.com/ttoss/soat/commit/511c58321a1f01f62a78178a5b57361a48f5fa1e))
* **server:** a refusing deny's denial answers its code on the writer rule ([#2103](https://github.com/ttoss/soat/issues/2103)) ([428498d](https://github.com/ttoss/soat/commit/428498d4803068cf58b5e5baac2ead7fb9181c4e))
* **tools:** a nested call keeps its own tool_context keys under the propagated bag ([#2104](https://github.com/ttoss/soat/issues/2104)) ([2569399](https://github.com/ttoss/soat/commit/2569399c74ae988afceb911b4b4b6ffca06ebe19))

### Features

* **evals:** human labels on results, calibration per scorer, and evidence.min_calibration ([#1556](https://github.com/ttoss/soat/issues/1556) Part 5) ([#2102](https://github.com/ttoss/soat/issues/2102)) ([eaa3f74](https://github.com/ttoss/soat/commit/eaa3f745726d5cef966ae93a150e15267ca28ca0))

# [0.125.0](https://github.com/ttoss/soat/compare/v0.124.0...v0.125.0) (2026-11-22)

### Bug Fixes

* **agents:** the pawl holds what the stable run showed; Part 4 review findings ([#2088](https://github.com/ttoss/soat/issues/2088)) ([a808a5e](https://github.com/ttoss/soat/commit/a808a5e218376ae71ad1071dc5a8ddddc328fb6f)), closes [#1556](https://github.com/ttoss/soat/issues/1556)
* **ai-providers:** list a closed catalog's aliases without calling the vendor ([#2096](https://github.com/ttoss/soat/issues/2096)) ([ffc9e8a](https://github.com/ttoss/soat/commit/ffc9e8a2f21cad1f00445b6de3b5313617411ef6))
* **chats:** hold every model call to require_priced_model ([#2090](https://github.com/ttoss/soat/issues/2090)) ([7097f7b](https://github.com/ttoss/soat/commit/7097f7ba9f9f5870c21ade59dc951e3ad2f96bec))
* **generations:** declare Last-Event-ID as a header parameter on listGenerationEvents ([#2089](https://github.com/ttoss/soat/issues/2089)) ([8f72da6](https://github.com/ttoss/soat/commit/8f72da6db1071db1247c27f2d88dea2695e0f0eb))
* **server:** a malformed prefix setting fails boot, not each request ([#2097](https://github.com/ttoss/soat/issues/2097)) ([fda99a8](https://github.com/ttoss/soat/commit/fda99a82a53358a4b982825010a6dd93b5c89c1f))
* **server:** refuse a request body its full schema rejects ([#2094](https://github.com/ttoss/soat/issues/2094)) ([2245d9e](https://github.com/ttoss/soat/commit/2245d9e697acf4901706ab54225870d7366f94be))

### Features

* **agents:** a claim's verdict reads production and the run's age; promotion records its claims ([#2086](https://github.com/ttoss/soat/issues/2086)) ([5aaf1db](https://github.com/ttoss/soat/commit/5aaf1db05dddaec3bd9eb5f3f83ae2a1cc8f2226)), closes [#1556](https://github.com/ttoss/soat/issues/1556)
* **agents:** a promotion keeps every claim the stable version supports ([#2083](https://github.com/ttoss/soat/issues/2083)) ([2c011ec](https://github.com/ttoss/soat/commit/2c011ec30bc5ab195e57899ecd6af363bc1df6ec)), closes [#1556](https://github.com/ttoss/soat/issues/1556)

# [0.124.0](https://github.com/ttoss/soat/compare/v0.123.1...v0.124.0) (2026-11-21)

* fix(tools)!: relay a native builtin action's error as its rest call answers it (#2084) ([7d9950b](https://github.com/ttoss/soat/commit/7d9950b535ec872b255b1d38e5f449fb77c9c090)), closes [#2084](https://github.com/ttoss/soat/issues/2084)
* feat(generations)!: store vendor options apart from a message and never serve them (#2076) ([7efc82e](https://github.com/ttoss/soat/commit/7efc82e17bce233857f1ac77873da0455c78e46e)), closes [#2076](https://github.com/ttoss/soat/issues/2076)
* feat(iam)!: refuse a reserved-prefix tool_context key on every carrier (#2077) ([252922e](https://github.com/ttoss/soat/commit/252922ea0cc01b48dd8cb7dc3327e16198142150)), closes [#2077](https://github.com/ttoss/soat/issues/2077)

### Bug Fixes

* **model-routes:** key the breaker by the consuming project ([#2085](https://github.com/ttoss/soat/issues/2085)) ([84e8709](https://github.com/ttoss/soat/commit/84e8709465640f9fb7f8a258829ca9ac50761121))

### Features

* **ai-providers:** a model alias may forward to another provider of the project ([#2081](https://github.com/ttoss/soat/issues/2081)) ([f163479](https://github.com/ttoss/soat/commit/f163479de54d6026ad47bdb3e175738008f26e1a))
* **ai-providers:** ambient credentials serve only the projects a deployment names ([#2074](https://github.com/ttoss/soat/issues/2074)) ([dcd88d6](https://github.com/ttoss/soat/commit/dcd88d6d494c1fb75a162d168aed038ecfe8e848))
* **ai-providers:** share an ai provider so a grantee generates through it ([#2082](https://github.com/ttoss/soat/issues/2082)) ([5935807](https://github.com/ttoss/soat/commit/59358075089e38fef27d27d39f7ae7dae0774003))
* **errors:** a message states the fact; advice lives in hint ([#2078](https://github.com/ttoss/soat/issues/2078)) ([9ce9813](https://github.com/ttoss/soat/commit/9ce98133e0343f04d39bc6a9291f1675aaa861f7))
* **evaluations:** the claim on the eval, copied onto each run ([#2080](https://github.com/ttoss/soat/issues/2080)) ([8cec1a2](https://github.com/ttoss/soat/commit/8cec1a242276294f633449d480c3bc36d12b36d5)), closes [#1556](https://github.com/ttoss/soat/issues/1556)
* **formations:** a deployment disables built-in resource types ([#2072](https://github.com/ttoss/soat/issues/2072)) ([b84b8c6](https://github.com/ttoss/soat/commit/b84b8c6183e5b640313ddb14577c89cec27b5437))
* **iam:** a denial carries the code the denying policy supplies ([#2079](https://github.com/ttoss/soat/issues/2079)) ([8a60014](https://github.com/ttoss/soat/commit/8a60014c84111c907a5a7947f6c5d78e4c45955d))
* **projects:** a project-bound credential implies its project on every route ([#2073](https://github.com/ttoss/soat/issues/2073)) ([16e3f68](https://github.com/ttoss/soat/commit/16e3f68a9da202e885495e8d58901e5bde3b0eef))
* **triggers:** a project's min_trigger_interval_seconds floors schedule triggers ([#2075](https://github.com/ttoss/soat/issues/2075)) ([518f4e7](https://github.com/ttoss/soat/commit/518f4e76226cebf822339d837c92cf4cb4f5c983))

### BREAKING CHANGES

* `output.response_messages` and stored trace steps carry no
  `providerOptions`; the vendor state a replay needs stays in the runtime.
* a generation, session message or generate, approval, trigger
  firing, conversation generate, evaluation or orchestration run whose
  `tool_context` names a reserved-prefix key is 400 instead of having the key
  dropped; `POST /formations/validate` answers such a template with 400.
* a native `builtin` action's error answers its REST status
  and code instead of `502 TOOL_HTTP_ERROR`; an agent's tool result for a
  relayed error is `{ status, error }`.

## [0.123.1](https://github.com/ttoss/soat/compare/v0.123.0...v0.123.1) (2026-11-21)

### Bug Fixes

* **generations:** hand off a builtin call's child generation recorded after the call's bound ([#2068](https://github.com/ttoss/soat/issues/2068)) ([c6f9afa](https://github.com/ttoss/soat/commit/c6f9afaa7299f043e83684743910fdea869edfef))
* **generations:** handoff coverage no longer depends on timing; drop eval_runs.passed ([#2069](https://github.com/ttoss/soat/issues/2069)) ([cce65f1](https://github.com/ttoss/soat/commit/cce65f167af1bbe0a98a0cee3927dc0191266557))

# [0.123.0](https://github.com/ttoss/soat/compare/v0.122.0...v0.123.0) (2026-11-21)

* feat(evaluations)!: an eval run's verdict reads the evidence; a promotion gate requires supported (#2066) ([aef1026](https://github.com/ttoss/soat/commit/aef1026a3f6bfab68805c821b0227752be5c03ed)), closes [#2066](https://github.com/ttoss/soat/issues/2066)
* feat(tools)!: relay a tool's structured error by who registered it (#2062) ([f5707e7](https://github.com/ttoss/soat/commit/f5707e7ef00d339c9e67dab674132e2e9888fc95)), closes [#2062](https://github.com/ttoss/soat/issues/2062)

### Features

* **sdk:** export the server's ERROR_CODES registry (code → status) ([#2063](https://github.com/ttoss/soat/issues/2063)) ([9fe21fe](https://github.com/ttoss/soat/commit/9fe21fe5c78d8494c86e4a6fd75272303ab227b5))

### BREAKING CHANGES

* `passed` is removed from eval runs and the `eval_runs.*`
  payload; read `verdict`. A gate on a small suite reads `insufficient` and
  blocks; a threshold of 1 can never be `supported`.
* a stored mcp tool or an http tool whose target answers a FORBIDDEN body is 502 MCP_TOOL_ERROR / TOOL_HTTP_ERROR, not a relayed 403.

# [0.122.0](https://github.com/ttoss/soat/compare/v0.121.0...v0.122.0) (2026-11-20)

* fix(server)!: resolve a message's document in the turn's project (#2056) ([02c7e16](https://github.com/ttoss/soat/commit/02c7e16d2c754c8791a56fb3ed36042b2c6443aa)), closes [#2056](https://github.com/ttoss/soat/issues/2056)

### Bug Fixes

* **formations:** a deploy-time parameter value takes its declared type ([#2050](https://github.com/ttoss/soat/issues/2050)) ([4dff4f8](https://github.com/ttoss/soat/commit/4dff4f80c7ac2ad7badd19f9e74d5d143d409d73))
* **formations:** check a nested template property's enum at validation ([#2059](https://github.com/ttoss/soat/issues/2059)) ([c210db6](https://github.com/ttoss/soat/commit/c210db658393510ec941376ada32fa6b4a8ecaec))
* **formations:** plan an unchanged stored template as no-op ([#2052](https://github.com/ttoss/soat/issues/2052)) ([155c62d](https://github.com/ttoss/soat/commit/155c62d387606b392e4d7a7b8d1f9a8a98471b45))
* **formations:** template enums match the create route's enums ([#2057](https://github.com/ttoss/soat/issues/2057)) ([1be5b95](https://github.com/ttoss/soat/commit/1be5b9573b43c6c9591cdb31f3e8a3d9b7b65942))
* **generations:** refuse a turn with no message to answer with 400 ([#2055](https://github.com/ttoss/soat/issues/2055)) ([1f6bb32](https://github.com/ttoss/soat/commit/1f6bb321117ca29062e76ae079602affd20e8c32))
* **server:** name the builtin tool type where docs and errors say soat ([#2054](https://github.com/ttoss/soat/issues/2054)) ([c5b5f9f](https://github.com/ttoss/soat/commit/c5b5f9f74b650a0c8347d72f7e2741c9790870cd))

### Features

* **generations:** one settle chokepoint, lease, deadline and abort, orphan sweep ([#2048](https://github.com/ttoss/soat/issues/2048)) ([705bf4b](https://github.com/ttoss/soat/commit/705bf4b49e20d6745ad73527efdc17f66fb511e1))
* **generations:** record progress rows from one instrumentation point ([#2051](https://github.com/ttoss/soat/issues/2051)) ([e225380](https://github.com/ttoss/soat/commit/e225380fe85dc0d4e8a3a605b971e86c5333acab))
* **generations:** stream a generation's events and session/conversation turns ([#2058](https://github.com/ttoss/soat/issues/2058)) ([c82b6e1](https://github.com/ttoss/soat/commit/c82b6e1e98c70fc0dd08e4ad66cb2079d3230388)), closes [#2033](https://github.com/ttoss/soat/issues/2033)
* **iam:** declare every srn type an operation's action is checked on ([#2060](https://github.com/ttoss/soat/issues/2060)) ([58b9faf](https://github.com/ttoss/soat/commit/58b9fafee09d5d6992e534fef2cd596ed5ddab57))
* **server:** publish the admission request and refusal in the openapi spec ([#2047](https://github.com/ttoss/soat/issues/2047)) ([a9b3476](https://github.com/ttoss/soat/commit/a9b3476080738b9c20f14c38a7370498ba5aaddc))

# [0.121.0](https://github.com/ttoss/soat/compare/v0.120.0...v0.121.0) (2026-11-19)

* feat(server)!: an iam token pins a tool_context layer over every call it starts (#2045) ([a4b9392](https://github.com/ttoss/soat/commit/a4b9392b0ff1abf31dfbb7598ab19789f04a6902)), closes [#2045](https://github.com/ttoss/soat/issues/2045)
* fix(server)!: refuse an agent naming a tool it does not offer (#2044) ([15b0450](https://github.com/ttoss/soat/commit/15b045065a02d33521367f4574952dd31d4836bd)), closes [#2044](https://github.com/ttoss/soat/issues/2044)
* refactor(server)!: one sse transport for agent generate and chats (#2043) ([f926eac](https://github.com/ttoss/soat/commit/f926eac8ce2026646a0efa9c41c23ca0ce2d50cc)), closes [#2043](https://github.com/ttoss/soat/issues/2043)

### BREAKING CHANGES

* a stream's error frame is `data: {"error": {"code", "message", "meta"?}}`, the StoredError shape, instead of `data: {"error": "<message>"}`.
* an agent write naming a tool its bindings do not offer
  is refused with `AGENT_TOOL_NOT_OFFERED`, and a stored agent naming one
  is refused at generation start.

# [0.120.0](https://github.com/ttoss/soat/compare/v0.119.0...v0.120.0) (2026-11-19)

### Bug Fixes

* **server:** a builtin call-tool keeps its target's action ([#2039](https://github.com/ttoss/soat/issues/2039)) ([680dd28](https://github.com/ttoss/soat/commit/680dd28f0f566d80b240f277a994ffe610bd777b))

### Features

* **generations:** background generate answers its generation; a nested generation reports back past the call timeout ([#2040](https://github.com/ttoss/soat/issues/2040)) ([76e433f](https://github.com/ttoss/soat/commit/76e433fdf548744c62a0f54bb4644e335ee67380))
* **oauth-clients:** a client written without redirect_uri takes the deployment default ([#2038](https://github.com/ttoss/soat/issues/2038)) ([cb59738](https://github.com/ttoss/soat/commit/cb5973858dd25fc3d041cc618b6f193f3ae36f80))
* **server:** keep a stored credential under a resent formation placeholder ([#2037](https://github.com/ttoss/soat/issues/2037)) ([acf6c2b](https://github.com/ttoss/soat/commit/acf6c2be6ad3d8de9d518719a5a6a5dc4109f881))

# [0.119.0](https://github.com/ttoss/soat/compare/v0.118.0...v0.119.0) (2026-11-19)

### Bug Fixes

* **formations:** a per-resource denial names the set that refused it ([#2028](https://github.com/ttoss/soat/issues/2028)) ([b053ab9](https://github.com/ttoss/soat/commit/b053ab9d3b92de61b9650d581791153e98bcff59))
* **formations:** check a property built with an expression once it resolves ([#2029](https://github.com/ttoss/soat/issues/2029)) ([7571277](https://github.com/ttoss/soat/commit/7571277d713b52a5314152eb55c447d708d76fe3))
* **formations:** refuse a policy naming another project's id at plan time ([#2026](https://github.com/ttoss/soat/issues/2026)) ([affe9c5](https://github.com/ttoss/soat/commit/affe9c5da3dd85fa11d24a2b2edda592510d91e7))

### Features

* **iam:** an issued iam token answers its jti ([#2030](https://github.com/ttoss/soat/issues/2030)) ([7f2afd7](https://github.com/ttoss/soat/commit/7f2afd7a6f0735832f723c7bb9770cb22f34bfb5))
* **server:** require a priced model per AI provider ([#2031](https://github.com/ttoss/soat/issues/2031)) ([a7b7e53](https://github.com/ttoss/soat/commit/a7b7e539a289c9ad6b954692f86d485768f02de4))

# [0.118.0](https://github.com/ttoss/soat/compare/v0.117.0...v0.118.0) (2026-11-18)

* feat(webhooks)!: refuse events a webhook's policy_ids cannot read (#2022) ([0447e1c](https://github.com/ttoss/soat/commit/0447e1c76ea2ae280ed3ca0b0aaa82519e575437)), closes [#2022](https://github.com/ttoss/soat/issues/2022)
* feat(evaluations)!: give the eval-run cancel its own IAM action (#2010) ([57ced2e](https://github.com/ttoss/soat/commit/57ced2e47e347a6f1106a297ea75f0c5a766b4e7)), closes [#2010](https://github.com/ttoss/soat/issues/2010)

### Bug Fixes

* **ai-providers:** unlink the secret on patch with secret_id null ([#2011](https://github.com/ttoss/soat/issues/2011)) ([777764b](https://github.com/ttoss/soat/commit/777764b175ab459faa813ae7cdbf683a56ca9c0b))
* **formations:** retire a dropped resource whose create failed ([#2012](https://github.com/ttoss/soat/issues/2012)) ([cd373c9](https://github.com/ttoss/soat/commit/cd373c90ce995e21b80c1e80110f60cef21486c3))
* **formations:** warn on unread pipeline parameters when a step tool_id is a ref ([#2015](https://github.com/ttoss/soat/issues/2015)) ([ff0da4f](https://github.com/ttoss/soat/commit/ff0da4fd5cfcf8bcded4667a4b7956bfb7e5e40a))
* **iam:** admission asks with the scoped credential's project when the check names none ([#2009](https://github.com/ttoss/soat/issues/2009)) ([913d532](https://github.com/ttoss/soat/commit/913d5325f0d3e6ac28b71762a1c0690c67da9ac1))
* **policies:** an allow without resource grants its policy's project ([#2020](https://github.com/ttoss/soat/issues/2020)) ([df86b54](https://github.com/ttoss/soat/commit/df86b54ae387e092ea617117690881d89ed2807f))
* **postgresdb:** name pre-alias usage events by their provider's model alias ([#2019](https://github.com/ttoss/soat/issues/2019)) ([ad75fb6](https://github.com/ttoss/soat/commit/ad75fb6ef3a413e796da28acc1381ff917330e77))
* **smoke:** bound usage-aggregate totals check to a closed window ([#2017](https://github.com/ttoss/soat/issues/2017)) ([607979a](https://github.com/ttoss/soat/commit/607979a629252023528e9669f36eba5f310c37ed))

### Features

* **knowledge:** search by an existing document or memory id ([#2013](https://github.com/ttoss/soat/issues/2013)) ([492f2be](https://github.com/ttoss/soat/commit/492f2bee5efeb292af72016349fd2fc9a61bb8f6))
* **tasks:** list tasks in pull order ([#2007](https://github.com/ttoss/soat/issues/2007)) ([b59c66a](https://github.com/ttoss/soat/commit/b59c66a30d38185efacbeeb9b0306e1dfe30b65e))

### BREAKING CHANGES

* a webhook whose policy_ids cannot read a platform namespace
  its events subscribe to is refused 400 EVENTS_UNREADABLE; the trigger refusal
  code TRIGGER_EVENTS_UNREADABLE is renamed EVENTS_UNREADABLE.
* cancelling an eval run needs `evaluations:CancelEvalRun`.
  Stored policies and formation templates are rewritten; a template kept
  outside SOAT that grants `evaluations:RunEval` for cancelling must add it.

# [0.117.0](https://github.com/ttoss/soat/compare/v0.116.0...v0.117.0) (2026-11-18)

* fix(iam)!: check decider, workflow, orchestration and eval starts at their entry point (#2003) ([4b8ce49](https://github.com/ttoss/soat/commit/4b8ce49b50e3b4e1bb72fe8493de89127e9bb9fa)), closes [#2003](https://github.com/ttoss/soat/issues/2003)
* fix(formations)!: a nullable formation property clears on update (#2001) ([f73aad7](https://github.com/ttoss/soat/commit/f73aad7d3dee76bbfa4c2205a3e487cda5094965)), closes [#2001](https://github.com/ttoss/soat/issues/2001)

### Bug Fixes

* **evaluations:** a cancel takes the settle claim, so a settled run never moves back ([#1988](https://github.com/ttoss/soat/issues/1988)) ([9944746](https://github.com/ttoss/soat/commit/9944746572ede56c06315f5322a5697bbb79a6bf))
* **formations:** a failed update's rollback clears a nullable field it set ([#2005](https://github.com/ttoss/soat/issues/2005)) ([25f4732](https://github.com/ttoss/soat/commit/25f47320f4c199028fc00ba643235d251d63a685))
* **guardrails:** a session turn counts runtime.generations.* from the messages it replays ([#2000](https://github.com/ttoss/soat/issues/2000)) ([40815f7](https://github.com/ttoss/soat/commit/40815f78c47cc4a8e513b761314ed2f18b15e287))
* **iam:** an on-behalf-of callback names the cap that refused it ([#1992](https://github.com/ttoss/soat/issues/1992)) ([b53864f](https://github.com/ttoss/soat/commit/b53864ffce6af324763a4753b0cba6309309126f))
* **playbooks:** deleting a case deletes its export files ([#1994](https://github.com/ttoss/soat/issues/1994)) ([d6f45e1](https://github.com/ttoss/soat/commit/d6f45e1cf0928dc658f3e638fee76250aa872e66))

### Features

* **generations:** record acts_for, the principal an IAM token acts for ([#1991](https://github.com/ttoss/soat/issues/1991)) ([296f04f](https://github.com/ttoss/soat/commit/296f04f6868915926799f0786b026bc89e53c5b9))
* **iam:** check a project-wide action on srn:<project>:*:* ([#1990](https://github.com/ttoss/soat/issues/1990)) ([b3ae282](https://github.com/ttoss/soat/commit/b3ae282eac12f164c3ac2adc3f6c13b6602ecbde))
* **tasks:** a priority field on tasks ([#1995](https://github.com/ttoss/soat/issues/1995)) ([b7128bc](https://github.com/ttoss/soat/commit/b7128bc747b3ecf89cc873fd13c69741cb58d903))
* **tasks:** a priority field on tasks, set through its own route ([#1998](https://github.com/ttoss/soat/issues/1998)) ([8c7ccee](https://github.com/ttoss/soat/commit/8c7ccee8995f2212e7cc5a48c28f9bbe2fed5433))
* **tasks:** task dependencies, with readiness on every read ([#1999](https://github.com/ttoss/soat/issues/1999)) ([40236e9](https://github.com/ttoss/soat/commit/40236e9dbed05542c65e838e69c87e534e151fe4))
* **triggers:** every firing's input carries fired_at ([#2002](https://github.com/ttoss/soat/issues/2002)) ([562240d](https://github.com/ttoss/soat/commit/562240d81664443fe126f26f679778f63429b4bb))

### Reverts

* Revert "feat(tasks): a priority field on tasks (#1995)" (#1997) ([f828a5c](https://github.com/ttoss/soat/commit/f828a5cddb7b265b9a378fb5e2c0cedf4382afd8)), closes [#1995](https://github.com/ttoss/soat/issues/1995) [#1997](https://github.com/ttoss/soat/issues/1997)

### BREAKING CHANGES

* a template declaring `null` for a property its type's update
  cannot clear (`policy.name`, `webhook.description`, `file.prefix`, ...) is
  refused instead of ignored.
* a trigger fire whose orchestration or eval the trigger may not
  start answers `200` with a `failed` firing instead of `403`, and a playbook
  node that may not start its target fails its execution `FORBIDDEN`; the
  `PLAYBOOK_EXECUTOR_FORBIDDEN` error code is removed.

# [0.116.0](https://github.com/ttoss/soat/compare/v0.115.0...v0.116.0) (2026-11-17)

* fix(cli)!: soat listen verifies only the t=,v1= signature scheme (#1978) ([cee3eca](https://github.com/ttoss/soat/commit/cee3eca58be93519b1ace8470c1283027711d78e)), closes [#1978](https://github.com/ttoss/soat/issues/1978)
* feat(server)!: error hints render under the deployment's route prefix, take per-code overrides and are exported (#1974) ([5c6386c](https://github.com/ttoss/soat/commit/5c6386cd917be43978cb184c866cffdb60201158)), closes [#1974](https://github.com/ttoss/soat/issues/1974)

### Bug Fixes

* **conversations:** delete turn documents on every conversation delete ([#1976](https://github.com/ttoss/soat/issues/1976)) ([60ffa96](https://github.com/ttoss/soat/commit/60ffa965814aef81c550e1f804e52a12c15589ba))
* **exceptions:** count concurrent recurrences and answer each file's own write ([#1968](https://github.com/ttoss/soat/issues/1968)) ([03554f4](https://github.com/ttoss/soat/commit/03554f4ee960bc38ed86257b3d4bcbc3e3901b36))
* **formations:** a failed deploy restores the resources it updated ([#1980](https://github.com/ttoss/soat/issues/1980)) ([426f1e9](https://github.com/ttoss/soat/commit/426f1e9307a2a88ddeae27b1dc6073eb1089210b))
* **server:** a protocol answer that fails mid-read maps to its caller's error ([#1969](https://github.com/ttoss/soat/issues/1969)) ([10579a3](https://github.com/ttoss/soat/commit/10579a3e19aea8c02be9e271ef6dabc3ee783601))
* **server:** answer an unmatched /api route or method with the JSON error envelope ([#1972](https://github.com/ttoss/soat/issues/1972)) ([464f4fe](https://github.com/ttoss/soat/commit/464f4fe3dc9ebe6d6dfd785e2c76caa19e49a8b3))
* **usage:** bucket a provider's vendor-id events under its alias ([#1981](https://github.com/ttoss/soat/issues/1981)) ([b5ab1ea](https://github.com/ttoss/soat/commit/b5ab1ea5ed486737949e0630cf6bfc54d7166463))

### Features

* **server:** an admission refusal answers the service's own 4xx status and code ([#1970](https://github.com/ttoss/soat/issues/1970)) ([0ab48a7](https://github.com/ttoss/soat/commit/0ab48a733d35c1c7037a4884a31353b06d2f01c5))

### BREAKING CHANGES

* `SOAT_OMIT_ERROR_HINTS` omits only `hint`; set
  `SOAT_OMIT_ERROR_DOCS_URL` too to keep omitting `docs_url`.
* soat listen --json no longer emits signature_scheme, and a
  bare-body X-Soat-Signature is rejected with 401.

# [0.115.0](https://github.com/ttoss/soat/compare/v0.114.0...v0.115.0) (2026-11-16)

### Bug Fixes

* **postgresdb:** expire unfinished work that holds no stored authority ([#1959](https://github.com/ttoss/soat/issues/1959)) ([ae16dd6](https://github.com/ttoss/soat/commit/ae16dd6cca3f38ce08e8583ef32d5d283dd580d8))

### Features

* **server:** a registered type's writer carries actions keyed by a value ([#1960](https://github.com/ttoss/soat/issues/1960)) ([02e4022](https://github.com/ttoss/soat/commit/02e402271e318a10c61629dfd85486cd7ecfbe6a))
* **server:** refuse work acting for a revoked principal ([#1956](https://github.com/ttoss/soat/issues/1956)) ([65f643b](https://github.com/ttoss/soat/commit/65f643b7ded485f20a2f3c3cc7b6bdcd67891003))

# [0.114.0](https://github.com/ttoss/soat/compare/v0.113.0...v0.114.0) (2026-11-16)

### Bug Fixes

* **server:** ship source maps that match the bundle ([#1950](https://github.com/ttoss/soat/issues/1950)) ([dfc379c](https://github.com/ttoss/soat/commit/dfc379cbf2c973d4c3989fc0712a270f2a4bfcfc))

### Features

* **playbooks:** an input required on a condition ([#1945](https://github.com/ttoss/soat/issues/1945)) ([49d5cdb](https://github.com/ttoss/soat/commit/49d5cdb6752ea648e16820dd326eafb89a0da735))
* **server:** a deployment declares its builtin catalog ([#1954](https://github.com/ttoss/soat/issues/1954)) ([f95c33a](https://github.com/ttoss/soat/commit/f95c33a9657e8ab2ebcbc20be9bce0221641fb69))
* **server:** ask a registered admission service before a declared write ([#1952](https://github.com/ttoss/soat/issues/1952)) ([a4de63f](https://github.com/ttoss/soat/commit/a4de63fc5c820fb9e2143a434f85840821e91b8e))
* **server:** model aliases on an AI provider ([#1953](https://github.com/ttoss/soat/issues/1953)) ([7cc6265](https://github.com/ttoss/soat/commit/7cc6265e6a570e9730eedc8628f243f30101fb67))
* **server:** SOAT_OMIT_ERROR_HINTS leaves hint and docs_url out of every error ([#1951](https://github.com/ttoss/soat/issues/1951)) ([092ff31](https://github.com/ttoss/soat/commit/092ff310dddcb0db3635928f062b5296396b8cb4))

# [0.113.0](https://github.com/ttoss/soat/compare/v0.112.0...v0.113.0) (2026-11-16)

### Bug Fixes

* **iam:** one answer for work holding no authority; on-behalf-of generations keep their actor ([#1948](https://github.com/ttoss/soat/issues/1948))

### BREAKING CHANGES

* **iam:** work holding no authority (none stored, or naming a deleted user or key) answers 409 WORK_AUTHORITY_MISSING where in-process dispatch answered 401 and trigger firings 403; a run whose starting key or user was deleted records WORK_AUTHORITY_MISSING instead of TOOL_HTTP_ERROR.

# [0.112.0](https://github.com/ttoss/soat/compare/v0.111.0...v0.112.0) (2026-11-15)

* fix(evaluations)!: an eval run records its agent and definition; a promotion gate accepts only a run of the promoted agent (#1946) ([6c207da](https://github.com/ttoss/soat/commit/6c207dab3fc5c97da54f0680deff37dea692cb5e)), closes [#1946](https://github.com/ttoss/soat/issues/1946)
* feat(triggers)!: inbound trigger hook accepts only the timestamped signature (#1940) ([ac75c1d](https://github.com/ttoss/soat/commit/ac75c1d879eeec4cc31a34803b2dbe1ef8cb3989)), closes [#1940](https://github.com/ttoss/soat/issues/1940)
* feat(iam)!: one gate for every agent tool call; what the caller names is checked as the caller (#1936) ([33946f7](https://github.com/ttoss/soat/commit/33946f72736d36420ea5b6970a25e233eb2a197d)), closes [#1936](https://github.com/ttoss/soat/issues/1936)

### Bug Fixes

* **agents:** run_as agent tool assertions carry the agent's grant ([#1941](https://github.com/ttoss/soat/issues/1941)) ([587cd39](https://github.com/ttoss/soat/commit/587cd395b2485e3213673ed5650f9b090bc72810))
* **approvals:** key a held tool call on the identity it runs as ([#1939](https://github.com/ttoss/soat/issues/1939)) ([fb3c229](https://github.com/ttoss/soat/commit/fb3c2293b34d0944ae2e947032b7f8b638d7877d)), closes [#1922](https://github.com/ttoss/soat/issues/1922)

### Features

* **guardrails:** trusted_output on tools and runtime.generations.* provenance counters ([#1937](https://github.com/ttoss/soat/issues/1937)) ([3a6448d](https://github.com/ttoss/soat/commit/3a6448dd3d1ffb5c63fc142a5560d5f1ee79e0e3))

### BREAKING CHANGES

* a passing run recorded before agent_id existed satisfies
  no promotion gate; a release mid-rollout needs a fresh run.
* the inbound trigger hook refuses `X-Soat-Signature:
  sha256=<hex>` with `401`; sign `t=<unix>,v1=<hex(HMAC-SHA256(secret,
  "<t>.<body>"))>` instead.
* every agent tool call, `write_memory`, the stored knowledge search and an OAuth connection's use are checked under the turn's authority; what the caller names (a `document` or `tool_output` message, a `knowledge_config` override, a conversation turn's `agent_id`, a tools/call `actor_id`) is checked as the caller.

# [0.111.0](https://github.com/ttoss/soat/compare/v0.110.0...v0.111.0) (2026-11-14)

* feat(iam)!: tools and registered formation types hold their writer to what they perform (#1934) ([13853f5](https://github.com/ttoss/soat/commit/13853f50b80229d728d1b9e4b073ed2b5c071081)), closes [#1934](https://github.com/ttoss/soat/issues/1934)
* feat(iam)!: evals, deciders, ingestion and memory rules and playbooks run under their own policy_ids (#1928) ([bd62817](https://github.com/ttoss/soat/commit/bd6281777a1fecadb4535ad903f641e577230069)), closes [#1928](https://github.com/ttoss/soat/issues/1928)
* feat(iam)!: a resume only narrows a generation's authority (#1926) ([3b69f41](https://github.com/ttoss/soat/commit/3b69f4137e3ab2a418d2e342443df953aab70d13)), closes [#1926](https://github.com/ttoss/soat/issues/1926)

### Bug Fixes

* **approvals:** refuse an invalid edit of a held native tool call ([#1932](https://github.com/ttoss/soat/issues/1932)) ([24840a4](https://github.com/ttoss/soat/commit/24840a4345a5c91413b52c920f8871f030b3e45b))
* **server:** keep idle connections open past the load balancer idle timeout ([#1935](https://github.com/ttoss/soat/issues/1935)) ([3ac0e39](https://github.com/ttoss/soat/commit/3ac0e39f946601608814bedc7c55bab711af1327))

### Features

* **iam:** content-bound tag keys, iam:RequestTag and memory write events ([#1933](https://github.com/ttoss/soat/issues/1933)) ([6845413](https://github.com/ttoss/soat/commit/68454138af5d7ad69e1a00a231da4a83791a053b)), closes [#1913](https://github.com/ttoss/soat/issues/1913)
* **projects:** agent_policy_ids caps every agent turn in a project ([#1931](https://github.com/ttoss/soat/issues/1931)) ([69fb66a](https://github.com/ttoss/soat/commit/69fb66aec56c568107bd4e0e684235d22b241a64)), closes [#1914](https://github.com/ttoss/soat/issues/1914)
* **tools:** pin mcp tool definitions and withhold an action that drifts ([#1930](https://github.com/ttoss/soat/issues/1930)) ([9d3667b](https://github.com/ttoss/soat/commit/9d3667b3687e756dca357fcf59b7091da5aa1d00)), closes [#1915](https://github.com/ttoss/soat/issues/1915)
* **usage:** meter native write_memory calls as tool_execution events ([#1929](https://github.com/ttoss/soat/issues/1929)) ([1adf714](https://github.com/ttoss/soat/commit/1adf71482470eabb7cb45bc838db121cfb7cef36)), closes [#1921](https://github.com/ttoss/soat/issues/1921)

### BREAKING CHANGES

* a tool's writer holds each action calling it performs; a registered formation type declares `writer` (required).
* evals, deciders, ingestion rules, memory rules and playbooks require non-empty `policy_ids` and their work runs under them; a start the grant does not allow is `403 ACTION_NOT_HELD`; playbook versions drop their author.
* a `tool-outputs` resume needs `generations:ResumeGeneration` on the generation and runs under its stored authority held to the submitter's; a task resume and a manual trigger fire narrow the same way.

# [0.110.0](https://github.com/ttoss/soat/compare/v0.109.0...v0.110.0) (2026-11-14)

* feat(iam)!: durable work stores its authority and refuses with none (#1920) ([d46395e](https://github.com/ttoss/soat/commit/d46395eea9d9f51ddf0616c396a64dad2a829f03)), closes [#1920](https://github.com/ttoss/soat/issues/1920)
* fix(agents)!: gate write_memory through the guardrail gate (#1909) ([12cda30](https://github.com/ttoss/soat/commit/12cda30047eaba5694d8df9400b0f851162bce6a)), closes [#1909](https://github.com/ttoss/soat/issues/1909)
* feat(agents)!: agents declare run_as; as agent, policy_ids is its own grant (#1919) ([a5c754a](https://github.com/ttoss/soat/commit/a5c754a264f008ffb37da9bbf938923418a3ed27)), closes [#1919](https://github.com/ttoss/soat/issues/1919)

### BREAKING CHANGES

* trigger and run tokens, SOAT_TRIGGER_TOKEN_TTL,
  SOAT_RUN_TOKEN_TTL and TRIGGER_CREATOR_UNAVAILABLE are removed; a firing
  acts as its trigger and survives its creator; OAuth- and trigger-started
  work keeps its identity; work stored before this change runs no tool.
* project- and agent-scope guardrails gate `write_memory`; a held call files an approval with `tool_id` `native:write_memory`, and editing it needs the memory-write actions on the store.
* agents declare `run_as`; under `agent`, `policy_ids` is the agent's own grant. The API key error meta `boundary_policy_ids` is `key_policy_ids`.

# [0.109.0](https://github.com/ttoss/soat/compare/v0.108.0...v0.109.0) (2026-11-13)

* feat(iam)!: authority is grant ∩ caps, each absent value stated (#1908) ([93a8a91](https://github.com/ttoss/soat/commit/93a8a9142cdc39b8828bc070c3e0342eca100a5e)), closes [#1908](https://github.com/ttoss/soat/issues/1908)
* feat(iam)!: one builder for every authorization denial, relayed by every forwarder (#1901) ([48bed07](https://github.com/ttoss/soat/commit/48bed073abadae62b492f8a755e5dc97516d82ce)), closes [#1901](https://github.com/ttoss/soat/issues/1901)
* feat(memories)!: actor ownership for memories, one mechanism shared with playbook cases (#1897) ([687c257](https://github.com/ttoss/soat/commit/687c257c02e96b74b71e58763417d3a01e84cc84)), closes [#1897](https://github.com/ttoss/soat/issues/1897)

### Bug Fixes

* **agents:** a denial thrown inside an agent's tool reaches the model with its meta ([#1907](https://github.com/ttoss/soat/issues/1907)) ([c405e26](https://github.com/ttoss/soat/commit/c405e2645c2ba8d4c3ae7402ed226c380a464338))
* **documents:** ingestion-callback 401 hint names the callback token ([#1904](https://github.com/ttoss/soat/issues/1904)) ([bc053d9](https://github.com/ttoss/soat/commit/bc053d9c423d186b63c164707ea3b0b7539e5930))
* **iam:** an agent policy denial names the agent's id ([#1906](https://github.com/ttoss/soat/issues/1906)) ([e6ad66b](https://github.com/ttoss/soat/commit/e6ad66b66d2c2559d9b784e7361d1b7c2d91cb4f))
* **iam:** match glob project segments in project-less lists and refusals ([#1894](https://github.com/ttoss/soat/issues/1894)) ([efac807](https://github.com/ttoss/soat/commit/efac80772bfc79ffba2b910c0d900deeefc70043))
* **iam:** work a capped On-Behalf-Of callback starts keeps its cap ([#1896](https://github.com/ttoss/soat/issues/1896)) ([9984400](https://github.com/ttoss/soat/commit/9984400f1a3f431de581848950f7f5e61de7a8d9))
* **server:** a narrowed credential's denial names the set that refused it ([#1903](https://github.com/ttoss/soat/issues/1903)) ([ba90682](https://github.com/ttoss/soat/commit/ba9068262c061c81b6d233b69fce1e612940185d))
* **server:** read json logic vars through the iterator-aware walk ([#1900](https://github.com/ttoss/soat/issues/1900)) ([cb8e62b](https://github.com/ttoss/soat/commit/cb8e62b397bcad58363abfaf263b9753ff74c5e1))

### Features

* **iam:** admit On-Behalf-Of on an IAM token its project's key issued ([#1905](https://github.com/ttoss/soat/issues/1905)) ([6588eb9](https://github.com/ttoss/soat/commit/6588eb9e97183d59ed50806609f9db33da27d4ec))
* **iam:** iam/check answers any built-in action on its module's resource types ([#1899](https://github.com/ttoss/soat/issues/1899)) ([04ea145](https://github.com/ttoss/soat/commit/04ea14503b1e1092c001695bc8813196e5dfe78b))
* **orchestrations:** item_tool_context gives each loop child its own tool_context keys ([#1898](https://github.com/ttoss/soat/issues/1898)) ([3f99ddc](https://github.com/ttoss/soat/commit/3f99ddcb481ac86e25f577b5ab873876fd935f4f))
* **server:** publish each operation's iam srn type as x-iam-resource-type ([#1902](https://github.com/ttoss/soat/issues/1902)) ([6c02bce](https://github.com/ttoss/soat/commit/6c02bce0d3bd1f18f6beb9aa235cfd774df7d4e6))

### BREAKING CHANGES

* an agent policy refusal tool result is
  { error: { code, message, meta } }; a relayed upstream denial answers
  403 FORBIDDEN instead of TOOL_HTTP_ERROR / MCP_TOOL_ERROR; a project
  price row naming another project's resource is 400 VALIDATION_FAILED.
* API_KEY_SCOPED_TOKEN is CREDENTIAL_NARROWED and also refuses
  a key write under On-Behalf-Of and an OAuth consent from a narrowed
  credential; an admin's pinned or capped key is held to its pin and policies;
  a policy a user or key names cannot be deleted.
* a memory belongs to the actor it is written for; listing, by-id routes, knowledge search, export and the store ledger narrow to `actor_id`.

# [0.108.0](https://github.com/ttoss/soat/compare/v0.107.0...v0.108.0) (2026-11-12)

* feat(tools)!: cap every tool callback by the authority sealed in its assertion (#1888) ([73b9004](https://github.com/ttoss/soat/commit/73b90041e088fced4480e126d0767be052ed3b23)), closes [#1888](https://github.com/ttoss/soat/issues/1888)
* feat(iam)!: deciders, evals, guardrails, ingestion rules, memory rules and playbook versions go through the writer rule (#1892) ([fd4396c](https://github.com/ttoss/soat/commit/fd4396c73d7567aa8c2e8d0850991f1f99b0603d)), closes [#1892](https://github.com/ttoss/soat/issues/1892)
* feat(iam)!: one writer rule for every resource that acts later, edits included (#1890) ([c72a570](https://github.com/ttoss/soat/commit/c72a57013b2f6f7b86ce76f7ff883793e7f50367)), closes [#1890](https://github.com/ttoss/soat/issues/1890)
* feat(iam)!: each JWT kind states its typ; a verifier accepts only its own (#1889) ([19a8bc8](https://github.com/ttoss/soat/commit/19a8bc84e6b643f720e864cba8a41504153d7816)), closes [#1889](https://github.com/ttoss/soat/issues/1889)

### Bug Fixes

* **agents:** read a generation's knowledge_config override as the caller ([#1884](https://github.com/ttoss/soat/issues/1884)) ([82422d1](https://github.com/ttoss/soat/commit/82422d12df38c3c5e02b301fb2748df7bc9ba545))
* **agents:** scope a turn's knowledge to the agent's project ([#1887](https://github.com/ttoss/soat/issues/1887)) ([ad4e1dc](https://github.com/ttoss/soat/commit/ad4e1dc68e172bb5c6ba0e494947e9369947fdc4))

### Features

* **formations:** a registered type's handler receives the deployer's authority ([#1891](https://github.com/ttoss/soat/issues/1891)) ([d6710fe](https://github.com/ttoss/soat/commit/d6710feaa8cad8fba16a92ff9be25b3573fede0b))
* **iam:** issue short-lived IAM tokens bounded by a policy ([#1886](https://github.com/ttoss/soat/issues/1886)) ([9b2df4a](https://github.com/ttoss/soat/commit/9b2df4a22f4d59c26d484e1c9ca45f9407a2a066))

### BREAKING CHANGES

* an On-Behalf-Of assertion with no readable `ath` is 400 ON_BEHALF_OF_INVALID (reason bound); every callback is capped by the credential the call was made on, including direct calls and generations that record no caller.
* deciders, evals, guardrails, ingestion rules, memory rules and playbook versions ask the writer rule on create, every update, version restore and formation apply; a playbook definition write refused for an executor is `403 ACTION_NOT_HELD`.
* whoever creates or edits an agent, trigger, webhook, user, API key, orchestration or share must hold the policies it carries, the targets it starts and the secrets it sends.
* login, OAuth, trigger and run tokens issued before this change carry no `typ` and are refused (`401`); sign in again.

# [0.107.0](https://github.com/ttoss/soat/compare/v0.106.1...v0.107.0) (2026-11-12)

* fix(iam)!: every list answers an empty page to a caller permitted in no project (#1880) ([9da0cb2](https://github.com/ttoss/soat/commit/9da0cb2a3a43f91d3c6189fbd4b00c505e9dd3c6)), closes [#1880](https://github.com/ttoss/soat/issues/1880)
* feat(tools)!: a missing actor oauth connection answers 409 OAUTH_CONNECTION_REQUIRED (#1879) ([76676a5](https://github.com/ttoss/soat/commit/76676a55566e204549e111b7d446765c6759c26a)), closes [#1879](https://github.com/ttoss/soat/issues/1879)

### Bug Fixes

* **agents:** refuse an active tool id the agent does not bind ([#1876](https://github.com/ttoss/soat/issues/1876)) ([5d7dded](https://github.com/ttoss/soat/commit/5d7dded84e5eebb40da052e5b58f65b77019462a))
* **agents:** word an agent policy refusal by its policy_ids ([#1878](https://github.com/ttoss/soat/issues/1878)) ([087b8b4](https://github.com/ttoss/soat/commit/087b8b410f00fe2c87a16a8766a73fc5e188351f))
* **formations:** accept intrinsics in a tool's execute.auth at validate time ([#1874](https://github.com/ttoss/soat/issues/1874)) ([414ee0f](https://github.com/ttoss/soat/commit/414ee0f2f17b0db949ff76671771ad13641f1433))
* **guardrails:** read an iterator's element vars in its own scope ([#1881](https://github.com/ttoss/soat/issues/1881)) ([8ad6b60](https://github.com/ttoss/soat/commit/8ad6b60f491ec17a2ffd3f46a20c9645a50c6c33))
* **policies:** answer 404 for an unknown policy id, not 403 ([#1875](https://github.com/ttoss/soat/issues/1875)) ([703a923](https://github.com/ttoss/soat/commit/703a9232faa61c69dffb5ab3142aeef0f93b6c5b))

### Features

* **formations:** oauth_client as a formation resource type ([#1877](https://github.com/ttoss/soat/issues/1877)) ([eaddfee](https://github.com/ttoss/soat/commit/eaddfee81e1226b4d4f8034b04b03270208dcaef))
* **tools:** refuse a call whose input fails the tool's parameters ([#1882](https://github.com/ttoss/soat/issues/1882)) ([ca3d942](https://github.com/ttoss/soat/commit/ca3d9426c38b16ca97447eed747c6f2f49467dd6))

### BREAKING CHANGES

* callers branching on 502 TOOL_AUTH_FAILED with
  meta.reason oauth_connection_required now get 409
  OAUTH_CONNECTION_REQUIRED, without meta.reason.
* these routes answer 200 (receipt 404) instead of 403 to a caller whose policies grant the action in no project.

## [0.106.1](https://github.com/ttoss/soat/compare/v0.106.0...v0.106.1) (2026-11-11)

### Bug Fixes

* **formations:** a policy resource is a project policy of the formation's project ([#1871](https://github.com/ttoss/soat/issues/1871)) ([3fcc66d](https://github.com/ttoss/soat/commit/3fcc66d0d46e83b882b2da37a3623fab5b8d2871))
* **server:** apply tags on patch /actors/{actor_id} ([#1870](https://github.com/ttoss/soat/issues/1870)) ([086eb79](https://github.com/ttoss/soat/commit/086eb7947416edb9934197584100921fd6b54f91))
* **server:** keep the oauth reconnect message free of a route path ([#1872](https://github.com/ttoss/soat/issues/1872)) ([1969839](https://github.com/ttoss/soat/commit/1969839c13f5ca1482d2ccfe2617de901a591fbd))

# [0.106.0](https://github.com/ttoss/soat/compare/v0.105.0...v0.106.0) (2026-11-11)

* feat(iam)!: policy condition keys use the iam: namespace (#1862) ([1e42582](https://github.com/ttoss/soat/commit/1e425825fcbbe3f38af72b3ec2393fc504f5658b)), closes [#1862](https://github.com/ttoss/soat/issues/1862)

### Bug Fixes

* **iam:** check edits to policies api keys and users carry ([#1866](https://github.com/ttoss/soat/issues/1866)) ([beeb42c](https://github.com/ttoss/soat/commit/beeb42c25acda6e5597551d7005d77cab7cd3e28))

### Features

* **iam:** add POST /api/v1/iam/check and deployment-registered iam actions ([#1863](https://github.com/ttoss/soat/issues/1863)) ([8c00cea](https://github.com/ttoss/soat/commit/8c00cea4f389c36671a779ac2652b9610262e5c4))
* **tools:** call a tool for an actor with actor_id ([#1864](https://github.com/ttoss/soat/issues/1864)) ([df2e97a](https://github.com/ttoss/soat/commit/df2e97a10417c0df83d8f4f31afd65ceffa74731))

### BREAKING CHANGES

* policy condition keys and variables are `iam:ResourceType`, `iam:ResourceTag/<tag>` and `${iam:ActorId}`; a migration rewrites stored policy documents and formation templates.

# [0.105.0](https://github.com/ttoss/soat/compare/v0.104.0...v0.105.0) (2026-11-10)

* feat(iam)!: on-behalf-of requests run as the key capped by the generation's identity (#1857) ([3ea4497](https://github.com/ttoss/soat/commit/3ea4497f5e631c29246c70e8c9ae2bd90b488da2)), closes [#1857](https://github.com/ttoss/soat/issues/1857)

### Bug Fixes

* **server:** session and conversation turns record the caller as acted_as ([#1858](https://github.com/ttoss/soat/issues/1858)) ([950bb82](https://github.com/ttoss/soat/commit/950bb82a7ceb502511d6b2ffb6ab585ea89c91ab))
* **tutorials:** bound the formations tutorial runs under the client timeout ([#1859](https://github.com/ttoss/soat/issues/1859)) ([14caebf](https://github.com/ttoss/soat/commit/14caebf29dc45ed9616cfe1958a81df6599d13d3))

### Features

* **iam:** project-scoped policies with project_id ([#1860](https://github.com/ttoss/soat/issues/1860)) ([c020649](https://github.com/ttoss/soat/commit/c020649025e4a9707e6f5e5c99192b0af3bfc989))

### BREAKING CHANGES

* a callback that passed on the key's grant is now refused where the generation's identity denies.

# [0.104.0](https://github.com/ttoss/soat/compare/v0.103.0...v0.104.0) (2026-11-10)

* feat(webhooks)!: webhooks take policy_ids and share the event trigger filter (#1855) ([9b5014e](https://github.com/ttoss/soat/commit/9b5014ecc9ab0dbeec0ceace84261f146f454885)), closes [#1855](https://github.com/ttoss/soat/issues/1855)
* feat(triggers)!: triggers act under their own policy_ids; event filter by events, event_resources and event_data (#1852) ([aedc756](https://github.com/ttoss/soat/commit/aedc756c731f6b322f9be3980197bb5a08acec02)), closes [#1852](https://github.com/ttoss/soat/issues/1852)

### Bug Fixes

* **server:** an admin list without project_id spans every project ([#1853](https://github.com/ttoss/soat/issues/1853)) ([102bb5f](https://github.com/ttoss/soat/commit/102bb5fce5f4aa455d4b74cdf775de7acebafcc9))
* **server:** run session turns' builtin calls as the request's caller ([#1849](https://github.com/ttoss/soat/issues/1849)) ([d476949](https://github.com/ttoss/soat/commit/d476949cc93e02d731285b717f7894ad1bd97fa5))

### Features

* **generations:** record acted_as, the principal a segment's tool calls ran as ([#1850](https://github.com/ttoss/soat/issues/1850)) ([81c2104](https://github.com/ttoss/soat/commit/81c2104f11a35799a4bdabde00e8a98bc4c15c08))
* **oauth-connections:** per-actor OAuth connections and http tool auth oauth_connection ([#1851](https://github.com/ttoss/soat/issues/1851)) ([122be98](https://github.com/ttoss/soat/commit/122be98205372c99193454c79b51e6ce0a7666fc))
* **server:** grant check when attaching or editing a trigger's policy ([#1847](https://github.com/ttoss/soat/issues/1847)) ([c9c16d4](https://github.com/ttoss/soat/commit/c9c16d4bc62922ed231e00a531fa145f8cd28a4d))

### BREAKING CHANGES

* triggers take policy_ids (required) in place of policy_id,
  and read back events in place of event_pattern.
* webhooks take policy_ids (required) in place of
  policy_id, and every existing webhook receives nothing until a caller
  attaches policy_ids.

# [0.103.0](https://github.com/ttoss/soat/compare/v0.102.1...v0.103.0) (2026-11-09)

### Features

* **server:** collections module — keyed JSON items without embeddings ([#1844](https://github.com/ttoss/soat/issues/1844)) ([4e10186](https://github.com/ttoss/soat/commit/4e101863fe401732124487620304b017348b2d35))

## [0.102.1](https://github.com/ttoss/soat/compare/v0.102.0...v0.102.1) (2026-11-09)

### Bug Fixes

* **files:** answer 400 for a `..` segment in a prefix or filename ([#1840](https://github.com/ttoss/soat/issues/1840)) ([4d5e646](https://github.com/ttoss/soat/commit/4d5e6462a1e44716563d80f7d1f646de6f7bd11b))

# [0.102.0](https://github.com/ttoss/soat/compare/v0.101.1...v0.102.0) (2026-11-04)

### Bug Fixes

* **files:** answer 400 for a file key that climbs above the root ([#1832](https://github.com/ttoss/soat/issues/1832)) ([e4eefef](https://github.com/ttoss/soat/commit/e4eefefdaa46828d6f3690c46819902df3b1659a))
* **memories:** order a memory's assertions within one millisecond ([#1834](https://github.com/ttoss/soat/issues/1834)) ([2c08114](https://github.com/ttoss/soat/commit/2c0811467ce67bfe76e21ff349cb8aef27ee3b0b))
* **tutorials:** bound the multi-agent sonnet run under the client timeout ([#1837](https://github.com/ttoss/soat/issues/1837)) ([e18496b](https://github.com/ttoss/soat/commit/e18496ba3327878302f1b7beaeca4642b20d0ae7))

### Features

* **documents:** pin writes and by-id routes to a path_prefix, memories to a memory_store_id ([#1831](https://github.com/ttoss/soat/issues/1831)) ([4ba2cfc](https://github.com/ttoss/soat/commit/4ba2cfcfe29f48f506a9403935212252a2361e88))
* **tools:** list an mcp tool's actions with their input schemas ([#1829](https://github.com/ttoss/soat/issues/1829)) ([d4cd29c](https://github.com/ttoss/soat/commit/d4cd29ce097cce22f9f9eeaeb534b7471c09aee9))

### Reverts

* release v0.102.0, unpublished after a red tutorials job ([#1838](https://github.com/ttoss/soat/issues/1838)) ([a25f962](https://github.com/ttoss/soat/commit/a25f96256ee2ea1b1524b7ab4c4d5d667d645068)), closes [#1837](https://github.com/ttoss/soat/issues/1837)

## [0.101.1](https://github.com/ttoss/soat/compare/v0.101.0...v0.101.1) (2026-11-01)

### Bug Fixes

* **agents:** model-facing schemas keep their key order ([#1825](https://github.com/ttoss/soat/issues/1825)) ([276a31d](https://github.com/ttoss/soat/commit/276a31dafdde2ef2e8bb2449a0cd034a0d40a2e8))
* **postgresdb:** payload and record columns keep the key order they are written in ([#1824](https://github.com/ttoss/soat/issues/1824)) ([6c91c9b](https://github.com/ttoss/soat/commit/6c91c9b6ca9288453789ae6dd090fd13fd9cd0f1))
* **postgresdb:** resource definitions and their versions keep key order ([#1826](https://github.com/ttoss/soat/issues/1826)) ([9aa2856](https://github.com/ttoss/soat/commit/9aa2856f16fd3c98c190b9f50080cadfab32ffaf))
* **tools:** every authoring caller that runs a tool asks the server-side chokepoint ([#1827](https://github.com/ttoss/soat/issues/1827)) ([529ccf2](https://github.com/ttoss/soat/commit/529ccf28fa966d71f142b6b25bf94e4767edc2f5))
* **tools:** one chokepoint for which tools a server-side caller can run ([#1823](https://github.com/ttoss/soat/issues/1823)) ([30edc38](https://github.com/ttoss/soat/commit/30edc38c6af6676718d9285388a56cbebdb22155))

# [0.101.0](https://github.com/ttoss/soat/compare/v0.100.0...v0.101.0) (2026-11-01)

* fix(secrets)!: require secrets:UseSecret on every write that sends a secret outward (#1817) ([76a7ff7](https://github.com/ttoss/soat/commit/76a7ff716f010a0ca1ec210c756f7b97a2e127cc)), closes [#1817](https://github.com/ttoss/soat/issues/1817)

### Bug Fixes

* **iam:** apply row-level policy filter to entity lists without project_id ([#1786](https://github.com/ttoss/soat/issues/1786)) ([35161c7](https://github.com/ttoss/soat/commit/35161c781fafc4e085f6154e004220d07f0c394c))
* **orchestrations:** a parked loop or sub_orchestration child parks its parent ([#1820](https://github.com/ttoss/soat/issues/1820)) ([3d74cf0](https://github.com/ttoss/soat/commit/3d74cf07b3bcc903cff4d74a552cd26e4bcf45cf))
* **projects:** only priced usage events block a project delete ([#1818](https://github.com/ttoss/soat/issues/1818)) ([d9d6f0e](https://github.com/ttoss/soat/commit/d9d6f0ee5affaf545618c8c96e01f07950484f94))
* **shares:** list orchestrations and playbooks pinned by unfinished runs and cases ([#1811](https://github.com/ttoss/soat/issues/1811)) ([2f6c904](https://github.com/ttoss/soat/commit/2f6c9043eaa18ee8a76830947538dc8ca47e8464))
* **website:** skip blank lines between a single-client marker and its fence ([#1799](https://github.com/ttoss/soat/issues/1799)) ([c203d31](https://github.com/ttoss/soat/commit/c203d31638d551f95df5631ac6b6555572d8e28d))

### BREAKING CHANGES

* a policy granting agents:CreateAgent/UpdateAgent, triggers:CreateTrigger/UpdateTrigger or ai-providers:CreateAiProvider/UpdateAiProvider without secrets:UseSecret can no longer write an inline agent tool or a trigger tool_context that references a secret, retarget a trigger whose tool_context does, or link a secret to a provider with a base_url; such writes answer 403 FORBIDDEN with meta.secret_ids. Existing records keep running.

# [0.100.0](https://github.com/ttoss/soat/compare/v0.99.3...v0.100.0) (2026-11-01)

* fix(ai-providers)!: refuse config.apiKey; the credential is secret_id only (#1809) ([2558483](https://github.com/ttoss/soat/commit/2558483c66ceb7837b7eac4b65d9f5143a7f8d61)), closes [#1809](https://github.com/ttoss/soat/issues/1809)

### Bug Fixes

* **api-keys:** refuse key writes from project-scoped tokens ([#1806](https://github.com/ttoss/soat/issues/1806)) ([7353fd5](https://github.com/ttoss/soat/commit/7353fd5519f37df3106ab5e3ba709a7ac29fb04a))
* **playbooks:** refuse a client tool as an executor or a transformation's tool ([#1812](https://github.com/ttoss/soat/issues/1812)) ([d175873](https://github.com/ttoss/soat/commit/d175873abf9b9abd58b03bb02e17aecc169339a9))
* **playbooks:** refuse a self-write from a resumed nested child run ([#1804](https://github.com/ttoss/soat/issues/1804)) ([5cf578f](https://github.com/ttoss/soat/commit/5cf578f6abc06255b7a02189b3e303c06f935c3e))
* **playbooks:** refuse an mcp tool as a transformation's tool ([#1805](https://github.com/ttoss/soat/issues/1805)) ([30b00e8](https://github.com/ttoss/soat/commit/30b00e868addc8594c52b4d244338a0fb2695ffa))
* **projects:** a deleted formation does not block deleting its project ([#1814](https://github.com/ttoss/soat/issues/1814)) ([326f598](https://github.com/ttoss/soat/commit/326f59880f8ac4aafd02cd8bfce80df34545010a))
* **quotas:** check storage and spend caps on content edits ([#1813](https://github.com/ttoss/soat/issues/1813)) ([65695a7](https://github.com/ttoss/soat/commit/65695a7748706803d6c0d6e1d9292b661acf4721))
* **quotas:** refuse embedding spend over a project cost or token quota ([#1807](https://github.com/ttoss/soat/issues/1807)) ([26a1ca7](https://github.com/ttoss/soat/commit/26a1ca72150113f0d8c3cec8fbc8c733d80c61dc))

### Features

* **projects:** grant PATCH /projects/:id by project-scoped policy ([#1808](https://github.com/ttoss/soat/issues/1808)) ([7ed750a](https://github.com/ttoss/soat/commit/7ed750aa7cd64fe6dde94ecc03859c1b586a56f2))

### BREAKING CHANGES

* an AI provider's config.apiKey is refused with 400 VALIDATION_FAILED (meta.field config.apiKey) on create, update and formation ai_provider resources; store the key in a secret and link it with secret_id. A stored bedrock or vertex record carrying one answers 400 AI_PROVIDER_MISCONFIGURED at generation and model listing.

## [0.99.3](https://github.com/ttoss/soat/compare/v0.99.2...v0.99.3) (2026-11-01)

### Bug Fixes

* **policies:** refuse deleting a policy a trigger names with 409 ([#1796](https://github.com/ttoss/soat/issues/1796)) ([afede61](https://github.com/ttoss/soat/commit/afede614242fb8ca43d0aec8268982d9711002b6))
* **server:** read mcp, model listing, gcp token and formation handler answers within a cap ([#1795](https://github.com/ttoss/soat/issues/1795)) ([0778e0f](https://github.com/ttoss/soat/commit/0778e0f0451b75aa7f57ac37a147e55fe2c54ab7))
* **shares:** list references through served versions, guardrail context tools and tool presets ([#1801](https://github.com/ttoss/soat/issues/1801)) ([8ba2aa3](https://github.com/ttoss/soat/commit/8ba2aa39e043619bc521a539128286dc73c76caa))
* **tools:** drop secret-bearing mcp headers on a cross-origin redirect ([#1791](https://github.com/ttoss/soat/issues/1791)) ([61f2de9](https://github.com/ttoss/soat/commit/61f2de9d802a5fad06947587b4e71f263018e230))
* **tools:** drop the sigv4 session token on a cross-origin redirect ([#1794](https://github.com/ttoss/soat/issues/1794)) ([222b80e](https://github.com/ttoss/soat/commit/222b80ed7c75fd83775fd6dd01cf815adaaad146))
* **tools:** name an mcp tool's authored url in its errors and logs ([#1793](https://github.com/ttoss/soat/issues/1793)) ([bd2437e](https://github.com/ttoss/soat/commit/bd2437ed9c264d46d71da0946bb9152944ba2202))

## [0.99.2](https://github.com/ttoss/soat/compare/v0.99.1...v0.99.2) (2026-11-01)

### Bug Fixes

* **agents:** offer an action two tool bindings share once per binding ([#1783](https://github.com/ttoss/soat/issues/1783)) ([75001eb](https://github.com/ttoss/soat/commit/75001ebe3bafdbb7cbcbb8cb6fd305568e04ec71))
* **agents:** resume a shared agent's paused turn through tool-outputs ([#1785](https://github.com/ttoss/soat/issues/1785)) ([8f9cc5e](https://github.com/ttoss/soat/commit/8f9cc5e8e089d3df94606eea7ff18705dfd924df))
* **iam:** policy compiler matches the srn resource type ([#1787](https://github.com/ttoss/soat/issues/1787)) ([ea23fd8](https://github.com/ttoss/soat/commit/ea23fd8ef1a4df459cd801ff904f251577e01051))
* **tools:** hold a pipeline's builtin steps to the calling agent's boundary ([#1788](https://github.com/ttoss/soat/issues/1788)) ([90f36aa](https://github.com/ttoss/soat/commit/90f36aa8e4154790a6273f418093231680a44a5e))

## [0.99.1](https://github.com/ttoss/soat/compare/v0.99.0...v0.99.1) (2026-10-31)

### Bug Fixes

* **playbooks:** recover an interrupted agent execution as interrupted ([#1782](https://github.com/ttoss/soat/issues/1782)) ([33720c6](https://github.com/ttoss/soat/commit/33720c6a2909334acadcea00b7272eb0d72dc6b6))
* **playbooks:** refuse an mcp tool executor whose action a run could not call ([#1781](https://github.com/ttoss/soat/issues/1781)) ([a4b530b](https://github.com/ttoss/soat/commit/a4b530bc51d17385b70ad66fe35efd0daaa9d387))

# [0.99.0](https://github.com/ttoss/soat/compare/v0.98.0...v0.99.0) (2026-10-29)

### Bug Fixes

* **usage:** drop a deleted project's request counter instead of retrying it ([#1774](https://github.com/ttoss/soat/issues/1774)) ([8e7164d](https://github.com/ttoss/soat/commit/8e7164dbaf0427b499e9c16ea2612cc58b4c16df))

### Features

* **ai-providers:** sign a credential-less anthropic record through workload identity federation ([#1775](https://github.com/ttoss/soat/issues/1775)) ([34cb59a](https://github.com/ttoss/soat/commit/34cb59a52426f8cbc2155c81203ed7a1f07a6a77))

# [0.98.0](https://github.com/ttoss/soat/compare/v0.97.0...v0.98.0) (2026-10-28)

* fix(tools)!: require secrets:UseSecret to write a tool that references a secret (#1772) ([7624b24](https://github.com/ttoss/soat/commit/7624b24271cd35bb46c53426668fc09f2b3aad13)), closes [#1772](https://github.com/ttoss/soat/issues/1772)

### BREAKING CHANGES

* a policy granting tools:CreateTool or tools:UpdateTool without secrets:UseSecret can no longer write a tool that references a secret; such writes answer 403 FORBIDDEN with meta.secret_ids. Existing tools keep running.

# [0.97.0](https://github.com/ttoss/soat/compare/v0.96.1...v0.97.0) (2026-10-27)

### Bug Fixes

* **agents:** run a paused generation's tools on the submitter's credential ([#1750](https://github.com/ttoss/soat/issues/1750)) ([9ba4218](https://github.com/ttoss/soat/commit/9ba421819cb1f375a9fcc1ca268e55f8819d2a86))
* **ai-providers:** mask config.apiKey on every read surface ([#1755](https://github.com/ttoss/soat/issues/1755)) ([362ce40](https://github.com/ttoss/soat/commit/362ce407f1b5dc6056aaf559c134a2a636becab3))
* **approvals:** hold approved builtin calls to the agent boundary and resolve atomically ([#1756](https://github.com/ttoss/soat/issues/1756)) ([67095dc](https://github.com/ttoss/soat/commit/67095dc2d130c4b2aaad27d8ebaf997c943593f1))
* **formations:** bound an api_key resource by the deploying key's policy_ids ([#1758](https://github.com/ttoss/soat/issues/1758)) ([71e32fe](https://github.com/ttoss/soat/commit/71e32fe40f96c9a5df66744a166181095bd06e6c))
* **iam:** apply row-level policy filter to lists and search without project_id ([#1757](https://github.com/ttoss/soat/issues/1757)) ([3f2b89a](https://github.com/ttoss/soat/commit/3f2b89a98e46c49e3d25688e4274cde1b3e805b3))
* **iam:** gate admin routes on the credential, not only the role ([#1746](https://github.com/ttoss/soat/issues/1746)) ([6b8a7af](https://github.com/ttoss/soat/commit/6b8a7af8441089a875c6dc23eab11809c1bb2a1a))
* **iam:** list filters intersect credential and owner policies ([#1754](https://github.com/ttoss/soat/issues/1754)) ([0ebe90d](https://github.com/ttoss/soat/commit/0ebe90d9337305f15325c085705b5b1c79fb9733))
* **iam:** read policy sets carry policysets from getpolicies ([#1767](https://github.com/ttoss/soat/issues/1767)) ([4ac804b](https://github.com/ttoss/soat/commit/4ac804bdb596924512665bdc1040a9d4270189cd))
* **orchestrations:** record no principal for oauth- or trigger-started runs and task dispatches ([#1749](https://github.com/ttoss/soat/issues/1749)) ([d936c78](https://github.com/ttoss/soat/commit/d936c783b08c118c2b023681432fe2539a2fe41e))
* **quotas:** check token and cost quotas before every model call ([#1753](https://github.com/ttoss/soat/issues/1753)) ([d92517b](https://github.com/ttoss/soat/commit/d92517b10141f14f0077a3cbcad2d9dfdc684475))
* **server:** a run-as token whose key or trigger is gone authorizes nothing ([#1766](https://github.com/ttoss/soat/issues/1766)) ([8e9dc0d](https://github.com/ttoss/soat/commit/8e9dc0d41b7bc418f4727a70607b4fd37a85223c))
* **server:** check the egress address again at connect ([#1752](https://github.com/ttoss/soat/issues/1752)) ([1b4797e](https://github.com/ttoss/soat/commit/1b4797e96b89ec5499e295496f6b230d209b63b5))
* **server:** compare a dummy hash for an unknown login username ([#1769](https://github.com/ttoss/soat/issues/1769)) ([c80b886](https://github.com/ttoss/soat/commit/c80b886a8fcd984450a970d918f3328ff5239050))
* **server:** egress refusals name a url secret by its reference ([#1762](https://github.com/ttoss/soat/issues/1762)) ([aee1eaa](https://github.com/ttoss/soat/commit/aee1eaa788bd0679550d3f8aaaf15149b2b48726))
* **server:** refuse ipv4-compatible, 6to4 and local nat64 egress ([#1761](https://github.com/ttoss/soat/issues/1761)) ([c7b7c5c](https://github.com/ttoss/soat/commit/c7b7c5cc9ca5b7409257719d310300cabff72e45))
* **tools:** drop secret-bearing http tool headers on a cross-origin redirect ([#1760](https://github.com/ttoss/soat/issues/1760)) ([34d7fe8](https://github.com/ttoss/soat/commit/34d7fe828966f27f9acf5dee335d2703dd521019))
* **tools:** read http tool and webhook responses with a size cap ([#1763](https://github.com/ttoss/soat/issues/1763)) ([dcc8db0](https://github.com/ttoss/soat/commit/dcc8db05dc2ddc0d6429d65dc8f7c598ec71ca4e))
* **triggers:** inbound hook verifies a timestamped signature and refuses replays ([#1759](https://github.com/ttoss/soat/issues/1759)) ([ff3fed4](https://github.com/ttoss/soat/commit/ff3fed49ce0f2499f7aa1a9ea6c20af85bc5e16b))
* **triggers:** re-check target start when a caller shapes a firing ([#1751](https://github.com/ttoss/soat/issues/1751)) ([b5aef9e](https://github.com/ttoss/soat/commit/b5aef9ec1d8e0e5b5123cd53779b9cd5f62b3366))
* **users:** make first-admin bootstrap atomic ([#1770](https://github.com/ttoss/soat/issues/1770)) ([cb71221](https://github.com/ttoss/soat/commit/cb71221bc7fe50dc1ae638d6d695812b6ea74a02))

### Features

* **server:** every operation declares its x-iam-action ([#1765](https://github.com/ttoss/soat/issues/1765)) ([2b94f30](https://github.com/ttoss/soat/commit/2b94f30363cf40dd454ecd45662c4a43be0d6f4d))
* **shares:** list every grantee resource that reaches a shared one ([#1768](https://github.com/ttoss/soat/issues/1768)) ([4b6ff60](https://github.com/ttoss/soat/commit/4b6ff6067187fdb436664975de4a1096d7fbbf47))

## [0.96.1](https://github.com/ttoss/soat/compare/v0.96.0...v0.96.1) (2026-10-27)

### Bug Fixes

* **oauth:** keep oauth tokens bound to exactly one project ([#1744](https://github.com/ttoss/soat/issues/1744)) ([662a69c](https://github.com/ttoss/soat/commit/662a69c56bbc7a02a22d3bce11f1a808138e3970))
* **orchestrations:** refuse prototype segments in mapping write paths ([#1745](https://github.com/ttoss/soat/issues/1745)) ([cf318e3](https://github.com/ttoss/soat/commit/cf318e3929ba7ae0216e7186d045cb8d1e60c49e))
* **traces:** stop storing the provider model id in a trace's steps object ([#1742](https://github.com/ttoss/soat/issues/1742)) ([7d94cb6](https://github.com/ttoss/soat/commit/7d94cb6d46f2d274f37fe47e42bfef9ad41d2a05))

# [0.96.0](https://github.com/ttoss/soat/compare/v0.95.0...v0.96.0) (2026-10-25)

* fix(api-keys)!: keep a key narrowed by policy_ids from writing a key outside its boundary (#1738) ([3f04091](https://github.com/ttoss/soat/commit/3f04091c877cedc76107688ba55b8f454f0529ea)), closes [#1738](https://github.com/ttoss/soat/issues/1738)
* fix(conversations)!: filter `?actor_id=` on the conversation's owner (#1737) ([5c51c0f](https://github.com/ttoss/soat/commit/5c51c0f2a93c7be5d4f6c90e77a522dcfa464501)), closes [#1737](https://github.com/ttoss/soat/issues/1737)

### Bug Fixes

* **api:** express ingestion-rule exactly-one-of tool_id/agent_id in the request schema ([#1739](https://github.com/ttoss/soat/issues/1739)) ([100ee98](https://github.com/ttoss/soat/commit/100ee98949938ca0e595744bed324f27819d3d5a))

### BREAKING CHANGES

* `GET /conversations?actor_id=X` lists the conversations owned by X; a conversation where X only authored a message is no longer listed.
* a key narrowed by policy_ids can no longer mint or update a key with no, empty, or other policy_ids; such writes answer 403 API_KEY_POLICY_BOUNDARY. POST /api-keys without policy_ids under a narrowed key inherits the caller's boundary.

# [0.95.0](https://github.com/ttoss/soat/compare/v0.94.1...v0.95.0) (2026-10-25)

* fix(iam)!: answer 404 for a by-id resource outside the caller's project (#1735) ([80238ec](https://github.com/ttoss/soat/commit/80238ec442d8c3af046ae1b3d87871e069c07389)), closes [#1735](https://github.com/ttoss/soat/issues/1735)

### Bug Fixes

* **agents:** send no cache point to a Bedrock model that does not cache ([#1731](https://github.com/ttoss/soat/issues/1731)) ([70c53e2](https://github.com/ttoss/soat/commit/70c53e20f625dd39c3a66eefaf49431e1a3080b9))
* **api:** declare every status, error body and field the routes answer with ([#1734](https://github.com/ttoss/soat/issues/1734)) ([7194123](https://github.com/ttoss/soat/commit/7194123b497d2306a856b67698890dc039349f7f))
* **api:** refuse out-of-enum activity, exception and trigger list filters with 400 ([#1729](https://github.com/ttoss/soat/issues/1729)) ([f514e5d](https://github.com/ttoss/soat/commit/f514e5d72f179b3196bcfab3528dae28724d6ebf))
* **api:** settle ten runtime inconsistencies found in live QA ([#1733](https://github.com/ttoss/soat/issues/1733)) ([f553f08](https://github.com/ttoss/soat/commit/f553f08931c178271748f5cbe27c650b018320ea))
* **conversations:** answer the owner on update and declare tags on the record ([#1728](https://github.com/ttoss/soat/issues/1728)) ([da68deb](https://github.com/ttoss/soat/commit/da68deba9ea44e1255c7cb21d4b888d3f0ae8c5a))
* **embeddings:** refuse an empty input with 400 VALIDATION_FAILED ([#1732](https://github.com/ttoss/soat/issues/1732)) ([4353570](https://github.com/ttoss/soat/commit/4353570df9250d4145ee8114f041d2951abe990a))
* **formations:** refuse an output that cannot resolve to a string ([#1727](https://github.com/ttoss/soat/issues/1727)) ([a743ef7](https://github.com/ttoss/soat/commit/a743ef77e8a219dbb0bd322da4fa6d21aa271853))
* **formations:** scope the plan's formation_id lookup to the plan's project ([#1726](https://github.com/ttoss/soat/issues/1726)) ([680512e](https://github.com/ttoss/soat/commit/680512ea129bef9576db5d2b769fb6d5dcf5f0e0))
* **memories:** accept retracted in the assertion outcome filter and realign the PRDs ([#1725](https://github.com/ttoss/soat/issues/1725)) ([307ff5a](https://github.com/ttoss/soat/commit/307ff5aa891b7bebf964e964e545ffc0dee53972))
* **server:** refuse a session or conversation status and a message role outside their enums ([#1730](https://github.com/ttoss/soat/issues/1730)) ([ea48c95](https://github.com/ttoss/soat/commit/ea48c95245b92fb1837c8608dc6e4218dc908b3d))

### BREAKING CHANGES

* a caller whose credential or policies do not reach the resource's project now gets the module's 404 instead of 403 on by-id routes, including a caller with no policies at all.

## [0.94.1](https://github.com/ttoss/soat/compare/v0.94.0...v0.94.1) (2026-10-23)

### Bug Fixes

* **sdk:** type every list's rows ([#1723](https://github.com/ttoss/soat/issues/1723)) ([9709718](https://github.com/ttoss/soat/commit/97097184c3348071b5920c5b3e7fcfba86bae1e0))

# [0.94.0](https://github.com/ttoss/soat/compare/v0.93.2...v0.94.0) (2026-10-23)

### Features

* **api:** cursor pagination on every list ([#1721](https://github.com/ttoss/soat/issues/1721)) ([b325f56](https://github.com/ttoss/soat/commit/b325f569583985402ddda28c53659654c8d160c0))

### BREAKING CHANGES

* **api:** every list answers `{ data, next_cursor }` and takes `limit` and `cursor`; `offset` and `total` are gone, and `ACTIVITY_INVALID_CURSOR` is now `INVALID_CURSOR`.

### Bug Fixes

* **memories:** match spellings differing in case or punctuation by normalized_hash ([#1720](https://github.com/ttoss/soat/issues/1720)) ([7764b07](https://github.com/ttoss/soat/commit/7764b07eccf48eeb24857e0c935efe9639f1eade))

## [0.93.2](https://github.com/ttoss/soat/compare/v0.93.1...v0.93.2) (2026-10-22)

### Bug Fixes

* **playbooks:** refuse a write-back from a case's own tool and orchestration executors ([#1718](https://github.com/ttoss/soat/issues/1718)) ([2fd46bd](https://github.com/ttoss/soat/commit/2fd46bd68ccb536fc8c92f6e4d9f9b17b25b6644))

## [0.93.1](https://github.com/ttoss/soat/compare/v0.93.0...v0.93.1) (2026-10-22)

### Bug Fixes

* **playbooks:** create, update and validate refuse an executor that does not exist ([#1715](https://github.com/ttoss/soat/issues/1715)) ([b9006ba](https://github.com/ttoss/soat/commit/b9006ba1986c52d460af2c42370651adc588ad5a))

# [0.93.0](https://github.com/ttoss/soat/compare/v0.92.2...v0.93.0) (2026-10-21)

### Features

* **playbooks:** a case upgrade binds the upstreams its target version declares ([#1711](https://github.com/ttoss/soat/issues/1711)) ([50adbf7](https://github.com/ttoss/soat/commit/50adbf741b8545f9b921d8a949f79996098a2811))
* **playbooks:** POST /playbooks/validate checks upstreams against a project_id ([#1713](https://github.com/ttoss/soat/issues/1713)) ([83556ff](https://github.com/ttoss/soat/commit/83556ff57e6806ddc55d435e79839c0028d1313c))

## [0.92.2](https://github.com/ttoss/soat/compare/v0.92.1...v0.92.2) (2026-10-21)

### Bug Fixes

* **playbooks:** a case reads automation_status running while an agent node runs its turn ([#1708](https://github.com/ttoss/soat/issues/1708)) ([02c20fb](https://github.com/ttoss/soat/commit/02c20fb413ab840d927dbec38e8ad8cf1c5d6ecd))
* **playbooks:** a tool executor names an mcp action with operation_id ([#1709](https://github.com/ttoss/soat/issues/1709)) ([2fae4f0](https://github.com/ttoss/soat/commit/2fae4f083c61fbd085393cda4300c97ed733f6c5))

## [0.92.1](https://github.com/ttoss/soat/compare/v0.92.0...v0.92.1) (2026-10-21)

### Bug Fixes

* **playbooks:** PLAYBOOK_SELF_WRITE refuses a case's own work written back through a tool's On-Behalf-Of ([#1706](https://github.com/ttoss/soat/issues/1706)) ([6d456eb](https://github.com/ttoss/soat/commit/6d456ebaddee0623b8281b645ed30cd3235b139b))

# [0.92.0](https://github.com/ttoss/soat/compare/v0.91.0...v0.92.0) (2026-10-21)

### Features

* **playbooks:** cases carry an actor_id, list by actor and subject, pin every case action ([#1701](https://github.com/ttoss/soat/issues/1701)) ([1009225](https://github.com/ttoss/soat/commit/10092256802250cbb5a677c4f3b868989566be6e))
* **playbooks:** PLAYBOOK_SELF_WRITE refuses writes to an upstream case from a dependent case's own work ([#1704](https://github.com/ttoss/soat/issues/1704)) ([90777fb](https://github.com/ttoss/soat/commit/90777fbef0f3427e47c6784d066065e09bb7effc))
* **playbooks:** upstreams bind a case to another playbook's case ([#1703](https://github.com/ttoss/soat/issues/1703)) ([8420108](https://github.com/ttoss/soat/commit/842010885e0961f47ff9f773999dce9ffbf5e0c2))

# [0.91.0](https://github.com/ttoss/soat/compare/v0.90.0...v0.91.0) (2026-10-19)

### Features

* **tasks:** accept an Idempotency-Key on task create ([#1699](https://github.com/ttoss/soat/issues/1699)) ([a2fb4f6](https://github.com/ttoss/soat/commit/a2fb4f6844d83f3008b62ce232713803db434e28))

# [0.90.0](https://github.com/ttoss/soat/compare/v0.89.0...v0.90.0) (2026-10-19)

### Features

* **workflows:** migrate every open task of a workflow in one run ([#1696](https://github.com/ttoss/soat/issues/1696)) ([3e0f602](https://github.com/ttoss/soat/commit/3e0f60253e927ebbcb0fd17391b124cd1441185c))

# [0.89.0](https://github.com/ttoss/soat/compare/v0.88.0...v0.89.0) (2026-10-19)

### Bug Fixes

* **knowledge:** bill a search's query embedding only where the caller may spend ([#1693](https://github.com/ttoss/soat/issues/1693)) ([b428973](https://github.com/ttoss/soat/commit/b42897349262215ba76c2e0409aaa03842bf797b))

### Features

* **tasks:** migrate an open task to a newer workflow version ([#1691](https://github.com/ttoss/soat/issues/1691)) ([9351700](https://github.com/ttoss/soat/commit/935170092ec85cb2038a53bbc5bcea17537249d0)), closes [ttoss/soat#1680](https://github.com/ttoss/soat/issues/1680)

# [0.88.0](https://github.com/ttoss/soat/compare/v0.87.0...v0.88.0) (2026-10-19)

### Bug Fixes

* **usage:** meter what [#1673](https://github.com/ttoss/soat/issues/1673) left unmetered, mispriced or misattributed ([#1687](https://github.com/ttoss/soat/issues/1687)) ([b1600a6](https://github.com/ttoss/soat/commit/b1600a6fc5ddde5863eca4f26b50231db7a61f56))

### Features

* **tasks:** accept an idempotency key on transitions ([#1688](https://github.com/ttoss/soat/issues/1688)) ([b67940a](https://github.com/ttoss/soat/commit/b67940a6ec6154405833fd4ea12ed979e4dc8eee))
* **tasks:** accept payload on a transition, applied under its lock ([#1689](https://github.com/ttoss/soat/issues/1689)) ([cf75c84](https://github.com/ttoss/soat/commit/cf75c8438042cc729ca45244b59f6e28746e7bfa))
* **tasks:** filter the task list by metadata ([#1685](https://github.com/ttoss/soat/issues/1685)) ([90f0a2f](https://github.com/ttoss/soat/commit/90f0a2f7a1b61b99b8aeaff24e65367f17e7b118))
* **tasks:** list a task's transitions with the outcome firing each would have ([#1686](https://github.com/ttoss/soat/issues/1686)) ([33e5a33](https://github.com/ttoss/soat/commit/33e5a3301fe4ccf7f69f8289c9938ada57c0a594))

# [0.87.0](https://github.com/ttoss/soat/compare/v0.86.4...v0.87.0) (2026-10-19)

### Features

* **documents:** meter an ingest against the end user it names ([#1681](https://github.com/ttoss/soat/issues/1681)) ([0bd7631](https://github.com/ttoss/soat/commit/0bd7631a818308d09527773e865be297fc4685e1))

## [0.86.4](https://github.com/ttoss/soat/compare/v0.86.3...v0.86.4) (2026-10-18)

### Bug Fixes

* **usage:** meter every provider call the runtime pays for ([#1673](https://github.com/ttoss/soat/issues/1673)) ([b3827c9](https://github.com/ttoss/soat/commit/b3827c9c3a3a795075121e20413333f4a3b4fd1a)), closes [#1668](https://github.com/ttoss/soat/issues/1668) [#1672](https://github.com/ttoss/soat/issues/1672) [#1670](https://github.com/ttoss/soat/issues/1670) [#1671](https://github.com/ttoss/soat/issues/1671) [#1669](https://github.com/ttoss/soat/issues/1669)

## [0.86.3](https://github.com/ttoss/soat/compare/v0.86.2...v0.86.3) (2026-10-18)

### Bug Fixes

* **agents:** a streamed turn that calls a client tool pauses with requires_action ([#1666](https://github.com/ttoss/soat/issues/1666)) ([61890a6](https://github.com/ttoss/soat/commit/61890a6bc26ed96ad25cf74a42eb70b7b6ac8ba4)), closes [#1665](https://github.com/ttoss/soat/issues/1665)

## [0.86.2](https://github.com/ttoss/soat/compare/v0.86.1...v0.86.2) (2026-10-18)

### Bug Fixes

* **conversations:** serialize writes to one conversation; session tool-outputs refuses a foreign generation ([#1662](https://github.com/ttoss/soat/issues/1662)) ([77dd263](https://github.com/ttoss/soat/commit/77dd263b4ff8073fe92e1a2bb2d2c83738d19eed)), closes [#1657](https://github.com/ttoss/soat/issues/1657) [#1658](https://github.com/ttoss/soat/issues/1658)

## [0.86.1](https://github.com/ttoss/soat/compare/v0.86.0...v0.86.1) (2026-10-17)

### Bug Fixes

* **agents:** tool outputs that complete a conversation turn store it like a generated turn ([#1656](https://github.com/ttoss/soat/issues/1656)) ([4ec09f8](https://github.com/ttoss/soat/commit/4ec09f815d47d6d1d843b03d139e17af11b63feb))

# [0.86.0](https://github.com/ttoss/soat/compare/v0.85.1...v0.86.0) (2026-10-17)

### Bug Fixes

* **generations:** a streamed turn that completes emits generations.completed ([#1653](https://github.com/ttoss/soat/issues/1653)) ([3eb2979](https://github.com/ttoss/soat/commit/3eb2979e80856a293bdc904667d0136f18acbabf)), closes [#1651](https://github.com/ttoss/soat/issues/1651)
* **playbooks:** list optional inputs in a case's missing waves ([#1654](https://github.com/ttoss/soat/issues/1654)) ([d4f8adf](https://github.com/ttoss/soat/commit/d4f8adf906ef0a4187856d61fb0287a6fd3b539f)), closes [#1652](https://github.com/ttoss/soat/issues/1652)

### Features

* **formations:** let a registered resource type override a built-in ([#1650](https://github.com/ttoss/soat/issues/1650)) ([1cdd06d](https://github.com/ttoss/soat/commit/1cdd06dca1e842c043b409da981ba7bc27ca0a58))

## [0.85.1](https://github.com/ttoss/soat/compare/v0.85.0...v0.85.1) (2026-10-17)

### Bug Fixes

* **sessions:** a turn completed through tool-outputs is stored and emitted like a generated turn ([#1648](https://github.com/ttoss/soat/issues/1648)) ([1815537](https://github.com/ttoss/soat/commit/1815537341bab896f3cf9ca1acb271de15ad303e)), closes [#1644](https://github.com/ttoss/soat/issues/1644)

# [0.85.0](https://github.com/ttoss/soat/compare/v0.84.0...v0.85.0) (2026-10-17)

* fix(server)!: wire cosmetics — empty bags, tool_context values, receipt ids, playbook node ids (#1641) ([2fb9222](https://github.com/ttoss/soat/commit/2fb922207a59915606fa2cad55f25316ee1d3f41)), closes [#1641](https://github.com/ttoss/soat/issues/1641) [#1626](https://github.com/ttoss/soat/issues/1626)
* fix(events)!: event names are the resource type plural and a verb (#1645) ([072b779](https://github.com/ttoss/soat/commit/072b77909828d1de09f0d24585f56ad66bc825b5)), closes [#1645](https://github.com/ttoss/soat/issues/1645) [#1624](https://github.com/ttoss/soat/issues/1624)
* fix(sessions)!: a session turn's reply carries its message record (#1643), closes [#1643](https://github.com/ttoss/soat/issues/1643) [#1622](https://github.com/ttoss/soat/issues/1622)

### Features

* **tools:** output_mapping reads the action; guardrails judge declared presets ([#1646](https://github.com/ttoss/soat/issues/1646)) ([b731b42](https://github.com/ttoss/soat/commit/b731b42e6fded8957eb97c30779b9b4b0a5dabcc))

### BREAKING CHANGES

* event names are renamed — `agents.generation.*` and `sessions.generation.*` become `generations.*`, `sessions.generation.started` becomes `sessions.generation_started`, `eval_run.*` → `eval_runs.*`, `quota.exceeded` → `quotas.exceeded`, `guardrail.tripwire` → `guardrails.tripwire`, `audit.entry_created` → `audit_entries.created`, `conversations.message.*` → `conversation_messages.*`, `usage.threshold_crossed` → `usage_thresholds.crossed`. A stored `agents.*` pattern no longer matches generation events.
* response `tags`/`metadata` are omitted instead of `null` when unset; a non-string `tool_context` value or a non-object `tool_context` answers `400 VALIDATION_FAILED`; receipt `line_items[].event_id` is `id` and receipt `currency` is removed; `PlaybookNode.key`/`PlaybookCaseNode.key` are `id`, and every playbook node reference (`node`, `?node=`, problem and error `meta`) is `node_id`. A stored formation template whose playbook nodes still say `key` is refused on its next deploy.
* session turn replies return `message` as the stored conversation message record (with `document_id`) plus top-level `content` and `model`; GenerateSessionResponse and SendSessionMessageResponse are removed from the SDK.

# [0.84.0](https://github.com/ttoss/soat/compare/v0.83.1...v0.84.0) (2026-10-17)

* fix(server)!: every failure reason is { code, message, meta } (#1637), closes [#1637](https://github.com/ttoss/soat/issues/1637) [#1623](https://github.com/ttoss/soat/issues/1623)
* fix(server)!: one shape for who did it (#1634), closes [#1634](https://github.com/ttoss/soat/issues/1634) [#1621](https://github.com/ttoss/soat/issues/1621)
* fix(server)!: one shape for list filters (#1638), closes [#1638](https://github.com/ttoss/soat/issues/1638) [#1625](https://github.com/ttoss/soat/issues/1625)
* fix(server)!: one vocabulary for run status (#1630), closes [#1630](https://github.com/ttoss/soat/issues/1630) [#1620](https://github.com/ttoss/soat/issues/1620)
* fix(events)!: every event's data is its resource's record, in snake_case (#1633), closes [#1633](https://github.com/ttoss/soat/issues/1633) [#1618](https://github.com/ttoss/soat/issues/1618)
* feat(server)!: generation and threshold events carry their records; expose a message's idempotency_key (#1617) ([984591d](https://github.com/ttoss/soat/commit/984591d6646ca583281e0bffa43339274cd43117)), closes [#1617](https://github.com/ttoss/soat/issues/1617) [#1609](https://github.com/ttoss/soat/issues/1609) [#1610](https://github.com/ttoss/soat/issues/1610) [#1611](https://github.com/ttoss/soat/issues/1611)

### Bug Fixes

* **server:** evaluate let bindings by what they read, not key order ([#1640](https://github.com/ttoss/soat/issues/1640)) ([613f372](https://github.com/ttoss/soat/commit/613f3729ff4da6acef3ef983aba459aea6a02796))

### Features

* **webhooks:** events carry their id to webhooks and triggers ([#1628](https://github.com/ttoss/soat/issues/1628)) ([d86b604](https://github.com/ttoss/soat/commit/d86b604154ba1d5e703af80d69586599951f8ae9)), closes [#1619](https://github.com/ttoss/soat/issues/1619)

### BREAKING CHANGES

* created_by, resolved_by and acknowledged_by become <verb>_by_principal_type/_id pairs, and task history principal_kind becomes principal_type.
* every `error` failure reason is { code, message, meta? } and validation meta is { problems: [{ code, path, message }] } with UPPER_SNAKE codes.
* generation.* webhook payloads change shape.
* memory-store assertions take `from`/`to` instead of `since`, approvals take `expires_from`/`expires_to` instead of `expires_before`, and a status filter outside its enum is `400` on every list.
* orchestration run, playbook execution/export, trigger firing and formation operation/event `succeeded` -> `completed`; generation `in_progress` -> `running`; eval run `canceled` -> `cancelled`; webhook delivery `pending`/`success` -> `queued`/`completed`; trigger firing, playbook execution and formation operation `pending` -> `queued`; event `orchestration_runs.succeeded` -> `orchestration_runs.completed`.
* webhook and event-trigger payloads change shape: data is the resource record (no wrapper), facts are snake_case, guardrail.tripwire names the guardrail, and a session tag write emits sessions.updated.

## [0.83.1](https://github.com/ttoss/soat/compare/v0.83.0...v0.83.1) (2026-10-17)

### Bug Fixes

* **server:** apply a preset only to the mcp actions that declare it ([#1636](https://github.com/ttoss/soat/issues/1636)) ([097c76e](https://github.com/ttoss/soat/commit/097c76e14e7aec525dfd9c37d4cca0dbb8e34767))

# [0.83.0](https://github.com/ttoss/soat/compare/v0.82.0...v0.83.0) (2026-10-17)

### Features

* **server:** agents driving playbook cases — rerun done nodes, computing pipelines, round/let, wait on writes, on-behalf-of ([#1631](https://github.com/ttoss/soat/issues/1631)) ([4b90b46](https://github.com/ttoss/soat/commit/4b90b4665ca99ec7ed0351591ab97c2386658a72)), closes [#1613](https://github.com/ttoss/soat/issues/1613) [#1614](https://github.com/ttoss/soat/issues/1614) [#1615](https://github.com/ttoss/soat/issues/1615) [#1616](https://github.com/ttoss/soat/issues/1616) [#1629](https://github.com/ttoss/soat/issues/1629)

# [0.82.0](https://github.com/ttoss/soat/compare/v0.81.0...v0.82.0) (2026-10-17)

### Features

* **server:** forward the request id on tool requests ([#1612](https://github.com/ttoss/soat/issues/1612)) ([07c2baf](https://github.com/ttoss/soat/commit/07c2baf9e1e5775dea3cd8dd45d46c06219622b6))

# [0.81.0](https://github.com/ttoss/soat/compare/v0.80.1...v0.81.0) (2026-10-17)

### Features

* **server:** sign mcp tool requests with an Ed25519 assertion; one SOAT_HEADER_PREFIX for every header ([#1607](https://github.com/ttoss/soat/issues/1607)) ([79c3a45](https://github.com/ttoss/soat/commit/79c3a45e39d0d2db79ee89dccdf5ab5a222809a6))

### BREAKING CHANGES

* **server:** TOOL_CONTEXT_HEADER_PREFIX and TOOL_ASSERTION_HEADER are
  removed. A deployment that set TOOL_CONTEXT_HEADER_PREFIX=X-Acme-Context-
  sets SOAT_HEADER_PREFIX=X-Acme- instead, which also renames its webhook,
  formation-handler and inbound-hook headers.

## [0.80.1](https://github.com/ttoss/soat/compare/v0.80.0...v0.80.1) (2026-10-16)

* feat(server)!: refuse literal credentials in tool definitions and mask stored ones everywhere (#1604) ([aabb230](https://github.com/ttoss/soat/commit/aabb2304c602690afcc06249219a38a9680d518e)), closes [#1604](https://github.com/ttoss/soat/issues/1604)

### Bug Fixes

* **server:** record the invoked action on mcp tool calls for resource prices ([#1605](https://github.com/ttoss/soat/issues/1605)) ([fb37a55](https://github.com/ttoss/soat/commit/fb37a554700da85a9dc52239c549b66bc7e1be6a)), closes [#1603](https://github.com/ttoss/soat/issues/1603)

### BREAKING CHANGES

* a tool definition carrying a literal credential is
  refused with 400 LITERAL_CREDENTIAL; store the value with POST /secrets
  and reference it as {{secret:sec_...}}. Restoring or releasing an agent
  version that holds one is refused the same way.

# [0.80.0](https://github.com/ttoss/soat/compare/v0.79.1...v0.80.0) (2026-10-16)

### Bug Fixes

* **server:** consolidate playbook helpers, graph ordering, start actions, project pause and stored errors ([#1600](https://github.com/ttoss/soat/issues/1600)) ([17ffb0b](https://github.com/ttoss/soat/commit/17ffb0b9dccc33c6ff415b60042368e0a0d158e6))

### Features

* **formations:** a formation declares playbooks, written as the deploying credential ([#1601](https://github.com/ttoss/soat/issues/1601)) ([3d3716a](https://github.com/ttoss/soat/commit/3d3716a7f68f35d45ce23a7e382084a54f2fbf67))
* **playbooks:** a node waiting on a task or run it started reads waiting and names it ([#1598](https://github.com/ttoss/soat/issues/1598)) ([dd3b52d](https://github.com/ttoss/soat/commit/dd3b52d66722df64d21d39f01e0479ac01f6398d))

### BREAKING CHANGES

* **playbooks:** a playbook case node's `waiting` array is renamed `blocked_by`, in case reads and in the `meta` of `PLAYBOOK_NODE_NOT_RUNNABLE` and `PLAYBOOK_NODE_NOT_CONFIRMABLE`; a node waiting on its task or run reads `waiting` instead of `running`.
* **server:** a stored `error` carries a registered code: `UNKNOWN` and `INTERNAL` are gone, an unexpected failure reads `INTERNAL_ERROR` with `Internal Server Error`, a JSON Logic expression that throws is `EXPRESSION_FAILED` (422 on a request path), an unreachable http or mcp tool target is `TOOL_UNREACHABLE` (502), and formations record their resources' own codes (`*_NOT_FOUND`, `VALIDATION_FAILED`, `RESOURCE_NOT_FOUND`, `FORMATION_RESOURCE_TYPE_UNREGISTERED`). Running a node, exporting one or resuming a case in a paused project answers `409 PROJECT_PAUSED`, and such a case reads `automation_status: paused`.

## [0.79.1](https://github.com/ttoss/soat/compare/v0.79.0...v0.79.1) (2026-10-16)

### Bug Fixes

* **playbooks:** a case parked on a task or run reads waiting, not running ([#1596](https://github.com/ttoss/soat/issues/1596)) ([a2df68b](https://github.com/ttoss/soat/commit/a2df68b47b0edf082f858ceed54002c606621d87))

# [0.79.0](https://github.com/ttoss/soat/compare/v0.78.0...v0.79.0) (2026-10-15)

### Features

* **playbooks:** confirm nodes and refuse writes from a case's own work ([#1592](https://github.com/ttoss/soat/issues/1592)) ([f924a4d](https://github.com/ttoss/soat/commit/f924a4d3f7bd62cf85fca112db0e28eb6e53e8ce))
* **playbooks:** export final nodes as files through transformation tools ([#1593](https://github.com/ttoss/soat/issues/1593)) ([0839959](https://github.com/ttoss/soat/commit/0839959d9abcadaada2c18c0e6eb1499d1eebc5b))
* **playbooks:** playbooks, versions, cases and input writes ([#1589](https://github.com/ttoss/soat/issues/1589)) ([8cd1f15](https://github.com/ttoss/soat/commit/8cd1f15bffa84ae940f56aa9b0edc2cdb078d648))
* **playbooks:** pure graph core for readiness, staleness and waves ([#1587](https://github.com/ttoss/soat/issues/1587)) ([93d4d94](https://github.com/ttoss/soat/commit/93d4d94a1a5148067798049cbbd8350b32517a56))
* **playbooks:** run nodes automatically on a durable cascade ([#1591](https://github.com/ttoss/soat/issues/1591)) ([598eac5](https://github.com/ttoss/soat/commit/598eac53e770900aeb5cc6fed83d0c8cc2008759))
* **playbooks:** run nodes through their executors as the version's author ([#1590](https://github.com/ttoss/soat/issues/1590)) ([ec9772f](https://github.com/ttoss/soat/commit/ec9772f61bb7af6805f8207cbb823b844d8d7a54))
* **playbooks:** upgrade a case to another version of its playbook ([#1594](https://github.com/ttoss/soat/issues/1594)) ([3af42c8](https://github.com/ttoss/soat/commit/3af42c8b7d8c4b63e062fdc45d84bff2f52ac669))

# [0.78.0](https://github.com/ttoss/soat/compare/v0.77.1...v0.78.0) (2026-10-15)

### Features

* **agents:** add max_output_tokens and reasoning.effort to the agent ([#1586](https://github.com/ttoss/soat/issues/1586)) ([fbf7f11](https://github.com/ttoss/soat/commit/fbf7f1124fe1769bc272943f5dabed62a497ea74))
* **sessions:** add max_context_messages to cap a session's context window ([#1585](https://github.com/ttoss/soat/issues/1585)) ([75b450d](https://github.com/ttoss/soat/commit/75b450dd1531799e3b552968d3c0f66f03638930))

## [0.77.1](https://github.com/ttoss/soat/compare/v0.77.0...v0.77.1) (2026-10-15)

### Bug Fixes

* **usage:** keep a deleted entity's attribution in usage reads ([#1583](https://github.com/ttoss/soat/issues/1583)) ([b8be8b1](https://github.com/ttoss/soat/commit/b8be8b1c60ceb5f94520dc39c1ad5b9eff8c108d)), closes [#1582](https://github.com/ttoss/soat/issues/1582)

# [0.77.0](https://github.com/ttoss/soat/compare/v0.76.0...v0.77.0) (2026-10-12)

* feat(server)!: one idempotency pattern, with the Idempotency-Key header, on every idempotent route (#1576) ([e2d9e10](https://github.com/ttoss/soat/commit/e2d9e10e3ea7d7ac80a54fddff005a7ac2633fa7)), closes [#1576](https://github.com/ttoss/soat/issues/1576)

### BREAKING CHANGES

* a session message key reused with a different `message`, `document_id` or `tool_context` is `409 IDEMPOTENCY_KEY_REUSED` instead of a `200` replay of the original.

# [0.76.0](https://github.com/ttoss/soat/compare/v0.75.0...v0.76.0) (2026-10-08)

### Bug Fixes

* **formations:** accept execute.response_mode on tool resources ([#1574](https://github.com/ttoss/soat/issues/1574)) ([e55bb4c](https://github.com/ttoss/soat/commit/e55bb4cf0908bdda1df1d2c8c8922c7df05fcb28))

### Features

* **tools:** return binary http responses as base64 file objects ([#1573](https://github.com/ttoss/soat/issues/1573)) ([f70b45f](https://github.com/ttoss/soat/commit/f70b45f8dcaa35f31e5b8f44247791f5b1b418b4))

# [0.75.0](https://github.com/ttoss/soat/compare/v0.74.0...v0.75.0) (2026-10-08)

* feat(server)!: one page envelope for every offset list; name the accepted query parameters (#1571) ([b60d8dc](https://github.com/ttoss/soat/commit/b60d8dc80933c67b210833e6137e9af1ac38d0c5)), closes [#1571](https://github.com/ttoss/soat/issues/1571)

### BREAKING CHANGES

* `GET /api/v1/ai-providers/{ai_provider_id}/models` answers
  `data` instead of `models` and no longer carries `provider`.

# [0.74.0](https://github.com/ttoss/soat/compare/v0.73.1...v0.74.0) (2026-10-08)

* feat(server)!: read embedded collections through their own paged routes (#1569) ([80604b8](https://github.com/ttoss/soat/commit/80604b81aac0fd76afa2fcaa128ee6544e90eaf3)), closes [#1569](https://github.com/ttoss/soat/issues/1569)
* feat(server)!: one pagination rule and definition for every list (#1568) ([e02cd9f](https://github.com/ttoss/soat/commit/e02cd9f751d23cddc6b8f433a51cc1d80b9cfe61)), closes [#1568](https://github.com/ttoss/soat/issues/1568)

### Bug Fixes

* **formations:** a ${body.*} tool argument is not a missing parameter ([#1566](https://github.com/ttoss/soat/issues/1566)) ([6842ab5](https://github.com/ttoss/soat/commit/6842ab5cfd2d17284f87e08722333d25365b94ae))

### Features

* **agents:** mark each step's last message for prompt caching ([#1564](https://github.com/ttoss/soat/issues/1564)) ([35c467e](https://github.com/ttoss/soat/commit/35c467edf5ece63ecdfb8aba08b7e09df739648a)), closes [#1562](https://github.com/ttoss/soat/issues/1562)
* **server:** paginate provider models, document relations and share references ([#1565](https://github.com/ttoss/soat/issues/1565)) ([4f9d37d](https://github.com/ttoss/soat/commit/4f9d37dee83f732aefc63f13c6ddd954aba2c4c4)), closes [#1563](https://github.com/ttoss/soat/issues/1563)

### BREAKING CHANGES

* a malformed or out-of-domain `limit`/`offset` is `400`
  instead of being defaulted or clamped, and
  `GET /api/v1/tasks/{task_id}/history` answers `{ data, total, limit, offset }`
  instead of an array.
* the fields above are removed from their responses and
  `include` is refused on the trace tree; read them from the routes listed.

## [0.73.1](https://github.com/ttoss/soat/compare/v0.72.0...v0.73.1) (2026-10-07)

### Features

* **server:** deciders follow the OpenAI Decisions API shape ([#1557](https://github.com/ttoss/soat/issues/1557)) ([5de0e6b](https://github.com/ttoss/soat/commit/5de0e6b4b41df5834db6d824b9ba4ad4d93a627c))

### BREAKING CHANGES

* **server:** decider `questions` is an array (`boolean` is `predicate`, `criteria` is `choices`/`levels`); decision `state` is `input`; `answers` is an array (plus `answers_by_name`); the eval `decider` scorer's `state` is `input`; tool backends answer the new contract.

# [0.73.0](https://github.com/ttoss/soat/compare/v0.72.0...v0.73.0) (2026-10-07)

### Features

* **server:** deciders follow the OpenAI Decisions API shape ([#1557](https://github.com/ttoss/soat/issues/1557)) ([5de0e6b](https://github.com/ttoss/soat/commit/5de0e6b4b41df5834db6d824b9ba4ad4d93a627c))

### BREAKING CHANGES

* **server:** decider `questions` is an array (`boolean` is `predicate`, `criteria` is `choices`/`levels`); decision `state` is `input`; `answers` is an array (plus `answers_by_name`); the eval `decider` scorer's `state` is `input`; tool backends answer the new contract.

# [0.72.0](https://github.com/ttoss/soat/compare/v0.71.4...v0.72.0) (2026-10-06)

### Features

* **server:** accept formation templates up to 10 MB ([#1554](https://github.com/ttoss/soat/issues/1554)) ([e0f384b](https://github.com/ttoss/soat/commit/e0f384b490171be342aae55073ffc0b481382cae))

## [0.71.4](https://github.com/ttoss/soat/compare/v0.71.3...v0.71.4) (2026-10-05)

**Note:** Version bump only for package ttoss-soat

## [0.71.3](https://github.com/ttoss/soat/compare/v0.71.2...v0.71.3) (2026-10-05)

### Features

* **server:** accept tags on session create ([#1528](https://github.com/ttoss/soat/issues/1528)) ([568caad](https://github.com/ttoss/soat/commit/568caad81bade73c4f4a197ac3c0f40b61e2d897))

## [0.71.2](https://github.com/ttoss/soat/compare/v0.71.1...v0.71.2) (2026-10-03)

### Bug Fixes

* **server:** tool-output replay, body type checks, 429 and spec gaps ([#1526](https://github.com/ttoss/soat/issues/1526)) ([da70309](https://github.com/ttoss/soat/commit/da70309b19a521439d12ebb2387b0d7fb525b9a4)), closes [#1522](https://github.com/ttoss/soat/issues/1522) [#1523](https://github.com/ttoss/soat/issues/1523) [#1525](https://github.com/ttoss/soat/issues/1525) [#1524](https://github.com/ttoss/soat/issues/1524)

## [0.71.1](https://github.com/ttoss/soat/compare/v0.71.0...v0.71.1) (2026-10-02)

### Bug Fixes

* **server:** an activation group without a condition joins like all ([#1520](https://github.com/ttoss/soat/issues/1520)) ([cd7f7ea](https://github.com/ttoss/soat/commit/cd7f7eacde936a5a8686db539f4f0cb359aeda55))

# [0.71.0](https://github.com/ttoss/soat/compare/v0.70.1...v0.71.0) (2026-10-02)

### Features

* **server:** defer mcp tools and scope bindings over deferred servers ([#1517](https://github.com/ttoss/soat/issues/1517)) ([acff05b](https://github.com/ttoss/soat/commit/acff05b2b77c0e71a3e7cfe2178853b8767fe9dc))

### BREAKING CHANGES

* **server:** an MCP client calling an operation by name must call
  `call` with `{ name, arguments }`; `tools/list` no longer lists them.

## [0.70.1](https://github.com/ttoss/soat/compare/v0.70.0...v0.70.1) (2026-10-01)

### Bug Fixes

* **usage:** let the agent_id filter name a shared agent ([#1512](https://github.com/ttoss/soat/issues/1512)) ([2d99365](https://github.com/ttoss/soat/commit/2d99365adab7e2ce49f4d07827310911db46c9ca))

### Features

* **approvals:** forward a tool_context supplied on approve ([#1513](https://github.com/ttoss/soat/issues/1513)) ([697ecf4](https://github.com/ttoss/soat/commit/697ecf41a83b49ff016217c3af975fa8bda23324))

# [0.70.0](https://github.com/ttoss/soat/compare/v0.69.0...v0.70.0) (2026-10-01)

### Bug Fixes

* **documents:** return the stored text as get-document content ([#1507](https://github.com/ttoss/soat/issues/1507)) ([b6e1a68](https://github.com/ttoss/soat/commit/b6e1a688db8fbfe43b83713bb4ad21eaca1a2388))
* **formations:** resolve a rule's shared agent converter in a template ([#1509](https://github.com/ttoss/soat/issues/1509)) ([836377f](https://github.com/ttoss/soat/commit/836377fca0211e25feb69a82c05210fa26ed9c31))
* **ingestion-rules:** let a rule outlive the tool or agent it converts with ([#1506](https://github.com/ttoss/soat/issues/1506)) ([3d59f13](https://github.com/ttoss/soat/commit/3d59f130079f071db65009c66fee91cc74b1466f))
* **tools:** resolve tool references in the referencing row's project ([#1500](https://github.com/ttoss/soat/issues/1500)) ([28434bc](https://github.com/ttoss/soat/commit/28434bc5ccb06e0c83b0a18a4348d8d67d69b532))

### Features

* **shares:** call and read a shared tool on its own routes ([#1503](https://github.com/ttoss/soat/issues/1503)) ([b819a3b](https://github.com/ttoss/soat/commit/b819a3b55e68c1e7d7672eaa5c958d7b331c04b7)), closes [#1496](https://github.com/ttoss/soat/issues/1496)
* **shares:** cap the calls each accepting project makes through a share ([#1508](https://github.com/ttoss/soat/issues/1508)) ([7cb8944](https://github.com/ttoss/soat/commit/7cb89443b8fde24cef6dec20e286c3d80667cdbe))
* **shares:** grant actions on one resource to another project ([#1499](https://github.com/ttoss/soat/issues/1499)) ([0ea8249](https://github.com/ttoss/soat/commit/0ea8249bbd3c8a360f6454dcabf4660a1c898eef)), closes [ttoss/soat#1496](https://github.com/ttoss/soat/issues/1496) [#1495](https://github.com/ttoss/soat/issues/1495)
* **shares:** list a grantee's references and hold its revoke while in use ([#1505](https://github.com/ttoss/soat/issues/1505)) ([921a333](https://github.com/ttoss/soat/commit/921a3339bb960e25a93e23ad30d3da5ff4233e5b))
* **shares:** resolve and call tools shared with a project ([#1502](https://github.com/ttoss/soat/issues/1502)) ([041cbe5](https://github.com/ttoss/soat/commit/041cbe5960f823bdc99df6f9453ee24bd2748baf)), closes [#1496](https://github.com/ttoss/soat/issues/1496)
* **shares:** run an agent shared with a project ([#1504](https://github.com/ttoss/soat/issues/1504)) ([a7023de](https://github.com/ttoss/soat/commit/a7023dee6ffc00c9f91a4ecb01978e879742fefd)), closes [#1496](https://github.com/ttoss/soat/issues/1496)
* **usage:** price a tool or agent with resource rows read off the call ([#1510](https://github.com/ttoss/soat/issues/1510)) ([1a96b3d](https://github.com/ttoss/soat/commit/1a96b3d1467a1318c41ed54b5639e5660dd87345))
* **website:** search metadata on every page, comparison pages, dated sitemap, bundled fonts ([#1494](https://github.com/ttoss/soat/issues/1494)) ([c57deef](https://github.com/ttoss/soat/commit/c57deef1e174bef02ec41f5aab539229549b75c6))

# [0.69.0](https://github.com/ttoss/soat/compare/v0.68.0...v0.69.0) (2026-09-30)

### Features

* **brand:** value-led hero and one solid action colour ([#1490](https://github.com/ttoss/soat/issues/1490)) ([223a80a](https://github.com/ttoss/soat/commit/223a80a52568f49ed63e0b4e346e84d22f661867))
* **website:** social card with the hero copy ([#1491](https://github.com/ttoss/soat/issues/1491)) ([85e1d02](https://github.com/ttoss/soat/commit/85e1d02f0b82536a7adc11a7fc48f6dff5e218c6))

# [0.68.0](https://github.com/ttoss/soat/compare/v0.67.0...v0.68.0) (2026-09-29)

### Features

* **brand:** adopt the [•] mark; fix contrast, descriptor and offline console brand ([#1488](https://github.com/ttoss/soat/issues/1488)) ([19ad832](https://github.com/ttoss/soat/commit/19ad832f2d794c87ff5d072edd899b5c438c9873))
* **evaluations:** report pass-rate intervals and paired p-values on eval runs ([#1487](https://github.com/ttoss/soat/issues/1487)) ([8131859](https://github.com/ttoss/soat/commit/813185968a4714ccfa2e5eaa1128234eec19216a))
* **evaluations:** roll eval run scores up per item metadata key ([#1486](https://github.com/ttoss/soat/issues/1486)) ([9b4842c](https://github.com/ttoss/soat/commit/9b4842c9db3d822ee92671d600cc9766a8115306))

# [0.67.0](https://github.com/ttoss/soat/compare/v0.66.0...v0.67.0) (2026-09-29)

### Features

* **evaluations:** grade eval items with a decider scorer ([#1484](https://github.com/ttoss/soat/issues/1484)) ([6667776](https://github.com/ttoss/soat/commit/6667776ce4a3d5fc21dfab52b48be6563ac5eb52))

# [0.66.0](https://github.com/ttoss/soat/compare/v0.65.0...v0.66.0) (2026-09-28)

### Bug Fixes

* **website:** rebuild the transparent logo from the original Vector Galaxy ([#1477](https://github.com/ttoss/soat/issues/1477)) ([9857e0b](https://github.com/ttoss/soat/commit/9857e0ba9fa1f5823aaa4343064ee67ac0227e35))

### Features

* **generations:** record what knowledge_config retrieval served ([#1479](https://github.com/ttoss/soat/issues/1479)) ([9fd27a9](https://github.com/ttoss/soat/commit/9fd27a96150611cc8d515e271cbdfdc2e8a78866))
* **website:** animate the Vector Galaxy in its own plane ([#1478](https://github.com/ttoss/soat/issues/1478)) ([354f199](https://github.com/ttoss/soat/commit/354f199279fdcde9db4da87a0d68fd8d29c4430c))
* **website:** rebuild the homepage around what makes SOAT specific ([#1476](https://github.com/ttoss/soat/issues/1476)) ([9401803](https://github.com/ttoss/soat/commit/9401803bb570ef05f4b8efd5fd9e786157c7cc0a))

# [0.65.0](https://github.com/ttoss/soat/compare/v0.64.0...v0.65.0) (2026-09-28)

### Bug Fixes

* type tool pins, derive the MCP docs, and check the tool-call wait sentence ([#1473](https://github.com/ttoss/soat/issues/1473)) ([06838be](https://github.com/ttoss/soat/commit/06838be88609e3f38cec4355cf0186633a91a40b))

### Features

* **sessions:** pin wait for tool-called session generation, and require every wait to state its tool behavior ([#1472](https://github.com/ttoss/soat/issues/1472)) ([78d4398](https://github.com/ttoss/soat/commit/78d4398f239b7d3a480a75426e06488d57d9130e))

# [0.64.0](https://github.com/ttoss/soat/compare/v0.63.0...v0.64.0) (2026-09-28)

### Bug Fixes

* **deciders:** run a decider's tool as the decision's requester ([#1468](https://github.com/ttoss/soat/issues/1468)) ([74963b4](https://github.com/ttoss/soat/commit/74963b40b1b05e0d071ab57d157b0917c2b6782c))

### Features

* always wait on tool-called decisions and send tag bags with --tags ([#1469](https://github.com/ttoss/soat/issues/1469)) ([fc62dd0](https://github.com/ttoss/soat/commit/fc62dd0e9ddfed633807c50a61e5958d5d294e4d))

# [0.63.0](https://github.com/ttoss/soat/compare/v0.62.0...v0.63.0) (2026-09-27)

### Features

* **deciders:** decider formation resource ([#1466](https://github.com/ttoss/soat/issues/1466)) ([7dd625a](https://github.com/ttoss/soat/commit/7dd625a34e26774c5a425ea9f732a84c760b5e6f)), closes [#1462](https://github.com/ttoss/soat/issues/1462)
* **deciders:** tool backend with a strict answer contract ([#1465](https://github.com/ttoss/soat/issues/1465)) ([61441fa](https://github.com/ttoss/soat/commit/61441fa09dfa8e08eea67379feae68f1010a50fd)), closes [#1462](https://github.com/ttoss/soat/issues/1462)
* **deciders:** versioned question sets producing typed, append-only decisions ([#1463](https://github.com/ttoss/soat/issues/1463)) ([8547ea4](https://github.com/ttoss/soat/commit/8547ea46cca1cd7623d0b1b02efbc83dd2e9ec1e)), closes [#1462](https://github.com/ttoss/soat/issues/1462)

# [0.62.0](https://github.com/ttoss/soat/compare/v0.61.1...v0.62.0) (2026-09-26)

### Bug Fixes

* **usage:** keep deleted entities in every totals.distinct counter ([#1459](https://github.com/ttoss/soat/issues/1459)) ([c299f63](https://github.com/ttoss/soat/commit/c299f6379bf182e85f20e8820f197853a56bc1d0)), closes [#1458](https://github.com/ttoss/soat/issues/1458)
* **usage:** keep force-deleted generations in totals.distinct.generations ([#1454](https://github.com/ttoss/soat/issues/1454)) ([e552d4c](https://github.com/ttoss/soat/commit/e552d4c876e205375d0676a3a653a191bda3be37)), closes [#1453](https://github.com/ttoss/soat/issues/1453)

### Features

* **projects:** pause and resume everything a project runs ([#1460](https://github.com/ttoss/soat/issues/1460)) ([22b7636](https://github.com/ttoss/soat/commit/22b76363cc5ab0b6521de43cf8b1f822a0994e60))
* **usage:** attribute a knowledge retrieval's embedding to its generation ([#1456](https://github.com/ttoss/soat/issues/1456)) ([fe31011](https://github.com/ttoss/soat/commit/fe31011d08cd7a5e427b4bc5aea0f9afd8cc81cd))
* **usage:** meter records of work as record_gb_day on the storage event ([#1455](https://github.com/ttoss/soat/issues/1455)) ([2b6c6b9](https://github.com/ttoss/soat/commit/2b6c6b925c91a3cbaa9d501e68e71efc2b93ddb5)), closes [TriangulosTecnologia/naturali.ai#609](https://github.com/TriangulosTecnologia/naturali.ai/issues/609)
* **usage:** name the document or memory store an embedding embedded ([#1457](https://github.com/ttoss/soat/issues/1457)) ([e8a9452](https://github.com/ttoss/soat/commit/e8a9452751c3515c12c045a518cbe1999244cc43))

## [0.61.1](https://github.com/ttoss/soat/compare/v0.61.0...v0.61.1) (2026-09-25)

### Bug Fixes

* **usage:** meter a generation's paused segments on client tool calls ([#1451](https://github.com/ttoss/soat/issues/1451)) ([7dc43f2](https://github.com/ttoss/soat/commit/7dc43f24b2558d7657cb19e8f0801efa6c92d415)), closes [#1450](https://github.com/ttoss/soat/issues/1450)

# [0.61.0](https://github.com/ttoss/soat/compare/v0.60.0...v0.61.0) (2026-09-25)

### Bug Fixes

* **pagination:** break created_at ties in the audit log and memory assertions ([#1441](https://github.com/ttoss/soat/issues/1441)) ([63dba41](https://github.com/ttoss/soat/commit/63dba410a6b791633cea60051fbd15c19aa6ceb4))

### Features

* **guardrails:** pass the proposed call to context_tool_id and stop caching its result ([#1448](https://github.com/ttoss/soat/issues/1448)) ([67a751c](https://github.com/ttoss/soat/commit/67a751c588d04998adc6628db6279c5896ee1085)), closes [#1445](https://github.com/ttoss/soat/issues/1445)
* **usage:** meter tool executions and read them in guardrails as runtime.<module>.<metric>.<window> ([#1446](https://github.com/ttoss/soat/issues/1446)) ([c43373e](https://github.com/ttoss/soat/commit/c43373e78a761fb084addd629ef4ed6a5e1ad2aa))

### BREAKING CHANGES

* **usage:** every `runtime.tool.*`, `runtime.agent.*`,
  `runtime.project.*`, `runtime.activity.*`, `runtime.usage.*` and
  `runtime.orchestration_run.*` guardrail key is removed; write-time
  validation refuses them and stored guardrails still naming one fail
  closed. `callTool`, `callResolvedTool` and `resolveAgentTools` require an
  `attribution` argument.

# [0.60.0](https://github.com/ttoss/soat/compare/v0.59.4...v0.60.0) (2026-09-25)

### Features

* **orchestrations:** add output_mapping to own a run's output shape ([#1436](https://github.com/ttoss/soat/issues/1436)) ([7fd1cbc](https://github.com/ttoss/soat/commit/7fd1cbc91097b7c0a12d3e2ef88b63097fceb182)), closes [TriangulosTecnologia/naturali.ai#626](https://github.com/TriangulosTecnologia/naturali.ai/issues/626)

## [0.59.4](https://github.com/ttoss/soat/compare/v0.59.3...v0.59.4) (2026-09-24)

### Bug Fixes

* **quotas:** never meter or refuse the control-plane key; filter runs by project ([#1437](https://github.com/ttoss/soat/issues/1437)) ([b97399c](https://github.com/ttoss/soat/commit/b97399c2c4e0750de8715ec8a61cc27ff2accbd2))

## [0.59.3](https://github.com/ttoss/soat/compare/v0.59.2...v0.59.3) (2026-09-24)

### Bug Fixes

* **evaluations:** refuse an llm_judge that resolves no model; name a task dispatch's provider ([#1434](https://github.com/ttoss/soat/issues/1434)) ([e843167](https://github.com/ttoss/soat/commit/e84316739ea5bac4e76f50af6cab1c85da238d14))
* **postgresdb:** relax the foreign keys sync cannot alter ([#1433](https://github.com/ttoss/soat/issues/1433)) ([a8a3ee9](https://github.com/ttoss/soat/commit/a8a3ee9b64b28e20db26d3b982ff89bb16290f01))

## [0.59.2](https://github.com/ttoss/soat/compare/v0.59.1...v0.59.2) (2026-09-24)

**Note:** Version bump only for package ttoss-soat

## [0.59.1](https://github.com/ttoss/soat/compare/v0.59.0...v0.59.1) (2026-09-24)

### Performance Improvements

* **server:** verify API keys by SHA-256 lookup, not bcrypt on every request ([#1429](https://github.com/ttoss/soat/issues/1429)) ([2d9c2c5](https://github.com/ttoss/soat/commit/2d9c2c50f812b67b21f1fbfea41742952c181a88)), closes [#1428](https://github.com/ttoss/soat/issues/1428)

# [0.59.0](https://github.com/ttoss/soat/compare/v0.58.7...v0.59.0) (2026-09-24)

### Bug Fixes

* **server:** keep failed-turn transcripts, refuse name secret refs, judge absent metadata, dedupe generations ([#1426](https://github.com/ttoss/soat/issues/1426)) ([a3d25e3](https://github.com/ttoss/soat/commit/a3d25e382dfe6ab5c5b73859366acbb6d1e3529e)), closes [TriangulosTecnologia/naturali.ai#592](https://github.com/TriangulosTecnologia/naturali.ai/issues/592) [TriangulosTecnologia/naturali.ai#589](https://github.com/TriangulosTecnologia/naturali.ai/issues/589) [TriangulosTecnologia/naturali.ai#585](https://github.com/TriangulosTecnologia/naturali.ai/issues/585) [TriangulosTecnologia/naturali.ai#570](https://github.com/TriangulosTecnologia/naturali.ai/issues/570)
* **server:** record the author on every archived config version ([#1425](https://github.com/ttoss/soat/issues/1425)) ([23fbf75](https://github.com/ttoss/soat/commit/23fbf758cbec6e2383e95123a82a9073559285c2))

### Features

* **orchestrations:** let a loop node collect failed items ([#1424](https://github.com/ttoss/soat/issues/1424)) ([f4efebb](https://github.com/ttoss/soat/commit/f4efebb1e9aa69541074a8f497763606429949ad)), closes [TriangulosTecnologia/naturali.ai#594](https://github.com/TriangulosTecnologia/naturali.ai/issues/594)

## [0.58.7](https://github.com/ttoss/soat/compare/v0.58.6...v0.58.7) (2026-09-23)

**Note:** Version bump only for package ttoss-soat

## [0.58.6](https://github.com/ttoss/soat/compare/v0.58.5...v0.58.6) (2026-09-23)

### Bug Fixes

* **server:** serialize versioned writes and answer a taken document path with 409 ([#1419](https://github.com/ttoss/soat/issues/1419)) ([7d5fc35](https://github.com/ttoss/soat/commit/7d5fc35e3c41cbf4b757a4a856cecc031c64ece4)), closes [#1416](https://github.com/ttoss/soat/issues/1416) [#1418](https://github.com/ttoss/soat/issues/1418)

## [0.58.5](https://github.com/ttoss/soat/compare/v0.58.4...v0.58.5) (2026-09-23)

### Bug Fixes

* **server:** a document update refused by its precondition changes nothing ([#1415](https://github.com/ttoss/soat/issues/1415)) ([d15ced7](https://github.com/ttoss/soat/commit/d15ced702f93d75ab784e2c95dc3bf0937bb731c))

## [0.58.4](https://github.com/ttoss/soat/compare/v0.58.3...v0.58.4) (2026-09-23)

**Note:** Version bump only for package ttoss-soat

## [0.58.3](https://github.com/ttoss/soat/compare/v0.58.2...v0.58.3) (2026-09-22)

### Bug Fixes

* **server:** restoring the version before a withdrawal archives a new version ([#1409](https://github.com/ttoss/soat/issues/1409)) ([151b91c](https://github.com/ttoss/soat/commit/151b91cc65f14e6ef329dd88982b201889a37369))

## [0.58.2](https://github.com/ttoss/soat/compare/v0.58.1...v0.58.2) (2026-09-22)

### Bug Fixes

* **server:** versioned write responses carry the committed updated_at ([#1407](https://github.com/ttoss/soat/issues/1407)) ([47c8bae](https://github.com/ttoss/soat/commit/47c8baeccd382a7791baac00c317af281858a695))

## [0.58.1](https://github.com/ttoss/soat/compare/v0.58.0...v0.58.1) (2026-09-22)

### Bug Fixes

* **server:** resolve spectral lint warnings on openapi specs ([#1405](https://github.com/ttoss/soat/issues/1405)) ([5bf1b66](https://github.com/ttoss/soat/commit/5bf1b6612d0af1b65af66423cb86427e8d7e3c8f))

# [0.58.0](https://github.com/ttoss/soat/compare/v0.57.0...v0.58.0) (2026-09-22)

### Bug Fixes

* **metadata,cli,specs:** one reader, one declaration, and a checked manifest ([#1402](https://github.com/ttoss/soat/issues/1402)) ([6196579](https://github.com/ttoss/soat/commit/6196579d32640967dd6b5e43bd2d0d42d6d15b4b)), closes [#1398](https://github.com/ttoss/soat/issues/1398) [#1398](https://github.com/ttoss/soat/issues/1398)
* **server:** formation plan/apply agreement, run/session tool_context clearing, test module ceiling ([#1388](https://github.com/ttoss/soat/issues/1388)) ([77d2ddd](https://github.com/ttoss/soat/commit/77d2ddda5967feac81bea920e9ad13eb256c61b7))

### Features

* **documents,files,conversations:** phase 1 of the two bags — the line, structured filters, one wire shape ([#1398](https://github.com/ttoss/soat/issues/1398)) ([12ac52b](https://github.com/ttoss/soat/commit/12ac52bca56f7eaad54688375aa603ff57cab9e9)), closes [#1389](https://github.com/ttoss/soat/issues/1389)
* **documents,memories:** conditional writes at the call sites ([#1392](https://github.com/ttoss/soat/issues/1392)) ([4b02c1c](https://github.com/ttoss/soat/commit/4b02c1c1051959baea9782509a34b9e6f5f7772d))
* **memories:** retract a fact that stopped holding ([#1393](https://github.com/ttoss/soat/issues/1393)) ([5529d39](https://github.com/ttoss/soat/commit/5529d39c59cf5fd4ba965dac22e18f83bf2338bb)), closes [#1389](https://github.com/ttoss/soat/issues/1389)
* **metadata-schemas:** declare what a resource's metadata must satisfy ([#1394](https://github.com/ttoss/soat/issues/1394)) ([4535228](https://github.com/ttoss/soat/commit/453522877692bcfc9ed8dce411ac94b1c1bd35f2)), closes [#1389](https://github.com/ttoss/soat/issues/1389)
* **server:** single source of truth — the [Opus] roadmap items of [#1389](https://github.com/ttoss/soat/issues/1389) ([#1390](https://github.com/ttoss/soat/issues/1390)) ([41e08cd](https://github.com/ttoss/soat/commit/41e08cdef4fccb39dd210d476d2059a155634e33))
* **tags,exports,documents:** phase 2 of the two bags — a bounded bag, one exporter, typed relations ([#1400](https://github.com/ttoss/soat/issues/1400)) ([9644c53](https://github.com/ttoss/soat/commit/9644c539870ebdd26b3603fec54d15159e78bf2d))

### Performance Improvements

* **postgresdb:** index every tag bag for containment ([#1399](https://github.com/ttoss/soat/issues/1399)) ([6afe259](https://github.com/ttoss/soat/commit/6afe25997c53b7bd7b4aed228861955fa0243c0e))

# [0.57.0](https://github.com/ttoss/soat/compare/v0.56.0...v0.57.0) (2026-09-21)

### Bug Fixes

* **orchestrations:** make a run's tool_context write-only ([#1384](https://github.com/ttoss/soat/issues/1384)) ([ffaf83d](https://github.com/ttoss/soat/commit/ffaf83d2f3b95b372984f5688a9c4f96ae6b16f0))

### Features

* **agents,triggers:** expose rrf tuning on knowledge_config and tool_context on a trigger ([#1383](https://github.com/ttoss/soat/issues/1383)) ([b98fb53](https://github.com/ttoss/soat/commit/b98fb5359525fb98dc20001712a93337cb8917f1)), closes [ttoss/soat#553](https://github.com/ttoss/soat/issues/553) [ttoss/soat#558](https://github.com/ttoss/soat/issues/558)
* **projects:** refuse an unpriced model behind require_priced_model ([#1382](https://github.com/ttoss/soat/issues/1382)) ([1af27ff](https://github.com/ttoss/soat/commit/1af27ff10786913e168cf592ec5b8068ca07cac0))

# [0.56.0](https://github.com/ttoss/soat/compare/v0.55.0...v0.56.0) (2026-09-20)

### Bug Fixes

* five defects across knowledge, conversations and orchestrations ([#1379](https://github.com/ttoss/soat/issues/1379)) ([ad473c2](https://github.com/ttoss/soat/commit/ad473c2278d54de425240a6c1e7e8c425faf53f4)), closes [#1374](https://github.com/ttoss/soat/issues/1374) [#1375](https://github.com/ttoss/soat/issues/1375) [#1376](https://github.com/ttoss/soat/issues/1376) [#1377](https://github.com/ttoss/soat/issues/1377) [#1378](https://github.com/ttoss/soat/issues/1378) [#1374](https://github.com/ttoss/soat/issues/1374) [#1375](https://github.com/ttoss/soat/issues/1375) [#1376](https://github.com/ttoss/soat/issues/1376) [#1377](https://github.com/ttoss/soat/issues/1377) [#1378](https://github.com/ttoss/soat/issues/1378)

### BREAKING CHANGES

* an `agent` node with an `output_schema` produced the parsed
  object as its artifact; it now produces `{ content, object }`. A
  `state_mapping` or `nodes.<id>` read of `{"var": "output.<field>"}` on such a
  node becomes `{"var": "output.object.<field>"}`. A node without a schema keeps
  `output.content` and gains `output.object`.

# [0.55.0](https://github.com/ttoss/soat/compare/v0.54.0...v0.55.0) (2026-09-20)

* feat(documents)!: key a nameless document by its own id (#1371) ([04f74fe](https://github.com/ttoss/soat/commit/04f74fe40bac6d245614d25ec32fd13cb3459d77)), closes [#1371](https://github.com/ttoss/soat/issues/1371) [#1367](https://github.com/ttoss/soat/issues/1367)
* feat(documents)!: reserve /.system/ for runtime-written files and make conversation embedding opt-in (#1369) ([2a9c9f3](https://github.com/ttoss/soat/commit/2a9c9f3852ab4d6c8b44be6f3adff8f66f3ed7f9)), closes [#1369](https://github.com/ttoss/soat/issues/1369) [#1366](https://github.com/ttoss/soat/issues/1366) [#1368](https://github.com/ttoss/soat/issues/1368)

### Features

* **conversations:** stamp turns with their conversation, actor, agent and role ([#1370](https://github.com/ttoss/soat/issues/1370)) ([b531680](https://github.com/ttoss/soat/commit/b531680cf24162c8359a3c6516ff8a9acc879f12)), closes [#1368](https://github.com/ttoss/soat/issues/1368)

### BREAKING CHANGES

* a bare knowledge query, an unfiltered GET /documents and an
  unfiltered GET /files no longer return runtime-written rows; name a path prefix
  under /.system/ to include them. Conversation turns are no longer embedded
  unless the conversation or its project opts in. Trace objects move from
  /traces/ to /.system/traces/. Rows written before this are not migrated: a
  trace object already at /traces/ stays there and is still reached by
  `file_id`, and a conversation message document written earlier keeps its null
  path, so both keep appearing in an unfiltered listing.
* a document created with neither `path` nor `filename` now
  reports `path: "/<document_id>.txt"` rather than `null`, and `filename:
  "<document_id>.txt"` rather than `"document.txt"`.

# [0.54.0](https://github.com/ttoss/soat/compare/v0.53.0...v0.54.0) (2026-09-18)

### Features

* **server:** activity filters, run-start idempotency, and unavailable-tool notes ([#1364](https://github.com/ttoss/soat/issues/1364)) ([ef27dcf](https://github.com/ttoss/soat/commit/ef27dcfd35f39ae6e50acc45551a55543bc1097a))

# [0.53.0](https://github.com/ttoss/soat/compare/v0.52.0...v0.53.0) (2026-09-17)

* feat(webhooks)!: sign deliveries under X-Soat-Signature, not X-Soat-Signature-V2 (#1357) ([eb57022](https://github.com/ttoss/soat/commit/eb57022827db5f8c39f59d1e9ea27ef143a85cc8)), closes [#1357](https://github.com/ttoss/soat/issues/1357)

### BREAKING CHANGES

* outbound webhook deliveries are signed under
  X-Soat-Signature (t=<unix>,v1=<hex>) instead of X-Soat-Signature-V2.

# [0.52.0](https://github.com/ttoss/soat/compare/v0.51.0...v0.52.0) (2026-09-17)

* feat(memories)!: replace agent-side extraction with memory rules on the store (#1328) ([c3a4ed9](https://github.com/ttoss/soat/commit/c3a4ed9c5adb1486fae082ac7f09ac1c6758d03d)), closes [#1328](https://github.com/ttoss/soat/issues/1328)

### Bug Fixes

* **iam:** authorize agent routes against the agent, not its project ([#1336](https://github.com/ttoss/soat/issues/1336)) ([063fa51](https://github.com/ttoss/soat/commit/063fa519eb58d7f32b7bbc88c23afa17f76cd880)), closes [#1029](https://github.com/ttoss/soat/issues/1029)
* **iam:** authorize item routes against the resource SRN across 13 modules ([#1341](https://github.com/ttoss/soat/issues/1341)) ([ae6c585](https://github.com/ttoss/soat/commit/ae6c585d6a3276fa0bb0d7389100056abb535ee6)), closes [#1339](https://github.com/ttoss/soat/issues/1339) [#906](https://github.com/ttoss/soat/issues/906)
* **iam:** evaluate the write_memory boundary against the target store ([#1330](https://github.com/ttoss/soat/issues/1330)) ([347bfd1](https://github.com/ttoss/soat/commit/347bfd15187ce13de3b0b40045e44ef423ed5953)), closes [#1323](https://github.com/ttoss/soat/issues/1323)
* **iam:** hide a write refusal across a tenant boundary ([#1342](https://github.com/ttoss/soat/issues/1342)) ([8e92cc4](https://github.com/ttoss/soat/commit/8e92cc49435ed50246a5c74b0ddf12c62d952184)), closes [#1339](https://github.com/ttoss/soat/issues/1339) [#1029](https://github.com/ttoss/soat/issues/1029) [#1029](https://github.com/ttoss/soat/issues/1029) [#1339](https://github.com/ttoss/soat/issues/1339)
* **iam:** hide a write refusal from a caller who reaches no project either ([#1344](https://github.com/ttoss/soat/issues/1344)) ([225bde2](https://github.com/ttoss/soat/commit/225bde2a99f11a57f4f8ef7e3f8011fefbe03e86)), closes [#1342](https://github.com/ttoss/soat/issues/1342) [#1339](https://github.com/ttoss/soat/issues/1339)

### Features

* **iam:** scope builtin tool boundary checks to the resource a call names ([#1334](https://github.com/ttoss/soat/issues/1334)) ([05adb8e](https://github.com/ttoss/soat/commit/05adb8e08a58e1d072211e3f78fefe624689cd27)), closes [#1330](https://github.com/ttoss/soat/issues/1330) [#1323](https://github.com/ttoss/soat/issues/1323)
* **knowledge:** report which channels ranked each search result ([#1340](https://github.com/ttoss/soat/issues/1340)) ([50c45db](https://github.com/ttoss/soat/commit/50c45dbb23c534321e10f160a73228ef3964e587)), closes [#1338](https://github.com/ttoss/soat/issues/1338)
* **memories:** let a caller declare the supersede, not only cosine ([#1350](https://github.com/ttoss/soat/issues/1350)) ([5372d14](https://github.com/ttoss/soat/commit/5372d1437b0cfaabb94cbc7bd50f0f813d0fbaef)), closes [#1331](https://github.com/ttoss/soat/issues/1331)

### BREAKING CHANGES

* `knowledge_config.extraction` is removed from agents, and with
  it the per-turn `extract` flag on `POST /agents/:id/generate` — it was defined
  as an override of the field that is gone. Both are now rejected as unknown
  fields rather than accepted and ignored. The migration turns every agent with
  an enabled `extraction` and a `write_memory_store_id` into one rule on that
  store before stripping the field, so behaviour changes only where several
  agents wrote to one store — the case that was invisible before.

  `memory_assertions.rule_id` is now a foreign key into `memory_rules`, exposed
  as the rule's public id rather than an integer, and populated on every firing.
  `generations.extraction` is keyed by rule id, because a store may have several
  rules and one flat pair of counts cannot say which produced them.

  The issue's `source_tags` selector is not implemented: agents carry no `tags`
  column, so it has nothing to match against. `source_agent_ids` is the selector.

# [0.51.0](https://github.com/ttoss/soat/compare/v0.50.0...v0.51.0) (2026-09-16)

* feat(memories)!: record every write as an assertion and replace merge with supersede (#1326) ([b100847](https://github.com/ttoss/soat/commit/b100847cc323fcfe9f00bdd216c9312c05036902)), closes [#1326](https://github.com/ttoss/soat/issues/1326) [#1324](https://github.com/ttoss/soat/issues/1324) [#1322](https://github.com/ttoss/soat/issues/1322)

### BREAKING CHANGES

* the `updated` write outcome is gone from
  `MemoryWriteResult.action`, and `Memory.content` / `Memory.embedding` move to a
  shared row. The migration runs under the ledger; `sync --alter` cannot perform
  it.

# [0.50.0](https://github.com/ttoss/soat/compare/v0.49.1...v0.50.0) (2026-09-16)

* feat(server)!: versioned migrations and a pre-deploy schema step (#1321) ([1a6fd61](https://github.com/ttoss/soat/commit/1a6fd61ce7a94931323293002bdd9f39c8ada173)), closes [#1321](https://github.com/ttoss/soat/issues/1321) [#548](https://github.com/ttoss/soat/issues/548)

* refactor(memories)!: memory/memory store rename, simplified provenance, and removal of the memory_write node (#1320) ([708ab71](https://github.com/ttoss/soat/commit/708ab71dfedfd328265ce57a5b22afee64c2aba6)), closes [#1320](https://github.com/ttoss/soat/issues/1320) [#1319](https://github.com/ttoss/soat/issues/1319) [#1318](https://github.com/ttoss/soat/issues/1318)

### BREAKING CHANGES

* a deployment that relied on the boot-time `sync({ alter: true })` must
  run `node packages/server/dist/migrate.mjs run` as a pre-deploy step, or set
  `DB_SYNC=true` to let the process prepare the schema itself. Without either,
  the server refuses to start and names the migrations the database is missing.
* `memory_entries` is renamed to `memories` and the old
  `memories` to `memory_stores`, across REST paths, ids, IAM actions, SRN
  resource types, SDK accessors, CLI commands, MCP tools and formation resource
  types. `source_generation_id` and `source_conversation_id` are replaced by
  `source_id`, `superseded_by_entry_id` by `superseded_by_memory_id`, and
  `source_type` accepts only `manual` and `conversation`. No aliases are kept.
* the `memory_write` orchestration node type is removed.

## [0.49.1](https://github.com/ttoss/soat/compare/v0.49.0...v0.49.1) (2026-09-14)

### Bug Fixes

* **deps:** update all packages and remap the AI SDK's new provider faults ([#1309](https://github.com/ttoss/soat/issues/1309)) ([baf8f99](https://github.com/ttoss/soat/commit/baf8f9965ffc1983846d958ab03f5cf04428f51e)), closes [#1084](https://github.com/ttoss/soat/issues/1084)
* **openapi:** drop the no-op nullable from type-less schemas ([#1311](https://github.com/ttoss/soat/issues/1311)) ([3d31b5a](https://github.com/ttoss/soat/commit/3d31b5a508a91116c310a0e0e1a5328dd8f47a38))

# [0.49.0](https://github.com/ttoss/soat/compare/v0.48.0...v0.49.0) (2026-09-13)

### Bug Fixes

* **agents:** never drop an mcp tool listing silently ([#1296](https://github.com/ttoss/soat/issues/1296)) ([4bf7128](https://github.com/ttoss/soat/commit/4bf71287f34944eaeaa9b2a3fd205b47312abd77))
* **agents:** read the MCP protocol on both sides, single-source the error envelope, enforce the module ceiling ([#1302](https://github.com/ttoss/soat/issues/1302)) ([11b1c0f](https://github.com/ttoss/soat/commit/11b1c0fbc64e9ebc490cd085780252d1e667de17)), closes [#1301](https://github.com/ttoss/soat/issues/1301)

### Features

* **knowledge:** hybrid lexical + vector search fused by reciprocal rank ([#1294](https://github.com/ttoss/soat/issues/1294)) ([c1e16b3](https://github.com/ttoss/soat/commit/c1e16b381700f802c4f12cb1ecdb42cd99356dfc)), closes [#1272](https://github.com/ttoss/soat/issues/1272)
* **knowledge:** recency blend for memory results in knowledge search ([#1295](https://github.com/ttoss/soat/issues/1295)) ([81dcd33](https://github.com/ttoss/soat/commit/81dcd3309598968b88e023a8e72574cb94a194d2)), closes [#1273](https://github.com/ttoss/soat/issues/1273) [#1294](https://github.com/ttoss/soat/issues/1294)
* **usage:** one token shape at every altitude, plus tool_surface ([#1305](https://github.com/ttoss/soat/issues/1305)) ([6673f67](https://github.com/ttoss/soat/commit/6673f674c93d063fb2c4251ab26b362ff5fb8c04)), closes [#1300](https://github.com/ttoss/soat/issues/1300)

# [0.48.0](https://github.com/ttoss/soat/compare/v0.47.0...v0.48.0) (2026-09-12)

### Bug Fixes

* **docs:** make every REST operation description unique and enforce it ([#1291](https://github.com/ttoss/soat/issues/1291)) ([14446f2](https://github.com/ttoss/soat/commit/14446f2d7de42d9db16e272f42d55e93567a9d0d))

### Features

* **agents:** add opt-in prompt caching, with cache writes metered separately ([#1290](https://github.com/ttoss/soat/issues/1290)) ([8c93eb6](https://github.com/ttoss/soat/commit/8c93eb6aa434c36320d0bcfacb0a986112d4a28e))
* **knowledge:** add the retrieval golden set and recall@k / MRR harness ([#1289](https://github.com/ttoss/soat/issues/1289)) ([033c1a0](https://github.com/ttoss/soat/commit/033c1a0ffb415ba07df420342e89784afeb949ad)), closes [#1271](https://github.com/ttoss/soat/issues/1271)

# [0.47.0](https://github.com/ttoss/soat/compare/v0.46.0...v0.47.0) (2026-09-12)

* fix(iam)!: validate condition keys against the keys the platform supplies (#1283) ([381c8c0](https://github.com/ttoss/soat/commit/381c8c00956a7f623d0c165dd03ce64dc34761be)), closes [#1283](https://github.com/ttoss/soat/issues/1283)
* feat(sessions)!: honor `soat:ResourceTag` conditions on session routes (#1282) ([53fa24c](https://github.com/ttoss/soat/commit/53fa24c1ec2d152409c139aaa8148017d8524fd2)), closes [#1282](https://github.com/ttoss/soat/issues/1282) [#1278](https://github.com/ttoss/soat/issues/1278)
* feat(knowledge,memories)!: one key-value `tags` filter across both stores (#1275) ([f0691c9](https://github.com/ttoss/soat/commit/f0691c9dd14f7b1bee24b60d2c33002315a514b4)), closes [#1275](https://github.com/ttoss/soat/issues/1275)

### Bug Fixes

* **iam:** apply compiled policy conditions on documents, files and knowledge search ([#1285](https://github.com/ttoss/soat/issues/1285)) ([4d43f56](https://github.com/ttoss/soat/commit/4d43f5622499f39229a1470c0ce210945c7fd0a9)), closes [#1284](https://github.com/ttoss/soat/issues/1284) [#1284](https://github.com/ttoss/soat/issues/1284)

### Features

* **memories:** honor `soat:ResourceTag` conditions on memories and memory entries ([#1286](https://github.com/ttoss/soat/issues/1286)) ([595d4d2](https://github.com/ttoss/soat/commit/595d4d2c04aeadf4b99df404ec235b760d2a34ab)), closes [#1275](https://github.com/ttoss/soat/issues/1275) [#1279](https://github.com/ttoss/soat/issues/1279)
* **tags:** one mechanism for every tagged resource ([#1281](https://github.com/ttoss/soat/issues/1281)) ([5a7ce6a](https://github.com/ttoss/soat/commit/5a7ce6a9a71c1f49d0091be67e2635ef506d2bb7)), closes [#1278](https://github.com/ttoss/soat/issues/1278) [#1279](https://github.com/ttoss/soat/issues/1279) [#1277](https://github.com/ttoss/soat/issues/1277) [#1276](https://github.com/ttoss/soat/issues/1276)

### BREAKING CHANGES

* **memories:** a policy condition on memories or memory entries is now
  enforced on their list routes and on knowledge search, and a resource carrying
  no tags is no longer filtered out by a `StringNotEquals` condition. A caller
  whose policy excluded memory rows was receiving them; a caller whose policy
  should have returned untagged rows was not.
* **iam:** a policy condition or SRN restriction on documents, files or
  knowledge search is now enforced on list and search results. A caller whose
  policy excluded rows was receiving them; that caller now sees the narrower set
  the policy always described.
* An IAM `condition` may only name `soat:ResourceType` or
  `soat:ResourceTag/<tag>`. A policy write carrying any other context key is
  `400 VALIDATION_FAILED`, and an agent `boundary_policy` carrying one is
  invalid, which denies every action it gates.
* memory and memory-entry `tags` are key-value objects, not
  string arrays, on every read and write path (REST, SDK, CLI, MCP, formations,
  the orchestration `memory_write` node). `memory_tags` on knowledge search and
  on `knowledge_config` is replaced by `tags`. Stored tag literals convert
  cleanly, but a saved glob filter has no key-value equivalent and must be
  rewritten as exact pairs. Run
  packages/postgresdb/migrations/2026-09-11-memory-tags-to-jsonb.sql before
  deploying this release.
* session routes now enforce the `resource` segment of an IAM
  policy. A statement granting a session action with a `resource` narrower than
  `*` (an SRN naming another project, another resource type, or another session
  id) was never compared against the session before and so worked by accident;
  it is now enforced and such a request becomes `403`. A statement conditioned on
  `soat:ResourceTag/<key>` was ignored and is now evaluated, which can both grant
  and refuse where it previously did neither. Policies granting session actions
  on `*` or on `srn:<project>:session:*` are unaffected.

# [0.46.0](https://github.com/ttoss/soat/compare/v0.45.0...v0.46.0) (2026-09-10)

* feat(server)!: narrow usage cost by any id or value, and validate query strings (#1265) ([d8c656d](https://github.com/ttoss/soat/commit/d8c656d1410c38292a84551f521bba3b9cd197fc)), closes [#1265](https://github.com/ttoss/soat/issues/1265)

### BREAKING CHANGES

* the usage aggregate's `meter_type`, `session_id` and
  `actor_id` move from the response's top level into a `filters` object
  carrying all thirteen narrowings, null when unset. At thirteen they would
  have outnumbered the figures, and a top-level `ai_provider_id` would have
  sat beside a per-group `ai_provider_id` meaning something else. Read
  `filters.meter_type` where `meter_type` was read before.

# [0.45.0](https://github.com/ttoss/soat/compare/v0.44.0...v0.45.0) (2026-09-09)

### Bug Fixes

* **server:** bound what one request can buffer and compute ([#1260](https://github.com/ttoss/soat/issues/1260)) ([2f7db20](https://github.com/ttoss/soat/commit/2f7db2027b49083272675e93fdac0d0b09419e2c))
* **server:** bound who may edit an approval and what may answer a tool call ([#1253](https://github.com/ttoss/soat/issues/1253)) ([6853a29](https://github.com/ttoss/soat/commit/6853a293e4f526e6adbaf2a70b42033ba11d7c94))
* **server:** close three authorization gaps ([#1257](https://github.com/ttoss/soat/issues/1257)) ([2c1dc23](https://github.com/ttoss/soat/commit/2c1dc23a282650fd03f717b4d71b361e61e99d41))
* **server:** formations never echo secret material ([#1256](https://github.com/ttoss/soat/issues/1256)) ([f83040a](https://github.com/ttoss/soat/commit/f83040ad329e044037ac4de78052ced664d01eb9))
* **server:** guardrails apply wherever a tool is called ([#1258](https://github.com/ttoss/soat/issues/1258)) ([d6a989a](https://github.com/ttoss/soat/commit/d6a989aebfcb6e43d33344ee7c9690ab060fcff2))
* **server:** keep credentials out of logs and out of tool reads ([#1262](https://github.com/ttoss/soat/issues/1262)) ([a4cb533](https://github.com/ttoss/soat/commit/a4cb5336d799abe3a9e46abe9c36db591239638f))

### Features

* **activity:** file an approval_created entry when an approval is raised ([#1263](https://github.com/ttoss/soat/issues/1263)) ([f3437f3](https://github.com/ttoss/soat/commit/f3437f31ff1b14d3ed8538bbf4cffb2be24de595)), closes [#1259](https://github.com/ttoss/soat/issues/1259)

# [0.44.0](https://github.com/ttoss/soat/compare/v0.43.0...v0.44.0) (2026-09-09)

### Bug Fixes

* **server:** a bedrock or vertex provider must carry its own credential ([#1246](https://github.com/ttoss/soat/issues/1246)) ([ac29b3b](https://github.com/ttoss/soat/commit/ac29b3b94bfeb0e30a3d73036d30013a380bb7d9)), closes [#1241](https://github.com/ttoss/soat/issues/1241)
* **server:** a pinned ai_provider_id must belong to the pinning project ([#1248](https://github.com/ttoss/soat/issues/1248)) ([07cb9cc](https://github.com/ttoss/soat/commit/07cb9cc6c736573441d491b41d8c766b331d84e7))
* **server:** withhold credential and authorization actions from agents ([#1251](https://github.com/ttoss/soat/issues/1251)) ([fbe27de](https://github.com/ttoss/soat/commit/fbe27de526962dab57206223d8b5d4e74c85510b))

### Features

* **server:** cap the stored corpus with a storage_bytes quota metric ([#1252](https://github.com/ttoss/soat/issues/1252)) ([c804b9f](https://github.com/ttoss/soat/commit/c804b9f8e30d1d88e72f879ea9a50bf22f8dfad9)), closes [#1249](https://github.com/ttoss/soat/issues/1249)
* **usage:** meter what evaluations store in the storage footprint ([#1250](https://github.com/ttoss/soat/issues/1250)) ([f419497](https://github.com/ttoss/soat/commit/f419497527962f4fb4a075f6b026b50669360b3b)), closes [#1247](https://github.com/ttoss/soat/issues/1247)

# [0.43.0](https://github.com/ttoss/soat/compare/v0.42.0...v0.43.0) (2026-09-08)

### Bug Fixes

* **server:** guard every outbound request to a tenant-chosen URL ([#1241](https://github.com/ttoss/soat/issues/1241)) ([dbda5b9](https://github.com/ttoss/soat/commit/dbda5b92021bd7762863485bbb41963143daa2fd))

### Features

* **orchestrations,tasks:** filter the run and task listings by what is still live ([#1243](https://github.com/ttoss/soat/issues/1243)) ([f2fa0ec](https://github.com/ttoss/soat/commit/f2fa0ecd5c14fa9dee910aecaad67e17557f0f3b)), closes [#1242](https://github.com/ttoss/soat/issues/1242)
* **server:** scope a cost_usd quota to one meter type ([#1244](https://github.com/ttoss/soat/issues/1244)) ([08b18cf](https://github.com/ttoss/soat/commit/08b18cfcacea1fa98f950c0482474e1cba8035a0)), closes [#1240](https://github.com/ttoss/soat/issues/1240)

# [0.42.0](https://github.com/ttoss/soat/compare/v0.41.0...v0.42.0) (2026-09-08)

### Features

* **server:** pause a run or a task in flight, resumable from its checkpoint ([#1238](https://github.com/ttoss/soat/issues/1238)) ([1f6c03f](https://github.com/ttoss/soat/commit/1f6c03f48e53dff886a5149beac83804dd884c59)), closes [#1237](https://github.com/ttoss/soat/issues/1237) [#1237](https://github.com/ttoss/soat/issues/1237)

# [0.41.0](https://github.com/ttoss/soat/compare/v0.40.2...v0.41.0) (2026-09-08)

### Bug Fixes

* **server:** report a partly-priced cost window instead of enforcing a fraction of it ([#1234](https://github.com/ttoss/soat/issues/1234)) ([4966850](https://github.com/ttoss/soat/commit/4966850e151ae4a33da2e2c5867c83c16e6e45ef)), closes [#1201](https://github.com/ttoss/soat/issues/1201) [#1228](https://github.com/ttoss/soat/issues/1228)

### Features

* **server:** publish a chunk_count component on the storage meter ([#1233](https://github.com/ttoss/soat/issues/1233)) ([1039283](https://github.com/ttoss/soat/commit/1039283781e5ec478ae07dcc079be38b9d010f0f)), closes [#1232](https://github.com/ttoss/soat/issues/1232)

## [0.40.2](https://github.com/ttoss/soat/compare/v0.40.1...v0.40.2) (2026-09-07)

### Bug Fixes

* **server:** sweep once at scheduler start, so a daily sweep is not lost to a restart ([#1230](https://github.com/ttoss/soat/issues/1230)) ([60815e5](https://github.com/ttoss/soat/commit/60815e533defa82e5163ffcf8fbca0bf223f2667)), closes [#1229](https://github.com/ttoss/soat/issues/1229)

## [0.40.1](https://github.com/ttoss/soat/compare/v0.40.0...v0.40.1) (2026-09-07)

### Bug Fixes

* **postgresdb:** index both vector columns for approximate nearest-neighbour search ([#1222](https://github.com/ttoss/soat/issues/1222)) ([5961fe1](https://github.com/ttoss/soat/commit/5961fe11bf6c60efc154de91421d4cc299de8335)), closes [#1220](https://github.com/ttoss/soat/issues/1220)

# [0.40.0](https://github.com/ttoss/soat/compare/v0.39.0...v0.40.0) (2026-09-06)

* feat(server)!: count entities on usage totals, and rename the module's misleading vocabulary (#1217) ([d7a2c08](https://github.com/ttoss/soat/commit/d7a2c08af18ee9c691f5103cefb8b0e7054de6b8)), closes [#1217](https://github.com/ttoss/soat/issues/1217) [#1216](https://github.com/ttoss/soat/issues/1216)

### Bug Fixes

* **server:** make the storage layout a type, not a convention ([#1218](https://github.com/ttoss/soat/issues/1218)) ([b558c2a](https://github.com/ttoss/soat/commit/b558c2a34a8384d52fae9b21c6aa5a23e08240ec))

### BREAKING CHANGES

* the usage module's public vocabulary is renamed, with no
  aliases.

  - `GET /api/v1/usage/meters` -> `GET /api/v1/usage/events`
    (`listUsageMeters` -> `listUsageEvents`, `soat list-usage-events`)
  - `GET /api/v1/usage` -> `GET /api/v1/usage/aggregate`
    (`getUsage` -> `getUsageAggregate`, `soat get-usage-aggregate`)
  - IAM: `usage:ListUsageMeters` -> `usage:ListEvents`,
    `usage:GetUsage` -> `usage:GetAggregate`
  - `group_by=run` -> `group_by=orchestration_run`
  - guardrail runtime variables: `runtime.usage.run_tokens` /
    `run_cost_usd` -> `runtime.usage.orchestration_run_tokens` /
    `orchestration_run_cost_usd`; `runtime.run.node_attempt` / `tool_calls` ->
    `runtime.orchestration_run.node_attempt` / `tool_calls`
  - `max_run_depth` -> `max_orchestration_run_depth` (project),
    `run_depth` -> `orchestration_run_depth` (orchestration run)
  - one `UsageTotals` component now shapes a receipt's `totals` (replacing its
    five flattened `total_*` fields), an aggregate bucket, and a run's `usage` /
    `usage_own`; `RunUsageTotals` and `StartRunRequest` are gone

  Stored documents carrying a renamed platform-owned string are rewritten at
  boot by `backfillUsageRenames`, wired in beside the knowledge-config backfill:
  policy `action` arrays, guardrail documents and their version snapshots, and
  the policy/guardrail resources of a formation template. Idempotent and
  prefiltered in SQL, so a converged database reads no rows. Without it a stored
  `Allow` would grant nothing, a `Deny` would deny nothing, and a per-run
  guardrail ceiling would trip on every call.

# [0.39.0](https://github.com/ttoss/soat/compare/v0.38.1...v0.39.0) (2026-09-06)

### Features

* **server:** price embeddings from configuration, not the price book ([#1214](https://github.com/ttoss/soat/issues/1214)) ([b1ab0fd](https://github.com/ttoss/soat/commit/b1ab0fd6dcb9c47d376666081b6609c06a07999f)), closes [#1211](https://github.com/ttoss/soat/issues/1211) [#1213](https://github.com/ttoss/soat/issues/1213) [#1213](https://github.com/ttoss/soat/issues/1213)

## [0.38.1](https://github.com/ttoss/soat/compare/v0.38.0...v0.38.1) (2026-09-06)

### Bug Fixes

* **server:** meter embedding calls so their spend reaches usage and quotas ([#1211](https://github.com/ttoss/soat/issues/1211)) ([e228962](https://github.com/ttoss/soat/commit/e2289626a9ce8d726d9e5bb101eeb02aeb8819fb)), closes [#1208](https://github.com/ttoss/soat/issues/1208)

# [0.38.0](https://github.com/ttoss/soat/compare/v0.37.1...v0.38.0) (2026-09-05)

* feat(server)!: count, paginate and SQL-aggregate the usage rollup (#1206) ([2f8aaa3](https://github.com/ttoss/soat/commit/2f8aaa32d4650d903305edf9f1c7ebd71a147b7d)), closes [#1206](https://github.com/ttoss/soat/issues/1206) [#1204](https://github.com/ttoss/soat/issues/1204)

### Bug Fixes

* **server:** name the refused price row in the error meta ([#1205](https://github.com/ttoss/soat/issues/1205)) ([10845bd](https://github.com/ttoss/soat/commit/10845bd07af04b6b8f2b275651f368c7a712b1fc)), closes [#1203](https://github.com/ttoss/soat/issues/1203)

### BREAKING CHANGES

* `groups` on `GET /v1/usage` is now a paginated envelope rather
  than a bare array. Read `groups.data` for the buckets and `groups.total` for
  their count.

## [0.37.1](https://github.com/ttoss/soat/compare/v0.37.0...v0.37.1) (2026-09-03)

### Bug Fixes

* **server:** read the AI meter alone for a cost quota's pricing blackout ([#1201](https://github.com/ttoss/soat/issues/1201)) ([4c51067](https://github.com/ttoss/soat/commit/4c51067ed5216c72ea38b2d590f678135f9ed6ec))

# [0.37.0](https://github.com/ttoss/soat/compare/v0.36.0...v0.37.0) (2026-09-03)

* refactor(server)!: snake_case stop condition types, delete meta and tool context identity keys (#1199) ([f9066cf](https://github.com/ttoss/soat/commit/f9066cffbae092491f2a7c70eadd747569a84903)), closes [#1199](https://github.com/ttoss/soat/issues/1199)

### Bug Fixes

* **orchestrations:** bound loop / sub_orchestration nesting depth ([#1197](https://github.com/ttoss/soat/issues/1197)) ([d222f14](https://github.com/ttoss/soat/commit/d222f147d9da56844a09a899372fc2eb3d21b566))
* **server:** defer replace-cleanup until dependents are re-pointed, and report a leak ([#1195](https://github.com/ttoss/soat/issues/1195)) ([35552f0](https://github.com/ttoss/soat/commit/35552f025dcde4a9e709aad95aabadefaa778c78)), closes [#1194](https://github.com/ttoss/soat/issues/1194) [#1193](https://github.com/ttoss/soat/issues/1193)
* **server:** let a first price take effect immediately ([#1196](https://github.com/ttoss/soat/issues/1196)) ([#1198](https://github.com/ttoss/soat/issues/1198)) ([1de10be](https://github.com/ttoss/soat/commit/1de10bec520b1791ea8af864148123adca17d86a))

### BREAKING CHANGES

* agents declaring hasToolCall or maxChainGenerations stop
  conditions are refused on write; tool endpoints must read the
  X-Soat-Context-session_id, -actor_id and -actor_external_id headers.

# [0.36.0](https://github.com/ttoss/soat/compare/v0.35.0...v0.36.0) (2026-09-02)

* fix(server)!: authorize every formation resource, and scope template id lookups to the project (#1190) ([c856519](https://github.com/ttoss/soat/commit/c856519bd97c2534f08c30db2fdb144f13ec0f59)), closes [#1190](https://github.com/ttoss/soat/issues/1190) [#1181](https://github.com/ttoss/soat/issues/1181) [#1180](https://github.com/ttoss/soat/issues/1180)

### Features

* **generations,usage:** name the provider that served each model value ([#1189](https://github.com/ttoss/soat/issues/1189)) ([4638071](https://github.com/ttoss/soat/commit/463807183cf6bab9995ef9c668ab7f911273bb91)), closes [#1188](https://github.com/ttoss/soat/issues/1188)

### BREAKING CHANGES

* a trigger declared in a formation template now fires as the
  caller who deployed it rather than the project owner. A firing can no longer
  exceed that caller's permissions, and — as for any trigger whose creator is gone
  — deleting them leaves firings failing `409 TRIGGER_CREATOR_UNAVAILABLE` instead
  of running as the owner. Re-deploying as a different caller re-points the run-as
  identity at them.

# [0.35.0](https://github.com/ttoss/soat/compare/v0.34.0...v0.35.0) (2026-09-02)

### Features

* **website:** redesign the homepage around what SOAT is ([#1186](https://github.com/ttoss/soat/issues/1186)) ([266ce1a](https://github.com/ttoss/soat/commit/266ce1aae5be9a96edb37f9dcd51b835840a1dc2))

# [0.34.0](https://github.com/ttoss/soat/compare/v0.33.1...v0.34.0) (2026-09-01)

* feat(server)!: tell a resource-type handler which project, on every request (#1183) ([90a44f5](https://github.com/ttoss/soat/commit/90a44f5faee9581583850ecccc88a38e1bb6c974)), closes [#1183](https://github.com/ttoss/soat/issues/1183) [#1078](https://github.com/ttoss/soat/issues/1078)
* feat(server)!: refuse an unenforceable cost cap, and give a project its own chain budget (#1176) ([bd853d8](https://github.com/ttoss/soat/commit/bd853d8a0757e68871ce018accbf759130feb521)), closes [#1176](https://github.com/ttoss/soat/issues/1176) [#1164](https://github.com/ttoss/soat/issues/1164) [#811](https://github.com/ttoss/soat/issues/811) [#1167](https://github.com/ttoss/soat/issues/1167)
* feat(server)!: run a resumed turn under the agent's tool_choice, and bound it (#1174), closes [#1174](https://github.com/ttoss/soat/issues/1174) [#1170](https://github.com/ttoss/soat/issues/1170)
* feat(server)!: require a stop condition when tool_choice forces a tool (#1170) ([ed05e35](https://github.com/ttoss/soat/commit/ed05e356228370e31531c6db3d6a39bbdb3e7119)), closes [#1170](https://github.com/ttoss/soat/issues/1170)

### Bug Fixes

* **server:** enforce a formation property's declared enum ([#1166](https://github.com/ttoss/soat/issues/1166)) ([37c3dfb](https://github.com/ttoss/soat/commit/37c3dfb8c1f2c0247504b50bef020470410af296))
* **server:** let a continuation conclude instead of re-entering the forced-tool loop ([#1163](https://github.com/ttoss/soat/issues/1163)) ([3a6a745](https://github.com/ttoss/soat/commit/3a6a745574c33ba8871f74897ea1c24b63b310f6)), closes [#1161](https://github.com/ttoss/soat/issues/1161)
* **server:** terminate an unattended expiry, and make stop_conditions actually stop the loop ([#1167](https://github.com/ttoss/soat/issues/1167)) ([e2f1c3b](https://github.com/ttoss/soat/commit/e2f1c3bd0757b87dd35de03766b9a3585579f78e)), closes [#811](https://github.com/ttoss/soat/issues/811)

### Features

* **server:** bound continuation chains and name step exhaustion ([#1161](https://github.com/ttoss/soat/issues/1161)) ([08ac51d](https://github.com/ttoss/soat/commit/08ac51d31a9887b63a9166f7045dfbedfbe59164))
* **server:** carry tool_context on direct tool calls, and bound what a child run inherits ([#1178](https://github.com/ttoss/soat/issues/1178)) ([1a0a17f](https://github.com/ttoss/soat/commit/1a0a17f4fa5a64013c7adb2596e0f76228211740)), closes [#1148](https://github.com/ttoss/soat/issues/1148) [#1148](https://github.com/ttoss/soat/issues/1148) [850/#851](https://github.com/ttoss/soat/issues/851) [#1148](https://github.com/ttoss/soat/issues/1148) [#1151](https://github.com/ttoss/soat/issues/1151) [#1153](https://github.com/ttoss/soat/issues/1153)
* **server:** key the continuation budget on an identity nothing else rewrites ([#1162](https://github.com/ttoss/soat/issues/1162)) ([5aad198](https://github.com/ttoss/soat/commit/5aad1982fcb0ce8ae43b767410bd6c978feef596))
* **server:** let an eval run carry a tool_context ([#1182](https://github.com/ttoss/soat/issues/1182)) ([fed3396](https://github.com/ttoss/soat/commit/fed33962f0fd1b58b5f946a3ceadaa11bafe2f33)), closes [#1150](https://github.com/ttoss/soat/issues/1150)
* **server:** make the continuation chain a record, and let an agent bound it ([#1168](https://github.com/ttoss/soat/issues/1168)) ([611a67c](https://github.com/ttoss/soat/commit/611a67c342662102420395ff76fc3572bd969d46)), closes [#1161](https://github.com/ttoss/soat/issues/1161) [#1165](https://github.com/ttoss/soat/issues/1165) [#1165](https://github.com/ttoss/soat/issues/1165) [#1161](https://github.com/ttoss/soat/issues/1161)

### BREAKING CHANGES

* `FormationModule`'s `update`, `delete`, `read` and
  `getAttributes` now require `projectId`, as does `performResourceDeletions`
  (which also takes an object argument) and `resolveFormationOutputs`. A
  registered type's handler now receives `project_id` on every request
  except `validate`; a handler that ignores it is unaffected.
* an `enforce`-mode `cost_usd` quota now refuses a generation
  with `409 QUOTA_UNENFORCEABLE` when the current window holds at least 3 metered
  events and none of them are priced, where it previously allowed the generation
  and only filed a `quota_unpriced` exception. Configure the price book for the
  models in use, or set `on_unpriced: "allow"` on the quota to accept
  unmeasurable spend explicitly (`monitor` mode also never blocks).
* an `enforce`-mode `cost_usd` quota now refuses a generation
  with `409 QUOTA_UNENFORCEABLE` when the current window metered usage but priced
  none of it, where it previously allowed the generation and only filed a
  `quota_unpriced` exception. Configure the price book for the models in use, or
  set the quota to `monitor` mode to keep the old behavior.
* an agent whose `tool_choice` forces a tool now forces the
  resumed turn too, and a resumption spends what is left of `max_steps` rather
  than a fresh budget. An agent that forces a client tool by name pauses again
  after each submit until the turn ends on its step budget; move the force into
  `step_rules` to force only the first call.
* creating or updating an agent with `tool_choice: "required"` (or
  a named tool) now requires a `hasToolCall` stop condition. Stored agents keep
  running — the chain budget is what bounds them — but are refused on their next
  write until they declare an exit, a version restore included, since restore
  re-validates the config it writes back.

## [0.33.1](https://github.com/ttoss/soat/compare/v0.33.0...v0.33.1) (2026-08-29)

### Bug Fixes

* **server:** declare every field the ai-provider listing returns ([#1159](https://github.com/ttoss/soat/issues/1159)) ([08aacd9](https://github.com/ttoss/soat/commit/08aacd9b03fdd339b2e214e94983ea1772a1e6f4))

# [0.33.0](https://github.com/ttoss/soat/compare/v0.32.0...v0.33.0) (2026-08-26)

### Bug Fixes

* **server:** make the exception auto-filer resilient to transient DB failures ([#1147](https://github.com/ttoss/soat/issues/1147)) ([cd001c6](https://github.com/ttoss/soat/commit/cd001c6f8dd945458a4f7dc6258d360659d8bff2)), closes [#1130](https://github.com/ttoss/soat/issues/1130)

### Features

* **server:** make a run's usage cover what it delegated, and attribute nested runs ([#1144](https://github.com/ttoss/soat/issues/1144)) ([9266a0c](https://github.com/ttoss/soat/commit/9266a0c865df6ad63b4ee3b158911960097981b7)), closes [#1135](https://github.com/ttoss/soat/issues/1135) [#1135](https://github.com/ttoss/soat/issues/1135)
* **server:** resolve {{context:}} in preset_parameters and carry a run's context to its tool nodes ([#1148](https://github.com/ttoss/soat/issues/1148)) ([1e920ab](https://github.com/ttoss/soat/commit/1e920abd3a9e015c4bd4361755dea38d0f23d641)), closes [TriangulosTecnologia/naturali.ai#345](https://github.com/TriangulosTecnologia/naturali.ai/issues/345) [TriangulosTecnologia/naturali.ai#345](https://github.com/TriangulosTecnologia/naturali.ai/issues/345)

### BREAKING CHANGES

* **server:** `usage` on an orchestration run now includes every nested run
  it started, at any depth; it previously covered the run's own nodes only. The
  previous meaning is available as `usage_own`, which is equal to `usage` for a
  run with no children. Callers summing `usage` over a list of runs must pass
  `nested=false` to avoid counting a child twice.

# [0.32.0](https://github.com/ttoss/soat/compare/v0.31.0...v0.32.0) (2026-08-26)

### Bug Fixes

* **server:** make preset_parameters a pin the caller cannot override ([#1141](https://github.com/ttoss/soat/issues/1141)) ([e345c77](https://github.com/ttoss/soat/commit/e345c7771a492b649ddff577ed248b57d0a41698)), closes [#965](https://github.com/ttoss/soat/issues/965)
* **server:** meter a run's tokens per attempt, and meter the tokens a failed turn already spent ([#1140](https://github.com/ttoss/soat/issues/1140)) ([15a699a](https://github.com/ttoss/soat/commit/15a699a6e3ef21f4e1a2f2edfcf04c42bb6bf083)), closes [#1138](https://github.com/ttoss/soat/issues/1138)

### Features

* **server:** let a registered resource type declare write-only properties ([#1142](https://github.com/ttoss/soat/issues/1142)) ([feb3956](https://github.com/ttoss/soat/commit/feb3956c5b8019a847c6f45153f43addb33273eb)), closes [#1078](https://github.com/ttoss/soat/issues/1078) [#1078](https://github.com/ttoss/soat/issues/1078)

# [0.31.0](https://github.com/ttoss/soat/compare/v0.30.1...v0.31.0) (2026-08-25)

### Bug Fixes

* **server:** retry the writes that get an event into the delivery outbox ([#1132](https://github.com/ttoss/soat/issues/1132)) ([4be8c96](https://github.com/ttoss/soat/commit/4be8c96c69f9ece8603c62749ed16cf62395f617)), closes [#1052](https://github.com/ttoss/soat/issues/1052) [#1130](https://github.com/ttoss/soat/issues/1130)

### Features

* **server:** let a caller label a run, an eval run and a task with metadata ([#1129](https://github.com/ttoss/soat/issues/1129)) ([3fa7b88](https://github.com/ttoss/soat/commit/3fa7b88e9a2e9548de476c486b042227057ac18f)), closes [TriangulosTecnologia/naturali.ai#342](https://github.com/TriangulosTecnologia/naturali.ai/issues/342) [#342](https://github.com/ttoss/soat/issues/342)
* **server:** let a deployment register custom formation resource types ([#1137](https://github.com/ttoss/soat/issues/1137)) ([197d5fd](https://github.com/ttoss/soat/commit/197d5fd3e3b72a7cd458d38d8d969fcbd9136fc5)), closes [#1078](https://github.com/ttoss/soat/issues/1078) [#1130](https://github.com/ttoss/soat/issues/1130)
* **server:** name the node behind every usage receipt line ([#1136](https://github.com/ttoss/soat/issues/1136)) ([9ec58d4](https://github.com/ttoss/soat/commit/9ec58d4e7efc94a9f8ffc9693b0e43e0282cba48)), closes [#1134](https://github.com/ttoss/soat/issues/1134)
* **triggers:** add an event trigger type ([#1133](https://github.com/ttoss/soat/issues/1133)) ([5abf1ab](https://github.com/ttoss/soat/commit/5abf1abaf192953cea3e98705dceb8af8b372096))

## [0.30.1](https://github.com/ttoss/soat/compare/v0.30.0...v0.30.1) (2026-08-25)

### Bug Fixes

* **server:** make the error envelope's hint and docs_url relayable ([#1127](https://github.com/ttoss/soat/issues/1127)) ([f043991](https://github.com/ttoss/soat/commit/f04399114e2b190569cbab35afd2c1e368b24896)), closes [ttoss/soat#1126](https://github.com/ttoss/soat/issues/1126) [#1126](https://github.com/ttoss/soat/issues/1126)

# [0.30.0](https://github.com/ttoss/soat/compare/v0.29.5...v0.30.0) (2026-08-24)

### Features

* **server:** reach an agent node's generation from an orchestration run ([#1123](https://github.com/ttoss/soat/issues/1123)) ([a4121a2](https://github.com/ttoss/soat/commit/a4121a25f02e21776c493ceab25daa9d0f95c50f))
* **website:** show CLI commands instead of REST endpoints on homepage ([#1121](https://github.com/ttoss/soat/issues/1121)) ([7876780](https://github.com/ttoss/soat/commit/7876780d4c6d857ae756ef16480f534ce079bd69))

## [0.29.5](https://github.com/ttoss/soat/compare/v0.29.4...v0.29.5) (2026-08-24)

### Features

* **website:** publish the trust anchor, developer, and entity signals an agent-readiness audit reads ([#1118](https://github.com/ttoss/soat/issues/1118)) ([4b08b3a](https://github.com/ttoss/soat/commit/4b08b3ad94247a8a50e247f17cdc55f2091e0666))

## [0.29.4](https://github.com/ttoss/soat/compare/v0.29.3...v0.29.4) (2026-08-24)

### Features

* **website:** send Vary: Accept, and trim the negotiation comments ([#1116](https://github.com/ttoss/soat/issues/1116)) ([cb8d037](https://github.com/ttoss/soat/commit/cb8d037b685e429623b1e31c3621748d43afd356)), closes [ttoss/ttoss#1206](https://github.com/ttoss/ttoss/issues/1206) [#1111](https://github.com/ttoss/soat/issues/1111)

## [0.29.3](https://github.com/ttoss/soat/compare/v0.29.2...v0.29.3) (2026-08-24)

### Bug Fixes

* **tutorials:** size the LLM-bound poll budgets from a measurement ([#1113](https://github.com/ttoss/soat/issues/1113)) ([9131806](https://github.com/ttoss/soat/commit/913180682eea676fb4433fdf7ad4a7a9cc90fe56))
* **website:** use the array form so responseHeaders reaches the template ([#1114](https://github.com/ttoss/soat/issues/1114)) ([31ef600](https://github.com/ttoss/soat/commit/31ef60079dbdaba221c308c04d4e909536bdf93b)), closes [#1111](https://github.com/ttoss/soat/issues/1111)

## [0.29.2](https://github.com/ttoss/soat/compare/v0.29.1...v0.29.2) (2026-08-23)

### Bug Fixes

* **website:** finish Markdown negotiation — Vary: Accept, and the 404 page's wording ([#1108](https://github.com/ttoss/soat/issues/1108)) ([0ce8158](https://github.com/ttoss/soat/commit/0ce8158cd66748477c1988cfe92b1d0c45356358)), closes [#1106](https://github.com/ttoss/soat/issues/1106) [#1106](https://github.com/ttoss/soat/issues/1106) [#1111](https://github.com/ttoss/soat/issues/1111) [ttoss/ttoss#1205](https://github.com/ttoss/ttoss/issues/1205)

## [0.29.1](https://github.com/ttoss/soat/compare/v0.29.0...v0.29.1) (2026-08-23)

**Note:** Version bump only for package ttoss-soat

# [0.29.0](https://github.com/ttoss/soat/compare/v0.28.0...v0.29.0) (2026-08-23)

### Bug Fixes

* **docker:** bump pnpm to 11.23.0 and pin it to packageManager ([#1104](https://github.com/ttoss/soat/issues/1104)) ([9b3da67](https://github.com/ttoss/soat/commit/9b3da67f9d3e0d1c3511e711364d2b5ed0814e7a))
* **website:** give folder-index docs a slash-less canonical URL ([#1103](https://github.com/ttoss/soat/issues/1103)) ([a17803a](https://github.com/ttoss/soat/commit/a17803aff5fbc81cd8965e278273224fa0c4c732))

### Features

* **brand:** describe SOAT the same way on every property it owns ([#1102](https://github.com/ttoss/soat/issues/1102)) ([2210234](https://github.com/ttoss/soat/commit/22102342f6a8129bc7e64b2d2f0f9e7d4ba41a97)), closes [#1099](https://github.com/ttoss/soat/issues/1099)
* default-deny tool egress to non-public destinations ([#1105](https://github.com/ttoss/soat/issues/1105)) ([030d203](https://github.com/ttoss/soat/commit/030d203ba6e792d383f6a93e3f267879bcefd576))
* **oauth:** describe the OAuth 2.1 endpoints in the OpenAPI specs ([#1100](https://github.com/ttoss/soat/issues/1100)) ([28f2085](https://github.com/ttoss/soat/commit/28f20859365902aa78c79173d53a1ff530a3c59f)), closes [#1099](https://github.com/ttoss/soat/issues/1099)
* **website:** negotiate Markdown on the page URL at the edge ([#1106](https://github.com/ttoss/soat/issues/1106)) ([b2bfa47](https://github.com/ttoss/soat/commit/b2bfa47883e35a8542d4ea68139a4398c5733346))
* **website:** tell agents when to use SOAT and what to do when a call fails ([#1098](https://github.com/ttoss/soat/issues/1098)) ([efc23cd](https://github.com/ttoss/soat/commit/efc23cdf8ac189a9b86137d2d8b2d2f5d3520928))

### BREAKING CHANGES

* an `http` or `mcp` tool whose target is not publicly routable
  now fails with `403 TOOL_EGRESS_BLOCKED` unless the destination is listed in
  the new `TOOL_EGRESS_ALLOWED_HOSTS` environment variable. Deployments whose
  tools call internal services must declare them; when the destination is SOAT's
  own API, prefer a `builtin` tool, which dispatches in-process under the
  caller's permissions instead of leaving the network. The production Docker
  image now runs as uid 1000 (`node`), so a bind-mounted files volume needs
  `chown 1000:1000` once.

# [0.28.0](https://github.com/ttoss/soat/compare/v0.27.0...v0.28.0) (2026-08-21)

### Bug Fixes

* **ai-providers:** list vertex models from the non-regional hosts ([#1094](https://github.com/ttoss/soat/issues/1094)) ([4c83d74](https://github.com/ttoss/soat/commit/4c83d7413103aa838b9ed95b530828e18df05a70)), closes [#1087](https://github.com/ttoss/soat/issues/1087) [#1080](https://github.com/ttoss/soat/issues/1080) [#1087](https://github.com/ttoss/soat/issues/1087)

### Features

* **website:** publish machine-readable surfaces for AI agents ([#1096](https://github.com/ttoss/soat/issues/1096)) ([daa57bb](https://github.com/ttoss/soat/commit/daa57bbca24e231f9afa5c77d708f31f14de53f6))

# [0.27.0](https://github.com/ttoss/soat/compare/v0.26.0...v0.27.0) (2026-08-20)

* feat!: rename the IAM resource-name prefix from soat: to srn: (#1092) ([115d155](https://github.com/ttoss/soat/commit/115d155deb0b64217faa2b7e07b94537ff2f3dd7)), closes [#1092](https://github.com/ttoss/soat/issues/1092)
* feat!: rename soat-branded author tokens to vendor-neutral names (#1091) ([538dbac](https://github.com/ttoss/soat/commit/538dbac6500d60792f01deaee036cb7048c3e9ef)), closes [#1091](https://github.com/ttoss/soat/issues/1091)

### Bug Fixes

* **ai-providers:** make the vertex model listing truthful ([#1090](https://github.com/ttoss/soat/issues/1090)) ([7602ed8](https://github.com/ttoss/soat/commit/7602ed86dcbc829eb86058f2c16bc105d73e8f1d)), closes [#1089](https://github.com/ttoss/soat/issues/1089)

### BREAKING CHANGES

* guardrail documents referencing `soat.*` and tools with
  `type: 'soat'` are rejected until the migration script has been run.
* policy documents using `soat:<project>:<type>:<id>` resource
  names are rejected, and stored ones stop matching, until the migration script
  has been run. Condition keys are unaffected.

# [0.26.0](https://github.com/ttoss/soat/compare/v0.25.1...v0.26.0) (2026-08-19)

### Bug Fixes

* **agents:** report provider failures on a streaming generation ([#1085](https://github.com/ttoss/soat/issues/1085)) ([0e80550](https://github.com/ttoss/soat/commit/0e80550d723d39a7787245828e67dd78c4a89c2e)), closes [#1081](https://github.com/ttoss/soat/issues/1081) [#1083](https://github.com/ttoss/soat/issues/1083) [#1083](https://github.com/ttoss/soat/issues/1083) [#1083](https://github.com/ttoss/soat/issues/1083) [#1084](https://github.com/ttoss/soat/issues/1084)
* **ai-providers,chats:** correct the vertex listing URL and map provider errors ([#1083](https://github.com/ttoss/soat/issues/1083)) ([00921ee](https://github.com/ttoss/soat/commit/00921ee87f3a84cf5211fbdf9c6d3373c9c63563)), closes [#1080](https://github.com/ttoss/soat/issues/1080) [#1081](https://github.com/ttoss/soat/issues/1081) [179/#180](https://github.com/ttoss/soat/issues/180) [#1080](https://github.com/ttoss/soat/issues/1080) [#1081](https://github.com/ttoss/soat/issues/1081)
* **projects:** count and cascade every project-scoped model on delete ([#1082](https://github.com/ttoss/soat/issues/1082)) ([f8f7d7b](https://github.com/ttoss/soat/commit/f8f7d7bcc9f0416d2fab5fd3721dc4fddf10a7d4)), closes [#1079](https://github.com/ttoss/soat/issues/1079) [#834](https://github.com/ttoss/soat/issues/834) [#1079](https://github.com/ttoss/soat/issues/1079)

### Features

* **evaluations:** add embedding_similarity scorer for cosine similarity grading ([#1077](https://github.com/ttoss/soat/issues/1077)) ([7314ade](https://github.com/ttoss/soat/commit/7314ade2e514ee192c18491aa81cc4644f830c83))

## [0.25.1](https://github.com/ttoss/soat/compare/v0.25.0...v0.25.1) (2026-08-17)

**Note:** Version bump only for package ttoss-soat

# [0.25.0](https://github.com/ttoss/soat/compare/v0.24.0...v0.25.0) (2026-08-17)

### Features

* **evaluations:** custom tool scorers + Engine & Algorithms pattern docs ([#1068](https://github.com/ttoss/soat/issues/1068)) ([f7375cd](https://github.com/ttoss/soat/commit/f7375cd5a5fb85ab38a018ec4b6e327159ad43ee))
* **server:** filter documents by path prefix ([#1059](https://github.com/ttoss/soat/issues/1059)) ([24c3c12](https://github.com/ttoss/soat/commit/24c3c121fca4dda24cdc25b86391cc746659d8f4))
* **website:** add the Claude Developer Platform to the benchmark ([#1067](https://github.com/ttoss/soat/issues/1067)) ([a7f5aaf](https://github.com/ttoss/soat/commit/a7f5aaf7f814e093f5167c7b0fd8a8cb6549f31f))
* **website:** enable mermaid diagrams in docs ([#1065](https://github.com/ttoss/soat/issues/1065)) ([4680bed](https://github.com/ttoss/soat/commit/4680bedae8277ecde48d63821db4f0694a7cf7c8))
* **website:** strengthen AI/search grounding signals for docs ([#1058](https://github.com/ttoss/soat/issues/1058)) ([5a727ba](https://github.com/ttoss/soat/commit/5a727ba7136d16b4b75cf76d1f9d7eb933e7052b))

# [0.24.0](https://github.com/ttoss/soat/compare/v0.23.0...v0.24.0) (2026-08-16)

### Bug Fixes

* **ai-providers:** list models with the record's own credentials ([#1048](https://github.com/ttoss/soat/issues/1048)) ([850e4d6](https://github.com/ttoss/soat/commit/850e4d676abe4b6ef1330265b26e3325390791ab)), closes [#1040](https://github.com/ttoss/soat/issues/1040)
* **api-keys:** confine key management to a scoped credential's project ([#1038](https://github.com/ttoss/soat/issues/1038)) ([#1045](https://github.com/ttoss/soat/issues/1045)) ([74c181e](https://github.com/ttoss/soat/commit/74c181e03310a8dd9c08e85136d02045d2bd6bdb)), closes [#1036](https://github.com/ttoss/soat/issues/1036)
* **formations:** a failed deploy explains itself on the response ([#1028](https://github.com/ttoss/soat/issues/1028)) ([#1031](https://github.com/ttoss/soat/issues/1031)) ([50e20a2](https://github.com/ttoss/soat/commit/50e20a2773d790f513068053f85fc131372f4f85))
* **server:** deny writes with 403, not 404, on an empty project scope ([#1033](https://github.com/ttoss/soat/issues/1033)) ([5eae41d](https://github.com/ttoss/soat/commit/5eae41d7f4d25a8b44d0475279d15245393c52e1)), closes [#1029](https://github.com/ttoss/soat/issues/1029)
* **tasks:** reconcile dispatches orphaned by a restart ([#1051](https://github.com/ttoss/soat/issues/1051)) ([8bebcba](https://github.com/ttoss/soat/commit/8bebcba8e8fcb5bebca09ed869f0beb5c1f3d53e)), closes [#855](https://github.com/ttoss/soat/issues/855)
* **tests:** pin quota enforcement sequences to a non-rolling window ([#1049](https://github.com/ttoss/soat/issues/1049)) ([#1054](https://github.com/ttoss/soat/issues/1054)) ([c054c31](https://github.com/ttoss/soat/commit/c054c31bf17764b1c8d5adf3a2a9487f835fc933))
* **tests:** track quote context when splitting tutorial commands ([#1047](https://github.com/ttoss/soat/issues/1047)) ([0b7f658](https://github.com/ttoss/soat/commit/0b7f658751ac9b86a6214ec1299a1be0b3b49fae))
* **traces:** keep every generation's steps when a trace_id is reused ([#1027](https://github.com/ttoss/soat/issues/1027)) ([523d9f9](https://github.com/ttoss/soat/commit/523d9f99654e4f25ed0bcd81ff1d8329fd6e2028)), closes [#1024](https://github.com/ttoss/soat/issues/1024) [#1024](https://github.com/ttoss/soat/issues/1024) [pre-#1024](https://github.com/pre-/issues/1024)

### Features

* **documents:** echo the source file content_type and emit ingestion lifecycle events ([#1050](https://github.com/ttoss/soat/issues/1050)) ([befb2c7](https://github.com/ttoss/soat/commit/befb2c74eee573d1019a1a469c7c8d69eb14c8c9)), closes [#1041](https://github.com/ttoss/soat/issues/1041)
* **eventBus:** type the event envelope so a wrong event name stops compiling ([#1015](https://github.com/ttoss/soat/issues/1015)) ([48cbe9d](https://github.com/ttoss/soat/commit/48cbe9dbb34ae387598af4cf854d25138807d8b3)), closes [#1004](https://github.com/ttoss/soat/issues/1004) [#903](https://github.com/ttoss/soat/issues/903)
* **generations:** read a turn back as a transcript ([#1021](https://github.com/ttoss/soat/issues/1021)) ([#1026](https://github.com/ttoss/soat/issues/1026)) ([640b532](https://github.com/ttoss/soat/commit/640b5328ed3b222521408cebf40894c54e4f1ecc)), closes [#1012](https://github.com/ttoss/soat/issues/1012) [#1012](https://github.com/ttoss/soat/issues/1012)
* **knowledge:** add score as the ranking field; document the injection threat model (RC-3, RC-4) ([#1032](https://github.com/ttoss/soat/issues/1032)) ([c9d90de](https://github.com/ttoss/soat/commit/c9d90dec70995e4da117f878f55b5c98bf284059))
* **knowledge:** carry entry id and page in injected source tags (RC-5) ([#1030](https://github.com/ttoss/soat/issues/1030)) ([92e24b0](https://github.com/ttoss/soat/commit/92e24b09e385a42ff61b2ef23e6398c016e881e0))
* **memories:** entry provenance and temporal invalidation schema (RC-1, RC-2) ([#1025](https://github.com/ttoss/soat/issues/1025)) ([561efeb](https://github.com/ttoss/soat/commit/561efeb53d68e600f942ffbbbc5522b871be2b0a))
* **sessions:** fork a session from any point in its history ([#1023](https://github.com/ttoss/soat/issues/1023)) ([#1035](https://github.com/ttoss/soat/issues/1035)) ([cf234bb](https://github.com/ttoss/soat/commit/cf234bb87628ea308a318c82d5ab1d9fc93e40f2))
* **webhooks:** durable delivery outbox, redelivery, and timestamped signature ([#1052](https://github.com/ttoss/soat/issues/1052)) ([c7ce377](https://github.com/ttoss/soat/commit/c7ce377fd11cc383a51677c3c9b56342d3208ef0)), closes [#1037](https://github.com/ttoss/soat/issues/1037)
* **workflows:** add a `tool` on_enter dispatch kind ([#1053](https://github.com/ttoss/soat/issues/1053)) ([42f943f](https://github.com/ttoss/soat/commit/42f943f2167ca8dc2157fbb2d50b02821fbaaef8)), closes [#792](https://github.com/ttoss/soat/issues/792) [#1039](https://github.com/ttoss/soat/issues/1039)

# [0.23.0](https://github.com/ttoss/soat/compare/v0.22.1...v0.23.0) (2026-08-14)

* feat!: one rule for system content — never a message, on any surface (#995) ([da80f03](https://github.com/ttoss/soat/commit/da80f03c176927e509289ba9db18b808d45ba783)), closes [#995](https://github.com/ttoss/soat/issues/995)

### Bug Fixes

* close three silent-failure gaps found QA-ing the module surface ([#994](https://github.com/ttoss/soat/issues/994)) ([a2ed76a](https://github.com/ttoss/soat/commit/a2ed76aa88653f4822407c86399a5e830142eb74)), closes [#990](https://github.com/ttoss/soat/issues/990) [#991](https://github.com/ttoss/soat/issues/991) [#992](https://github.com/ttoss/soat/issues/992) [#991](https://github.com/ttoss/soat/issues/991) [#991](https://github.com/ttoss/soat/issues/991)
* enforce chats:CreateChatCompletion on stateless completions ([#1000](https://github.com/ttoss/soat/issues/1000)) ([b037b40](https://github.com/ttoss/soat/commit/b037b404a0d0a35969eab6e51156083ecdeb709c)), closes [#998](https://github.com/ttoss/soat/issues/998) [#996](https://github.com/ttoss/soat/issues/996) [#801](https://github.com/ttoss/soat/issues/801)
* **evaluations:** make eval failures, spend, and teardown legible ([#987](https://github.com/ttoss/soat/issues/987)) ([4c6d2f9](https://github.com/ttoss/soat/commit/4c6d2f9af8bbecf52d99fd3e4f2a8bb66968e818)), closes [#982](https://github.com/ttoss/soat/issues/982) [#983](https://github.com/ttoss/soat/issues/983) [#984](https://github.com/ttoss/soat/issues/984) [#985](https://github.com/ttoss/soat/issues/985)
* fail closed on an unhandled scorer type and surface dropped tools ([#1006](https://github.com/ttoss/soat/issues/1006)) ([9353ed5](https://github.com/ttoss/soat/commit/9353ed5c5a1dbfbcdae3d70e056581b662069131)), closes [#1001](https://github.com/ttoss/soat/issues/1001) [#1002](https://github.com/ttoss/soat/issues/1002)
* **server:** make the webhook delivery envelope snake_case ([#986](https://github.com/ttoss/soat/issues/986)) ([42a4546](https://github.com/ttoss/soat/commit/42a4546e587f341bfeeca1aed86e162bc97e87ef))
* unrecoverable formation teardown, and the doc-example drift the CLI-only check missed ([#1013](https://github.com/ttoss/soat/issues/1013)) ([5920c94](https://github.com/ttoss/soat/commit/5920c948ca2e8cafe334e3d729c9ae5a3340eeb6)), closes [#985](https://github.com/ttoss/soat/issues/985) [#992](https://github.com/ttoss/soat/issues/992)
* unwind resources a failed formation apply already created ([#999](https://github.com/ttoss/soat/issues/999)) ([#1009](https://github.com/ttoss/soat/issues/1009)) ([840d5e2](https://github.com/ttoss/soat/commit/840d5e29985a0927caeb03431242ba70ee593c8d))

### Features

* **evaluations:** curate dataset items from completed generations ([#1012](https://github.com/ttoss/soat/issues/1012)) ([8faac15](https://github.com/ttoss/soat/commit/8faac1507fb50f6d7f8945e85c930c6277e2ae7e)), closes [#1003](https://github.com/ttoss/soat/issues/1003)
* fold chat-scoped completions into POST /chat/completions ([#996](https://github.com/ttoss/soat/issues/996)) ([21efa25](https://github.com/ttoss/soat/commit/21efa251abe5f571235ab596ec4b077096968dec))

### BREAKING CHANGES

* `POST /api/v1/chats/{chat_id}/completions` is removed.
  Callers pass `chat_id` in the body of `POST /api/v1/chat/completions`
  instead. The SDK's `createChatCompletionForChat`, the CLI's
  `create-chat-completion-for-chat`, and the derived MCP tool are gone; the
  `chats:CreateChatCompletionForChat` permission action no longer exists and
  policies granting it must grant `chats:CreateChatCompletion`.
* `system_message` is gone from the wire — the Chat
  resource, `POST /chats` (`--instructions` on the CLI), and both
  completion request bodies now spell it `instructions`. `POST /chats`
  rejects the old name via strictFields; the completion endpoints are
  strict-fields-exempt for LLM passthrough, so an old `system_message`
  there is ignored rather than refused — update callers.
* the chat completion endpoints and the conversation
  add-message endpoint no longer accept role:"system" in caller-supplied
  messages; send system content in the completion `system_message` field
  (or the agent's `instructions`) instead. The 400 names the fix.
* **server:** webhook delivery payloads now use `project_id`, `resource_type`
  and `resource_id` instead of `projectId`, `resourceType` and `resourceId`.
  Receivers reading those three envelope fields must be updated; `event`, `data`
  and `timestamp` are unchanged.

## [0.22.1](https://github.com/ttoss/soat/compare/v0.22.0...v0.22.1) (2026-08-13)

**Note:** Version bump only for package ttoss-soat

# [0.22.0](https://github.com/ttoss/soat/compare/v0.21.0...v0.22.0) (2026-08-13)

### Bug Fixes

* **server:** OpenAPI spec drift burn-down + full-surface contract enforcement ([#977](https://github.com/ttoss/soat/issues/977)) ([6b429ab](https://github.com/ttoss/soat/commit/6b429ab24a924826f431f9135ef3ce57a04739c0)), closes [#661](https://github.com/ttoss/soat/issues/661)

### Features

* **agents:** announce a failed generation on the event bus ([#978](https://github.com/ttoss/soat/issues/978)) ([6fdafd1](https://github.com/ttoss/soat/commit/6fdafd1775161a4e21932d8b3f6ab9d75a480ecc))

# [0.21.0](https://github.com/ttoss/soat/compare/v0.20.5...v0.21.0) (2026-08-13)

* feat(discussions)!: remove the discussions module (#973) ([c2d9b02](https://github.com/ttoss/soat/commit/c2d9b02c9c9b9476359340ccb7423f4374bf7db4)), closes [#973](https://github.com/ttoss/soat/issues/973)
* refactor(evaluations,discussions)!: qualify the run path parameter (#970) ([5c8c00e](https://github.com/ttoss/soat/commit/5c8c00e9c87f7d7166dec2b2f9c837454d3bb368)), closes [#970](https://github.com/ttoss/soat/issues/970) [#969](https://github.com/ttoss/soat/issues/969) [#969](https://github.com/ttoss/soat/issues/969)
* feat(api)!: unify the sync/async execution toggle as `wait` across all endpoints (#965) ([d10c1e5](https://github.com/ttoss/soat/commit/d10c1e57e5a95d3bce1c40464589f986ae81d918)), closes [#965](https://github.com/ttoss/soat/issues/965) [#async-generation](https://github.com/ttoss/soat/issues/async-generation)

### Features

* **agents:** gate canary promotion on a passing eval run (Phase 3) ([#968](https://github.com/ttoss/soat/issues/968)) ([30df86f](https://github.com/ttoss/soat/commit/30df86f97e9b030d9fee2cef71f2e530defb28ba))
* **evaluations:** datasets, evals, and synchronous scored runs (Phase 1) ([#964](https://github.com/ttoss/soat/issues/964)) ([0c25434](https://github.com/ttoss/soat/commit/0c25434b61464c1ad6b734a60f1b9f5d66fde6d3))
* **evaluations:** LLM judge, queued runs, baseline deltas, and lifecycle webhooks (Phase 2) ([#966](https://github.com/ttoss/soat/issues/966)) ([7b5c06b](https://github.com/ttoss/soat/commit/7b5c06b75ecf4555705f290435a54a946d9edee6))
* **evaluations:** scheduled eval runs and evaluation formation resources (Phase 3) ([#969](https://github.com/ttoss/soat/issues/969)) ([3a2a18e](https://github.com/ttoss/soat/commit/3a2a18e3cc8f5202ebf2c0958f8faa1f3819a620))

### BREAKING CHANGES

* POST /agents/{agent_id}/generate and
  POST /conversations/{conversation_id}/generate now run in the background
  and return 202 by default. Callers that need the result inline — which
  includes every client-tool (requires_action) flow — must pass ?wait=true.
* the ?async= query parameter is removed from
  POST /documents/ingest, POST /documents/{document_id}/ingest, and
  POST /sessions/{session_id}/generate; use wait=true to block.
  POST /sessions/{session_id}/generate now returns 202 and runs in the
  background by default; callers that need the reply in the response must
  pass ?wait=true. An unrecognized ?async= parameter is silently ignored.
* the /api/v1/discussions endpoints, their MCP tools and
  SDK/CLI operations, the `discussion` formation resource type, and the
  `discussions:*` permissions are removed. The 409 AI_PROVIDER_HAS_DEPENDENTS
  meta no longer carries discussionCount, discussionIds, or
  discussionParticipantCount. search-knowledge no longer excludes documents
  under /discussions/ by default, so legacy transcripts in an existing
  install become ordinary, searchable project documents within their own
  project until deleted.
* the `run_id` parameter of `get-eval-run`,
  `list-eval-results`, `cancel-eval-run` and `get-discussion-run` is renamed
  to `eval_run_id` / `discussion_run_id`. Callers pass `--eval-run-id` /
  `--discussion-run-id` on the CLI, and the matching key in the SDK and MCP
  tool arguments. Request URLs are unaffected.

## [0.20.5](https://github.com/ttoss/soat/compare/v0.20.4...v0.20.5) (2026-08-12)

### Features

* **server:** ask an AI provider which models it can run ([#962](https://github.com/ttoss/soat/issues/962)) ([eec9b86](https://github.com/ttoss/soat/commit/eec9b867135a7d83a164e79654622c2c054692ee))

## [0.20.4](https://github.com/ttoss/soat/compare/v0.20.3...v0.20.4) (2026-08-12)

### Bug Fixes

* **server:** sum usage quantities as exact decimals ([#958](https://github.com/ttoss/soat/issues/958)) ([1075a04](https://github.com/ttoss/soat/commit/1075a04555a773425b8f53fc36af0534575f6a1a)), closes [#953](https://github.com/ttoss/soat/issues/953)

### Features

* **server:** source AWS credentials from the provider chain for vertex ([#959](https://github.com/ttoss/soat/issues/959)) ([b6338f9](https://github.com/ttoss/soat/commit/b6338f939bc6dbc1cd740e0449b8a159ba931cea))

## [0.20.3](https://github.com/ttoss/soat/compare/v0.20.2...v0.20.3) (2026-08-11)

### Bug Fixes

* **cli:** stop declaring union body properties as strings ([#956](https://github.com/ttoss/soat/issues/956)) ([15a47e7](https://github.com/ttoss/soat/commit/15a47e785fc8807d1ee950bf2c524c53ba4b100f)), closes [#774](https://github.com/ttoss/soat/issues/774) [#955](https://github.com/ttoss/soat/issues/955)
* **server:** inherit exception severity on activity entries, document feed retention ([#943](https://github.com/ttoss/soat/issues/943)) ([9cdf28e](https://github.com/ttoss/soat/commit/9cdf28e636b4f99c6c063ab5d0120aa4011a5478)), closes [high-volume](https://github.com/hi/issues/volume)
* **website:** use MDX directive syntax for titled admonitions ([#942](https://github.com/ttoss/soat/issues/942)) ([ba5e251](https://github.com/ttoss/soat/commit/ba5e2514c363d721328ed8ebcaf79e5ad6c8a286))

### Features

* **server:** add a per-tool context_keys allowlist ([#949](https://github.com/ttoss/soat/issues/949)) ([fdfc095](https://github.com/ttoss/soat/commit/fdfc0953170120bff6ac2594edb4f523b376d167))
* **server:** carry tool_context on orchestration runs ([#946](https://github.com/ttoss/soat/issues/946)) ([8a38e95](https://github.com/ttoss/soat/commit/8a38e95eec5bc8295cb14887e92f4f48dbfb4bc6)), closes [#945](https://github.com/ttoss/soat/issues/945)
* **server:** carry tool_context through task automation dispatches ([#951](https://github.com/ttoss/soat/issues/951)) ([3c4f6a9](https://github.com/ttoss/soat/commit/3c4f6a994116f90ee245ef80fcac0a6198f196e7)), closes [850/#851](https://github.com/ttoss/soat/issues/851) [#950](https://github.com/ttoss/soat/issues/950) [786/#887](https://github.com/ttoss/soat/issues/887)
* **server:** make the tool-context header prefix configurable ([#947](https://github.com/ttoss/soat/issues/947)) ([00e3bee](https://github.com/ttoss/soat/commit/00e3bee875da87217f971b1ed575c3e3494da46d)), closes [850/#851](https://github.com/ttoss/soat/issues/851) [#945](https://github.com/ttoss/soat/issues/945)
* **server:** report measured quantities in the usage rollup ([#953](https://github.com/ttoss/soat/issues/953)) ([f0c8efa](https://github.com/ttoss/soat/commit/f0c8efa3142d9cbd951fe41551e23c35a5976fde)), closes [#952](https://github.com/ttoss/soat/issues/952)
* **server:** resolve {{context:<key>}} tokens in tool headers ([#948](https://github.com/ttoss/soat/issues/948)) ([78929d2](https://github.com/ttoss/soat/commit/78929d24af3e659a548bea788ac4046a00ee2b7d)), closes [#945](https://github.com/ttoss/soat/issues/945) [850/#851](https://github.com/ttoss/soat/issues/851)

## [0.20.2](https://github.com/ttoss/soat/compare/v0.20.1...v0.20.2) (2026-08-10)

**Note:** Version bump only for package ttoss-soat

## [0.20.1](https://github.com/ttoss/soat/compare/v0.20.0...v0.20.1) (2026-08-09)

### Bug Fixes

* **server:** attribute a key-started run to the API key, not its owner ([#917](https://github.com/ttoss/soat/issues/917)) ([1b7127f](https://github.com/ttoss/soat/commit/1b7127f42683d3f9797123d4fcdf773ac1150bfa)), closes [#801](https://github.com/ttoss/soat/issues/801) [#887](https://github.com/ttoss/soat/issues/887) [#889](https://github.com/ttoss/soat/issues/889)
* **server:** give an approval continuation the identity of the chain that started it ([#918](https://github.com/ttoss/soat/issues/918)) ([ba08d48](https://github.com/ttoss/soat/commit/ba08d48839d763d46cb82ece05d9436a848cfc5c)), closes [#894](https://github.com/ttoss/soat/issues/894) [#879](https://github.com/ttoss/soat/issues/879) [#884](https://github.com/ttoss/soat/issues/884) [#894](https://github.com/ttoss/soat/issues/894) [#894](https://github.com/ttoss/soat/issues/894)
* **server:** send a soat action's query string, so list actions scope ([#929](https://github.com/ttoss/soat/issues/929)) ([db870bd](https://github.com/ttoss/soat/commit/db870bd11e5e7f463b3228f00d3fcbae38d48d3d)), closes [#924](https://github.com/ttoss/soat/issues/924)
* **server:** the eight duplication-caused defects from [#916](https://github.com/ttoss/soat/issues/916) ([#919](https://github.com/ttoss/soat/issues/919)) ([c630220](https://github.com/ttoss/soat/commit/c6302202872e91dfe9814f3b474a6d05ca02c96b)), closes [#900](https://github.com/ttoss/soat/issues/900) [#901](https://github.com/ttoss/soat/issues/901) [#902](https://github.com/ttoss/soat/issues/902) [#903](https://github.com/ttoss/soat/issues/903) [#904](https://github.com/ttoss/soat/issues/904) [#905](https://github.com/ttoss/soat/issues/905) [#906](https://github.com/ttoss/soat/issues/906) [#907](https://github.com/ttoss/soat/issues/907) [#900](https://github.com/ttoss/soat/issues/900) [#901](https://github.com/ttoss/soat/issues/901) [#902](https://github.com/ttoss/soat/issues/902) [#903](https://github.com/ttoss/soat/issues/903) [#904](https://github.com/ttoss/soat/issues/904) [#905](https://github.com/ttoss/soat/issues/905) [#906](https://github.com/ttoss/soat/issues/906) [#907](https://github.com/ttoss/soat/issues/907)
* **workflows:** bound the composed workflow↔dispatch cycle ([#899](https://github.com/ttoss/soat/issues/899)) ([ea73a54](https://github.com/ttoss/soat/commit/ea73a54cdc5a02acd822c34fb8b757bfcced29a2)), closes [#885](https://github.com/ttoss/soat/issues/885)

### Features

* **server:** dispatch MCP tool calls in-process instead of over the loopback ([#930](https://github.com/ttoss/soat/issues/930)) ([65de605](https://github.com/ttoss/soat/commit/65de605f96a5a10ecb2084db179cf7cdd765dd50))
* **server:** dispatch soat tool actions in-process instead of over the loopback ([#923](https://github.com/ttoss/soat/issues/923)) ([6e446c3](https://github.com/ttoss/soat/commit/6e446c375dbb6fa293d044ecb06a8d2f45f14359)), closes [#888](https://github.com/ttoss/soat/issues/888) [#879](https://github.com/ttoss/soat/issues/879) [#884](https://github.com/ttoss/soat/issues/884) [#885](https://github.com/ttoss/soat/issues/885) [#887](https://github.com/ttoss/soat/issues/887) [#888](https://github.com/ttoss/soat/issues/888)

# [0.20.0](https://github.com/ttoss/soat/compare/v0.19.2...v0.20.0) (2026-08-08)

### Bug Fixes

* **orchestrations:** pin a run to the graph it started on ([#892](https://github.com/ttoss/soat/issues/892)) ([cecda04](https://github.com/ttoss/soat/commit/cecda049071c52b91f9994f5563dc8084a34d369)), closes [#880](https://github.com/ttoss/soat/issues/880) [#883](https://github.com/ttoss/soat/issues/883) [#877](https://github.com/ttoss/soat/issues/877) [#872](https://github.com/ttoss/soat/issues/872)
* **tests:** make the sonnet-workflows tutorial CI-viable ([#881](https://github.com/ttoss/soat/issues/881)) ([dd99e89](https://github.com/ttoss/soat/commit/dd99e891ea7ab3e19c42a1387ddca4d150c5969e))
* **workflows:** give a workflow-dispatched agent the same run identity a run has ([#891](https://github.com/ttoss/soat/issues/891)) ([dc289a2](https://github.com/ttoss/soat/commit/dc289a2e96492c411e339fa3cf9da058f0b576dc)), closes [#884](https://github.com/ttoss/soat/issues/884)
* **workflows:** pin a task to the state machine it entered on ([#895](https://github.com/ttoss/soat/issues/895)) ([aaffa42](https://github.com/ttoss/soat/commit/aaffa42c20b66bf1fd9a0eab10c86709d422204c)), closes [#883](https://github.com/ttoss/soat/issues/883) [#882](https://github.com/ttoss/soat/issues/882)

### Features

* **orchestrations:** give durable runs an identity and fail soat calls loudly ([#879](https://github.com/ttoss/soat/issues/879)) ([b6b39df](https://github.com/ttoss/soat/commit/b6b39df15b4aa14c8d861e6ff738ac4e87cfcd19))
* **server:** extract a shared resource-versioning engine ([#880](https://github.com/ttoss/soat/issues/880)) ([95f08ec](https://github.com/ttoss/soat/commit/95f08ec1f45668255bb9f377bd2ac955e21407b6)), closes [#872](https://github.com/ttoss/soat/issues/872) [#877](https://github.com/ttoss/soat/issues/877)

### BREAKING CHANGES

* **server:** the `GuardrailVersion` response no longer carries a top-level
  `document` field. The archived policy moved to `config.document`, alongside the
  new `id`, `label` and `created_by` fields, so guardrail versions share one shape
  with agent versions. Read `config.document` where you read `document` before.
  The `guardrail_versions.document` column is renamed to `config` and rewrapped;
  schema sync does not migrate existing rows.

## [0.19.2](https://github.com/ttoss/soat/compare/v0.19.1...v0.19.2) (2026-08-07)

### Bug Fixes

* **agents:** fail a generation whose answer is a tool call written as text ([#870](https://github.com/ttoss/soat/issues/870)) ([b759bce](https://github.com/ttoss/soat/commit/b759bceb74489caac71a6a04d28b724a9ecb8e4c))

## [0.19.1](https://github.com/ttoss/soat/compare/v0.19.0...v0.19.1) (2026-08-07)

### Bug Fixes

* **server:** enforce agent output_schema on model output ([#867](https://github.com/ttoss/soat/issues/867)) ([155a4d1](https://github.com/ttoss/soat/commit/155a4d1c417fb302f3c5be14727ec16665093393))

# [0.19.0](https://github.com/ttoss/soat/compare/v0.18.6...v0.19.0) (2026-08-06)

### Bug Fixes

* **discussions:** type DiscussionRun attribution instead of a free-form bag ([#858](https://github.com/ttoss/soat/issues/858)) ([#862](https://github.com/ttoss/soat/issues/862)) ([6d6fdaf](https://github.com/ttoss/soat/commit/6d6fdafc6f3cd1ca5389e2f7983b733689227f99)), closes [#842](https://github.com/ttoss/soat/issues/842) [#807](https://github.com/ttoss/soat/issues/807) [#856](https://github.com/ttoss/soat/issues/856)
* **openapi:** make nullable enums declare null so generated types match ([#861](https://github.com/ttoss/soat/issues/861)) ([#863](https://github.com/ttoss/soat/issues/863)) ([fc452b4](https://github.com/ttoss/soat/commit/fc452b4aca7fdbb99ea0053dc8f85773589298dd)), closes [#858](https://github.com/ttoss/soat/issues/858)

### Features

* **traces,projects,agents:** content retention sweep and zero-retention mode ([#864](https://github.com/ttoss/soat/issues/864)) ([a51fae9](https://github.com/ttoss/soat/commit/a51fae9c413f2fac2df0b14a7af4c38b2affb4ab)), closes [#837](https://github.com/ttoss/soat/issues/837) [#838](https://github.com/ttoss/soat/issues/838) [#839](https://github.com/ttoss/soat/issues/839) [#836](https://github.com/ttoss/soat/issues/836) [#837](https://github.com/ttoss/soat/issues/837) [#838](https://github.com/ttoss/soat/issues/838) [861/#863](https://github.com/ttoss/soat/issues/863)

### Performance Improvements

* **tests:** cap smoke-suite completion output tokens at the Ollama proxy ([#860](https://github.com/ttoss/soat/issues/860)) ([af8392b](https://github.com/ttoss/soat/commit/af8392be13795150d0d1c730d73c5132ba7a55cc))

### BREAKING CHANGES

* **discussions:** `DiscussionRunRecord.started_by` is replaced by
  `started_by_principal_type` / `started_by_principal_id`, and
  `initiator_generation_id` is removed. Readers of `started_by.userId`
  should read `started_by_principal_id` (note it is the API key's id when a
  key made the call). Breaking accepted per the #856 precedent — SOAT is in
  beta.

  The old `started_by` and `initiator_generation_id` columns are nullable
  and no longer mapped, so existing databases need no migration; drop them
  at leisure with
  `ALTER TABLE discussion_runs DROP COLUMN IF EXISTS started_by, DROP COLUMN IF EXISTS initiator_generation_id`.

## [0.18.6](https://github.com/ttoss/soat/compare/v0.18.5...v0.18.6) (2026-08-05)

* Close the free-form-bag epic structurally: chokepoint identity pin, explicit workflow wire mappers, server-owned task last_result (#853) (#856) ([c9b5266](https://github.com/ttoss/soat/commit/c9b526644a2252ab6c14f42f84359d15be726d82)), closes [#853](https://github.com/ttoss/soat/issues/853) [#856](https://github.com/ttoss/soat/issues/856) [#850](https://github.com/ttoss/soat/issues/850) [#851](https://github.com/ttoss/soat/issues/851) [729/#737](https://github.com/ttoss/soat/issues/737) [#852](https://github.com/ttoss/soat/issues/852) [#846](https://github.com/ttoss/soat/issues/846)
* refactor(generations)!: move server-owned state out of the metadata bag into columns (#842) ([3d866bd](https://github.com/ttoss/soat/commit/3d866bd2a52ce14aea6a6e2e12d02cde93e2e805)), closes [#842](https://github.com/ttoss/soat/issues/842) [#651](https://github.com/ttoss/soat/issues/651) [#690](https://github.com/ttoss/soat/issues/690) [#729](https://github.com/ttoss/soat/issues/729) [#737](https://github.com/ttoss/soat/issues/737)

### Bug Fixes

* **agents,projects:** delete storage objects on force-delete cascades ([#841](https://github.com/ttoss/soat/issues/841)) ([c9ac353](https://github.com/ttoss/soat/commit/c9ac353607828dcf7b67a052790da1c88eb354f2)), closes [#835](https://github.com/ttoss/soat/issues/835)
* **conversations:** move server-recorded tool-call chain out of caller-writable metadata ([#844](https://github.com/ttoss/soat/issues/844)) ([#849](https://github.com/ttoss/soat/issues/849)) ([2c6cd29](https://github.com/ttoss/soat/commit/2c6cd29cc63ffbe540d8fbc54f51872b2f589247)), closes [#842](https://github.com/ttoss/soat/issues/842)
* **documents:** promote server-owned ingestion state out of caller-writable metadata ([#845](https://github.com/ttoss/soat/issues/845)) ([#854](https://github.com/ttoss/soat/issues/854)) ([5907882](https://github.com/ttoss/soat/commit/590788273b03cd31d5b836dbcacfe3a7b1e1082f)), closes [#842](https://github.com/ttoss/soat/issues/842)
* **projects:** count usage history as a project dependent ([#840](https://github.com/ttoss/soat/issues/840)) ([c7c1170](https://github.com/ttoss/soat/commit/c7c1170bbd72f4f2f92eb362fa82f17de59d0284)), closes [#834](https://github.com/ttoss/soat/issues/834)
* **sessions:** server-derived tool_context identity keys always win ([#848](https://github.com/ttoss/soat/issues/848)) ([eab0eb5](https://github.com/ttoss/soat/commit/eab0eb5322143b26b097cac2c48acc5bae3d4fc5)), closes [#843](https://github.com/ttoss/soat/issues/843)
* **tasks:** dispatch task-triggered orchestrations in durable async mode ([#857](https://github.com/ttoss/soat/issues/857)) ([a7bb3be](https://github.com/ttoss/soat/commit/a7bb3bea83ccb28a1a771a2a85c057db20011898)), closes [#855](https://github.com/ttoss/soat/issues/855) [#855](https://github.com/ttoss/soat/issues/855)

### Features

* **ai-providers:** add google vertex ai as an llm provider ([#832](https://github.com/ttoss/soat/issues/832)) ([155c2e7](https://github.com/ttoss/soat/commit/155c2e7d23fe32bfd6a7404abd3582b731e96595))
* **traces,generations:** content purge endpoints — delete content, preserve the skeleton ([#847](https://github.com/ttoss/soat/issues/847)) ([d5bfdfa](https://github.com/ttoss/soat/commit/d5bfdfa2f933a45e698df1fad43f5ba2bcc67cd4)), closes [#836](https://github.com/ttoss/soat/issues/836) [#842](https://github.com/ttoss/soat/issues/842)

### Performance Improvements

* **tests:** share one Postgres across the suite and shard it in CI ([#833](https://github.com/ttoss/soat/issues/833)) ([57f53af](https://github.com/ttoss/soat/commit/57f53af5d380545a735cbb67353282bc46863c11))

### BREAKING CHANGES

* **documents:** `chunk_count`, `total_pages`, and `failure_reason` no
  longer appear inside a document's `metadata` field on any endpoint. Clients
  reading `document.metadata.chunk_count` (or `.total_pages`, `.failure_reason`)
  must read the equivalent fields from `GET /documents/:id/status`
  (`chunk_count`, `total_pages`, `error`) instead.
* guards and expressions referencing task.payload.last_result
  must be rewritten to task.last_result; the dispatch result no longer appears
  inside payload.
* server-owned generation state has moved from inside `metadata`
  to top-level snake_case fields on the generation. Clients reading
  `generation.metadata.action_id`, `.trigger_id`, `.extraction`, `.routing` or
  `.agent_version` must read `generation.action_id` etc. instead. `metadata` now
  returns only caller-supplied keys, and no key is reserved — a PATCH carrying
  `action_id` is accepted as an annotation instead of rejected with 400.

## [0.18.5](https://github.com/ttoss/soat/compare/v0.18.4...v0.18.5) (2026-08-05)

### Bug Fixes

* **agents:** honor step_rules[].active_tool_ids at generation time ([#814](https://github.com/ttoss/soat/issues/814)) ([587eb11](https://github.com/ttoss/soat/commit/587eb116eee0b21b7becb7c7b04da64f57d186ee)), closes [#809](https://github.com/ttoss/soat/issues/809) [#811](https://github.com/ttoss/soat/issues/811)
* **agents:** make Trace/Generation creation atomic to prevent orphaned traces ([#817](https://github.com/ttoss/soat/issues/817)) ([779946c](https://github.com/ttoss/soat/commit/779946c0ad9b6fb880f627db5bfed23b393ce0bb)), closes [#815](https://github.com/ttoss/soat/issues/815)
* **orchestrations:** surface an Error's cause in recorded run/node failures ([#828](https://github.com/ttoss/soat/issues/828)) ([6804509](https://github.com/ttoss/soat/commit/6804509c63025f3a68a7b468bf7b29630ca74600)), closes [#820](https://github.com/ttoss/soat/issues/820) [ttoss/soat#820](https://github.com/ttoss/soat/issues/820)
* **tools:** log when output_mapping var resolves to null ([#818](https://github.com/ttoss/soat/issues/818)) ([#826](https://github.com/ttoss/soat/issues/826)) ([739562b](https://github.com/ttoss/soat/commit/739562b87749fbd25ad8bd6d412ccfa83d34c422))

### Features

* **tasks:** allow creating a task in a named non-initial state ([#821](https://github.com/ttoss/soat/issues/821)) ([#830](https://github.com/ttoss/soat/issues/830)) ([c94687c](https://github.com/ttoss/soat/commit/c94687cd18d200ad23dd91ccac552ce906d6e29b))
* **tools:** add execute.auth with aws_sigv4 and gcp_service_account ([#823](https://github.com/ttoss/soat/issues/823)) ([cb06791](https://github.com/ttoss/soat/commit/cb06791835a6c5e10c2595ec24039bf69e484b1d))
* **tools:** include the merged request input in output_mapping context ([#819](https://github.com/ttoss/soat/issues/819)) ([#827](https://github.com/ttoss/soat/issues/827)) ([5142f6d](https://github.com/ttoss/soat/commit/5142f6d74725ee429b792630ba5c6db3795d03bf))
* **workflows:** deterministic payload_writes on task-automation dispatches ([#824](https://github.com/ttoss/soat/issues/824)) ([2b03612](https://github.com/ttoss/soat/commit/2b0361236cf76540ce2430349fa1f175d2f9c360)), closes [ttoss/soat#816](https://github.com/ttoss/soat/issues/816) [ttoss/soat#816](https://github.com/ttoss/soat/issues/816)
* **workflows:** retry/backoff policy for task-automation dispatches ([#822](https://github.com/ttoss/soat/issues/822)) ([#829](https://github.com/ttoss/soat/issues/829)) ([a45ea36](https://github.com/ttoss/soat/commit/a45ea360c3b6764bb3ce64a827105d848c040ab8))

## [0.18.4](https://github.com/ttoss/soat/compare/v0.18.3...v0.18.4) (2026-08-01)

### Bug Fixes

* **agents:** apply active_tool_ids and validate its references ([#812](https://github.com/ttoss/soat/issues/812)) ([f516c57](https://github.com/ttoss/soat/commit/f516c5706dcb1d5fa5b81d2f153791ba5deec6c5)), closes [#811](https://github.com/ttoss/soat/issues/811) [#809](https://github.com/ttoss/soat/issues/809)

## [0.18.3](https://github.com/ttoss/soat/compare/v0.18.2...v0.18.3) (2026-08-01)

### Bug Fixes

* **agents:** honor a string tool_choice in step_rules ([#808](https://github.com/ttoss/soat/issues/808)) ([9b77816](https://github.com/ttoss/soat/commit/9b77816eae97571363439bd579353403c6922df2)), closes [arantespp/assistentelets#34](https://github.com/arantespp/assistentelets/issues/34)

## [0.18.2](https://github.com/ttoss/soat/compare/v0.18.1...v0.18.2) (2026-08-01)

### Bug Fixes

* **documents:** return 409 instead of 500 when re-ingesting a file_id ([#800](https://github.com/ttoss/soat/issues/800)) ([48b8b87](https://github.com/ttoss/soat/commit/48b8b87019883a4ed4d9050cab6bb356e59efaff))
* **documents:** return project_id from getDocumentStatus ([#801](https://github.com/ttoss/soat/issues/801)) ([#802](https://github.com/ttoss/soat/issues/802)) ([5d50d9f](https://github.com/ttoss/soat/commit/5d50d9f939b0f9928624c3acce8993608bca4c31))

### Features

* **agents:** version snapshots and staged rollout (PRD Phases 1-2) ([#796](https://github.com/ttoss/soat/issues/796)) ([037d597](https://github.com/ttoss/soat/commit/037d597518ee2b8a43b5037578757b43749cde64))

## [0.18.1](https://github.com/ttoss/soat/compare/v0.18.0...v0.18.1) (2026-07-31)

### Bug Fixes

* **webhooks,triggers:** encrypt signing secrets at rest ([#793](https://github.com/ttoss/soat/issues/793)) ([b937d2e](https://github.com/ttoss/soat/commit/b937d2e3fca2e8db94ae2a0e13d265a49e592b64))
* **workflows:** reject an automation transition with no recorded cause ([#792](https://github.com/ttoss/soat/issues/792)) ([#792](https://github.com/ttoss/soat/issues/792)) ([c65bb2a](https://github.com/ttoss/soat/commit/c65bb2ad867128064d81f791b912ed6ea21b0712)), closes [#786](https://github.com/ttoss/soat/issues/786) [#786](https://github.com/ttoss/soat/issues/786) [#3](https://github.com/ttoss/soat/issues/3)

# [0.18.0](https://github.com/ttoss/soat/compare/v0.17.5...v0.18.0) (2026-07-30)

### Bug Fixes

* **postgresdb:** stop the mechanisms that produce bad indexes ([#780](https://github.com/ttoss/soat/issues/780)) ([f696c89](https://github.com/ttoss/soat/commit/f696c8917ea6f32aa98cf23e0b45d6a9a734151a)), closes [#508](https://github.com/ttoss/soat/issues/508) [#561](https://github.com/ttoss/soat/issues/561) [#561](https://github.com/ttoss/soat/issues/561) [#710](https://github.com/ttoss/soat/issues/710)
* **tests:** make forced tool_choice deterministic in CI; add "# → retry N" tutorial annotation ([#779](https://github.com/ttoss/soat/issues/779)) ([38fed24](https://github.com/ttoss/soat/commit/38fed241775ef130d26c13a8b0eb727bcc41f50b)), closes [#774](https://github.com/ttoss/soat/issues/774) [#774](https://github.com/ttoss/soat/issues/774)
* **website:** sync MCP docs type labels with the server's fixed schema logic ([#777](https://github.com/ttoss/soat/issues/777)) ([b6fd911](https://github.com/ttoss/soat/commit/b6fd911c7254280a382f4dbda4ffc49c0dabc44b)), closes [#770](https://github.com/ttoss/soat/issues/770) [#775](https://github.com/ttoss/soat/issues/775) [#775](https://github.com/ttoss/soat/issues/775)
* **workflows:** treat a failed orchestration dispatch as a failure ([#784](https://github.com/ttoss/soat/issues/784)) ([f214eaa](https://github.com/ttoss/soat/commit/f214eaa76a7970fd29d5ac4a7c01ab210b87f5c6))

### Features

* **model-routes:** ordered provider failover for completions (model-routing PRD phases 1–2) ([#782](https://github.com/ttoss/soat/issues/782)) ([70cb5b3](https://github.com/ttoss/soat/commit/70cb5b3c33d6cb3d0d469a99856fd4c56f5dccfe))
* **model-routes:** project default route and remaining consumers (model-routing PRD phase 3) ([#785](https://github.com/ttoss/soat/issues/785)) ([db003bd](https://github.com/ttoss/soat/commit/db003bd888b7f143c85dd8e404f5eeb2423d9ef0))
* **workflows:** rename TaskTransition actor_* to principal_* ([#787](https://github.com/ttoss/soat/issues/787)) ([e6457da](https://github.com/ttoss/soat/commit/e6457da849314992a17a49ec18f628c548aa3d75))

### BREAKING CHANGES

* **workflows:** `GET /tasks/{id}/history` returns `principal_kind` /
  `principal_id` instead of `actor_kind` / `actor_id`, on REST, the SDK's
  `TaskTransition` interface, the CLI's `get-task-history` output and the MCP
  tool result. Workflow transition guards must read `principal` instead of
  `actor`. For `automation` moves `principal_id` is now always null — read
  `generation_id` / `orchestration_run_id` for the cause.

  Schema follow-up: this repo syncs with `sync --alter`, which adds the new
  columns but never drops the old ones. In each long-lived environment run
  `UPDATE task_transitions SET principal_kind = actor_kind, principal_id =
  actor_id;` (then null out principal_id where principal_kind = 'automation')
  before dropping `actor_kind` / `actor_id`.

## [0.17.5](https://github.com/ttoss/soat/compare/v0.17.4...v0.17.5) (2026-07-30)

### Bug Fixes

* **website:** retry forced tool_choice generation in client-tools tutorial ([#772](https://github.com/ttoss/soat/issues/772)) ([22aec70](https://github.com/ttoss/soat/commit/22aec70accdc7e1da1716674a3b7a7423fd1faa4))

## [0.17.4](https://github.com/ttoss/soat/compare/v0.17.3...v0.17.4) (2026-07-29)

### Bug Fixes

* **server:** resolve unresolvable $refs to an empty schema, not a dropped key ([#770](https://github.com/ttoss/soat/issues/770)) ([befbcd7](https://github.com/ttoss/soat/commit/befbcd72ae6d3f8b4e67f8ebcaa729480e54ccd7)), closes [#769](https://github.com/ttoss/soat/issues/769) [#769](https://github.com/ttoss/soat/issues/769)

### Features

* **server:** adopt MCP 2026-07-28 and describe tool schemas accurately ([#769](https://github.com/ttoss/soat/issues/769)) ([242038c](https://github.com/ttoss/soat/commit/242038c4abf3af7fd47df3c45b41cc64280401ab)), closes [ttoss/ttoss#1171](https://github.com/ttoss/ttoss/issues/1171)

## [0.17.3](https://github.com/ttoss/soat/compare/v0.17.1...v0.17.3) (2026-07-28)

* refactor!: rename orchestration run_id to orchestration_run_id (#763) ([74b5171](https://github.com/ttoss/soat/commit/74b51711c725af1a959feb13d985924b56622cd2)), closes [#763](https://github.com/ttoss/soat/issues/763)

### Bug Fixes

* disambiguate action_executed activity poll in orchestrationNodeExecutors test ([#765](https://github.com/ttoss/soat/issues/765)) ([f339e28](https://github.com/ttoss/soat/commit/f339e28086acca3d3ac1117599b729a1dbaa0f38))
* guardrail_tripwire dedup for non-run agent calls; usage receipt mutual exclusivity; approvals action doc ([#761](https://github.com/ttoss/soat/issues/761)) ([6c004d8](https://github.com/ttoss/soat/commit/6c004d8fc1053001fc5529229bdbcceafe1ad75c)), closes [#760](https://github.com/ttoss/soat/issues/760) [#759](https://github.com/ttoss/soat/issues/759) [#758](https://github.com/ttoss/soat/issues/758)

### BREAKING CHANGES

* run_id query/path params and response fields are
  renamed to orchestration_run_id across usage, exceptions, approvals,
  activity, tasks, and orchestration-runs endpoints. Discussion-run
  endpoints are unaffected.

  * fix(cli): update orchestrations.test.ts for --orchestration-run-id flag rename

  Missed by the run_id -> orchestration_run_id rename since it lives
  under packages/cli/tests, not packages/server/tests. CI caught it:
  the old --run-id flag no longer exists on the regenerated CLI, so
  these tests failed with a missing-required-param exit.

  * docs: fix remaining --run-id CLI examples missed by the orchestration_run_id rename

  The run_id rename covered code, OpenAPI specs, and most docs, but
  several tutorial/module doc CLI examples calling
  get-orchestration-run, submit-human-input, and get-usage-receipt
  still showed the old --run-id flag. CI's tutorials-test job caught
  one (create-an-agent-squad); a full repo sweep found the rest
  (orchestration-control-flow, gate-a-tool-with-guardrails,
  approval-gate, orchestrate-a-sonnet, usage.md). Discussion-run
  --run-id usage (get-discussion-run) is untouched, correctly.

## [0.17.2](https://github.com/ttoss/soat/compare/v0.17.1...v0.17.2) (2026-07-28)

* refactor!: rename orchestration run_id to orchestration_run_id (#763) ([74b5171](https://github.com/ttoss/soat/commit/74b51711c725af1a959feb13d985924b56622cd2)), closes [#763](https://github.com/ttoss/soat/issues/763)

### Bug Fixes

* guardrail_tripwire dedup for non-run agent calls; usage receipt mutual exclusivity; approvals action doc ([#761](https://github.com/ttoss/soat/issues/761)) ([6c004d8](https://github.com/ttoss/soat/commit/6c004d8fc1053001fc5529229bdbcceafe1ad75c)), closes [#760](https://github.com/ttoss/soat/issues/760) [#759](https://github.com/ttoss/soat/issues/759) [#758](https://github.com/ttoss/soat/issues/758)

### BREAKING CHANGES

* run_id query/path params and response fields are
  renamed to orchestration_run_id across usage, exceptions, approvals,
  activity, tasks, and orchestration-runs endpoints. Discussion-run
  endpoints are unaffected.

  * fix(cli): update orchestrations.test.ts for --orchestration-run-id flag rename

  Missed by the run_id -> orchestration_run_id rename since it lives
  under packages/cli/tests, not packages/server/tests. CI caught it:
  the old --run-id flag no longer exists on the regenerated CLI, so
  these tests failed with a missing-required-param exit.

  * docs: fix remaining --run-id CLI examples missed by the orchestration_run_id rename

  The run_id rename covered code, OpenAPI specs, and most docs, but
  several tutorial/module doc CLI examples calling
  get-orchestration-run, submit-human-input, and get-usage-receipt
  still showed the old --run-id flag. CI's tutorials-test job caught
  one (create-an-agent-squad); a full repo sweep found the rest
  (orchestration-control-flow, gate-a-tool-with-guardrails,
  approval-gate, orchestrate-a-sonnet, usage.md). Discussion-run
  --run-id usage (get-discussion-run) is untouched, correctly.

## [0.17.1](https://github.com/ttoss/soat/compare/v0.17.0...v0.17.1) (2026-07-28)

* fix(tool-context)!: forward tool_context keys verbatim as header names (#753) ([4fcb53d](https://github.com/ttoss/soat/commit/4fcb53d6ba4249fe848958d964308d033867a4c7)), closes [#753](https://github.com/ttoss/soat/issues/753) [#651](https://github.com/ttoss/soat/issues/651) [#690](https://github.com/ttoss/soat/issues/690) [#729](https://github.com/ttoss/soat/issues/729) [#737](https://github.com/ttoss/soat/issues/737)

### Bug Fixes

* **quotas:** enforce requests quotas for unscoped API keys ([#749](https://github.com/ttoss/soat/issues/749)) ([#752](https://github.com/ttoss/soat/issues/752)) ([073475d](https://github.com/ttoss/soat/commit/073475d8423bcc2ae7d2318b77874d3f25be4c01)), closes [#742](https://github.com/ttoss/soat/issues/742) [#742](https://github.com/ttoss/soat/issues/742)
* resolve five QA-tracked defects from [#748](https://github.com/ttoss/soat/issues/748) (quotas, audit-log, orchestrations) ([#751](https://github.com/ttoss/soat/issues/751)) ([09a3e5e](https://github.com/ttoss/soat/commit/09a3e5e0d19ddf5991f0d53088a595da9ca4ac50)), closes [#719](https://github.com/ttoss/soat/issues/719) [#746](https://github.com/ttoss/soat/issues/746) [#749](https://github.com/ttoss/soat/issues/749) [#742](https://github.com/ttoss/soat/issues/742) [#745](https://github.com/ttoss/soat/issues/745) [#747](https://github.com/ttoss/soat/issues/747) [#747](https://github.com/ttoss/soat/issues/747)

### Features

* **activity:** close the last two G3 approvals-PRD deliverables ([#756](https://github.com/ttoss/soat/issues/756)) ([d12000c](https://github.com/ttoss/soat/commit/d12000c4612a9c1b722d82c2d229e2243fef09d4)), closes [#entity-graph-edges](https://github.com/ttoss/soat/issues/entity-graph-edges)
* **activity:** ship the G3 Phase 4 activity feed ([#755](https://github.com/ttoss/soat/issues/755)) ([35f2c4c](https://github.com/ttoss/soat/commit/35f2c4c8742d0a3fad86771f80dee5a4ddb74d20)), closes [high-volume](https://github.com/hi/issues/volume)

### BREAKING CHANGES

* the emitted `X-Soat-Context-*` header names no longer
  uppercase the key's first character. This is invisible to any client that
  looks headers up through a normal framework accessor, since header names are
  case-insensitive and HTTP/2 lowercases them on the wire. It affects only
  consumers that match the header name as an exact string, such as an API
  gateway rule, a WAF matcher, or log-based routing -- make those matches
  case-insensitive.

# [0.17.0](https://github.com/ttoss/soat/compare/v0.16.3...v0.17.0) (2026-07-27)

* fix(case-transform)!: stop case-converting tags, IAM conditions and mapping keys (#737) ([086dfa3](https://github.com/ttoss/soat/commit/086dfa382771642ef2fff4de6000098df5d87e1b)), closes [#737](https://github.com/ttoss/soat/issues/737) [#736](https://github.com/ttoss/soat/issues/736)
* fix(tool-context)!: stop case-converting tool_context keys (#736) ([8351e0f](https://github.com/ttoss/soat/commit/8351e0ff4fcc387c37fbdc5add125a80fb7034d8)), closes [#736](https://github.com/ttoss/soat/issues/736) [#735](https://github.com/ttoss/soat/issues/735) [#729](https://github.com/ttoss/soat/issues/729)

### Bug Fixes

* **case:** find and fix the real bugs PR [#739](https://github.com/ttoss/soat/issues/739)'s refactor left behind, module by module ([#740](https://github.com/ttoss/soat/issues/740)) ([d957963](https://github.com/ttoss/soat/commit/d957963ee87f395e4bf2a199403e051441c2c57f)), closes [#737](https://github.com/ttoss/soat/issues/737) [#737](https://github.com/ttoss/soat/issues/737) [#737](https://github.com/ttoss/soat/issues/737) [#737](https://github.com/ttoss/soat/issues/737) [#738](https://github.com/ttoss/soat/issues/738) [#738](https://github.com/ttoss/soat/issues/738) [#738](https://github.com/ttoss/soat/issues/738) [#738](https://github.com/ttoss/soat/issues/738) [#738](https://github.com/ttoss/soat/issues/738) [#690](https://github.com/ttoss/soat/issues/690)
* **orchestrations:** dedupe re-entered pause records; correct orchestration docs ([#727](https://github.com/ttoss/soat/issues/727)) ([a70cb62](https://github.com/ttoss/soat/commit/a70cb62acaa3d6f2e2fd9f14ef287d67902ac5ac)), closes [#724](https://github.com/ttoss/soat/issues/724) [#721](https://github.com/ttoss/soat/issues/721) [#722](https://github.com/ttoss/soat/issues/722) [#723](https://github.com/ttoss/soat/issues/723)

### BREAKING CHANGES

* `tool_context` keys are no longer case-converted. A caller that
  set a snake_case key and read the camelCase header must either rename the key to
  camelCase or read the snake_case header. Session-auto-populated keys
  (`sessionId` / `actorId` / `actorExternalId`) are unaffected — they are camelCase
  at the source.
* resource `tags`, IAM policy `condition`, orchestration
  `input_mapping` and approval-node `arguments` keys are no longer case-converted.
  A caller who wrote a snake_case tag key and relied on it matching a camelCase
  `soat:ResourceTag/*` condition must now spell both the same way.
* **case:** this continues #738's snake_case wire migration; the MCP
  tool surface's field casing flip (camelCase -> snake_case) is an approved
  break for #738 and needs a major version bump under the angular
  conventional-commits preset used by lerna.json.

  Fixes from the PR #740 code review, verified individually against the code
  before changing anything:

  Critical:
  - documents.ts/exceptions.ts: checkDocumentPermission/exceptionSrn built the
    authorization SRN and isAllowed() projectPublicId from `.projectId`, but
    the mapped document/exception shape only has `project_id` — every
    SRN-scoped policy or project-scoped API key resolved against
    `soat:undefined:...` and was silently denied. The bug was invisible
    because the shared test fixture's policies are action-only. Added an
    SRN-scoped-policy regression test to each route's describe block.
  - generations.ts: RESERVED_GENERATION_METADATA_KEYS only blocked the wire
    (snake_case) spellings of the usage-attribution keys, but
    updateGenerationMetadata shallow-merges caller metadata directly over the
    stored object, which uses the camelCase spelling. A caller sending
    `actionId`/`triggerId`/`runId`/`nodeId` directly bypassed validation and
    overwrote real attribution, corrupting usage/billing rollups. Added both
    spellings to the reserved list, with a regression test.

  Major:
  - workflowsValidation.ts: the wire<->internal deep key converter only
    protected `guard`/`when` (JSON Logic bodies) from recursion; an
    `on_enter.dispatch.input_mapping` — the *target* orchestration/agent's own
    input field names, author-chosen — got its keys silently renamed on every
    round-trip. Extended the opaque-bag skip-list to include it.
  - agentToolBindings.ts: an inline `tool_bindings` entry's `tool` was stored
    wire-verbatim (snake_case) while every consumer (toolsCall.ts's deny-list
    and preset-parameter handling, agentToolResolver.ts) reads camelCase —
    `denied_actions` never denied anything and `preset_parameters` were
    dropped. Added explicit wire<->camelCase converters (matching the
    legacy `tools` array's existing parseInlineToolDefinition pattern).
  - sessionGenerationHelpers.ts: processToolOutputResult wrote
    `response_messages` into a conversation message's metadata while its
    sibling writer (conversationGeneration.ts) and the only reader both use
    `responseMessages` — messages from the tool-output continuation path could
    never be re-expanded on a later turn. Aligned the spelling.
  - conversationSubResources.ts: POST /conversations/:id/generate put
    generateConversationMessage's internal result straight on the wire
    (`generationId`/`traceId`/camelCase requiredAction) instead of the
    documented `generation_id`/`trace_id`/`required_action` shape. Mapped it,
    reusing the existing mapGenerationRequiredAction helper.
  - sessionDelayHelpers.ts: the delayed-generation branch of
    triggerOrScheduleGeneration returned `documentId` while its sibling
    (triggerOrReturnMessage) already returns `document_id`. Aligned it.
  - knowledgeMemory.ts: mapEntry spread `{ similarityScore }` into a return
    type declared with `similarity_score` — compiles silently via the spread,
    bypassing excess-property checking. min_score filtering read
    `similarity_score ?? 0`, so any positive min_score dropped all memory
    results, and doc+memory relevance sort scored memory hits as 0. Fixed the
    key.
  - Dockerfile: responseContract's per-request path-match + key-walk cost is
    gated on `NODE_ENV !== 'production'`, but the production image never set
    NODE_ENV — every deployment paid the cost the file's own comment says
    production never should. Added `ENV NODE_ENV=production`.
  - exceptions.ts/auditLog.ts: `detail` is written camelCase by its producers
    (fileApprovalExpiredException, fileGuardrailTripwireException,
    quotaEvents, guardrailEvaluationRecord) and was returned verbatim in
    exceptions.ts (regressed to camelCase on the wire), while auditLog.ts used
    a *deep* recursive converter that would mangle a guardrail_evaluation
    record's nested `contextSnapshot` — an author/runtime-owned bag one level
    down (the #690 class). Both now do a shallow (top-level-only) conversion:
    correct casing for the server-owned top level, untouched nested bags.

  Verified not applicable: SDK/CLI regeneration after the files.yaml
  `content_type` fix — `packages/sdk`/`packages/cli`'s `build` script always
  runs `generate` first and the generated output is gitignored (not a
  committed artifact), so there is nothing stale to regenerate in this repo.

## [0.16.3](https://github.com/ttoss/soat/compare/v0.16.2...v0.16.3) (2026-07-26)

### Bug Fixes

* **audit-log:** validate non-numeric limit/offset instead of 500ing ([#715](https://github.com/ttoss/soat/issues/715)) ([8e02787](https://github.com/ttoss/soat/commit/8e02787a954acce5dc5231eaf84c12d827da2b06)), closes [ttoss/soat#707](https://github.com/ttoss/soat/issues/707)

### Features

* **orchestrations:** pluggable queue drivers, SQS driver, and a standalone worker fleet ([#714](https://github.com/ttoss/soat/issues/714)) ([d2870f6](https://github.com/ttoss/soat/commit/d2870f68d6d5dda072b91f30b34649849bc96a44))

## [0.16.2](https://github.com/ttoss/soat/compare/v0.16.1...v0.16.2) (2026-07-26)

### Bug Fixes

* **postgresdb:** declare unique constraints as named indexes ([#710](https://github.com/ttoss/soat/issues/710)) ([7a7c405](https://github.com/ttoss/soat/commit/7a7c40595fbe33f5aa7307a438d89a15047fabc2))
* **quotas:** reject formation updates that change immutable quota fields ([#706](https://github.com/ttoss/soat/issues/706)) ([3a94680](https://github.com/ttoss/soat/commit/3a946803ae38200750e2a1b3b93f36f91cccd059)), closes [#703](https://github.com/ttoss/soat/issues/703)

### Features

* **guardrails:** per-run cumulative usage ceiling ([#486](https://github.com/ttoss/soat/issues/486)) ([#701](https://github.com/ttoss/soat/issues/701)) ([636a277](https://github.com/ttoss/soat/commit/636a277582a6f1a14cab63e0cf06fb58e845f2fa))
* **quotas:** add actor scope for per-end-user token and cost caps ([#702](https://github.com/ttoss/soat/issues/702)) ([2c41429](https://github.com/ttoss/soat/commit/2c4142998d1ace53b04043a4851b997fc133afdf)), closes [#699](https://github.com/ttoss/soat/issues/699)
* **usage:** attribute usage events to the end-user actor and session ([#699](https://github.com/ttoss/soat/issues/699)) ([06636cc](https://github.com/ttoss/soat/commit/06636cc3f90facb7cb85b43eba98a15386493cee)), closes [#482](https://github.com/ttoss/soat/issues/482) [#484](https://github.com/ttoss/soat/issues/484)

## [0.16.1](https://github.com/ttoss/soat/compare/v0.16.0...v0.16.1) (2026-07-25)

### Bug Fixes

* **audit-log:** record item-scoped mutations, fix detail casing, reject bad date filters ([#697](https://github.com/ttoss/soat/issues/697)) ([3c77344](https://github.com/ttoss/soat/commit/3c77344b61884c6c26f52ad680816482e9b40144))
* **quotas:** re-arm the breach fire guard on limit change, and surface unenforceable cost caps ([#696](https://github.com/ttoss/soat/issues/696)) ([b4d3886](https://github.com/ttoss/soat/commit/b4d3886b624314bbd2dc6598f0428ce88b790390)), closes [#692](https://github.com/ttoss/soat/issues/692) [#694](https://github.com/ttoss/soat/issues/694)

### Features

* **usage:** meter chat, discussion, and memory completions (G5 coverage) ([#698](https://github.com/ttoss/soat/issues/698)) ([8c38f9a](https://github.com/ttoss/soat/commit/8c38f9a573ef2bc6b911668deffc16371a04701c)), closes [#486](https://github.com/ttoss/soat/issues/486)

# [0.16.0](https://github.com/ttoss/soat/compare/v0.15.14...v0.16.0) (2026-07-25)

### Bug Fixes

* **webhooks:** clear delivery-timeout timer on every attempt outcome ([#676](https://github.com/ttoss/soat/issues/676)) ([b54ac09](https://github.com/ttoss/soat/commit/b54ac09880c3587c163028fcd085510f699be6ea))

### Features

* **approvals:** add read-only recurrence view (G3) ([#678](https://github.com/ttoss/soat/issues/678)) ([4c730cd](https://github.com/ttoss/soat/commit/4c730cd153bfed1adac19ab661ec6528fc48114f))
* **audit-log:** mirror decision-changing guardrail evaluations into AuditEntry (P2) ([#681](https://github.com/ttoss/soat/issues/681)) ([736bdf3](https://github.com/ttoss/soat/commit/736bdf3d758f026fd154538121eea0048106410f))
* **audit-log:** read-auditing flag, audit.entry_created webhook, NDJSON export (P3) ([#685](https://github.com/ttoss/soat/issues/685)) ([2a105ce](https://github.com/ttoss/soat/commit/2a105ce1482c06f9f863701f774129f1388640df))
* **claude:** install guardian skill and add open-questions gate rule ([#683](https://github.com/ttoss/soat/issues/683)) ([3a0113e](https://github.com/ttoss/soat/commit/3a0113e6252d17dc27421af981e114c7af74bd61)), closes [high-risk](https://github.com/hi/issues/risk)
* **quotas:** persist monitor-mode breach as a system audit entry ([#679](https://github.com/ttoss/soat/issues/679)) ([47ce5bf](https://github.com/ttoss/soat/commit/47ce5bfc01f90570b7a494760d850663943fd190))
* **usage:** storage and API-request metering emitters (P5, P6) ([#680](https://github.com/ttoss/soat/issues/680)) ([415a443](https://github.com/ttoss/soat/commit/415a4439593265a10ba8733dd85f7fa31366085d))

## [0.15.14](https://github.com/ttoss/soat/compare/v0.15.13...v0.15.14) (2026-07-24)

* feat(approvals)!: remove knowledge packages (G7); defer learned rules (G6) into an approvals recurrence view (#672) ([9ae83d9](https://github.com/ttoss/soat/commit/9ae83d94f041c2eb1c4fd078b3b03b9dfc0013f0)), closes [#672](https://github.com/ttoss/soat/issues/672)

### Bug Fixes

* **guardrails:** fail closed on unresolvable soat.*/context.* vars in guard/class expressions ([#669](https://github.com/ttoss/soat/issues/669)) ([76f90a9](https://github.com/ttoss/soat/commit/76f90a937bd83049bd0e67fb0115e87c3b86588c)), closes [#666](https://github.com/ttoss/soat/issues/666) [#666](https://github.com/ttoss/soat/issues/666)
* **tools:** return raw text instead of 500 for a 2xx non-JSON http tool response ([#668](https://github.com/ttoss/soat/issues/668)) ([9792aad](https://github.com/ttoss/soat/commit/9792aad7e62986b56921938ef6dc538843cb0207)), closes [#667](https://github.com/ttoss/soat/issues/667)

### Features

* **api-keys:** return actionable API_KEY_PROJECT_SCOPE error on cross-project writes ([#674](https://github.com/ttoss/soat/issues/674)) ([182b2e9](https://github.com/ttoss/soat/commit/182b2e924cebbdc33b22395ed5910f8f5f55329c)), closes [#673](https://github.com/ttoss/soat/issues/673)
* **approvals:** thread previous_item_id on re-proposals after rejection ([#671](https://github.com/ttoss/soat/issues/671)) ([59ed4dc](https://github.com/ttoss/soat/commit/59ed4dc8b1d2f6c1f1f4da253af379eac9d421b2))

### BREAKING CHANGES

* the `knowledge_version` field is removed from the
  approval item shape (REST/MCP/SDK) and the ApprovalItem model.
  `policy_version` (guardrail-tied) is unchanged.

  - ApprovalItem: drop knowledgeVersion column; approvals.ts mapper /
    EmitApprovalArgs / insert; approvals.yaml schema property
  - generations: neutralize knowledge_version/playbook metadata examples
    (spec, module doc, tests, smoke-tests) — they only demoed free-form
    caller metadata
  - docs: delete prd-knowledge-packages.md; strip G7 from roadmap,
    prd-agent-operations, prd-approvals; reframe G6 learned-rules as an
    app-injected read surface; add a "Boundary: context composition"
    decision record to the roadmap

## [0.15.13](https://github.com/ttoss/soat/compare/v0.15.12...v0.15.13) (2026-07-23)

### Bug Fixes

* **mcp:** preserve guardrail document and context_snapshot keys verbatim ([#653](https://github.com/ttoss/soat/issues/653)) ([180cad7](https://github.com/ttoss/soat/commit/180cad7a1a1ceb11219ebcbc648d85924b4b7446)), closes [#651](https://github.com/ttoss/soat/issues/651)
* **orchestrations:** fail the run when a class-C-approved tool re-dispatch throws ([#658](https://github.com/ttoss/soat/issues/658)) ([2f7aa29](https://github.com/ttoss/soat/commit/2f7aa296bbf0a96b42285fb897d998d6c6b76681)), closes [#653](https://github.com/ttoss/soat/issues/653) [#653](https://github.com/ttoss/soat/issues/653)

### Features

* **usage:** P4 compute metering on orchestration node completion ([#659](https://github.com/ttoss/soat/issues/659)) ([3e8fe27](https://github.com/ttoss/soat/commit/3e8fe270168d3539e831802f0f913207684b3b08))

## [0.15.12](https://github.com/ttoss/soat/compare/v0.15.11...v0.15.12) (2026-07-22)

### Bug Fixes

* **guardrails:** resolve snake_case var paths against camelCased runtime keys ([#634](https://github.com/ttoss/soat/issues/634)) ([2aa0b6b](https://github.com/ttoss/soat/commit/2aa0b6bacbb3561b670e28532f99991b670971f2)), closes [#633](https://github.com/ttoss/soat/issues/633)

### Features

* **audit-log:** Phase 1 — request id, append-only table, write hook, read API, retention ([#641](https://github.com/ttoss/soat/issues/641)) ([4a16724](https://github.com/ttoss/soat/commit/4a16724f8be66998d618760eea484882d2eb3746))
* **exceptions:** G3 Phase 3 — first-class exception queue ([#648](https://github.com/ttoss/soat/issues/648)) ([5b5871c](https://github.com/ttoss/soat/commit/5b5871c38dabf8b15dba9199df6b1164a20cbc58))
* **formations:** add guardrail as a declarable Formation resource (F-17) ([#643](https://github.com/ttoss/soat/issues/643)) ([6802722](https://github.com/ttoss/soat/commit/68027222264bef9049d15fe4b32030ba4f382a4f))
* **guardrails:** gate client tools at the requires_action handoff ([#645](https://github.com/ttoss/soat/issues/645)) ([c1f6928](https://github.com/ttoss/soat/commit/c1f6928437df400225b76c0e2e59ce0d02f24d43))
* **guardrails:** gate orchestration tool nodes at dispatch ([#646](https://github.com/ttoss/soat/issues/646)) ([1f46da2](https://github.com/ttoss/soat/commit/1f46da28d542b434179a12f18a2a90bd29bffe58))
* **guardrails:** per-guardrail approval expiry via document expires_in ([#647](https://github.com/ttoss/soat/issues/647)) ([a0f373d](https://github.com/ttoss/soat/commit/a0f373d15540afdd4672f77b8de968d3751c708c))
* **iam:** Phase 0 — precise resource SRNs at isAllowed choke points ([#638](https://github.com/ttoss/soat/issues/638)) ([6f723d9](https://github.com/ttoss/soat/commit/6f723d909ac27650563d9eb65b029e8396e62abb))
* **orchestrations:** concurrency limits (per project + global) ([#642](https://github.com/ttoss/soat/issues/642)) ([e8c0b88](https://github.com/ttoss/soat/commit/e8c0b88425c6f1b9401fa18dc0293c7b120bf23a))
* **orchestrations:** queue-backed durable execution + idempotency keys (P1) ([#628](https://github.com/ttoss/soat/issues/628)) ([4b265ea](https://github.com/ttoss/soat/commit/4b265ea9da9df39c309e0130428fddff4bceff5e))
* **quotas:** Phase 1 — requests quotas, CRUD, and 429 middleware ([#631](https://github.com/ttoss/soat/issues/631)) ([6c66445](https://github.com/ttoss/soat/commit/6c664457bd3d49bbb7407f70738370fd0c0e0856))
* **quotas:** Phase 2 — token/cost quotas at the pre-generation check ([#635](https://github.com/ttoss/soat/issues/635)) ([c9a50cc](https://github.com/ttoss/soat/commit/c9a50cc881fefb87b5eea727f20133494bf68f06))
* **quotas:** Phase 3 — quota.exceeded webhook, monitor mode, formation resource ([#636](https://github.com/ttoss/soat/issues/636)) ([a4f8602](https://github.com/ttoss/soat/commit/a4f860244914fe67521069b971d3780e439b2cbd))

## [0.15.11](https://github.com/ttoss/soat/compare/v0.15.10...v0.15.11) (2026-07-20)

### Bug Fixes

* **cli:** route undeclared GET filter flags to query, not body ([#624](https://github.com/ttoss/soat/issues/624)) ([0f30e1c](https://github.com/ttoss/soat/commit/0f30e1c6f69842b5b38f2e167ad45ac771bcfd7b))

### Features

* **guardrails:** action-class evaluation engine + guardrail_ids attach layer (task 2.2) ([#620](https://github.com/ttoss/soat/issues/620)) ([13d50e2](https://github.com/ttoss/soat/commit/13d50e20f3cf19651fb796eb773fda2720996648))
* **guardrails:** action-class guardrails — M2 contract + resource (task 2.1) ([#582](https://github.com/ttoss/soat/issues/582)) ([6e7b99b](https://github.com/ttoss/soat/commit/6e7b99b1847f0bf6739445bb20505fbac6894831))
* **guardrails:** deprecate per-binding approval_policy as a routing source (task 2.7) ([#622](https://github.com/ttoss/soat/issues/622)) ([07de018](https://github.com/ttoss/soat/commit/07de018ba5065f3493701460e019af7e00d2a2c0))
* **guardrails:** remove per-binding approval_policy (task 2.8, breaking) ([#623](https://github.com/ttoss/soat/issues/623)) ([8a3152e](https://github.com/ttoss/soat/commit/8a3152ea6e6de05aceb4ac8b8a96c0ea3faa893c))
* **guardrails:** wire the evaluation engine into tool-dispatch + audit record + dry-run (tasks 2.3/2.6/2.9) ([#621](https://github.com/ttoss/soat/issues/621)) ([aafabcb](https://github.com/ttoss/soat/commit/aafabcbb522da5666bf6f25c37f140609fafb654)), closes [#620](https://github.com/ttoss/soat/issues/620)

### BREAKING CHANGES

* **guardrails:** the per-binding `approval_policy` on agent tool_bindings
  has been removed. Attach a guardrail instead (a `{ "class": "C" }`
  guardrail on the tool reproduces a `require_approval` binding).
  Guardrails are the sole tool-call gating mechanism.

## [0.15.10](https://github.com/ttoss/soat/compare/v0.15.9...v0.15.10) (2026-07-19)

### Bug Fixes

* **ai-providers:** handle dependents on delete instead of surfacing 500 ([#615](https://github.com/ttoss/soat/issues/615)) ([a62019c](https://github.com/ttoss/soat/commit/a62019c17b350eae197ab1da0287bd02b9194894))
* **workflows,tasks,users,mcp,cli:** resolve issues [#604](https://github.com/ttoss/soat/issues/604)–[#611](https://github.com/ttoss/soat/issues/611) ([#613](https://github.com/ttoss/soat/issues/613)) ([ab951df](https://github.com/ttoss/soat/commit/ab951df309525cf2e266d82e667b7418e5fc02a3)), closes [#605](https://github.com/ttoss/soat/issues/605) [#606](https://github.com/ttoss/soat/issues/606) [#607](https://github.com/ttoss/soat/issues/607) [#608](https://github.com/ttoss/soat/issues/608) [#609](https://github.com/ttoss/soat/issues/609) [#610](https://github.com/ttoss/soat/issues/610)

### Features

* **workflows:** Phase 3 — approval-gated transitions and stall/SLA sweeper ([#612](https://github.com/ttoss/soat/issues/612)) ([2265e3b](https://github.com/ttoss/soat/commit/2265e3bfc87bde66bb85d03a3189ce6f4d2e77cf)), closes [#591](https://github.com/ttoss/soat/issues/591)
* **workflows:** Phase 4 — formation resource + generic board view ([#593](https://github.com/ttoss/soat/issues/593)) ([#614](https://github.com/ttoss/soat/issues/614)) ([45507ff](https://github.com/ttoss/soat/commit/45507ff53435eae757e014278078b6d58d755e0f))

## [0.15.9](https://github.com/ttoss/soat/compare/v0.15.8...v0.15.9) (2026-07-18)

### Bug Fixes

* **tasks:** make post-dispatch automation writes atomic under a row lock ([#601](https://github.com/ttoss/soat/issues/601)) ([5cc147b](https://github.com/ttoss/soat/commit/5cc147bf16e8142f74cdf11e2ce30f02aa3f3421)), closes [#589](https://github.com/ttoss/soat/issues/589) [#590](https://github.com/ttoss/soat/issues/590)
* **tasks:** shallow-merge task payload on PATCH instead of replacing it ([#600](https://github.com/ttoss/soat/issues/600)) ([bca33bb](https://github.com/ttoss/soat/commit/bca33bb7fc21986f44a2cf138d1419222197cfee))
* **tasks:** surface guard-rejected on_complete transitions instead of leaving tasks silently stuck ([#599](https://github.com/ttoss/soat/issues/599)) ([6a1a851](https://github.com/ttoss/soat/commit/6a1a8516d853b26f6d5741e74ff1b0e263cee0ee)), closes [#589](https://github.com/ttoss/soat/issues/589)
* **workflows:** reject requires_approval: true at validation until Phase 3 ships ([#602](https://github.com/ttoss/soat/issues/602)) ([1e708f6](https://github.com/ttoss/soat/commit/1e708f6713e6ddd7f0f1d83ada7d55677ef3143d))

## [0.15.8](https://github.com/ttoss/soat/compare/v0.15.7...v0.15.8) (2026-07-18)

### Features

* **workflows,tasks:** stateful work-item module (workflows PRD, Phases 1–2) ([#583](https://github.com/ttoss/soat/issues/583)) ([4582786](https://github.com/ttoss/soat/commit/45827865bf3a5141c4401ddc638585ccfe37518a))

## [0.15.7](https://github.com/ttoss/soat/compare/v0.15.6...v0.15.7) (2026-07-18)

### Bug Fixes

* **formations:** reject substitution expressions in the static metadata field (F-16) ([#580](https://github.com/ttoss/soat/issues/580)) ([459eb80](https://github.com/ttoss/soat/commit/459eb80ccab7ec95d7e4e2004b416f340a520480))

### Features

* **agents,approvals:** tool-call approval interception on every surface (Milestone 1) ([#581](https://github.com/ttoss/soat/issues/581)) ([da69b2e](https://github.com/ttoss/soat/commit/da69b2e0271e441b9bd4b3d13f7fa0f7ffe1c4c9)), closes [#2](https://github.com/ttoss/soat/issues/2)
* **api-keys:** support unscoped API keys (optional project_id) ([#584](https://github.com/ttoss/soat/issues/584)) ([00360c2](https://github.com/ttoss/soat/commit/00360c2725e35e2c4b00a0f2f965c04bdc234a05))

## [0.15.6](https://github.com/ttoss/soat/compare/v0.15.5...v0.15.6) (2026-07-17)

### Bug Fixes

* **formations:** resolve sub/param/ref in top-level template metadata ([#578](https://github.com/ttoss/soat/issues/578)) ([842e496](https://github.com/ttoss/soat/commit/842e496e257159d9ae84051a8c33f3b761f0581e))

### Features

* **generations:** support writable generation.metadata (F-15) ([#577](https://github.com/ttoss/soat/issues/577)) ([10c8f14](https://github.com/ttoss/soat/commit/10c8f14c306e2ff79c276d28dccd0a0172bdf0df))

## [0.15.5](https://github.com/ttoss/soat/compare/v0.15.4...v0.15.5) (2026-07-17)

### Bug Fixes

* **formations:** persist document chunk config so plans converge (F-13) ([#570](https://github.com/ttoss/soat/issues/570)) ([9549e21](https://github.com/ttoss/soat/commit/9549e2113b84042f31284ea1f3b6d4df41018502))

### Features

* **formations:** add project_price resource type for declarable usage pricing ([#572](https://github.com/ttoss/soat/issues/572)) ([33f9601](https://github.com/ttoss/soat/commit/33f960104adb095c8681b44fdbf9383076971aab))
* **memories:** per-entry tags/metadata and entry-granularity tag filtering ([#571](https://github.com/ttoss/soat/issues/571)) ([0955ebc](https://github.com/ttoss/soat/commit/0955ebc819175d9002baa8fb4d456f0463f8eae5))

## [0.15.4](https://github.com/ttoss/soat/compare/v0.15.3...v0.15.4) (2026-07-16)

### Bug Fixes

* **formations:** allow document resource to declare a chunk strategy ([#559](https://github.com/ttoss/soat/issues/559)) ([dd8069e](https://github.com/ttoss/soat/commit/dd8069ee8faae228892c9ba3bbdf26ffe85577c0))
* **formations:** expose plan-formation diff and fix false-positive updates ([#560](https://github.com/ttoss/soat/issues/560)) ([07d0e25](https://github.com/ttoss/soat/commit/07d0e25bea78686443c5ca435501e8f1adc510a8))

### Features

* **usage:** per-run cost — run/node attribution, run receipt, run roll-up (Milestone 1) ([#562](https://github.com/ttoss/soat/issues/562)) ([7273bfb](https://github.com/ttoss/soat/commit/7273bfbbcb0bb65f638f4eaf2d916f502a58fdeb))
* **usage:** project usage aggregate endpoint (Milestone 3.1) ([#564](https://github.com/ttoss/soat/issues/564)) ([272fb39](https://github.com/ttoss/soat/commit/272fb3938a7559f3e6322ccf20b173351387fc64))
* **usage:** usage thresholds + threshold-crossed webhook (Milestone 3.2/3.3) ([#565](https://github.com/ttoss/soat/issues/565)) ([d04d3d8](https://github.com/ttoss/soat/commit/d04d3d8ed24980316e250dcae9f83585580cf0e9))

## [0.15.3](https://github.com/ttoss/soat/compare/v0.15.2...v0.15.3) (2026-07-16)

### Bug Fixes

* **cli:** send array-typed flags as arrays; harden knowledge search ([#553](https://github.com/ttoss/soat/issues/553)) ([760ee59](https://github.com/ttoss/soat/commit/760ee59b1a8748a8e9ee32babbb8a256054d2d80))
* **server:** bound boot schema-sync advisory-lock wait ([#549](https://github.com/ttoss/soat/issues/549)) ([978a27c](https://github.com/ttoss/soat/commit/978a27c5f6f04a42016089a9c04998ee898e8217))

### Features

* **orchestrations:** add require_delivery to webhook emit node (F-12) ([#554](https://github.com/ttoss/soat/issues/554)) ([6f74ce7](https://github.com/ttoss/soat/commit/6f74ce7dde856e4e0287e0181c190a75f726085a))

## [0.15.2](https://github.com/ttoss/soat/compare/v0.15.1...v0.15.2) (2026-07-15)

### Bug Fixes

* **server:** document_paths prefix filter, boundary-gated write_memory, signed webhook emit ([#545](https://github.com/ttoss/soat/issues/545)) ([ed3965d](https://github.com/ttoss/soat/commit/ed3965dbb88be2ffebb4490f0e2aa8dbbd08fbc8))

### Features

* **server:** serialize boot-time schema sync with a Postgres advisory lock ([#544](https://github.com/ttoss/soat/issues/544)) ([d59bba7](https://github.com/ttoss/soat/commit/d59bba73b9ef7327360201b05b5383fce7b01334))

## [0.15.1](https://github.com/ttoss/soat/compare/v0.15.0...v0.15.1) (2026-07-15)

### Bug Fixes

* **formations:** accept a parameterized cron on schedule triggers (resolve before required-check) ([#542](https://github.com/ttoss/soat/issues/542)) ([3066f6d](https://github.com/ttoss/soat/commit/3066f6daba0c53980672ca2a537154592b1c2cf7)), closes [#541](https://github.com/ttoss/soat/issues/541)
* **iam:** project-scoped tokens can resolve/get/update, not just list (approvals + secrets + triggers + webhooks) ([#541](https://github.com/ttoss/soat/issues/541)) ([91a0254](https://github.com/ttoss/soat/commit/91a02540bd75f97919c4564f7a32c65bb581dfbb))

# [0.15.0](https://github.com/ttoss/soat/compare/v0.14.12...v0.15.0) (2026-07-14)

### Features

* **approvals:** add the approval orchestration node producer ([#538](https://github.com/ttoss/soat/issues/538)) ([90fd793](https://github.com/ttoss/soat/commit/90fd793c570e53a5e91e39d7addb91c044009c8e)), closes [#1](https://github.com/ttoss/soat/issues/1)
* **website:** improve SEO with meta descriptions, robots.txt, and structured data ([#535](https://github.com/ttoss/soat/issues/535)) ([60b7c94](https://github.com/ttoss/soat/commit/60b7c94c809c630ea0cf7df6cf8b8a0e3454fc92))

## [0.14.12](https://github.com/ttoss/soat/compare/v0.14.11...v0.14.12) (2026-07-14)

### Bug Fixes

* **server:** round-trip orchestration JSON Logic keys verbatim ([#532](https://github.com/ttoss/soat/issues/532)) ([5e824e2](https://github.com/ttoss/soat/commit/5e824e2541de661d3dad32b77e2d26ec64c71395))

### Features

* **tools:** scope mcp tools with a denied_actions denylist ([#533](https://github.com/ttoss/soat/issues/533)) ([838bab1](https://github.com/ttoss/soat/commit/838bab1dee653aa32e72c8203e1290609f47e8ef)), closes [#521](https://github.com/ttoss/soat/issues/521)

## [0.14.11](https://github.com/ttoss/soat/compare/v0.14.10...v0.14.11) (2026-07-14)

### Bug Fixes

* **server:** orchestration var resolution, extraction gating, error messages ([#526](https://github.com/ttoss/soat/issues/526)) ([a16cccd](https://github.com/ttoss/soat/commit/a16cccd395e3e567b0b353296d8d82a370fc58d7))

## [0.14.10](https://github.com/ttoss/soat/compare/v0.14.9...v0.14.10) (2026-07-12)

### Bug Fixes

* **server:** scope memory-only knowledge injection and normalize formation knowledge_config casing ([#524](https://github.com/ttoss/soat/issues/524)) ([ed5503f](https://github.com/ttoss/soat/commit/ed5503f5e3290b74849475283e93b0047035a04b))

## [0.14.9](https://github.com/ttoss/soat/compare/v0.14.8...v0.14.9) (2026-07-12)

### Bug Fixes

* **formations:** stop re-reporting tombstoned resources, align plan with update ([#520](https://github.com/ttoss/soat/issues/520)) ([e1c26b0](https://github.com/ttoss/soat/commit/e1c26b0563b3832c9c189f4f3a7de223423db4b3))
* **server:** fall back to AWS default credential chain for Bedrock ([#522](https://github.com/ttoss/soat/issues/522)) ([73851f4](https://github.com/ttoss/soat/commit/73851f4f79317ed3903df44e4027dd300a4bed36)), closes [vercel/ai#2216](https://github.com/vercel/ai/issues/2216)

### Features

* **tools:** scope mcp tools to a subset of actions ([#521](https://github.com/ttoss/soat/issues/521)) ([285f3ca](https://github.com/ttoss/soat/commit/285f3ca71f7ba2ece3f3fe4ae39b42c24bf530c4))

## [0.14.8](https://github.com/ttoss/soat/compare/v0.14.7...v0.14.8) (2026-07-11)

### Bug Fixes

* **server:** preserve authored casing of client tool call args ([#518](https://github.com/ttoss/soat/issues/518)) ([fb3de5a](https://github.com/ttoss/soat/commit/fb3de5ad1a4d55e3d2741e8005d013502f8dc5f1))

## [0.14.7](https://github.com/ttoss/soat/compare/v0.14.6...v0.14.7) (2026-07-10)

**Note:** Version bump only for package ttoss-soat

## [0.14.6](https://github.com/ttoss/soat/compare/v0.14.5...v0.14.6) (2026-07-10)

### Bug Fixes

* CLI positional/--id support, formation params, and tool header casing ([#512](https://github.com/ttoss/soat/issues/512)) ([693ff65](https://github.com/ttoss/soat/commit/693ff6542bccc386165aaa593d8e59022c8f198e)), closes [#511](https://github.com/ttoss/soat/issues/511)
* **server:** preserve formation template key casing on read-back ([#511](https://github.com/ttoss/soat/issues/511)) ([981df4a](https://github.com/ttoss/soat/commit/981df4a62c55fb8b0ed6f7e6f4138765f95195d9))

## [0.14.5](https://github.com/ttoss/soat/compare/v0.14.4...v0.14.5) (2026-07-09)

### Bug Fixes

* price_books index name exceeds Postgres's 63-char limit, crashing every reboot ([#508](https://github.com/ttoss/soat/issues/508)) ([6aeb5e2](https://github.com/ttoss/soat/commit/6aeb5e29913220adb73612ebb4470f41a1c1b4fc))

## [0.14.4](https://github.com/ttoss/soat/compare/v0.14.3...v0.14.4) (2026-07-08)

### Bug Fixes

* **server:** boot on Aurora PostgreSQL 18.3 and surface DB connect errors ([#506](https://github.com/ttoss/soat/issues/506)) ([3078bb6](https://github.com/ttoss/soat/commit/3078bb69a38cae0b2517616124bb07bd1d1faf60))

### Features

* **ai-providers:** project self-service per-provider price overrides ([#498](https://github.com/ttoss/soat/issues/498)) ([#501](https://github.com/ttoss/soat/issues/501)) ([2880cf1](https://github.com/ttoss/soat/commit/2880cf1800f5972ac2c567af561cb28099df3df8))
* **pricing:** project + provider-slug price tier (3-tier pricing) ([#502](https://github.com/ttoss/soat/issues/502)) ([#504](https://github.com/ttoss/soat/issues/504)) ([b427abe](https://github.com/ttoss/soat/commit/b427abe1b84f7478dba510d0c4285970b66e7052))
* **usage:** per-generation billing receipt and price_id link ([#487](https://github.com/ttoss/soat/issues/487)) ([#496](https://github.com/ttoss/soat/issues/496)) ([55a4ee7](https://github.com/ttoss/soat/commit/55a4ee7ea89db7976b28b994ea55e3adaaa1ca21))

## [0.14.3](https://github.com/ttoss/soat/compare/v0.14.2...v0.14.3) (2026-07-08)

### Features

* **usage:** attribute usage meters to trace_id ([#484](https://github.com/ttoss/soat/issues/484)) ([#490](https://github.com/ttoss/soat/issues/490)) ([a46f70d](https://github.com/ttoss/soat/commit/a46f70dcdd2d5e2be2ac60e4769aa9b893b4509b)), closes [#482](https://github.com/ttoss/soat/issues/482)
* **usage:** attribute usage meters to trigger and logical action id ([#485](https://github.com/ttoss/soat/issues/485)) ([#491](https://github.com/ttoss/soat/issues/491)) ([a00b0e5](https://github.com/ttoss/soat/commit/a00b0e593ef3ebff56823c28650157b7f63ca9a7)), closes [#486](https://github.com/ttoss/soat/issues/486) [#482](https://github.com/ttoss/soat/issues/482)
* **usage:** per-generation token metering with reasoning tokens ([#483](https://github.com/ttoss/soat/issues/483)) ([#489](https://github.com/ttoss/soat/issues/489)) ([5c397f5](https://github.com/ttoss/soat/commit/5c397f566d32358daee89462a41883343d842fa2)), closes [#482](https://github.com/ttoss/soat/issues/482)
* **usage:** price book + write-time cost + default prices ([#488](https://github.com/ttoss/soat/issues/488)) ([#493](https://github.com/ttoss/soat/issues/493)) ([3063e64](https://github.com/ttoss/soat/commit/3063e640c454e1f02c5d1c7dd7a2f3307fb36f29)), closes [#482](https://github.com/ttoss/soat/issues/482) [#483](https://github.com/ttoss/soat/issues/483) [#483](https://github.com/ttoss/soat/issues/483) [#484](https://github.com/ttoss/soat/issues/484) [#485](https://github.com/ttoss/soat/issues/485) [#486](https://github.com/ttoss/soat/issues/486) [#482](https://github.com/ttoss/soat/issues/482)

## [0.14.2](https://github.com/ttoss/soat/compare/v0.14.1...v0.14.2) (2026-07-08)

### Bug Fixes

* **tools/formations:** preserve http tool input casing; support { ref } tool_id; cover inline-tool name validation ([#479](https://github.com/ttoss/soat/issues/479)) ([959b491](https://github.com/ttoss/soat/commit/959b4912dc886cd14145b892b3ae67c3d10dc80f))

## [0.14.1](https://github.com/ttoss/soat/compare/v0.14.0...v0.14.1) (2026-07-07)

### Bug Fixes

* include discussion-type tools in LLM tool list during agent generation ([#423](https://github.com/ttoss/soat/issues/423)) ([142b011](https://github.com/ttoss/soat/commit/142b0117f5b397b90ecc326bf2cc5e627d8ccde0))

### Features

* **server:** implement S3 file storage provider ([#472](https://github.com/ttoss/soat/issues/472)) ([b90e721](https://github.com/ttoss/soat/commit/b90e721cb6835e0d994e7500a35aabd68638415f))
* **server:** resolve projectId from token scope + flatten discussion_id tool field ([#422](https://github.com/ttoss/soat/issues/422)) ([dc1e7b5](https://github.com/ttoss/soat/commit/dc1e7b5c9d66baa40a5306c2b73e11ec7c7e27c3))
* **server:** support OpenAI and Bedrock embedding providers ([#473](https://github.com/ttoss/soat/issues/473)) ([b5d7fcf](https://github.com/ttoss/soat/commit/b5d7fcf41804e160b46d1cbe16f4453f87f34836))
* **triggers:** cron scheduler for schedule triggers (S6) ([#462](https://github.com/ttoss/soat/issues/462)) ([840708b](https://github.com/ttoss/soat/commit/840708bb00e47bec7eb4f98d1aee0192a9b9e3c6))
* **triggers:** formation support for triggers (S8) ([#468](https://github.com/ttoss/soat/issues/468)) ([dcd8f14](https://github.com/ttoss/soat/commit/dcd8f14c477fe582dc028ddaccc1e60b55e7bd29))
* **triggers:** inbound webhook endpoint (S5) ([#460](https://github.com/ttoss/soat/issues/460)) ([b0d43f7](https://github.com/ttoss/soat/commit/b0d43f7d9e95476ae1e47fceb5c6985db9ea31e5))

# [0.14.0](https://github.com/ttoss/soat/compare/v0.13.20...v0.14.0) (2026-07-05)

### Features

* **orchestrations:** crash recovery for in-flight runs (orphaned-run reaper) ([#415](https://github.com/ttoss/soat/issues/415)) ([c3148b3](https://github.com/ttoss/soat/commit/c3148b322c47c94cdd9e2bdada7ea1a0e6bb77d7)), closes [#407](https://github.com/ttoss/soat/issues/407) [#403](https://github.com/ttoss/soat/issues/403) [#404](https://github.com/ttoss/soat/issues/404) [#404](https://github.com/ttoss/soat/issues/404)
* **orchestrations:** per-node retry policy with backoff (R2.3) ([#416](https://github.com/ttoss/soat/issues/416)) ([22992a8](https://github.com/ttoss/soat/commit/22992a868c4ab3d0fbe10d11af20061c564fa6cd)), closes [#407](https://github.com/ttoss/soat/issues/407) [#403](https://github.com/ttoss/soat/issues/403) [#405](https://github.com/ttoss/soat/issues/405) [#405](https://github.com/ttoss/soat/issues/405)

## [0.13.20](https://github.com/ttoss/soat/compare/v0.13.19...v0.13.20) (2026-07-05)

### Bug Fixes

* **tools:** surface real upstream status for failed http tool calls ([#397](https://github.com/ttoss/soat/issues/397)) ([0e7a1d8](https://github.com/ttoss/soat/commit/0e7a1d8942f078cf82bf96213a0e8dd982f89ab8))

## [0.13.19](https://github.com/ttoss/soat/compare/v0.13.18...v0.13.19) (2026-07-04)

* feat(agents)!: normalize reasoning pipeline to a single branches/rounds primitive (#390) ([6d7a7fa](https://github.com/ttoss/soat/commit/6d7a7faecddde711c804df84749686298384a755)), closes [#390](https://github.com/ttoss/soat/issues/390) [#388](https://github.com/ttoss/soat/issues/388)

### Bug Fixes

* finalize human/webhook-receive node execution record on resume ([#391](https://github.com/ttoss/soat/issues/391)) ([7ab68de](https://github.com/ttoss/soat/commit/7ab68de08667da079e7f3fda278468a431e68592))
* **orchestrations:** normalize output_mapping paths without state. prefix ([#389](https://github.com/ttoss/soat/issues/389)) ([4fbd9d4](https://github.com/ttoss/soat/commit/4fbd9d40715753897b2d900289170fd6e1dbd547)), closes [#383](https://github.com/ttoss/soat/issues/383)

### Features

* **agents:** allow inline tool definitions alongside tool_ids ([#387](https://github.com/ttoss/soat/issues/387)) ([8fda25b](https://github.com/ttoss/soat/commit/8fda25b6aee9b51548bf81a331727d161446179f))
* **orchestrations:** durable background run execution ([#374](https://github.com/ttoss/soat/issues/374)) ([96a510d](https://github.com/ttoss/soat/commit/96a510ddb94674726237d62dac8f7c507eb01d11)), closes [#366](https://github.com/ttoss/soat/issues/366)

### BREAKING CHANGES

* `kind`, `count`, and `perspectives` are removed from the
reasoning step schema; existing configs using them are rejected with
INVALID_REASONING_CONFIG. Use `branches` instead.

## [0.13.18](https://github.com/ttoss/soat/compare/v0.13.17...v0.13.18) (2026-07-03)

### Bug Fixes

* resolve six orchestration/MCP/formations bugs via red-green TDD ([#381](https://github.com/ttoss/soat/issues/381)) ([10edd2c](https://github.com/ttoss/soat/commit/10edd2c7563b7f2a12d778910c5209576b20624d))

## [0.13.17](https://github.com/ttoss/soat/compare/v0.13.16...v0.13.17) (2026-07-03)

### Bug Fixes

* scope soat tool trace/context injection to schemas that declare it ([#372](https://github.com/ttoss/soat/issues/372)) ([8b455d9](https://github.com/ttoss/soat/commit/8b455d990beee8d21f66fcf92df8159b40a4e4ce)), closes [#371](https://github.com/ttoss/soat/issues/371)

## [0.13.16](https://github.com/ttoss/soat/compare/v0.13.15...v0.13.16) (2026-07-03)

### Bug Fixes

* **generations:** expose metadata.extraction via GET /generations endpoints ([#362](https://github.com/ttoss/soat/issues/362)) ([64a8443](https://github.com/ttoss/soat/commit/64a84438049d575b93084724e50fb1e02f179a0a)), closes [#359](https://github.com/ttoss/soat/issues/359)
* **server:** pass resource SRN to isAllowed for memories, ai-providers, memory-entries ([#361](https://github.com/ttoss/soat/issues/361)) ([7170f80](https://github.com/ttoss/soat/commit/7170f80475726d2421d1d4981cd0ad4bedbd7d92))
* **tools:** validate soat tool actions against the platform registry ([#364](https://github.com/ttoss/soat/issues/364)) ([b81bf11](https://github.com/ttoss/soat/commit/b81bf113a5221e29eb38f4f812961cdba359f32a)), closes [#358](https://github.com/ttoss/soat/issues/358)

### Features

* **agents:** add force delete for agents with dependent generations/traces ([#351](https://github.com/ttoss/soat/issues/351)) ([3ab07e4](https://github.com/ttoss/soat/commit/3ab07e4c89b14cad708cae72d4fa00cfa33af177)), closes [#343](https://github.com/ttoss/soat/issues/343)
* **projects:** add PROJECT_HAS_DEPENDENTS 409 and force-delete cascade ([#360](https://github.com/ttoss/soat/issues/360)) ([4642dab](https://github.com/ttoss/soat/commit/4642dab90a8edbfc7557c03dd3e14acdb9ddffce)), closes [343/#351](https://github.com/ttoss/soat/issues/351) [#353](https://github.com/ttoss/soat/issues/353)

## [0.13.15](https://github.com/ttoss/soat/compare/v0.13.14...v0.13.15) (2026-07-03)

### Bug Fixes

* **ingestion-rules:** correct audio converter tutorial for real providers ([#328](https://github.com/ttoss/soat/issues/328)) ([c10269e](https://github.com/ttoss/soat/commit/c10269e90d6a56c9d9d14ee8f7fc19e0bd655ccb))
* **knowledge:** inject retrieved knowledge as non-system reference content ([#342](https://github.com/ttoss/soat/issues/342)) ([3bf9702](https://github.com/ttoss/soat/commit/3bf970299cc3dec3c1d54ab2ac24f955fffbf8bd))
* **tools:** deep-resolve $refs in SOAT tool body schemas ([#344](https://github.com/ttoss/soat/issues/344)) ([#345](https://github.com/ttoss/soat/issues/345)) ([24c2a58](https://github.com/ttoss/soat/commit/24c2a58b5717c743bf822dfaa8e7389b42856f8f))

### Features

* **formations:** add orchestration resource type (agent squads) ([#341](https://github.com/ttoss/soat/issues/341)) ([0d86dbc](https://github.com/ttoss/soat/commit/0d86dbc453a09c470c1cb040d823a290f5affea6))
* **memories:** consolidate merges into a single fact via LLM (agent paths) ([#347](https://github.com/ttoss/soat/issues/347)) ([da3a367](https://github.com/ttoss/soat/commit/da3a367ad4b7beafc7586239e5c8c03df16d7fff))
* **tools:** add universal output_mapping field to reshape tool results ([#349](https://github.com/ttoss/soat/issues/349)) ([fb93b65](https://github.com/ttoss/soat/commit/fb93b65681fccdf11c22b76ab28ca1c65102101e)), closes [#346](https://github.com/ttoss/soat/issues/346)

## [0.13.14](https://github.com/ttoss/soat/compare/v0.13.13...v0.13.14) (2026-07-02)

### Bug Fixes

* **formations:** accept parameters on validate-formation ([#338](https://github.com/ttoss/soat/issues/338)) ([dcd0cd5](https://github.com/ttoss/soat/commit/dcd0cd56f4a128bc923b4325c115c3acb5a94f36)), closes [#319](https://github.com/ttoss/soat/issues/319)
* **tools:** resolve a bare-scalar pipeline output mapping ([#335](https://github.com/ttoss/soat/issues/335)) ([#337](https://github.com/ttoss/soat/issues/337)) ([91e74c9](https://github.com/ttoss/soat/commit/91e74c90601b55bd1a5909732696f8e1d432569b))

## [0.13.13](https://github.com/ttoss/soat/compare/v0.13.12...v0.13.13) (2026-07-02)

### Bug Fixes

* **server:** treat a deleted formation logical id as a fresh create ([#327](https://github.com/ttoss/soat/issues/327)) ([7f56f30](https://github.com/ttoss/soat/commit/7f56f30f739547f1773e99e5cd12cc42e1675358)), closes [#326](https://github.com/ttoss/soat/issues/326)

### Features

* **secrets:** generic {{secret:...}} reference syntax for tool configs and formation sub support ([#331](https://github.com/ttoss/soat/issues/331)) ([7dcf51f](https://github.com/ttoss/soat/commit/7dcf51f56b7ea05ad9940e89c2b4d0188ab02982))
* **tools:** support multipart/form-data requests in http tools ([#332](https://github.com/ttoss/soat/issues/332)) ([690e54b](https://github.com/ttoss/soat/commit/690e54b02e30e18d644afb5316aeb4f1165308ae)), closes [#329](https://github.com/ttoss/soat/issues/329)

## [0.13.12](https://github.com/ttoss/soat/compare/v0.13.11...v0.13.12) (2026-07-02)

### Bug Fixes

* **server:** resolve JSON Logic markers recursively in pipeline and orchestration input mappings ([#324](https://github.com/ttoss/soat/issues/324)) ([7f6e0cb](https://github.com/ttoss/soat/commit/7f6e0cbccda7e24a300a7f5514c4a39fa20c777c))

## [0.13.11](https://github.com/ttoss/soat/compare/v0.13.10...v0.13.11) (2026-07-02)

### Bug Fixes

* **app:** render a file picker on the Files create form ([#314](https://github.com/ttoss/soat/issues/314)) ([b62d307](https://github.com/ttoss/soat/commit/b62d3079fe62fca8d3ec08aa661ebb04807fcb47))
* resolve CI build warnings in openapi specs and app engine files ([#313](https://github.com/ttoss/soat/issues/313)) ([ff0f362](https://github.com/ttoss/soat/commit/ff0f362345a755faddd9210b2b7382f083d826bc))

## [0.13.10](https://github.com/ttoss/soat/compare/v0.13.9...v0.13.10) (2026-07-01)

### Bug Fixes

* **files:** return 409 instead of 500 on duplicate path uploads ([#307](https://github.com/ttoss/soat/issues/307)) ([103a5b9](https://github.com/ttoss/soat/commit/103a5b9bc879478a7becf2844b817c52956603c2))
* **formations:** treat already-gone resources as deleted during teardown ([#311](https://github.com/ttoss/soat/issues/311)) ([7a06f3c](https://github.com/ttoss/soat/commit/7a06f3c29f47bda6cb1822321d5c83598cbf4def))

### Features

* **agents:** add output_schema for structured output generation ([#309](https://github.com/ttoss/soat/issues/309)) ([15c4e53](https://github.com/ttoss/soat/commit/15c4e536fd90305198686bae7327b7812c1a91b5))
* **files:** expose upload-file-with-token as an MCP tool ([#303](https://github.com/ttoss/soat/issues/303)) ([5c9796f](https://github.com/ttoss/soat/commit/5c9796f10c3a46d0d133b236eb0f976e6376a58d))

## [0.13.9](https://github.com/ttoss/soat/compare/v0.13.8...v0.13.9) (2026-06-29)

### Features

* **formations:** support use_previous_value for parameters on update ([#301](https://github.com/ttoss/soat/issues/301)) ([d270478](https://github.com/ttoss/soat/commit/d2704787907f389e51786f6cd6f7de37456152b7))
* **iam:** enforce OAuth consent and require single-project API keys ([#298](https://github.com/ttoss/soat/issues/298)) ([4a7090d](https://github.com/ttoss/soat/commit/4a7090d92606acdb1b96acc225bc73f266962669))
* **server:** enforce required + nested request-body validation ([#299](https://github.com/ttoss/soat/issues/299)) ([10e32af](https://github.com/ttoss/soat/commit/10e32af43b6ecd6f8562aa69d8e66236529338fa))
* **server:** validate unknown request fields via global middleware ([#297](https://github.com/ttoss/soat/issues/297)) ([e1e123a](https://github.com/ttoss/soat/commit/e1e123a3693b67eec601e14e5a77ed94670927b2))

### BREAKING CHANGES

* **iam:** API keys now require `project_id`; global (all-project)
keys can no longer be created, and an existing key's project scope cannot
be cleared. OAuth access tokens now enforce the consented scope at
request time, so a token may have fewer effective permissions than
before (limited to what was consented, intersected with the user).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01163By7fL9BGukpxNd3duHY

* test(oauth): assert user-policy ceiling holds through an OAuth token

A non-admin with a read-only policy and an OAuth token consented to all
permissions (`*`) can still read but cannot delete a file — proving the
consented scope cannot escalate beyond the owning user's policies, the
same ceiling already verified for API keys.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01163By7fL9BGukpxNd3duHY

## [0.13.8](https://github.com/ttoss/soat/compare/v0.13.7...v0.13.8) (2026-06-28)

### Bug Fixes

* **agents:** address UX/docs issues from [#293](https://github.com/ttoss/soat/issues/293) (Bedrock, PATCH, unknown fields, trace_id) ([#294](https://github.com/ttoss/soat/issues/294)) ([31fafc6](https://github.com/ttoss/soat/commit/31fafc654844da7f62975a048a50a2590ba1e741))
* **app:** surface sub-resource writes as actions and run them with the right verb ([#292](https://github.com/ttoss/soat/issues/292)) ([adf305d](https://github.com/ttoss/soat/commit/adf305d463b57657496e7deefd61641e31b1e23e))

### Features

* **projects:** add rename endpoint and fix project-scoped GET access ([#291](https://github.com/ttoss/soat/issues/291)) ([1e5723e](https://github.com/ttoss/soat/commit/1e5723ed4a8d08c3f1133d5c832d6f35369b4e9d))

## [0.13.7](https://github.com/ttoss/soat/compare/v0.13.6...v0.13.7) (2026-06-27)

* feat(reasoning)!: replace reflect/debate with a generic pipeline mode (#285) ([1bb12e8](https://github.com/ttoss/soat/commit/1bb12e8b02e116cec9bd0ff46fc48889ac1d34c9)), closes [#285](https://github.com/ttoss/soat/issues/285) [#286](https://github.com/ttoss/soat/issues/286)

### Bug Fixes

* **documents:** robust ingestion errors, status endpoint, and re-ingest ([#283](https://github.com/ttoss/soat/issues/283)) ([e4cc102](https://github.com/ttoss/soat/commit/e4cc102142368a409184f54b2ccdc3d3a5989257))
* **knowledge:** fix empty results when projectId combined with documentPaths ([#282](https://github.com/ttoss/soat/issues/282)) ([07fb2a9](https://github.com/ttoss/soat/commit/07fb2a9f8dae081b64d6fd598514c54c88311868))
* list-documents with project_id returns empty for admin OAuth tokens ([#284](https://github.com/ttoss/soat/issues/284)) ([0a22ba6](https://github.com/ttoss/soat/commit/0a22ba68c64cfbf43405c47e33f594c9f04bb57b))

### Features

* **reasoning:** observability for deep-thinking deliberation ([#280](https://github.com/ttoss/soat/issues/280)) ([4cff79b](https://github.com/ttoss/soat/commit/4cff79bb4a85b4396d9b0cd39bb99369201e53b2))

### BREAKING CHANGES

* reasoning.mode no longer accepts `reflect` or `debate`, and
the `critique`/`perspectives`/`max_rounds`/`synthesis` fields are removed. Use
`mode: pipeline` with `steps`. Agents already stored with the old modes become
inert no-ops (the plain draft is returned).

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01G6ic7jk7gJdbkpzumsTAA2

## [0.13.6](https://github.com/ttoss/soat/compare/v0.13.5...v0.13.6) (2026-06-25)

### Bug Fixes

* scope MCP OAuth sessions to the selected project ([#278](https://github.com/ttoss/soat/issues/278)) ([3c19877](https://github.com/ttoss/soat/commit/3c198772b9a093c55d6d78d1a47da87415f22348)), closes [#273](https://github.com/ttoss/soat/issues/273)

### Features

* **app:** add file upload support for multipart/form-data operations ([#276](https://github.com/ttoss/soat/issues/276)) ([a133ce4](https://github.com/ttoss/soat/commit/a133ce49b237f7c003f3792f6c5b8914194e0d65))
* **files:** address files by prefix + filename, read-only path key ([#275](https://github.com/ttoss/soat/issues/275)) ([95edfc4](https://github.com/ttoss/soat/commit/95edfc43a5af81b3f65cd198b6eb4a16739a4954))
* **files:** return absolute upload_url when SERVER_BASE_URL is set ([#277](https://github.com/ttoss/soat/issues/277)) ([26a50fe](https://github.com/ttoss/soat/commit/26a50fe998cf2643a30a0a24452b1d59c30f00a2))

## [0.13.5](https://github.com/ttoss/soat/compare/v0.13.4...v0.13.5) (2026-06-25)

### Bug Fixes

* **mcp:** enforce project-key scope in list-projects for admin users ([#268](https://github.com/ttoss/soat/issues/268)) ([b4a8918](https://github.com/ttoss/soat/commit/b4a8918991d2ad71b9ab4c673166ca483472cf66)), closes [#266](https://github.com/ttoss/soat/issues/266)

### Features

* **files:** add upload token endpoint for large file uploads via MCP ([#269](https://github.com/ttoss/soat/issues/269)) ([e62627c](https://github.com/ttoss/soat/commit/e62627c2409a1d8049f80fdd21fbd02e3ccbe29e))
* **server:** make projectId implicit for project-scoped API keys ([#270](https://github.com/ttoss/soat/issues/270)) ([026edb7](https://github.com/ttoss/soat/commit/026edb7446f3cb176ef33a2087facd719d9f5095)), closes [#267](https://github.com/ttoss/soat/issues/267) [#267](https://github.com/ttoss/soat/issues/267)

## [0.13.4](https://github.com/ttoss/soat/compare/v0.13.3...v0.13.4) (2026-06-25)

### Bug Fixes

* reject action in tool nodes and support presetParameters.action for soat tools ([#258](https://github.com/ttoss/soat/issues/258)) ([1315977](https://github.com/ttoss/soat/commit/1315977b18013a79745955dafca9521834ae665b))

### Features

* add pipeline tool type for deterministic multi-step tool sequences ([#260](https://github.com/ttoss/soat/issues/260)) ([4a90872](https://github.com/ttoss/soat/commit/4a90872bcd7b073b663155c6a4be60e65d23cdbb))
* improve debate round visibility and trace generation embedding ([#259](https://github.com/ttoss/soat/issues/259)) ([b5fdbff](https://github.com/ttoss/soat/commit/b5fdbffd1ca83e6e43909bb4578747fb0eb2f81b))
* orchestration poll node (+ friendly durations, delay docs) ([#261](https://github.com/ttoss/soat/issues/261)) ([823702e](https://github.com/ttoss/soat/commit/823702eddf05d1a56242f7d7ab3c86cf0dbb0806))
* tighten weak/inconsistent REST field names ([#263](https://github.com/ttoss/soat/issues/263)) ([e5a3e84](https://github.com/ttoss/soat/commit/e5a3e84a))

### BREAKING CHANGES

* knowledge search results expose `similarity_score` instead of `score`, and memory entries expose `source_type` instead of `source`. The SDK and CLI surfaces are regenerated to match ([#263](https://github.com/ttoss/soat/issues/263)).

## [0.13.3](https://github.com/ttoss/soat/compare/v0.13.2...v0.13.3) (2026-06-24)

### Bug Fixes

* expose debate perspective outputs as child generation records ([#251](https://github.com/ttoss/soat/issues/251)) ([d8308d6](https://github.com/ttoss/soat/commit/d8308d6aa65b20848f33ef7cf11ce5fba613f338))

### Features

* **documents:** async file ingestion with 202 + job status polling ([#250](https://github.com/ttoss/soat/issues/250)) ([9e07595](https://github.com/ttoss/soat/commit/9e075959068ddd277c5db892f3f4defb73a96979))
* **knowledge:** expose memory_name in knowledge results; align memory embedding docs ([#252](https://github.com/ttoss/soat/issues/252)) ([60df773](https://github.com/ttoss/soat/commit/60df773061b1555e44f6b5b2f32d47955f868888)), closes [#2](https://github.com/ttoss/soat/issues/2) [#1](https://github.com/ttoss/soat/issues/1)
* **orchestrations:** record skipped node executions on completed runs ([#253](https://github.com/ttoss/soat/issues/253)) ([0a6f9b9](https://github.com/ttoss/soat/commit/0a6f9b9849fa73d90d89c850c01b7e424d7f796e))

## [0.13.2](https://github.com/ttoss/soat/compare/v0.13.1...v0.13.2) (2026-06-24)

### Bug Fixes

* **debate:** wrap AI SDK result in plain object before orchestration ([#247](https://github.com/ttoss/soat/issues/247)) ([a7f19c0](https://github.com/ttoss/soat/commit/a7f19c0ba95d5dcd5b57d4450bc4ec18318c2d41))

### Features

* **documents:** native file ingestion with DocumentChunk model ([#245](https://github.com/ttoss/soat/issues/245)) ([5e9776c](https://github.com/ttoss/soat/commit/5e9776c9c01d456a360b6c5ae595098d87bfcb24))

## [0.13.1](https://github.com/ttoss/soat/compare/v0.13.0...v0.13.1) (2026-06-23)

* Make orchestration run input usable: object MCP schema + JSON Logic inputMapping (#240) ([3cadc79](https://github.com/ttoss/soat/commit/3cadc79612d3cecbbe079fdea83f47c0c4de0dab)), closes [#240](https://github.com/ttoss/soat/issues/240)

### Features

* **orchestrations:** static validation for graphs and input_mapping ([#242](https://github.com/ttoss/soat/issues/242)) ([c3a6e10](https://github.com/ttoss/soat/commit/c3a6e109fd8142137cecf96f8e26775dcf28d700))
* record per-node executions for orchestration runs ([#241](https://github.com/ttoss/soat/issues/241)) ([80cb1d6](https://github.com/ttoss/soat/commit/80cb1d6db9e828f8ff6bea86ae171826ddcfa43a))

### BREAKING CHANGES

* inputMapping values are no longer `state.<key>` path
strings. A bare string is now a literal; use `{var: 'key'}` to read from
state. outputMapping is unchanged (still a state path — JSON Logic cannot
express a write target). Tutorial, module docs, smoke tests, and unit tests
migrated to the new syntax.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01452qqr3rQwdrBTmGnwtLtc

# [0.13.0](https://github.com/ttoss/soat/compare/v0.12.5...v0.13.0) (2026-06-23)

* refactor(api)!: redesign REST surface to eliminate duplicate paths & MCP tools (D1–D11) (#237) ([3821c1d](https://github.com/ttoss/soat/commit/3821c1de45b7e1b6d401b44bd646a285701f58ca)), closes [#237](https://github.com/ttoss/soat/issues/237)

### Features

* **app:** apply soat-design brand and engine view polish ([#235](https://github.com/ttoss/soat/issues/235)) ([3b0f072](https://github.com/ttoss/soat/commit/3b0f072934fc3e42471f6b8e3b8ec98337d6d1ef))
* **oauth:** issue and rotate refresh tokens for MCP sessions ([#239](https://github.com/ttoss/soat/issues/239)) ([5f9d69d](https://github.com/ttoss/soat/commit/5f9d69d472ceb9c7a54db87d718c1e41a8254be7))

### BREAKING CHANGES

* the nested actor endpoints are removed; use /actors with the
agent_id/chat_id/conversation_id fields and filters instead.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: flatten agent sessions to top-level /sessions (D2/D8/D10)

Sessions become a top-level resource keyed by their globally-unique id:

- /agents/{agent_id}/sessions[/{session_id}][/...]  →  /sessions[/{session_id}][/...]
- create takes agent_id in the body; list filters with ?agent_id=
- session sub-routes (messages, generate, tool-outputs, tags) move under
  /sessions/{session_id}/...
- drop GET /sessions/{session_id}/messages (listAgentSessionMessages): it was a
  pure projection of the conversation's messages — read history via the session's
  conversation_id and GET /conversations/{id}/messages (D8/D10)

Route access control now resolves the session → agent + project (findSessionAccess)
instead of reading agent_id from the path; lib signatures are unchanged so the
sessions formation module (which self-resolves the agent id) needs no change.
operationIds renamed (createAgentSession→createSession, etc.); permission actions
kept as agents:* (policy-action renaming is out of scope for a path redesign).

Updates spec, routes, lib, permissions manifest, sessions module doc, and REST +
MCP + fk-on-delete tests. Tutorials are updated in a later batched pass (validated
via the Docker tutorial CI).
* agent session endpoints move from /agents/{agent_id}/sessions to
/sessions; the session message-list endpoint is removed (use the conversation).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: flatten orchestration runs to top-level /orchestration-runs (D2)

- /orchestrations/{id}/runs[/{run_id}][/...]  →  /orchestration-runs[/{run_id}][/...]
- start takes orchestration_id in the body; list filters with ?orchestration_id=
- get/cancel/resume/human-input key off the globally-unique run_id alone

The run-action lib functions already accepted orchestrationPublicId as optional,
so only listOrchestrationRuns needed it relaxed to an optional filter (lists all
accessible runs when absent). Routes, OpenAPI spec, orchestrations module doc,
REST tests, and smoke tests updated; SDK/CLI regenerated.
* orchestration run endpoints move from
/orchestrations/{id}/runs to /orchestration-runs.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: flatten memory entries to top-level /memory-entries (D2)

- /memories/{memory_id}/entries[/{entry_id}]  →  /memory-entries[/{entry_id}]
- create takes memory_id in the body; list requires ?memory_id= (entries have no
  independent project scope, so the owning memory is required for access control)
- get/update/delete key off the globally-unique entry_id; access is resolved via
  the entry's owning memory's project

Lib signatures unchanged, so the memory-entries formation module and its
formations.yaml schema (already memory_id-based) need no change. Router moves
from under memoriesRouter to top-level. Routes, spec, memories module doc, and
REST tests (memories/knowledge/memoryExtraction/fkOnDelete) updated; smoke test
needs no change (--memory-id flag maps to body/query automatically). SDK/CLI
regenerated.
* memory entry endpoints move from /memories/{id}/entries to
/memory-entries.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: flatten webhook deliveries to top-level /webhook-deliveries (D2)

- /webhooks/{webhook_id}/deliveries[/{delivery_id}]  →  /webhook-deliveries[/{delivery_id}]
- list requires ?webhook_id= (deliveries have no independent project scope)
- get keys off the globally-unique delivery_id; access resolved via the
  delivery's owning webhook's project

The delivery responses now include webhook_id (added to the lib mappers, the
Delivery schema, and the module data model) so a delivery is self-describing as a
top-level resource. Routes stay in webhooksRouter (already top-level). Spec,
module doc, and REST tests updated; smoke needs no change (--webhook-id maps to
the query flag). SDK/CLI regenerated.
* webhook delivery endpoints move from /webhooks/{id}/deliveries
to /webhook-deliveries.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* docs: update api-redesign progress log (D2 flatten slices done)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: list generations top-level, drop /traces/{id}/generations (D3)

- add GET /api/v1/generations (listGenerations) with agent_id/trace_id/status
  filters — wires up the previously-unused listGenerations lib and adds a
  trace_id filter; new permission action generations:ListGenerations
- remove GET /traces/{trace_id}/generations (getTraceGenerations) + its lib
  function, TraceGenerations schema, and traces:GetTraceGenerations permission

The replacement returns full paginated generation records (not just IDs), and an
unknown trace_id filter yields an empty page rather than 404. Routes, specs,
permissions, traces/generations module docs, REST tests, and smoke updated;
SDK/CLI regenerated.
* GET /traces/{trace_id}/generations is removed; use
GET /generations?trace_id= instead (now returns full records, not ID lists).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: list user policies via /policies?user_id=, drop nested read (D3/D4/D11)

- add user_id filter to listPolicies; GET /policies?user_id= returns the policies
  attached to a user (unknown user → empty list)
- remove GET /users/{user_id}/policies (getUserPolicies) + its lib function and
  the users:GetUserPolicies permission
- keep PUT /users/{user_id}/policies (attachUserPolicies) — the relationship
  WRITE stays a dedicated, privileged verb per D4/D11 (reads dedup to a filter,
  writes stay side-specific)

Routes, specs, permissions, policies module doc, and policies tests updated;
SDK/CLI regenerated (147 routes).
* GET /users/{user_id}/policies is removed; use
GET /policies?user_id= instead.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* refactor(api)!: relocate stateless completions to POST /chat/completions (D9)

The OpenAI-compatible stateless completions endpoint has nothing to do with the
chats resource, so it moves out from under it:

- POST /chats/completions  →  POST /chat/completions (createChatCompletion)
- POST /chats/{chat_id}/completions (chat-scoped) unchanged

The singular /chat/completions path mirrors OpenAI's, so an OpenAI SDK can target
it by base URL alone; it also removes the latent /chats/completions vs
/chats/{chat_id}/completions route ambiguity. operationId and permission action
are unchanged (so the CLI command create-chat-completion and smoke tests need no
change). Route, spec, chats module doc, and REST tests updated; SDK/CLI
regenerated.
* the stateless chat completions endpoint moves from
/chats/completions to /chat/completions.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* docs: update api-redesign progress log (D1-D11 implementation complete)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* test(cli)!: update orchestration-run command tests for flattened paths (D2)

The CLI package has its own route tests; update them for the /orchestration-runs
flattening — start/list hit the top-level collection, get/cancel/resume key off
--run-id only (the --orchestration-id path flag is gone).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* docs(tutorials)!: update tutorials & getting-started for the redesigned API

Fix all tutorial CLI/SDK/curl tabs (and getting-started) for the flattened
surface — the CI tutorial runner failed chat-with-llm and
debug-session-generation-trace-history on the removed/renamed session commands:

- create-agent-session → create-session (agent_id now a body field)
- add-session-message / generate-session-response: drop --agent-id
- list-agent-session-messages (removed) → list-conversation-messages via the
  session's conversation_id (captured at creation)
- get-trace-generations / GET /traces/{id}/generations → GET /generations?trace_id=
- session/run/entry/delivery/policy/chat-completions paths flattened in curl/SDK
  tabs across chat-with-llm, debug-session-generation-trace-history,
  connect-third-party-llms, orchestrate-a-sonnet, memories-agent

Generated reference docs (api/cli/mcp/sdk) are gitignored and rebuilt in CI.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* fix(api): MDX-safe descriptions + smoke commands for redesigned routes

CI surfaced two real failures (server + CLI unit tests now pass):

1. Docusaurus build of /docs/mcp/tools failed with "ReferenceError: trace_id is
   not defined" — the generated MCP tools doc is MDX, and two operation
   descriptions I added contained literal {trace_id}/{user_id}, which MDX parses
   as JS expressions. Reworded to drop the braces.
2. Smoke tests hit removed/renamed CLI commands missed in earlier slices:
   get-user-policies → list-policies --user-id; create-agent-actor →
   create-actor --agent-id; list-conversation-actors → list-actors
   --conversation-id; create-agent-session → create-session; add-session-message
   no longer takes --agent_id.

Tutorials pass. Generated MCP/SDK/CLI docs are gitignored and rebuilt in CI from
the corrected specs.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* fix(api): server test fallout from the redesign (CI-surfaced)

First CI run of the server suite (couldn't run locally — no babel-jest) surfaced
12 failures, all addressed:

- sessions: 4 tests read the removed GET /sessions/:id/messages (405). Add a
  listSessionMessages helper that resolves the session's conversation_id and
  reads GET /conversations/:id/messages.
- policies: drop the leftover GET /users/:userId/policies describe block (that
  endpoint was removed; per-user listing is covered by GET /policies?user_id=).
- generations & orchestration-runs list routes: return 403 (not an empty 200)
  when the caller has access to zero projects, matching the modules' existing
  read-permission behavior and the "403/404" test expectations.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* fix(test): session message reads need conversations:GetConversation (D8)

The 4 session tests that read message history go through
GET /conversations/:id/messages (the session message-list endpoint was removed,
D8). That endpoint is governed by conversations:GetConversation, which the
session test user lacked → 403. Grant it (and drop the now-dead
agents:ListSessionMessages action). Document the permission requirement on the
sessions module page.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

* test(server): cover sessionTags not-found guard to restore coverage

All 1582 server tests pass; the build now fails only on a coverage threshold:
sessionTags.ts branch coverage fell to 60% (needs 65%). The session-tags routes
now resolve+404 the session (checkSessionAccess) before calling the lib, so the
lib's own "session not found" guard is no longer hit via REST. Add a direct lib
test exercising that guard for getSessionTags/updateSessionTags. The defensive
check is kept (guards against a delete race between access check and lib call).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>

## [0.12.5](https://github.com/ttoss/soat/compare/v0.12.4...v0.12.5) (2026-06-23)

### Bug Fixes

* **bedrock:** support apiKey-based auth for AWS Bedrock API keys ([#236](https://github.com/ttoss/soat/issues/236)) ([e807539](https://github.com/ttoss/soat/commit/e8075393a4fc1dfe35aab401417528e5cc145a59))

## [0.12.4](https://github.com/ttoss/soat/compare/v0.12.3...v0.12.4) (2026-06-22)

### Bug Fixes

* **server:** document GET /api/v1/projects so the app can create projects ([#229](https://github.com/ttoss/soat/issues/229)) ([47bf1e9](https://github.com/ttoss/soat/commit/47bf1e92e67ceb118f7cd7c30d3c77fb6b0cfa10))

### Features

* **app:** display app version in sidebar footer ([#231](https://github.com/ttoss/soat/issues/231)) ([99ed16a](https://github.com/ttoss/soat/commit/99ed16ac0ce4dafd15cf2c906d4710b21c75f75e))
* **app:** flatten the sidebar modules into a single list ([#230](https://github.com/ttoss/soat/issues/230)) ([040664d](https://github.com/ttoss/soat/commit/040664d45c34e247dba792566c20534c4c7969cb))
* **app:** spec-driven cross-ref links, sidebar nav & project picker ([#233](https://github.com/ttoss/soat/issues/233)) ([aabe9a3](https://github.com/ttoss/soat/commit/aabe9a3b34fe616b10122b28fb58253a907069c5))

## [0.12.3](https://github.com/ttoss/soat/compare/v0.12.2...v0.12.3) (2026-06-22)

### Features

* **docs:** add docs module exposing platform documentation via REST and MCP ([#226](https://github.com/ttoss/soat/issues/226)) ([7cba13a](https://github.com/ttoss/soat/commit/7cba13a239a124e4e61e9a56a17d6753e6b5869e)), closes [#214](https://github.com/ttoss/soat/issues/214)
* **embeddings:** add POST /api/v1/embeddings endpoint ([#224](https://github.com/ttoss/soat/issues/224)) ([789e3b6](https://github.com/ttoss/soat/commit/789e3b68253b1681c047f7e7790d5fbe920667d0))
* **website:** apply SOAT design system visual polish ([#227](https://github.com/ttoss/soat/issues/227)) ([de0db47](https://github.com/ttoss/soat/commit/de0db47f6287de26eee3c158f0e2e3b983dc8c3d)), closes [#080c14](https://github.com/ttoss/soat/issues/080c14)

## [0.12.2](https://github.com/ttoss/soat/compare/v0.12.0...v0.12.2) (2026-06-21)

### Bug Fixes

* **oauth:** include publicId and role in OAuth tokens ([#223](https://github.com/ttoss/soat/issues/223)) ([1f18b2a](https://github.com/ttoss/soat/commit/1f18b2a8287afa0841128fc0eee5cb694d0481e1))

### Features

* **mcp:** enable stateful mode to return Mcp-Session-Id on initialize ([#220](https://github.com/ttoss/soat/issues/220)) ([ae48fb9](https://github.com/ttoss/soat/commit/ae48fb956ccf4d56227d609a4b584f3fb6d16a32))

## [0.12.1](https://github.com/ttoss/soat/compare/v0.12.0...v0.12.1) (2026-06-21)

### Features

* **mcp:** enable stateful mode to return Mcp-Session-Id on initialize ([#220](https://github.com/ttoss/soat/issues/220)) ([ae48fb9](https://github.com/ttoss/soat/commit/ae48fb956ccf4d56227d609a4b584f3fb6d16a32))

# [0.12.0](https://github.com/ttoss/soat/compare/v0.11.0...v0.12.0) (2026-06-21)

### Features

* **app,website:** implement SOAT design system ([#214](https://github.com/ttoss/soat/issues/214)) ([73aad7b](https://github.com/ttoss/soat/commit/73aad7b1bb0c2108ec3c10086969806f6da7c4c2))
* **app:** action endpoints in the rendering engine (Phase 3) ([#207](https://github.com/ttoss/soat/issues/207)) ([1feaf1e](https://github.com/ttoss/soat/commit/1feaf1e418a576228ef56138c50b2f6b73ad8afd))
* **app:** AI Guide Chat sidebar (Phase 4) ([#213](https://github.com/ttoss/soat/issues/213)) ([01d5164](https://github.com/ttoss/soat/commit/01d5164b8ad15736c852a9635c121de6b1711ce0))
* **mcp:** add root alias and OAuth discovery for Claude Connectors ([#218](https://github.com/ttoss/soat/issues/218)) ([69bc80e](https://github.com/ttoss/soat/commit/69bc80e8fd9341faaf6a2d4c0f0de43a721e4f32))
* **mcp:** lean on @ttoss/http-server-mcp built-ins for OAuth discovery (A3) ([#217](https://github.com/ttoss/soat/issues/217)) ([ec6bfb9](https://github.com/ttoss/soat/commit/ec6bfb9be4e53d05cac0fe127b0871f4a03cf507))
* **server:** OAuth 2.1 consent screen for MCP ([#212](https://github.com/ttoss/soat/issues/212)) ([d1d4b21](https://github.com/ttoss/soat/commit/d1d4b21813e575652b7fec1593d737df6b3711a6))
* **server:** replace in-memory OAuth stores with Postgres (A1+A2) ([#216](https://github.com/ttoss/soat/issues/216)) ([73544ea](https://github.com/ttoss/soat/commit/73544ea1a0f72d3361d33266f01211e36ebac2c5))

# [0.11.0](https://github.com/ttoss/soat/compare/v0.9.1...v0.11.0) (2026-06-13)

### Features

* **app:** OpenAPI-driven generic UI engine with workspace shell ([#205](https://github.com/ttoss/soat/issues/205)) ([54a8272](https://github.com/ttoss/soat/commit/54a8272d3d73f1831fef4318895a1bc74c876807)), closes [#1A73E8](https://github.com/ttoss/soat/issues/1A73E8) [#00E5FF](https://github.com/ttoss/soat/issues/00E5FF)
* debate mode — Phase 2 multi-perspective deliberation ([#202](https://github.com/ttoss/soat/issues/202)) ([d3e66c3](https://github.com/ttoss/soat/commit/d3e66c3e19aeafb941d285e4008b2eddede8ada8))
* **server:** deep-thinking reasoning — PRD reframe + provider-native effort + reflect mode ([#200](https://github.com/ttoss/soat/issues/200)) ([dec6192](https://github.com/ttoss/soat/commit/dec61927979ac72bbce33f3b5c6428fa228a9a56))

# [0.10.0](https://github.com/ttoss/soat/compare/v0.9.1...v0.10.0) (2026-06-13)

### Bug Fixes

* **server:** add coverage for SPA static middleware to meet 65% threshold ([24d14dc](https://github.com/ttoss/soat/commit/24d14dcb0837e9174718446c77f19ecbd63365df))

### Features

* **app:** add @soat/app — auth flow with login page and welcome screen ([ef45db5](https://github.com/ttoss/soat/commit/ef45db5f4d8980efa635052ab2a7f84d55a7721a))
* debate mode — Phase 2 multi-perspective deliberation ([#202](https://github.com/ttoss/soat/issues/202)) ([d3e66c3](https://github.com/ttoss/soat/commit/d3e66c3e19aeafb941d285e4008b2eddede8ada8))
* **server:** deep-thinking reasoning — PRD reframe + provider-native effort + reflect mode ([#200](https://github.com/ttoss/soat/issues/200)) ([dec6192](https://github.com/ttoss/soat/commit/dec61927979ac72bbce33f3b5c6428fa228a9a56))

## [0.9.1](https://github.com/ttoss/soat/compare/v0.9.0...v0.9.1) (2026-06-12)

### Bug Fixes

* return requires_action when continuation produces new client tool calls ([#197](https://github.com/ttoss/soat/issues/197)) ([5e4221a](https://github.com/ttoss/soat/commit/5e4221af1c3081d02cb940915189d75ace05a745))
* **sessions:** reject messages/generation on closed sessions and cancel stale timers ([#198](https://github.com/ttoss/soat/issues/198)) ([4597368](https://github.com/ttoss/soat/commit/4597368821a80e2e09e774dec400f1306625ba90))

# [0.9.0](https://github.com/ttoss/soat/compare/v0.8.2...v0.9.0) (2026-06-11)

### Features

* **tools:** support ${body.xxx} path parameter interpolation in HTTP tool URLs ([#195](https://github.com/ttoss/soat/issues/195)) ([85f8eb4](https://github.com/ttoss/soat/commit/85f8eb43bf65a47330c3a2b7a25ed94693ccd894)), closes [#194](https://github.com/ttoss/soat/issues/194)

## [0.8.2](https://github.com/ttoss/soat/compare/v0.8.1...v0.8.2) (2026-06-11)

### Bug Fixes

* **sessions:** enforce singleSessionPerActor at DB level to prevent race condition ([#191](https://github.com/ttoss/soat/issues/191)) ([0db866e](https://github.com/ttoss/soat/commit/0db866ef7334279bce7aadbd5538596dd7c7b9b3)), closes [#190](https://github.com/ttoss/soat/issues/190)
* **sessions:** persist and honor inactivity_ttl_seconds ([#192](https://github.com/ttoss/soat/issues/192)) ([dabb6a7](https://github.com/ttoss/soat/commit/dabb6a7219720e344b9f1542e614b6c6a31fb723)), closes [#189](https://github.com/ttoss/soat/issues/189)

## [0.8.1](https://github.com/ttoss/soat/compare/v0.8.0...v0.8.1) (2026-06-10)

### Bug Fixes

* expire stale sessions during singleSessionPerActor conflict check ([#185](https://github.com/ttoss/soat/issues/185)) ([1b4dece](https://github.com/ttoss/soat/commit/1b4dece66cf4eb26fe39b1aebe48b8f1e0924fe6))

# 0.8.0 (2026-06-10)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))
* add shell-safe @VAR_NAME and bare-key syntax to --parameter for --env-file integration ([#114](https://github.com/ttoss/soat/issues/114)) ([906dd0c](https://github.com/ttoss/soat/commit/906dd0cf79a1d5b6cd312e7489ac6a549c3e011b))
* add single_session_per_actor and max_context_messages to formation agent validator ([#141](https://github.com/ttoss/soat/issues/141)) ([a644d95](https://github.com/ttoss/soat/commit/a644d95e31dda50ea0f4660bdebd0de8af05848e)), closes [#140](https://github.com/ttoss/soat/issues/140) [#135](https://github.com/ttoss/soat/issues/135) [#129](https://github.com/ttoss/soat/issues/129)
* await saveTrace in sync generation so trace file_id is immediately available ([#130](https://github.com/ttoss/soat/issues/130)) ([862b981](https://github.com/ttoss/soat/commit/862b981bfb70ece71d2c59b597537580ec3a9850))
* deploy website ([67eeaac](https://github.com/ttoss/soat/commit/67eeaacc09430188ddce1e07bed26720967bfef2))
* HTTP tool DELETE requests now send body and preserve Content-Type header ([#131](https://github.com/ttoss/soat/issues/131)) ([a536f29](https://github.com/ttoss/soat/commit/a536f29e32a79443f9a87ed2f5f4dbc5fbab22a7)), closes [#128](https://github.com/ttoss/soat/issues/128)
* increase Ollama context window to 16384 to prevent prompt truncation ([#174](https://github.com/ttoss/soat/issues/174)) ([6354f9e](https://github.com/ttoss/soat/commit/6354f9ee158d2068152e79a6bb481247999f1166))
* issue 124 ([#125](https://github.com/ttoss/soat/issues/125)) ([b56320b](https://github.com/ttoss/soat/commit/b56320beddd901748a68fe21eb022821279e1eff))
* persist responseMessages metadata after tool-output submission ([#177](https://github.com/ttoss/soat/issues/177)) ([a2f963a](https://github.com/ttoss/soat/commit/a2f963a0f58e4419508c0e4e40888c192fcfd71b))
* preserve tool call/result messages in conversation history ([#175](https://github.com/ttoss/soat/issues/175)) ([459d419](https://github.com/ttoss/soat/commit/459d4194c12c6b4b941b1146182e16ef70b78e6a)), closes [#147](https://github.com/ttoss/soat/issues/147) [#147](https://github.com/ttoss/soat/issues/147)
* use branch ref for workflow_dispatch trigger ([#165](https://github.com/ttoss/soat/issues/165)) ([a4b3877](https://github.com/ttoss/soat/commit/a4b3877967fe53ea906a46d1b032ceb530c0891f)), closes [#164](https://github.com/ttoss/soat/issues/164)

### Features

* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://github.com/ttoss/soat/issues/137)) ([a72549b](https://github.com/ttoss/soat/commit/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://github.com/ttoss/soat/issues/135)
* context window limiting and trace lifecycle fix (issue [#129](https://github.com/ttoss/soat/issues/129)) ([#134](https://github.com/ttoss/soat/issues/134)) ([2688612](https://github.com/ttoss/soat/commit/268861201365de568d62ee16c51c33bfc7b41206))
* **sessions:** add expired status with lazy TTL update ([#138](https://github.com/ttoss/soat/issues/138)) ([2fc6a0c](https://github.com/ttoss/soat/commit/2fc6a0cdc6f5dea7b10c4737a2bf3d1eea723b22))
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://github.com/ttoss/soat/issues/144)) ([b242655](https://github.com/ttoss/soat/commit/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://github.com/ttoss/soat/issues/133)) ([1c25329](https://github.com/ttoss/soat/commit/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://github.com/ttoss/soat/issues/129) [#132](https://github.com/ttoss/soat/issues/132)
* surface upstream AI provider errors and expose generation records ([#180](https://github.com/ttoss/soat/issues/180)) ([dde9578](https://github.com/ttoss/soat/commit/dde9578eed754cd4858ac45d25117ca13f1bc143))

## 0.7.1 (2026-06-09)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))
* add shell-safe @VAR_NAME and bare-key syntax to --parameter for --env-file integration ([#114](https://github.com/ttoss/soat/issues/114)) ([906dd0c](https://github.com/ttoss/soat/commit/906dd0cf79a1d5b6cd312e7489ac6a549c3e011b))
* add single_session_per_actor and max_context_messages to formation agent validator ([#141](https://github.com/ttoss/soat/issues/141)) ([a644d95](https://github.com/ttoss/soat/commit/a644d95e31dda50ea0f4660bdebd0de8af05848e)), closes [#140](https://github.com/ttoss/soat/issues/140) [#135](https://github.com/ttoss/soat/issues/135) [#129](https://github.com/ttoss/soat/issues/129)
* await saveTrace in sync generation so trace file_id is immediately available ([#130](https://github.com/ttoss/soat/issues/130)) ([862b981](https://github.com/ttoss/soat/commit/862b981bfb70ece71d2c59b597537580ec3a9850))
* deploy website ([67eeaac](https://github.com/ttoss/soat/commit/67eeaacc09430188ddce1e07bed26720967bfef2))
* HTTP tool DELETE requests now send body and preserve Content-Type header ([#131](https://github.com/ttoss/soat/issues/131)) ([a536f29](https://github.com/ttoss/soat/commit/a536f29e32a79443f9a87ed2f5f4dbc5fbab22a7)), closes [#128](https://github.com/ttoss/soat/issues/128)
* increase Ollama context window to 16384 to prevent prompt truncation ([#174](https://github.com/ttoss/soat/issues/174)) ([6354f9e](https://github.com/ttoss/soat/commit/6354f9ee158d2068152e79a6bb481247999f1166))
* issue 124 ([#125](https://github.com/ttoss/soat/issues/125)) ([b56320b](https://github.com/ttoss/soat/commit/b56320beddd901748a68fe21eb022821279e1eff))
* persist responseMessages metadata after tool-output submission ([#177](https://github.com/ttoss/soat/issues/177)) ([a2f963a](https://github.com/ttoss/soat/commit/a2f963a0f58e4419508c0e4e40888c192fcfd71b))
* preserve tool call/result messages in conversation history ([#175](https://github.com/ttoss/soat/issues/175)) ([459d419](https://github.com/ttoss/soat/commit/459d4194c12c6b4b941b1146182e16ef70b78e6a)), closes [#147](https://github.com/ttoss/soat/issues/147) [#147](https://github.com/ttoss/soat/issues/147)
* use branch ref for workflow_dispatch trigger ([#165](https://github.com/ttoss/soat/issues/165)) ([a4b3877](https://github.com/ttoss/soat/commit/a4b3877967fe53ea906a46d1b032ceb530c0891f)), closes [#164](https://github.com/ttoss/soat/issues/164)

### Features

* agent tool output ([#121](https://github.com/ttoss/soat/issues/121)) ([8bd54eb](https://github.com/ttoss/soat/commit/8bd54eb3a4c5adce111f30f52203b80bd04ca45c))
* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://github.com/ttoss/soat/issues/137)) ([a72549b](https://github.com/ttoss/soat/commit/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://github.com/ttoss/soat/issues/135)
* context window limiting and trace lifecycle fix (issue [#129](https://github.com/ttoss/soat/issues/129)) ([#134](https://github.com/ttoss/soat/issues/134)) ([2688612](https://github.com/ttoss/soat/commit/268861201365de568d62ee16c51c33bfc7b41206))
* **sessions:** add expired status with lazy TTL update ([#138](https://github.com/ttoss/soat/issues/138)) ([2fc6a0c](https://github.com/ttoss/soat/commit/2fc6a0cdc6f5dea7b10c4737a2bf3d1eea723b22))
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://github.com/ttoss/soat/issues/144)) ([b242655](https://github.com/ttoss/soat/commit/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://github.com/ttoss/soat/issues/133)) ([1c25329](https://github.com/ttoss/soat/commit/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://github.com/ttoss/soat/issues/129) [#132](https://github.com/ttoss/soat/issues/132)

# 0.7.0 (2026-06-08)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))
* add shell-safe @VAR_NAME and bare-key syntax to --parameter for --env-file integration ([#114](https://github.com/ttoss/soat/issues/114)) ([906dd0c](https://github.com/ttoss/soat/commit/906dd0cf79a1d5b6cd312e7489ac6a549c3e011b))
* add single_session_per_actor and max_context_messages to formation agent validator ([#141](https://github.com/ttoss/soat/issues/141)) ([a644d95](https://github.com/ttoss/soat/commit/a644d95e31dda50ea0f4660bdebd0de8af05848e)), closes [#140](https://github.com/ttoss/soat/issues/140) [#135](https://github.com/ttoss/soat/issues/135) [#129](https://github.com/ttoss/soat/issues/129)
* await saveTrace in sync generation so trace file_id is immediately available ([#130](https://github.com/ttoss/soat/issues/130)) ([862b981](https://github.com/ttoss/soat/commit/862b981bfb70ece71d2c59b597537580ec3a9850))
* deploy website ([67eeaac](https://github.com/ttoss/soat/commit/67eeaacc09430188ddce1e07bed26720967bfef2))
* HTTP tool DELETE requests now send body and preserve Content-Type header ([#131](https://github.com/ttoss/soat/issues/131)) ([a536f29](https://github.com/ttoss/soat/commit/a536f29e32a79443f9a87ed2f5f4dbc5fbab22a7)), closes [#128](https://github.com/ttoss/soat/issues/128)
* increase Ollama context window to 16384 to prevent prompt truncation ([#174](https://github.com/ttoss/soat/issues/174)) ([6354f9e](https://github.com/ttoss/soat/commit/6354f9ee158d2068152e79a6bb481247999f1166))
* issue 124 ([#125](https://github.com/ttoss/soat/issues/125)) ([b56320b](https://github.com/ttoss/soat/commit/b56320beddd901748a68fe21eb022821279e1eff))
* preserve tool call/result messages in conversation history ([#175](https://github.com/ttoss/soat/issues/175)) ([459d419](https://github.com/ttoss/soat/commit/459d4194c12c6b4b941b1146182e16ef70b78e6a)), closes [#147](https://github.com/ttoss/soat/issues/147) [#147](https://github.com/ttoss/soat/issues/147)
* use branch ref for workflow_dispatch trigger ([#165](https://github.com/ttoss/soat/issues/165)) ([a4b3877](https://github.com/ttoss/soat/commit/a4b3877967fe53ea906a46d1b032ceb530c0891f)), closes [#164](https://github.com/ttoss/soat/issues/164)

### Features

* agent tool output ([#121](https://github.com/ttoss/soat/issues/121)) ([8bd54eb](https://github.com/ttoss/soat/commit/8bd54eb3a4c5adce111f30f52203b80bd04ca45c))
* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://github.com/ttoss/soat/issues/137)) ([a72549b](https://github.com/ttoss/soat/commit/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://github.com/ttoss/soat/issues/135)
* context window limiting and trace lifecycle fix (issue [#129](https://github.com/ttoss/soat/issues/129)) ([#134](https://github.com/ttoss/soat/issues/134)) ([2688612](https://github.com/ttoss/soat/commit/268861201365de568d62ee16c51c33bfc7b41206))
* **sessions:** add expired status with lazy TTL update ([#138](https://github.com/ttoss/soat/issues/138)) ([2fc6a0c](https://github.com/ttoss/soat/commit/2fc6a0cdc6f5dea7b10c4737a2bf3d1eea723b22))
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://github.com/ttoss/soat/issues/144)) ([b242655](https://github.com/ttoss/soat/commit/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://github.com/ttoss/soat/issues/133)) ([1c25329](https://github.com/ttoss/soat/commit/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://github.com/ttoss/soat/issues/129) [#132](https://github.com/ttoss/soat/issues/132)

## [0.6.13](https://github.com/ttoss/soat/compare/v0.6.12...v0.6.13) (2026-06-08)

### Bug Fixes

* deploy website ([67eeaac](https://github.com/ttoss/soat/commit/67eeaacc09430188ddce1e07bed26720967bfef2))

## [0.6.12](https://github.com/ttoss/soat/compare/v0.6.10...v0.6.12) (2026-06-08)

**Note:** Version bump only for package ttoss-soat

## [0.6.11](https://github.com/ttoss/soat/compare/v0.6.10...v0.6.11) (2026-06-08)

**Note:** Version bump only for package ttoss-soat

## [0.6.10](https://github.com/ttoss/soat/compare/v0.6.6...v0.6.10) (2026-06-08)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))
* use branch ref for workflow_dispatch trigger ([#165](https://github.com/ttoss/soat/issues/165)) ([a4b3877](https://github.com/ttoss/soat/commit/a4b3877967fe53ea906a46d1b032ceb530c0891f)), closes [#164](https://github.com/ttoss/soat/issues/164)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.9](https://github.com/ttoss/soat/compare/v0.6.6...v0.6.9) (2026-06-08)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))
* use branch ref for workflow_dispatch trigger ([#165](https://github.com/ttoss/soat/issues/165)) ([a4b3877](https://github.com/ttoss/soat/commit/a4b3877967fe53ea906a46d1b032ceb530c0891f)), closes [#164](https://github.com/ttoss/soat/issues/164)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.8](https://github.com/ttoss/soat/compare/v0.6.6...v0.6.8) (2026-06-08)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://github.com/ttoss/soat/compare/v0.6.6...v0.6.7) (2026-06-07)

### Bug Fixes

* accept string values for tool_choice in agents and formations ([#151](https://github.com/ttoss/soat/issues/151)) ([322bf45](https://github.com/ttoss/soat/commit/322bf4538d42aca7dfba1de3f60b1be4d0f22cd9))

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://github.com/ttoss/soat/issues/148)) ([1406654](https://github.com/ttoss/soat/commit/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.6](https://github.com/ttoss/soat/compare/v0.6.5...v0.6.6) (2026-06-05)

**Note:** Version bump only for package ttoss-soat

## [0.6.5](https://github.com/ttoss/soat/compare/v0.6.4...v0.6.5) (2026-06-05)

### Features

* **sessions:** add idempotency_key to addSessionMessage ([#144](https://github.com/ttoss/soat/issues/144)) ([b242655](https://github.com/ttoss/soat/commit/b242655848ca9f3356ee6aa63bc13b9473bf787b))

## [0.6.4](https://github.com/ttoss/soat/compare/v0.6.3...v0.6.4) (2026-06-04)

### Bug Fixes

* add single_session_per_actor and max_context_messages to formation agent validator ([#141](https://github.com/ttoss/soat/issues/141)) ([a644d95](https://github.com/ttoss/soat/commit/a644d95e31dda50ea0f4660bdebd0de8af05848e)), closes [#140](https://github.com/ttoss/soat/issues/140) [#135](https://github.com/ttoss/soat/issues/135) [#129](https://github.com/ttoss/soat/issues/129)

## [0.6.3](https://github.com/ttoss/soat/compare/v0.6.2...v0.6.3) (2026-06-04)

### Bug Fixes

* add shell-safe @VAR_NAME and bare-key syntax to --parameter for --env-file integration ([#114](https://github.com/ttoss/soat/issues/114)) ([906dd0c](https://github.com/ttoss/soat/commit/906dd0cf79a1d5b6cd312e7489ac6a549c3e011b))
* await saveTrace in sync generation so trace file_id is immediately available ([#130](https://github.com/ttoss/soat/issues/130)) ([862b981](https://github.com/ttoss/soat/commit/862b981bfb70ece71d2c59b597537580ec3a9850))
* HTTP tool DELETE requests now send body and preserve Content-Type header ([#131](https://github.com/ttoss/soat/issues/131)) ([a536f29](https://github.com/ttoss/soat/commit/a536f29e32a79443f9a87ed2f5f4dbc5fbab22a7)), closes [#128](https://github.com/ttoss/soat/issues/128)

### Features

* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://github.com/ttoss/soat/issues/137)) ([a72549b](https://github.com/ttoss/soat/commit/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://github.com/ttoss/soat/issues/135)
* context window limiting and trace lifecycle fix (issue [#129](https://github.com/ttoss/soat/issues/129)) ([#134](https://github.com/ttoss/soat/issues/134)) ([2688612](https://github.com/ttoss/soat/commit/268861201365de568d62ee16c51c33bfc7b41206))
* **sessions:** add expired status with lazy TTL update ([#138](https://github.com/ttoss/soat/issues/138)) ([2fc6a0c](https://github.com/ttoss/soat/commit/2fc6a0cdc6f5dea7b10c4737a2bf3d1eea723b22))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://github.com/ttoss/soat/issues/133)) ([1c25329](https://github.com/ttoss/soat/commit/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://github.com/ttoss/soat/issues/129) [#132](https://github.com/ttoss/soat/issues/132)

## [0.6.2](https://github.com/ttoss/soat/compare/v0.6.1...v0.6.2) (2026-06-01)

### Bug Fixes

* issue 124 ([#125](https://github.com/ttoss/soat/issues/125)) ([b56320b](https://github.com/ttoss/soat/commit/b56320beddd901748a68fe21eb022821279e1eff))

### Features

* agent tool output ([#121](https://github.com/ttoss/soat/issues/121)) ([8bd54eb](https://github.com/ttoss/soat/commit/8bd54eb3a4c5adce111f30f52203b80bd04ca45c))

## [0.6.1](https://github.com/ttoss/soat/compare/v0.6.0...v0.6.1) (2026-05-28)

### Bug Fixes

* db ids ([#118](https://github.com/ttoss/soat/issues/118)) ([80a0a4d](https://github.com/ttoss/soat/commit/80a0a4d7e79aa49b13b021fced6d4e12b741eb3a))

# [0.6.0](https://github.com/ttoss/soat/compare/v0.5.8...v0.6.0) (2026-05-26)

### Bug Fixes

* delete-formation returns 200 with `{ success: boolean }` instead of 204 No Content ([#117](https://github.com/ttoss/soat/issues/117)) ([263f959](https://github.com/ttoss/soat/commit/263f9595196f5687501f03c424e27c168ae1d3a6))

### Features

* orchestration ([#111](https://github.com/ttoss/soat/issues/111)) ([c80bc1c](https://github.com/ttoss/soat/commit/c80bc1c158fac40f27a9b3aea190a31eb12aaa8e))

## [0.5.8](https://github.com/ttoss/soat/compare/v0.5.7...v0.5.8) (2026-05-26)

### Bug Fixes

* normalize API error envelope (avoid nested error.error payload) ([#97](https://github.com/ttoss/soat/issues/97)) ([86f519b](https://github.com/ttoss/soat/commit/86f519bc6198a3db7567d91e4231014b4e2b33a7))
* return 409 when deleting an AI provider with dependent chats ([#103](https://github.com/ttoss/soat/issues/103)) ([d9f0116](https://github.com/ttoss/soat/commit/d9f01162198a6c8edb0b92dd2cd69275bd02a8ff))

### Features

* expose webhook secret via GET endpoint and ref_attr formation output ([#107](https://github.com/ttoss/soat/issues/107)) ([a0691d7](https://github.com/ttoss/soat/commit/a0691d7dd778109092d2aba6d5cd60b9c9392436))

## [0.5.7](https://github.com/ttoss/soat/compare/v0.5.6...v0.5.7) (2026-05-25)

### Bug Fixes

* agents bugs ([#95](https://github.com/ttoss/soat/issues/95)) ([1084467](https://github.com/ttoss/soat/commit/108446771a5e1b279f00610ea070d8a15b2ee6ef))
* exclude deleted formations from list and allow name reuse after deletion ([#93](https://github.com/ttoss/soat/issues/93)) ([cdd33ec](https://github.com/ttoss/soat/commit/cdd33ecdd1c1e4dc53cf8ea263a90a4e3500d9ff))
* formations ([#94](https://github.com/ttoss/soat/issues/94)) ([c4cee1f](https://github.com/ttoss/soat/commit/c4cee1f2ece14fd21d559f1ef55d506e01f88ae6))
* secrets and formation ([c3687f8](https://github.com/ttoss/soat/commit/c3687f88336b9672d2e2dc33ea623e763cefc798))

## [0.5.6](https://github.com/ttoss/soat/compare/v0.5.5...v0.5.6) (2026-05-18)

### Bug Fixes

* issue 89 ([#90](https://github.com/ttoss/soat/issues/90)) ([890c2ed](https://github.com/ttoss/soat/commit/890c2edc7b246e6f9f4f5faaffefe4a71b9fa585))

## [0.5.5](https://github.com/ttoss/soat/compare/v0.5.4...v0.5.5) (2026-05-17)

### Features

* cli wrappers ([#88](https://github.com/ttoss/soat/issues/88)) ([88befab](https://github.com/ttoss/soat/commit/88befab2ef24172f080dd896b4aa45af704ac817))

## [0.5.4](https://github.com/ttoss/soat/compare/v0.5.3...v0.5.4) (2026-05-17)

### Features

* add Parameters support to Agent Formations (CloudFormation-style) ([#86](https://github.com/ttoss/soat/issues/86)) ([69e5f4e](https://github.com/ttoss/soat/commit/69e5f4ef2cf4aa3493f909c3a32bfb856868a47b))

## [0.5.3](https://github.com/ttoss/soat/compare/v0.5.2...v0.5.3) (2026-05-17)

### Features

* auto memory actors ([#84](https://github.com/ttoss/soat/issues/84)) ([6b5e182](https://github.com/ttoss/soat/commit/6b5e18228008bdcaebe88d556c28b2c06fee4f7a))

## [0.5.2](https://github.com/ttoss/soat/compare/v0.5.1...v0.5.2) (2026-05-15)

### Bug Fixes

* server lint ([65e0169](https://github.com/ttoss/soat/commit/65e0169bb13c19f92457bbb440a62529fe7492a3))

## [0.5.1](https://github.com/ttoss/soat/compare/v0.5.0...v0.5.1) (2026-05-13)

### Features

* write memory agent ([7d02020](https://github.com/ttoss/soat/commit/7d02020aa873bc53017c155beb0adbe27dd62cd8))

# [0.5.0](https://github.com/ttoss/soat/compare/v0.4.18...v0.5.0) (2026-05-13)

### Features

* new memories ([#82](https://github.com/ttoss/soat/issues/82)) ([94a6348](https://github.com/ttoss/soat/commit/94a6348457feb18e7d0e4f0eb1e537e0c5cbc71b))
* trace tree ([#81](https://github.com/ttoss/soat/issues/81)) ([d5e1c69](https://github.com/ttoss/soat/commit/d5e1c698bab222d352ef62ab00f743b0ecf7d1c8))

## [0.4.18](https://github.com/ttoss/soat/compare/v0.4.17...v0.4.18) (2026-05-08)

### Bug Fixes

* lint ([a276979](https://github.com/ttoss/soat/commit/a276979ed47aa6553db617bee4876dcef4afca1c))
* lint and tests ([1a4b717](https://github.com/ttoss/soat/commit/1a4b71775e2e1ae40ec778c9faf28106b56e7514))
* traces on database ([#79](https://github.com/ttoss/soat/issues/79)) ([dc41474](https://github.com/ttoss/soat/commit/dc414747ad870b97ed769caddb5d0954e2a8aa3a))
* tutorials ([b857db5](https://github.com/ttoss/soat/commit/b857db51541580398acb628141b22b1857553f1e))

### Features

* memories crud ([3063c14](https://github.com/ttoss/soat/commit/3063c148a1c9e944c4a151afc3fe6c809956b104))

## [0.4.17](https://github.com/ttoss/soat/compare/v0.4.16...v0.4.17) (2026-05-03)

### Bug Fixes

* tools ([330a3c6](https://github.com/ttoss/soat/commit/330a3c627e27e17aab3f9881075c27628e135075))

## [0.4.16](https://github.com/ttoss/soat/compare/v0.4.15...v0.4.16) (2026-05-03)

### Features

* **sessions:** implement cancel-previous to replace snapshot-position ordering fix ([#75](https://github.com/ttoss/soat/issues/75)) ([5f19d63](https://github.com/ttoss/soat/commit/5f19d637ed8353858631665987e6d8d44c70eac6))

## [0.4.15](https://github.com/ttoss/soat/compare/v0.4.14...v0.4.15) (2026-05-02)

### Bug Fixes

* database errors ([1440e88](https://github.com/ttoss/soat/commit/1440e88cab50fe2881c1b945b837ba3a637f5809))
* typecheck ([eff537d](https://github.com/ttoss/soat/commit/eff537d2ab77f85da841750d661d531a35f80b24))

## [0.4.14](https://github.com/ttoss/soat/compare/v0.4.13...v0.4.14) (2026-05-02)

### Bug Fixes

* database error ([da40af9](https://github.com/ttoss/soat/commit/da40af95f3bfcee2b3deceac089f17b4fe582b85))

## [0.4.13](https://github.com/ttoss/soat/compare/v0.4.12...v0.4.13) (2026-05-02)

### Bug Fixes

* tools ([a15f6b8](https://github.com/ttoss/soat/commit/a15f6b8fd048774070c2f8a5562f4155b17ffcc8))

## [0.4.12](https://github.com/ttoss/soat/compare/v0.4.11...v0.4.12) (2026-05-02)

### Bug Fixes

* logs ([45fadd1](https://github.com/ttoss/soat/commit/45fadd1b15235880559877c2b9e7e5994c3a2ba5))

## [0.4.11](https://github.com/ttoss/soat/compare/v0.4.10...v0.4.11) (2026-05-02)

### Bug Fixes

* descriptive API errors for known failures + Linux Docker/Ollama docs ([#66](https://github.com/ttoss/soat/issues/66)) ([918fe0a](https://github.com/ttoss/soat/commit/918fe0a96e0d4d6b114310cb0ef76617812bcc8e))

### Features

* make Document embedding vector dimension configurable via EMBEDDING_DIMENSIONS ([#64](https://github.com/ttoss/soat/issues/64)) ([6b6e62b](https://github.com/ttoss/soat/commit/6b6e62b418fc304ba23731ae24ba6d73d250e766))
* require `ai_provider_id` for chat completions — remove hardcoded `qwen2.5:0.5b` fallback ([#65](https://github.com/ttoss/soat/issues/65)) ([1c37826](https://github.com/ttoss/soat/commit/1c378260c8b7378e7a4e512920df07c37c262538))

## [0.4.10](https://github.com/ttoss/soat/compare/v0.4.9...v0.4.10) (2026-05-02)

### Bug Fixes

* actors ([#59](https://github.com/ttoss/soat/issues/59)) ([5578c20](https://github.com/ttoss/soat/commit/5578c20fe3d506bf053a0967a569d7d8146f698e))
* add error logs ([2e95374](https://github.com/ttoss/soat/commit/2e9537470cf75c8e71b6472a3d2c18d885334094))

## [0.4.9](https://github.com/ttoss/soat/compare/v0.4.8...v0.4.9) (2026-04-29)

**Note:** Version bump only for package ttoss-soat

## [0.4.8](https://github.com/ttoss/soat/compare/v0.4.7...v0.4.8) (2026-04-29)

### Bug Fixes

* openapi ([#52](https://github.com/ttoss/soat/issues/52)) ([f7a57c3](https://github.com/ttoss/soat/commit/f7a57c35076341e9c416e3f0a43d6d6ed135f0ce))

### Features

* add GET /api/v1/api-keys list endpoint with JWT/API key scoping ([#51](https://github.com/ttoss/soat/issues/51)) ([f60338a](https://github.com/ttoss/soat/commit/f60338af87b33295c142ce53fb9d2fcad53a5d03))

## [0.4.7](https://github.com/ttoss/soat/compare/v0.4.6...v0.4.7) (2026-04-28)

### Bug Fixes

* apis ([#48](https://github.com/ttoss/soat/issues/48)) ([f71415f](https://github.com/ttoss/soat/commit/f71415f93f2ec5562cf0af9e2e31ae3a41cc6513))

## [0.4.6](https://github.com/ttoss/soat/compare/v0.4.5...v0.4.6) (2026-04-28)

### Bug Fixes

* register `soat` command on global install ([#47](https://github.com/ttoss/soat/issues/47)) ([f6f5657](https://github.com/ttoss/soat/commit/f6f56575dd4340016524d88589b0e9a745f80e5c))

## [0.4.5](https://github.com/ttoss/soat/compare/v0.4.4...v0.4.5) (2026-04-28)

### Bug Fixes

* ids ([#45](https://github.com/ttoss/soat/issues/45)) ([a106f58](https://github.com/ttoss/soat/commit/a106f5874f272d6edbbe735dd48113488417e78a))

## [0.4.4](https://github.com/ttoss/soat/compare/v0.4.3...v0.4.4) (2026-04-28)

### Bug Fixes

* permissions ([#44](https://github.com/ttoss/soat/issues/44)) ([03710c2](https://github.com/ttoss/soat/commit/03710c2e5520c64b14fda7febc7b710dad13192b))

## [0.4.3](https://github.com/ttoss/soat/compare/v0.4.2...v0.4.3) (2026-04-27)

### Bug Fixes

* tag workflow ([88a911e](https://github.com/ttoss/soat/commit/88a911ea06c0f4cc051ae92289954f64c5b9dd3f))

## [0.4.2](https://github.com/ttoss/soat/compare/v0.4.1...v0.4.2) (2026-04-27)

**Note:** Version bump only for package ttoss-soat

## [0.4.1](https://github.com/ttoss/soat/compare/v0.4.0...v0.4.1) (2026-04-27)

### Bug Fixes

* npm publish ([a48e3ed](https://github.com/ttoss/soat/commit/a48e3ed81a266b0d139230055fe02f063504901c))

# [0.4.0](https://github.com/ttoss/soat/compare/v0.3.4...v0.4.0) (2026-04-27)

### Bug Fixes

* tests ([9fa55f5](https://github.com/ttoss/soat/commit/9fa55f54f16ce29d5879ca7c019d248717d32106))
* website ([b689300](https://github.com/ttoss/soat/commit/b6893000e3d0fdeb7cbdcc0b90ac7ab865d895a5))

### Features

* memory ([#43](https://github.com/ttoss/soat/issues/43)) ([b47ad63](https://github.com/ttoss/soat/commit/b47ad63ef8838e7a46831fb05d67ae619b2c3c29))

## [0.3.4](https://github.com/ttoss/soat/compare/v0.3.3...v0.3.4) (2026-04-24)

**Note:** Version bump only for package ttoss-soat

## [0.3.3](https://github.com/ttoss/soat/compare/v0.3.2...v0.3.3) (2026-04-23)

**Note:** Version bump only for package ttoss-soat

## [0.3.2](https://github.com/ttoss/soat/compare/v0.3.1...v0.3.2) (2026-04-23)

### Bug Fixes

* ci cache ([8a9468d](https://github.com/ttoss/soat/commit/8a9468de5525d294dea79d985e8d7cdb6403c98d))
* update packages ([0980fac](https://github.com/ttoss/soat/commit/0980faccf4ae058664dc53ba3c0868aba62d2dae))

## [0.3.1](https://github.com/ttoss/soat/compare/v0.3.0...v0.3.1) (2026-04-23)

**Note:** Version bump only for package ttoss-soat

# [0.3.0](https://github.com/ttoss/soat/compare/v0.2.0...v0.3.0) (2026-04-23)

### Features

* soat context ([#39](https://github.com/ttoss/soat/issues/39)) ([e08798f](https://github.com/ttoss/soat/commit/e08798f4721203103985f8e515b7610e3d9414e6))

# [0.2.0](https://github.com/ttoss/soat/compare/v0.1.1...v0.2.0) (2026-04-22)

### Bug Fixes

* docs build ([c30d3be](https://github.com/ttoss/soat/commit/c30d3be363a23e41789d4fb80d329d3f8cf3a32b))
* MCP DELETE tools return invalid content when response body is empty ([#35](https://github.com/ttoss/soat/issues/35)) ([472d251](https://github.com/ttoss/soat/commit/472d251462191719dea1e794131d3e253a68b076))

### Features

* **actors:** add externalId for idempotent actor creation ([#26](https://github.com/ttoss/soat/issues/26)) ([2c91282](https://github.com/ttoss/soat/commit/2c912821f9e596b4d46df2cfced1becb79ecc4ab)), closes [#21](https://github.com/ttoss/soat/issues/21)
* **conversations:** add actorId owner FK to Conversation ([#27](https://github.com/ttoss/soat/issues/27)) ([f134e08](https://github.com/ttoss/soat/commit/f134e08db109d4b09765e8480088f111eb5834ca))
* **conversations:** add metadata field to conversation messages ([#30](https://github.com/ttoss/soat/issues/30)) ([c064674](https://github.com/ttoss/soat/commit/c06467418324ff61febe7c68eac6a8528f7ff8df)), closes [#22](https://github.com/ttoss/soat/issues/22)
* session first implementation ([#37](https://github.com/ttoss/soat/issues/37)) ([2f5f143](https://github.com/ttoss/soat/commit/2f5f143eed9b88e693911ea1a6b9ce9be8933bb7))
* webhooks ([fa0b626](https://github.com/ttoss/soat/commit/fa0b62625d6e310358f9e66f6b0aeddee7c30ca4))

## [0.1.1](https://github.com/ttoss/soat/compare/v0.1.0...v0.1.1) (2026-04-20)

### Bug Fixes

* build sdk ([1c697e2](https://github.com/ttoss/soat/commit/1c697e2f1da03b80a93dcdebf5829534bad2b84b))

# [0.1.0](https://github.com/ttoss/soat/compare/v0.0.0-alpha.2...v0.1.0) (2026-04-20)

### Bug Fixes

* closed branch ([25b47f2](https://github.com/ttoss/soat/commit/25b47f2ac5d36bda2f0f040ac4e940d36707dbc0))
* docs labels ([db6d6b6](https://github.com/ttoss/soat/commit/db6d6b654e3d6af326ec5cd2885ffc8e0bc1f8a6))
* docs layout ([a73ad39](https://github.com/ttoss/soat/commit/a73ad39f31dcc3a43761be1c0f5133743e2703f3))
* main pipeline ([0897571](https://github.com/ttoss/soat/commit/089757149559244472cd1e3d5976c5f44dd12043))
* respect configured HTTP method for agent http tool execution ([#14](https://github.com/ttoss/soat/issues/14)) ([4a3526e](https://github.com/ttoss/soat/commit/4a3526ea4cdcbe6181919f7287f6ce740d9e70d7))

### Features

* agents ([#9](https://github.com/ttoss/soat/issues/9)) ([cf91736](https://github.com/ttoss/soat/commit/cf917369ea4a58a62e5b866876a36e56fc0fdb0e))
* **agents:** support path parameters in HTTP tool execute.url ([#16](https://github.com/ttoss/soat/issues/16)) ([d3431d8](https://github.com/ttoss/soat/commit/d3431d8b3e296fa2c7ae1b01973040bd1d67b8a8))
* chats ([#6](https://github.com/ttoss/soat/issues/6)) ([6143723](https://github.com/ttoss/soat/commit/61437232b9ab1dd2a72ba21b8608ca10c6ceaf2b))
* create sdk ([#17](https://github.com/ttoss/soat/issues/17)) ([03f2aa7](https://github.com/ttoss/soat/commit/03f2aa7c27eed31a6969826c61d4ffcf3110b3af))
* documents api first implementation ([a5b172f](https://github.com/ttoss/soat/commit/a5b172fe1e8c535a3c79799307ebe6de7860b5a5))

# 0.0.0-alpha.2 (2026-01-06)

### Bug Fixes

* add version ([de8fab4](https://github.com/ttoss/ttoss/commit/de8fab4e0d51ba0e06e0b29f9b26ea8d147d92a6))
* add version ([08f4a9f](https://github.com/ttoss/ttoss/commit/08f4a9f2510947348849b88e5d33b7b44b981986))
* post ([277a91b](https://github.com/ttoss/ttoss/commit/277a91b1fefcc144a4487fa6e70d31a30c5d4558))

### Features

* database working ([5a5d34d](https://github.com/ttoss/ttoss/commit/5a5d34d5820c0279b14f3a135b9a55f728cf8f65))
* docs first version ([e8d93de](https://github.com/ttoss/ttoss/commit/e8d93de4875fde001680ea7321bbe315f2987cc0))
* files rest api ([957c8b0](https://github.com/ttoss/ttoss/commit/957c8b0aa2b5a1b96dd3da789be2552e7bf34599))
* mcp server mvp ([25bd76e](https://github.com/ttoss/ttoss/commit/25bd76ee8e43699262c84004f2f3eed51c35512e))
