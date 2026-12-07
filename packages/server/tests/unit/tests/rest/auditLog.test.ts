import { db } from 'src/db';
import * as auditLog from 'src/lib/auditLog';
import { runRetentionSweep } from 'src/lib/auditScheduler';
import { eventBus, type NaturaliEngineEvent } from 'src/lib/eventBus';
import type { GuardrailEvaluationRecord } from 'src/lib/guardrailEvaluationRecord';
import { enactAuditedGuardrailDecision } from 'src/lib/guardrailEvaluationRecord';

import {
  createScopedPrincipal,
  setupProjectWithUsers,
} from '../../fixtures/bootstrap';
import { assertGuardrailEvaluationDetail } from '../../fixtures/guardrailEvaluationDetail';
import { authenticatedTestClient, testClient } from '../../testClient';

const P = 'audit';

let adminToken: string;
let userToken: string;
let noPermToken: string;
let projectId: string;
let userPolicyId: string;

beforeAll(async () => {
  const setup = await setupProjectWithUsers({
    prefix: P,
    policyActions: [
      'secrets:CreateSecret',
      'secrets:GetSecret',
      'secrets:ListSecrets',
      'secrets:UpdateSecret',
      'secrets:DeleteSecret',
      'tools:CreateTool',
      'tools:CallTool',
      'tools:GetTool',
      'tools:UpdateTool',
      'tools:DeleteTool',
      'triggers:CreateTrigger',
      'triggers:ListTriggers',
      'audit:ListAuditEntries',
      'audit:GetAuditEntry',
    ],
    createNoPermUser: true,
  });
  adminToken = setup.adminToken;
  userPolicyId = setup.policyId;
  userToken = setup.userToken;
  noPermToken = setup.noPermToken!;
  projectId = setup.projectId;
});

/** Lists audit entries as admin (sees all projects). */
const listEntries = async (
  query: Record<string, string | string[]> = {}
): Promise<Array<Record<string, unknown>>> => {
  const res = await authenticatedTestClient(adminToken)
    .get('/api/v1/audit-log')
    .query(query);
  expect(res.status).toBe(200);
  return res.body.data as Array<Record<string, unknown>>;
};

/**
 * Makes `audit_entries` refuse the inserts `when` matches, so the store is
 * unavailable for real.
 */
const refuseAuditInserts = async (when: string): Promise<void> => {
  await db.sequelize.query(`
    CREATE OR REPLACE FUNCTION audit_test_refuse() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'audit store unavailable'; END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER audit_test_refuse BEFORE INSERT ON audit_entries
      FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION audit_test_refuse();`);
};

const restoreAuditInserts = async (): Promise<void> => {
  await db.sequelize.query(
    'DROP TRIGGER IF EXISTS audit_test_refuse ON audit_entries'
  );
};

describe('Audit Log — intents and results', () => {
  test('a mutation stores an intent before its effect and a result naming it', async () => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_INTENT', value: 'v' });
    expect(res.status).toBe(201);

    const entries = (await listEntries()).filter((e) => {
      return e.request_id === res.headers['x-request-id'];
    });
    expect(entries).toHaveLength(2);
    const [result, intent] = entries;
    expect(intent).toMatchObject({
      outcome: 'pending',
      intent_id: null,
      action: 'POST /api/v1/secrets',
      status: null,
      project_id: projectId,
      resource_srn: null,
    });
    expect(result).toMatchObject({
      outcome: 'success',
      intent_id: intent.id,
      action: 'secrets:CreateSecret',
      status: 201,
      project_id: projectId,
      resource_public_id: res.body.id,
      principal_id: intent.principal_id,
    });
  });

  test('an intent made with a project-pinned key names the key’s project', async () => {
    const keyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/api-keys')
      .send({ name: 'audit-intent-pinned-key', project_id: projectId });
    expect(keyRes.status).toBe(201);

    const res = await authenticatedTestClient(keyRes.body.key as string)
      .post('/api/v1/secrets')
      .send({ name: 'AUDIT_INTENT_PINNED', value: 'v' });
    expect(res.status).toBe(201);

    const intent = (await listEntries({ outcome: 'pending' })).find((e) => {
      return e.request_id === res.headers['x-request-id'];
    });
    expect(intent).toMatchObject({ project_id: projectId });
  });

  test('a denied mutation completes its intent as denied', async () => {
    const res = await authenticatedTestClient(noPermToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_DENIED', value: 'v' });
    expect(res.status).toBe(403);

    const result = (await listEntries({ outcome: 'denied' })).find((e) => {
      return e.request_id === res.headers['x-request-id'];
    });
    expect(result).toMatchObject({
      status: 403,
      action: 'secrets:CreateSecret',
    });
    expect(typeof result!.intent_id).toBe('string');
  });

  test('?outcome= keeps the entries of the outcomes it names', async () => {
    const entries = await listEntries({ outcome: ['success', 'denied'] });
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(['success', 'denied']).toContain(entry.outcome);
    }
  });

  test('an unknown ?outcome= is rejected with 400', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ outcome: 'maybe' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('when the intent cannot be stored the mutation answers 503 and applies nothing', async () => {
    await refuseAuditInserts('true');
    let res;
    try {
      res = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name: 'AUDIT_UNSTORED', value: 'v' });
    } finally {
      await restoreAuditInserts();
    }
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('1');
    expect(res.body.error.code).toBe('AUDIT_UNAVAILABLE');

    const list = await authenticatedTestClient(userToken)
      .get('/api/v1/secrets')
      .query({ project_id: projectId });
    expect(
      (list.body.data as Array<{ name: string }>).map((secret) => {
        return secret.name;
      })
    ).not.toContain('AUDIT_UNSTORED');
  });
});

describe('Audit Log — request id middleware', () => {
  test('every /api/v1 response carries an X-Request-Id header', async () => {
    const res = await authenticatedTestClient(userToken).get('/api/v1/secrets');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers['x-request-id'].length).toBeGreaterThan(0);
  });

  test('a caller-supplied X-Request-Id is echoed back', async () => {
    const res = await authenticatedTestClient(userToken)
      .get('/api/v1/secrets')
      .set('X-Request-Id', 'req-correlation-123');
    expect(res.headers['x-request-id']).toBe('req-correlation-123');
  });
});

