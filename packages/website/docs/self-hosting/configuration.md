---
description: 'Reference for every naturali engine server environment variable, with guidance for production deployments.'
sidebar_label: Configuration
---

# Configuration

## Environment Variables

### Database

| Variable            | Default         | Description                                   |
| ------------------- | --------------- | --------------------------------------------- |
| `DATABASE_HOST`     | `localhost`     | PostgreSQL host                               |
| `DATABASE_PORT`     | `5432`          | PostgreSQL port                               |
| `DATABASE_NAME`     | `naturali_engine_dev`      | Database name                                 |
| `DATABASE_USER`     | `naturali_engine_user`     | Database user                                 |
| `DATABASE_PASSWORD` | `naturali_engine_password` | Database password                             |
| `DATABASE_POOL_MAX` | `10`            | Maximum pooled connections per server process |

`DATABASE_POOL_MAX` is sized for two concurrent hybrid knowledge searches with headroom: one such search holds four connections at once — a vector and a lexical query over each store, two of them inside their own transaction. Raise it for a hotter deployment, keeping `DATABASE_POOL_MAX × <number of tasks>` below the database's `max_connections`.

A request that cannot reach the database, or cannot get a pooled connection to it in time, answers `503 DATABASE_UNAVAILABLE` with a `Retry-After` header, and the server log names the database error as its `cause`.

