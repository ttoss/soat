import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { readsShowing } from 'src/lib/permissionCatalog';
import {
  findCasePinnedFields,
  findCasePlaybookId,
  playbookCases,
} from 'src/lib/playbookCases';
import { playbooks } from 'src/lib/playbooks';

import {
  authorizeResource,
  makeItemRouteAuthorizer,
  type ResourceAccess,
} from './resourceAccess';
import { resourcePins } from './resourcePins';

/** Every `/playbooks/:playbook_id` route authorizes against the playbook's SRN. */
export const playbookAccess = makeItemRouteAuthorizer({
  findScope: playbooks.findScope,
  resourceType: 'playbook',
  shownBy: readsShowing({ module: 'playbooks', noun: 'Playbook' }),
  param: 'playbook_id',
  label: 'Playbook',
});

/** A playbook's cases: `…/playbook/<playbook_id>/playbook_case`. */
export const playbookCaseCollectionAccess = makeItemRouteAuthorizer({
  findScope: playbooks.findScope,
  resourceType: 'playbook_case',
  parentType: 'playbook',
  shownBy: readsShowing({ module: 'playbooks', noun: 'Playbook' }),
  param: 'playbook_id',
  label: 'Playbook',
});

/**
 * A case's own name under its playbook, which carries the project:
 * `…/playbook/<playbook_id>/playbook_case/<case_id>`.
 */
const authorizeCaseById = async (args: {
  ctx: Context;
  id: string;
  action: string;
  onDenied: 'hide' | 'refuse';
}): Promise<ResourceAccess> => {
  const playbookId = await findCasePlaybookId({ id: args.id });
  return authorizeResource({
    ctx: args.ctx,
    scope: playbookId ? await playbooks.findScope({ id: playbookId }) : null,
    resourceType: 'playbook_case',
    parent: playbookId ? { type: 'playbook', id: playbookId } : undefined,
    shownBy: readsShowing({ module: 'playbooks', noun: 'PlaybookCase' }),
    resourceId: args.id,
    label: 'Playbook case',
    action: args.action,
    onDenied: args.onDenied,
  });
};

type CaseAuthorize = (args: {
  ctx: Context;
  action: string;
}) => Promise<ResourceAccess>;

const caseAuthorizer: Record<
  'authorizeRead' | 'authorizeWrite',
  CaseAuthorize
> = {
  authorizeRead: (args) => {
    return authorizeCaseById({
      ...args,
      id: args.ctx.params.case_id,
      onDenied: 'hide',
    });
  },
  authorizeWrite: (args) => {
    return authorizeCaseById({
      ...args,
      id: args.ctx.params.case_id,
      onDenied: 'refuse',
    });
  },
};

const playbookCasePins = resourcePins({
  listOperation: 'listPlaybookCases',
});

/**
 * The end user a request serves (a session turn's builtin call, an
 * `On-Behalf-Of` assertion naming one): it reaches that actor's cases only,
 * whether or not the call names `?actor_id`.
 */
const servedActor = (ctx: Context): string | null => {
  return ctx.authUser?.actor ?? null;
};

const actorMismatch = (actor: string): DomainError => {
  return new DomainError(
    'PLAYBOOK_CASE_ACTOR_MISMATCH',
    `This request serves actor ${actor}, so \`actor_id\` must name it.`,
    { actor_id: actor }
  );
};

/** Whether a case is outside the actor the request serves. */
const outsideServedActor = (args: {
  ctx: Context;
  item: { actor_id: string | null } | null;
}): boolean => {
  const actor = servedActor(args.ctx);
  return actor !== null && args.item?.actor_id !== actor;
};

/**
 * The case pins and the served actor ride on authorization, so no case route
 * can act without them: a case outside either is `404`.
 */
const pinnedCase = (authorize: CaseAuthorize): CaseAuthorize => {
  return async (args) => {
    const access = await authorize(args);
    if (playbookCasePins.isPinned(args.ctx) || servedActor(args.ctx)) {
      const id = args.ctx.params.case_id;
      const notFound = () => {
        return playbookCases.notFound(id);
      };
      const item = playbookCasePins.assertItem({
        ctx: args.ctx,
        item: await findCasePinnedFields({ id }),
        notFound,
      });
      if (outsideServedActor({ ctx: args.ctx, item })) throw notFound();
    }
    return access;
  };
};

/**
 * The actor a case listing filters by: the served actor, else the
 * `?actor_id` pin. A pin naming another actor than the served one is refused.
 */
export const caseListActor = (ctx: Context): string | undefined => {
  const pinned = playbookCasePins.read(ctx, 'actor_id');
  const actor = servedActor(ctx);
  if (actor === null) return pinned;
  if (pinned !== undefined && pinned !== actor) throw actorMismatch(actor);
  return actor;
};

/**
 * The `actor_id` a case is created with. A request serving an actor names
 * that actor, so a case's owner is always explicit.
 */
export const caseCreateActor = (args: {
  ctx: Context;
  actorId: unknown;
}): unknown => {
  const actor = servedActor(args.ctx);
  if (actor !== null && args.actorId !== actor) throw actorMismatch(actor);
  return args.actorId;
};

/**
 * Every `/playbook-cases/:case_id` route authorizes against the case's SRN and
 * honours its pins and the served actor.
 */
export const playbookCaseAccess = {
  authorizeRead: pinnedCase(caseAuthorizer.authorizeRead),
  authorizeWrite: pinnedCase(caseAuthorizer.authorizeWrite),
};

/**
 * Whether the caller may read a case, by the same checks `GET` of it makes; a
 * case the caller cannot read is one it cannot bind.
 */
export const caseReadableBy = (ctx: Context) => {
  return async (casePublicId: string): Promise<boolean> => {
    if (
      servedActor(ctx) &&
      outsideServedActor({
        ctx,
        item: await findCasePinnedFields({ id: casePublicId }),
      })
    ) {
      return false;
    }
    return authorizeCaseById({
      ctx,
      id: casePublicId,
      action: 'playbooks:GetPlaybookCase',
      onDenied: 'hide',
    }).then(
      () => {
        return true;
      },
      (error: unknown) => {
        if (error instanceof DomainError) return false;
        throw error;
      }
    );
  };
};