describe('Audit Log — write hook', () => {
  test('create then delete a secret yields two entries with correct actions, statuses, SRNs, and resource_public_id', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_CREATE', value: 'v' });
    expect(createRes.status).toBe(201);
    const secretId = createRes.body.id as string;
    const requestId = createRes.headers['x-request-id'];

    const deleteRes = await authenticatedTestClient(userToken).delete(
      `/api/v1/secrets/${secretId}`
    );
    expect(deleteRes.status).toBe(204);

    const entries = await listEntries({ resource_public_id: secretId });

    const create = entries.find((e) => {
      return e.action === 'secrets:CreateSecret';
    })!;
    const del = entries.find((e) => {
      return e.action === 'secrets:DeleteSecret';
    })!;

    expect(create).toBeDefined();
    expect(create.status).toBe(201);
    // Create authorizes on the collection and records the secret it made.
    expect(create.resource_srn).toBe(
      `srn:project/${projectId}/secret/${secretId}`
    );
    expect(create.resource_path_srn).toBeNull();
    // resource_public_id captured from the response body id.
    expect(create.resource_public_id).toBe(secretId);
    expect(create.request_id).toBe(requestId);
    expect(create.principal_type).toBe('user');
    expect(create.project_id).toBe(projectId);

    expect(del).toBeDefined();
    expect(del.status).toBe(204);
    // Delete authorizes against the precise resource SRN.
    expect(del.resource_srn).toBe(
      `srn:project/${projectId}/secret/${secretId}`
    );
    expect(del.resource_public_id).toBe(secretId);
  });

  // The status is whatever the caller was actually told. This caller holds no
  // policy naming the project, so the delete hides the secret rather than
  // refusing it by name — and the entry records that, which is the
  // property under test: a refused call is auditable under its own action.
  test('a denied delete (missing permission) yields one entry with the answered status and the same action', async () => {
    // Admin creates a secret the no-perm user will try (and fail) to delete.
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_DENIED', value: 'v' });
    const secretId = createRes.body.id as string;

    const deleteRes = await authenticatedTestClient(noPermToken).delete(
      `/api/v1/secrets/${secretId}`
    );
    expect(deleteRes.status).toBe(404);

    const entries = await listEntries({ resource_public_id: secretId });
    const denied = entries.find((e) => {
      return e.action === 'secrets:DeleteSecret' && e.status === 404;
    });
    expect(denied).toBeDefined();
    expect(denied!.resource_srn).toBe(
      `srn:project/${projectId}/secret/${secretId}`
    );
  });

  test('GET requests write no audit entries', async () => {
    const before = (await listEntries()).length;
    await authenticatedTestClient(userToken).get('/api/v1/secrets');
    await authenticatedTestClient(userToken).get(
      `/api/v1/audit-log?project_id=${projectId}`
    );
    const after = (await listEntries()).length;
    expect(after).toBe(before);
  });

  test('a route that makes multiple isAllowed checks produces one entry with additional_checks', async () => {
    const toolRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'audit-tool',
        type: 'http',
        execute: { url: 'https://example.com/hook', method: 'POST' },
      });
    expect(toolRes.status).toBe(201);
    const toolId = toolRes.body.id as string;

    const triggerRes = await authenticatedTestClient(userToken)
      .post('/api/v1/triggers')
      .send({
        project_id: projectId,
        name: 'audit-trigger',
        policy_ids: [userPolicyId],
        type: 'manual',
        target_type: 'tool',
        target_id: toolId,
      });
    expect(triggerRes.status).toBe(201);
    const triggerId = triggerRes.body.id as string;

    const entries = await listEntries({ resource_public_id: triggerId });
    const created = entries.filter((e) => {
      return e.action === 'triggers:CreateTrigger';
    });
    // Exactly one entry despite two isAllowed checks in the handler.
    expect(created).toHaveLength(1);
    const entry = created[0];
    // Primary is the route's own (first) check on success.
    expect(entry.action).toBe('triggers:CreateTrigger');
    expect(entry.status).toBe(201);
    const detail = entry.detail as {
      additional_checks?: Array<Record<string, unknown>>;
    } | null;
    expect(detail?.additional_checks).toBeDefined();
    expect(detail!.additional_checks!).toHaveLength(1);
    expect(detail!.additional_checks![0].action).toBe('tools:CallTool');
    expect(detail!.additional_checks![0].allowed).toBe(true);
  });

  test('a result that cannot be stored never changes the response', async () => {
    await refuseAuditInserts("NEW.outcome <> 'pending'");
    try {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name: 'AUDIT_RESILIENT', value: 'v' });
      expect(res.status).toBe(201);

      const entries = await listEntries({ outcome: 'pending' });
      expect(
        entries.find((e) => {
          return e.request_id === res.headers['x-request-id'];
        })
      ).toMatchObject({ action: 'POST /api/v1/secrets', status: null });
    } finally {
      await restoreAuditInserts();
    }
  });
});

