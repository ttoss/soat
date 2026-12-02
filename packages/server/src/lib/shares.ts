/**
 * Shares: a project's grant of actions on one of its resources to another
 * project. The record and its reads live here; the accept / suspend / revoke
 * lifecycle is `shareLifecycle.ts`.
 */
import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { DomainError } from '../errors';
import type { ResourceIncludes } from './modelIncludes';
import { paginatedList } from './pagination';
import { type ProjectScope, projectScopeWhere } from './projectScope';
import { makeResourceAccessor, type ResourceScope } from './resourceAccessor';
import {
  assertShareWriterHolds,
  findShareableType,
  type ShareProjection,
} from './shareableTypes';
import { parseShareCap } from './shareCapShape';
import { projectSrn, srnChain, srnLeaf } from './srnNames';
import type { Writer } from './writerRule';

const log = createDebug('soat:shares');

/** The grantee that offers a share to every project. */
export const PUBLIC_GRANTEE = '*';

type ProjectRow = InstanceType<(typeof db)['Project']>;

export type ShareRow = InstanceType<(typeof db)['Share']> & {
  project?: ProjectRow;
};

export type ShareAcceptanceRow = InstanceType<
  (typeof db)['ShareAcceptance']
> & {
  project?: ProjectRow;
  share?: ShareRow;
};

export const shares = makeResourceAccessor<ShareRow>({
  model: () => {
    return db.Share;
  },
  includes: () => {
    return [{ model: db.Project, as: 'project' }];
  },
  label: 'Share',
});

export const shareResourceSrn = (share: ShareRow): string => {
  return projectSrn({
    projectId: share.project?.publicId as string,
    type: share.resourceType,
    id: share.resourceId,
  });
};

export const mapShareAcceptance = (acceptance: ShareAcceptanceRow) => {
  return {
    id: acceptance.publicId,
    share_id: acceptance.share?.publicId,
    project_id: acceptance.project?.publicId,
    status: acceptance.status,
    revoked_by: acceptance.revokedBy,
    accepted_at: acceptance.acceptedAt,
    revoked_at: acceptance.revokedAt,
    created_at: acceptance.createdAt,
    updated_at: acceptance.updatedAt,
  };
};

export type MappedShareAcceptance = ReturnType<typeof mapShareAcceptance>;

/**
 * `acceptance` is set only on a grantee's read, where it is that project's
 * own row or `null`; `projection` only on a single-share read.
 */
export const mapShare = (
  share: ShareRow,
  extras: {
    acceptance?: ShareAcceptanceRow | null;
    projection?: ShareProjection | null;
  } = {}
) => {
  return {
    id: share.publicId,
    project_id: share.project?.publicId,
    resource: shareResourceSrn(share),
    actions: findShareableType(share.resourceType)?.actions ?? [],
    grantee: share.grantee,
    cap: share.cap ?? null,
    suspended_at: share.suspendedAt,
    revoked_at: share.revokedAt,
    ...(extras.acceptance === undefined
      ? {}
      : {
          acceptance: extras.acceptance
            ? mapShareAcceptance(extras.acceptance)
            : null,
        }),
    ...(extras.projection === undefined
      ? {}
      : { projection: extras.projection }),
    created_at: share.createdAt,
    updated_at: share.updatedAt,
  };
};

export type MappedShare = ReturnType<typeof mapShare>;

export const acceptanceIncludes = (): ResourceIncludes => {
  return [
    { model: db.Project, as: 'project' },
    {
      model: db.Share,
      as: 'share',
      include: [{ model: db.Project, as: 'project' }],
    },
  ];
};

/** Whether `projectPublicId` may accept the share at all. */
export const isShareAddressedTo = (args: {
  share: ShareRow;
  projectPublicId: string;
}): boolean => {
  return (
    args.share.project?.publicId !== args.projectPublicId &&
    (args.share.grantee === PUBLIC_GRANTEE ||
      args.share.grantee === args.projectPublicId)
  );
};

const invalid = (message: string, field: string): DomainError => {
  return new DomainError('VALIDATION_FAILED', message, { field });
};

/**
 * `resource` is one concrete SRN in the publisher's own project. A wildcard
 * would grant resources that do not exist yet, so none is accepted.
 */
