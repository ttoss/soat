---
description: 'HTTP callbacks that deliver signed event notifications when project resources change.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Webhooks

HTTP callbacks that deliver signed event notifications when project resources change.

## Overview

A webhook is project-scoped: a URL, an [event filter](#event-filter) and the [policies](#policy-ids-and-the-read-guard) whose read grant decides what it may receive. Matching events are dispatched automatically, retried up to three times, recorded as a row before the first HTTP attempt (see [Delivery durability](#delivery-durability)), and signed with HMAC-SHA256.

Webhooks are **outbound**. For the **inbound** direction (an external system activating an orchestration, agent, or tool) see [Triggers](./triggers.md), whose `webhook` starter verifies an incoming HMAC signature the same way.

To start work inside naturali engine when an event fires, bind an [`event` trigger](./triggers.md#event-triggers) to the pattern instead of pointing a webhook at your own inbound hook: no public URL, signature, or second retry policy.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

## Related Tutorials

- [Chat with an LLM - Step 8 (Start a local webhook listener)](/docs/tutorials/chat-with-llm#step-8---start-a-local-webhook-listener)
- [Chat with an LLM - Step 9 (Create a session webhook subscription)](/docs/tutorials/chat-with-llm#step-9---create-a-session-webhook-subscription)
- [Chat with an LLM - Step 11 (Verify delivery)](/docs/tutorials/chat-with-llm#step-11---verify-delivery-and-final-assistant-message)

## Data Model

### Webhook

| Field             | Type             | Description                                                                                     |
| ----------------- | ---------------- | ----------------------------------------------------------------------------------------------- |
| `id`              | string           | Public identifier                                                                               |
| `project_id`      | string           | ID of the owning project                                                                        |
| `policy_ids`      | string[]         | Required, at least one: the [policies](./policies.md) whose read grant decides what it receives |
| `name`            | string           | Human-readable name                                                                             |
| `description`     | string \| null   | Optional description                                                                            |
| `url`             | string           | HTTPS endpoint that receives deliveries                                                         |
| `events`          | string[]         | Event type patterns it receives                                                                 |
| `event_resources` | string[] \| null | SRN patterns the event's resource must match; null matches any resource in the project          |
| `event_data`      | object \| null   | A [structured filter](./documents.md#metadata-filters) the event's `data` must match            |
| `active`          | boolean          | Whether the webhook is enabled                                                                  |
| `secret`          | string           | Returned only on create and secret rotation                                                     |
| `created_at`      | string           | ISO 8601 creation timestamp                                                                     |
| `updated_at`      | string           | ISO 8601 last-updated timestamp                                                                 |

### Webhook Delivery

| Field             | Type                                | Description                                                                                                                                                             |
| ----------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | string                              | Public identifier                                                                                                                                                       |
| `webhook_id`      | string                              | Public ID of the webhook this delivery belongs to                                                                                                                       |
| `event_type`      | string                              | The event type that triggered the delivery                                                                                                                              |
| `payload`         | object                              | The [event envelope](#event-payload) that was sent                                                                                                                      |
| `status`          | `queued` \| `completed` \| `failed` | Delivery outcome                                                                                                                                                        |
| `status_code`     | number \| null                      | HTTP response status code                                                                                                                                               |
| `attempts`        | number                              | Number of delivery attempts made                                                                                                                                        |
| `last_attempt_at` | string \| null                      | Timestamp of the most recent attempt                                                                                                                                    |
| `next_attempt_at` | string \| null                      | When the next attempt becomes due; null once the delivery completed or exhausted its attempts                                                                           |
| `response_body`   | string \| null                      | First 1 KB of the response body returned by the receiver, or, for a delivery closed without an attempt, the reason as a [recorded failure](/docs/api#recorded-failures) |
| `created_at`      | string                              | ISO 8601 creation timestamp                                                                                                                                             |
| `updated_at`      | string                              | ISO 8601 last-updated timestamp                                                                                                                                         |

## Key Concepts

### Event Filter

A webhook receives an event when its type matches any `events` item, **and** its resource matches any `event_resources` item (absent = any resource in the project), **and** its `data` matches `event_data`, **and** its [`policy_ids`](#policy-ids-and-the-read-guard) may read the resource. It is the same filter an [`event` trigger](./triggers.md#event-triggers) uses, field for field:

```json
{
  "name": "large-ready-files",
  "url": "https://example.com/hook",
  "events": ["files.*"],
  "event_resources": ["srn:project/proj_ABC/file/*"],
  "event_data": { "size": { "gte": 1000 } },
  "policy_ids": ["pol_ABC"]
}
```

An `event_resources` item is an [SRN pattern](./iam.md), matched as a policy resource is: against the event's `srn`, any of its ancestors, and for a document or file its path alias, `srn:project/<project>/path/<segments>`. A child resource is named under its parent, so `srn:project/proj_ABC/workflow/wfl_XYZ` matches every task of that workflow. A conversation message is named by its document, `srn:project/<project>/document/<document_id>`, with that document's path alias. On a move, the path the resource left matches too: `srn:project/proj_ABC/path/reports/**/*` receives a document entering `/reports/` and one leaving it.

`event_data` is the [structured filter](./documents.md#metadata-filters) grammar: a top-level field to a value, or to `in`, `gt`, `gte`, `lt`, `lte`, `prefix`, ANDed across fields; an absent field never matches. On update, `null` clears `event_resources` or `event_data`. An invalid SRN pattern or filter is `400 VALIDATION_FAILED`.

#### Event Patterns

An event is named `<resource type, plural>.<verb>` (`files.created`, `generations.completed`), so `<plural>.*` matches exactly one resource type's events. Patterns are dot-separated:

| Pattern         | Matches                           |
| --------------- | --------------------------------- |
| `files.created` | Exactly the `files.created` event |
| `files.*`       | Any event starting with `files.`  |
| `*`             | Every event in the project        |

Every event is listed in the [Webhook Events Reference](../webhook-events.md), generated from the event registry. A pattern whose first segment is a platform namespace must resolve to a registered event (`files.creatd` is `400 INVALID_EVENT_PATTERN`); so does a namespace the deployment [registers](./iam.md#registered-events), whose events a webhook receives like platform ones; a name outside every such namespace (`orders.shipped`) is accepted, since an orchestration [`emit_event` node](./orchestrations.md#emitting-events) emits names naturali engine does not own. Example: [Chat with an LLM - Step 9 (Create a session webhook subscription)](/docs/tutorials/chat-with-llm#step-9---create-a-session-webhook-subscription).

### Delivery

A matching event is delivered as an HTTP POST with these headers ([`NATURALI_ENGINE_HEADER_PREFIX`](../self-hosting/configuration.md#header-prefix) replaces `X-Naturali-Engine-`):

| Header             | Description                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `X-Naturali-Engine-Event`     | The event type (e.g., `files.created`)                                                                        |
| `X-Naturali-Engine-Delivery`  | Unique delivery ID; a redelivery has its own                                                                  |
| `X-Naturali-Engine-Event-Id`  | The event's `id`, the same on every delivery and redelivery of one event                                      |
| `X-Naturali-Engine-Signature` | Timestamped signature, `t=<unix>,v1=<hex>` — see [Signature verification](#secret-and-signature-verification) |

Deliveries are retried up to three times; each attempt is recorded in the delivery log. See [Chat with an LLM - Step 11 (Verify delivery)](/docs/tutorials/chat-with-llm#step-11---verify-delivery-and-final-assistant-message). Test locally with [`naturali-engine listen`](../cli/usage.md#testing-webhooks-locally).

### Where a webhook may point

`url` must be an absolute `http`/`https` URL without a username or password (a credential in a URL is echoed by every log line naming it); otherwise `400 VALIDATION_FAILED` on create and update.

The address the hostname **resolves to** passes the deployment's egress rule, re-checked on every redirect hop. A URL resolving inside the deployment's own network (loopback, RFC1918, link-local/cloud metadata, CGNAT, documentation ranges, IPv6 ULA and site-local, Teredo, 6to4), or naming a local host (`localhost`, `*.local`, `*.internal`), is refused unless listed in [`TOOL_EGRESS_ALLOWED_HOSTS`](../self-hosting/configuration.md#outbound-egress).

Such a delivery is closed as `failed` without a retry, `attempts` still `0`, its [recorded failure](/docs/api#recorded-failures) in `response_body`. `response_body` holds at most the first kilobyte of a real endpoint's answer; the rest is never read.

### Delivery durability

A delivery row (payload and next due time) is written **before** the first HTTP request; every later attempt is claimed from that row by a background sweep.

- **A restart does not lose a delivery.** A row left `queued` by a killed process is picked up once its lease expires (about a minute).
- **Retries are spaced.** Exponential backoff with jitter (roughly 1s, then 2s); `next_attempt_at` says when the next is due.

After three failed attempts the delivery is marked `failed` and is not retried automatically. Use [redelivery](#redelivery) to send it again.

**Where the guarantee starts.** The row is inserted in a short in-memory step after the producing write commits: the server matches subscriptions and inserts the delivery rows. A database blip there is retried, and a failure outliving the retries is counted and printed to stderr; a process killed inside that sub-second window loses the event, and no redelivery can recover it. Closing the window would require writing the row in the same transaction as the change.

### Redelivery

[`POST /api/v1/webhook-deliveries/{delivery_id}/redeliver`](/docs/api/webhooks/redeliver-webhook-delivery) queues a stored payload to be sent again.

It creates a **new** delivery record, so the failed attempt stays in the history. Returns `202 Accepted` with the new delivery; poll its `status` for the outcome. The copy sends the stored payload unchanged, so its `id` and `X-Naturali-Engine-Event-Id` match the original's while `X-Naturali-Engine-Delivery` differs.

### Event Payload

The body is a **snake_case** JSON envelope, the same one an [`event` trigger](./triggers.md#event-triggers) receives as its input:

| Field           | Type   | Description                                                  |
| --------------- | ------ | ------------------------------------------------------------ |
| `id`            | string | The event's identity, shared by every delivery of it         |
| `event`         | string | Event type, e.g. `files.created`                             |
| `project_id`    | string | Public ID of the project the event belongs to                |
| `resource_type` | string | Type of the resource that changed, e.g. `file`               |
| `resource_id`   | string | Public ID of the resource that changed                       |
| `srn`           | string | The resource's SRN, nested under its parent for a child      |
| `path`          | string | A document's or file's path                                  |
| `previous_path` | string | The path a document or file left, on a move                  |
| `data`          | object | The resource named by `resource_id`, as its `GET` returns it |
| `timestamp`     | string | ISO 8601 timestamp of the event                              |

```json
{
  "id": "0b8e7a52-5c1e-4f0e-9a43-3f6f2b8d9c11",
  "event": "files.created",
  "project_id": "proj_a1b2c3d4",
  "resource_type": "file",
  "resource_id": "file_e5f6g7h8",
  "srn": "srn:project/proj_a1b2c3d4/file/file_e5f6g7h8",
  "path": "/reports/report.pdf",
  "data": {
    "id": "file_e5f6g7h8",
    "project_id": "proj_a1b2c3d4",
    "filename": "report.pdf"
  },
  "timestamp": "2026-01-31T12:00:00.000Z"
}
```

`data` is the record the module's `GET` answers for `resource_type`/`resource_id`, from the same mapper, so `data.id` is `resource_id` and no follow-up `GET` is needed. A fact the event knows beyond the record rides beside the record's own keys, in snake_case (`tasks.transitioned` adds `transition` and `from_state`); each module's events section lists them. A deletion carries the record as it stood before the delete.

Two resources read differently: a [conversation message](./conversations.md#conversation-message) has no `id` and is named by its `document_id`, with `conversation_id` beside it; a [document](./documents.md) is carried without its `content`. An orchestration [`emit_event`](./orchestrations.md#emitting-events) node's event carries whatever its template wrote.

A subscriber can receive one event more than once: a retry after a lost answer, or a [redelivery](#redelivery). Deduplicate on `id` (or `X-Naturali-Engine-Event-Id`), never on `X-Naturali-Engine-Delivery`.

### Secret and Signature Verification

Each webhook has a secret generated at creation, returned on create and rotation, or via [`GET /api/v1/webhooks/{webhook_id}/secret`](/docs/api/webhooks/get-webhook-secret) (requires `webhooks:GetWebhookSecret`).

It is stored AES-256-GCM encrypted like [secrets](./secrets.md), keyed by `SECRETS_ENCRYPTION_KEY`, and decrypted only to sign deliveries or to answer that route. See [Configuration](/docs/self-hosting/configuration) for the impact of losing the key.

A stored secret that is not valid ciphertext (encrypted under a changed `SECRETS_ENCRYPTION_KEY`) is refused: `GET .../secret` answers `500 SECRET_NOT_DECRYPTABLE`, and a delivery is recorded `failed` with `attempts: 0` and the error in `response_body` rather than sent unsigned. Rotate the secret or restore the key.

#### Verifying `X-Naturali-Engine-Signature`

The header carries two comma-separated elements: `t`, the Unix timestamp (in seconds) at which the attempt was signed, and `v1`, the HMAC-SHA256 hex digest of `<t>.<raw body>`.

```
X-Naturali-Engine-Signature: t=1769865600,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
```

The timestamp bounds replay: reject a `t` outside your tolerance window. Verify **before** trusting the body, with a constant-time compare.

```js
const crypto = require('crypto');

const TOLERANCE_SECONDS = 300;

// `body` must be the raw request body, exactly as received — parsing and
// re-serializing it changes the bytes and the digest will not match.
const isValid = (secret, body, header) => {
  const elements = Object.fromEntries(
    header.split(',').map((part) => part.split('='))
  );
  const { t, v1 } = elements;
  if (!t || !v1) return false;

  // Reject anything too old (a replay) or too far in the future (a skewed clock).
  if (Math.abs(Date.now() / 1000 - Number(t)) > TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${t}.${body}`)
    .digest('hex');

  const received = Buffer.from(v1, 'hex');
  const computed = Buffer.from(expected, 'hex');
  if (received.length !== computed.length) return false;
  return crypto.timingSafeEqual(computed, received);
};
```

Each attempt is signed when sent, so a retry carries a fresh timestamp.

### Policy IDs and the Read Guard

A delivery happens when nobody is present, so a webhook carries its own identity: `policy_ids`, at least one [policy](./policies.md), a grant ([Grant and caps](./iam.md#grant-and-caps)). An event is delivered only when those policies allow reading its resource (the resource's `Get` action, such as `files:GetFile`, on the event's `srn` and current path; a custom `emit_event` event is about its run, `orchestrations:GetRun`; a [registered event](./iam.md#registered-events), its registered `read_action`), so a webhook never learns of a resource its identity cannot see, nor of one moved out of the path it reads. The guard is evaluated per event, so editing or detaching a policy takes effect on the next one.

- Every create and update needs a caller who holds every grant of the policies the webhook carries after the write, inside its project, else `403 POLICY_GRANT_NOT_HELD`: repointing `url` is checked like attaching them. Editing an attached policy is checked the same way in every project a webhook carries it.
- A create or update leaving the webhook subscribed to a platform namespace its `policy_ids` cannot read is `400 EVENTS_UNREADABLE`, by the rule [event triggers](./triggers.md#event-triggers) follow.
- A policy a webhook names cannot be deleted (`409 POLICY_HAS_DEPENDENTS`, `meta.webhook_sample`).
- Missing or empty `policy_ids` is `400 VALIDATION_FAILED`; a policy id that does not exist is `400 POLICY_NOT_FOUND`.

### Formation Support

A [Formation](./formations.md) can create webhooks, with the same fields; the deploying caller must hold the grants of `policy_ids` (`{ "ref": "LogicalId" }` names a policy in the template). Capture the webhook's id as an output; read its secret from [`GET /api/v1/webhooks/{webhook_id}/secret`](/docs/api/webhooks/get-webhook-secret):

```json
{
  "resources": {
    "HookReader": {
      "type": "policy",
      "properties": {
        "document": {
          "statement": [
            {
              "effect": "Allow",
              "action": ["files:GetFile"],
              "resource": ["srn:project/proj_V1StGXR8Z5jdHi6B"]
            }
          ]
        }
      }
    },
    "MyWebhook": {
      "type": "webhook",
      "properties": {
        "name": "my-hook",
        "url": "https://example.com/hook",
        "events": ["*"],
        "policy_ids": [{ "ref": "HookReader" }]
      }
    }
  },
  "outputs": {
    "webhookId": { "ref": "MyWebhook" }
  }
}
```

## Examples

### Create a webhook

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-webhook \
  --project-id proj_ABC \
  --name "My Webhook" \
  --url https://example.com/hook \
  --events "sessions.*" \
  --policy-ids '["pol_ABC"]'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: 'sk_...',
});

const { data, error } = await naturaliEngine.webhooks.createWebhook({
  body: {
    project_id: 'proj_ABC',
    name: 'My Webhook',
    url: 'https://example.com/hook',
    events: ['sessions.*'],
    policy_ids: ['pol_ABC'],
  },
});
if (error) throw new Error(JSON.stringify(error));
// data.secret is returned only at creation — store it securely
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/webhooks \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "My Webhook",
    "url": "https://example.com/hook",
    "events": ["sessions.*"],
    "policy_ids": ["pol_ABC"]
  }'
```

</TabItem>
</Tabs>

### List webhooks

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-webhooks --project-id proj_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.webhooks.listWebhooks({
  query: { project_id: 'proj_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl https://api.example.com/api/v1/webhooks?project_id=proj_ABC \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>

### Redeliver a failed delivery

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine redeliver-webhook-delivery --delivery-id wh_deliv_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.webhooks.redeliverWebhookDelivery({
  path: { delivery_id: 'wh_deliv_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
// data is a new queued delivery — poll it to see the outcome
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/webhook-deliveries/wh_deliv_ABC/redeliver \
  -H "Authorization: Bearer <token>"
```

</TabItem>
</Tabs>
