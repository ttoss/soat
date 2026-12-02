import { db } from 'src/db';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import {
  type ChatCompletionsStub,
  startChatCompletionsStub,
  textCompletion,
} from '../../fixtures/chatCompletionsStub';
import { authenticatedTestClient } from '../../testClient';

/**
 * A conversation turn stores a reference to the messages it read, not a copy;
 * its transcript and dataset promotion rebuild them from the conversation.
 */
describe('Conversation turn input', () => {
  let stub: ChatCompletionsStub;
  let userToken: string;
  let projectId: string;
  let agentId: string;
  let zeroRetentionAgentId: string;

  const AGENT_NAME = 'Turn Input Agent';

  const asUser = () => {
    return authenticatedTestClient(userToken);
  };

  const addUserMessage = async (conversationId: string, message: string) => {
    const res = await asUser()
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .send({ message, role: 'user' });
    expect(res.status).toBe(201);
    return res.body as { document_id: string };
  };

  const generate = async (args: {
    conversationId: string;
    reply: string;
    agentId?: string;
  }): Promise<string> => {
    stub.reply(textCompletion(args.reply));
    const res = await asUser()
      .post(`/api/v1/conversations/${args.conversationId}/generate?wait=true`)
      .send({ agent_id: args.agentId ?? agentId });
    expect(res.status).toBe(200);
    return res.body.generation_id as string;
  };

  /** A conversation of three turns; answers the third turn's generation. */
  const threeTurns = async (agent?: string) => {
    const conversation = await asUser()
      .post('/api/v1/conversations')
      .send({ project_id: projectId });
    expect(conversation.status).toBe(201);
    const conversationId: string = conversation.body.id;
    const first = await addUserMessage(conversationId, 'turn one question');
    await generate({
      conversationId,
      reply: 'turn one answer',
      agentId: agent,
    });
    await addUserMessage(conversationId, 'turn two question');
    await generate({
      conversationId,
      reply: 'turn two answer',
      agentId: agent,
    });
    await addUserMessage(conversationId, 'turn three question');
    const generationId = await generate({
      conversationId,
      reply: 'turn three answer',
      agentId: agent,
    });
    return { conversationId, generationId, firstMessage: first.document_id };
  };

  const transcriptInput = async (generationId: string) => {
    const res = await asUser().get(
      `/api/v1/generations/${generationId}/transcript`
    );
    expect(res.status).toBe(200);
    return res.body.input as Array<{ role: string; content: unknown }> | null;
  };

  const createDataset = async (): Promise<string> => {
    const res = await asUser()
      .post('/api/v1/datasets')
      .send({ project_id: projectId, name: `turn-input-${Date.now()}` });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'convturninput',
      policyActions: [
        'conversations:CreateConversation',
        'conversations:GetConversation',
        'conversations:UpdateConversation',
        'conversations:GenerateConversationMessage',
        'agents:CreateAgentGeneration',
        'generations:GetGeneration',
        'traces:GetTrace',
        'evaluations:CreateDataset',
        'evaluations:UpdateDataset',
        'evaluations:CreateDatasetItem',
        'evaluations:UpdateDatasetItem',
        'evaluations:DeleteDatasetItem',
        'evaluations:GetDataset',
      ],
      createNoPermUser: false,
    });
    userToken = setup.userToken;
    projectId = setup.projectId;
    const asAdmin = authenticatedTestClient(setup.adminToken);

    stub = await startChatCompletionsStub();
    const provider = await asAdmin.post('/api/v1/ai-providers').send({
      project_id: projectId,
      name: 'turn-input-stub',
      provider: 'ollama',
      default_model: 'stub-model',
      base_url: stub.baseUrl,
    });
    expect(provider.status).toBe(201);

    const agent = await asAdmin.post('/api/v1/agents').send({
      project_id: projectId,
      ai_provider_id: provider.body.id,
      name: AGENT_NAME,
      instructions: 'Answer briefly.',
    });
    expect(agent.status).toBe(201);
    agentId = agent.body.id;

    const zeroRetention = await asAdmin.post('/api/v1/agents').send({
      project_id: projectId,
      ai_provider_id: provider.body.id,
      name: 'Turn Input Zero Retention Agent',
      trace_content_mode: 'none',
    });
    expect(zeroRetention.status).toBe(201);
    zeroRetentionAgentId = zeroRetention.body.id;
  });

  afterAll(async () => {
    await stub.close();
  });

  // User turns reach the model as `[<speaker>]: …`; without being told,
  // some models answer in the same shape.
  test('tells the model not to prefix its reply with a speaker label', async () => {
    await threeTurns();

    const sent = stub.completions[stub.completions.length - 1].body
      .messages as Array<{ role: string; content: unknown }>;

    expect(sent).toEqual(
      expect.arrayContaining([
        {
          role: 'system',
          content: expect.stringContaining(
            'Do not prefix your reply with a `[name]:` speaker label.'
          ),
        },
        { role: 'user', content: '[participant]: turn three question' },
      ])
    );
  });

  test('the third turn stores none of the first two turns', async () => {
    const { generationId } = await threeTurns();

    const row = await db.Generation.findOne({
      where: { publicId: generationId },
    });

    const stored = JSON.stringify(row?.inputMessages ?? null);
    expect(stored).not.toContain('turn one');
    expect(stored).not.toContain('turn two');
    expect(stored).not.toContain('turn three');
  });

  test('the transcript rebuilds the persona and every message the turn read', async () => {
    const { generationId } = await threeTurns();

    const input = await transcriptInput(generationId);

    expect(input).toEqual([
      { role: 'system', content: 'Answer briefly.' },
      {
        role: 'system',
        content: expect.stringContaining(`You are ${AGENT_NAME}.`),
      },
      { role: 'user', content: expect.stringContaining('turn one question') },
      { role: 'assistant', content: expect.anything() },
      { role: 'user', content: expect.stringContaining('turn two question') },
      { role: 'assistant', content: expect.anything() },
      { role: 'user', content: expect.stringContaining('turn three question') },
    ]);
    expect(JSON.stringify(input)).toContain('turn one answer');
    expect(JSON.stringify(input)).toContain('turn two answer');
  });

  test('promotion to a dataset item copies the rebuilt input', async () => {
    const { generationId } = await threeTurns();
    const datasetId = await createDataset();

    const res = await asUser()
      .post(`/api/v1/datasets/${datasetId}/items/from-generation`)
      .send({ generation_id: generationId });

    expect(res.status).toBe(201);
    const input = JSON.stringify(res.body.input);
    expect(input).toContain(`You are ${AGENT_NAME}.`);
    expect(input).toContain('turn one question');
    expect(input).toContain('turn two answer');
    expect(input).toContain('turn three question');
    expect(res.body.expected_output).toBe('turn three answer');
  });

  test('a turn whose read message was deleted is no longer reproducible', async () => {
    const { conversationId, generationId, firstMessage } = await threeTurns();
    const deleted = await asUser().delete(
      `/api/v1/conversations/${conversationId}/messages/${firstMessage}`
    );
    expect(deleted.status).toBe(204);
    const datasetId = await createDataset();

    const input = await transcriptInput(generationId);
    const promoted = await asUser()
      .post(`/api/v1/datasets/${datasetId}/items/from-generation`)
      .send({ generation_id: generationId });

    expect(input).toBeNull();
    expect(promoted.status).toBe(409);
    expect(promoted.body.error.code).toBe('GENERATION_INPUT_NOT_REPRODUCIBLE');
  });

  test('a zero-retention turn rebuilds nothing', async () => {
    const { generationId } = await threeTurns(zeroRetentionAgentId);

    const input = await transcriptInput(generationId);

    expect(input).toBeNull();
  });
});
