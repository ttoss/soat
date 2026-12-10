import crypto from 'node:crypto';

import { db } from 'src/db';
import { actorTokenAudience } from 'src/lib/actorIssuer';
import { EMBEDDING_USAGE_SOURCE } from 'src/lib/usageEmbeddingRecording';

import { setupProjectWithUsers, testGrant } from '../../fixtures/bootstrap';
import { createPlaybookCase } from '../../fixtures/playbookCase';
import { seedUsageEvent } from '../../fixtures/quotaSeed';
import { authenticatedTestClient } from '../../testClient';

/**
 * A case's knowledge is read under the playbook version's `policy_ids`, the
 * authority its executors run under, and a query is billed to the playbook's
 * project: the caller needs only `playbooks:SearchPlaybookCaseKnowledge`.
 */

const CASE_ACTION = 'playbooks:SearchPlaybookCaseKnowledge';

const definition = (args: { regimePaths?: string[]; storeId?: string }) => {
  return {
    knowledge: args.storeId
      ? { memory_store_ids: [args.storeId] }
      : { document_paths: ['/handbook/'] },
    nodes: [
      {
        id: 'regime',
        title: 'Regime',
        kind: 'collect',
        final: true,
        knowledge: { document_paths: args.regimePaths ?? ['/regimes/'] },
        inputs: [
          {
            name: 'regime',
            schema: { type: 'string' },
            required: true,
            source: 'manual',
          },
        ],
      },
    ],
  };
};

type Project = { publicId: string; internalId: number };