describe('Audit Log — item-scoped mutations authorized via resolveProjectIds (no explicit project_id)', () => {
  // These routes authorize without a `projectPublicId`, since the project is
  // unknown until the lib resolves it — the shape most at risk of writing no
  // audit entry at all.
  test('updating a tool by id yields a tools:UpdateTool entry scoped to its project', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'audit-item-scoped-update',
        type: 'http',
        execute: { url: 'https://example.com/hook', method: 'POST' },
      });
    expect(createRes.status).toBe(201);
    const toolId = createRes.body.id as string;

    const updateRes = await authenticatedTestClient(userToken)
      .patch(`/api/v1/tools/${toolId}`)
      .send({ description: 'renamed by test' });
    expect(updateRes.status).toBe(200);

    const entries = await listEntries({ resource_public_id: toolId });
    const updated = entries.find((e) => {
      return e.action === 'tools:UpdateTool';
    });
    expect(updated).toBeDefined();
    expect(updated!.status).toBe(200);
    expect(updated!.project_id).toBe(projectId);
    expect(updated!.resource_srn).toBe(
      `srn:project/${projectId}/tool/${toolId}`
    );
    expect(updated!.principal_type).toBe('user');
  });

  test('deleting a tool by id yields a tools:DeleteTool entry scoped to its project', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'audit-item-scoped-delete',
        type: 'http',
        execute: { url: 'https://example.com/hook', method: 'POST' },
      });
    expect(createRes.status).toBe(201);
    const toolId = createRes.body.id as string;

    const deleteRes = await authenticatedTestClient(userToken).delete(
      `/api/v1/tools/${toolId}`
    );
    expect(deleteRes.status).toBe(204);

    const entries = await listEntries({ resource_public_id: toolId });
    const deleted = entries.find((e) => {
      return e.action === 'tools:DeleteTool';
    });
    expect(deleted).toBeDefined();
    expect(deleted!.status).toBe(204);
    expect(deleted!.project_id).toBe(projectId);
    expect(deleted!.resource_srn).toBe(
      `srn:project/${projectId}/tool/${toolId}`
    );
    expect(deleted!.principal_type).toBe('user');
  });

  test('a denied update on a route with no explicit project_id still yields a 403 entry', async () => {
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/tools')
      .send({
        project_id: projectId,
        name: 'audit-item-scoped-denied',
        type: 'http',
        execute: { url: 'https://example.com/hook', method: 'POST' },
      });
    const toolId = createRes.body.id as string;

    // A policy-less JWT user resolves to an empty project set, so the lib 404s
    // instead of denying. A project-scoped key whose policy excludes the action
    // genuinely denies, producing the real 403 this needs.
    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['secrets:GetSecret'] }],
        },
      });
    const keyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'audit-tools-no-perm-key',
        project_id: projectId,
        policy_ids: [policyRes.body.id],
      });
    const rawKey = keyRes.body.key as string;

    const updateRes = await authenticatedTestClient(rawKey)
      .patch(`/api/v1/tools/${toolId}`)
      .send({ description: 'should be denied' });
    expect(updateRes.status).toBe(403);

    const entries = await listEntries({ resource_public_id: toolId });
    const denied = entries.find((e) => {
      return e.action === 'tools:UpdateTool' && e.status === 403;
    });
    expect(denied).toBeDefined();
  });
});

describe('Audit Log — read API filters', () => {
  test('?action= returns only entries with that action', async () => {
    const entries = await listEntries({ action: 'secrets:CreateSecret' });
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.action).toBe('secrets:CreateSecret');
    }
  });

  test('?resource_public_id= returns only that resource’s entries', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_FILTER', value: 'v' });
    const secretId = createRes.body.id as string;

    const entries = await listEntries({ resource_public_id: secretId });
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.resource_public_id).toBe(secretId);
    }
  });

  test('?resource_srn= takes a pattern reaching every secret entry of the project', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_PATTERN', value: 'v' });
    const secretId = createRes.body.id as string;
    await authenticatedTestClient(userToken).delete(
      `/api/v1/secrets/${secretId}`
    );

    const entries = await listEntries({
      resource_srn: `srn:project/${projectId}/secret/*`,
    });

    const actions = entries
      .filter((e) => {
        return e.resource_public_id === secretId;
      })
      .map((e) => {
        return e.action;
      });
    expect(actions).toEqual(
      expect.arrayContaining(['secrets:CreateSecret', 'secrets:DeleteSecret'])
    );
    for (const e of entries) {
      expect(String(e.resource_srn)).toMatch(
        new RegExp(`^srn:project/${projectId}/secret/[^/]+`)
      );
    }
  });

  test('?resource_srn= matches step by step, never by string prefix', async () => {
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    const seed = async (suffix: string, resourceSrn: string) => {
      await db.AuditEntry.create({
        outcome: 'success',
        publicId: `aud_steps${suffix}`,
        projectId: project!.id,
        principalType: 'user',
        principalId: 'user_steps',
        action: 'memories:UpdateMemory',
        resourceSrn,
        resourcePublicId: suffix,
        status: 200,
      });
    };
    const store = `srn:project/${projectId}/memory_store`;
    await seed('mema', `${store}/mstore_a/memory/mem_a`);
    await seed('memab', `${store}/mstore_ab/memory/mem_ab`);
    await seed('other', `srn:project/proj_other/memory_store/mstore_a`);

    const ofStore = await listEntries({ resource_srn: `${store}/mstore_a` });
    expect(
      ofStore.map((e) => {
        return e.resource_public_id;
      })
    ).toEqual(['mema']);

    const ofProject = await listEntries({ resource_srn: `${store}/*` });
    const ids = ofProject.map((e) => {
      return e.resource_public_id;
    });
    expect(ids).toEqual(expect.arrayContaining(['mema', 'memab']));
    expect(ids).not.toContain('other');
  });

  test('a path pattern finds the entries of a document after it is deleted', async () => {
    const path = `/audit-pattern-${Date.now()}/guide.md`;
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/documents')
      .send({ project_id: projectId, path, content: 'guide' });
    expect(createRes.status).toBe(201);
    const documentId = createRes.body.id as string;
    const deleteRes = await authenticatedTestClient(adminToken).delete(
      `/api/v1/documents/${documentId}`
    );
    expect(deleteRes.status).toBe(204);

    const directory = path.split('/')[1];
    const entries = await listEntries({
      resource_srn: `srn:project/${projectId}/path/${directory}/*`,
    });

    const deleted = entries.find((e) => {
      return e.action === 'documents:DeleteDocument';
    });
    expect(deleted).toBeDefined();
    expect(deleted!.resource_srn).toBe(
      `srn:project/${projectId}/document/${documentId}`
    );
    expect(deleted!.resource_path_srn).toBe(
      `srn:project/${projectId}/path/${directory}/guide.md`
    );
    for (const e of entries) {
      expect(String(e.resource_path_srn)).toContain(`/path/${directory}/`);
    }
  });

  test('a malformed ?resource_srn= is rejected with 400', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, resource_srn: 'srn:project/**' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.meta).toEqual({ parameter: 'resource_srn' });
  });

  test('?from=/?to= bound results by createdAt', async () => {
    // A wide window (valid ISO dates) returns entries.
    const within = await listEntries({
      from: '2000-01-01T00:00:00.000Z',
      to: '2999-01-01T00:00:00.000Z',
    });
    expect(within.length).toBeGreaterThan(0);

    // A future-only lower bound excludes every existing entry.
    const future = await listEntries({ from: '2999-01-01T00:00:00.000Z' });
    expect(future).toHaveLength(0);
  });

  // An unparseable `from`/`to` must fail loudly rather than be dropped: a
  // silently ignored typo widens a compliance query into "every entry".
  test('an unparseable ?from= is rejected with 400, not silently dropped', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, from: 'not-a-real-date' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('an unparseable ?to= is rejected with 400, not silently dropped', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, to: 'also-not-a-date' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('a repeated ?from= is rejected with 400 rather than one bound dropped', async () => {
    const res = await authenticatedTestClient(adminToken).get(
      `/api/v1/audit-log?project_id=${projectId}&from=2000-01-01T00:00:00Z&from=2999-01-01T00:00:00Z`
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.meta).toEqual({ parameter: 'from' });
    expect(res.body.error.message).toMatch(/takes one value/);
  });

  test('the export endpoint rejects an unparseable ?from= the same way', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log/export')
      .query({ project_id: projectId, from: 'not-a-real-date' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('an absent ?from=/?to= is simply unfiltered, not an error', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId });
    expect(res.status).toBe(200);
  });
});

