---
description: 'Organizations: an authorization scope above the project, with its own resources and attached policies.'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Organizations

An organization holds projects. Its attached policies cap every check in it, and its owner holds the organization's own resources: its projects, keys, members, usage and billing reads. Organizations carry no budget, quota or count.

## Overview

The unrestricted admin creates an organization for an owner (a [user](./users.md)) and moves projects in and out of it. The owner, or a key acting for it, takes the [organization actions](#organization-actions) on the organization, each checked on the organization's SRN through the same policies as every other check, [`POST /api/v1/iam/check`](/docs/api/iam/check-iam-permission) included.

> See the [Permissions Reference](../permissions.md) for the IAM action strings of the organization routes.

## Data Model

| Field                | Type     | Description                                                                                      |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `id`                 | string   | Public identifier prefixed with `org_`                                                           |
| `name`               | string   | The organization's name                                                                          |
| `owner_id`           | string   | The user holding the organization's own resources                                                |
| `policy_ids`         | string[] | Policies the owner attached: global ones, the organization's own, or policies of a project in it |
| `control_policy_ids` | string[] | Global policies the unrestricted admin attached; only it writes them                             |
| `project_ids`        | string[] | The projects in the organization                                                                 |
| `created_at`         | string   | ISO 8601 creation timestamp                                                                      |
| `updated_at`         | string   | ISO 8601 last-updated timestamp                                                                  |

## Key Concepts

### The organization's SRN

An organization's own resources are `srn:organization/<organization_id>/<type>/<id>`, the type one of `api_key`, `member`, `usage`, `statement`, `policy` and the types a deployment [registers](#registered-organization-actions), the id `*` for a create or a list. The whole organization is `srn:organization/<organization_id>`. A project's resources keep their own SRN, `srn:project/<project_id>/<type>/<id>`.

### Organization actions

Each is checked on its organization's SRN alone; `iam/check` refuses one on a project SRN, and a project action on an organization SRN, with `400`.

| Action                                                                                                                                                                         | Type               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| `organizations:GetOrganization`, `organizations:UpdateOrganization`, `organizations:ListProjects`, `organizations:CreateProject`                                               | whole organization |
| `organizations:ListApiKeys`, `organizations:CreateApiKey`, `organizations:GetApiKey`, `organizations:UpdateApiKey`, `organizations:RotateApiKey`, `organizations:RevokeApiKey` | `api_key`          |
| `organizations:ListMembers`, `organizations:AddMember`, `organizations:UpdateMember`, `organizations:RemoveMember`                                                             | `member`           |
| `organizations:GetUsage`                                                                                                                                                       | `usage`            |
| `organizations:ListStatements`, `organizations:GetStatement`                                                                                                                   | `statement`        |
| `organizations:ListPolicies`, `organizations:CreatePolicy`, `organizations:GetPolicy`, `organizations:UpdatePolicy`, `organizations:DeletePolicy`                              | `policy`           |

The runtime serves `GetOrganization`, `UpdateOrganization`, `CreateProject` ([`POST /api/v1/organizations/{organization_id}/projects`](/docs/api/organizations/create-organization-project)), `ListProjects` and `ListApiKeys` (to an organization key), `CreateApiKey`, `GetApiKey`, `UpdateApiKey` and `RevokeApiKey` (a key's `organization_id`), and the policy actions ([organization policies](./policies.md#organization-policies)); a service fronting the runtime asks `iam/check` for the rest.

Every action a policy may name is in the published specs: an operation's `x-iam-action`, or, for one no operation carries, its module spec's `x-iam-actions-without-operation`, which states the types it is checked on (`*` the organization or project itself). The organization actions above are listed in `organizations.yaml`.

### Registered organization actions

A deployment fronting the runtime registers organization actions of its own in `organization_actions` of a module in its [IAM registrations](./iam.md#deployment-registered-actions), each with the types it is checked on, declared in the same file's `types` with `organization` as parent (`billing:TopUp` on `srn:organization/<organization_id>/top_up`). They are organization actions like the built-in ones: policies name them, `iam/check` answers them on an organization's SRN alone, the owner holds them, and the organization's policies and a key's `policy_ids` narrow them.

### Who holds what

- The **owner** holds every organization action on its organization, `organizations:*` and every [registered](#registered-organization-actions) one on `srn:organization/<organization_id>`, never on its projects: a project grants as it does outside an organization.
- The organization's policies, `control_policy_ids` and `policy_ids` together, are one more set every check in the organization must satisfy, on its projects and on its own resources. They are a cap ([Grant and caps](./iam.md#grant-and-caps)); policies that allow nothing refuse every check: a control policy that only denies leads with an `Allow` of `*`. They cap everyone but the unrestricted admin, so a `Deny` in them holds against every credential acting in the organization; `meta.denied_by` names `{ "type": "organization", "id": "<organization_id>" }`.
- **Attaching** goes through the grant check: the writer holds every grant the policy carries ([`POLICY_GRANT_NOT_HELD`](../error-codes.md#policy_grant_not_held)), as for any carrier; a `Deny`-only policy carries none. A project policy outside the organization, or another organization's policy, is `400 POLICY_OUTSIDE_PROJECT`.
- **Control policies** are global and written only by the unrestricted admin: the owner can neither detach one ([`PATCH /api/v1/organizations/{organization_id}`](/docs/api/organizations/update-organization) with `control_policy_ids` is `403`) nor edit it (a global policy is the admin's). A policy an organization names cannot be deleted (`409 POLICY_HAS_DEPENDENTS`, `meta.organizations`).

### Refusals

A caller refused an organization action gets `404 RESOURCE_NOT_FOUND`, as for an organization that does not exist, when the organization is beyond its reach: its credential is a key of another organization or of a project, or one of its policy sets names nothing of the organization. A key of the organization, or a caller each of whose policy sets names it (the owner signed in), gets `403 FORBIDDEN` naming the action it lacks, as a [write on a project's resource](./iam.md#what-a-denial-looks-like) is refused in a project its policies name.

### Organization keys

A key created with `organization_id` in place of `project_id` acts on its organization's own resources and on the projects in it, nowhere else, read live as projects join and leave. Creating one needs `organizations:CreateApiKey` on `srn:organization/<organization_id>/api_key`; reading, updating and deleting one, `organizations:GetApiKey`, `organizations:UpdateApiKey` and `organizations:RevokeApiKey` on its own SRN. An organization key lists keys with `organizations:ListApiKeys` on `srn:organization/<organization_id>/api_key`, and the projects in its organization with `organizations:ListProjects` on `srn:organization/<organization_id>`; without one, the list is `403 FORBIDDEN` naming it. An organization key's `policy_ids` take global policies and the organization's own, and any other, a project's included, is `400 POLICY_OUTSIDE_PROJECT`; narrowed by them, it reaches no organization action they deny. It lists and manages only keys of its organization or of a project in it.

An [IAM token](./iam.md#iam-tokens) minted from an organization key names `project_id`, a project of the organization, and acts in that project alone, as one minted from a project key.

### Organization policies

The owner writes policies owned by the organization, which name only its own resources and its projects': [Policies — Organization Policies](./policies.md#organization-policies). The organization's `policy_ids` and its keys' carry them; nothing else does.

### Projects

[`POST /api/v1/organizations/{organization_id}/projects`](/docs/api/organizations/create-organization-project) creates a project in the organization, checked on the organization itself. The unrestricted admin moves an existing project in with [`PUT /api/v1/organizations/{organization_id}/projects/{project_id}`](/docs/api/organizations/add-organization-project) and out with [`DELETE /api/v1/organizations/{organization_id}/projects/{project_id}`](/docs/api/organizations/remove-organization-project). A project is in one organization at most, and a move is one atomic write: no read sees the project in two organizations or, mid-move, in none. An organization holding projects is not deleted (`409 ORGANIZATION_HAS_PROJECTS`), and a project moved into one being deleted is `404`.

## Examples

### Create an organization

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine create-organization \
  --name "Acme" \
  --owner-id user_V1StGXR8Z5jdHi6B \
  --control-policy-ids pol_V1StGXR8Z5jdHi6C
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';
const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://api.example.com',
  token: '<admin-jwt>',
});

const { data, error } = await naturaliEngine.organizations.createOrganization({
  body: {
    name: 'Acme',
    owner_id: 'user_V1StGXR8Z5jdHi6B',
    control_policy_ids: ['pol_V1StGXR8Z5jdHi6C'],
  },
});
if (error) throw new Error(JSON.stringify(error));
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/organizations \
  -H "Authorization: Bearer <admin-jwt>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Acme",
    "owner_id": "user_V1StGXR8Z5jdHi6B",
    "control_policy_ids": ["pol_V1StGXR8Z5jdHi6C"]
  }'
```

</TabItem>
</Tabs>

### Check an organization action

<Tabs groupId="client">
<TabItem value="cli" label="CLI" default>

```bash
naturali-engine check-iam-permission \
  --action organizations:CreateApiKey \
  --resource "srn:organization/org_V1StGXR8Z5jdHi6B/api_key"
```

</TabItem>
<TabItem value="sdk" label="SDK">

```ts
const { data, error } = await naturaliEngine.iam.checkIamPermission({
  body: {
    action: 'organizations:CreateApiKey',
    resource: 'srn:organization/org_V1StGXR8Z5jdHi6B/api_key',
  },
});
if (error) throw new Error(JSON.stringify(error));
// data.allowed
```

</TabItem>
<TabItem value="curl" label="curl">

```bash
curl -X POST https://api.example.com/api/v1/iam/check \
  -H "Authorization: Bearer sk_..." \
  -H "Content-Type: application/json" \
  -d '{
    "action": "organizations:CreateApiKey",
    "resource": "srn:organization/org_V1StGXR8Z5jdHi6B/api_key"
  }'
```

</TabItem>
</Tabs>
