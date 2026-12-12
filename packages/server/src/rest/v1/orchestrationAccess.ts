/**
 * The orchestration cluster's binding of the shared item-route preamble.
 *
 * An orchestration's routes and its version history authorize against
 * `srn:project/<project>/orchestration/<id>`; a run against its own name
 * under it, `…/orchestration/<id>/orchestration_run/<run_id>`, which a
 * statement on the orchestration reaches by ancestry.
 *
 * Lives beside `orchestrationAuth.ts` rather than inside it because that module
 * is the *audit* half of the same preamble, and the two are imported by
 * different sets of routes.
 */
import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import {
  findRunOrchestrationId,
  orchestrations,
} from 'src/lib/orchestrationAccessor';
import { readsShowing } from 'src/lib/permissionCatalog';

import {
  authorizeResource,
  makeItemRouteAuthorizer,
  type ResourceAccess,
} from './resourceAccess';
import { resourcePins } from './resourcePins';

const orchestrationAccess = makeItemRouteAuthorizer({
  findScope: orchestrations.findScope,
  resourceType: 'orchestration',
  shownBy: readsShowing({ module: 'orchestrations', noun: 'Orchestration' }),
  param: 'orchestration_id',
  label: 'Orchestration',
  errorCode: 'ORCHESTRATION_NOT_FOUND',
});

/** A read of one orchestration or its versions. */
export const authorizeOrchestrationRead = orchestrationAccess.authorizeRead;

/** Anything that changes an orchestration or restores a version. */
export const authorizeOrchestrationWrite = orchestrationAccess.authorizeWrite;

const runPins = resourcePins({ listOperation: 'listOrchestrationRuns' });

const authorizeRun = async (args: {
  ctx: Context;
  action: string;
  onDenied: 'hide' | 'refuse';
}): Promise<ResourceAccess> => {
  const runId = args.ctx.params.orchestration_run_id;
  const orchestrationId = await findRunOrchestrationId({ id: runId });

  const access = await authorizeResource({
    ctx: args.ctx,
    scope: orchestrationId
      ? await orchestrations.findScope({ id: orchestrationId })
      : null,
    resourceType: 'orchestration_run',
    parent: orchestrationId
      ? { type: 'orchestration', id: orchestrationId }
      : undefined,
    shownBy: readsShowing({ module: 'orchestrations', noun: 'Run' }),
    resourceId: runId,
    label: 'Run',
    errorCode: 'ORCHESTRATION_RUN_NOT_FOUND',
    action: args.action,
    onDenied: args.onDenied,
  });
  runPins.assertItem({
    ctx: args.ctx,
    item: { orchestration_id: orchestrationId },
    notFound: () => {
      return notFound({
        noun: 'Run',
        id: runId,
        code: 'ORCHESTRATION_RUN_NOT_FOUND',
      });
    },
  });
  return access;
};

/** `GetRun`: a run the caller may not read is indistinguishable from absence. */
export const authorizeRunRead = async (args: {
  ctx: Context;
  action: string;
}): Promise<ResourceAccess> => {
  return authorizeRun({ ...args, onDenied: 'hide' });
};

/** `CancelRun` / `PauseRun` / `ResumeRun` / `SubmitHumanInput`. */
export const authorizeRunWrite = async (args: {
  ctx: Context;
  action: string;
}): Promise<ResourceAccess> => {
  return authorizeRun({ ...args, onDenied: 'refuse' });
};
