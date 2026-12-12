import { resolveGenerationEndUser } from './generationAttribution';
import { pinCallingProject, pinServerIdentityToolContext } from './toolContext';
import { stampToolContextLayer } from './toolContextLayer';
import type { WorkAuthority } from './workAuthority';

/** The bag with the served actor stamped, when it names no session or actor. */
const withServedActorContext = async (args: {
  toolContext?: Record<string, string>;
  actorId: string | null | undefined;
  projectId: number;
}): Promise<Record<string, string> | undefined> => {
  const named = Object.keys(args.toolContext ?? {}).some((key) => {
    return ['session_id', 'actor_id'].includes(key.toLowerCase());
  });
  if (!args.actorId || named) return args.toolContext;
  const { actor } = await resolveGenerationEndUser({
    actorId: args.actorId,
    projectId: args.projectId,
  });
  if (!actor) return args.toolContext;
  return pinServerIdentityToolContext({
    toolContext: args.toolContext,
    identity: {
      actorId: actor.publicId,
      actorExternalId: actor.externalId ?? undefined,
    },
  });
};

/**
 * The bag a stored tool's call forwards: the authority's layer stamped; when
 * it names no session or actor, the actor the work serves, as
 * `withServedActor` does for a generation; then the calling project pinned.
 */
export const toolCallContext = async (args: {
  toolContext?: Record<string, string>;
  authority: WorkAuthority | null;
  projectId: number;
  callingProjectPublicId: string | null;
}): Promise<Record<string, string> | undefined> => {
  return pinCallingProject({
    toolContext: await withServedActorContext({
      toolContext: stampToolContextLayer(args),
      actorId: args.authority?.actor,
      projectId: args.projectId,
    }),
    callingProjectPublicId: args.callingProjectPublicId,
  });
};
