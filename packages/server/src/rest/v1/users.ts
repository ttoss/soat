import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError, notFound } from 'src/errors';
import { resourceSrn, topLevelSrn } from 'src/lib/srnNames';
import {
  attachUserPolicies,
  createFirstAdminUser,
  createUser,
  deleteUser,
  getUser,
  listUsers,
  loginUser,
} from 'src/lib/users';

import { parsePagination, requireAdmin, requireAuth } from './helpers';

const usersRouter = new Router<Context>();

usersRouter.get('/users/me', async (ctx: Context) => {
  requireAuth(ctx);

  const { publicId } = ctx.authUser;
  ctx.body = {
    id: publicId,
    srn: publicId && resourceSrn({ type: 'user', id: publicId, root: null }),
    username: ctx.authUser.username,
    role: ctx.authUser.role,
  };
});

usersRouter.get('/users', async (ctx: Context) => {
  await requireAdmin(ctx, 'users:ListUsers', topLevelSrn({ type: 'user' }));
  ctx.body = await listUsers(parsePagination(ctx));
});

usersRouter.get('/users/:user_id', async (ctx: Context) => {
  await requireAdmin(
    ctx,
    'users:GetUser',
    topLevelSrn({ type: 'user', id: ctx.params.user_id })
  );
  const user = await getUser({ id: ctx.params.user_id });

  if (!user) {
    throw notFound({ noun: 'User', id: ctx.params.user_id });
  }

  ctx.body = user;
});

usersRouter.post('/users', async (ctx: Context) => {
  await requireAdmin(ctx, 'users:CreateUser', topLevelSrn({ type: 'user' }));
  const body = ctx.request.body as {
    username: string;
    password: string;
    role?: 'admin' | 'user';
  };

  const user = await createUser(body);
  ctx.status = 201;
  ctx.body = user;
});

usersRouter.post('/users/bootstrap', async (ctx: Context) => {
  const body = ctx.request.body as {
    username: string;
    password: string;
  };

  const user = await createFirstAdminUser(body);

  if (!user) {
    throw new DomainError('BOOTSTRAP_ALREADY_COMPLETED', 'Users already exist');
  }

  ctx.status = 201;
  ctx.body = user;
});

usersRouter.post('/users/login', async (ctx: Context) => {
  const { username, password } = ctx.request.body as {
    username: string;
    password: string;
  };

  const result = await loginUser({ username, password });

  if (!result) {
    throw new DomainError('UNAUTHORIZED', 'Invalid credentials');
  }

  ctx.body = result;
});

usersRouter.delete('/users/:user_id', async (ctx: Context) => {
  await requireAdmin(
    ctx,
    'users:DeleteUser',
    topLevelSrn({ type: 'user', id: ctx.params.user_id })
  );
  const deleted = await deleteUser({ id: ctx.params.user_id });

  if (!deleted) {
    throw notFound({ noun: 'User', id: ctx.params.user_id });
  }

  ctx.status = 204;
});

usersRouter.put('/users/:user_id/policies', async (ctx: Context) => {
  requireAuth(ctx);
  await requireAdmin(
    ctx,
    'users:AttachUserPolicies',
    topLevelSrn({ type: 'user', id: ctx.params.user_id })
  );
  const { policy_ids: policyIds } = ctx.request.body as {
    policy_ids: string[];
  };

  if (!Array.isArray(policyIds)) {
    throw new DomainError('VALIDATION_FAILED', 'policy_ids must be an array');
  }

  await attachUserPolicies({
    userId: ctx.params.user_id,
    policyIds,
    writer: ctx.authUser,
  });

  ctx.status = 204;
});

export { usersRouter };