const parseShareResource = (args: {
  resource: string;
  projectPublicId: string;
}): { resourceType: string; resourceId: string } => {
  const [project, leaf, ...rest] = srnChain(args.resource) ?? [];
  if (
    project?.type !== 'project' ||
    leaf?.id === undefined ||
    rest.length > 0
  ) {
    throw invalid(
      `resource '${args.resource}' must be one resource SRN, srn:project/<project_id>/<type>/<id>, with no wildcard.`,
      'resource'
    );
  }
  if (project.id !== args.projectPublicId) {
    throw invalid(
      `resource '${args.resource}' is not in project '${args.projectPublicId}': a project shares only its own resources.`,
      'resource'
    );
  }
  return { resourceType: leaf.type, resourceId: leaf.id };
};

const assertGrantee = (args: {
  grantee: string;
  projectPublicId: string;
}): void => {
  if (args.grantee === PUBLIC_GRANTEE) {
    if (process.env.SHARES_ALLOW_PUBLIC !== 'true') {
      throw new DomainError(
        'PUBLIC_SHARES_DISABLED',
        'Public shares (grantee "*") are disabled on this deployment.'
      );
    }
    return;
  }
  if (!/^proj_[A-Za-z0-9]+$/.test(args.grantee)) {
    throw invalid(
      `grantee '${args.grantee}' must be a project id or "*".`,
      'grantee'
    );
  }
  if (args.grantee === args.projectPublicId) {
    throw invalid('A project cannot share a resource with itself.', 'grantee');
  }
};

export const createShare = async (args: {
  projectId: number;
  projectPublicId: string;
  resource: string;
  /** Optional; when sent, only the type's link actions, which the share carries whole. */
  actions?: string[];
  grantee: string;
  cap?: unknown;
  writer: Writer;
}): Promise<MappedShare> => {
  const { resourceType, resourceId } = parseShareResource(args);
  const cap = args.cap === undefined ? null : parseShareCap(args.cap);
  const shareable = findShareableType(resourceType);
  if (!shareable) {
    throw invalid(
      `Resource type '${resourceType}' cannot be shared.`,
      'resource'
    );
  }
  const refused = (args.actions ?? []).filter((action) => {
    return !shareable.actions.includes(action);
  });
  if (refused.length > 0) {
    throw invalid(
      `A ${resourceType} share carries ${shareable.actions.join(', ')}; refused: ${refused.join(', ')}.`,
      'actions'
    );
  }
  assertGrantee(args);
  await assertShareWriterHolds({
    writer: args.writer,
    projectId: args.projectId,
    resourceType,
    resourceId,
  });

  const projection = await shareable.findProjection({
    projectId: args.projectId,
    id: resourceId,
  });
  if (!projection) {
    throw new DomainError(
      shareable.notFoundCode,
      `${resourceType} '${resourceId}' does not exist in project '${args.projectPublicId}'.`
    );
  }

  const share = await db.Share.create({
    projectId: args.projectId,
    resourceType,
    resourceId,
    actions: [...shareable.actions],
    grantee: args.grantee,
    cap,
  });
  log('createShare: id=%s resource=%s', share.publicId, args.resource);
  return mapShare(await shares.reload(share), { projection });
};

/** The publisher changing a share's `cap`; the next call reads the new one. */
export const updateShare = async (args: {
  id: string;
  cap: unknown;
  writer: Writer;
}): Promise<MappedShare> => {
  log('updateShare: id=%s', args.id);
  const share = await shares.getByPublicId({ id: args.id });
  await assertShareWriterHolds({
    writer: args.writer,
    projectId: share.projectId as number,
    resourceType: share.resourceType as string,
    resourceId: share.resourceId as string,
  });
  if (args.cap !== undefined) {
    await share.update({ cap: parseShareCap(args.cap) });
  }
  return mapShare(await shares.reload(share));
};

const findProjection = async (
  share: ShareRow
): Promise<ShareProjection | null> => {
  const shareable = findShareableType(share.resourceType);
  if (!shareable) return null;
  return shareable.findProjection({
    projectId: share.projectId,
    id: share.resourceId,
  });
};

/**
 * Where a grantee's call on a share authorizes: the grantee's own project,
 * since that is the project the caller acts for. `null` when the share does
 * not exist or is not addressed to that project, which reads as absent.
 */
