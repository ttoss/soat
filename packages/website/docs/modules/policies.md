---
description: 'Reusable IAM policy documents, global or owned by a project or organization, attached to users, keys, agents, triggers and webhooks and evaluated per request.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Policies

Reusable IAM policy documents, global or owned by one project or [organization](./organizations.md), evaluated at request time.

## Overview

A Policy is a named [policy document](./iam.md#policy-documents), **global**, a **project policy** or an **organization policy** (see [Project and Global Policies](#project-and-global-policies) and [Organization Policies](#organization-policies)), attached to the carriers [Grant and caps](./iam.md#grant-and-caps) lists, each as its grant or a cap. Filter the listing by project, by organization, to the global policies (`scope=global`), or (unrestricted admin) by user. Ids are prefixed `pol_`. A policy a stored carrier names cannot be deleted (`409 POLICY_HAS_DEPENDENTS`, a `meta.<carrier>_sample` per carrier); detach it first. Deleting a policy an [actor token](./actor-tokens.md#the-token-grant) names revokes that actor token instead. Whoever creates or edits a trigger, agent, webhook, user, eval, decider, ingestion rule, memory rule, playbook or actor token holds every grant of the policies it carries after the write, whichever fields the write names (`403 POLICY_GRANT_NOT_HELD`). Editing a policy a trigger, an agent, a webhook, an API key or a user carries needs an editor who holds its new grants where that carrier acts (`403 POLICY_GRANT_NOT_HELD`, see [Execution Identity](./triggers.md#execution-identity)): the resource's or a project-scoped key's project, else every project, which a project policy narrows to its own. A key narrowed by `policy_ids` therefore cannot widen its own policy. A condition value may name [`${iam:ActorId}`](./iam.md#policy-variables); where nothing binds it, a `Deny` naming it applies and an `Allow` grants nothing.

> See the [Permissions Reference](../permissions.md) for the IAM action strings for this module.

How authority is formed, stored and narrowed: [The Permission Model](../advanced/permission-model.md).

## Related Tutorials

- [Permissions in Practice - Step 4 (Create policies)](/docs/tutorials/permissions#step-4--create-policies)
- [Permissions in Practice - Step 5 (Attach policies to users)](/docs/tutorials/permissions#step-5--attach-policies-to-users)
- [Agent Builtin Tools and Preset Parameters - Step 5 (Create user alice with a restricted policy)](/docs/tutorials/agent-builtin-tools#step-5--create-user-alice-with-a-restricted-policy)

## Data Model

| Field             | Type    | Description                                                                                                            |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| `id`              | string  | Public identifier prefixed with `pol_`                                                                                 |
| `project_id`      | string  | Owning project; `null` for a global policy                                                                             |
| `organization_id` | string  | Owning organization; `null` unless an organization policy                                                              |
| `name`            | string  | Human-readable policy name                                                                                             |
| `description`     | string  | Optional description                                                                                                   |
| `document`        | object  | Policy document (see [IAM](./iam.md))                                                                                  |
| `published`       | boolean | A global policy every tenant credential may read; always `false` on a project or organization policy (default `false`) |
| `created_at`      | string  | ISO 8601 creation timestamp                                                                                            |
| `updated_at`      | string  | ISO 8601 last-updated timestamp                                                                                        |

## Key Concepts

### Policy Document

Each statement has an `effect` (`Allow` or `Deny`), `action` strings, and optional `resource` SRNs.

```json
{
  "statement": [
    {
      "effect": "Allow",
      "action": ["documents:GetDocument", "documents:ListDocuments"],
      "resource": ["srn:project/proj_ABC/document"]
    }
  ]
}
```

A `Deny` statement may carry a `denial` naming the code and message its refusal answers; only an unrestricted admin writes one ([IAM — Denial codes](./iam.md#denial-codes)).

Format and evaluation: [IAM — Policy Documents](./iam.md#policy-documents). Example: [Permissions in Practice - Step 4 (Create policies)](/docs/tutorials/permissions#step-4--create-policies).

### Project and Global Policies

|                            | Project policy (`project_id` set)                                                                            | Global policy (`project_id` `null`)                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Created by                 | a caller holding `policies:CreatePolicy` in the project                                                      | the unrestricted admin only                                                                                                                                   |
| Read                       | `policies:ListPolicies`, `policies:GetPolicy` in the project                                                 | the unrestricted admin; once `published`, any caller holding them in a project, or `organizations:ListPolicies`, `organizations:GetPolicy` in an organization |
| Edit, delete               | `policies:UpdatePolicy`, `policies:DeletePolicy` in the project                                              | the unrestricted admin only                                                                                                                                   |
| `Allow` resources          | its own project's names, `srn:project/<project_id>/...`, or another project's shareable resource, else `400` | any                                                                                                                                                           |
| Carried in `policy_ids` by | any [carrier](./iam.md#grant-and-caps) of the same project                                                   | any [carrier](./iam.md#grant-and-caps), in any project                                                                                                        |

- `POST` with `project_id`, or with a project-scoped API key (its project is the default), creates a project policy; without either, a global one. The project never changes; deleting the project deletes its policies.
- A `policy` resource in a [formation](./formations.md) is a project policy of the formation's project.
- Every policy has an owner, which bounds where its `Allow`s act: a project policy its project, a global one the top level. An `Allow` acts only within its owner's reach: a project policy reaches everything under `srn:project/<project_id>`, and another project's shareable resource only through an accepted [share](./shares.md). `*` and an `Allow` with no `resource` mean that reach; the document is stored as written.
- An `Allow` naming anything beyond its owner's reach (another project's non-shareable resource, a project glob, an organization) is refused (`400 VALIDATION_FAILED`, `meta.details`), each refusal naming the forms an `Allow` resource takes. A `Deny` may name anything and applies wherever it matches.
- Listing returns only the projects' policies the caller may list; the unrestricted admin also sees global ones. [`GET /api/v1/policies?scope=global`](/docs/api/policies/list-policies) lists only the global policies: every one to the unrestricted admin, the published ones to the other callers who read one. It takes no `project_id` or `user_id` (`400 VALIDATION_FAILED`). With an `organization_id`, the read is authorized on that organization's `organizations:ListPolicies`, as an [organization policy](#organization-policies) listing is: `404` for an organization beyond the caller's reach, `403` naming the action within it.
- A global policy is private until the unrestricted admin sets `published` on it (`POST`, or `PUT` to set or clear it); a published one carries no tenant data. `published` on a project or organization policy is `400 VALIDATION_FAILED`.
- A project policy read outside the caller's reach is `404`, and so is a `GET`, `PUT` or `DELETE` of an id that names no policy. An unpublished global policy is `404` to anyone but the unrestricted admin, as an unknown id is. A published one is `403` to a `GET` from a caller holding the read nowhere, and to a `PUT` or `DELETE` from anyone but the unrestricted admin.
- Every resource carrying `policy_ids` (or a project's `agent_policy_ids`) checks it the same way on create, update and formation apply: a value that is not a list of non-empty ids is `400 VALIDATION_FAILED` (`meta.field` names the field), an id that names no policy is `400 POLICY_NOT_FOUND`, and one naming another project's policy is `400 POLICY_OUTSIDE_PROJECT` (`meta.policy_id`). Attaching or editing an attached policy still needs a writer who holds its grants (`403 POLICY_GRANT_NOT_HELD`).

### Organization Policies

A policy created with `organization_id` belongs to that [organization](./organizations.md) (never with `project_id`, `400`).

|                                           | Organization policy (`organization_id` set)                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Created, listed, read, edited, deleted by | a caller holding `organizations:CreatePolicy`, `ListPolicies`, `GetPolicy`, `UpdatePolicy`, `DeletePolicy` on `srn:organization/<organization_id>/policy/<policy_id>` (`*` for create and list); the owner holds them all |
| `Allow` resources                         | the organization's own names, `srn:organization/<organization_id>/...`, and project names, `srn:project/<project_id>/...` (globs included), which reach only the projects in it, else `400`                               |
| Carried in `policy_ids` by                | of the [carriers](./iam.md#grant-and-caps), the organization itself and its keys only; anywhere else `400 POLICY_OUTSIDE_PROJECT`                                                                                         |

- An organization policy's reach is everything under `srn:organization/<organization_id>` and the projects in it, read when the policy is evaluated: `srn:project/*/agent/*` reaches the agents of its current projects, and a project leaving the organization leaves its reach. An `Allow` with no `resource` means that reach.
- A check is capped by the organization of the project acting only. Whoever attaches or edits one holds its grants in the projects the organization holds when the policy is written (`403 POLICY_GRANT_NOT_HELD`).
- [`GET /api/v1/policies?organization_id=<organization_id>`](/docs/api/policies/list-policies) lists them; a project listing holds none. A refusal is `404` or `403` as for every organization route ([Refusals](./organizations.md#refusals)).
- Attaching and editing follow the carrier's grant check: a key narrowed by `policy_ids` cannot widen the policy narrowing it (`403 POLICY_GRANT_NOT_HELD`) nor write a key carrying a policy outside them (`403 API_KEY_POLICY_BOUNDARY`).
- An IAM token's `policy_ids` take none. Deleting the organization deletes its policies.

### Pinning a policy to its organization

[`GET`](/docs/api/policies/get-policy), [`PUT`](/docs/api/policies/update-policy) and [`DELETE /api/v1/policies/{policy_id}`](/docs/api/policies/delete-policy) take `organization_id`, the filter of [`GET /api/v1/policies`](/docs/api/policies/list-policies), as a query parameter: given, a project or global policy, or one of another organization, is `404` as if it did not exist, so a [builtin tool](./tools.md#builtin) presetting `organization_id` reaches only that organization's policies.

### Attaching Policies to Users

All of a user's policies are evaluated together. Attaching **replaces** the full list. See [Permissions in Practice - Step 5 (Attach policies to users)](/docs/tutorials/permissions#step-5--attach-policies-to-users), and the [Attach policies to a user](#attach-policies-to-a-user) example below.

### Attaching Policies to API Keys

With key policies, effective permissions are the **intersection** of the user's and the key's; a key never exceeds its user. Without them, the key inherits the user's permissions. See [API Keys](./api-keys.md).

### SRN Scoping

Resource SRNs carry the full project identifier:

```json
{ "resource": ["srn:project/proj_ABC/document"] }
```

In a global policy, `srn:project/*` grants all projects (admin-level) and a project-specific SRN restricts it to one project without scoping the API key. A project policy names only its own project.

## Examples

### Create a policy

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-policy \
  --name "Read Only Documents" \
  --document '{"statement":[{"effect":"Allow","action":["documents:GetDocument","documents:ListDocuments"],"resource":["srn:project/proj_ABC/document"]}]}'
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

const { data, error } = await naturaliEngine.policies.createPolicy({
  body: {
    name: 'Read Only Documents',
    document: {
      statement: [
        {
          effect: 'Allow',
          action: ['documents:GetDocument', 'documents:ListDocuments'],
          resource: ['srn:project/proj_ABC/document'],
        },
      ],
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/policies \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Read Only Documents",
    "document": {
      "statement": [{
        "effect": "Allow",
        "action": ["documents:GetDocument", "documents:ListDocuments"],
        "resource": ["srn:project/proj_ABC/document"]
      }]
    }
  }'
```

</TabItem>
</Tabs>

### Create a project policy

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-policy \
  --project-id proj_ABC \
  --name "Project Readers" \
  --document '{"statement":[{"effect":"Allow","action":["documents:GetDocument"],"resource":["srn:project/proj_ABC/document"]}]}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data, error } = await naturaliEngine.policies.createPolicy({
  body: {
    project_id: 'proj_ABC',
    name: 'Project Readers',
    document: {
      statement: [
        {
          effect: 'Allow',
          action: ['documents:GetDocument'],
          resource: ['srn:project/proj_ABC/document'],
        },
      ],
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/policies \
  -H "Authorization: Bearer <project-key>" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "proj_ABC",
    "name": "Project Readers",
    "document": {
      "statement": [{
        "effect": "Allow",
        "action": ["documents:GetDocument"],
        "resource": ["srn:project/proj_ABC/document"]
      }]
    }
  }'
```

</TabItem>
</Tabs>

### List a project's policies

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine list-policies --project-id proj_ABC
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data, error } = await naturaliEngine.policies.listPolicies({
  query: { project_id: 'proj_ABC' },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl "https://api.example.com/api/v1/policies?project_id=proj_ABC" \
  -H "Authorization: Bearer <project-key>"
```

</TabItem>
</Tabs>

### Create an organization policy

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-policy \
  --organization-id org_ABC \
  --name "Usage readers" \
  --document '{"statement":[{"effect":"Allow","action":["organizations:GetUsage","secrets:ListSecrets"]}]}'
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data, error } = await naturaliEngine.policies.createPolicy({
  body: {
    organization_id: 'org_ABC',
    name: 'Usage readers',
    document: {
      statement: [
        {
          effect: 'Allow',
          action: ['organizations:GetUsage', 'secrets:ListSecrets'],
        },
      ],
    },
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/policies \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "organization_id": "org_ABC",
    "name": "Usage readers",
    "document": {
      "statement": [{
        "effect": "Allow",
        "action": ["organizations:GetUsage", "secrets:ListSecrets"]
      }]
    }
  }'
```

</TabItem>
</Tabs>

### Attach policies to a user

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine attach-user-policies \
  --user-id user_01 \
  --policy-ids pol_V1StGXR8Z5jdHi6B
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
// SDK
const { data, error } = await naturaliEngine.users.attachUserPolicies({
  path: { user_id: 'user_01' },
  body: { policy_ids: ['pol_V1StGXR8Z5jdHi6B'] },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X PUT https://api.example.com/api/v1/users/user_01/policies \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"policy_ids": ["pol_V1StGXR8Z5jdHi6B"]}'
```

</TabItem>
</Tabs>