The database needs [pgvector](https://github.com/pgvector/pgvector) **0.8 or newer** (the `pgvector/pgvector` image, or a manual install). Semantic search sets `hnsw.iterative_scan`, added in 0.8; an older extension discards the setting with a warning and a scoped or path-filtered search can silently come back short. See [Ranking is approximate](../modules/knowledge.md#ranking-is-approximate).

#### Standard `PG*` environment variables

Beyond `DATABASE_*` (most commonly TLS), the [`node-postgres`](https://node-postgres.com/features/connecting#environment-variables) driver honors the standard [libpq `PG*` environment variables](https://www.postgresql.org/docs/current/libpq-envars.html).

| Variable            | Description                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `PGSSLMODE`         | SSL negotiation mode: `disable`, `prefer`, `require`, `verify-ca`, `verify-full`, or `no-verify`   |
| `PGSSLROOTCERT`     | Path to a CA certificate bundle used to verify the server certificate (required for `verify-full`) |
| `PGCONNECT_TIMEOUT` | Connection timeout in seconds                                                                      |
| `PGOPTIONS`         | Command-line options to send to the server at connection time                                      |

Full list: [libpq environment variables](https://www.postgresql.org/docs/current/libpq-envars.html).

:::tip[Managed PostgreSQL with forced SSL]

**Amazon Aurora / RDS** may set `rds.force_ssl=1`. naturali engine connects in plaintext by default, so the server exits at startup. Set `PGSSLMODE`:

```yaml
services:
  server:
    environment:
      # ... DATABASE_* variables
      PGSSLMODE: no-verify
```

`no-verify` encrypts without certificate verification. Stricter: `PGSSLMODE=verify-full` with `PGSSLROOTCERT` pointing at the provider's CA bundle (for RDS, the [Amazon RDS CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)).

:::

:::note[Aurora PostgreSQL 18.3]

Aurora PostgreSQL 18.3 crashes on the ORM's multi-statement session-setup query (`SET client_min_messages ...; SET TIME ZONE ...`). naturali engine suppresses the `SET TIME ZONE` half (the session timezone is UTC either way), so no extra configuration is needed.

:::

### Schema Management

Schema changes are a **discrete step that runs to completion before the service
rolls**, not something every boot performs. The same image carries it:

```bash
docker run --rm <image> node packages/server/dist/migrate.mjs run
```

It applies the versioned migrations the ORM's sync cannot perform, records each
one in a `schema_migrations` ledger table it maintains itself, and then syncs
the schema the models describe. Already-applied migrations are skipped, so this
is safe on **every** release rather than something to remember.

| Command                     | Does                                       |
| --------------------------- | ------------------------------------------ |
| `migrate.mjs status`        | Every migration, and when each was applied |
| `migrate.mjs run --dry-run` | What a real run would do; writes nothing   |
| `migrate.mjs run`           | Applies what is pending, then syncs        |

The step needs only the database settings and `EMBEDDING_DIMENSIONS`, the
width the vector columns are built with; it reads no serving secret, so a
one-off task can run it without `JWT_SECRET` or provider keys. The smoke stack
runs it this way on every change.

A **new database needs no special handling**. Every migration can recognise its
own change in the schema, so one the sync has just built records them without
running them. There is no baseline step to remember.

An ordinary boot performs no DDL: it reads the ledger and refuses to start if
the database is behind the code, naming the migrations that are missing. That
keeps `/health` honest — a task binds its port in seconds, so an orchestrator
that health-gates a rollout is never waiting on a migration.

| Variable                      | Default          | Description                                                                                                  |
| ----------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `DB_SYNC`                     | `false`          | When `true`, the process prepares the schema itself at boot instead of requiring the step above              |
| `SCHEMA_SYNC_LOCK_TIMEOUT_MS` | `600000` (10min) | Upper bound in milliseconds on how long a schema step waits to acquire its advisory lock before failing fast |

`DB_SYNC=true` is for a deployment with nowhere to put a pre-deploy step — a
single container against its own database. Set it and `docker compose up` works
with no extra step, at the cost of a boot that blocks on the schema.

:::warning[Upgrading from a release that synced at boot]

Deployments that relied on the boot-time `sync({ alter: true })` must add the
migrate step to their rollout, or set `DB_SYNC=true`. Without either, the new
image refuses to start and says so.

:::

Any non-positive-integer `SCHEMA_SYNC_LOCK_TIMEOUT_MS` (non-numeric, `0`,
negative, fractional, empty) falls back to the default. Keep it larger than a
legitimate migration's duration: it bounds a process **waiting** for a peer's
lock, and a waiter should wait a live migration out rather than abort.

:::note[Indexes are never dropped by the sync]

The sync creates the indexes the current schema declares and never drops
earlier ones. A renamed index leaves its predecessor in place; a widened unique
index leaves the narrower one enforcing the old constraint, which can reject
writes the current schema permits.

Release notes call out indexes to drop: `DROP INDEX CONCURRENTLY IF EXISTS <name>`,
or `ALTER TABLE <table> DROP CONSTRAINT IF EXISTS <name>` when a UNIQUE
constraint owns the index.

:::

### Server

| Variable                     | Default                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                       | `5047`                 | HTTP port the server listens on                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `NATURALI_ENGINE_ERROR_LOGS_ENABLED`    | `true`                 | Controls request error logs from the global error middleware                                                                                                                                                                                                                                                                                                                                                                                                       |
| `NATURALI_ENGINE_OMIT_ERROR_HINTS`      | `false`                | `true` leaves `hint` out of every error: REST bodies, MCP and in-turn tool results, recorded failures, webhook payloads. For a deployment fronting the API under its own name                                                                                                                                                                                                                                                                                      |
| `NATURALI_ENGINE_OMIT_ERROR_DOCS_URL`   | `false`                | `true` leaves `docs_url` out of every error, on the same surfaces; `hint` stays unless `NATURALI_ENGINE_OMIT_ERROR_HINTS` is also set                                                                                                                                                                                                                                                                                                                                         |
| `NATURALI_ENGINE_ROUTE_PREFIX`          | `/api/v1`              | The prefix routes named in a `hint` are rendered under, e.g. `/v1/projects/{project_id}` for a deployment serving the API under its own paths                                                                                                                                                                                                                                                                                                                      |
| `NATURALI_ENGINE_OPENAPI_DOCUMENT_PATH` | `/api/v1/openapi.json` | The path a `hint` names the OpenAPI document at, set apart from `NATURALI_ENGINE_ROUTE_PREFIX`                                                                                                                                                                                                                                                                                                                                                                                |
| `NATURALI_ENGINE_ERROR_HINTS_CONFIG`    | —                      | Path to a JSON file `{ "hints": { "<CODE>": "<hint>" }, "omit_meta": { "<CODE>": ["<key>"] } }`. A `hints` entry replaces the runtime's hint for that code; a route in it is written `{{PATCH /agents/{agent_id}}}`, relative to the prefix, and the OpenAPI document `{{openapi_document}}`. An `omit_meta` entry leaves those keys out of that code's `meta` on every surface. A code the runtime does not define, an empty hint or an empty key list fails boot |
| `ACTOR_TOKEN_AUDIENCE`       | `NATURALI_ENGINE_BASE_URL` | The `aud` an [actor access token](../modules/actor-tokens.md#calling-the-api-as-the-actor) must name to authenticate; behind a gateway that relays actor tokens, the gateway's public URL |

### Header Prefix

| Variable             | Default   | Description                                |
| -------------------- | --------- | ------------------------------------------ |
| `NATURALI_ENGINE_HEADER_PREFIX` | `X-Naturali-Engine-` | Prefix on every header naturali engine sends or reads |

Every header naturali engine names is `<NATURALI_ENGINE_HEADER_PREFIX><name>` (e.g. to hide the naturali engine name from tool providers and webhook subscribers):

| Header                                                                                       | Sent to                                                     | With `X-Acme-`           |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------ |
| [Context headers](../advanced/tool-context.md#configuring-the-header-prefix) `Context-<key>` | `http`, `mcp` tools                                         | `X-Acme-Context-userId`  |
| [Tool assertion](../modules/tools.md#tool-assertions) `Tool-Assertion`                       | `mcp` tools                                                 | `X-Acme-Tool-Assertion`  |
| [Webhook](../modules/webhooks.md) `Event`, `Delivery`, `Signature`                           | webhook subscribers                                         | `X-Acme-Signature`       |
| [Formation handler](../modules/formations.md) `Signature`, `Idempotency-Key`                 | registered resource-type handlers                           | `X-Acme-Idempotency-Key` |
| [On-behalf-of](../modules/tools.md#writing-on-behalf-of-a-tool-call) `On-Behalf-Of`          | read from a tool server writing back with its project's key | `X-Acme-On-Behalf-Of`    |
| [Inbound trigger hook](../modules/triggers.md) `Signature`                                   | read from the caller of `/hooks/triggers/{trigger_id}`      | `X-Acme-Signature`       |

Prepended verbatim, so include the trailing `-`. Must be a valid HTTP header-name prefix (letters, digits and ``!#$%&'*+-.^_`|~``); an invalid value stops the server and the worker at startup with an error naming the variable. Empty or unset keeps the default. Changing it breaks every receiver and sender already using these names: set it before wiring anything up, or update both sides together.

### Debug Logging

Logging uses the [`debug`](https://www.npmjs.com/package/debug) package.

| Variable | Default | Description                                                           |
| -------- | ------- | --------------------------------------------------------------------- |
| `DEBUG`  | _(off)_ | Enables debug namespaces (for example, `naturali-engine:*` or `naturali-engine:formations`) |

```bash
# Enable all naturali engine debug namespaces
DEBUG=naturali-engine:* pnpm dev

# Enable only formation-related logs
DEBUG=naturali-engine:formations pnpm dev
```

In Docker Compose:

```yaml
services:
  server:
    environment:
      DEBUG: naturali-engine:*
```

`NATURALI_ENGINE_ERROR_LOGS_ENABLED` is independent of `DEBUG`. Unset means enabled; disable with `false`, `0`, `off`, or `no` (case-insensitive).

```bash
# Disable request error logs from the global middleware
NATURALI_ENGINE_ERROR_LOGS_ENABLED=false pnpm dev

# Also disables (same behavior, case-insensitive)
NATURALI_ENGINE_ERROR_LOGS_ENABLED=OFF pnpm dev

# Request error logs still remain enabled regardless of DEBUG filters
NATURALI_ENGINE_ERROR_LOGS_ENABLED=true DEBUG=naturali-engine:formations pnpm dev
```

An error log line, and every `DEBUG` line that names an error, carries only what the server wrote:

| Error                                                       | Logged                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| An API error (a response with a `code`)                     | method, path, status, request id, user agent, the `code` and the names of its `meta` keys; never its `message` or a `meta` value |
| A tool target's non-2xx answer, a provider's failed request | status, method or provider URL; never the body                                                                                   |
| Any other error                                             | its text and stack, and for a database error the statement without its bound values                                              |

A `message` or `meta` that quotes what another party wrote (a tool target's body, an MCP server's failure, a provider's answer) reaches the caller in the response and no log. Read it there, by the request id the log line names.

### Admin Bootstrap

| Variable              | Required | Description                                                                     |
| --------------------- | -------- | ------------------------------------------------------------------------------- |
| `NATURALI_ENGINE_ADMIN_USERNAME` | No       | If set and no users exist at startup, an admin account is created automatically |
| `NATURALI_ENGINE_ADMIN_PASSWORD` | No       | Password for the auto-created admin. Must meet complexity requirements          |

### Password Hashing

| Variable             | Required | Description                                                                                                                  |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `NATURALI_ENGINE_BCRYPT_ROUNDS` | No       | bcrypt cost for user passwords, an integer from 4 to 31. Defaults to `12`. Malformed, the server and the worker do not start |

### Secrets Encryption

| Variable                 | Required | Description                                                       |
| ------------------------ | -------- | ----------------------------------------------------------------- |
| `SECRETS_ENCRYPTION_KEY` | **Yes**  | 64-character hex string (32 bytes) used to encrypt stored secrets |

Also encrypts [webhook](../modules/webhooks.md) and [trigger](../modules/triggers.md) signing secrets at rest. If lost, outbound webhook delivery and inbound webhook-trigger signature verification fail until each affected secret is rotated and subscribers receive the new value.

Generate a key:

```bash
openssl rand -hex 32
```

:::danger
An unset or malformed `SECRETS_ENCRYPTION_KEY` stops the server and the worker at startup with an error naming the variable. Changing it makes stored secrets and webhook/trigger signing secrets unreadable.
:::

### Outbound Egress

| Variable                    | Default   | Description                                                                         |
| --------------------------- | --------- | ----------------------------------------------------------------------------------- |
| `TOOL_EGRESS_ALLOWED_HOSTS` | _(unset)_ | Comma-separated non-public destinations the server may request on a tenant's behalf |

An [`http` or `mcp` tool](../modules/tools.md) target must be publicly routable
by default. Loopback, RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local
(`169.254/16`, cloud metadata services), CGNAT, the documentation ranges, IPv6
ULA and site-local, Teredo and 6to4 are refused with `403 TOOL_EGRESS_BLOCKED`
unless listed here ([full list](../modules/tools.md#where-a-tool-may-reach-egress)).
So are the local names `localhost`, `*.localhost`, `*.local` and `*.internal`,
by name and before any lookup: only a hostname or `*.suffix` entry allows one.
The same rule covers every tenant-chosen destination:

| Destination                                                     | Refused how                                                    |
| --------------------------------------------------------------- | -------------------------------------------------------------- |
| An `http`/`mcp` [tool](../modules/tools.md) target              | `403 TOOL_EGRESS_BLOCKED` on the call                          |
| A [webhook](../modules/webhooks.md)'s `url`                     | the delivery is closed as `failed`, with the reason on the row |
| An [AI provider](../modules/ai-providers.md)'s `base_url`       | the generation or model listing fails                          |
| A GCP service-account key file's `token_uri`, on an `http` tool | `403 TOOL_EGRESS_BLOCKED` on the call                          |
| An [OAuth client](../modules/oauth-clients.md)'s token and revocation URLs | the token exchange or revocation fails |

Operator-chosen destinations (`OLLAMA_BASE_URL`, `EMBEDDING_BASE_URL`, the
embedding stack) are not covered and keep working on localhost. Unset, the
public internet stays reachable; only non-public networks are closed.

```yaml
environment:
  # hostname, host:port, *.suffix, or CIDR — comma-separated
  TOOL_EGRESS_ALLOWED_HOSTS: 'billing.svc.cluster.local,*.internal.acme.com,10.42.0.0/16'
```

| Entry form                  | Matches                                                                  |
| --------------------------- | ------------------------------------------------------------------------ |
| `billing.svc.cluster.local` | that hostname, on any port, whatever it resolves to                      |
| `server:5047`               | that hostname, only on port 5047 (the URL's implicit scheme port counts) |
| `*.internal.acme.com`       | any subdomain of that suffix                                             |
| `10.42.0.0/16`              | any hostname whose **resolved** address falls in the range, except a local name |
| `[::1]:8080`                | an IPv6 literal with a port                                              |

A malformed entry fails loudly rather than being dropped. The **resolved**
address is checked (a public-looking hostname whose A record points at
`169.254.169.254` is refused), every redirect hop is checked, and credential
headers (`Authorization`, `Cookie`) are dropped when a redirect changes origin.

:::note
Deployment-wide, not per-project. When the destination is naturali engine's own API, use a
[`builtin` tool](../modules/tools.md) rather than an `http` tool at your own
base URL: it dispatches in-process under the caller's permissions.
:::

### Provider Credentials

| Variable                                  | Default | Description                                                                                     |
| ----------------------------------------- | ------- | ----------------------------------------------------------------------------------------------- |
| `AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`   | `false` | Whether an AI provider record that links no credential may sign with the deployment's own       |
| `AI_PROVIDER_AMBIENT_CREDENTIAL_PROJECTS` | —       | Comma-separated project ids (`proj_...`) the opt-in above covers; unset or empty, every project |
| `ANTHROPIC_FEDERATION_RULE_ID`            | —       | Anthropic federation rule (`fdrl_...`) the deployment's OIDC token is exchanged under           |
| `ANTHROPIC_ORGANIZATION_ID`               | —       | Anthropic organization UUID                                                                     |
| `ANTHROPIC_SERVICE_ACCOUNT_ID`            | —       | Anthropic service account (`svac_...`) the token acts as                                        |
| `ANTHROPIC_WORKSPACE_ID`                  | —       | Workspace (`wrkspc_...`) to scope the token to; required when the rule spans several            |
| `ANTHROPIC_IDENTITY_TOKEN_FILE`           | —       | Path to the OIDC token to exchange; unset, AWS STS `GetWebIdentityToken` signs one              |

`bedrock`, `vertex` and `anthropic` [AI provider](../modules/ai-providers.md)
SDKs fall back to the **deployment's** credentials: Bedrock walks the AWS
default credential chain (environment, instance or task role), Vertex resolves
[Application Default Credentials](https://cloud.google.com/docs/authentication/application-default-credentials),
and `anthropic` (with no `base_url`) exchanges the deployment's identity through
[Anthropic workload identity federation](../modules/ai-providers.md#anthropic-authentication)
when the `ANTHROPIC_*` variables above are set.
Unless this is `true`, a tenant-written provider record must carry its own
credential:

- `400 VALIDATION_FAILED` on create or update with no linked secret (`bedrock`
  and `vertex`; an `anthropic` record is checked only at use);
- `400 AI_PROVIDER_MISCONFIGURED` when such a record generates or lists models,
  so one that reached the table another way fails closed.

The fallback applies only to a record that links no secret. A record whose linked secret holds no usable credential is
`400 AI_PROVIDER_MISCONFIGURED` at write and at use, whatever this is set to.

Set `true` only on a **single-tenant** deployment (an EC2 instance profile or
ECS task role serving your own team); otherwise a tenant's record generates on
the deployment's cloud account, quotas and IAM role. On a deployment that also
serves other tenants, set `AI_PROVIDER_AMBIENT_CREDENTIAL_PROJECTS` to your own
projects: any other project's credential-less record is refused at write and
at use as if the opt-in were off.

The embedding stack is unaffected: `EMBEDDING_PROVIDER` and its region are
operator settings, so `bedrock` embeddings always use the AWS credential chain.

### OAuth

| Variable                     | Default   | Description                                                                                                               |
| ---------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `OAUTH_DEFAULT_REDIRECT_URI` | _(unset)_ | The `redirect_uri` an [OAuth client](../modules/oauth-clients.md#redirect-uri) written without one stores; an http(s) URL |

### File Storage

| Variable            | Default       | Description                                     |
| ------------------- | ------------- | ----------------------------------------------- |
| `FILES_STORAGE_DIR` | `/data/files` | Local directory where uploaded files are stored |

Mount a persistent volume here in Docker.

### Agent Generation

| Variable                            | Default   | Description                                                                                                                                                               |
| ----------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS`         | `300000`  | Maximum time in milliseconds to wait for a single external tool call (MCP, naturali engine, or HTTP tools)                                                                           |
| `TOOL_ASSERTION_PRIVATE_KEY`        | —         | Ed25519 key (PEM) that signs a [tool assertion](../modules/tools.md#tool-assertions) on every `mcp` tool request                                                          |
| `NATURALI_ENGINE_RESERVED_TOOL_CONTEXT_PREFIX` | —         | A `tool_context` key prefix only an [IAM token's layer](../modules/iam.md#pinning-a-tool_context-layer) carries; see [IAM configuration](../modules/iam.md#configuration) |
| `GENERATION_DEADLINE_MS`            | `1800000` | How long one running segment of a generation may run before it is cancelled and fails                                                                                     |
| `GENERATION_MODEL_CALL_TIMEOUT_MS`  | `600000`  | How long one model call (one step) may take before it is aborted                                                                                                          |
| `GENERATION_LEASE_TTL_MS`           | `120000`  | How long a running generation's lease lasts unrenewed; the running process renews it three times per period                                                               |
| `GENERATION_SWEEP_INTERVAL_MS`      | `60000`   | How often the sweep fails generations whose lease lapsed                                                                                                                  |
| `GENERATION_SWEEP_DISABLED`         | —         | `true` turns the sweep off in this process                                                                                                                                |

A tool server that does not respond within `NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS` (default 5 minutes) aborts the call and fails the generation. A nested agent generation is the exception: the call answers with the running generation ([nested agent calls](../modules/agents.md#a-nested-generation-that-outlives-the-call)).

A generation that runs past `GENERATION_DEADLINE_MS` is cancelled with the model call and every tool call it waits on, and fails with `GENERATION_DEADLINE_EXCEEDED`. A generation whose process stops renewing its lease (it crashed or was killed) is failed by the sweep with `GENERATION_INTERRUPTED` once `GENERATION_LEASE_TTL_MS` passes ([lifecycle](../modules/generations.md#lifecycle)).

`TOOL_ASSERTION_PRIVATE_KEY` turns on [tool assertions](../modules/tools.md#tool-assertions); its public half is served at `/.well-known/tool-assertion-jwks.json`. Generate one with `openssl genpkey -algorithm ed25519`. To rotate, replace the key: a verifier that refetches the key set on an unknown `kid` picks up the new one, and assertions signed with the old key expire within 60 seconds.

### Knowledge search

Retrieval defaults for [knowledge search](../modules/knowledge.md). Every one of them is also a per-request field, and the request wins; an invalid value falls back to the variable, then to the default, rather than failing the search.

| Variable                           | Default  | Description                                                                                                               |
| ---------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `KNOWLEDGE_RRF_K`                  | `60`     | The `k` in the reciprocal rank fusion term `1 / (k + rank)`; smaller weights the top of each ranked list more heavily     |
| `KNOWLEDGE_RECENCY_HALF_LIFE_DAYS` | `0`      | Half-life in days of a recency decay applied to **memory** results after fusion. `0` disables the blend                   |
| `KNOWLEDGE_TEXT_SEARCH_CONFIG`     | `simple` | PostgreSQL text search configuration backing the lexical channel (e.g. `english`, `portuguese`); only `simple` is indexed |

`KNOWLEDGE_QUERY_TIMEOUT_MS` (default `30000`) is the statement timeout of each knowledge and memory search query, in milliseconds, and has no per-request field; a query past it is `422 QUERY_TIMEOUT`.

`KNOWLEDGE_RECENCY_HALF_LIFE_DAYS` ships at `0`, so nothing decays until it is set and an upgrade reorders nothing. It accepts fractions (`0.5` is twelve hours), reads age from an entry's `updated_at`, and never touches document results. How many ranks a given half-life costs depends on `KNOWLEDGE_RRF_K`, and on a corpus mixing documents and memories it can cost more than it looks — measure it against your own data before enabling it. See [Recency blend](../modules/knowledge.md#recency-blend).

### Embeddings

[Ollama](https://ollama.com) by default; [OpenAI](https://platform.openai.com/docs/guides/embeddings) and [Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html) are supported.

| Variable                             | Default                  | Description                                                                                                              |
| ------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `EMBEDDING_PROVIDER`                 | `ollama`                 | Embedding provider: `ollama`, `openai`, or `bedrock`                                                                     |
| `EMBEDDING_MODEL`                    | `qwen3-embedding:0.6b`   | Model name for the selected provider                                                                                     |
| `EMBEDDING_DIMENSIONS`               | `1024`                   | Embedding vector dimensions (must match the model; at most `2000`)                                                       |
| `OLLAMA_BASE_URL`                    | `http://localhost:11434` | Base URL of the Ollama instance (`ollama` only)                                                                          |
| `EMBEDDING_API_KEY`                  | —                        | OpenAI API key, or a Bedrock `ABSK…` bearer token. `openai` falls back to `OPENAI_API_KEY`                               |
| `EMBEDDING_BASE_URL`                 | —                        | Override base URL for an OpenAI-compatible endpoint (`openai` only)                                                      |
| `EMBEDDING_REGION`                   | `us-east-1`              | AWS region for Bedrock (`bedrock` only); falls back to `AWS_REGION`                                                      |
| `EMBEDDING_INPUT_1M_TOKEN_PRICE_USD` | _(unset)_                | USD per **million** input tokens. Unset meters embeddings unpriced (`0` on `ollama`); the price book does not price them |

Embedding spend is priced from `EMBEDDING_INPUT_1M_TOKEN_PRICE_USD`, not the price book (no AI provider record configures the embedding stack). Unset meters every embedding unpriced (`cost_usd` `null`; `0` on `ollama`, a local model) and logs a startup warning. See [Pricing embeddings](/docs/modules/embeddings#pricing-embeddings).

Change `EMBEDDING_MODEL` and `EMBEDDING_DIMENSIONS` together. Dimensions may not exceed **2000**, the widest vector pgvector can build an HNSW index over; a larger model is refused at startup. Bedrock without `EMBEDDING_API_KEY` uses the AWS credential chain (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`).

### Formations

| Variable                          | Default   | Description                                                                                                                                                                                                                   |
| --------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FORMATION_RESOURCE_TYPES_CONFIG` | _(unset)_ | Path to a JSON file that registers [custom resource types](../modules/formations.md#custom-resource-types) and [disables built-in ones](../modules/formations.md#disabling-a-built-in-type). Unset serves every built-in type |

Read once at boot; any problem in the file fails the boot. Shape and checks: [Formations configuration](../modules/formations.md#configuration).

## Docker Compose Example

PostgreSQL and Ollama run externally.

```yaml
services:
  server:
    image: naturali/engine:latest
    ports:
      - '5047:5047'
    environment:
      NATURALI_ENGINE_ADMIN_USERNAME: admin
      NATURALI_ENGINE_ADMIN_PASSWORD: change-me
      NATURALI_ENGINE_ERROR_LOGS_ENABLED: 'true'
      DATABASE_HOST: <postgres-host>
      DATABASE_PORT: '5432'
      DATABASE_NAME: naturali_engine_prod
      DATABASE_USER: naturali_engine_user
      DATABASE_PASSWORD: change-me
      SECRETS_ENCRYPTION_KEY: <64-char hex — run `openssl rand -hex 32`>
      FILES_STORAGE_DIR: /data/files
      OLLAMA_BASE_URL: http://<ollama-host>:11434
      EMBEDDING_PROVIDER: ollama
      EMBEDDING_MODEL: qwen3-embedding:0.6b
      EMBEDDING_DIMENSIONS: '1024'
    volumes:
      - files_data:/data/files

volumes:
  files_data:
```

:::tip
Replace every `change-me` and `SECRETS_ENCRYPTION_KEY` (`openssl rand -hex 32`) before deploying.
:::

## Linux: Connecting to Host Services from Docker

Docker on Linux does **not** resolve `host.docker.internal` automatically (Docker Desktop on macOS and Windows does). Reaching host services (Ollama, PostgreSQL) needs two steps.

### Step 1: Add `extra_hosts` to your Docker Compose file

```yaml
services:
  server:
    image: naturali/engine:latest
    extra_hosts:
      - 'host.docker.internal:host-gateway'
    environment:
      OLLAMA_BASE_URL: http://host.docker.internal:11434
      # ... other environment variables
```

### Step 2: Configure Ollama to listen on all interfaces

Ollama binds to `127.0.0.1` by default, unreachable from a container:

```bash
# Create an override for the Ollama systemd service
sudo systemctl edit ollama
```

Add:

```ini
[Service]
Environment="OLLAMA_HOST=0.0.0.0"
```

Restart:

```bash
sudo systemctl restart ollama
```

:::warning
`OLLAMA_HOST=0.0.0.0` exposes Ollama on all interfaces; firewall port `11434` on a network-facing machine.
:::

### Verification

```bash
docker compose exec server wget -qO- http://host.docker.internal:11434/api/tags
```

Expected: a JSON list of Ollama models. Otherwise re-check both steps and `systemctl status ollama`.

## Production Checklist

- [ ] **Generate a strong `SECRETS_ENCRYPTION_KEY`** — `openssl rand -hex 32`
- [ ] **Use strong database credentials** — change the defaults
- [ ] **Set `NATURALI_ENGINE_ADMIN_USERNAME` / `NATURALI_ENGINE_ADMIN_PASSWORD`** — or call `/bootstrap` immediately after first deploy
- [ ] **Mount a persistent volume** on `FILES_STORAGE_DIR` to preserve uploaded files
- [ ] **Back up the PostgreSQL volume** regularly — all data lives in Postgres and on the file storage
- [ ] **Put naturali engine behind a reverse proxy** (nginx, Caddy, etc.) with TLS termination — the server does not handle HTTPS directly
