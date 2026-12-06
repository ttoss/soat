import type { Tool } from 'ai';
import { resolveNaturaliEngineTools } from 'src/lib/agentToolResolverExternalTools';
import type { PolicyDocument } from 'src/lib/iam';
import { toolErrorAnswer } from 'src/lib/toolErrorRelay';
import type { WorkAuthority } from 'src/lib/workAuthority';

import { agentRefusal } from '../../fixtures/agentRefusal';
import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { ORPHAN_AUTHORITY } from '../../fixtures/workAuthority';
import {
  authenticatedTestClient,
  loginAs,
  workAuthorityOfToken,
} from '../../testClient';

// A protocol test reads the call, not its meter: no project, so the
// recorder's write is refused and swallowed.
const AGENT_ID = 'agent_boundscope0001';

const UNMETERED = {
  projectId: 0,
  toolId: null,
  workId: null,
  attribution: {},
  sender: { authority: ORPHAN_AUTHORITY },
};

/**
 * A builtin action dispatches under the turn's authority, the caller held to
 * the agent's `policy_ids`, so the route checks both against the target's SRN
 * and tags: an operator can confine an agent to named resources whoever
 * invoked it. Executed against the real in-process dispatch.
 */
describe('a builtin tool is bounded by the resource its arguments name', () => {
  let adminToken: string;
  let adminAuthority: WorkAuthority;
  let projectId: string;
  let allowedStoreId: string;
  let otherStoreId: string;

  const resolveGetMemoryStore = (policy: PolicyDocument): Tool => {
    const tools = resolveNaturaliEngineTools({
      meter: UNMETERED,
      typedTool: {
        name: 'platform',
        description: null,
        actions: ['get-memory-store'],
      },
      authority: adminAuthority,
      projectPublicId: projectId,
      agentAuthority: {
        runAs: 'caller',
        agentId: AGENT_ID,
        caps: [{ by: { type: 'agent', id: AGENT_ID }, policy }],
      },
      buildContextHeaders: () => {
        return {};
      },
      logToolCallingError: () => {},
    });
    return tools['platform_get-memory-store'];
  };

  const callWith = async (args: {
    tool: Tool;
    memoryStoreId: string;
  }): Promise<{ id?: string; error?: unknown }> => {
    // A refusal is thrown and relayed as the tool result a turn reads.
    try {
      return (await args.tool.execute?.(
        { memory_store_id: args.memoryStoreId },
        { messages: [], toolCallId: 'call_1', context: undefined }
      )) as { id?: string };
    } catch (error) {
      const answer = toolErrorAnswer(error);
      if (!answer) throw error;
      return answer.result;
    }
  };

  const allowMemoriesOn = (resource: string): PolicyDocument => {
    return {
      statement: [
        { effect: 'Allow', action: ['memories:*'], resource: [resource] },
      ],
    };
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'boundscope',
      policyActions: ['memories:*'],
    });
    adminToken = setup.adminToken;
    adminAuthority = await workAuthorityOfToken({
      token: adminToken,
      project: null,
    });
    projectId = setup.projectId;
    await loginAs('boundscopeadmin', 'supersecret');

    const allowed = await authenticatedTestClient(adminToken)
      .post('/api/v1/memory-stores')
      .send({
        project_id: projectId,
        name: 'Boundary Allowed Store',
        tags: { env: 'prod' },
      });
    allowedStoreId = allowed.body.id;

    const other = await authenticatedTestClient(adminToken)
      .post('/api/v1/memory-stores')
      .send({ project_id: projectId, name: 'Boundary Other Store' });
    otherStoreId = other.body.id;
  });

  test('the named resource is reached', async () => {
    const tool = resolveGetMemoryStore(
      allowMemoriesOn(`srn:project/${projectId}/memory_store/${allowedStoreId}`)
    );

    const result = await callWith({ tool, memoryStoreId: allowedStoreId });

    expect(result.error).toBeUndefined();
    expect(result.id).toBe(allowedStoreId);
  });

  test('another resource of the same type is refused', async () => {
    const tool = resolveGetMemoryStore(
      allowMemoriesOn(`srn:project/${projectId}/memory_store/${allowedStoreId}`)
    );

    const result = await callWith({ tool, memoryStoreId: otherStoreId });

    expect(result).toEqual(
      agentRefusal({ agentId: AGENT_ID, action: 'memories:GetMemoryStore' })
    );
  });

  test('a resource-tag condition reads the target resource tags', async () => {
    const agentPolicy: PolicyDocument = {
      statement: [
        {
          effect: 'Allow',
          action: ['memories:*'],
          resource: ['*'],
          condition: { StringEquals: { 'iam:ResourceTag/env': 'prod' } },
        },
      ],
    };

    const tagged = await callWith({
      tool: resolveGetMemoryStore(agentPolicy),
      memoryStoreId: allowedStoreId,
    });
    expect(tagged.error).toBeUndefined();

    const untagged = await callWith({
      tool: resolveGetMemoryStore(agentPolicy),
      memoryStoreId: otherStoreId,
    });
    expect(untagged).toEqual(
      agentRefusal({ agentId: AGENT_ID, action: 'memories:GetMemoryStore' })
    );
  });

  test('a preset-supplied resource is the one the boundary is checked against', async () => {
    // The operator pins the store the agent may read; the model passes no
    // argument at all. Checking the model's arguments alone would find no
    // resource and refuse the call the operator explicitly allowed.
    const tools = resolveNaturaliEngineTools({
      meter: UNMETERED,
      typedTool: {
        name: 'platform',
        description: null,
        actions: ['get-memory-store'],
        presetParameters: { memory_store_id: allowedStoreId },
      },
      authority: adminAuthority,
      projectPublicId: projectId,
      agentAuthority: {
        runAs: 'caller',
        agentId: AGENT_ID,
        caps: [
          {
            by: { type: 'agent', id: AGENT_ID },
            policy: allowMemoriesOn(
              `srn:project/${projectId}/memory_store/${allowedStoreId}`
            ),
          },
        ],
      },
      buildContextHeaders: () => {
        return {};
      },
      logToolCallingError: () => {},
    });

    const result = (await tools['platform_get-memory-store'].execute?.(
      {},
      { messages: [], toolCallId: 'call_1', context: undefined }
    )) as { id?: string; error?: string };

    expect(result.error).toBeUndefined();
    expect(result.id).toBe(allowedStoreId);
  });

  test('a wildcard boundary still reaches every resource', async () => {
    const tool = resolveGetMemoryStore(allowMemoriesOn('*'));

    const result = await callWith({ tool, memoryStoreId: otherStoreId });

    expect(result.error).toBeUndefined();
    expect(result.id).toBe(otherStoreId);
  });
});