describe('Playbook case knowledge search under the playbook authority', () => {
  let adminToken: string;
  let project: Project;
  let caseOnlyKey: string;
  let handbookId: string;
  let regimeId: string;
  let secretId: string;
  let seq = 0;
  const savedKey = process.env.TOOL_ASSERTION_PRIVATE_KEY;

  const admin = () => {
    return authenticatedTestClient(adminToken);
  };

  const unique = (prefix: string) => {
    seq += 1;
    return `${prefix}-${seq}-${crypto.randomUUID()}`;
  };

  const createIn = async (
    projectId: string,
    path: string,
    body: Record<string, unknown>
  ) => {
    const res = await admin()
      .post(path)
      .send({ project_id: projectId, ...body });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const policy = (projectId: string, statement: object[]) => {
    return createIn(projectId, '/api/v1/policies', { document: { statement } });
  };

  const apiKey = async (projectId: string, policyIds: string[]) => {
    const res = await admin()
      .post('/api/v1/api-keys')
      .send({
        project_id: projectId,
        name: unique('key'),
        policy_ids: policyIds,
      });
    expect(res.status).toBe(201);
    return res.body.key as string;
  };

  const caseOf = async (args: {
    projectId?: string;
    policyIds?: string[];
    regimePaths?: string[];
    storeId?: string;
    actorId?: string;
  }) => {
    const playbookId = await createIn(
      args.projectId ?? project.publicId,
      '/api/v1/playbooks',
      {
        name: unique('case-knowledge'),
        policy_ids: args.policyIds ?? (await testGrant({ token: adminToken })),
        definition: definition(args),
      }
    );
    const res = await createPlaybookCase({
      client: admin(),
      playbookId,
      body: {
        subject: unique('client'),
        ...(args.actorId ? { actor_id: args.actorId } : {}),
      },
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const search = (args: { caseId: string; token: string; body?: object }) => {
    return authenticatedTestClient(args.token)
      .post(`/api/v1/playbook-cases/${args.caseId}/knowledge/search`)
      .send(args.body ?? {});
  };

  const documentIds = (body: { results: { document_id?: string }[] }) => {
    return body.results
      .map((result) => {
        return result.document_id;
      })
      .sort();
  };

  const embeddingMeters = (internalId: number): Promise<number> => {
    return db.UsageEvent.count({
      where: { projectId: internalId, source: EMBEDDING_USAGE_SOURCE },
    });
  };

  const freshProject = async (name: string): Promise<Project> => {
    const res = await admin().post('/api/v1/projects').send({ name });
    expect(res.status).toBe(201);
    const row = await db.Project.findOne({ where: { publicId: res.body.id } });
    return { publicId: res.body.id, internalId: row!.id as number };
  };

  beforeAll(async () => {
    process.env.TOOL_ASSERTION_PRIVATE_KEY = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const setup = await setupProjectWithUsers({
      prefix: 'caseknowledgeauthority',
      policyActions: [],
      createNoPermUser: false,
    });
    adminToken = setup.adminToken;
    const row = await db.Project.findOne({
      where: { publicId: setup.projectId },
    });
    project = { publicId: setup.projectId, internalId: row!.id as number };

    const doc = (content: string, path: string) => {
      return createIn(project.publicId, '/api/v1/documents', { content, path });
    };
    handbookId = await doc('Prices are set per regime.', '/handbook/a.md');
    regimeId = await doc(
      'The simplified regime caps revenue.',
      '/regimes/a.md'
    );
    secretId = await doc('The margin target is confidential.', '/secret/a.md');

    caseOnlyKey = await apiKey(project.publicId, [
      await policy(project.publicId, [
        { effect: 'Allow', action: [CASE_ACTION] },
      ]),
    ]);
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.TOOL_ASSERTION_PRIVATE_KEY;
    else process.env.TOOL_ASSERTION_PRIVATE_KEY = savedKey;
  });

  describe('POST /api/v1/playbook-cases/{case_id}/knowledge/search', () => {
    test('a caller holding only the case action lists the declared sources', async () => {
      const caseId = await caseOf({});

      const res = await search({
        caseId,
        token: caseOnlyKey,
        body: { node_id: 'regime' },
      });

      expect(res.status).toBe(200);
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
    });

    test("a caller holding only the case action ranks a query, billed to the playbook's project", async () => {
      const caseId = await caseOf({});
      const before = await embeddingMeters(project.internalId);

      const res = await search({
        caseId,
        token: caseOnlyKey,
        body: { node_id: 'regime', query: 'simplified regime' },
      });

      expect(res.status).toBe(200);
      expect(res.body.results.length).toBeGreaterThan(0);
      for (const id of documentIds(res.body)) {
        expect([handbookId, regimeId]).toContain(id);
      }
      expect(await embeddingMeters(project.internalId)).toBe(before + 1);
    });

    test("leaves out a source the playbook's policies deny, whoever calls", async () => {
      const denySecret = await policy(project.publicId, [
        { effect: 'Allow', action: ['knowledge:SearchKnowledge'] },
        {
          effect: 'Deny',
          action: ['knowledge:SearchKnowledge'],
          resource: [`srn:project/${project.publicId}/path/secret/*`],
        },
      ]);
      const caseId = await caseOf({
        policyIds: [denySecret],
        regimePaths: ['/regimes/', '/secret/'],
      });

      const res = await search({
        caseId,
        token: adminToken,
        body: { node_id: 'regime' },
      });

      expect(res.status).toBe(200);
      expect(documentIds(res.body)).toEqual([handbookId, regimeId].sort());
    });

    test("reads a declared source the caller's own policies deny", async () => {
      const key = await apiKey(project.publicId, [
        await policy(project.publicId, [
          { effect: 'Allow', action: [CASE_ACTION] },
          {
            effect: 'Deny',
            action: ['knowledge:SearchKnowledge'],
            resource: [`srn:project/${project.publicId}/path/secret/*`],
          },
        ]),
      ]);
      const caseId = await caseOf({ regimePaths: ['/regimes/', '/secret/'] });

      const res = await search({
        caseId,
        token: key,
        body: { node_id: 'regime' },
      });

      expect(res.status).toBe(200);
      expect(documentIds(res.body)).toEqual(
        [handbookId, regimeId, secretId].sort()
      );
    });

    test('reads nothing, and bills nothing, when the playbook may read no knowledge', async () => {
      const noKnowledge = await policy(project.publicId, [
        { effect: 'Allow', action: ['playbooks:GetPlaybook'] },
      ]);
      const caseId = await caseOf({ policyIds: [noKnowledge] });
      const before = await embeddingMeters(project.internalId);

      const res = await search({
        caseId,
        token: caseOnlyKey,
        body: { node_id: 'regime', query: 'simplified regime' },
      });

      expect(res.status).toBe(200);
      expect(res.body.results).toEqual([]);
      expect(await embeddingMeters(project.internalId)).toBe(before);
    });

    test("a spent budget on the playbook's project refuses a query", async () => {
      const spent = await freshProject(unique('caseknowledgequota'));
      await seedUsageEvent({
        projectInternalId: spent.internalId,
        costUsd: '3.00',
      });
      const quotaId = await createIn(spent.publicId, '/api/v1/quotas', {
        scope: 'project',
        metric: 'cost_usd',
        window: 'calendar_month',
        limit: 1,
      });
      const key = await apiKey(spent.publicId, [
        await policy(spent.publicId, [
          { effect: 'Allow', action: [CASE_ACTION] },
        ]),
      ]);
      const caseId = await caseOf({ projectId: spent.publicId });

      const refused = await search({
        caseId,
        token: key,
        body: { query: 'anything' },
      });
      const listed = await search({ caseId, token: key });

      expect(refused.status).toBe(429);
      expect(refused.body.error).toMatchObject({
        code: 'QUOTA_EXCEEDED',
        meta: { quota_id: quotaId, metric: 'cost_usd' },
      });
      expect(await embeddingMeters(spent.internalId)).toBe(0);
      expect(listed.status).toBe(200);
    });

    test("an actor token reads only its actor's memories", async () => {
      const actor = async () => {
        return createIn(project.publicId, '/api/v1/actors', {
          name: unique('actor'),
        });
      };
      const actorX = await actor();
      const actorY = await actor();
      const storeId = await createIn(
        project.publicId,
        '/api/v1/memory-stores',
        {
          name: unique('store'),
        }
      );
      const memory = async (actorId: string) => {
        const res = await admin()
          .post('/api/v1/memories')
          .send({
            memory_store_id: storeId,
            content: unique('fact'),
            actor_id: actorId,
          });
        expect(res.status).toBe(201);
        return res.body.id as string;
      };
      const mine = await memory(actorX);
      const theirs = await memory(actorY);
      const actorPolicy = await policy(project.publicId, [
        { effect: 'Allow', action: [CASE_ACTION] },
      ]);
      const patched = await admin()
        .patch(`/api/v1/projects/${project.publicId}`)
        .send({ actor_policy_ids: [actorPolicy] });
      expect(patched.status).toBe(200);
      const minted = await admin()
        .post('/api/v1/actor-tokens')
        .send({ actor_id: actorX, audience: actorTokenAudience() });
      expect(minted.status).toBe(201);
      const caseX = await caseOf({ storeId, actorId: actorX });
      const caseY = await caseOf({ storeId, actorId: actorY });

      const res = await search({
        caseId: caseX,
        token: minted.body.access_token,
        body: { query: 'fact' },
      });
      const other = await search({
        caseId: caseY,
        token: minted.body.access_token,
        body: { query: 'fact' },
      });

      expect(res.status).toBe(200);
      const ids = res.body.results.map((row: { memory_id: string }) => {
        return row.memory_id;
      });
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
      expect(other.status).toBe(404);
    });

    test('refuses a caller holding knowledge and embeddings but not the case action', async () => {
      const key = await apiKey(project.publicId, [
        await policy(project.publicId, [
          {
            effect: 'Allow',
            action: [
              'knowledge:SearchKnowledge',
              'embeddings:CreateEmbeddings',
              'playbooks:GetPlaybookCase',
            ],
          },
        ]),
      ]);
      const caseId = await caseOf({});

      const res = await search({ caseId, token: key, body: { query: 'x' } });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });
});