describe('Audit Log — read API authorization', () => {
  test('unauthenticated list returns 401', async () => {
    const res = await testClient.get('/api/v1/audit-log');
    expect(res.status).toBe(401);
  });

  test('a user without audit permission gets 403', async () => {
    const res = await authenticatedTestClient(noPermToken).get(
      `/api/v1/audit-log?project_id=${projectId}`
    );
    expect(res.status).toBe(403);
  });

  test('a user with audit:ListAuditEntries can list', async () => {
    const res = await authenticatedTestClient(userToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  test('get one entry: happy path, 404, and 401', async () => {
    const all = await listEntries();
    const entryId = all[0].id as string;

    const ok = await authenticatedTestClient(adminToken).get(
      `/api/v1/audit-log/${entryId}`
    );
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(entryId);
    expect(ok.body.action).toBeDefined();

    const missing = await authenticatedTestClient(adminToken).get(
      '/api/v1/audit-log/audit_doesnotexist0000'
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('RESOURCE_NOT_FOUND');

    const unauth = await testClient.get(`/api/v1/audit-log/${entryId}`);
    expect(unauth.status).toBe(401);
  });

  test('a project-scoped credential lacking audit permission gets 404 fetching one entry', async () => {
    const all = await listEntries();
    const entryId = all[0].id as string;

    // A project-scoped API key whose boundary policy grants only secrets access
    // (no audit:*). Reading one entry is authorized against that entry's own
    // SRN now, and a read the caller may not perform is indistinguishable from
    // absence — so this is the same `404` a plain JWT already got.
    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['secrets:GetSecret'] }],
        },
      });
    const keyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/api-keys')
      .send({
        name: 'audit-no-perm-key',
        project_id: projectId,
        policy_ids: [policyRes.body.id],
      });
    const rawKey = keyRes.body.key as string;

    const res = await authenticatedTestClient(rawKey).get(
      `/api/v1/audit-log/${entryId}`
    );
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });
});

describe('Audit Log — append-only', () => {
  test('the model rejects updates', async () => {
    const all = await listEntries();
    const entry = await db.AuditEntry.findOne({
      where: { publicId: all[0].id as string },
    });
    await expect(
      db.AuditEntry.update(
        { status: 999 },
        { where: { id: entry!.id as number } }
      )
    ).rejects.toThrow(/append-only/i);
  });
});

describe('Audit Log — retention sweep', () => {
  afterEach(() => {
    delete process.env.AUDIT_RETENTION_DAYS;
  });

  test('a backdated row is pruned and a fresh row survives', async () => {
    // Seed a fresh entry through a real request.
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_RETAIN', value: 'v' });
    const freshSecretId = createRes.body.id as string;

    const fresh = await db.AuditEntry.findOne({
      where: { resourcePublicId: freshSecretId },
    });
    expect(fresh).not.toBeNull();

    // Backdate it well past a 1-day window (raw SQL bypasses the append-only hook).
    const old = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    await db.sequelize.query(
      'UPDATE audit_entries SET created_at = :old WHERE public_id = :id',
      { replacements: { old, id: fresh!.publicId as string } }
    );

    // Seed a second, genuinely fresh entry that must survive.
    const survivorRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_SURVIVOR', value: 'v' });
    const survivorId = survivorRes.body.id as string;

    process.env.AUDIT_RETENTION_DAYS = '1';
    const removed = await auditLog.sweepExpiredAuditEntries();
    expect(removed).toBeGreaterThanOrEqual(1);

    const backdated = await db.AuditEntry.findOne({
      where: { publicId: fresh!.publicId as string },
    });
    expect(backdated).toBeNull();

    const survivor = await db.AuditEntry.findOne({
      where: { resourcePublicId: survivorId },
    });
    expect(survivor).not.toBeNull();
  });

  test('runRetentionSweep swallows into a count (scheduler tick body)', async () => {
    // Default 365-day window prunes nothing fresh; the wrapper returns a count
    // rather than throwing, matching the scheduler's fire-and-forget contract.
    const removed = await runRetentionSweep();
    expect(typeof removed).toBe('number');
    expect(removed).toBeGreaterThanOrEqual(0);
  });
});

