---
description: "Register and manage LLM provider configurations — model, base URL, and API-key secret — per project in naturali engine."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# AI Providers

Per-project LLM provider configurations: model slug, optional base URL, optional configuration, and an optional link to a [Secret](./secrets.md) that supplies the API key.

## Overview

An AI provider is a named configuration that tells the system how to reach a specific LLM endpoint. A project can have several providers. When a provider is linked to a secret, the secret's decrypted value is passed as the API key when calling the LLM; the key is never exposed through the API. See [Connect Third-Party LLMs - Step 4 (Create provider records)](/docs/tutorials/connect-third-party-llms#step-4--create-provider-records).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Chat with an LLM - Step 3 (Create a local AI provider)](/docs/tutorials/chat-with-llm#step-3--create-a-local-ai-provider)
- [Connect Third-Party LLMs - Step 4 (Create provider records)](/docs/tutorials/connect-third-party-llms#step-4--create-provider-records)
- [Multi-Agent Sonnet with Nested Agent Calls - Step 3 (Create an AI provider)](/docs/tutorials/multi-agent-orchestration#step-3--create-an-ai-provider)

## Data Model

| Field           | Type             | Description                                               |
| --------------- | ---------------- | --------------------------------------------------------- |
| `id`            | string           | Public identifier (e.g. `aip_…`)                          |
| `project_id`    | string           | ID of the owning project                                  |
| `secret_id`     | string \| null   | Public ID of the linked secret, or `null`                 |
| `name`          | string           | Human-readable label                                      |
| `provider`      | `AiProviderSlug` | Provider slug (see below)                                 |
| `default_model` | string           | Default model name sent to the provider API               |
| `base_url`      | string \| null   | Override base URL (optional, useful for self-hosted LLMs) |
| `config`        | object \| null   | Arbitrary provider-specific configuration object          |
| `model_aliases` | object           | Alias → model id sent to the vendor, or `{ ai_provider_id, model }` another provider of the project serves; `{}` when none (see [Model aliases](#model-aliases)) |
| `model_aliases_only` | boolean     | Refuse a model that is not one of `model_aliases` |
| `model_input_modalities` | object  | Model name (or alias) → the input modalities it accepts; `{}` when none (see [Input modalities](#input-modalities)) |
| `model_input_limits` | object  | Model name (or alias) → the input limits it declares; `{}` when none (see [Input limits](#input-limits)) |
| `require_priced_model` | boolean   | Refuse a model call on this provider whose model no price row covers. `false` by default. See [Priced models](./projects.md#priced-models) |
| `created_at`    | string           | ISO 8601 creation timestamp                               |
| `updated_at`    | string           | ISO 8601 last-updated timestamp                           |

### Where a provider record may point

`base_url` and `config` decide the URL the server requests, so both are bounded.

`azure`, `bedrock` and `vertex` have no `base_url`: the SDK builds the endpoint out of
the record — `<location>-aiplatform.googleapis.com`,
`bedrock-runtime.<region>.amazonaws.com`, `<resourceName>.openai.azure.com`. A value
carrying a dot, a slash or an `@` would name a **different server**, reached with the
record's credential. So `config.location`, `config.project`, `config.region` and
`config.resourceName` must each be a single name (letters, digits and hyphens); anything
else is refused with `400 VALIDATION_FAILED` on create and update, and `400
AI_PROVIDER_MISCONFIGURED` when such a record is used.

`base_url` is checked for shape: an absolute `http`/`https` URL with no username or
password (link a secret for the credential). Whether the endpoint may be **reached** is
the deployment's egress rule, evaluated per request against the resolved address: a
`base_url` inside your own network is refused unless the operator lists it in
[`TOOL_EGRESS_ALLOWED_HOSTS`](../self-hosting/configuration.md#outbound-egress), as for
an `http` tool's target.

A record with both a `base_url` and a `secret_id` sends the secret to that URL, so a
create or update that sets either one, leaving the record with both, needs
`secrets:UseSecret` on the secret; without it the write is `403 FORBIDDEN`,
`meta.secret_ids` naming the secret.

A model listing the provider rejects, or answers with more than 8 MiB, answers
`MODEL_LISTING_FAILED` with the provider's status. The provider's response **body** goes to the server log, not to the caller: the
host that wrote it is one the record named.

### Provider Slugs

Valid values for the `provider` field:

| Slug        | Description                |
| ----------- | -------------------------- |
| `openai`    | OpenAI                     |
| `anthropic` | Anthropic                  |
| `google`    | Google Gemini              |
| `xai`       | xAI (Grok)                 |
| `groq`      | Groq                       |
| `ollama`    | Ollama (local)             |
| `azure`     | Azure OpenAI               |
| `bedrock`   | Amazon Bedrock             |
| `vertex`    | Google Vertex AI           |
| `gateway`   | Generic API gateway        |
| `custom`    | Custom / self-hosted model |

A local `ollama` provider needs no linked secret; it uses the server's `OLLAMA_BASE_URL`. See [Chat with an LLM - Step 3 (Create a local AI provider)](/docs/tutorials/chat-with-llm#step-3--create-a-local-ai-provider).

## Key Concepts

### Bedrock authentication

The `bedrock` provider supports two authentication modes, determined by the shape of the linked secret's JSON value.

**IAM credentials** — `accessKeyId`, `secretAccessKey`, and optionally `sessionToken`. The client signs requests with AWS SigV4.

```json
{
  "accessKeyId": "<aws-access-key-id>",
  "secretAccessKey": "<aws-secret-access-key>",
  "sessionToken": "<optional-session-token>"
}
```

**Bedrock API key** — `apiKey` only (format `ABSK…`). The client uses Bearer token authentication via `AWS_BEARER_TOKEN_BEDROCK` ([Amazon Bedrock API keys](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html)).

```json
{ "apiKey": "ABSK..." }
```

> **Important:** Store the secret value as a **JSON object** (shown above) — the only form that supports IAM credentials. A bare `ABSK…` string is also accepted and treated as `{ "apiKey": "<value>" }`.

A record that links no secret would use the default AWS credential chain (environment variables, instance profile, etc.) — the **deployment's** credentials — which a deployment allows only by setting [`AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`](../self-hosting/configuration.md#provider-credentials), and, when [`AI_PROVIDER_AMBIENT_CREDENTIAL_PROJECTS`](../self-hosting/configuration.md#provider-credentials) is set, only in the projects it names. Without it, or in a project it does not name, such a record is refused at create and update with `400 VALIDATION_FAILED`, and with `400 AI_PROVIDER_MISCONFIGURED` when it is used. The same two settings govern `vertex` and `anthropic` below.

A record that links a secret holding neither an `apiKey` nor a complete key pair never falls back to the deployment's credentials, whatever the setting: it is `400 AI_PROVIDER_MISCONFIGURED` at create, update, generation and model listing.

The `region` field in `config` defaults to `us-east-1`.

### Bedrock request path

Bedrock models are built on the **Converse** API — one path for every vendor Bedrock serves, and the reason a cache breakpoint is spelled `cachePoint` on `bedrock` and `cacheControl` on `anthropic`.

Converse is the common denominator, so Anthropic-only features (tool search with `defer_loading`, model betas) are not reachable through it: those are InvokeModel, which the AI SDK exposes as a separate Bedrock path with full Anthropic parity.

When one of those features is wanted, Anthropic models on Bedrock move to InvokeModel and every other vendor stays on Converse. The switch is observable to existing agents: the breakpoint spelling, which features resolve, and how tokens are accounted.

### Vertex AI authentication

The `vertex` provider reaches Gemini models through [Google Vertex AI](https://cloud.google.com/vertex-ai/generative-ai/docs): `google` calls the Gemini Developer API with a plain API key; `vertex` calls a Google Cloud project's regional endpoint and bills through that project (your own GCP project, VPC, and quota).

As with `bedrock`, the authentication mode is determined by the shape of the linked secret's value.

**Service account** — store the JSON key file verbatim as the secret value. The key file names its project, so no extra configuration is needed:

```json
{
  "type": "service_account",
  "project_id": "my-gcp-project",
  "client_email": "vertex@my-gcp-project.iam.gserviceaccount.com",
  "private_key": "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
}
```

**Express-mode API key** — store the key on its own (no JSON wrapper), or as `{ "apiKey": "AIza..." }`. [Vertex AI in express mode](https://cloud.google.com/vertex-ai/generative-ai/docs/start/express-mode/overview) targets a global, project-less endpoint, so `project` and `location` are ignored for this mode.

**Application Default Credentials** — link no secret and the server falls back to [ADC](https://cloud.google.com/docs/authentication/application-default-credentials): `GOOGLE_APPLICATION_CREDENTIALS`, Workload Identity, the GCE/GKE metadata server, or a local `gcloud auth application-default login`. No key material is stored.

Those are the deployment's credentials, so this mode is available only where the operator set [`AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`](../self-hosting/configuration.md#provider-credentials). Without it, a `vertex` record that links no secret is refused at create and update with `400 VALIDATION_FAILED`, and with `400 AI_PROVIDER_MISCONFIGURED` when such a record is used. A record that links a secret holding neither an API key nor a complete service-account key file (`client_email` and `private_key`) never reaches ADC: it is `400 AI_PROVIDER_MISCONFIGURED` at create, update, generation and model listing. It is a setting for a single-tenant deployment: on any other, it lets one project's record generate on the account the server runs as.

#### Federating an AWS identity (naturali engine on ECS or EC2)

ADC also covers naturali engine running on **AWS** reaching Vertex through [workload identity federation](https://cloud.google.com/iam/docs/workload-identity-federation-with-other-clouds): point `GOOGLE_APPLICATION_CREDENTIALS` at the configuration `gcloud iam workload-identity-pools create-cred-config --aws` writes (it holds no secret material) and naturali engine exchanges the task's own AWS identity for a Google access token. naturali engine supplies the AWS half from the **AWS default credential chain** rather than the file's `credential_source`, so an ECS task role (delivered on the container credentials endpoint, which `google-auth-library` cannot read) works and is not replaced by the EC2 instance role.

Requirements: `AWS_REGION` (or `AWS_DEFAULT_REGION`) must be set on the server process (otherwise generations fail with `AI_PROVIDER_MISCONFIGURED`), and the pool provider's attribute condition must admit whichever role the credential chain resolves to (on ECS, the task role). Applies only to the ADC path with an AWS-sourced `external_account` configuration.

The provider's `config` object accepts two fields:

| Field      | Default       | Description                                                                                               |
| ---------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| `project`  | —             | Google Cloud project ID. Falls back to the `project_id` of a service-account secret. Required otherwise. |
| `location` | `us-central1` | Vertex region serving the model, e.g. `europe-west4` or `global`.                                          |

```json
{ "project": "my-gcp-project", "location": "europe-west4" }
```

`config.project` overrides the key file's `project_id`, so one service account can serve models from several projects. When no project can be resolved (no `config.project`, and either no secret or one without `project_id`), creating a generation fails with `AI_PROVIDER_MISCONFIGURED` (`400`).

### Credentials live in a secret

A provider's credential is its linked secret alone, for every `provider`. `config.apiKey` is refused with `400 VALIDATION_FAILED` (`meta.field: "config.apiKey"`) on create, on update, and in a formation's `ai_provider` resource; move the key into a [secret](./secrets.md) and link it with `secret_id`. A stored record carrying one reads it as `{ "no_echo": true }` and takes no update until `config` drops it; a `bedrock` or `vertex` one is refused at generation and model listing with `400 AI_PROVIDER_MISCONFIGURED` rather than signing with the deployment's credentials.

### Anthropic authentication

An `anthropic` record authenticates with the API key in its linked secret. A record that links no secret and sets no `base_url` signs with the **deployment's** Anthropic identity through [workload identity federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation): naturali engine exchanges an OIDC token for a short-lived Anthropic access token, caches it until shortly before it expires, and sends it as `Authorization: Bearer` on generation and model listing. No key material is stored.

The OIDC token is read from `ANTHROPIC_IDENTITY_TOKEN_FILE` when set (a Kubernetes projected token, for example); otherwise AWS STS `GetWebIdentityToken` signs one for the identity the AWS default credential chain resolves to (on ECS, the task role), with audience `https://api.anthropic.com`. That needs outbound web identity federation enabled on the AWS account, `sts:GetWebIdentityToken` on the role, and `AWS_REGION` on the process. The federation itself is configured by [environment variables](../self-hosting/configuration.md#provider-credentials).

These are the deployment's credentials, so the mode is available only where the operator set [`AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`](../self-hosting/configuration.md#provider-credentials). Without it, or without the federation variables, such a record is `400 AI_PROVIDER_MISCONFIGURED` when it generates or lists models; it is still accepted at create and update, so a secret can be linked afterwards. A record with a `base_url` never receives the federated token: it needs a key of its own.

### Listing the models a provider can run

[`GET /api/v1/ai-providers/{ai_provider_id}/models`](/docs/api/ai-providers/list-ai-provider-models) asks the provider which models it can run, using that record's configuration and credentials, and returns provider-native ids — the same strings `default_model` and an agent's `model` carry. A provider with `model_aliases_only: true` answers its [aliases](#model-aliases) instead, without asking the vendor. Reachable models are a property of the **credential**, not the slug.

Each entry carries what the provider reports: `id`, and optionally `display_name`, `vendor`, `input_modalities`, `output_modalities`, `streaming`, `lifecycle` (`active` / `legacy` / `deprecated`) and `inference_types`, plus `input_limits` when the provider record [declares them](#input-limits) for that id. A `lifecycle` other than `active` still serves but should not be pinned by anything new. A Bedrock model whose `inference_types` offers only `inference_profile` must be invoked through a cross-region profile id.

The response is the [list envelope](../api/index.md#pagination). `?q=` keeps models whose `id` or `display_name` contains the text, ignoring case (`?q=sonnet`), and `limit` (default 50, max 100) / `cursor` page the matches. Both apply to the catalogue the provider returned in one call. A request without `limit` gets the first 50 models.

| Provider | Listing | Credential the listing uses |
|---|---|---|
| `openai`, `groq`, `xai`, `gateway`, `custom` | `GET {base_url}/models`, so a self-hosted or proxied endpoint works too | the linked secret — **required** |
| `anthropic` | `GET /v1/models` | the linked secret, else the deployment's [federated identity](#anthropic-authentication) |
| `google` | AI Studio's model list | the linked secret — **required** |
| `vertex` | the Google publisher models the `config.location` region serves | the linked service-account key, else [ADC](https://cloud.google.com/docs/authentication/application-default-credentials) |
| `bedrock` | `ListFoundationModels` in the provider's `config.region` | the linked secret's IAM keys or API key, else the AWS default credential chain |
| `azure`, `ollama` | **unsupported** — Azure lists deployments an operator named, and Ollama lists whatever was pulled onto that host, so neither answers "which models can this provider run" | — |

Listing resolves credentials exactly as generation does, so a record that can generate can list — the deployment's own credentials included, on the same terms: a `bedrock`, `vertex` or `anthropic` record that links none cannot list either, unless the operator set [`AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`](../self-hosting/configuration.md#provider-credentials).

- **A Vertex record needs no `config.project` when its secret is a service-account key**; the key file names its project. `config.project` still overrides it.
- **Vertex express mode cannot list.** The publisher-model listing rejects API keys (Google answers `401 UNAUTHENTICATED`, "API keys are not supported by this API") and an express-mode record holds no other credential. Listing returns `MODEL_LISTING_UNSUPPORTED` naming the reason rather than forwarding that 401.
- **The Vertex list is a per-location publisher catalogue, not a per-project reachability check.** The listing is rooted at `publishers/google`, so `config.location` selects the endpoint and the credential's project decides only who is billed and quota'd. Every location Vertex serves can be listed, including the non-regional ones: `global`, where several current Gemini models are served and which 404s in a region, and the `eu` / `us` data-residency multi-regions. A listed model can still fail at generation time if that project cannot serve it.
- **The Vertex list is advisory.** The endpoint publishes embedding, TTS and classification models next to Gemini with no field distinguishing them, so nothing is filtered out; a listed id can 404 at generation time. For `vertex`, `input_modalities` and `output_modalities` are never reported (the API has no modality field), `streaming` is never reported, and `lifecycle` is `active` only for a model Google marks `GA` — a preview or experimental model reports no `lifecycle`.

Errors: `MODEL_LISTING_UNSUPPORTED` (400) for `azure`, `ollama`, and Vertex express mode; `AI_PROVIDER_MISCONFIGURED` (400) when the record lacks what the listing needs (a Vertex project from either `config.project` or the key file, a Bedrock region, or, for the API-key providers above, a linked secret); `MODEL_LISTING_FAILED` (502) when the provider rejects the request or answers with something other than JSON or over 8 MiB — its own status and message are carried in the error message. Authorized by `ai-providers:ListAiProviderModels` on the provider's project.

#### Listing models before you hold credentials

On a deployment that set [`AI_PROVIDER_ALLOW_AMBIENT_CREDENTIALS`](../self-hosting/configuration.md#provider-credentials), a `bedrock` or `vertex` record with **no linked secret** lists with the server's own credentials, so a vendor's live catalogue can be browsed before any key is provisioned: create a credential-less record naming only the region (or GCP project) and list against it:

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-ai-provider \
  --project-id proj_ABC \
  --name "Bedrock Catalog" \
  --provider bedrock \
  --default-model anthropic.claude-3-5-sonnet-20241022-v2:0 \
  --config '{"region":"us-east-1"}'

naturali-engine list-ai-provider-models --ai-provider-id aip_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const created = await naturaliEngine.aiProviders.createAiProvider({
  body: {
    project_id: 'proj_ABC',
    name: 'Bedrock Catalog',
    provider: 'bedrock',
    default_model: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
    config: { region: 'us-east-1' },
  },
});
if (created.error) throw new Error(JSON.stringify(created.error));

const models = await naturaliEngine.aiProviders.listAiProviderModels({
  path: { ai_provider_id: 'aip_01' },
});
if (models.error) throw new Error(JSON.stringify(models.error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/ai-providers \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Bedrock Catalog",
    "provider": "bedrock",
    "default_model": "anthropic.claude-3-5-sonnet-20241022-v2:0",
    "config": { "region": "us-east-1" }
  }'

curl https://api.example.com/api/v1/ai-providers/aip_01/models \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

The record supplies the region and the IAM scope; the credential comes from the server's instance role. Without that setting the record is refused at creation; give it a key that can call `ListFoundationModels` (or the Vertex publisher listing) and it lists against its own credential.

### Model aliases

`model_aliases` maps a name the provider is used under to the model id the vendor is called with:

```json
{ "default_model": "fast", "model_aliases": { "fast": "gpt-4o-mini", "smart": "gpt-4o" } }
```

Wherever a model is named beside the provider (its `default_model`, an agent's `model`, a [model route](./model-routes.md) target, a chat or chat completion `model`, a formation resource), an alias is accepted and stored as written. Reads, a generation's `output.model`, [usage](./usage.md) events, price rows and traces answer the alias; only the vendor call uses the id. A name that is not an alias reaches the vendor as written.

`model_aliases_only: true` closes the catalog: a model that is not one of the aliases is `400 MODEL_NOT_OFFERED`, with `meta.ai_provider_id` and `meta.model`. It is refused on the write that names it (the provider's own `default_model`, an agent, a chat, a model route target, and those resources in a formation) and on any call that would send it. Closing a catalog does not re-check what is already stored: a stored non-alias model is refused when it is called. Setting either field needs `ai-providers:UpdateAiProvider`.

On a closed catalog the [model listing](#listing-the-models-a-provider-can-run) answers the aliases, sorted, each as an entry carrying only `id`, without calling the vendor; any provider type lists this way. An open catalog's listing answers the vendor's ids, not the aliases.

#### Forwarding an alias to another provider

An alias may map to `{ ai_provider_id, model }`: another provider of the same project serves it, called with that provider's endpoint and credential and `model` as the vendor id. One provider id then offers models served by several sources:

```json
{
  "provider": "openai",
  "default_model": "fast",
  "model_aliases_only": true,
  "model_aliases": {
    "fast": { "ai_provider_id": "aip_source_a", "model": "gpt-4o-mini" },
    "smart": { "ai_provider_id": "aip_source_b", "model": "claude-sonnet-4" }
  }
}
```

- Everything but the vendor call answers the forwarding provider and the alias: reads, `output.model`, usage events (`ai_provider_id` and `model`), its [price overrides](#price-overrides) (priced by alias) and traces.
- Errors name the forwarding provider and the alias only: `MODEL_NOT_OFFERED`, `MODEL_NOT_PRICED`, and `AI_PROVIDER_ERROR`, which keeps the vendor's status code (`meta.provider_status_code`) but never its message or body. A target that no longer resolves or cannot build is `400 AI_PROVIDER_MISCONFIGURED`.
- A provider with `model_aliases_only: true` whose every alias forwards carries no credential of its own.
- A forward is one hop: the target forwards nothing, is not the provider itself, and a provider other providers forward to may not forward. A target outside the project is refused. Each is `400 VALIDATION_FAILED` on the write.
- A provider an alias forwards to cannot be deleted ([below](#deleting-a-provider)).
- A project a forwarding provider is [shared](#sharing-a-provider) with generates on its aliases through that share alone; the targets stay in the provider's project and are not shared.

### Input modalities

`model_input_modalities` declares what each model reads: a map from a model name, or an alias, to a list of `text`, `image`, `file` (a document, such as a PDF), `audio` and `video`.

```json
{ "model_input_modalities": { "gpt-4o": ["text", "image", "file"] } }
```

- A message [`file` part](./agents.md#file-parts) of a modality its model lacks is refused with `400 INPUT_MODALITY_UNSUPPORTED` before the provider is called.
- A model absent from the map is sent every part; the provider answers for what it cannot read.
- An unknown modality is `400 VALIDATION_FAILED` on the write. `PATCH` replaces the whole map; `null` clears it.
- A [model route](./model-routes.md#input-modalities) sends a call only to targets that read its input.
- A [shared](#sharing-a-provider) provider shows its grantee the map.

### Input limits

`model_input_limits` declares what each model reads per request: a map from a model name, or an alias, to positive integers.

| Limit | Holds |
| --- | --- |
| `max_bytes` | Bytes per file part, by modality: `image`, `file`, `audio`, `video` |
| `max_duration_seconds` | Seconds per file part, by modality: `audio`, `video` |
| `max_pages` | Pages per PDF file part |
| `max_parts` | File parts per request, across every message and tool result |

```json
{
  "model_input_limits": {
    "claude-sonnet": { "max_bytes": { "image": 5242880 }, "max_pages": 100 },
    "whisper-large": { "max_duration_seconds": { "audio": 600 } }
  }
}
```

- A request over a limit is refused with `400 INPUT_LIMIT_EXCEEDED` before the provider is called. `meta` names the `model`, the `limit`, the part's `modality`, the declared `max`, the request's `value`, and the `part` (`message_index`, `part_index`, `content_index` inside a tool result, `file_id` for a stored file).
- `message_index` counts the conversation's messages the model is sent: the request's (or the stored history), then the turn's assistant and tool messages. An agent's `instructions` and other system content are never counted.
- A limit a model omits is not checked, nor is a part sent by URL, whose bytes the runtime never holds.
- `max_duration_seconds` is read from the part's container headers: WAV, MP3, AAC (ADTS), FLAC, Ogg Opus or Vorbis, MP4/MOV/M4A and Matroska/WebM. A part whose duration cannot be read is refused with `400 MEDIA_PARSE_FAILED` before the provider is called; `meta` names the `model`, the `limit`, the `modality` and the `part`.
- The model listing serves each model's declaration as `input_limits`, so a catalog reads the limits the gate enforces.
- An unknown limit or modality, or a value that is not a positive integer, is `400 VALIDATION_FAILED` on the write. `PATCH` replaces the whole map; `null` clears it.
- A [model route](./model-routes.md) target over its limit refuses the call; targets are not filtered by limits.
- A [shared](#sharing-a-provider) provider shows its grantee the map.

### Requiring a priced model

`require_priced_model: true` on a provider refuses, with `409 MODEL_NOT_PRICED`, any model call on that provider (agent generation, chat completion, memory extraction, `llm_judge` scorer) whose model no price row covers, before the provider is called. It holds that provider alone: another provider of the project runs unpriced unless the [project's own flag](./projects.md#priced-models) is set. A route target is held when its provider sets it. Setting it needs `ai-providers:UpdateAiProvider`.

### Price overrides

A **per-provider price override** is a [price-book](./usage.md#pricebook) row bound to a specific AI provider (an enterprise-negotiated rate, a gateway with markup) that wins over the global default when [usage](./usage.md) cost is computed for that provider. Manage them with:

- [`GET /api/v1/ai-providers/{ai_provider_id}/prices`](/docs/api/ai-providers/get-ai-provider-prices) — list this provider's overrides
- [`PUT /api/v1/ai-providers/{ai_provider_id}/prices`](/docs/api/ai-providers/update-ai-provider-prices) — upsert them, keyed on `(model, effective_from)`

Both are authorized on the provider (`ai-providers:GetAiProviderPrices` / `ai-providers:ManageAiProviderPrices`), so one project never sees another's rates; each override is named `srn:project/<project_id>/ai_provider/<ai_provider_id>/price/<price_id>` ([Price books](./iam.md#price-books)). The `provider` slug is taken from the AI provider itself; supply the model, rates, and `effective_from`. `effective_from` must be in the future once the `(model, component)` has a price row (past prices are immutable; ship corrections as new future-dated rows), but a **first** price for a `(model, component)` nothing prices yet may be dated now or earlier, so a generation before the row lands is not metered at zero permanently. A refused row is named in `error.meta` (`provider`, `model`, `component`, `effective_from`). See [Usage - Pricing](./usage.md#pricing) for how the effective price is chosen and frozen onto each meter.

### Sharing a provider

A provider is a [shareable type](./shares.md#shareable-types): a share granting `ai-providers:UseAiProvider` lets the grantee project generate through it without a provider record of its own. See [Using a shared AI provider](./shares.md#using-a-shared-ai-provider).

### Deleting a provider

[`DELETE /api/v1/ai-providers/{ai_provider_id}`](/docs/api/ai-providers/delete-ai-provider) classifies everything that references the provider into two kinds:

| Dependent | Kind | Behavior |
|---|---|---|
| Chats, agents of the provider's project | **Live reference** | Always block with `409`. `force` does **not** override them — delete or repoint each resource first. |
| [Model routes](./model-routes.md) whose targets name the provider | **Live reference** | Always block with `409`. A target references its provider by id inside the route's `targets`, so no foreign key protects it — the guard is explicit. Repoint or delete the route first. |
| Providers whose `model_aliases` [forward to it](#forwarding-an-alias-to-another-provider) | **Live reference** | Always block with `409`, listed in `ai_provider_ids`. Repoint or remove those aliases first. |
| Price overrides | **Soft dependent** | Block with `409` unless `force=true`, which **deletes** the overrides (meaningless without the provider). |
| Shares another project has accepted | **Soft dependent** | Block with `409` unless `force=true`, which **revokes** them. The grantee's agents and chats pinned to the provider then fall back to their project's default route. |
| Usage/generation records | **Soft dependent** | Block with `409` unless `force=true`, which **unlinks** them, preserving the row, its as-billed receipt and its `ai_provider_id` ([Usage](./usage.md#attribution-outlives-deletion)). |

A delete with no dependents (or `force=true` and only soft dependents) returns `204`. On a `409` the response carries `error.code = "AI_PROVIDER_HAS_DEPENDENTS"` and an `error.meta` describing what blocked it:

```json
{
  "error": {
    "code": "AI_PROVIDER_HAS_DEPENDENTS",
    "message": "AI provider 'aip_01' is in use by 2 chat(s), 1 agent(s) ...",
    "meta": {
      "chat_count": 2, "chat_ids": ["chat_01", "chat_02"],
      "agent_count": 1, "agent_ids": ["agent_01"],
      "model_route_count": 0, "model_route_ids": [],
      "ai_provider_count": 0, "ai_provider_ids": [],
      "price_override_count": 0, "usage_event_count": 0,
      "accepted_share_count": 0,
      "forcible": false
    }
  }
}
```

`forcible` is `true` only when the block comes solely from soft dependents, so a `force=true` retry would succeed. The `*_ids` arrays sample up to 20 offending IDs; the `*_count` fields report the true totals.

## Examples

### Create an AI provider

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-ai-provider \
  --project-id proj_ABC \
  --name "OpenAI GPT-4o" \
  --provider openai \
  --default-model gpt-4o \
  --secret-id sec_01
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.aiProviders.createAiProvider({
  body: {
    project_id: 'proj_ABC',
    name: 'OpenAI GPT-4o',
    provider: 'openai',
    default_model: 'gpt-4o',
    secret_id: 'sec_01',
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/ai-providers \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "OpenAI GPT-4o",
    "provider": "openai",
    "default_model": "gpt-4o",
    "secret_id": "sec_01"
  }'
```

</TabItem>
</Tabs>

### List providers in a project

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-ai-providers --project-id proj_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data, error } = await naturaliEngine.aiProviders.listAiProviders({
  query: { project_id: 'proj_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/ai-providers?project_id=proj_ABC \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Set a per-provider price override

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-ai-provider-prices \
  --ai-provider-id aip_ABC \
  --prices '[{"model":"gpt-4o","input_price_per_m":5,"output_price_per_m":15,"effective_from":"2099-01-01T00:00:00.000Z"}]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.aiProviders.updateAiProviderPrices({
  path: { ai_provider_id: 'aip_ABC' },
  body: {
    prices: [
      {
        model: 'gpt-4o',
        input_price_per_m: 5,
        output_price_per_m: 15,
        effective_from: '2099-01-01T00:00:00.000Z',
      },
    ],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PUT https://api.example.com/api/v1/ai-providers/aip_ABC/prices \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "prices": [
      {
        "model": "gpt-4o",
        "input_price_per_m": 5,
        "output_price_per_m": 15,
        "effective_from": "2099-01-01T00:00:00.000Z"
      }
    ]
  }'
```

</TabItem>
</Tabs>