export const findGranteeScope = async (args: {
  shareId: string;
  projectPublicId: string;
}): Promise<ResourceScope | null> => {
  const share = await shares.findByPublicId({ id: args.shareId });
  if (!share || !isShareAddressedTo({ share, ...args })) return null;
  const project = await db.Project.findOne({
    where: { publicId: args.projectPublicId },
    attributes: ['id', 'publicId'],
  });
  if (!project) return null;
  return {
    projectId: project.id as number,
    projectPublicId: project.publicId,
    tags: null,
  };
};

/** The acceptance `projectId` holds for `shareId`, if any. */
export const findOwnAcceptance = async (args: {
  shareId: number;
  projectId: number;
}): Promise<ShareAcceptanceRow | null> => {
  return (await db.ShareAcceptance.findOne({
    where: { shareId: args.shareId, projectId: args.projectId },
    include: acceptanceIncludes(),
  })) as ShareAcceptanceRow | null;
};

/**
 * One share, as its publisher sees it — or, with `granteeProjectId`, as that
 * grantee sees it: the same record plus the grantee's own acceptance.
 */
export const getShare = async (args: {
  id: string;
  granteeProjectId?: number;
}): Promise<MappedShare> => {
  const share = await shares.getByPublicId({ id: args.id });
  const acceptance =
    args.granteeProjectId === undefined
      ? undefined
      : await findOwnAcceptance({
          shareId: share.id as number,
          projectId: args.granteeProjectId,
        });
  return mapShare(share, {
    acceptance,
    projection: await findProjection(share),
  });
};

export const listPublishedShares = async (args: {
  projectIds: ProjectScope;
  resource?: string;
  limit?: number;
  cursor?: string;
}) => {
  const where: Record<string, unknown> = projectScopeWhere({
    projectIds: args.projectIds,
  });
  // The scope already confines the project, so the SRN's type and id are all
  // the filter reads; a malformed one matches nothing.
  if (args.resource) {
    const leaf = srnLeaf(args.resource);
    where.resourceType = leaf?.type ?? '';
    where.resourceId = leaf?.id ?? '';
  }
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectIds: args.projectIds, resource: args.resource },
    where,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Share.findAll({
        where: pageWhere,
        include: [{ model: db.Project, as: 'project' }],
        order,
        limit,
      });
    },
    map: (row) => {
      return mapShare(row as ShareRow);
    },
  });
};

/**
 * The shares addressed to one project, and the public ones it has accepted.
 * A public share it never accepted is not listed: discovering offers is the
 * platform's job, not a cross-project read.
 */
export const listReceivedShares = async (args: {
  projectId: number;
  projectPublicId: string;
  limit?: number;
  cursor?: string;
}) => {
  const accepted = await db.ShareAcceptance.findAll({
    where: { projectId: args.projectId },
    include: acceptanceIncludes(),
  });
  const acceptanceByShare = new Map(
    (accepted as ShareAcceptanceRow[]).map((row) => {
      return [row.shareId, row];
    })
  );
  const page = await paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { projectId: args.projectId },
    where: {
      projectId: { [Op.ne]: args.projectId },
      [Op.or]: [
        { grantee: args.projectPublicId },
        { id: [...acceptanceByShare.keys()] },
      ],
    },
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.Share.findAll({
        where: pageWhere,
        include: [{ model: db.Project, as: 'project' }],
        order,
        limit,
      });
    },
    map: (row) => {
      return row as ShareRow;
    },
  });
  return {
    ...page,
    data: page.data.map((share) => {
      return mapShare(share, {
        acceptance: acceptanceByShare.get(share.id as number) ?? null,
      });
    }),
  };
};

export const listShareAcceptances = async (args: {
  shareId: string;
  statuses?: readonly ('active' | 'revoked')[];
  limit?: number;
  cursor?: string;
}) => {
  const share = await shares.getByPublicId({ id: args.shareId });
  const where: Record<string, unknown> = { shareId: share.id };
  if (args.statuses?.length) where.status = args.statuses;
  return paginatedList({
    limit: args.limit,
    cursor: args.cursor,
    filters: { shareId: args.shareId, statuses: args.statuses },
    where,
    order: [['createdAt', 'ASC']],
    query: ({ where: pageWhere, limit, order }) => {
      return db.ShareAcceptance.findAll({
        where: pageWhere,
        include: acceptanceIncludes(),
        order,
        limit,
      });
    },
    map: (row) => {
      return mapShareAcceptance(row as ShareAcceptanceRow);
    },
  });
};