describe('Audit Log — pagination and queue metrics', () => {
  test('limit and cursor page the list', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, limit: '1' });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(typeof res.body.next_cursor).toBe('string');

    const next = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({
        project_id: projectId,
        limit: '1',
        cursor: res.body.next_cursor,
      });
    expect(next.status).toBe(200);
    expect(next.body.data).toHaveLength(1);
    expect(next.body.data[0].id).not.toBe(res.body.data[0].id);
  });

  // A non-numeric `limit` must fail loudly like the `from`/`to` date
  // params do, rather than reach Sequelize as `NaN` and crash with a bare 500.
  test('a non-numeric ?limit= is rejected with 400, not a 500', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, limit: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('an ?offset= is rejected with 400', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, offset: '0' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('?limit=NaN is rejected with 400, not a 500', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, limit: 'NaN' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('an absent ?limit= falls back to the default page of 25', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeLessThanOrEqual(25);
    if (res.body.next_cursor !== null) {
      expect(res.body.data).toHaveLength(25);
    }
  });

  test('a limit below 1 is refused', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, limit: '0' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('a limit above the ceiling is clamped to it', async () => {
    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/audit-log')
      .query({ project_id: projectId, limit: '1000' });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeLessThanOrEqual(200);
  });
});

describe('Audit Log — guardrail_evaluation detail kind (audit-log P2)', () => {
  // A minimal evaluation record for a given decision; the production
  // enactAuditedGuardrailDecision helper is the shared choke point that mirrors
  // decision-changing records into the audit log.
  const record = (
    guardrailId: string,
    decision: GuardrailEvaluationRecord['decision']
  ): GuardrailEvaluationRecord => {
    return {
      kind: 'guardrail_evaluation',
      guardrailId,
      guardrailVersion: 1,
      scope: 'tool',
      tool: 'refund',
      action: 'refund',
      class: decision === 'blocked' ? 'D' : 'B',
      decision,
      guardResult: decision === 'tripwire' ? false : null,
      contextSource: 'none',
      contextSnapshot: {},
      agentId: null,
      orchestrationRunId: null,
      generationId: null,
    };
  };

  const internalProjectId = async (): Promise<number> => {
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    return project!.id;
  };

  test('a decision-changing evaluation surfaces as a guardrail_evaluation entry, snake-cased through the API', async () => {
    const guardrailId = 'guard_auditp2block0';
    await enactAuditedGuardrailDecision({
      projectId: await internalProjectId(),
      records: [record(guardrailId, 'blocked')],
      enact: () => {
        return undefined;
      },
    });

    const entries = await listEntries({ action: 'guardrails:Evaluate' });
    const entry = entries.find((e) => {
      return e.resource_public_id === guardrailId;
    });
    expect(entry).toBeDefined();
    // Platform-originated: identified by its action, never a fabricated actor.
    expect(entry!.principal_type).toBeNull();
    expect(entry!.principal_id).toBeNull();
    expect(entry!.resource_srn).toBe(
      `srn:project/${projectId}/guardrail/${guardrailId}`
    );
    // The read endpoint snake-cases the detail payload; assert it against the
    // shared schema fixture so the guardrails kind and the audit PRD can't drift.
    assertGuardrailEvaluationDetail(entry!.detail, 'snake');
    const detail = entry!.detail as Record<string, unknown>;
    expect(detail.decision).toBe('blocked');
    expect(detail.guardrail_id).toBe(guardrailId);
  });

  test('when one intent cannot be stored, the decision is not enacted and the stored ones close as failed', async () => {
    const storedId = 'guard_auditbeginok0';
    const refusedId = 'guard_auditbeginno0';
    await refuseAuditInserts(`NEW.resource_public_id = '${refusedId}'`);
    let enacted = false;
    try {
      await expect(
        enactAuditedGuardrailDecision({
          projectId: await internalProjectId(),
          records: [record(storedId, 'blocked'), record(refusedId, 'blocked')],
          enact: () => {
            enacted = true;
          },
        })
      ).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE' });
    } finally {
      await restoreAuditInserts();
    }
    expect(enacted).toBe(false);

    const entries = await listEntries({ action: 'guardrails:Evaluate' });
    const outcomes = entries
      .filter((e) => {
        return e.resource_public_id === storedId;
      })
      .map((e) => {
        return e.outcome;
      })
      .sort();
    expect(outcomes).toEqual(['failure', 'pending']);
    expect(
      entries.find((e) => {
        return e.resource_public_id === refusedId;
      })
    ).toBeUndefined();
  });

  test('a plain execute evaluation writes no audit entry (selective-write boundary)', async () => {
    const guardrailId = 'guard_auditp2exec00';
    await enactAuditedGuardrailDecision({
      projectId: await internalProjectId(),
      records: [record(guardrailId, 'execute')],
      enact: () => {
        return undefined;
      },
    });

    const entries = await listEntries({ action: 'guardrails:Evaluate' });
    expect(
      entries.find((e) => {
        return e.resource_public_id === guardrailId;
      })
    ).toBeUndefined();
  });
});

describe('Audit Log — read auditing flag (audit-log P3)', () => {
  // A dedicated project so enabling read auditing here never pollutes the
  // write-hook tests above. Assertions key on `request_id` rather than entry
  // counts: with the flag on, the `listEntries` helper's own project-scoped GET
  // is itself audited, so counts are not stable.
  let readProjectId: string;
  let readSecretId: string;

  const setReadAuditing = async (enabled: boolean) => {
    const res = await authenticatedTestClient(adminToken)
      .patch(`/api/v1/projects/${readProjectId}`)
      .send({ audit_reads_enabled: enabled });
    expect(res.status).toBe(200);
    expect(res.body.audit_reads_enabled).toBe(enabled);
  };

  /** The entry written for the request that returned `requestId`, if any. */
  const entryForRequest = async (
    requestId: string
  ): Promise<Record<string, unknown> | undefined> => {
    const entries = await listEntries();
    return entries.find((e) => {
      return e.request_id === requestId;
    });
  };

  beforeAll(async () => {
    const projectRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: `${P} Read Audit Project` });
    readProjectId = projectRes.body.id as string;

    const secretRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/secrets')
      .send({ project_id: readProjectId, name: 'READ_AUDIT', value: 'v' });
    expect(secretRes.status).toBe(201);
    readSecretId = secretRes.body.id as string;
  });

  afterAll(async () => {
    // Leave the flag off so later tests are unaffected by the opt-in.
    await setReadAuditing(false);
  });

  test('a project defaults to audit_reads_enabled false', async () => {
    const res = await authenticatedTestClient(adminToken).get(
      `/api/v1/projects/${readProjectId}`
    );
    expect(res.status).toBe(200);
    expect(res.body.audit_reads_enabled).toBe(false);
  });

  test('with the flag off, a project-scoped GET writes no entry', async () => {
    await setReadAuditing(false);

    const res = await authenticatedTestClient(adminToken).get(
      `/api/v1/secrets/${readSecretId}`
    );
    expect(res.status).toBe(200);

    expect(await entryForRequest(res.headers['x-request-id'])).toBeUndefined();
  });

  test('with the flag on, a project-scoped GET writes one entry with the read action', async () => {
    await setReadAuditing(true);

    const res = await authenticatedTestClient(adminToken).get(
      `/api/v1/secrets/${readSecretId}`
    );
    expect(res.status).toBe(200);

    const entry = await entryForRequest(res.headers['x-request-id']);
    expect(entry).toBeDefined();
    expect(entry!.action).toBe('secrets:GetSecret');
    expect(entry!.status).toBe(200);
    expect(entry!.resource_srn).toBe(
      `srn:project/${readProjectId}/secret/${readSecretId}`
    );
    expect(entry!.resource_public_id).toBe(readSecretId);
    expect(entry!.principal_type).toBe('user');
    expect(entry!.project_id).toBe(readProjectId);
  });

  test('a list GET naming the project is audited when the flag is on', async () => {
    await setReadAuditing(true);

    const res = await authenticatedTestClient(adminToken)
      .get('/api/v1/secrets')
      .query({ project_id: readProjectId });
    expect(res.status).toBe(200);

    const entry = await entryForRequest(res.headers['x-request-id']);
    expect(entry).toBeDefined();
    expect(entry!.action).toBe('secrets:ListSecrets');
    expect(entry!.status).toBe(200);
  });

  test('one project’s flag never audits reads of another project', async () => {
    await setReadAuditing(true);

    const secretRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'READ_ISOLATION', value: 'v' });
    const otherSecretId = secretRes.body.id as string;

    // A read in the *main* project (flag off) while the read-audit project is on.
    const res = await authenticatedTestClient(userToken).get(
      `/api/v1/secrets/${otherSecretId}`
    );
    expect(res.status).toBe(200);

    expect(await entryForRequest(res.headers['x-request-id'])).toBeUndefined();
  });

  test('turning the flag back off stops recording reads', async () => {
    await setReadAuditing(true);
    const on = await authenticatedTestClient(adminToken).get(
      `/api/v1/secrets/${readSecretId}`
    );
    expect(await entryForRequest(on.headers['x-request-id'])).toBeDefined();

    await setReadAuditing(false);
    const off = await authenticatedTestClient(adminToken).get(
      `/api/v1/secrets/${readSecretId}`
    );
    expect(await entryForRequest(off.headers['x-request-id'])).toBeUndefined();
  });

  test('a refused read whose entry cannot be stored still answers its refusal', async () => {
    await setReadAuditing(true);
    await refuseAuditInserts('true');
    try {
      const res = await authenticatedTestClient(noPermToken)
        .get('/api/v1/secrets')
        .query({ project_id: readProjectId });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    } finally {
      await restoreAuditInserts();
    }
  });

  test('a read that names no project is never audited, even with a flag on', async () => {
    await setReadAuditing(true);

    // Unscoped list enumeration: no project is named, so there is no project
    // whose flag could opt the read in.
    const res =
      await authenticatedTestClient(adminToken).get('/api/v1/secrets');
    expect(res.status).toBe(200);

    expect(await entryForRequest(res.headers['x-request-id'])).toBeUndefined();
  });
});

