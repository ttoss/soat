import { db } from '../db';
import type { AgentAuthority } from './agentAuthority';
import { projectSrn } from './srnNames';
import { assertAllowedUnder, turnAuthority } from './turnAuthority';
import { type WorkAuthority, workAuthorityMissing } from './workAuthority';

/**
 * The gate every stored tool's call crosses before it reaches anything, on
 * both surfaces (an agent's turn, `callTool`): `tools:CallTool` on the tool's
 * own name, in the project the call runs in, under the turn's authority,
 * whatever the tool's type; a shared tool reaches that project through its
 * share link, and a shared agent's own tool through the agent's. An `inline`
 * definition is the request's own and has no tool to check.
 */
export const gateToolCall = async (args: {
  /** The tool and its own project, whose name the check reads. */
  tool: { publicId: string; projectId: number } | 'inline';
  callingProjectPublicId: string;
  authority: WorkAuthority | null;
  agentAuthority?: AgentAuthority;
}): Promise<void> => {
  if (args.tool === 'inline') return;
  if (!args.authority) {
    throw workAuthorityMissing({
      work: `The call to tool '${args.tool.publicId}'`,
    });
  }
  const owner = await db.Project.findByPk(args.tool.projectId, {
    attributes: ['publicId'],
  });
  const ownerPublicId = (owner?.publicId as string | undefined) ?? '';
  const agentId = args.agentAuthority?.agentId;
  await assertAllowedUnder({
    authority: turnAuthority(args),
    checks: [
      {
        projectPublicId: args.callingProjectPublicId,
        action: 'tools:CallTool',
        resource: projectSrn({
          projectId: ownerPublicId,
          type: 'tool',
          id: args.tool.publicId,
        }),
        ...(agentId
          ? {
              via: projectSrn({
                projectId: ownerPublicId,
                type: 'agent',
                id: agentId,
              }),
            }
          : {}),
      },
    ],
  });
};
