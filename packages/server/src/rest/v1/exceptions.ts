import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import {
  acknowledgeException,
  EXCEPTION_KINDS,
  EXCEPTION_SEVERITIES,
  EXCEPTION_STATUSES,
  getException,
  listExceptions,
  resolveException,
} from 'src/lib/exceptions';
import { buildSrn } from 'src/lib/iam';

import type { ProjectOwned } from './helpers';
import {
  parseEnumListQuery,
  parseEnumQuery,
  parsePagination,
  requestPrincipalFromCtx,
  requireAuth,
} from './helpers';
import { resolveListScope } from './listScope';
import { requireAllowed } from './resourceAccess';

const exceptionsRouter = new Router<Context>();

// Item-level SRN so a project-scoped principal (whose policy grants an SRN
// pattern, never the bare `*`) is authorized on get/acknowledge/resolve — see
// the equivalent note in approvals.ts.
const exceptionSrn = (exception: { id: string } & ProjectOwned): string => {
  return buildSrn({
    projectPublicId: exception.project_id!,
    resourceType: 'exception',
    resourceId: exception.id,
  });
};

exceptionsRouter.get('/exceptions', async (ctx: Context) => {
  requireAuth(ctx);

  const { projectIds } = await resolveListScope({
    ctx,
    action: 'exceptions:ListExceptions',
    resourceType: 'exception',
    projectSelector: 'optional',
  });

  ctx.body = await listExceptions({
    projectIds,
    statuses: parseEnumListQuery({
      ctx,
      name: 'status',
      allowed: EXCEPTION_STATUSES,
    }),
    severity: parseEnumQuery({
      ctx,
      name: 'severity',
      allowed: EXCEPTION_SEVERITIES,
    }),
    kind: parseEnumQuery({ ctx, name: 'kind', allowed: EXCEPTION_KINDS }),
    actorId: ctx.query.actor_id as string | undefined,
    ...parsePagination(ctx),
  });
});

exceptionsRouter.get('/exceptions/:exception_id', async (ctx: Context) => {
  requireAuth(ctx);

  const exception = await getException({ id: ctx.params.exception_id });

  await requireAllowed({
    ctx,
    check: {
      projectPublicId: exception.project_id!,
      action: 'exceptions:GetException',
      resource: exceptionSrn(exception),
    },
    notFound: notFound({
      noun: 'Exception',
      id: ctx.params.exception_id,
      code: 'EXCEPTION_NOT_FOUND',
    }),
  });

  ctx.body = exception;
});

exceptionsRouter.post(
  '/exceptions/:exception_id/acknowledge',
  async (ctx: Context) => {
    requireAuth(ctx);

    const exception = await getException({ id: ctx.params.exception_id });

    await requireAllowed({
      ctx,
      check: {
        projectPublicId: exception.project_id!,
        action: 'exceptions:AcknowledgeException',
        resource: exceptionSrn(exception),
      },
      notFound: notFound({
        noun: 'Exception',
        id: ctx.params.exception_id,
        code: 'EXCEPTION_NOT_FOUND',
      }),
    });

    ctx.body = await acknowledgeException({
      id: ctx.params.exception_id,
      acknowledgedBy: requestPrincipalFromCtx(ctx),
    });
  }
);

exceptionsRouter.post(
  '/exceptions/:exception_id/resolve',
  async (ctx: Context) => {
    requireAuth(ctx);

    const exception = await getException({ id: ctx.params.exception_id });

    await requireAllowed({
      ctx,
      check: {
        projectPublicId: exception.project_id!,
        action: 'exceptions:ResolveException',
        resource: exceptionSrn(exception),
      },
      notFound: notFound({
        noun: 'Exception',
        id: ctx.params.exception_id,
        code: 'EXCEPTION_NOT_FOUND',
      }),
    });

    const body = ctx.request.body as { note?: string };

    ctx.body = await resolveException({
      id: ctx.params.exception_id,
      resolvedBy: requestPrincipalFromCtx(ctx),
      note: body.note ?? null,
    });
  }
);

export { exceptionsRouter };