describe('Audit Log — audit_entries.created webhook (audit-log P3)', () => {
  const captureEvents = async (
    act: () => Promise<void>
  ): Promise<NaturaliEngineEvent[]> => {
    const captured: NaturaliEngineEvent[] = [];
    const handler = (event: NaturaliEngineEvent) => {
      if (event.type === 'audit_entries.created') captured.push(event);
    };
    eventBus.on('naturali-engine:event', handler);
    try {
      await act();
    } finally {
      // Never leak a listener onto the shared bus (tests.md).
      eventBus.off('naturali-engine:event', handler);
    }
    return captured;
  };

  test('a project-scoped entry emits audit_entries.created with the entry payload', async () => {
    let secretId = '';
    const events = await captureEvents(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/secrets')
        .send({ project_id: projectId, name: 'AUDIT_WEBHOOK', value: 'v' });
      expect(res.status).toBe(201);
      secretId = res.body.id as string;
    });

    const event = events.find((e) => {
      return e.data.resource_public_id === secretId;
    });
    expect(event).toBeDefined();
    expect(event!.resourceType).toBe('audit');
    expect(event!.projectPublicId).toBe(projectId);
    // The event id is the entry's public id, and the payload mirrors the
    // snake_case read contract so a SIEM consumer needs no follow-up GET.
    expect(String(event!.resourceId).startsWith('audit_')).toBe(true);
    expect(event!.data.id).toBe(event!.resourceId);
    expect(event!.data.action).toBe('secrets:CreateSecret');
    expect(event!.data.status).toBe(201);
    expect(event!.data.principal_type).toBe('user');
    expect(event!.data.project_id).toBe(projectId);
    expect(event!.data.created_at).toBeDefined();
  });

  test('a platform-originated entry emits the event too, with null principal', async () => {
    const guardrailId = 'guard_auditwebhook0';
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });

    const events = await captureEvents(async () => {
      await enactAuditedGuardrailDecision({
        enact: () => {
          return undefined;
        },
        projectId: project!.id as number,
        records: [
          {
            kind: 'guardrail_evaluation',
            guardrailId,
            guardrailVersion: 1,
            scope: 'tool',
            tool: 'refund',
            action: 'refund',
            class: 'D',
            decision: 'blocked',
            guardResult: null,
            contextSource: 'none',
            contextSnapshot: {},
            agentId: null,
            orchestrationRunId: null,
            generationId: null,
          },
        ],
      });
    });

    const event = events.find((e) => {
      return e.data.resource_public_id === guardrailId;
    });
    expect(event).toBeDefined();
    expect(event!.data.action).toBe('guardrails:Evaluate');
    expect(event!.data.principal_type).toBeNull();
    expect(event!.data.principal_id).toBeNull();
    // The webhook payload documents itself as "the same snake_case shape the
    // read API returns" (audit-log.md) — `detail`'s inner keys must be
    // snake_case here too, not just the entry's top-level fields.
    assertGuardrailEvaluationDetail(event!.data.detail, 'snake');
  });

  test('a global (project-less) entry emits no event — webhooks are project-scoped', async () => {
    const events = await captureEvents(async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: `${P}globalentry`, password: 'globalpass' });
      expect(res.status).toBe(201);
    });

    expect(
      events.find((e) => {
        return e.data.action === 'users:CreateUser';
      })
    ).toBeUndefined();
  });
});

