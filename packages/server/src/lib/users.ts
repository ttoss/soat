import { db } from '../db';
import { notFound } from '../errors';
import {
  comparePassword,
  dummyPasswordHash,
  hashPassword,
  signUserToken,
} from '../middleware/auth';
import { lockForTransaction } from './advisoryLocks';
import { paginatedList } from './pagination';
import { resourceSrn } from './srnNames';
import { assertWriterHolds, type Writer } from './writerRule';

const mapUser = (user: InstanceType<(typeof db)['User']>) => {
  return {
    id: user.publicId,
    srn: resourceSrn({ type: 'user', id: user.publicId, root: null }),
    username: user.username,
    role: user.role,
    created_at: user.createdAt,
    updated_at: user.updatedAt,
  };
};

export const listUsers = async (args?: { limit?: number; cursor?: string }) => {
  return paginatedList({
    limit: args?.limit,
    cursor: args?.cursor,
    filters: {},
    where: undefined,
    order: [['createdAt', 'ASC']],
    query: ({ where, limit, order }) => {
      return db.User.findAll({ where, order, limit });
    },
    map: mapUser,
  });
};

export const getUser = async (args: { id: string }) => {
  const user = await db.User.findOne({ where: { publicId: args.id } });

  if (!user) {
    return null;
  }

  return mapUser(user);
};

export const loginUser = async (args: {
  username: string;
  password: string;
}) => {
  const user = await db.User.findOne({ where: { username: args.username } });

  const valid = await comparePassword(
    args.password,
    user ? (user.passwordHash as string) : await dummyPasswordHash()
  );

  if (!user || !valid) {
    return null;
  }

  const token = signUserToken({
    publicId: user.publicId as string,
    role: user.role as string,
  });

  return { ...mapUser(user), token };
};

export const createUser = async (args: {
  username: string;
  password: string;
  role?: 'admin' | 'user';
}) => {
  const passwordHash = await hashPassword(args.password);
  const user = await db.User.create({
    username: args.username,
    passwordHash,
    role: args.role ?? 'user',
  });

  return mapUser(user);
};

export const createFirstAdminUser = async (args: {
  username: string;
  password: string;
}) => {
  // Refuse before hashing, so a bootstrapped server answers this unauthenticated
  // route without paying for a hash. The count under the lock is the binding one.
  if ((await db.User.count()) > 0) {
    return null;
  }

  const passwordHash = await hashPassword(args.password);

  const user = await db.sequelize.transaction(async (transaction) => {
    await lockForTransaction({
      sequelize: db.sequelize,
      transaction,
      namespace: 'firstAdminBootstrap',
      id: 0,
    });

    if ((await db.User.count({ transaction })) > 0) {
      return null;
    }

    return db.User.create(
      { username: args.username, passwordHash, role: 'admin' },
      { transaction }
    );
  });

  return user ? mapUser(user) : null;
};

export const deleteUser = async (args: { id: string }) => {
  const user = await db.User.findOne({ where: { publicId: args.id } });

  if (!user) {
    return false;
  }

  await user.destroy();
  return true;
};

export const attachUserPolicies = async (args: {
  userId: string;
  policyIds: string[];
  writer: Writer;
}): Promise<void> => {
  const user = await db.User.findOne({ where: { publicId: args.userId } });

  if (!user) {
    throw notFound({ noun: 'User', id: args.userId });
  }

  const policies = await assertWriterHolds({
    carrier: 'users',
    writer: args.writer,
    projectId: null,
    carried: { policyIds: args.policyIds },
  });
  await user.update({
    policyIds: policies.map((policy) => {
      return policy.publicId;
    }),
  });
};
