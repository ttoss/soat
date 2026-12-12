# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

# [0.170.0](https://github.com/naturali-ai/engine/compare/v0.169.0...v0.170.0) (2026-12-12)

* feat(server)!: a decision is answered by an agent, a tool or a person, and can escalate (#2488) ([bd13ddb](https://github.com/naturali-ai/engine/commit/bd13ddb2c684988b66cf7cab23fa5031b3d3d177)), closes [#2488](https://github.com/naturali-ai/engine/issues/2488)

### BREAKING CHANGES

* deciders and inline decisions take `answerer` instead of
  `agent_id` and `tool_id`, which are no longer accepted or returned.

# [0.169.0](https://github.com/naturali-ai/engine/compare/v0.168.0...v0.169.0) (2026-12-12)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.168.0](https://github.com/naturali-ai/engine/compare/v0.167.0...v0.168.0) (2026-12-11)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.167.0](https://github.com/naturali-ai/engine/compare/v0.166.3...v0.167.0) (2026-12-11)

### Features

* **server:** a task dependency carries a kind, and readiness reads by kind ([#2481](https://github.com/naturali-ai/engine/issues/2481)) ([8641acb](https://github.com/naturali-ai/engine/commit/8641acb58cf93808ddc0bbeb770cb756b3ecad1f))

## [0.166.3](https://github.com/naturali-ai/engine/compare/v0.166.2...v0.166.3) (2026-12-10)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.166.2](https://github.com/naturali-ai/engine/compare/v0.166.1...v0.166.2) (2026-12-10)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.166.1](https://github.com/naturali-ai/engine/compare/v0.166.0...v0.166.1) (2026-12-10)

### Bug Fixes

* **postgresdb:** contract the actor identities expand ([#2470](https://github.com/naturali-ai/engine/issues/2470)) ([3e0d11d](https://github.com/naturali-ai/engine/commit/3e0d11dbb9b91c1c6c87c8a31c7c4468e860fba4))

# [0.166.0](https://github.com/naturali-ai/engine/compare/v0.165.1...v0.166.0) (2026-12-10)

### Features

* **server:** an actor has several sign-in identities ([#2464](https://github.com/naturali-ai/engine/issues/2464)) ([92eb97d](https://github.com/naturali-ai/engine/commit/92eb97d856bb104ae7e2abc925df7b098d185190))

## [0.165.1](https://github.com/naturali-ai/engine/compare/v0.165.0...v0.165.1) (2026-12-10)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.165.0](https://github.com/naturali-ai/engine/compare/v0.164.0...v0.165.0) (2026-12-10)

* feat(server)!: an actor token's grant is the policy_ids its minter names (#2457) ([ebe3619](https://github.com/naturali-ai/engine/commit/ebe36199c267e5243852165d987aaff2bf35630e)), closes [#2457](https://github.com/naturali-ai/engine/issues/2457)

### Features

* **server:** sign a person in through any oauth provider declaring an identity ([#2459](https://github.com/naturali-ai/engine/issues/2459)) ([e74b4c8](https://github.com/naturali-ai/engine/commit/e74b4c895faacb6c6992160ad4f4c19f67da3a78))

### BREAKING CHANGES

* POST /api/v1/actor-tokens requires policy_ids, and
  actor_policy_ids on a project caps actor tokens instead of granting
  them. An access token without `sid`, or of a revoked actor token, is 401.

# [0.164.0](https://github.com/naturali-ai/engine/compare/v0.163.0...v0.164.0) (2026-12-10)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.163.0](https://github.com/naturali-ai/engine/compare/v0.162.0...v0.163.0) (2026-12-10)

* feat(server)!: a session's conversation carries the session's actor (#2450) ([9f658e5](https://github.com/naturali-ai/engine/commit/9f658e59747a02a0d24e3a723f0da900d744c5e7)), closes [#2450](https://github.com/naturali-ai/engine/issues/2450)

### BREAKING CHANGES

* a session's conversation is owned by the session's
  actor, so memories extracted from a session's turns are owned by the
  session's actor, and a request serving another actor gets 404 on it.

# [0.162.0](https://github.com/naturali-ai/engine/compare/v0.161.0...v0.162.0) (2026-12-09)

* feat(server)!: resolving an approval is decided by permission alone (#2444) ([d2b36e8](https://github.com/naturali-ai/engine/commit/d2b36e80dde0c6dde06051956b9807772ceebaee)), closes [#2444](https://github.com/naturali-ai/engine/issues/2444)

### Features

* **server:** authenticate an actor access token as its actor ([#2445](https://github.com/naturali-ai/engine/issues/2445)) ([7e38252](https://github.com/naturali-ai/engine/commit/7e38252067a138b50d010607d8632d9403e39fb8))

### BREAKING CHANGES

* `resolver_kinds` is refused as an unknown field on workflow transitions, orchestration `approval` nodes, guardrails and formation guardrails; the ApprovalItem no longer carries it and `APPROVAL_RESOLVER_NOT_ALLOWED` is gone.
* **server:** PLAYBOOK_CASE_ACTOR_MISMATCH is renamed ACTOR_MISMATCH and
  also answers sessions, conversations and memories. Under a served actor,
  another actor's or an actorless session, conversation or memory is 404.
  Creating a conversation for an unknown actor is 400 ACTOR_NOT_FOUND.

# [0.161.0](https://github.com/naturali-ai/engine/compare/v0.160.2...v0.161.0) (2026-12-09)

### Bug Fixes

* **postgresdb:** rewrite sub-template resources in the hierarchical-srn migration ([#2441](https://github.com/naturali-ai/engine/issues/2441)) ([f39b072](https://github.com/naturali-ai/engine/commit/f39b0728dfdf16076366338ec0d2df66349216a0))

## [0.160.2](https://github.com/naturali-ai/engine/compare/v0.160.1...v0.160.2) (2026-12-09)

### Bug Fixes

* **postgresdb:** rerun the hierarchical-srn rewrite on rows the previous release wrote ([#2437](https://github.com/naturali-ai/engine/issues/2437)) ([03f8d16](https://github.com/naturali-ai/engine/commit/03f8d16a3bc10b3fcc515c5874ab89bf73e995b5))

## [0.160.1](https://github.com/naturali-ai/engine/compare/v0.160.0...v0.160.1) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.160.0](https://github.com/naturali-ai/engine/compare/v0.159.5...v0.160.0) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.159.5](https://github.com/naturali-ai/engine/compare/v0.159.4...v0.159.5) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.159.4](https://github.com/naturali-ai/engine/compare/v0.159.3...v0.159.4) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.159.3](https://github.com/naturali-ai/engine/compare/v0.159.2...v0.159.3) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.159.2](https://github.com/naturali-ai/engine/compare/v0.159.1...v0.159.2) (2026-12-09)

### Bug Fixes

* **server:** spend a refresh token once and bind consent to its approver ([#2414](https://github.com/naturali-ai/engine/issues/2414)) ([199bf28](https://github.com/naturali-ai/engine/commit/199bf28e7458ff32e03bb8c00942d8a0b66fa882))

## [0.159.1](https://github.com/naturali-ai/engine/compare/v0.159.0...v0.159.1) (2026-12-09)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.159.0](https://github.com/naturali-ai/engine/compare/v0.158.0...v0.159.0) (2026-12-08)

### Features

* **server:** an approval can state which principal kinds may resolve it ([#2406](https://github.com/naturali-ai/engine/issues/2406)) ([b406eb4](https://github.com/naturali-ai/engine/commit/b406eb41d6835ad91d7e27727dad367ddd994bc9))

# [0.158.0](https://github.com/naturali-ai/engine/compare/v0.157.0...v0.158.0) (2026-12-08)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.157.0](https://github.com/naturali-ai/engine/compare/v0.156.0...v0.157.0) (2026-12-08)

**Note:** Version bump only for package @naturali/engine-postgresdb

# [0.156.0](https://github.com/naturali-ai/engine/compare/v0.155.0...v0.156.0) (2026-12-07)

### Features

* **postgresdb:** contract the audit-entry-intents expand ([#2397](https://github.com/naturali-ai/engine/issues/2397)) ([bae74bf](https://github.com/naturali-ai/engine/commit/bae74bfd0cebc707340dd3a8c5e1e10270ed58b5))

# [0.155.0](https://github.com/naturali-ai/engine/compare/v0.154.0...v0.155.0) (2026-12-07)

### Features

* **audit:** store an audit intent before every mutation and its result after ([#2393](https://github.com/naturali-ai/engine/issues/2393)) ([8fbf42d](https://github.com/naturali-ai/engine/commit/8fbf42d0138c2a6fc5b5cdc8996ed9496e1d6887))

### BREAKING CHANGES

* **audit:** every mutating request stores an intent row (outcome
  pending, null status) beside its result; audit entries carry outcome and
  intent_id; any authenticated route can answer 503 AUDIT_UNAVAILABLE.

# [0.154.0](https://github.com/naturali-ai/engine/compare/v0.153.1...v0.154.0) (2026-12-07)

**Note:** Version bump only for package @naturali/engine-postgresdb

## [0.153.1](https://github.com/naturali-ai/engine/compare/v0.153.0...v0.153.1) (2026-12-06)

**Note:** Version bump only for package @naturali/engine-postgresdb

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

**Note:** Version bump only for package @soat/postgresdb

## [0.152.2](https://github.com/ttoss/soat/compare/v0.152.1...v0.152.2) (2026-12-04)

**Note:** Version bump only for package @soat/postgresdb

## [0.152.1](https://github.com/ttoss/soat/compare/v0.152.0...v0.152.1) (2026-12-04)

**Note:** Version bump only for package @soat/postgresdb

# [0.152.0](https://github.com/ttoss/soat/compare/v0.151.0...v0.152.0) (2026-12-04)

**Note:** Version bump only for package @soat/postgresdb

# [0.151.0](https://github.com/ttoss/soat/compare/v0.150.0...v0.151.0) (2026-12-04)

### Features

* **tasks:** fire a workflow transition when its task is unblocked or unheld ([#2357](https://github.com/ttoss/soat/issues/2357)) ([13526df](https://github.com/ttoss/soat/commit/13526dfed08d4782314d87467e2b14299a5e4c3e))

# [0.150.0](https://github.com/ttoss/soat/compare/v0.149.1...v0.150.0) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.149.1](https://github.com/ttoss/soat/compare/v0.149.0...v0.149.1) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

# [0.149.0](https://github.com/ttoss/soat/compare/v0.148.0...v0.149.0) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

# [0.148.0](https://github.com/ttoss/soat/compare/v0.147.2...v0.148.0) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.147.2](https://github.com/ttoss/soat/compare/v0.147.1...v0.147.2) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.147.1](https://github.com/ttoss/soat/compare/v0.147.0...v0.147.1) (2026-12-03)

**Note:** Version bump only for package @soat/postgresdb

# [0.147.0](https://github.com/ttoss/soat/compare/v0.146.0...v0.147.0) (2026-12-03)

* feat(iam)!: rename project groups to organizations (#2319) ([1dd37f5](https://github.com/ttoss/soat/commit/1dd37f5e23f1421f0753a488995fe0cd668c68f9)), closes [#2319](https://github.com/ttoss/soat/issues/2319)

### BREAKING CHANGES

* project groups are organizations: /project-groups routes are
  /organizations, project_group_id is organization_id, srn:project_group/ is
  srn:organization/, project-groups:* actions are organizations:*, error code
  PROJECT_GROUP_HAS_PROJECTS is ORGANIZATION_HAS_PROJECTS and the SDK resource
  is organizations. A deployment's registrations name organization types.

# [0.146.0](https://github.com/ttoss/soat/compare/v0.145.0...v0.146.0) (2026-12-02)

**Note:** Version bump only for package @soat/postgresdb

# [0.145.0](https://github.com/ttoss/soat/compare/v0.144.0...v0.145.0) (2026-12-02)

* feat(iam)!: every resource has one hierarchical srn (#2306), closes [#2306](https://github.com/ttoss/soat/issues/2306) [#2288](https://github.com/ttoss/soat/issues/2288) [#2309](https://github.com/ttoss/soat/issues/2309) [#2312](https://github.com/ttoss/soat/issues/2312) [#2313](https://github.com/ttoss/soat/issues/2313) [#2308](https://github.com/ttoss/soat/issues/2308) [#2310](https://github.com/ttoss/soat/issues/2310)

### BREAKING CHANGES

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

**Note:** Version bump only for package @soat/postgresdb

# [0.143.0](https://github.com/ttoss/soat/compare/v0.142.0...v0.143.0) (2026-11-30)

### Features

* **generations:** a generation records the session that began its chain ([#2269](https://github.com/ttoss/soat/issues/2269)) ([7c612f4](https://github.com/ttoss/soat/commit/7c612f4bdd5615f4338563c34b7b4b7e8c94c4f0))
* **playbooks:** a case entry records the generation and session that wrote it ([#2266](https://github.com/ttoss/soat/issues/2266)) ([49ba8d9](https://github.com/ttoss/soat/commit/49ba8d9e7ad34bfdd7f3e89a28a5e99881ece573))
* **traces:** list-traces and list-exceptions filter by actor_id ([#2264](https://github.com/ttoss/soat/issues/2264)) ([dc309bb](https://github.com/ttoss/soat/commit/dc309bbe8a40cf7b7697e4feb2f049a5be11d3fc))
* **triggers:** a trigger acts for whoever last wrote it ([#2268](https://github.com/ttoss/soat/issues/2268)) ([1fcb0c2](https://github.com/ttoss/soat/commit/1fcb0c25b1f471b2611daeb94d6808e1228b3488))

### Performance Improvements

* **generations:** a conversation turn stores its window, not a copy of its history ([#2263](https://github.com/ttoss/soat/issues/2263)) ([3a7d4e1](https://github.com/ttoss/soat/commit/3a7d4e1e41310986e5e0028e452d9d4cfe0f2622))

# [0.142.0](https://github.com/ttoss/soat/compare/v0.141.0...v0.142.0) (2026-11-30)

### Features

* **iam:** name a principal without a bound, and date principal revocations ([#2261](https://github.com/ttoss/soat/issues/2261)) ([5558018](https://github.com/ttoss/soat/commit/5558018d94db222269422553e02e692c038561c9))
* **playbooks:** return an actor's existing case on create with reuse_existing ([#2256](https://github.com/ttoss/soat/issues/2256)) ([03ee338](https://github.com/ttoss/soat/commit/03ee338f9fea26e172df6725c98575ee28a6ee98))

# [0.141.0](https://github.com/ttoss/soat/compare/v0.140.0...v0.141.0) (2026-11-29)

### Bug Fixes

* **postgresdb:** drop the actor_sessions views ([#2255](https://github.com/ttoss/soat/issues/2255)) ([c9f86dd](https://github.com/ttoss/soat/commit/c9f86dd087554932688ba4753d5d235d8713dade))

# [0.140.0](https://github.com/ttoss/soat/compare/v0.139.1...v0.140.0) (2026-11-29)

### Code Refactoring

* **server:** actor-sessions is actor-tokens ([#2249](https://github.com/ttoss/soat/issues/2249)) ([e72c65c](https://github.com/ttoss/soat/commit/e72c65c469253c38192c8ad8ef846d89c8f6db2b))

### BREAKING CHANGES

* **server:** `/api/v1/actor-sessions` is `/api/v1/actor-tokens`
(`{actor_token_id}`), its IAM actions are `actors:*ActorToken(s)`, new ids
are prefixed `atok_`, `ACTOR_SESSION_INVALID` is `ACTOR_TOKEN_INVALID` and
the SDK binding is `soat.actorTokens`.

## [0.139.1](https://github.com/ttoss/soat/compare/v0.139.0...v0.139.1) (2026-11-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.139.0](https://github.com/ttoss/soat/compare/v0.138.1...v0.139.0) (2026-11-28)

* feat(server)!: a project group's operator policies are control_policy_ids (#2240) ([f4be5e1](https://github.com/ttoss/soat/commit/f4be5e14bd1d991d8f9f82170d7fd33aa9f794e4)), closes [#2240](https://github.com/ttoss/soat/issues/2240)

### Features

* **server:** actor issuer, actor sessions and http tool auth actor_token / caller_token ([#2239](https://github.com/ttoss/soat/issues/2239)) ([e6ab9f3](https://github.com/ttoss/soat/commit/e6ab9f3924ac47bf48ddbb075aa2a7fccbf294be))

### BREAKING CHANGES

* `fixed_policy_ids` on project groups is `control_policy_ids`.

## [0.138.1](https://github.com/ttoss/soat/compare/v0.138.0...v0.138.1) (2026-11-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.138.0](https://github.com/ttoss/soat/compare/v0.137.1...v0.138.0) (2026-11-28)

### Features

* **server:** any tenant credential lists and reads the global policies ([#2235](https://github.com/ttoss/soat/issues/2235)) ([9d76af1](https://github.com/ttoss/soat/commit/9d76af14cdd34b69719dcfe4d49cb79e266b5a12))

## [0.137.1](https://github.com/ttoss/soat/compare/v0.137.0...v0.137.1) (2026-11-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.137.0](https://github.com/ttoss/soat/compare/v0.136.0...v0.137.0) (2026-11-28)

### Features

* **policies:** policies owned by a project group ([#2228](https://github.com/ttoss/soat/issues/2228)) ([b5d1ab1](https://github.com/ttoss/soat/commit/b5d1ab15f4022fb7bca179da8383f1a659d7a16a))

# [0.136.0](https://github.com/ttoss/soat/compare/v0.135.0...v0.136.0) (2026-11-27)

**Note:** Version bump only for package @soat/postgresdb

# [0.135.0](https://github.com/ttoss/soat/compare/v0.134.0...v0.135.0) (2026-11-27)

### Features

* **iam:** project groups, an authorization scope above the project ([#2222](https://github.com/ttoss/soat/issues/2222)) ([5d0a6f2](https://github.com/ttoss/soat/commit/5d0a6f2eb83ba4316ff54fb5d894117d4ff87e3b))
* **tasks:** typed links between tasks that do not gate readiness ([#2214](https://github.com/ttoss/soat/issues/2214)) ([6dae277](https://github.com/ttoss/soat/commit/6dae2779b5c17cb11929c09496b72305ca8c6dbe))

# [0.134.0](https://github.com/ttoss/soat/compare/v0.133.0...v0.134.0) (2026-11-26)

### Features

* **principals:** every record naming who acted serves acts_for ([#2208](https://github.com/ttoss/soat/issues/2208)) ([5342313](https://github.com/ttoss/soat/commit/5342313feda267a7b3de092807286c62494088e2))

### BREAKING CHANGES

* **principals:** an audit entry serves the principal an IAM token or
  On-Behalf-Of assertion acted for as acts_for, not detail.on_behalf_of_principal.

# [0.133.0](https://github.com/ttoss/soat/compare/v0.132.0...v0.133.0) (2026-11-26)

### Features

* **evaluations:** a failed eval run records why in its error ([#2194](https://github.com/ttoss/soat/issues/2194)) ([e7693ec](https://github.com/ttoss/soat/commit/e7693ec5d984ec0fcd4ff012c396e01d0bfab530))
* **files:** file expiry and single-use files deleted when their generation settles ([#2192](https://github.com/ttoss/soat/issues/2192)) ([f3caf23](https://github.com/ttoss/soat/commit/f3caf2306e2640b89c7663d471514ec2dc0a0b79))
* **tasks:** a task holds until a date, counted in its readiness ([#2191](https://github.com/ttoss/soat/issues/2191)) ([3bfbb1d](https://github.com/ttoss/soat/commit/3bfbb1d59f7813d405cd5237ab98e40fa07ca85e))
* **tasks:** record acts_for, the principal an IAM token acts for, on task history ([#2193](https://github.com/ttoss/soat/issues/2193)) ([40fd728](https://github.com/ttoss/soat/commit/40fd7284057c40d38e8c3cee342d28dd851497c3))

### Performance Improvements

* **knowledge:** index the lexical channel with a partial gin expression index ([#2195](https://github.com/ttoss/soat/issues/2195)) ([2eb6c29](https://github.com/ttoss/soat/commit/2eb6c29247837259b41c54ccdc1674ca840b38e0))

# [0.132.0](https://github.com/ttoss/soat/compare/v0.131.0...v0.132.0) (2026-11-26)

### Features

* **conversations:** an assistant message carries its turn's citations ([#2188](https://github.com/ttoss/soat/issues/2188)) ([604d962](https://github.com/ttoss/soat/commit/604d9622b410ec050bae0bb98ea7d5b746353661))

# [0.131.0](https://github.com/ttoss/soat/compare/v0.130.0...v0.131.0) (2026-11-25)

### Features

* **evaluations:** pin each model-backed scorer's model on the run ([#2181](https://github.com/ttoss/soat/issues/2181)) ([14b539e](https://github.com/ttoss/soat/commit/14b539e421d1a322853544e2e0324c4ad12fe604))

# [0.130.0](https://github.com/ttoss/soat/compare/v0.129.0...v0.130.0) (2026-11-25)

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

### Features

* **evals:** criteria on an eval, defined by probes that run before every run and on a dry run ([#1556](https://github.com/ttoss/soat/issues/1556) Part 6, criteria and probes) ([#2129](https://github.com/ttoss/soat/issues/2129)) ([4525f2f](https://github.com/ttoss/soat/commit/4525f2fd0f885b0d23abc04e31cca70a272a88b8))

### BREAKING CHANGES

* **evals:** creating or updating an eval with a scorer that has no
  name is 400 VALIDATION_FAILED.

# [0.128.0](https://github.com/ttoss/soat/compare/v0.127.0...v0.128.0) (2026-11-24)

* feat(files)!: upload tokens fix size and type, and take a raw-body PUT (#2154) ([c095306](https://github.com/ttoss/soat/commit/c09530634e8bcf0e982c614f1e85c82f94bc7e9b)), closes [#2154](https://github.com/ttoss/soat/issues/2154)

### BREAKING CHANGES

* a token's content_type is enforced on upload: an upload of
  another type is refused with 415 UPLOAD_CONTENT_TYPE_MISMATCH instead of being
  stored with its own type.

# [0.127.0](https://github.com/ttoss/soat/compare/v0.126.1...v0.127.0) (2026-11-23)

### Features

* **agents:** send stored files to the model as native message parts ([#2117](https://github.com/ttoss/soat/issues/2117)) ([2117d13](https://github.com/ttoss/soat/commit/2117d1363d9e511ef74280485b9c99492b4067cf))
* **conversations:** send a turn's files to the model natively ([#2126](https://github.com/ttoss/soat/issues/2126)) ([cecd3ea](https://github.com/ttoss/soat/commit/cecd3eaf93173a5df181f1e7ef412c450002afc5))
* **tools:** preset_parameters_by_action overrides preset_parameters per builtin action ([#2121](https://github.com/ttoss/soat/issues/2121)) ([ea80802](https://github.com/ttoss/soat/commit/ea80802d6f2cc333ee94b776ba5f2425dece6c44))

### BREAKING CHANGES

* **tools:** a builtin tool whose preset_parameters carry a key one of its
  non-denied actions does not declare is refused with 400 VALIDATION_FAILED on
  its next create or update.

## [0.126.1](https://github.com/ttoss/soat/compare/v0.126.0...v0.126.1) (2026-11-23)

**Note:** Version bump only for package @soat/postgresdb

# [0.126.0](https://github.com/ttoss/soat/compare/v0.125.0...v0.126.0) (2026-11-23)

### Bug Fixes

* **formations:** stored templates declare only parameter types plan accepts ([#2106](https://github.com/ttoss/soat/issues/2106)) ([511c583](https://github.com/ttoss/soat/commit/511c58321a1f01f62a78178a5b57361a48f5fa1e))

### Features

* **evals:** human labels on results, calibration per scorer, and evidence.min_calibration ([#1556](https://github.com/ttoss/soat/issues/1556) Part 5) ([#2102](https://github.com/ttoss/soat/issues/2102)) ([eaa3f74](https://github.com/ttoss/soat/commit/eaa3f745726d5cef966ae93a150e15267ca28ca0))

# [0.125.0](https://github.com/ttoss/soat/compare/v0.124.0...v0.125.0) (2026-11-22)

### Bug Fixes

* **agents:** the pawl holds what the stable run showed; Part 4 review findings ([#2088](https://github.com/ttoss/soat/issues/2088)) ([a808a5e](https://github.com/ttoss/soat/commit/a808a5e218376ae71ad1071dc5a8ddddc328fb6f)), closes [#1556](https://github.com/ttoss/soat/issues/1556)

### Features

* **agents:** a claim's verdict reads production and the run's age; promotion records its claims ([#2086](https://github.com/ttoss/soat/issues/2086)) ([5aaf1db](https://github.com/ttoss/soat/commit/5aaf1db05dddaec3bd9eb5f3f83ae2a1cc8f2226)), closes [#1556](https://github.com/ttoss/soat/issues/1556)
* **agents:** a promotion keeps every claim the stable version supports ([#2083](https://github.com/ttoss/soat/issues/2083)) ([2c011ec](https://github.com/ttoss/soat/commit/2c011ec30bc5ab195e57899ecd6af363bc1df6ec)), closes [#1556](https://github.com/ttoss/soat/issues/1556)

# [0.124.0](https://github.com/ttoss/soat/compare/v0.123.1...v0.124.0) (2026-11-21)

* feat(generations)!: store vendor options apart from a message and never serve them (#2076) ([7efc82e](https://github.com/ttoss/soat/commit/7efc82e17bce233857f1ac77873da0455c78e46e)), closes [#2076](https://github.com/ttoss/soat/issues/2076)

### Features

* **ai-providers:** a model alias may forward to another provider of the project ([#2081](https://github.com/ttoss/soat/issues/2081)) ([f163479](https://github.com/ttoss/soat/commit/f163479de54d6026ad47bdb3e175738008f26e1a))
* **evaluations:** the claim on the eval, copied onto each run ([#2080](https://github.com/ttoss/soat/issues/2080)) ([8cec1a2](https://github.com/ttoss/soat/commit/8cec1a242276294f633449d480c3bc36d12b36d5)), closes [#1556](https://github.com/ttoss/soat/issues/1556)
* **triggers:** a project's min_trigger_interval_seconds floors schedule triggers ([#2075](https://github.com/ttoss/soat/issues/2075)) ([518f4e7](https://github.com/ttoss/soat/commit/518f4e76226cebf822339d837c92cf4cb4f5c983))

### BREAKING CHANGES

* `output.response_messages` and stored trace steps carry no
  `providerOptions`; the vendor state a replay needs stays in the runtime.

## [0.123.1](https://github.com/ttoss/soat/compare/v0.123.0...v0.123.1) (2026-11-21)

### Bug Fixes

* **generations:** handoff coverage no longer depends on timing; drop eval_runs.passed ([#2069](https://github.com/ttoss/soat/issues/2069)) ([cce65f1](https://github.com/ttoss/soat/commit/cce65f167af1bbe0a98a0cee3927dc0191266557))

# [0.123.0](https://github.com/ttoss/soat/compare/v0.122.0...v0.123.0) (2026-11-21)

* feat(evaluations)!: an eval run's verdict reads the evidence; a promotion gate requires supported (#2066) ([aef1026](https://github.com/ttoss/soat/commit/aef1026a3f6bfab68805c821b0227752be5c03ed)), closes [#2066](https://github.com/ttoss/soat/issues/2066)

### BREAKING CHANGES

* `passed` is removed from eval runs and the `eval_runs.*`
  payload; read `verdict`. A gate on a small suite reads `insufficient` and
  blocks; a threshold of 1 can never be `supported`.

# [0.122.0](https://github.com/ttoss/soat/compare/v0.121.0...v0.122.0) (2026-11-20)

### Features

* **generations:** one settle chokepoint, lease, deadline and abort, orphan sweep ([#2048](https://github.com/ttoss/soat/issues/2048)) ([705bf4b](https://github.com/ttoss/soat/commit/705bf4b49e20d6745ad73527efdc17f66fb511e1))
* **generations:** record progress rows from one instrumentation point ([#2051](https://github.com/ttoss/soat/issues/2051)) ([e225380](https://github.com/ttoss/soat/commit/e225380fe85dc0d4e8a3a605b971e86c5333acab))

# [0.121.0](https://github.com/ttoss/soat/compare/v0.120.0...v0.121.0) (2026-11-19)

**Note:** Version bump only for package @soat/postgresdb

# [0.120.0](https://github.com/ttoss/soat/compare/v0.119.0...v0.120.0) (2026-11-19)

### Features

* **generations:** background generate answers its generation; a nested generation reports back past the call timeout ([#2040](https://github.com/ttoss/soat/issues/2040)) ([76e433f](https://github.com/ttoss/soat/commit/76e433fdf548744c62a0f54bb4644e335ee67380))

# [0.119.0](https://github.com/ttoss/soat/compare/v0.118.0...v0.119.0) (2026-11-19)

### Features

* **server:** require a priced model per AI provider ([#2031](https://github.com/ttoss/soat/issues/2031)) ([a7b7e53](https://github.com/ttoss/soat/commit/a7b7e539a289c9ad6b954692f86d485768f02de4))

# [0.118.0](https://github.com/ttoss/soat/compare/v0.117.0...v0.118.0) (2026-11-18)

* feat(evaluations)!: give the eval-run cancel its own IAM action (#2010) ([57ced2e](https://github.com/ttoss/soat/commit/57ced2e47e347a6f1106a297ea75f0c5a766b4e7)), closes [#2010](https://github.com/ttoss/soat/issues/2010)

### Bug Fixes

* **postgresdb:** name pre-alias usage events by their provider's model alias ([#2019](https://github.com/ttoss/soat/issues/2019)) ([ad75fb6](https://github.com/ttoss/soat/commit/ad75fb6ef3a413e796da28acc1381ff917330e77))

### BREAKING CHANGES

* cancelling an eval run needs `evaluations:CancelEvalRun`.
  Stored policies and formation templates are rewritten; a template kept
  outside SOAT that grants `evaluations:RunEval` for cancelling must add it.

# [0.117.0](https://github.com/ttoss/soat/compare/v0.116.0...v0.117.0) (2026-11-18)

### Bug Fixes

* **guardrails:** a session turn counts runtime.generations.* from the messages it replays ([#2000](https://github.com/ttoss/soat/issues/2000)) ([40815f7](https://github.com/ttoss/soat/commit/40815f78c47cc4a8e513b761314ed2f18b15e287))

### Features

* **tasks:** a priority field on tasks ([#1995](https://github.com/ttoss/soat/issues/1995)) ([b7128bc](https://github.com/ttoss/soat/commit/b7128bc747b3ecf89cc873fd13c69741cb58d903))
* **tasks:** a priority field on tasks, set through its own route ([#1998](https://github.com/ttoss/soat/issues/1998)) ([8c7ccee](https://github.com/ttoss/soat/commit/8c7ccee8995f2212e7cc5a48c28f9bbe2fed5433))
* **tasks:** task dependencies, with readiness on every read ([#1999](https://github.com/ttoss/soat/issues/1999)) ([40236e9](https://github.com/ttoss/soat/commit/40236e9dbed05542c65e838e69c87e534e151fe4))

### Reverts

* Revert "feat(tasks): a priority field on tasks (#1995)" (#1997) ([f828a5c](https://github.com/ttoss/soat/commit/f828a5cddb7b265b9a378fb5e2c0cedf4382afd8)), closes [#1995](https://github.com/ttoss/soat/issues/1995) [#1997](https://github.com/ttoss/soat/issues/1997)

# [0.116.0](https://github.com/ttoss/soat/compare/v0.115.0...v0.116.0) (2026-11-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.115.0](https://github.com/ttoss/soat/compare/v0.114.0...v0.115.0) (2026-11-16)

### Bug Fixes

* **postgresdb:** expire unfinished work that holds no stored authority ([#1959](https://github.com/ttoss/soat/issues/1959)) ([ae16dd6](https://github.com/ttoss/soat/commit/ae16dd6cca3f38ce08e8583ef32d5d283dd580d8))

### Features

* **server:** refuse work acting for a revoked principal ([#1956](https://github.com/ttoss/soat/issues/1956)) ([65f643b](https://github.com/ttoss/soat/commit/65f643b7ded485f20a2f3c3cc7b6bdcd67891003))

# [0.114.0](https://github.com/ttoss/soat/compare/v0.113.0...v0.114.0) (2026-11-16)

### Features

* **server:** model aliases on an AI provider ([#1953](https://github.com/ttoss/soat/issues/1953)) ([7cc6265](https://github.com/ttoss/soat/commit/7cc6265e6a570e9730eedc8628f243f30101fb67))

# [0.113.0](https://github.com/ttoss/soat/compare/v0.112.0...v0.113.0) (2026-11-16)

### Bug Fixes

* **iam:** one answer for work holding no authority; on-behalf-of generations keep their actor ([#1948](https://github.com/ttoss/soat/issues/1948))

### BREAKING CHANGES

* **iam:** work holding no authority (none stored, or naming a deleted user or key) answers 409 WORK_AUTHORITY_MISSING where in-process dispatch answered 401 and trigger firings 403; a run whose starting key or user was deleted records WORK_AUTHORITY_MISSING instead of TOOL_HTTP_ERROR.

# [0.112.0](https://github.com/ttoss/soat/compare/v0.111.0...v0.112.0) (2026-11-15)

* fix(evaluations)!: an eval run records its agent and definition; a promotion gate accepts only a run of the promoted agent (#1946) ([6c207da](https://github.com/ttoss/soat/commit/6c207dab3fc5c97da54f0680deff37dea692cb5e)), closes [#1946](https://github.com/ttoss/soat/issues/1946)

### Features

* **guardrails:** trusted_output on tools and runtime.generations.* provenance counters ([#1937](https://github.com/ttoss/soat/issues/1937)) ([3a6448d](https://github.com/ttoss/soat/commit/3a6448dd3d1ffb5c63fc142a5560d5f1ee79e0e3))

### BREAKING CHANGES

* a passing run recorded before agent_id existed satisfies
  no promotion gate; a release mid-rollout needs a fresh run.

# [0.111.0](https://github.com/ttoss/soat/compare/v0.110.0...v0.111.0) (2026-11-14)

* feat(iam)!: evals, deciders, ingestion and memory rules and playbooks run under their own policy_ids (#1928) ([bd62817](https://github.com/ttoss/soat/commit/bd6281777a1fecadb4535ad903f641e577230069)), closes [#1928](https://github.com/ttoss/soat/issues/1928)

### Features

* **iam:** content-bound tag keys, iam:RequestTag and memory write events ([#1933](https://github.com/ttoss/soat/issues/1933)) ([6845413](https://github.com/ttoss/soat/commit/68454138af5d7ad69e1a00a231da4a83791a053b)), closes [#1913](https://github.com/ttoss/soat/issues/1913)
* **projects:** agent_policy_ids caps every agent turn in a project ([#1931](https://github.com/ttoss/soat/issues/1931)) ([69fb66a](https://github.com/ttoss/soat/commit/69fb66aec56c568107bd4e0e684235d22b241a64)), closes [#1914](https://github.com/ttoss/soat/issues/1914)
* **tools:** pin mcp tool definitions and withhold an action that drifts ([#1930](https://github.com/ttoss/soat/issues/1930)) ([9d3667b](https://github.com/ttoss/soat/commit/9d3667b3687e756dca357fcf59b7091da5aa1d00)), closes [#1915](https://github.com/ttoss/soat/issues/1915)

### BREAKING CHANGES

* evals, deciders, ingestion rules, memory rules and playbooks require non-empty `policy_ids` and their work runs under them; a start the grant does not allow is `403 ACTION_NOT_HELD`; playbook versions drop their author.

# [0.110.0](https://github.com/ttoss/soat/compare/v0.109.0...v0.110.0) (2026-11-14)

* feat(iam)!: durable work stores its authority and refuses with none (#1920) ([d46395e](https://github.com/ttoss/soat/commit/d46395eea9d9f51ddf0616c396a64dad2a829f03)), closes [#1920](https://github.com/ttoss/soat/issues/1920)
* feat(agents)!: agents declare run_as; as agent, policy_ids is its own grant (#1919) ([a5c754a](https://github.com/ttoss/soat/commit/a5c754a264f008ffb37da9bbf938923418a3ed27)), closes [#1919](https://github.com/ttoss/soat/issues/1919)

### BREAKING CHANGES

* trigger and run tokens, SOAT_TRIGGER_TOKEN_TTL,
  SOAT_RUN_TOKEN_TTL and TRIGGER_CREATOR_UNAVAILABLE are removed; a firing
  acts as its trigger and survives its creator; OAuth- and trigger-started
  work keeps its identity; work stored before this change runs no tool.
* agents declare `run_as`; under `agent`, `policy_ids` is the agent's own grant. The API key error meta `boundary_policy_ids` is `key_policy_ids`.

# [0.109.0](https://github.com/ttoss/soat/compare/v0.108.0...v0.109.0) (2026-11-13)

* feat(iam)!: authority is grant ∩ caps, each absent value stated (#1908) ([93a8a91](https://github.com/ttoss/soat/commit/93a8a9142cdc39b8828bc070c3e0342eca100a5e)), closes [#1908](https://github.com/ttoss/soat/issues/1908)
* feat(memories)!: actor ownership for memories, one mechanism shared with playbook cases (#1897) ([687c257](https://github.com/ttoss/soat/commit/687c257c02e96b74b71e58763417d3a01e84cc84)), closes [#1897](https://github.com/ttoss/soat/issues/1897)

### BREAKING CHANGES

* API_KEY_SCOPED_TOKEN is CREDENTIAL_NARROWED and also refuses
  a key write under On-Behalf-Of and an OAuth consent from a narrowed
  credential; an admin's pinned or capped key is held to its pin and policies;
  a policy a user or key names cannot be deleted.
* a memory belongs to the actor it is written for; listing, by-id routes, knowledge search, export and the store ledger narrow to `actor_id`.

# [0.108.0](https://github.com/ttoss/soat/compare/v0.107.0...v0.108.0) (2026-11-12)

### Features

* **iam:** issue short-lived IAM tokens bounded by a policy ([#1886](https://github.com/ttoss/soat/issues/1886)) ([9b2df4a](https://github.com/ttoss/soat/commit/9b2df4a22f4d59c26d484e1c9ca45f9407a2a066))

# [0.107.0](https://github.com/ttoss/soat/compare/v0.106.1...v0.107.0) (2026-11-12)

**Note:** Version bump only for package @soat/postgresdb

## [0.106.1](https://github.com/ttoss/soat/compare/v0.106.0...v0.106.1) (2026-11-11)

**Note:** Version bump only for package @soat/postgresdb

# [0.106.0](https://github.com/ttoss/soat/compare/v0.105.0...v0.106.0) (2026-11-11)

* feat(iam)!: policy condition keys use the iam: namespace (#1862) ([1e42582](https://github.com/ttoss/soat/commit/1e425825fcbbe3f38af72b3ec2393fc504f5658b)), closes [#1862](https://github.com/ttoss/soat/issues/1862)

### BREAKING CHANGES

* policy condition keys and variables are `iam:ResourceType`, `iam:ResourceTag/<tag>` and `${iam:ActorId}`; a migration rewrites stored policy documents and formation templates.

# [0.105.0](https://github.com/ttoss/soat/compare/v0.104.0...v0.105.0) (2026-11-10)

### Features

* **iam:** project-scoped policies with project_id ([#1860](https://github.com/ttoss/soat/issues/1860)) ([c020649](https://github.com/ttoss/soat/commit/c020649025e4a9707e6f5e5c99192b0af3bfc989))

# [0.104.0](https://github.com/ttoss/soat/compare/v0.103.0...v0.104.0) (2026-11-10)

* feat(webhooks)!: webhooks take policy_ids and share the event trigger filter (#1855) ([9b5014e](https://github.com/ttoss/soat/commit/9b5014ecc9ab0dbeec0ceace84261f146f454885)), closes [#1855](https://github.com/ttoss/soat/issues/1855)
* feat(triggers)!: triggers act under their own policy_ids; event filter by events, event_resources and event_data (#1852) ([aedc756](https://github.com/ttoss/soat/commit/aedc756c731f6b322f9be3980197bb5a08acec02)), closes [#1852](https://github.com/ttoss/soat/issues/1852)

### Features

* **generations:** record acted_as, the principal a segment's tool calls ran as ([#1850](https://github.com/ttoss/soat/issues/1850)) ([81c2104](https://github.com/ttoss/soat/commit/81c2104f11a35799a4bdabde00e8a98bc4c15c08))
* **oauth-connections:** per-actor OAuth connections and http tool auth oauth_connection ([#1851](https://github.com/ttoss/soat/issues/1851)) ([122be98](https://github.com/ttoss/soat/commit/122be98205372c99193454c79b51e6ce0a7666fc))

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

**Note:** Version bump only for package @soat/postgresdb

# [0.102.0](https://github.com/ttoss/soat/compare/v0.101.1...v0.102.0) (2026-11-04)

### Reverts

* release v0.102.0, unpublished after a red tutorials job ([#1838](https://github.com/ttoss/soat/issues/1838)) ([a25f962](https://github.com/ttoss/soat/commit/a25f96256ee2ea1b1524b7ab4c4d5d667d645068)), closes [#1837](https://github.com/ttoss/soat/issues/1837)

## [0.101.1](https://github.com/ttoss/soat/compare/v0.101.0...v0.101.1) (2026-11-01)

### Bug Fixes

* **agents:** model-facing schemas keep their key order ([#1825](https://github.com/ttoss/soat/issues/1825)) ([276a31d](https://github.com/ttoss/soat/commit/276a31dafdde2ef2e8bb2449a0cd034a0d40a2e8))
* **postgresdb:** payload and record columns keep the key order they are written in ([#1824](https://github.com/ttoss/soat/issues/1824)) ([6c91c9b](https://github.com/ttoss/soat/commit/6c91c9b6ca9288453789ae6dd090fd13fd9cd0f1))
* **postgresdb:** resource definitions and their versions keep key order ([#1826](https://github.com/ttoss/soat/issues/1826)) ([9aa2856](https://github.com/ttoss/soat/commit/9aa2856f16fd3c98c190b9f50080cadfab32ffaf))

# [0.101.0](https://github.com/ttoss/soat/compare/v0.100.0...v0.101.0) (2026-11-01)

**Note:** Version bump only for package @soat/postgresdb

# [0.100.0](https://github.com/ttoss/soat/compare/v0.99.3...v0.100.0) (2026-11-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.99.3](https://github.com/ttoss/soat/compare/v0.99.2...v0.99.3) (2026-11-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.99.2](https://github.com/ttoss/soat/compare/v0.99.1...v0.99.2) (2026-11-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.99.1](https://github.com/ttoss/soat/compare/v0.99.0...v0.99.1) (2026-10-31)

**Note:** Version bump only for package @soat/postgresdb

# [0.99.0](https://github.com/ttoss/soat/compare/v0.98.0...v0.99.0) (2026-10-29)

**Note:** Version bump only for package @soat/postgresdb

# [0.98.0](https://github.com/ttoss/soat/compare/v0.97.0...v0.98.0) (2026-10-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.97.0](https://github.com/ttoss/soat/compare/v0.96.1...v0.97.0) (2026-10-27)

### Bug Fixes

* **triggers:** inbound hook verifies a timestamped signature and refuses replays ([#1759](https://github.com/ttoss/soat/issues/1759)) ([ff3fed4](https://github.com/ttoss/soat/commit/ff3fed49ce0f2499f7aa1a9ea6c20af85bc5e16b))

## [0.96.1](https://github.com/ttoss/soat/compare/v0.96.0...v0.96.1) (2026-10-27)

**Note:** Version bump only for package @soat/postgresdb

# [0.96.0](https://github.com/ttoss/soat/compare/v0.95.0...v0.96.0) (2026-10-25)

**Note:** Version bump only for package @soat/postgresdb

# [0.95.0](https://github.com/ttoss/soat/compare/v0.94.1...v0.95.0) (2026-10-25)

### Bug Fixes

* **api:** settle ten runtime inconsistencies found in live QA ([#1733](https://github.com/ttoss/soat/issues/1733)) ([f553f08](https://github.com/ttoss/soat/commit/f553f08931c178271748f5cbe27c650b018320ea))

## [0.94.1](https://github.com/ttoss/soat/compare/v0.94.0...v0.94.1) (2026-10-23)

**Note:** Version bump only for package @soat/postgresdb

# [0.94.0](https://github.com/ttoss/soat/compare/v0.93.2...v0.94.0) (2026-10-23)

### Features

* **api:** cursor pagination on every list ([#1721](https://github.com/ttoss/soat/issues/1721)) ([b325f56](https://github.com/ttoss/soat/commit/b325f569583985402ddda28c53659654c8d160c0))

### BREAKING CHANGES

* **api:** every list answers `{ data, next_cursor }` and takes `limit` and `cursor`; `offset` and `total` are gone, and `ACTIVITY_INVALID_CURSOR` is now `INVALID_CURSOR`.

### Bug Fixes

* **memories:** match spellings differing in case or punctuation by normalized_hash ([#1720](https://github.com/ttoss/soat/issues/1720)) ([7764b07](https://github.com/ttoss/soat/commit/7764b07eccf48eeb24857e0c935efe9639f1eade))

## [0.93.2](https://github.com/ttoss/soat/compare/v0.93.1...v0.93.2) (2026-10-22)

**Note:** Version bump only for package @soat/postgresdb

## [0.93.1](https://github.com/ttoss/soat/compare/v0.93.0...v0.93.1) (2026-10-22)

**Note:** Version bump only for package @soat/postgresdb

# [0.93.0](https://github.com/ttoss/soat/compare/v0.92.2...v0.93.0) (2026-10-21)

**Note:** Version bump only for package @soat/postgresdb

## [0.92.2](https://github.com/ttoss/soat/compare/v0.92.1...v0.92.2) (2026-10-21)

**Note:** Version bump only for package @soat/postgresdb

## [0.92.1](https://github.com/ttoss/soat/compare/v0.92.0...v0.92.1) (2026-10-21)

**Note:** Version bump only for package @soat/postgresdb

# [0.92.0](https://github.com/ttoss/soat/compare/v0.91.0...v0.92.0) (2026-10-21)

### Features

* **playbooks:** cases carry an actor_id, list by actor and subject, pin every case action ([#1701](https://github.com/ttoss/soat/issues/1701)) ([1009225](https://github.com/ttoss/soat/commit/10092256802250cbb5a677c4f3b868989566be6e))
* **playbooks:** upstreams bind a case to another playbook's case ([#1703](https://github.com/ttoss/soat/issues/1703)) ([8420108](https://github.com/ttoss/soat/commit/842010885e0961f47ff9f773999dce9ffbf5e0c2))

# [0.91.0](https://github.com/ttoss/soat/compare/v0.90.0...v0.91.0) (2026-10-19)

### Features

* **tasks:** accept an Idempotency-Key on task create ([#1699](https://github.com/ttoss/soat/issues/1699)) ([a2fb4f6](https://github.com/ttoss/soat/commit/a2fb4f6844d83f3008b62ce232713803db434e28))

# [0.90.0](https://github.com/ttoss/soat/compare/v0.89.0...v0.90.0) (2026-10-19)

### Features

* **workflows:** migrate every open task of a workflow in one run ([#1696](https://github.com/ttoss/soat/issues/1696)) ([3e0f602](https://github.com/ttoss/soat/commit/3e0f60253e927ebbcb0fd17391b124cd1441185c))

# [0.89.0](https://github.com/ttoss/soat/compare/v0.88.0...v0.89.0) (2026-10-19)

### Features

* **tasks:** migrate an open task to a newer workflow version ([#1691](https://github.com/ttoss/soat/issues/1691)) ([9351700](https://github.com/ttoss/soat/commit/935170092ec85cb2038a53bbc5bcea17537249d0)), closes [ttoss/soat#1680](https://github.com/ttoss/soat/issues/1680)

# [0.88.0](https://github.com/ttoss/soat/compare/v0.87.0...v0.88.0) (2026-10-19)

### Features

* **tasks:** accept an idempotency key on transitions ([#1688](https://github.com/ttoss/soat/issues/1688)) ([b67940a](https://github.com/ttoss/soat/commit/b67940a6ec6154405833fd4ea12ed979e4dc8eee))
* **tasks:** accept payload on a transition, applied under its lock ([#1689](https://github.com/ttoss/soat/issues/1689)) ([cf75c84](https://github.com/ttoss/soat/commit/cf75c8438042cc729ca45244b59f6e28746e7bfa))

# [0.87.0](https://github.com/ttoss/soat/compare/v0.86.4...v0.87.0) (2026-10-19)

### Features

* **documents:** meter an ingest against the end user it names ([#1681](https://github.com/ttoss/soat/issues/1681)) ([0bd7631](https://github.com/ttoss/soat/commit/0bd7631a818308d09527773e865be297fc4685e1))

## [0.86.4](https://github.com/ttoss/soat/compare/v0.86.3...v0.86.4) (2026-10-18)

**Note:** Version bump only for package @soat/postgresdb

## [0.86.3](https://github.com/ttoss/soat/compare/v0.86.2...v0.86.3) (2026-10-18)

**Note:** Version bump only for package @soat/postgresdb

## [0.86.2](https://github.com/ttoss/soat/compare/v0.86.1...v0.86.2) (2026-10-18)

**Note:** Version bump only for package @soat/postgresdb

## [0.86.1](https://github.com/ttoss/soat/compare/v0.86.0...v0.86.1) (2026-10-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.86.0](https://github.com/ttoss/soat/compare/v0.85.1...v0.86.0) (2026-10-17)

**Note:** Version bump only for package @soat/postgresdb

## [0.85.1](https://github.com/ttoss/soat/compare/v0.85.0...v0.85.1) (2026-10-17)

### Bug Fixes

* **sessions:** a turn completed through tool-outputs is stored and emitted like a generated turn ([#1648](https://github.com/ttoss/soat/issues/1648)) ([1815537](https://github.com/ttoss/soat/commit/1815537341bab896f3cf9ca1acb271de15ad303e)), closes [#1644](https://github.com/ttoss/soat/issues/1644)

# [0.85.0](https://github.com/ttoss/soat/compare/v0.84.0...v0.85.0) (2026-10-17)

* fix(server)!: wire cosmetics — empty bags, tool_context values, receipt ids, playbook node ids (#1641) ([2fb9222](https://github.com/ttoss/soat/commit/2fb922207a59915606fa2cad55f25316ee1d3f41)), closes [#1641](https://github.com/ttoss/soat/issues/1641) [#1626](https://github.com/ttoss/soat/issues/1626)
* fix(events)!: event names are the resource type plural and a verb (#1645) ([072b779](https://github.com/ttoss/soat/commit/072b77909828d1de09f0d24585f56ad66bc825b5)), closes [#1645](https://github.com/ttoss/soat/issues/1645) [#1624](https://github.com/ttoss/soat/issues/1624)

### BREAKING CHANGES

* event names are renamed — `agents.generation.*` and `sessions.generation.*` become `generations.*`, `sessions.generation.started` becomes `sessions.generation_started`, `eval_run.*` → `eval_runs.*`, `quota.exceeded` → `quotas.exceeded`, `guardrail.tripwire` → `guardrails.tripwire`, `audit.entry_created` → `audit_entries.created`, `conversations.message.*` → `conversation_messages.*`, `usage.threshold_crossed` → `usage_thresholds.crossed`. A stored `agents.*` pattern no longer matches generation events.
* response `tags`/`metadata` are omitted instead of `null` when unset; a non-string `tool_context` value or a non-object `tool_context` answers `400 VALIDATION_FAILED`; receipt `line_items[].event_id` is `id` and receipt `currency` is removed; `PlaybookNode.key`/`PlaybookCaseNode.key` are `id`, and every playbook node reference (`node`, `?node=`, problem and error `meta`) is `node_id`. A stored formation template whose playbook nodes still say `key` is refused on its next deploy.

# [0.84.0](https://github.com/ttoss/soat/compare/v0.83.1...v0.84.0) (2026-10-17)

* fix(server)!: every failure reason is { code, message, meta } (#1637), closes [#1637](https://github.com/ttoss/soat/issues/1637) [#1623](https://github.com/ttoss/soat/issues/1623)
* fix(server)!: one shape for who did it (#1634), closes [#1634](https://github.com/ttoss/soat/issues/1634) [#1621](https://github.com/ttoss/soat/issues/1621)
* fix(server)!: one vocabulary for run status (#1630), closes [#1630](https://github.com/ttoss/soat/issues/1630) [#1620](https://github.com/ttoss/soat/issues/1620)

### BREAKING CHANGES

* created_by, resolved_by and acknowledged_by become <verb>_by_principal_type/_id pairs, and task history principal_kind becomes principal_type.
* every `error` failure reason is { code, message, meta? } and validation meta is { problems: [{ code, path, message }] } with UPPER_SNAKE codes.
* orchestration run, playbook execution/export, trigger firing and formation operation/event `succeeded` -> `completed`; generation `in_progress` -> `running`; eval run `canceled` -> `cancelled`; webhook delivery `pending`/`success` -> `queued`/`completed`; trigger firing, playbook execution and formation operation `pending` -> `queued`; event `orchestration_runs.succeeded` -> `orchestration_runs.completed`.

## [0.83.1](https://github.com/ttoss/soat/compare/v0.83.0...v0.83.1) (2026-10-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.83.0](https://github.com/ttoss/soat/compare/v0.82.0...v0.83.0) (2026-10-17)

### Features

* **server:** agents driving playbook cases — rerun done nodes, computing pipelines, round/let, wait on writes, on-behalf-of ([#1631](https://github.com/ttoss/soat/issues/1631)) ([4b90b46](https://github.com/ttoss/soat/commit/4b90b4665ca99ec7ed0351591ab97c2386658a72)), closes [#1613](https://github.com/ttoss/soat/issues/1613) [#1614](https://github.com/ttoss/soat/issues/1614) [#1615](https://github.com/ttoss/soat/issues/1615) [#1616](https://github.com/ttoss/soat/issues/1616) [#1629](https://github.com/ttoss/soat/issues/1629)

# [0.82.0](https://github.com/ttoss/soat/compare/v0.81.0...v0.82.0) (2026-10-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.81.0](https://github.com/ttoss/soat/compare/v0.80.1...v0.81.0) (2026-10-17)

**Note:** Version bump only for package @soat/postgresdb

## [0.80.1](https://github.com/ttoss/soat/compare/v0.80.0...v0.80.1) (2026-10-16)

**Note:** Version bump only for package @soat/postgresdb

# [0.80.0](https://github.com/ttoss/soat/compare/v0.79.1...v0.80.0) (2026-10-16)

**Note:** Version bump only for package @soat/postgresdb

## [0.79.1](https://github.com/ttoss/soat/compare/v0.79.0...v0.79.1) (2026-10-16)

**Note:** Version bump only for package @soat/postgresdb

# [0.79.0](https://github.com/ttoss/soat/compare/v0.78.0...v0.79.0) (2026-10-15)

### Features

* **playbooks:** export final nodes as files through transformation tools ([#1593](https://github.com/ttoss/soat/issues/1593)) ([0839959](https://github.com/ttoss/soat/commit/0839959d9abcadaada2c18c0e6eb1499d1eebc5b))
* **playbooks:** playbooks, versions, cases and input writes ([#1589](https://github.com/ttoss/soat/issues/1589)) ([8cd1f15](https://github.com/ttoss/soat/commit/8cd1f15bffa84ae940f56aa9b0edc2cdb078d648))
* **playbooks:** run nodes automatically on a durable cascade ([#1591](https://github.com/ttoss/soat/issues/1591)) ([598eac5](https://github.com/ttoss/soat/commit/598eac53e770900aeb5cc6fed83d0c8cc2008759))
* **playbooks:** run nodes through their executors as the version's author ([#1590](https://github.com/ttoss/soat/issues/1590)) ([ec9772f](https://github.com/ttoss/soat/commit/ec9772f61bb7af6805f8207cbb823b844d8d7a54))
* **playbooks:** upgrade a case to another version of its playbook ([#1594](https://github.com/ttoss/soat/issues/1594)) ([3af42c8](https://github.com/ttoss/soat/commit/3af42c8b7d8c4b63e062fdc45d84bff2f52ac669))

# [0.78.0](https://github.com/ttoss/soat/compare/v0.77.1...v0.78.0) (2026-10-15)

### Features

* **agents:** add max_output_tokens and reasoning.effort to the agent ([#1586](https://github.com/ttoss/soat/issues/1586)) ([fbf7f11](https://github.com/ttoss/soat/commit/fbf7f1124fe1769bc272943f5dabed62a497ea74))
* **sessions:** add max_context_messages to cap a session's context window ([#1585](https://github.com/ttoss/soat/issues/1585)) ([75b450d](https://github.com/ttoss/soat/commit/75b450dd1531799e3b552968d3c0f66f03638930))

## [0.77.1](https://github.com/ttoss/soat/compare/v0.77.0...v0.77.1) (2026-10-15)

**Note:** Version bump only for package @soat/postgresdb

# [0.77.0](https://github.com/ttoss/soat/compare/v0.76.0...v0.77.0) (2026-10-12)

* feat(server)!: one idempotency pattern, with the Idempotency-Key header, on every idempotent route (#1576) ([e2d9e10](https://github.com/ttoss/soat/commit/e2d9e10e3ea7d7ac80a54fddff005a7ac2633fa7)), closes [#1576](https://github.com/ttoss/soat/issues/1576)

### BREAKING CHANGES

* a session message key reused with a different `message`, `document_id` or `tool_context` is `409 IDEMPOTENCY_KEY_REUSED` instead of a `200` replay of the original.

# [0.76.0](https://github.com/ttoss/soat/compare/v0.75.0...v0.76.0) (2026-10-08)

**Note:** Version bump only for package @soat/postgresdb

# [0.75.0](https://github.com/ttoss/soat/compare/v0.74.0...v0.75.0) (2026-10-08)

**Note:** Version bump only for package @soat/postgresdb

# [0.74.0](https://github.com/ttoss/soat/compare/v0.73.1...v0.74.0) (2026-10-08)

**Note:** Version bump only for package @soat/postgresdb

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

**Note:** Version bump only for package @soat/postgresdb

## [0.71.4](https://github.com/ttoss/soat/compare/v0.71.3...v0.71.4) (2026-10-05)

**Note:** Version bump only for package @soat/postgresdb

## [0.71.3](https://github.com/ttoss/soat/compare/v0.71.2...v0.71.3) (2026-10-05)

**Note:** Version bump only for package @soat/postgresdb

## [0.71.2](https://github.com/ttoss/soat/compare/v0.71.1...v0.71.2) (2026-10-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.71.1](https://github.com/ttoss/soat/compare/v0.71.0...v0.71.1) (2026-10-02)

**Note:** Version bump only for package @soat/postgresdb

# [0.71.0](https://github.com/ttoss/soat/compare/v0.70.1...v0.71.0) (2026-10-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.70.1](https://github.com/ttoss/soat/compare/v0.70.0...v0.70.1) (2026-10-01)

**Note:** Version bump only for package @soat/postgresdb

# [0.70.0](https://github.com/ttoss/soat/compare/v0.69.0...v0.70.0) (2026-10-01)

### Bug Fixes

* **ingestion-rules:** let a rule outlive the tool or agent it converts with ([#1506](https://github.com/ttoss/soat/issues/1506)) ([3d59f13](https://github.com/ttoss/soat/commit/3d59f130079f071db65009c66fee91cc74b1466f))

### Features

* **shares:** cap the calls each accepting project makes through a share ([#1508](https://github.com/ttoss/soat/issues/1508)) ([7cb8944](https://github.com/ttoss/soat/commit/7cb89443b8fde24cef6dec20e286c3d80667cdbe))
* **shares:** grant actions on one resource to another project ([#1499](https://github.com/ttoss/soat/issues/1499)) ([0ea8249](https://github.com/ttoss/soat/commit/0ea8249bbd3c8a360f6454dcabf4660a1c898eef)), closes [ttoss/soat#1496](https://github.com/ttoss/soat/issues/1496) [#1495](https://github.com/ttoss/soat/issues/1495)
* **shares:** resolve and call tools shared with a project ([#1502](https://github.com/ttoss/soat/issues/1502)) ([041cbe5](https://github.com/ttoss/soat/commit/041cbe5960f823bdc99df6f9453ee24bd2748baf)), closes [#1496](https://github.com/ttoss/soat/issues/1496)
* **shares:** run an agent shared with a project ([#1504](https://github.com/ttoss/soat/issues/1504)) ([a7023de](https://github.com/ttoss/soat/commit/a7023dee6ffc00c9f91a4ecb01978e879742fefd)), closes [#1496](https://github.com/ttoss/soat/issues/1496)
* **usage:** price a tool or agent with resource rows read off the call ([#1510](https://github.com/ttoss/soat/issues/1510)) ([1a96b3d](https://github.com/ttoss/soat/commit/1a96b3d1467a1318c41ed54b5639e5660dd87345))

# [0.69.0](https://github.com/ttoss/soat/compare/v0.68.0...v0.69.0) (2026-09-30)

**Note:** Version bump only for package @soat/postgresdb

# [0.68.0](https://github.com/ttoss/soat/compare/v0.67.0...v0.68.0) (2026-09-29)

### Features

* **evaluations:** roll eval run scores up per item metadata key ([#1486](https://github.com/ttoss/soat/issues/1486)) ([9b4842c](https://github.com/ttoss/soat/commit/9b4842c9db3d822ee92671d600cc9766a8115306))

# [0.67.0](https://github.com/ttoss/soat/compare/v0.66.0...v0.67.0) (2026-09-29)

### Features

* **evaluations:** grade eval items with a decider scorer ([#1484](https://github.com/ttoss/soat/issues/1484)) ([6667776](https://github.com/ttoss/soat/commit/6667776ce4a3d5fc21dfab52b48be6563ac5eb52))

# [0.66.0](https://github.com/ttoss/soat/compare/v0.65.0...v0.66.0) (2026-09-28)

### Features

* **generations:** record what knowledge_config retrieval served ([#1479](https://github.com/ttoss/soat/issues/1479)) ([9fd27a9](https://github.com/ttoss/soat/commit/9fd27a96150611cc8d515e271cbdfdc2e8a78866))

# [0.65.0](https://github.com/ttoss/soat/compare/v0.64.0...v0.65.0) (2026-09-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.64.0](https://github.com/ttoss/soat/compare/v0.63.0...v0.64.0) (2026-09-28)

**Note:** Version bump only for package @soat/postgresdb

# [0.63.0](https://github.com/ttoss/soat/compare/v0.62.0...v0.63.0) (2026-09-27)

### Features

* **deciders:** tool backend with a strict answer contract ([#1465](https://github.com/ttoss/soat/issues/1465)) ([61441fa](https://github.com/ttoss/soat/commit/61441fa09dfa8e08eea67379feae68f1010a50fd)), closes [#1462](https://github.com/ttoss/soat/issues/1462)
* **deciders:** versioned question sets producing typed, append-only decisions ([#1463](https://github.com/ttoss/soat/issues/1463)) ([8547ea4](https://github.com/ttoss/soat/commit/8547ea46cca1cd7623d0b1b02efbc83dd2e9ec1e)), closes [#1462](https://github.com/ttoss/soat/issues/1462)

# [0.62.0](https://github.com/ttoss/soat/compare/v0.61.1...v0.62.0) (2026-09-26)

### Bug Fixes

* **usage:** keep deleted entities in every totals.distinct counter ([#1459](https://github.com/ttoss/soat/issues/1459)) ([c299f63](https://github.com/ttoss/soat/commit/c299f6379bf182e85f20e8820f197853a56bc1d0)), closes [#1458](https://github.com/ttoss/soat/issues/1458)
* **usage:** keep force-deleted generations in totals.distinct.generations ([#1454](https://github.com/ttoss/soat/issues/1454)) ([e552d4c](https://github.com/ttoss/soat/commit/e552d4c876e205375d0676a3a653a191bda3be37)), closes [#1453](https://github.com/ttoss/soat/issues/1453)

### Features

* **projects:** pause and resume everything a project runs ([#1460](https://github.com/ttoss/soat/issues/1460)) ([22b7636](https://github.com/ttoss/soat/commit/22b76363cc5ab0b6521de43cf8b1f822a0994e60))
* **usage:** name the document or memory store an embedding embedded ([#1457](https://github.com/ttoss/soat/issues/1457)) ([e8a9452](https://github.com/ttoss/soat/commit/e8a9452751c3515c12c045a518cbe1999244cc43))

## [0.61.1](https://github.com/ttoss/soat/compare/v0.61.0...v0.61.1) (2026-09-25)

**Note:** Version bump only for package @soat/postgresdb

# [0.61.0](https://github.com/ttoss/soat/compare/v0.60.0...v0.61.0) (2026-09-25)

### Features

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

**Note:** Version bump only for package @soat/postgresdb

## [0.59.3](https://github.com/ttoss/soat/compare/v0.59.2...v0.59.3) (2026-09-24)

### Bug Fixes

* **postgresdb:** relax the foreign keys sync cannot alter ([#1433](https://github.com/ttoss/soat/issues/1433)) ([a8a3ee9](https://github.com/ttoss/soat/commit/a8a3ee9b64b28e20db26d3b982ff89bb16290f01))

## [0.59.2](https://github.com/ttoss/soat/compare/v0.59.1...v0.59.2) (2026-09-24)

**Note:** Version bump only for package @soat/postgresdb

## [0.59.1](https://github.com/ttoss/soat/compare/v0.59.0...v0.59.1) (2026-09-24)

### Performance Improvements

* **server:** verify API keys by SHA-256 lookup, not bcrypt on every request ([#1429](https://github.com/ttoss/soat/issues/1429)) ([2d9c2c5](https://github.com/ttoss/soat/commit/2d9c2c50f812b67b21f1fbfea41742952c181a88)), closes [#1428](https://github.com/ttoss/soat/issues/1428)

# [0.59.0](https://github.com/ttoss/soat/compare/v0.58.7...v0.59.0) (2026-09-24)

### Bug Fixes

* **server:** keep failed-turn transcripts, refuse name secret refs, judge absent metadata, dedupe generations ([#1426](https://github.com/ttoss/soat/issues/1426)) ([a3d25e3](https://github.com/ttoss/soat/commit/a3d25e382dfe6ab5c5b73859366acbb6d1e3529e)), closes [TriangulosTecnologia/naturali.ai#592](https://github.com/TriangulosTecnologia/naturali.ai/issues/592) [TriangulosTecnologia/naturali.ai#589](https://github.com/TriangulosTecnologia/naturali.ai/issues/589) [TriangulosTecnologia/naturali.ai#585](https://github.com/TriangulosTecnologia/naturali.ai/issues/585) [TriangulosTecnologia/naturali.ai#570](https://github.com/TriangulosTecnologia/naturali.ai/issues/570)

## [0.58.7](https://github.com/ttoss/soat/compare/v0.58.6...v0.58.7) (2026-09-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.6](https://github.com/ttoss/soat/compare/v0.58.5...v0.58.6) (2026-09-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.5](https://github.com/ttoss/soat/compare/v0.58.4...v0.58.5) (2026-09-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.4](https://github.com/ttoss/soat/compare/v0.58.3...v0.58.4) (2026-09-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.3](https://github.com/ttoss/soat/compare/v0.58.2...v0.58.3) (2026-09-22)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.2](https://github.com/ttoss/soat/compare/v0.58.1...v0.58.2) (2026-09-22)

**Note:** Version bump only for package @soat/postgresdb

## [0.58.1](https://github.com/ttoss/soat/compare/v0.58.0...v0.58.1) (2026-09-22)

**Note:** Version bump only for package @soat/postgresdb

# [0.58.0](https://github.com/ttoss/soat/compare/v0.57.0...v0.58.0) (2026-09-22)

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

* feat(documents)!: reserve /.system/ for runtime-written files and make conversation embedding opt-in (#1369) ([2a9c9f3](https://github.com/ttoss/soat/commit/2a9c9f3852ab4d6c8b44be6f3adff8f66f3ed7f9)), closes [#1369](https://github.com/ttoss/soat/issues/1369) [#1366](https://github.com/ttoss/soat/issues/1366) [#1368](https://github.com/ttoss/soat/issues/1368)

### BREAKING CHANGES

* a bare knowledge query, an unfiltered GET /documents and an
  unfiltered GET /files no longer return runtime-written rows; name a path prefix
  under /.system/ to include them. Conversation turns are no longer embedded
  unless the conversation or its project opts in. Trace objects move from
  /traces/ to /.system/traces/. Rows written before this are not migrated: a
  trace object already at /traces/ stays there and is still reached by
  `file_id`, and a conversation message document written earlier keeps its null
  path, so both keep appearing in an unfiltered listing.

# [0.54.0](https://github.com/ttoss/soat/compare/v0.53.0...v0.54.0) (2026-09-18)

### Features

* **server:** activity filters, run-start idempotency, and unavailable-tool notes ([#1364](https://github.com/ttoss/soat/issues/1364)) ([ef27dcf](https://github.com/ttoss/soat/commit/ef27dcfd35f39ae6e50acc45551a55543bc1097a))

# [0.53.0](https://github.com/ttoss/soat/compare/v0.52.0...v0.53.0) (2026-09-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.52.0](https://github.com/ttoss/soat/compare/v0.51.0...v0.52.0) (2026-09-17)

* feat(memories)!: replace agent-side extraction with memory rules on the store (#1328) ([c3a4ed9](https://github.com/ttoss/soat/commit/c3a4ed9c5adb1486fae082ac7f09ac1c6758d03d)), closes [#1328](https://github.com/ttoss/soat/issues/1328)

### Features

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

# [0.49.0](https://github.com/ttoss/soat/compare/v0.48.0...v0.49.0) (2026-09-13)

### Features

* **usage:** one token shape at every altitude, plus tool_surface ([#1305](https://github.com/ttoss/soat/issues/1305)) ([6673f67](https://github.com/ttoss/soat/commit/6673f674c93d063fb2c4251ab26b362ff5fb8c04)), closes [#1300](https://github.com/ttoss/soat/issues/1300)

# [0.48.0](https://github.com/ttoss/soat/compare/v0.47.0...v0.48.0) (2026-09-12)

### Features

* **agents:** add opt-in prompt caching, with cache writes metered separately ([#1290](https://github.com/ttoss/soat/issues/1290)) ([8c93eb6](https://github.com/ttoss/soat/commit/8c93eb6aa434c36320d0bcfacb0a986112d4a28e))

# [0.47.0](https://github.com/ttoss/soat/compare/v0.46.0...v0.47.0) (2026-09-12)

* feat(knowledge,memories)!: one key-value `tags` filter across both stores (#1275) ([f0691c9](https://github.com/ttoss/soat/commit/f0691c9dd14f7b1bee24b60d2c33002315a514b4)), closes [#1275](https://github.com/ttoss/soat/issues/1275)

### BREAKING CHANGES

* memory and memory-entry `tags` are key-value objects, not
  string arrays, on every read and write path (REST, SDK, CLI, MCP, formations,
  the orchestration `memory_write` node). `memory_tags` on knowledge search and
  on `knowledge_config` is replaced by `tags`. Stored tag literals convert
  cleanly, but a saved glob filter has no key-value equivalent and must be
  rewritten as exact pairs. Run
  packages/postgresdb/migrations/2026-09-11-memory-tags-to-jsonb.sql before
  deploying this release.

# [0.46.0](https://github.com/ttoss/soat/compare/v0.45.0...v0.46.0) (2026-09-10)

**Note:** Version bump only for package @soat/postgresdb

# [0.45.0](https://github.com/ttoss/soat/compare/v0.44.0...v0.45.0) (2026-09-09)

### Features

* **activity:** file an approval_created entry when an approval is raised ([#1263](https://github.com/ttoss/soat/issues/1263)) ([f3437f3](https://github.com/ttoss/soat/commit/f3437f31ff1b14d3ed8538bbf4cffb2be24de595)), closes [#1259](https://github.com/ttoss/soat/issues/1259)

# [0.44.0](https://github.com/ttoss/soat/compare/v0.43.0...v0.44.0) (2026-09-09)

**Note:** Version bump only for package @soat/postgresdb

# [0.43.0](https://github.com/ttoss/soat/compare/v0.42.0...v0.43.0) (2026-09-08)

### Features

* **server:** scope a cost_usd quota to one meter type ([#1244](https://github.com/ttoss/soat/issues/1244)) ([08b18cf](https://github.com/ttoss/soat/commit/08b18cfcacea1fa98f950c0482474e1cba8035a0)), closes [#1240](https://github.com/ttoss/soat/issues/1240)

# [0.42.0](https://github.com/ttoss/soat/compare/v0.41.0...v0.42.0) (2026-09-08)

### Features

* **server:** pause a run or a task in flight, resumable from its checkpoint ([#1238](https://github.com/ttoss/soat/issues/1238)) ([1f6c03f](https://github.com/ttoss/soat/commit/1f6c03f48e53dff886a5149beac83804dd884c59)), closes [#1237](https://github.com/ttoss/soat/issues/1237) [#1237](https://github.com/ttoss/soat/issues/1237)

# [0.41.0](https://github.com/ttoss/soat/compare/v0.40.2...v0.41.0) (2026-09-08)

**Note:** Version bump only for package @soat/postgresdb

## [0.40.2](https://github.com/ttoss/soat/compare/v0.40.1...v0.40.2) (2026-09-07)

**Note:** Version bump only for package @soat/postgresdb

## [0.40.1](https://github.com/ttoss/soat/compare/v0.40.0...v0.40.1) (2026-09-07)

### Bug Fixes

* **postgresdb:** index both vector columns for approximate nearest-neighbour search ([#1222](https://github.com/ttoss/soat/issues/1222)) ([5961fe1](https://github.com/ttoss/soat/commit/5961fe11bf6c60efc154de91421d4cc299de8335)), closes [#1220](https://github.com/ttoss/soat/issues/1220)

# [0.40.0](https://github.com/ttoss/soat/compare/v0.39.0...v0.40.0) (2026-09-06)

* feat(server)!: count entities on usage totals, and rename the module's misleading vocabulary (#1217) ([d7a2c08](https://github.com/ttoss/soat/commit/d7a2c08af18ee9c691f5103cefb8b0e7054de6b8)), closes [#1217](https://github.com/ttoss/soat/issues/1217) [#1216](https://github.com/ttoss/soat/issues/1216)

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

**Note:** Version bump only for package @soat/postgresdb

## [0.38.1](https://github.com/ttoss/soat/compare/v0.38.0...v0.38.1) (2026-09-06)

**Note:** Version bump only for package @soat/postgresdb

# [0.38.0](https://github.com/ttoss/soat/compare/v0.37.1...v0.38.0) (2026-09-05)

**Note:** Version bump only for package @soat/postgresdb

## [0.37.1](https://github.com/ttoss/soat/compare/v0.37.0...v0.37.1) (2026-09-03)

**Note:** Version bump only for package @soat/postgresdb

# [0.37.0](https://github.com/ttoss/soat/compare/v0.36.0...v0.37.0) (2026-09-03)

### Bug Fixes

* **orchestrations:** bound loop / sub_orchestration nesting depth ([#1197](https://github.com/ttoss/soat/issues/1197)) ([d222f14](https://github.com/ttoss/soat/commit/d222f147d9da56844a09a899372fc2eb3d21b566))
* **server:** defer replace-cleanup until dependents are re-pointed, and report a leak ([#1195](https://github.com/ttoss/soat/issues/1195)) ([35552f0](https://github.com/ttoss/soat/commit/35552f025dcde4a9e709aad95aabadefaa778c78)), closes [#1194](https://github.com/ttoss/soat/issues/1194) [#1193](https://github.com/ttoss/soat/issues/1193)

# [0.36.0](https://github.com/ttoss/soat/compare/v0.35.0...v0.36.0) (2026-09-02)

**Note:** Version bump only for package @soat/postgresdb

# [0.35.0](https://github.com/ttoss/soat/compare/v0.34.0...v0.35.0) (2026-09-02)

**Note:** Version bump only for package @soat/postgresdb

# [0.34.0](https://github.com/ttoss/soat/compare/v0.33.1...v0.34.0) (2026-09-01)

* feat(server)!: refuse an unenforceable cost cap, and give a project its own chain budget (#1176) ([bd853d8](https://github.com/ttoss/soat/commit/bd853d8a0757e68871ce018accbf759130feb521)), closes [#1176](https://github.com/ttoss/soat/issues/1176) [#1164](https://github.com/ttoss/soat/issues/1164) [#811](https://github.com/ttoss/soat/issues/811) [#1167](https://github.com/ttoss/soat/issues/1167)

### Bug Fixes

* **server:** terminate an unattended expiry, and make stop_conditions actually stop the loop ([#1167](https://github.com/ttoss/soat/issues/1167)) ([e2f1c3b](https://github.com/ttoss/soat/commit/e2f1c3bd0757b87dd35de03766b9a3585579f78e)), closes [#811](https://github.com/ttoss/soat/issues/811)

### Features

* **server:** key the continuation budget on an identity nothing else rewrites ([#1162](https://github.com/ttoss/soat/issues/1162)) ([5aad198](https://github.com/ttoss/soat/commit/5aad1982fcb0ce8ae43b767410bd6c978feef596))
* **server:** let an eval run carry a tool_context ([#1182](https://github.com/ttoss/soat/issues/1182)) ([fed3396](https://github.com/ttoss/soat/commit/fed33962f0fd1b58b5f946a3ceadaa11bafe2f33)), closes [#1150](https://github.com/ttoss/soat/issues/1150)
* **server:** make the continuation chain a record, and let an agent bound it ([#1168](https://github.com/ttoss/soat/issues/1168)) ([611a67c](https://github.com/ttoss/soat/commit/611a67c342662102420395ff76fc3572bd969d46)), closes [#1161](https://github.com/ttoss/soat/issues/1161) [#1165](https://github.com/ttoss/soat/issues/1165) [#1165](https://github.com/ttoss/soat/issues/1165) [#1161](https://github.com/ttoss/soat/issues/1161)

### BREAKING CHANGES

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

## [0.33.1](https://github.com/ttoss/soat/compare/v0.33.0...v0.33.1) (2026-08-29)

**Note:** Version bump only for package @soat/postgresdb

# [0.33.0](https://github.com/ttoss/soat/compare/v0.32.0...v0.33.0) (2026-08-26)

### Features

* **server:** make a run's usage cover what it delegated, and attribute nested runs ([#1144](https://github.com/ttoss/soat/issues/1144)) ([9266a0c](https://github.com/ttoss/soat/commit/9266a0c865df6ad63b4ee3b158911960097981b7)), closes [#1135](https://github.com/ttoss/soat/issues/1135) [#1135](https://github.com/ttoss/soat/issues/1135)

### BREAKING CHANGES

* **server:** `usage` on an orchestration run now includes every nested run
  it started, at any depth; it previously covered the run's own nodes only. The
  previous meaning is available as `usage_own`, which is equal to `usage` for a
  run with no children. Callers summing `usage` over a list of runs must pass
  `nested=false` to avoid counting a child twice.

# [0.32.0](https://github.com/ttoss/soat/compare/v0.31.0...v0.32.0) (2026-08-26)

**Note:** Version bump only for package @soat/postgresdb

# [0.31.0](https://github.com/ttoss/soat/compare/v0.30.1...v0.31.0) (2026-08-25)

### Features

* **server:** let a caller label a run, an eval run and a task with metadata ([#1129](https://github.com/ttoss/soat/issues/1129)) ([3fa7b88](https://github.com/ttoss/soat/commit/3fa7b88e9a2e9548de476c486b042227057ac18f)), closes [TriangulosTecnologia/naturali.ai#342](https://github.com/TriangulosTecnologia/naturali.ai/issues/342) [#342](https://github.com/ttoss/soat/issues/342)
* **triggers:** add an event trigger type ([#1133](https://github.com/ttoss/soat/issues/1133)) ([5abf1ab](https://github.com/ttoss/soat/commit/5abf1abaf192953cea3e98705dceb8af8b372096))

## [0.30.1](https://github.com/ttoss/soat/compare/v0.30.0...v0.30.1) (2026-08-25)

**Note:** Version bump only for package @soat/postgresdb

# [0.30.0](https://github.com/ttoss/soat/compare/v0.29.5...v0.30.0) (2026-08-24)

### Features

* **server:** reach an agent node's generation from an orchestration run ([#1123](https://github.com/ttoss/soat/issues/1123)) ([a4121a2](https://github.com/ttoss/soat/commit/a4121a25f02e21776c493ceab25daa9d0f95c50f))

## [0.29.5](https://github.com/ttoss/soat/compare/v0.29.4...v0.29.5) (2026-08-24)

**Note:** Version bump only for package @soat/postgresdb

## [0.29.4](https://github.com/ttoss/soat/compare/v0.29.3...v0.29.4) (2026-08-24)

**Note:** Version bump only for package @soat/postgresdb

## [0.29.3](https://github.com/ttoss/soat/compare/v0.29.2...v0.29.3) (2026-08-24)

**Note:** Version bump only for package @soat/postgresdb

## [0.29.2](https://github.com/ttoss/soat/compare/v0.29.1...v0.29.2) (2026-08-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.29.1](https://github.com/ttoss/soat/compare/v0.29.0...v0.29.1) (2026-08-23)

**Note:** Version bump only for package @soat/postgresdb

# [0.29.0](https://github.com/ttoss/soat/compare/v0.28.0...v0.29.0) (2026-08-23)

**Note:** Version bump only for package @soat/postgresdb

# [0.28.0](https://github.com/ttoss/soat/compare/v0.27.0...v0.28.0) (2026-08-21)

**Note:** Version bump only for package @soat/postgresdb

# [0.27.0](https://github.com/ttoss/soat/compare/v0.26.0...v0.27.0) (2026-08-20)

**Note:** Version bump only for package @soat/postgresdb

# [0.26.0](https://github.com/ttoss/soat/compare/v0.25.1...v0.26.0) (2026-08-19)

**Note:** Version bump only for package @soat/postgresdb

## [0.25.1](https://github.com/ttoss/soat/compare/v0.25.0...v0.25.1) (2026-08-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.25.0](https://github.com/ttoss/soat/compare/v0.24.0...v0.25.0) (2026-08-17)

**Note:** Version bump only for package @soat/postgresdb

# [0.24.0](https://github.com/ttoss/soat/compare/v0.23.0...v0.24.0) (2026-08-16)

### Bug Fixes

* **formations:** a failed deploy explains itself on the response ([#1028](https://github.com/ttoss/soat/issues/1028)) ([#1031](https://github.com/ttoss/soat/issues/1031)) ([50e20a2](https://github.com/ttoss/soat/commit/50e20a2773d790f513068053f85fc131372f4f85))
* **traces:** keep every generation's steps when a trace_id is reused ([#1027](https://github.com/ttoss/soat/issues/1027)) ([523d9f9](https://github.com/ttoss/soat/commit/523d9f99654e4f25ed0bcd81ff1d8329fd6e2028)), closes [#1024](https://github.com/ttoss/soat/issues/1024) [#1024](https://github.com/ttoss/soat/issues/1024) [pre-#1024](https://github.com/pre-/issues/1024)

### Features

* **memories:** entry provenance and temporal invalidation schema (RC-1, RC-2) ([#1025](https://github.com/ttoss/soat/issues/1025)) ([561efeb](https://github.com/ttoss/soat/commit/561efeb53d68e600f942ffbbbc5522b871be2b0a))
* **sessions:** fork a session from any point in its history ([#1023](https://github.com/ttoss/soat/issues/1023)) ([#1035](https://github.com/ttoss/soat/issues/1035)) ([cf234bb](https://github.com/ttoss/soat/commit/cf234bb87628ea308a318c82d5ab1d9fc93e40f2))
* **webhooks:** durable delivery outbox, redelivery, and timestamped signature ([#1052](https://github.com/ttoss/soat/issues/1052)) ([c7ce377](https://github.com/ttoss/soat/commit/c7ce377fd11cc383a51677c3c9b56342d3208ef0)), closes [#1037](https://github.com/ttoss/soat/issues/1037)
* **workflows:** add a `tool` on_enter dispatch kind ([#1053](https://github.com/ttoss/soat/issues/1053)) ([42f943f](https://github.com/ttoss/soat/commit/42f943f2167ca8dc2157fbb2d50b02821fbaaef8)), closes [#792](https://github.com/ttoss/soat/issues/792) [#1039](https://github.com/ttoss/soat/issues/1039)

# [0.23.0](https://github.com/ttoss/soat/compare/v0.22.1...v0.23.0) (2026-08-14)

### Features

* **evaluations:** curate dataset items from completed generations ([#1012](https://github.com/ttoss/soat/issues/1012)) ([8faac15](https://github.com/ttoss/soat/commit/8faac1507fb50f6d7f8945e85c930c6277e2ae7e)), closes [#1003](https://github.com/ttoss/soat/issues/1003)

## [0.22.1](https://github.com/ttoss/soat/compare/v0.22.0...v0.22.1) (2026-08-13)

**Note:** Version bump only for package @soat/postgresdb

# [0.22.0](https://github.com/ttoss/soat/compare/v0.21.0...v0.22.0) (2026-08-13)

**Note:** Version bump only for package @soat/postgresdb

# [0.21.0](https://github.com/ttoss/soat/compare/v0.20.5...v0.21.0) (2026-08-13)

* feat(discussions)!: remove the discussions module (#973) ([c2d9b02](https://github.com/ttoss/soat/commit/c2d9b02c9c9b9476359340ccb7423f4374bf7db4)), closes [#973](https://github.com/ttoss/soat/issues/973)

### Features

* **agents:** gate canary promotion on a passing eval run (Phase 3) ([#968](https://github.com/ttoss/soat/issues/968)) ([30df86f](https://github.com/ttoss/soat/commit/30df86f97e9b030d9fee2cef71f2e530defb28ba))
* **evaluations:** datasets, evals, and synchronous scored runs (Phase 1) ([#964](https://github.com/ttoss/soat/issues/964)) ([0c25434](https://github.com/ttoss/soat/commit/0c25434b61464c1ad6b734a60f1b9f5d66fde6d3))
* **evaluations:** LLM judge, queued runs, baseline deltas, and lifecycle webhooks (Phase 2) ([#966](https://github.com/ttoss/soat/issues/966)) ([7b5c06b](https://github.com/ttoss/soat/commit/7b5c06b75ecf4555705f290435a54a946d9edee6))
* **evaluations:** scheduled eval runs and evaluation formation resources (Phase 3) ([#969](https://github.com/ttoss/soat/issues/969)) ([3a2a18e](https://github.com/ttoss/soat/commit/3a2a18e3cc8f5202ebf2c0958f8faa1f3819a620))

### BREAKING CHANGES

* the /api/v1/discussions endpoints, their MCP tools and
  SDK/CLI operations, the `discussion` formation resource type, and the
  `discussions:*` permissions are removed. The 409 AI_PROVIDER_HAS_DEPENDENTS
  meta no longer carries discussionCount, discussionIds, or
  discussionParticipantCount. search-knowledge no longer excludes documents
  under /discussions/ by default, so legacy transcripts in an existing
  install become ordinary, searchable project documents within their own
  project until deleted.

## [0.20.5](https://github.com/ttoss/soat/compare/v0.20.4...v0.20.5) (2026-08-12)

**Note:** Version bump only for package @soat/postgresdb

## [0.20.4](https://github.com/ttoss/soat/compare/v0.20.3...v0.20.4) (2026-08-12)

**Note:** Version bump only for package @soat/postgresdb

## [0.20.3](https://github.com/ttoss/soat/compare/v0.20.2...v0.20.3) (2026-08-11)

### Features

* **server:** add a per-tool context_keys allowlist ([#949](https://github.com/ttoss/soat/issues/949)) ([fdfc095](https://github.com/ttoss/soat/commit/fdfc0953170120bff6ac2594edb4f523b376d167))
* **server:** carry tool_context on orchestration runs ([#946](https://github.com/ttoss/soat/issues/946)) ([8a38e95](https://github.com/ttoss/soat/commit/8a38e95eec5bc8295cb14887e92f4f48dbfb4bc6)), closes [#945](https://github.com/ttoss/soat/issues/945)
* **server:** carry tool_context through task automation dispatches ([#951](https://github.com/ttoss/soat/issues/951)) ([3c4f6a9](https://github.com/ttoss/soat/commit/3c4f6a994116f90ee245ef80fcac0a6198f196e7)), closes [850/#851](https://github.com/ttoss/soat/issues/851) [#950](https://github.com/ttoss/soat/issues/950) [786/#887](https://github.com/ttoss/soat/issues/887)

## [0.20.2](https://github.com/ttoss/soat/compare/v0.20.1...v0.20.2) (2026-08-10)

**Note:** Version bump only for package @soat/postgresdb

## [0.20.1](https://github.com/ttoss/soat/compare/v0.20.0...v0.20.1) (2026-08-09)

### Bug Fixes

* **workflows:** bound the composed workflow↔dispatch cycle ([#899](https://github.com/ttoss/soat/issues/899)) ([ea73a54](https://github.com/ttoss/soat/commit/ea73a54cdc5a02acd822c34fb8b757bfcced29a2)), closes [#885](https://github.com/ttoss/soat/issues/885)

# [0.20.0](https://github.com/ttoss/soat/compare/v0.19.2...v0.20.0) (2026-08-08)

### Bug Fixes

* **orchestrations:** pin a run to the graph it started on ([#892](https://github.com/ttoss/soat/issues/892)) ([cecda04](https://github.com/ttoss/soat/commit/cecda049071c52b91f9994f5563dc8084a34d369)), closes [#880](https://github.com/ttoss/soat/issues/880) [#883](https://github.com/ttoss/soat/issues/883) [#877](https://github.com/ttoss/soat/issues/877) [#872](https://github.com/ttoss/soat/issues/872)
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

**Note:** Version bump only for package @soat/postgresdb

## [0.19.1](https://github.com/ttoss/soat/compare/v0.19.0...v0.19.1) (2026-08-07)

**Note:** Version bump only for package @soat/postgresdb

# [0.19.0](https://github.com/ttoss/soat/compare/v0.18.6...v0.19.0) (2026-08-06)

### Bug Fixes

* **discussions:** type DiscussionRun attribution instead of a free-form bag ([#858](https://github.com/ttoss/soat/issues/858)) ([#862](https://github.com/ttoss/soat/issues/862)) ([6d6fdaf](https://github.com/ttoss/soat/commit/6d6fdafc6f3cd1ca5389e2f7983b733689227f99)), closes [#842](https://github.com/ttoss/soat/issues/842) [#807](https://github.com/ttoss/soat/issues/807) [#856](https://github.com/ttoss/soat/issues/856)

### Features

* **traces,projects,agents:** content retention sweep and zero-retention mode ([#864](https://github.com/ttoss/soat/issues/864)) ([a51fae9](https://github.com/ttoss/soat/commit/a51fae9c413f2fac2df0b14a7af4c38b2affb4ab)), closes [#837](https://github.com/ttoss/soat/issues/837) [#838](https://github.com/ttoss/soat/issues/838) [#839](https://github.com/ttoss/soat/issues/839) [#836](https://github.com/ttoss/soat/issues/836) [#837](https://github.com/ttoss/soat/issues/837) [#838](https://github.com/ttoss/soat/issues/838) [861/#863](https://github.com/ttoss/soat/issues/863)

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

* **conversations:** move server-recorded tool-call chain out of caller-writable metadata ([#844](https://github.com/ttoss/soat/issues/844)) ([#849](https://github.com/ttoss/soat/issues/849)) ([2c6cd29](https://github.com/ttoss/soat/commit/2c6cd29cc63ffbe540d8fbc54f51872b2f589247)), closes [#842](https://github.com/ttoss/soat/issues/842)
* **documents:** promote server-owned ingestion state out of caller-writable metadata ([#845](https://github.com/ttoss/soat/issues/845)) ([#854](https://github.com/ttoss/soat/issues/854)) ([5907882](https://github.com/ttoss/soat/commit/590788273b03cd31d5b836dbcacfe3a7b1e1082f)), closes [#842](https://github.com/ttoss/soat/issues/842)

### Features

* **ai-providers:** add google vertex ai as an llm provider ([#832](https://github.com/ttoss/soat/issues/832)) ([155c2e7](https://github.com/ttoss/soat/commit/155c2e7d23fe32bfd6a7404abd3582b731e96595))
* **traces,generations:** content purge endpoints — delete content, preserve the skeleton ([#847](https://github.com/ttoss/soat/issues/847)) ([d5bfdfa](https://github.com/ttoss/soat/commit/d5bfdfa2f933a45e698df1fad43f5ba2bcc67cd4)), closes [#836](https://github.com/ttoss/soat/issues/836) [#842](https://github.com/ttoss/soat/issues/842)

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

**Note:** Version bump only for package @soat/postgresdb

## [0.18.4](https://127.0.0.1/41729/git/ttoss/compare/v0.18.3...v0.18.4) (2026-08-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.18.3](https://127.0.0.1/41729/git/ttoss/compare/v0.18.2...v0.18.3) (2026-08-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.18.2](https://127.0.0.1/41729/git/ttoss/compare/v0.18.1...v0.18.2) (2026-08-01)

### Features

* **agents:** version snapshots and staged rollout (PRD Phases 1-2) ([#796](https://127.0.0.1/41729/git/ttoss/issues/796)) ([037d597](https://127.0.0.1/41729/git/ttoss/commits/037d597518ee2b8a43b5037578757b43749cde64))

## [0.18.1](https://127.0.0.1/41729/git/ttoss/compare/v0.18.0...v0.18.1) (2026-07-31)

**Note:** Version bump only for package @soat/postgresdb

# [0.18.0](https://127.0.0.1/41729/git/ttoss/compare/v0.17.5...v0.18.0) (2026-07-30)

### Bug Fixes

* **postgresdb:** stop the mechanisms that produce bad indexes ([#780](https://127.0.0.1/41729/git/ttoss/issues/780)) ([f696c89](https://127.0.0.1/41729/git/ttoss/commits/f696c8917ea6f32aa98cf23e0b45d6a9a734151a)), closes [#508](https://127.0.0.1/41729/git/ttoss/issues/508) [#561](https://127.0.0.1/41729/git/ttoss/issues/561) [#561](https://127.0.0.1/41729/git/ttoss/issues/561) [#710](https://127.0.0.1/41729/git/ttoss/issues/710)

### Features

* **model-routes:** ordered provider failover for completions (model-routing PRD phases 1–2) ([#782](https://127.0.0.1/41729/git/ttoss/issues/782)) ([70cb5b3](https://127.0.0.1/41729/git/ttoss/commits/70cb5b3c33d6cb3d0d469a99856fd4c56f5dccfe))
* **model-routes:** project default route and remaining consumers (model-routing PRD phase 3) ([#785](https://127.0.0.1/41729/git/ttoss/issues/785)) ([db003bd](https://127.0.0.1/41729/git/ttoss/commits/db003bd888b7f143c85dd8e404f5eeb2423d9ef0))
* **workflows:** rename TaskTransition actor_* to principal_* ([#787](https://127.0.0.1/41729/git/ttoss/issues/787)) ([e6457da](https://127.0.0.1/41729/git/ttoss/commits/e6457da849314992a17a49ec18f628c548aa3d75))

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

## [0.17.5](https://127.0.0.1/41729/git/ttoss/compare/v0.17.4...v0.17.5) (2026-07-30)

**Note:** Version bump only for package @soat/postgresdb

## [0.17.4](https://127.0.0.1/41729/git/ttoss/compare/v0.17.3...v0.17.4) (2026-07-29)

**Note:** Version bump only for package @soat/postgresdb

## [0.17.3](https://127.0.0.1/41729/git/ttoss/compare/v0.17.1...v0.17.3) (2026-07-28)

* refactor!: rename orchestration run_id to orchestration_run_id (#763) ([74b5171](https://127.0.0.1/41729/git/ttoss/commits/74b51711c725af1a959feb13d985924b56622cd2)), closes [#763](https://127.0.0.1/41729/git/ttoss/issues/763)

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

## [0.17.2](https://127.0.0.1/41729/git/ttoss/compare/v0.17.1...v0.17.2) (2026-07-28)

* refactor!: rename orchestration run_id to orchestration_run_id (#763) ([74b5171](https://127.0.0.1/41729/git/ttoss/commits/74b51711c725af1a959feb13d985924b56622cd2)), closes [#763](https://127.0.0.1/41729/git/ttoss/issues/763)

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

## [0.17.1](https://127.0.0.1/41729/git/ttoss/compare/v0.17.0...v0.17.1) (2026-07-28)

### Features

* **activity:** ship the G3 Phase 4 activity feed ([#755](https://127.0.0.1/41729/git/ttoss/issues/755)) ([35f2c4c](https://127.0.0.1/41729/git/ttoss/commits/35f2c4c8742d0a3fad86771f80dee5a4ddb74d20))

# [0.17.0](https://127.0.0.1/41729/git/ttoss/compare/v0.16.3...v0.17.0) (2026-07-27)

**Note:** Version bump only for package @soat/postgresdb

## [0.16.3](https://127.0.0.1/41729/git/ttoss/compare/v0.16.2...v0.16.3) (2026-07-26)

**Note:** Version bump only for package @soat/postgresdb

## [0.16.2](https://127.0.0.1/41729/git/ttoss/compare/v0.16.1...v0.16.2) (2026-07-26)

### Bug Fixes

* **postgresdb:** declare unique constraints as named indexes ([#710](https://127.0.0.1/41729/git/ttoss/issues/710)) ([7a7c405](https://127.0.0.1/41729/git/ttoss/commits/7a7c40595fbe33f5aa7307a438d89a15047fabc2))

### Features

* **quotas:** add actor scope for per-end-user token and cost caps ([#702](https://127.0.0.1/41729/git/ttoss/issues/702)) ([2c41429](https://127.0.0.1/41729/git/ttoss/commits/2c4142998d1ace53b04043a4851b997fc133afdf)), closes [#699](https://127.0.0.1/41729/git/ttoss/issues/699)
* **usage:** attribute usage events to the end-user actor and session ([#699](https://127.0.0.1/41729/git/ttoss/issues/699)) ([06636cc](https://127.0.0.1/41729/git/ttoss/commits/06636cc3f90facb7cb85b43eba98a15386493cee)), closes [#482](https://127.0.0.1/41729/git/ttoss/issues/482) [#484](https://127.0.0.1/41729/git/ttoss/issues/484)

## [0.16.1](https://127.0.0.1/41729/git/ttoss/compare/v0.16.0...v0.16.1) (2026-07-25)

### Bug Fixes

* **quotas:** re-arm the breach fire guard on limit change, and surface unenforceable cost caps ([#696](https://127.0.0.1/41729/git/ttoss/issues/696)) ([b4d3886](https://127.0.0.1/41729/git/ttoss/commits/b4d3886b624314bbd2dc6598f0428ce88b790390)), closes [#692](https://127.0.0.1/41729/git/ttoss/issues/692) [#694](https://127.0.0.1/41729/git/ttoss/issues/694)

# [0.16.0](https://127.0.0.1/41729/git/ttoss/compare/v0.15.14...v0.16.0) (2026-07-25)

### Features

* **audit-log:** read-auditing flag, audit.entry_created webhook, NDJSON export (P3) ([#685](https://127.0.0.1/41729/git/ttoss/issues/685)) ([2a105ce](https://127.0.0.1/41729/git/ttoss/commits/2a105ce1482c06f9f863701f774129f1388640df))
* **quotas:** persist monitor-mode breach as a system audit entry ([#679](https://127.0.0.1/41729/git/ttoss/issues/679)) ([47ce5bf](https://127.0.0.1/41729/git/ttoss/commits/47ce5bfc01f90570b7a494760d850663943fd190))

## [0.15.14](https://127.0.0.1/41729/git/ttoss/compare/v0.15.13...v0.15.14) (2026-07-24)

* feat(approvals)!: remove knowledge packages (G7); defer learned rules (G6) into an approvals recurrence view (#672) ([9ae83d9](https://127.0.0.1/41729/git/ttoss/commits/9ae83d94f041c2eb1c4fd078b3b03b9dfc0013f0)), closes [#672](https://127.0.0.1/41729/git/ttoss/issues/672)

### Features

* **approvals:** thread previous_item_id on re-proposals after rejection ([#671](https://127.0.0.1/41729/git/ttoss/issues/671)) ([59ed4dc](https://127.0.0.1/41729/git/ttoss/commits/59ed4dc8b1d2f6c1f1f4da253af379eac9d421b2))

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

## [0.15.13](https://127.0.0.1/41729/git/ttoss/compare/v0.15.12...v0.15.13) (2026-07-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.15.12](https://127.0.0.1/41729/git/ttoss/compare/v0.15.11...v0.15.12) (2026-07-22)

### Features

* **audit-log:** Phase 1 — request id, append-only table, write hook, read API, retention ([#641](https://127.0.0.1/41729/git/ttoss/issues/641)) ([4a16724](https://127.0.0.1/41729/git/ttoss/commits/4a16724f8be66998d618760eea484882d2eb3746))
* **exceptions:** G3 Phase 3 — first-class exception queue ([#648](https://127.0.0.1/41729/git/ttoss/issues/648)) ([5b5871c](https://127.0.0.1/41729/git/ttoss/commits/5b5871c38dabf8b15dba9199df6b1164a20cbc58))
* **orchestrations:** concurrency limits (per project + global) ([#642](https://127.0.0.1/41729/git/ttoss/issues/642)) ([e8c0b88](https://127.0.0.1/41729/git/ttoss/commits/e8c0b88425c6f1b9401fa18dc0293c7b120bf23a))
* **orchestrations:** queue-backed durable execution + idempotency keys (P1) ([#628](https://127.0.0.1/41729/git/ttoss/issues/628)) ([4b265ea](https://127.0.0.1/41729/git/ttoss/commits/4b265ea9da9df39c309e0130428fddff4bceff5e))
* **quotas:** Phase 1 — requests quotas, CRUD, and 429 middleware ([#631](https://127.0.0.1/41729/git/ttoss/issues/631)) ([6c66445](https://127.0.0.1/41729/git/ttoss/commits/6c664457bd3d49bbb7407f70738370fd0c0e0856))

## [0.15.11](https://127.0.0.1/41729/git/ttoss/compare/v0.15.10...v0.15.11) (2026-07-20)

### Features

* **guardrails:** action-class evaluation engine + guardrail_ids attach layer (task 2.2) ([#620](https://127.0.0.1/41729/git/ttoss/issues/620)) ([13d50e2](https://127.0.0.1/41729/git/ttoss/commits/13d50e20f3cf19651fb796eb773fda2720996648))
* **guardrails:** action-class guardrails — M2 contract + resource (task 2.1) ([#582](https://127.0.0.1/41729/git/ttoss/issues/582)) ([6e7b99b](https://127.0.0.1/41729/git/ttoss/commits/6e7b99b1847f0bf6739445bb20505fbac6894831))
* **guardrails:** remove per-binding approval_policy (task 2.8, breaking) ([#623](https://127.0.0.1/41729/git/ttoss/issues/623)) ([8a3152e](https://127.0.0.1/41729/git/ttoss/commits/8a3152ea6e6de05aceb4ac8b8a96c0ea3faa893c))
* **guardrails:** wire the evaluation engine into tool-dispatch + audit record + dry-run (tasks 2.3/2.6/2.9) ([#621](https://127.0.0.1/41729/git/ttoss/issues/621)) ([aafabcb](https://127.0.0.1/41729/git/ttoss/commits/aafabcbb522da5666bf6f25c37f140609fafb654)), closes [#620](https://127.0.0.1/41729/git/ttoss/issues/620)

### BREAKING CHANGES

* **guardrails:** the per-binding `approval_policy` on agent tool_bindings
  has been removed. Attach a guardrail instead (a `{ "class": "C" }`
  guardrail on the tool reproduces a `require_approval` binding).
  Guardrails are the sole tool-call gating mechanism.

## [0.15.10](https://127.0.0.1/41729/git/ttoss/compare/v0.15.9...v0.15.10) (2026-07-19)

### Bug Fixes

* **workflows,tasks,users,mcp,cli:** resolve issues [#604](https://127.0.0.1/41729/git/ttoss/issues/604)–[#611](https://127.0.0.1/41729/git/ttoss/issues/611) ([#613](https://127.0.0.1/41729/git/ttoss/issues/613)) ([ab951df](https://127.0.0.1/41729/git/ttoss/commits/ab951df309525cf2e266d82e667b7418e5fc02a3)), closes [#605](https://127.0.0.1/41729/git/ttoss/issues/605) [#606](https://127.0.0.1/41729/git/ttoss/issues/606) [#607](https://127.0.0.1/41729/git/ttoss/issues/607) [#608](https://127.0.0.1/41729/git/ttoss/issues/608) [#609](https://127.0.0.1/41729/git/ttoss/issues/609) [#610](https://127.0.0.1/41729/git/ttoss/issues/610)

### Features

* **workflows:** Phase 3 — approval-gated transitions and stall/SLA sweeper ([#612](https://127.0.0.1/41729/git/ttoss/issues/612)) ([2265e3b](https://127.0.0.1/41729/git/ttoss/commits/2265e3bfc87bde66bb85d03a3189ce6f4d2e77cf)), closes [#591](https://127.0.0.1/41729/git/ttoss/issues/591)

## [0.15.9](https://127.0.0.1/41729/git/ttoss/compare/v0.15.8...v0.15.9) (2026-07-18)

**Note:** Version bump only for package @soat/postgresdb

## [0.15.8](https://127.0.0.1/41729/git/ttoss/compare/v0.15.7...v0.15.8) (2026-07-18)

### Features

* **workflows,tasks:** stateful work-item module (workflows PRD, Phases 1–2) ([#583](https://127.0.0.1/41729/git/ttoss/issues/583)) ([4582786](https://127.0.0.1/41729/git/ttoss/commits/45827865bf3a5141c4401ddc638585ccfe37518a))

## [0.15.7](https://127.0.0.1/41729/git/ttoss/compare/v0.15.6...v0.15.7) (2026-07-18)

### Features

* **agents,approvals:** tool-call approval interception on every surface (Milestone 1) ([#581](https://127.0.0.1/41729/git/ttoss/issues/581)) ([da69b2e](https://127.0.0.1/41729/git/ttoss/commits/da69b2e0271e441b9bd4b3d13f7fa0f7ffe1c4c9)), closes [#2](https://127.0.0.1/41729/git/ttoss/issues/2)
* **api-keys:** support unscoped API keys (optional project_id) ([#584](https://127.0.0.1/41729/git/ttoss/issues/584)) ([00360c2](https://127.0.0.1/41729/git/ttoss/commits/00360c2725e35e2c4b00a0f2f965c04bdc234a05))

## [0.15.6](https://127.0.0.1/41729/git/ttoss/compare/v0.15.5...v0.15.6) (2026-07-17)

### Bug Fixes

* **formations:** resolve sub/param/ref in top-level template metadata ([#578](https://127.0.0.1/41729/git/ttoss/issues/578)) ([842e496](https://127.0.0.1/41729/git/ttoss/commits/842e496e257159d9ae84051a8c33f3b761f0581e))

## [0.15.5](https://127.0.0.1/41729/git/ttoss/compare/v0.15.4...v0.15.5) (2026-07-17)

### Bug Fixes

* **formations:** persist document chunk config so plans converge (F-13) ([#570](https://127.0.0.1/41729/git/ttoss/issues/570)) ([9549e21](https://127.0.0.1/41729/git/ttoss/commits/9549e2113b84042f31284ea1f3b6d4df41018502))

### Features

* **memories:** per-entry tags/metadata and entry-granularity tag filtering ([#571](https://127.0.0.1/41729/git/ttoss/issues/571)) ([0955ebc](https://127.0.0.1/41729/git/ttoss/commits/0955ebc819175d9002baa8fb4d456f0463f8eae5))

## [0.15.4](https://127.0.0.1/41729/git/ttoss/compare/v0.15.3...v0.15.4) (2026-07-16)

### Features

* **usage:** per-run cost — run/node attribution, run receipt, run roll-up (Milestone 1) ([#562](https://127.0.0.1/41729/git/ttoss/issues/562)) ([7273bfb](https://127.0.0.1/41729/git/ttoss/commits/7273bfbbcb0bb65f638f4eaf2d916f502a58fdeb))
* **usage:** usage thresholds + threshold-crossed webhook (Milestone 3.2/3.3) ([#565](https://127.0.0.1/41729/git/ttoss/issues/565)) ([d04d3d8](https://127.0.0.1/41729/git/ttoss/commits/d04d3d8ed24980316e250dcae9f83585580cf0e9))

## [0.15.3](https://127.0.0.1/41729/git/ttoss/compare/v0.15.2...v0.15.3) (2026-07-16)

### Bug Fixes

* **server:** bound boot schema-sync advisory-lock wait ([#549](https://127.0.0.1/41729/git/ttoss/issues/549)) ([978a27c](https://127.0.0.1/41729/git/ttoss/commits/978a27c5f6f04a42016089a9c04998ee898e8217))

## [0.15.2](https://127.0.0.1/41729/git/ttoss/compare/v0.15.1...v0.15.2) (2026-07-15)

### Features

* **server:** serialize boot-time schema sync with a Postgres advisory lock ([#544](https://127.0.0.1/41729/git/ttoss/issues/544)) ([d59bba7](https://127.0.0.1/41729/git/ttoss/commits/d59bba73b9ef7327360201b05b5383fce7b01334))

## [0.15.1](https://127.0.0.1/41729/git/ttoss/compare/v0.15.0...v0.15.1) (2026-07-15)

**Note:** Version bump only for package @soat/postgresdb

# [0.15.0](https://127.0.0.1/41729/git/ttoss/compare/v0.14.12...v0.15.0) (2026-07-14)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.12](https://127.0.0.1/41729/git/ttoss/compare/v0.14.11...v0.14.12) (2026-07-14)

### Features

* **tools:** scope mcp tools with a denied_actions denylist ([#533](https://127.0.0.1/41729/git/ttoss/issues/533)) ([838bab1](https://127.0.0.1/41729/git/ttoss/commits/838bab1dee653aa32e72c8203e1290609f47e8ef)), closes [#521](https://127.0.0.1/41729/git/ttoss/issues/521)

## [0.14.11](https://127.0.0.1/41729/git/ttoss/compare/v0.14.10...v0.14.11) (2026-07-14)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.10](https://127.0.0.1/41729/git/ttoss/compare/v0.14.9...v0.14.10) (2026-07-12)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.9](https://github.com/ttoss/soat/compare/v0.14.8...v0.14.9) (2026-07-12)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.8](https://github.com/ttoss/soat/compare/v0.14.7...v0.14.8) (2026-07-11)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.7](https://github.com/ttoss/soat/compare/v0.14.6...v0.14.7) (2026-07-10)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.6](https://github.com/ttoss/soat/compare/v0.14.5...v0.14.6) (2026-07-10)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.5](https://127.0.0.1/41729/git/ttoss/compare/v0.14.4...v0.14.5) (2026-07-09)

### Bug Fixes

* price_books index name exceeds Postgres's 63-char limit, crashing every reboot ([#508](https://127.0.0.1/41729/git/ttoss/issues/508)) ([6aeb5e2](https://127.0.0.1/41729/git/ttoss/commits/6aeb5e29913220adb73612ebb4470f41a1c1b4fc))

## [0.14.4](https://127.0.0.1/41729/git/ttoss/compare/v0.14.3...v0.14.4) (2026-07-08)

### Features

* **pricing:** project + provider-slug price tier (3-tier pricing) ([#502](https://127.0.0.1/41729/git/ttoss/issues/502)) ([#504](https://127.0.0.1/41729/git/ttoss/issues/504)) ([b427abe](https://127.0.0.1/41729/git/ttoss/commits/b427abe1b84f7478dba510d0c4285970b66e7052))
* **usage:** per-generation billing receipt and price_id link ([#487](https://127.0.0.1/41729/git/ttoss/issues/487)) ([#496](https://127.0.0.1/41729/git/ttoss/issues/496)) ([55a4ee7](https://127.0.0.1/41729/git/ttoss/commits/55a4ee7ea89db7976b28b994ea55e3adaaa1ca21))

## [0.14.3](https://127.0.0.1/41729/git/ttoss/compare/v0.14.2...v0.14.3) (2026-07-08)

### Features

* **usage:** attribute usage meters to trace_id ([#484](https://127.0.0.1/41729/git/ttoss/issues/484)) ([#490](https://127.0.0.1/41729/git/ttoss/issues/490)) ([a46f70d](https://127.0.0.1/41729/git/ttoss/commits/a46f70dcdd2d5e2be2ac60e4769aa9b893b4509b)), closes [#482](https://127.0.0.1/41729/git/ttoss/issues/482)
* **usage:** attribute usage meters to trigger and logical action id ([#485](https://127.0.0.1/41729/git/ttoss/issues/485)) ([#491](https://127.0.0.1/41729/git/ttoss/issues/491)) ([a00b0e5](https://127.0.0.1/41729/git/ttoss/commits/a00b0e593ef3ebff56823c28650157b7f63ca9a7)), closes [#486](https://127.0.0.1/41729/git/ttoss/issues/486) [#482](https://127.0.0.1/41729/git/ttoss/issues/482)
* **usage:** per-generation token metering with reasoning tokens ([#483](https://127.0.0.1/41729/git/ttoss/issues/483)) ([#489](https://127.0.0.1/41729/git/ttoss/issues/489)) ([5c397f5](https://127.0.0.1/41729/git/ttoss/commits/5c397f566d32358daee89462a41883343d842fa2)), closes [#482](https://127.0.0.1/41729/git/ttoss/issues/482)
* **usage:** price book + write-time cost + default prices ([#488](https://127.0.0.1/41729/git/ttoss/issues/488)) ([#493](https://127.0.0.1/41729/git/ttoss/issues/493)) ([3063e64](https://127.0.0.1/41729/git/ttoss/commits/3063e640c454e1f02c5d1c7dd7a2f3307fb36f29)), closes [#482](https://127.0.0.1/41729/git/ttoss/issues/482) [#483](https://127.0.0.1/41729/git/ttoss/issues/483) [#483](https://127.0.0.1/41729/git/ttoss/issues/483) [#484](https://127.0.0.1/41729/git/ttoss/issues/484) [#485](https://127.0.0.1/41729/git/ttoss/issues/485) [#486](https://127.0.0.1/41729/git/ttoss/issues/486) [#482](https://127.0.0.1/41729/git/ttoss/issues/482)

## [0.14.2](https://127.0.0.1/41729/git/ttoss/compare/v0.14.1...v0.14.2) (2026-07-08)

**Note:** Version bump only for package @soat/postgresdb

## [0.14.1](https://127.0.0.1/41729/git/ttoss/compare/v0.14.0...v0.14.1) (2026-07-07)

**Note:** Version bump only for package @soat/postgresdb

# [0.14.0](https://127.0.0.1/41729/git/ttoss/compare/v0.13.20...v0.14.0) (2026-07-05)

### Features

* **orchestrations:** crash recovery for in-flight runs (orphaned-run reaper) ([#415](https://127.0.0.1/41729/git/ttoss/issues/415)) ([c3148b3](https://127.0.0.1/41729/git/ttoss/commits/c3148b322c47c94cdd9e2bdada7ea1a0e6bb77d7)), closes [#407](https://127.0.0.1/41729/git/ttoss/issues/407) [#403](https://127.0.0.1/41729/git/ttoss/issues/403) [#404](https://127.0.0.1/41729/git/ttoss/issues/404) [#404](https://127.0.0.1/41729/git/ttoss/issues/404)
* **orchestrations:** per-node retry policy with backoff (R2.3) ([#416](https://127.0.0.1/41729/git/ttoss/issues/416)) ([22992a8](https://127.0.0.1/41729/git/ttoss/commits/22992a868c4ab3d0fbe10d11af20061c564fa6cd)), closes [#407](https://127.0.0.1/41729/git/ttoss/issues/407) [#403](https://127.0.0.1/41729/git/ttoss/issues/403) [#405](https://127.0.0.1/41729/git/ttoss/issues/405) [#405](https://127.0.0.1/41729/git/ttoss/issues/405)

## [0.13.20](https://127.0.0.1/41729/git/ttoss/compare/v0.13.19...v0.13.20) (2026-07-05)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.19](https://127.0.0.1/41729/git/ttoss/compare/v0.13.18...v0.13.19) (2026-07-04)

### Features

* **agents:** allow inline tool definitions alongside tool_ids ([#387](https://127.0.0.1/41729/git/ttoss/issues/387)) ([8fda25b](https://127.0.0.1/41729/git/ttoss/commits/8fda25b6aee9b51548bf81a331727d161446179f))
* **orchestrations:** durable background run execution ([#374](https://127.0.0.1/41729/git/ttoss/issues/374)) ([96a510d](https://127.0.0.1/41729/git/ttoss/commits/96a510ddb94674726237d62dac8f7c507eb01d11)), closes [#366](https://127.0.0.1/41729/git/ttoss/issues/366)

## [0.13.18](https://127.0.0.1/41729/git/ttoss/compare/v0.13.17...v0.13.18) (2026-07-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.17](https://127.0.0.1/41729/git/ttoss/compare/v0.13.16...v0.13.17) (2026-07-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.16](https://127.0.0.1/41729/git/ttoss/compare/v0.13.15...v0.13.16) (2026-07-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.15](https://127.0.0.1/41729/git/ttoss/compare/v0.13.14...v0.13.15) (2026-07-03)

### Features

* **tools:** add universal output_mapping field to reshape tool results ([#349](https://127.0.0.1/41729/git/ttoss/issues/349)) ([fb93b65](https://127.0.0.1/41729/git/ttoss/commits/fb93b65681fccdf11c22b76ab28ca1c65102101e)), closes [#346](https://127.0.0.1/41729/git/ttoss/issues/346)

## [0.13.14](https://127.0.0.1/41729/git/ttoss/compare/v0.13.13...v0.13.14) (2026-07-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.13](https://127.0.0.1/41729/git/ttoss/compare/v0.13.12...v0.13.13) (2026-07-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.12](https://127.0.0.1/41729/git/ttoss/compare/v0.13.11...v0.13.12) (2026-07-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.11](https://127.0.0.1/41729/git/ttoss/compare/v0.13.10...v0.13.11) (2026-07-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.10](https://127.0.0.1/41729/git/ttoss/compare/v0.13.9...v0.13.10) (2026-07-01)

### Features

* **agents:** add output_schema for structured output generation ([#309](https://127.0.0.1/41729/git/ttoss/issues/309)) ([15c4e53](https://127.0.0.1/41729/git/ttoss/commits/15c4e536fd90305198686bae7327b7812c1a91b5))

## [0.13.9](https://127.0.0.1/41729/git/ttoss/compare/v0.13.8...v0.13.9) (2026-06-29)

### Features

* **iam:** enforce OAuth consent and require single-project API keys ([#298](https://127.0.0.1/41729/git/ttoss/issues/298)) ([4a7090d](https://127.0.0.1/41729/git/ttoss/commits/4a7090d92606acdb1b96acc225bc73f266962669))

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

## [0.13.8](https://127.0.0.1/41729/git/ttoss/compare/v0.13.7...v0.13.8) (2026-06-28)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.7](https://127.0.0.1/41729/git/ttoss/compare/v0.13.6...v0.13.7) (2026-06-27)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.7](https://127.0.0.1/41729/git/ttoss/compare/v0.13.6...v0.13.7) (2026-06-27)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.6](https://127.0.0.1/41729/git/ttoss/compare/v0.13.5...v0.13.6) (2026-06-25)

**Note:** Version bump only for package @soat/postgresdb

## [0.13.5](https://127.0.0.1/41729/git/ttoss/compare/v0.13.4...v0.13.5) (2026-06-25)

### Features

* **files:** add upload token endpoint for large file uploads via MCP ([#269](https://127.0.0.1/41729/git/ttoss/issues/269)) ([e62627c](https://127.0.0.1/41729/git/ttoss/commits/e62627c2409a1d8049f80fdd21fbd02e3ccbe29e))

## [0.13.4](https://127.0.0.1/41729/git/ttoss/compare/v0.13.3...v0.13.4) (2026-06-25)

### Features

* add pipeline tool type for deterministic multi-step tool sequences ([#260](https://127.0.0.1/41729/git/ttoss/issues/260)) ([4a90872](https://127.0.0.1/41729/git/ttoss/commits/4a90872bcd7b073b663155c6a4be60e65d23cdbb))

## [0.13.3](https://127.0.0.1/41729/git/ttoss/compare/v0.13.2...v0.13.3) (2026-06-24)

### Features

* **documents:** async file ingestion with 202 + job status polling ([#250](https://127.0.0.1/41729/git/ttoss/issues/250)) ([9e07595](https://127.0.0.1/41729/git/ttoss/commits/9e075959068ddd277c5db892f3f4defb73a96979))
* **orchestrations:** record skipped node executions on completed runs ([#253](https://127.0.0.1/41729/git/ttoss/issues/253)) ([0a6f9b9](https://127.0.0.1/41729/git/ttoss/commits/0a6f9b9849fa73d90d89c850c01b7e424d7f796e))

## [0.13.2](https://127.0.0.1/41729/git/ttoss/compare/v0.13.1...v0.13.2) (2026-06-24)

### Features

* **documents:** native file ingestion with DocumentChunk model ([#245](https://127.0.0.1/41729/git/ttoss/issues/245)) ([5e9776c](https://127.0.0.1/41729/git/ttoss/commits/5e9776c9c01d456a360b6c5ae595098d87bfcb24))

## [0.13.1](https://127.0.0.1/41729/git/ttoss/compare/v0.13.0...v0.13.1) (2026-06-23)

### Features

* record per-node executions for orchestration runs ([#241](https://127.0.0.1/41729/git/ttoss/issues/241)) ([80cb1d6](https://127.0.0.1/41729/git/ttoss/commits/80cb1d6db9e828f8ff6bea86ae171826ddcfa43a))

# [0.13.0](https://github.com/ttoss/soat/compare/v0.12.5...v0.13.0) (2026-06-23)

### Features

* **oauth:** issue and rotate refresh tokens for MCP sessions ([#239](https://github.com/ttoss/soat/issues/239)) ([5f9d69d](https://github.com/ttoss/soat/commit/5f9d69d472ceb9c7a54db87d718c1e41a8254be7))

## [0.12.5](https://127.0.0.1/44727/git/ttoss/compare/v0.12.4...v0.12.5) (2026-06-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.12.4](https://127.0.0.1/42309/git/ttoss/compare/v0.12.3...v0.12.4) (2026-06-22)

**Note:** Version bump only for package @soat/postgresdb

## [0.12.3](https://127.0.0.1/38839/git/ttoss/compare/v0.12.2...v0.12.3) (2026-06-22)

**Note:** Version bump only for package @soat/postgresdb

## [0.12.2](https://127.0.0.1/34481/git/ttoss/compare/v0.12.0...v0.12.2) (2026-06-21)

**Note:** Version bump only for package @soat/postgresdb

## [0.12.1](https://127.0.0.1/34481/git/ttoss/compare/v0.12.0...v0.12.1) (2026-06-21)

**Note:** Version bump only for package @soat/postgresdb

# [0.12.0](https://127.0.0.1/37599/git/ttoss/compare/v0.11.0...v0.12.0) (2026-06-21)

### Features

* **server:** replace in-memory OAuth stores with Postgres (A1+A2) ([#216](https://127.0.0.1/37599/git/ttoss/issues/216)) ([73544ea](https://127.0.0.1/37599/git/ttoss/commits/73544ea1a0f72d3361d33266f01211e36ebac2c5))

# [0.11.0](https://127.0.0.1/45259/git/ttoss/compare/v0.9.1...v0.11.0) (2026-06-13)

### Features

* **server:** deep-thinking reasoning — PRD reframe + provider-native effort + reflect mode ([#200](https://127.0.0.1/45259/git/ttoss/issues/200)) ([dec6192](https://127.0.0.1/45259/git/ttoss/commits/dec61927979ac72bbce33f3b5c6428fa228a9a56))

# [0.10.0](https://127.0.0.1/37241/git/ttoss/compare/v0.9.1...v0.10.0) (2026-06-13)

### Features

* **server:** deep-thinking reasoning — PRD reframe + provider-native effort + reflect mode ([#200](https://127.0.0.1/37241/git/ttoss/issues/200)) ([dec6192](https://127.0.0.1/37241/git/ttoss/commits/dec61927979ac72bbce33f3b5c6428fa228a9a56))

## [0.9.1](https://127.0.0.1/46713/git/ttoss/compare/v0.9.0...v0.9.1) (2026-06-12)

**Note:** Version bump only for package @soat/postgresdb

# [0.9.0](https://127.0.0.1/40289/git/ttoss/compare/v0.8.2...v0.9.0) (2026-06-11)

**Note:** Version bump only for package @soat/postgresdb

## [0.8.2](https://127.0.0.1/41431/git/ttoss/compare/v0.8.1...v0.8.2) (2026-06-11)

**Note:** Version bump only for package @soat/postgresdb

## [0.8.1](https://127.0.0.1/37303/git/ttoss/compare/v0.8.0...v0.8.1) (2026-06-10)

### Bug Fixes

* expire stale sessions during singleSessionPerActor conflict check ([#185](https://127.0.0.1/37303/git/ttoss/issues/185)) ([1b4dece](https://127.0.0.1/37303/git/ttoss/commits/1b4dece66cf4eb26fe39b1aebe48b8f1e0924fe6))

# 0.8.0 (2026-06-10)

### Bug Fixes

* issue 124 ([#125](https://127.0.0.1/36483/git/ttoss/issues/125)) ([b56320b](https://127.0.0.1/36483/git/ttoss/commits/b56320beddd901748a68fe21eb022821279e1eff))

### Features

* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://127.0.0.1/36483/git/ttoss/issues/137)) ([a72549b](https://127.0.0.1/36483/git/ttoss/commits/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://127.0.0.1/36483/git/ttoss/issues/135)
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://127.0.0.1/36483/git/ttoss/issues/144)) ([b242655](https://127.0.0.1/36483/git/ttoss/commits/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/36483/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/36483/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://127.0.0.1/36483/git/ttoss/issues/133)) ([1c25329](https://127.0.0.1/36483/git/ttoss/commits/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://127.0.0.1/36483/git/ttoss/issues/129) [#132](https://127.0.0.1/36483/git/ttoss/issues/132)
* surface upstream AI provider errors and expose generation records ([#180](https://127.0.0.1/36483/git/ttoss/issues/180)) ([dde9578](https://127.0.0.1/36483/git/ttoss/commits/dde9578eed754cd4858ac45d25117ca13f1bc143))

## 0.7.1 (2026-06-09)

### Features

* agent tool output ([#121](https://127.0.0.1/46205/git/ttoss/issues/121)) ([8bd54eb](https://127.0.0.1/46205/git/ttoss/commits/8bd54eb3a4c5adce111f30f52203b80bd04ca45c))
* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://127.0.0.1/46205/git/ttoss/issues/137)) ([a72549b](https://127.0.0.1/46205/git/ttoss/commits/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://127.0.0.1/46205/git/ttoss/issues/135)
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://127.0.0.1/46205/git/ttoss/issues/144)) ([b242655](https://127.0.0.1/46205/git/ttoss/commits/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/46205/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/46205/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://127.0.0.1/46205/git/ttoss/issues/133)) ([1c25329](https://127.0.0.1/46205/git/ttoss/commits/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://127.0.0.1/46205/git/ttoss/issues/129) [#132](https://127.0.0.1/46205/git/ttoss/issues/132)

# 0.7.0 (2026-06-08)

### Features

* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://127.0.0.1/35569/git/ttoss/issues/137)) ([a72549b](https://127.0.0.1/35569/git/ttoss/commits/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://127.0.0.1/35569/git/ttoss/issues/135)
* **sessions:** add idempotency_key to addSessionMessage ([#144](https://127.0.0.1/35569/git/ttoss/issues/144)) ([b242655](https://127.0.0.1/35569/git/ttoss/commits/b242655848ca9f3356ee6aa63bc13b9473bf787b))
* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/35569/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/35569/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://127.0.0.1/35569/git/ttoss/issues/133)) ([1c25329](https://127.0.0.1/35569/git/ttoss/commits/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://127.0.0.1/35569/git/ttoss/issues/129) [#132](https://127.0.0.1/35569/git/ttoss/issues/132)

## [0.6.13](https://github.com/ttoss/soat/compare/v0.6.12...v0.6.13) (2026-06-08)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.12](https://127.0.0.1/33645/git/ttoss/compare/v0.6.10...v0.6.12) (2026-06-08)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.11](https://127.0.0.1/46581/git/ttoss/compare/v0.6.10...v0.6.11) (2026-06-08)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.10](https://127.0.0.1/38987/git/ttoss/compare/v0.6.6...v0.6.10) (2026-06-08)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/38987/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/38987/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.9](https://127.0.0.1/45289/git/ttoss/compare/v0.6.6...v0.6.9) (2026-06-08)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/45289/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/45289/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.9](https://127.0.0.1/45289/git/ttoss/compare/v0.6.6...v0.6.9) (2026-06-08)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/45289/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/45289/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.8](https://127.0.0.1/41727/git/ttoss/compare/v0.6.6...v0.6.8) (2026-06-08)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/41727/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/41727/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.8](https://127.0.0.1/41727/git/ttoss/compare/v0.6.6...v0.6.8) (2026-06-08)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/41727/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/41727/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/42723/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/42723/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/42723/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/42723/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/42723/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/42723/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/42723/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/42723/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/42723/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/34089/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/34089/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/34089/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/34089/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/34089/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/34089/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.7](https://127.0.0.1/34089/git/ttoss/compare/v0.6.6...v0.6.7) (2026-06-07)

### Features

* **sessions:** add message_delay_seconds for debounced LLM processing ([#148](https://127.0.0.1/34089/git/ttoss/issues/148)) ([1406654](https://127.0.0.1/34089/git/ttoss/commits/1406654ac85a2971220358591cfb73e9a96c1e51))

## [0.6.6](https://github.com/ttoss/soat/compare/v0.6.5...v0.6.6) (2026-06-05)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.5](https://github.com/ttoss/soat/compare/v0.6.4...v0.6.5) (2026-06-05)

### Features

* **sessions:** add idempotency_key to addSessionMessage ([#144](https://github.com/ttoss/soat/issues/144)) ([b242655](https://github.com/ttoss/soat/commit/b242655848ca9f3356ee6aa63bc13b9473bf787b))

## [0.6.4](https://github.com/ttoss/soat/compare/v0.6.3...v0.6.4) (2026-06-04)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.3](https://github.com/ttoss/soat/compare/v0.6.2...v0.6.3) (2026-06-04)

### Features

* **agents:** single_session_per_actor — enforce one open session per actor ([#137](https://github.com/ttoss/soat/issues/137)) ([a72549b](https://github.com/ttoss/soat/commit/a72549beb78eb7381156c8a355dd86f7bca94a31)), closes [#135](https://github.com/ttoss/soat/issues/135)
* **sessions:** session auto-expiry via inactivity TTL ([#133](https://github.com/ttoss/soat/issues/133)) ([1c25329](https://github.com/ttoss/soat/commit/1c253291a94a5e9d27b537842ac57c9bde5a467e)), closes [#129](https://github.com/ttoss/soat/issues/129) [#132](https://github.com/ttoss/soat/issues/132)

## [0.6.2](https://github.com/ttoss/soat/compare/v0.6.1...v0.6.2) (2026-06-01)

**Note:** Version bump only for package @soat/postgresdb

## [0.6.1](https://github.com/ttoss/soat/compare/v0.6.0...v0.6.1) (2026-05-28)

### Bug Fixes

* db ids ([#118](https://github.com/ttoss/soat/issues/118)) ([80a0a4d](https://github.com/ttoss/soat/commit/80a0a4d7e79aa49b13b021fced6d4e12b741eb3a))

# [0.6.0](https://github.com/ttoss/soat/compare/v0.5.8...v0.6.0) (2026-05-26)

### Features

* orchestration ([#111](https://github.com/ttoss/soat/issues/111)) ([c80bc1c](https://github.com/ttoss/soat/commit/c80bc1c158fac40f27a9b3aea190a31eb12aaa8e))

## [0.5.8](https://github.com/ttoss/soat/compare/v0.5.7...v0.5.8) (2026-05-26)

**Note:** Version bump only for package @soat/postgresdb

## [0.5.7](https://github.com/ttoss/soat/compare/v0.5.6...v0.5.7) (2026-05-25)

### Bug Fixes

* formations ([#94](https://github.com/ttoss/soat/issues/94)) ([c4cee1f](https://github.com/ttoss/soat/commit/c4cee1f2ece14fd21d559f1ef55d506e01f88ae6))

## [0.5.6](https://github.com/ttoss/soat/compare/v0.5.5...v0.5.6) (2026-05-18)

**Note:** Version bump only for package @soat/postgresdb

## [0.5.5](https://github.com/ttoss/soat/compare/v0.5.4...v0.5.5) (2026-05-17)

**Note:** Version bump only for package @soat/postgresdb

## [0.5.4](https://github.com/ttoss/soat/compare/v0.5.3...v0.5.4) (2026-05-17)

**Note:** Version bump only for package @soat/postgresdb

## [0.5.3](https://github.com/ttoss/soat/compare/v0.5.2...v0.5.3) (2026-05-17)

### Features

* auto memory actors ([#84](https://github.com/ttoss/soat/issues/84)) ([6b5e182](https://github.com/ttoss/soat/commit/6b5e18228008bdcaebe88d556c28b2c06fee4f7a))

## [0.5.2](https://github.com/ttoss/soat/compare/v0.5.1...v0.5.2) (2026-05-15)

**Note:** Version bump only for package @soat/postgresdb

## [0.5.1](https://github.com/ttoss/soat/compare/v0.5.0...v0.5.1) (2026-05-13)

**Note:** Version bump only for package @soat/postgresdb

# [0.5.0](https://github.com/ttoss/soat/compare/v0.4.18...v0.5.0) (2026-05-13)

### Features

* new memories ([#82](https://github.com/ttoss/soat/issues/82)) ([94a6348](https://github.com/ttoss/soat/commit/94a6348457feb18e7d0e4f0eb1e537e0c5cbc71b))
* trace tree ([#81](https://github.com/ttoss/soat/issues/81)) ([d5e1c69](https://github.com/ttoss/soat/commit/d5e1c698bab222d352ef62ab00f743b0ecf7d1c8))

## [0.4.18](https://github.com/ttoss/soat/compare/v0.4.17...v0.4.18) (2026-05-08)

### Bug Fixes

* traces on database ([#79](https://github.com/ttoss/soat/issues/79)) ([dc41474](https://github.com/ttoss/soat/commit/dc414747ad870b97ed769caddb5d0954e2a8aa3a))

### Features

* memories crud ([3063c14](https://github.com/ttoss/soat/commit/3063c148a1c9e944c4a151afc3fe6c809956b104))

## [0.4.17](https://github.com/ttoss/soat/compare/v0.4.16...v0.4.17) (2026-05-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.16](https://github.com/ttoss/soat/compare/v0.4.15...v0.4.16) (2026-05-03)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.15](https://github.com/ttoss/soat/compare/v0.4.14...v0.4.15) (2026-05-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.14](https://github.com/ttoss/soat/compare/v0.4.13...v0.4.14) (2026-05-02)

### Bug Fixes

* database error ([da40af9](https://github.com/ttoss/soat/commit/da40af95f3bfcee2b3deceac089f17b4fe582b85))

## [0.4.13](https://github.com/ttoss/soat/compare/v0.4.12...v0.4.13) (2026-05-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.12](https://github.com/ttoss/soat/compare/v0.4.11...v0.4.12) (2026-05-02)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.11](https://github.com/ttoss/soat/compare/v0.4.10...v0.4.11) (2026-05-02)

### Features

* make Document embedding vector dimension configurable via EMBEDDING_DIMENSIONS ([#64](https://github.com/ttoss/soat/issues/64)) ([6b6e62b](https://github.com/ttoss/soat/commit/6b6e62b418fc304ba23731ae24ba6d73d250e766))

## [0.4.10](https://github.com/ttoss/soat/compare/v0.4.9...v0.4.10) (2026-05-02)

### Bug Fixes

* actors ([#59](https://github.com/ttoss/soat/issues/59)) ([5578c20](https://github.com/ttoss/soat/commit/5578c20fe3d506bf053a0967a569d7d8146f698e))

## [0.4.9](https://github.com/ttoss/soat/compare/v0.4.8...v0.4.9) (2026-04-29)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.8](https://github.com/ttoss/soat/compare/v0.4.7...v0.4.8) (2026-04-29)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.7](https://github.com/ttoss/soat/compare/v0.4.6...v0.4.7) (2026-04-28)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.6](https://github.com/ttoss/soat/compare/v0.4.5...v0.4.6) (2026-04-28)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.5](https://github.com/ttoss/soat/compare/v0.4.4...v0.4.5) (2026-04-28)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.4](https://github.com/ttoss/soat/compare/v0.4.3...v0.4.4) (2026-04-28)

### Bug Fixes

* permissions ([#44](https://github.com/ttoss/soat/issues/44)) ([03710c2](https://github.com/ttoss/soat/commit/03710c2e5520c64b14fda7febc7b710dad13192b))

## [0.4.3](https://github.com/ttoss/soat/compare/v0.4.2...v0.4.3) (2026-04-27)

**Note:** Version bump only for package @soat/postgresdb

## [0.4.2](https://github.com/ttoss/soat/compare/v0.4.1...v0.4.2) (2026-04-27)

**Note:** Version bump only for package @soat/postgresdb

# [0.4.0](https://github.com/ttoss/soat/compare/v0.3.4...v0.4.0) (2026-04-27)

### Features

* memory ([#43](https://github.com/ttoss/soat/issues/43)) ([b47ad63](https://github.com/ttoss/soat/commit/b47ad63ef8838e7a46831fb05d67ae619b2c3c29))

## [0.3.3](https://github.com/ttoss/soat/compare/v0.3.2...v0.3.3) (2026-04-23)

**Note:** Version bump only for package @soat/postgresdb

## [0.3.2](https://github.com/ttoss/soat/compare/v0.3.1...v0.3.2) (2026-04-23)

### Bug Fixes

* update packages ([0980fac](https://github.com/ttoss/soat/commit/0980faccf4ae058664dc53ba3c0868aba62d2dae))

# [0.3.0](https://github.com/ttoss/soat/compare/v0.2.0...v0.3.0) (2026-04-23)

### Features

* soat context ([#39](https://github.com/ttoss/soat/issues/39)) ([e08798f](https://github.com/ttoss/soat/commit/e08798f4721203103985f8e515b7610e3d9414e6))

# [0.2.0](https://github.com/ttoss/soat/compare/v0.1.1...v0.2.0) (2026-04-22)

### Features

* **conversations:** add actorId owner FK to Conversation ([#27](https://github.com/ttoss/soat/issues/27)) ([f134e08](https://github.com/ttoss/soat/commit/f134e08db109d4b09765e8480088f111eb5834ca))
* **conversations:** add metadata field to conversation messages ([#30](https://github.com/ttoss/soat/issues/30)) ([c064674](https://github.com/ttoss/soat/commit/c06467418324ff61febe7c68eac6a8528f7ff8df)), closes [#22](https://github.com/ttoss/soat/issues/22)
* session first implementation ([#37](https://github.com/ttoss/soat/issues/37)) ([2f5f143](https://github.com/ttoss/soat/commit/2f5f143eed9b88e693911ea1a6b9ce9be8933bb7))
* webhooks ([fa0b626](https://github.com/ttoss/soat/commit/fa0b62625d6e310358f9e66f6b0aeddee7c30ca4))

# [0.1.0](https://github.com/ttoss/soat/compare/v0.0.0-alpha.2...v0.1.0) (2026-04-20)

### Bug Fixes

* docs labels ([db6d6b6](https://github.com/ttoss/soat/commit/db6d6b654e3d6af326ec5cd2885ffc8e0bc1f8a6))

### Features

* agents ([#9](https://github.com/ttoss/soat/issues/9)) ([cf91736](https://github.com/ttoss/soat/commit/cf917369ea4a58a62e5b866876a36e56fc0fdb0e))
* chats ([#6](https://github.com/ttoss/soat/issues/6)) ([6143723](https://github.com/ttoss/soat/commit/61437232b9ab1dd2a72ba21b8608ca10c6ceaf2b))
* documents api first implementation ([a5b172f](https://github.com/ttoss/soat/commit/a5b172fe1e8c535a3c79799307ebe6de7860b5a5))

# 0.0.0-alpha.2 (2026-01-06)

### Bug Fixes

* add version ([de8fab4](https://github.com/ttoss/soat/commit/de8fab4e0d51ba0e06e0b29f9b26ea8d147d92a6))

### Features

* database working ([5a5d34d](https://github.com/ttoss/soat/commit/5a5d34d5820c0279b14f3a135b9a55f728cf8f65))
* files rest api ([957c8b0](https://github.com/ttoss/soat/commit/957c8b0aa2b5a1b96dd3da789be2552e7bf34599))