describe('Audit Log — NDJSON export (audit-log P3)', () => {
  /**
   * Reads the export as raw text. The response is `application/x-ndjson`, which
   * superagent does not parse, so the body is buffered and decoded by hand.
   */
  const exportNdjson = async (args: {
    token: string;
    query: Record<string, string>;
  }) => {
    const res = await authenticatedTestClient(args.token)
      .get('/api/v1/audit-log/export')
      .query(args.query)
      .buffer(true)
      .parse((response, callback) => {
        let text = '';
        response.on('data', (chunk: Buffer) => {
          text += chunk.toString('utf8');
        });
        response.on('end', () => {
          // A refusal is an `application/json` error body, read as one.
          const isJson = String(response.headers['content-type']).includes(
            'application/json'
          );
          callback(null, isJson ? JSON.parse(text) : text);
        });
      });
    return res;
  };

  const parseLines = (body: unknown): Array<Record<string, unknown>> => {
    return String(body)
      .split('\n')
      .filter((line) => {
        return line.trim().length > 0;
      })
      .map((line) => {
        return JSON.parse(line) as Record<string, unknown>;
      });
  };

  test('exports the project’s entries as one snake_case JSON object per line', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/secrets')
      .send({ project_id: projectId, name: 'AUDIT_EXPORT', value: 'v' });
    const secretId = createRes.body.id as string;

    const res = await exportNdjson({
      token: adminToken,
      query: { project_id: projectId },
    });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    expect(res.headers['content-disposition']).toContain('attachment');

    const lines = parseLines(res.body);
    expect(lines.length).toBeGreaterThan(0);
    const entry = lines.find((l) => {
      return l.resource_public_id === secretId;
    });
    expect(entry).toBeDefined();
    // snake_case contract, same field set as the read API.
    expect(entry!.action).toBe('secrets:CreateSecret');
    expect(entry!.project_id).toBe(projectId);
    expect(entry!.created_at).toBeDefined();
    expect(entry!.resource_srn).toBeDefined();
    // Every line belongs to the requested project.
    for (const line of lines) {
      expect(line.project_id).toBe(projectId);
    }
  });

  test('filters apply to the export the same way they apply to the list', async () => {
    const res = await exportNdjson({
      token: adminToken,
      query: { project_id: projectId, action: 'secrets:DeleteSecret' },
    });
    expect(res.status).toBe(200);

    const lines = parseLines(res.body);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.action).toBe('secrets:DeleteSecret');
    }
  });

  test('a guardrail_evaluation entry exports with snake_case detail keys', async () => {
    const guardrailId = 'guard_auditexport00';
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    await enactAuditedGuardrailDecision({
      enact: () => {
        return undefined;
      },
      projectId: project!.id as number,
      records: [
        {
          kind: 'guardrail_evaluation',
          guardrailId,
          guardrailVersion: 1,
          scope: 'tool',
          tool: 'refund',
          action: 'refund',
          class: 'D',
          decision: 'blocked',
          guardResult: null,
          contextSource: 'none',
          contextSnapshot: {},
          agentId: null,
          orchestrationRunId: null,
          generationId: null,
        },
      ],
    });

    const res = await exportNdjson({
      token: adminToken,
      query: { project_id: projectId, resource_public_id: guardrailId },
    });
    expect(res.status).toBe(200);

    const lines = parseLines(res.body);
    const entry = lines.find((l) => {
      return l.resource_public_id === guardrailId;
    });
    expect(entry).toBeDefined();
    // The export documents itself as "the same fields as the read API"
    // (audit-log.md) — `detail`'s inner keys must be snake_case here too.
    assertGuardrailEvaluationDetail(entry!.detail, 'snake');
  });

  test('paginates past the internal batch size without dropping or duplicating rows', async () => {
    // The exporter pages the table internally; assert every id is unique and
    // the count matches every page of the list endpoint.
    let total = 0;
    let cursor: string | undefined;
    do {
      const listRes = await authenticatedTestClient(adminToken)
        .get('/api/v1/audit-log')
        .query({ project_id: projectId, limit: '200', cursor });
      total += listRes.body.data.length;
      cursor = listRes.body.next_cursor ?? undefined;
    } while (cursor);

    const res = await exportNdjson({
      token: adminToken,
      query: { project_id: projectId },
    });
    const lines = parseLines(res.body);
    const ids = new Set(
      lines.map((l) => {
        return l.id as string;
      })
    );
    expect(ids.size).toBe(lines.length);
    expect(lines.length).toBe(total);
  });

  test('project_id is required', async () => {
    const res = await exportNdjson({ token: adminToken, query: {} });
    expect(res.status).toBe(400);
  });

  test('unauthenticated export returns 401', async () => {
    const res = await testClient
      .get('/api/v1/audit-log/export')
      .query({ project_id: projectId });
    expect(res.status).toBe(401);
  });

  test('a user without audit:ExportAuditEntries gets 403', async () => {
    // `userToken` holds audit:ListAuditEntries / audit:GetAuditEntry but not
    // the export action — export is a bulk egress path and is granted separately.
    const res = await exportNdjson({
      token: userToken,
      query: { project_id: projectId },
    });
    expect(res.status).toBe(403);
  });

  test('a user with audit:ExportAuditEntries can export', async () => {
    const exportToken = await createScopedPrincipal({
      adminToken,
      projectId,
      username: `${P}exporter`,
      actions: ['audit:ExportAuditEntries'],
    });

    const res = await exportNdjson({
      token: exportToken,
      query: { project_id: projectId },
    });
    expect(res.status).toBe(200);
    expect(parseLines(res.body).length).toBeGreaterThan(0);
  });

  test('an export naming an unknown project returns 403', async () => {
    const res = await exportNdjson({
      token: adminToken,
      query: { project_id: 'proj_doesnotexist00' },
    });
    // Project scoping cannot resolve the id, so the request is refused — the
    // same behavior every other project-scoped list endpoint has.
    expect(res.status).toBe(403);
  });
});

