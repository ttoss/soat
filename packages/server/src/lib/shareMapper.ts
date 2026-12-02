/** The wire shape of a share and of a grantee's acceptance of it. */
import type { db } from '../db';
import { findShareableType, type ShareProjection } from './shareableTypes';
import { projectResourceSrn, projectSrn } from './srnNames';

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

/** A grantee reads the share as its own `received_share`; the publisher as its `share`. */
const shareSrn = (args: {
  share: ShareRow;
  grantee: { projectPublicId: string } | undefined;
}): string => {
  const { share, grantee } = args;
  return grantee
    ? projectResourceSrn({
        type: 'received_share',
        id: share.publicId,
        projectId: grantee.projectPublicId,
      })
    : projectResourceSrn({
        type: 'share',
        id: share.publicId,
        projectId: share.project?.publicId,
      });
};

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
 * `grantee` names the project a grantee's read is for: the share is then its
 * `received_share`, with that project's own `acceptance` row or `null`.
 * `projection` is set only on a single-share read.
 */
export const mapShare = (
  share: ShareRow,
  extras: {
    grantee?: {
      projectPublicId: string;
      acceptance: ShareAcceptanceRow | null;
    };
    projection?: ShareProjection | null;
  } = {}
) => {
  const { grantee } = extras;
  return {
    id: share.publicId,
    srn: shareSrn({ share, grantee }),
    project_id: share.project?.publicId,
    resource: shareResourceSrn(share),
    actions: findShareableType(share.resourceType)?.actions ?? [],
    grantee: share.grantee,
    cap: share.cap ?? null,
    suspended_at: share.suspendedAt,
    revoked_at: share.revokedAt,
    ...(grantee
      ? {
          acceptance: grantee.acceptance
            ? mapShareAcceptance(grantee.acceptance)
            : null,
        }
      : {}),
    ...(extras.projection === undefined
      ? {}
      : { projection: extras.projection }),
    created_at: share.createdAt,
    updated_at: share.updatedAt,
  };
};

export type MappedShare = ReturnType<typeof mapShare>;
