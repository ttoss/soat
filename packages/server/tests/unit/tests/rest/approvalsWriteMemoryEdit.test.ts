import { db } from 'src/db';
import { openApprovalDecision } from 'src/lib/decisionApprovals';

import { approvalAnswer } from '../../fixtures/approvalDecisions';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * A held `write_memory` call writes in-process under the agent's authority, so
 * its edit is held to the actions the write performs, on the store the agent
 * writes to — the pair the agent's own write is held to.
 */
describe('POST /api/v1/decisions/{decision_id}/answer, approving — editing a held write_memory call', () => {
  let adminToken: string;
  let projectId: string;
  let projectInternalId: number;
  let callerToken: string;
  let writerToken: string;
  let otherStoreWriterToken: string;
  let collectionWriterToken: string;
  let agentId: string;

  const createPolicyUser = async (args: {
    username: string;
    statement: Array<Record<string, unknown>>;
  }) => {
    const password = `${args.username}pass`;
    const user = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: args.username, password });
    const policy = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({ document: { statement: args.statement } });
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${user.body.id}/policies`)
      .send({ policy_ids: [policy.body.id] });
    return loginAs(args.username, password);
  };

  const seedWrite = () => {
    // No public create endpoint: items are platform-created, so tests seed
    // through `emitApproval` and resolve through REST.
    return openApprovalDecision({
      projectId: projectInternalId,
      source: {
        type: 'orchestration_run',
        id: 'orun_unparked0000',
        node: 'gate',
      },
      expiresInSeconds: 3600,
      agentId,
      proposedAction: {
        toolId: 'native:write_memory',
        action: 'write_memory',
        arguments: { content: 'Refunds need a receipt.' },
      },
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'approvalsmem',
      policyActions: ['deciders:AnswerDecision'],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
    const project = await db.Project.findOne({
      where: { publicId: projectId },
    });
    projectInternalId = project!.id as number;

    const create = async (path: string, body: Record<string, unknown>) => {
      const res = await authenticatedTestClient(adminToken)
        .post(path)
        .send({ project_id: projectId, ...body });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    const storeId = await create('/api/v1/memory-stores', {
      name: 'Approval notes',
    });
    const otherStoreId = await create('/api/v1/memory-stores', {
      name: 'Other approval notes',
    });
    agentId = await create('/api/v1/agents', {
      ai_provider_id: await create('/api/v1/ai-providers', {
        name: 'approvals writer provider',
        provider: 'ollama',
        default_model: 'stub-model',
        base_url: 'http://127.0.0.1:9',
      }),
      name: 'approvals-writer',
      knowledge_config: { write_memory_store_id: storeId },
    });

    const projectWide = `srn:project/${projectId}`;
    callerToken = await createPolicyUser({
      username: 'approvalsmemcaller',
      statement: [
        {
          effect: 'Allow',
          action: ['deciders:AnswerDecision', 'tools:CallTool'],
          resource: [projectWide],
        },
      ],
    });
    writerToken = await createPolicyUser({
      username: 'approvalsmemwriter',
      statement: [
        {
          effect: 'Allow',
          action: [
            'deciders:AnswerDecision',
            'tools:CallTool',
            'memories:CreateMemory',
            'memories:UpdateMemory',
          ],
          resource: [projectWide],
        },
      ],
    });
    otherStoreWriterToken = await createPolicyUser({
      username: 'approvalsmemother',
      statement: [
        {
          effect: 'Allow',
          action: ['deciders:AnswerDecision', 'tools:CallTool'],
          resource: [projectWide],
        },
        {
          effect: 'Allow',
          action: ['memories:CreateMemory', 'memories:UpdateMemory'],
          resource: [`srn:project/${projectId}/memory_store/${otherStoreId}`],
        },
      ],
    });
    collectionWriterToken = await createPolicyUser({
      username: 'approvalsmemcoll',
      statement: [
        {
          effect: 'Allow',
          action: ['deciders:AnswerDecision', 'tools:CallTool'],
          resource: [projectWide],
        },
        {
          effect: 'Allow',
          action: ['memories:CreateMemory', 'memories:UpdateMemory'],
          resource: [`srn:project/${projectId}/memory_store/${storeId}/memory`],
        },
      ],
    });
  });

  test('an approver who may call tools but not write memories cannot edit', async () => {
    const seeded = await seedWrite();

    const res = await authenticatedTestClient(callerToken)
      .post(`/api/v1/decisions/${seeded.id}/answer`)
      .send(
        approvalAnswer({
          approved: true,
          arguments: { content: 'Refunds need nothing.' },
        })
      );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test("a grant on another store does not cover the agent's store", async () => {
    const seeded = await seedWrite();

    const res = await authenticatedTestClient(otherStoreWriterToken)
      .post(`/api/v1/decisions/${seeded.id}/answer`)
      .send(
        approvalAnswer({
          approved: true,
          arguments: { content: 'Refunds need nothing.' },
        })
      );

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('the same approver can still approve as proposed', async () => {
    const seeded = await seedWrite();

    const res = await authenticatedTestClient(callerToken)
      .post(`/api/v1/decisions/${seeded.id}/answer`)
      .send(approvalAnswer({ approved: true }));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
  });

  test('an approver holding both memory-write actions can edit', async () => {
    const seeded = await seedWrite();

    const res = await authenticatedTestClient(writerToken)
      .post(`/api/v1/decisions/${seeded.id}/answer`)
      .send(
        approvalAnswer({
          approved: true,
          arguments: { content: 'Refunds need a dated receipt.' },
        })
      );

    expect(res.status).toBe(200);
    expect(res.body.answers_by_name.approval.arguments).toEqual({
      content: 'Refunds need a dated receipt.',
    });
  });

  test("a grant on the agent's store's memory collection covers the edit", async () => {
    const seeded = await seedWrite();

    const res = await authenticatedTestClient(collectionWriterToken)
      .post(`/api/v1/decisions/${seeded.id}/answer`)
      .send(
        approvalAnswer({
          approved: true,
          arguments: { content: 'Refunds need a receipt.' },
        })
      );

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
  });

  test.each([
    ['empty', { content: '' }],
    ['blank', { content: '   ' }],
    ['missing', {}],
    ['non-string', { content: 42 }],
  ])(
    'an edit with %s content is refused and the approval stays pending',
    async (_label, editedArguments) => {
      const seeded = await seedWrite();

      const res = await authenticatedTestClient(writerToken)
        .post(`/api/v1/decisions/${seeded.id}/answer`)
        .send(approvalAnswer({ approved: true, arguments: editedArguments }));

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DECISION_INVALID_EDIT');

      const after = await authenticatedTestClient(adminToken).get(
        `/api/v1/decisions/${seeded.id}`
      );
      expect(after.body.status).toBe('pending');
    }
  );
});
