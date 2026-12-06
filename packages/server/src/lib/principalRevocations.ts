import createDebug from 'debug';

import { db } from '../db';
import { requirePrincipal } from './iamTokens';

const log = createDebug('naturali-engine:principalRevocations');

type OpaquePrincipal = { type: string; id: string };

/**
 * Revokes an opaque principal in a project as of now: work acting for it on a
 * credential issued until now resolves no caller. Revoking it again moves the
 * date forward; nothing un-revokes.
 */
export const revokePrincipal = async (args: {
  projectId: number;
  principal: unknown;
}): Promise<void> => {
  const principal = requirePrincipal(args.principal);
  await db.PrincipalRevocation.upsert({
    projectId: args.projectId,
    principalType: principal.type,
    principalId: principal.id,
    revokedAt: new Date(),
  });
  log(
    'revokePrincipal: project=%d %s:%s',
    args.projectId,
    principal.type,
    principal.id
  );
};

/**
 * Whether `principal` is revoked in the project `projectPublicId` names for a
 * credential issued at `issuedAt` (epoch ms): revoked when issued at or
 * before the revocation, or when its issue time is unknown. A null project
 * matches no project row, so unpinned work is never revoked.
 */
export const isPrincipalRevoked = async (args: {
  projectPublicId: string | null;
  principal: OpaquePrincipal;
  issuedAt: number | undefined;
}): Promise<boolean> => {
  const row = await db.PrincipalRevocation.findOne({
    attributes: ['revokedAt'],
    where: {
      principalType: args.principal.type,
      principalId: args.principal.id,
    },
    include: [
      {
        model: db.Project,
        attributes: [],
        where: { publicId: args.projectPublicId },
        required: true,
      },
    ],
  });
  if (!row) return false;
  return (
    args.issuedAt === undefined || args.issuedAt <= row.revokedAt.getTime()
  );
};
