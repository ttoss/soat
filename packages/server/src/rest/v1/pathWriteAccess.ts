import type { Context } from 'src/Context';
import { type PathWrite, readPathKey } from 'src/lib/pathWriteAccess';

import {
  type AuthenticatedContext,
  requireAuth,
  resolveWriteProjectId,
} from './helpers';

/**
 * The project a write to a path-addressed type lands in, authorized on its
 * type's collection and the SRN of the path it writes
 * (`srn:project/{project}/path/{path}`), so a grant on a directory admits the
 * writes under it and a grant on the collection admits every one. Every such write
 * resolves its project here (`tests/harness/pathWriteAccess.test.mjs`).
 */
export const resolvePathWriteProjectId = async (args: {
  ctx: Context;
  action: string;
  resourceType: string;
  /** Derives the path the write stores, with the function the store uses. */
  key: () => string | null;
  projectPublicId?: string;
}): Promise<number> => {
  requireAuth(args.ctx);
  const key = readPathKey(args);
  const projectId = await resolveWriteProjectId({
    ctx: args.ctx,
    projectPublicId: args.projectPublicId,
    action: args.action,
    resourceType: args.resourceType,
    resourcePath: key.path ?? undefined,
  });
  if ('refusal' in key) throw key.refusal;
  return projectId;
};

/** The request's credential, as the `PathWrite` a lib writer checks with. */
export const requestPathWrite = (
  ctx: AuthenticatedContext,
  action: string
): PathWrite => {
  return { isAllowed: ctx.authUser.isAllowed, action };
};
