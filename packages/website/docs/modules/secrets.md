---
description: "Encrypted storage for sensitive values such as API keys and credentials in naturali engine."
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Secrets

Encrypted storage for sensitive values such as API keys and credentials.

## Overview

Secrets belong to a project. Values are encrypted at rest with AES-256-GCM, **never returned**, and can only be replaced. Every response carries `has_value`.

Secrets supply credentials to [AI Providers](./ai-providers.md) at inference time: [Connect Third-Party LLMs - Step 3 (Store provider credentials as secrets)](/docs/tutorials/connect-third-party-llms#step-3--store-provider-credentials-as-secrets) and [Step 4 (Create provider records)](/docs/tutorials/connect-third-party-llms#step-4--create-provider-records).

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Connect Third-Party LLMs - Step 3 (Store provider credentials as secrets)](/docs/tutorials/connect-third-party-llms#step-3--store-provider-credentials-as-secrets)
- [Connect Third-Party LLMs - Step 4 (Create provider records)](/docs/tutorials/connect-third-party-llms#step-4--create-provider-records)
- [Call AWS and GCP APIs from an Agent - Step 2 (Store the AWS credentials as secrets)](/docs/tutorials/call-aws-and-gcp-apis-from-an-agent#step-2--store-the-aws-credentials-as-secrets)

## Data Model

| Field        | Type    | Description                              |
| ------------ | ------- | ---------------------------------------- |
| `id`         | string  | Public identifier (e.g. `sec_…`)         |
| `project_id` | string  | ID of the owning project                 |
| `name`       | string  | Human-readable label                     |
| `has_value`  | boolean | `true` when an encrypted value is stored |
| `created_at` | string  | ISO 8601 creation timestamp              |
| `updated_at` | string  | ISO 8601 last-updated timestamp          |

## Key Concepts

### Secret References (`{{secret:...}}`)

A string field supporting secret references may embed:

```
{{secret:sec_01HXYZ...}}
```

The token, not the value, is stored and echoed by `GET`/`LIST`; it is resolved at the point of use (e.g. before an outbound HTTP request). The token names the secret by id; any other form, such as the secret's name, is `400 INVALID_TEMPLATE_TOKEN` at create/update. The secret must belong to the same project as the resource, else `400 SECRET_NOT_FOUND` at create/update.

Supported fields:

| Resource | Field | Resolved when |
| --- | --- | --- |
| [Tool](./tools.md) (`http`) | `execute.url`, `execute.headers` values | The tool is called |
| [Tool](./tools.md) (`mcp`) | `mcp.url`, `mcp.headers` values | The MCP server is contacted (tool listing and calls) |
| [Trigger](./triggers.md) | `tool_context` values | The trigger fires |

```json
{
  "execute": {
    "url": "https://api.example.com/convert",
    "headers": { "Authorization": "Bearer {{secret:sec_01HXYZ}}" }
  }
}
```

Updating the secret's value rotates the credential for every referencing tool on its next call.

Storing a reference the server later sends outward needs `secrets:UseSecret` on that secret (`srn:project/<project_id>/secret/<secret_id>`): a [tool](./tools.md#secret-references-in-execute), an [agent's inline tool](./agents.md#inline-ephemeral-tool-definitions), a [trigger's `tool_context`](./triggers.md#carrying-tool-context), and an [AI provider](./ai-providers.md) whose `base_url` receives its linked secret. Without it the write is `403 FORBIDDEN`, `meta.secret_ids` naming each secret refused.

For referencing a secret created in the same [Formation](./formations.md) template, see [Sub Expressions](./formations.md#sub-expressions).

### Deletion

Deleting a secret still referenced by AI providers returns `409 Conflict`; `?force=true` cascade-deletes the dependents.

## Configuration

| Environment Variable     | Required | Description                                                                                      |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------ |
| `SECRETS_ENCRYPTION_KEY` | Yes      | 64-character hex string (32 bytes). Used for AES-256-GCM encryption of all stored secret values. Unset or malformed, the server and the worker do not start. |

Generate a key with:

```bash
openssl rand -hex 32
```

## Examples

### Create a secret

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-secret --project-id proj_ABC --name "OpenAI Key" --value "sk-abc123..."
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });

const { data, error } = await naturaliEngine.secrets.createSecret({
  body: { project_id: 'proj_ABC', name: 'OpenAI Key', value: 'sk-abc123...' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/secrets \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"project_id": "proj_ABC", "name": "OpenAI Key", "value": "sk-abc123..."}'
```

</TabItem>
</Tabs>

### Update secret value

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine update-secret --secret-id sec_01 --value sk-abc123...
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.secrets.updateSecret({
  path: { secret_id: 'sec_01' },
  body: { value: 'sk-abc123...' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PATCH https://api.example.com/api/v1/secrets/sec_01 \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"value": "sk-abc123..."}'
```

</TabItem>
</Tabs>