// Global admin operations gate on a direct role comparison rather than
// `isAllowed`, so they never touched the audit instrumentation and produced zero
// entries, successful mutations included.
describe('Audit Log — global admin-gated mutations', () => {
  test('creating a user is audited', async () => {
    const res = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: `${P}-newuser-${Date.now()}`, password: 'pw123456' });
    expect(res.status).toBe(201);

    const entries = await listEntries({ action: 'users:CreateUser' });
    const entry = entries.find((e) => {
      return e.resource_public_id === res.body.id;
    });
    expect(entry).toBeDefined();
    expect(entry!.status).toBe(201);
    expect(entry!.project_id).toBeNull();
    expect(entry!.resource_srn).toBe(`srn:user/${res.body.id}`);
  });

  test('a non-admin creating a user is still audited, as a 403', async () => {
    const res = await authenticatedTestClient(userToken)
      .post('/api/v1/users')
      .send({ username: `${P}-denied-${Date.now()}`, password: 'pw123456' });
    expect(res.status).toBe(403);

    const entries = await listEntries({ action: 'users:CreateUser' });
    expect(
      entries.some((e) => {
        return e.status === 403;
      })
    ).toBe(true);
  });

  test('deleting a user is audited', async () => {
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: `${P}-todelete-${Date.now()}`, password: 'pw123456' });
    const userId = createRes.body.id as string;

    const delRes = await authenticatedTestClient(adminToken).delete(
      `/api/v1/users/${userId}`
    );
    expect(delRes.status).toBe(204);

    const entries = await listEntries({ action: 'users:DeleteUser' });
    const entry = entries.find((e) => {
      return e.resource_public_id === userId;
    });
    expect(entry).toBeDefined();
    expect(entry!.status).toBe(204);
  });

  test('attaching user policies is audited', async () => {
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: `${P}-attach-${Date.now()}`, password: 'pw123456' });
    const targetUserId = createRes.body.id as string;

    const attachRes = await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${targetUserId}/policies`)
      .send({ policy_ids: [] });
    expect(attachRes.status).toBe(204);

    const entries = await listEntries({
      action: 'users:AttachUserPolicies',
    });
    expect(entries.length).toBeGreaterThan(0);
  });

  test('creating, updating, and deleting a policy are all audited', async () => {
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        name: `${P}-policy-${Date.now()}`,
        document: {
          statement: [{ effect: 'Allow', action: ['files:GetFile'] }],
        },
      });
    expect(createRes.status).toBe(201);
    const policyId = createRes.body.id as string;

    const updateRes = await authenticatedTestClient(adminToken)
      .put(`/api/v1/policies/${policyId}`)
      .send({
        document: {
          statement: [{ effect: 'Allow', action: ['files:DeleteFile'] }],
        },
      });
    expect(updateRes.status).toBe(200);

    const deleteRes = await authenticatedTestClient(adminToken).delete(
      `/api/v1/policies/${policyId}`
    );
    expect(deleteRes.status).toBe(204);

    const entries = await listEntries({ resource_public_id: policyId });
    const actions = entries.map((e) => {
      return e.action;
    });
    expect(actions).toContain('policies:CreatePolicy');
    expect(actions).toContain('policies:UpdatePolicy');
    expect(actions).toContain('policies:DeletePolicy');
  });

  test('creating, updating, and deleting a project are all audited', async () => {
    const createRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/projects')
      .send({ name: `${P}-project-${Date.now()}` });
    expect(createRes.status).toBe(201);
    const newProjectId = createRes.body.id as string;

    const updateRes = await authenticatedTestClient(adminToken)
      .patch(`/api/v1/projects/${newProjectId}`)
      .send({ name: `${P}-project-renamed-${Date.now()}` });
    expect(updateRes.status).toBe(200);

    const deleteRes = await authenticatedTestClient(adminToken).delete(
      `/api/v1/projects/${newProjectId}`
    );
    expect(deleteRes.status).toBe(204);

    const entries = await listEntries({ resource_public_id: newProjectId });
    const actions = entries.map((e) => {
      return e.action;
    });
    expect(actions).toContain('projects:CreateProject');
    expect(actions).toContain('projects:UpdateProject');
    expect(actions).toContain('projects:DeleteProject');
  });

  test('upserting the price book is audited', async () => {
    const effectiveFrom = new Date(Date.now() + 86_400_000).toISOString();
    const res = await authenticatedTestClient(adminToken)
      .put('/api/v1/usage/prices')
      .send({
        prices: [
          {
            provider: 'openai',
            model: `${P}-audit-price-model`,
            component: 'input_tokens',
            unit: 'token',
            unit_price: 0.000002,
            effective_from: effectiveFrom,
          },
        ],
      });
    expect(res.status).toBe(200);

    const entries = await listEntries({ action: 'usage:ManagePriceBook' });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].resource_srn).toBe('srn:price_book/default');
  });

  test('creating, updating, and deleting an API key are all audited', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({ name: `${P}-audit-key-${Date.now()}` });
    expect(createRes.status).toBe(201);
    const apiKeyId = createRes.body.id as string;

    const updateRes = await authenticatedTestClient(userToken)
      .patch(`/api/v1/api-keys/${apiKeyId}`)
      .send({ name: `${P}-audit-key-renamed` });
    expect(updateRes.status).toBe(200);

    const deleteRes = await authenticatedTestClient(userToken).delete(
      `/api/v1/api-keys/${apiKeyId}`
    );
    expect(deleteRes.status).toBe(204);

    const entries = await listEntries({ resource_public_id: apiKeyId });
    const actions = entries.map((e) => {
      return e.action;
    });
    expect(actions).toContain('api-keys:CreateApiKey');
    expect(actions).toContain('api-keys:UpdateApiKey');
    expect(actions).toContain('api-keys:DeleteApiKey');
  });

  test('a non-owner, non-admin updating an API key is audited as a 403', async () => {
    const createRes = await authenticatedTestClient(userToken)
      .post('/api/v1/api-keys')
      .send({ name: `${P}-owned-key-${Date.now()}` });
    const apiKeyId = createRes.body.id as string;

    const updateRes = await authenticatedTestClient(noPermToken)
      .patch(`/api/v1/api-keys/${apiKeyId}`)
      .send({ name: 'hijacked' });
    expect(updateRes.status).toBe(403);

    const entries = await listEntries({ resource_public_id: apiKeyId });
    const denied = entries.find((e) => {
      return e.action === 'api-keys:UpdateApiKey' && e.status === 403;
    });
    expect(denied).toBeDefined();
  });
});
