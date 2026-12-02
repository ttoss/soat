import type { Context } from 'src/Context';
import { notFound } from 'src/errors';
import {
  findCollectionItem,
  type MappedCollectionItem,
} from 'src/lib/collectionItems';
import { type CollectionRow, collections } from 'src/lib/collections';
import { readsShowing } from 'src/lib/permissionCatalog';
import { projectSrn } from 'src/lib/srnNames';
import { buildResourceTagContext } from 'src/lib/tags';

import { requireAuth } from './helpers';
import {
  makeItemRouteAuthorizer,
  readRefusal,
  type ResourceAccess,
  resourceRefusal,
} from './resourceAccess';

export type ItemAccess = 'read' | 'write';

type TagBag = Record<string, string> | null | undefined;

const ITEM_READS = readsShowing({
  module: 'collections',
  noun: 'CollectionItem',
});

export const collectionAccess = makeItemRouteAuthorizer({
  findScope: collections.findScope,
  resourceType: 'collection',
  param: 'collection_id',
  label: 'Collection',
  shownBy: readsShowing({ module: 'collections', noun: 'Collection' }),
});

/**
 * The collection gate every item route passes: `action` against the
 * collection's SRN. Returns the row the item lib functions take.
 */
export const requireItemCollection = async (args: {
  ctx: Context;
  action: string;
  access: ItemAccess;
}): Promise<{ collection: CollectionRow; access: ResourceAccess }> => {
  const access =
    args.access === 'read'
      ? await collectionAccess.authorizeRead(args)
      : await collectionAccess.authorizeWrite(args);
  const collection = await collections.getByPublicId({
    id: args.ctx.params.collection_id,
    projectIds: access.projectIds,
  });
  return { collection, access };
};

/**
 * The item gate: `action` against
 * `srn:project/<project>/collection/<collection>/collection_item/<key>`, once
 * per tag bag the write touches, so a `iam:ResourceTag/<key>` condition
 * judges both the item as stored and the item as written — a caller cannot
 * move an item into or out of a scope it does not hold.
 */
export const assertItemAllowed = async (args: {
  ctx: Context;
  projectPublicId: string;
  collectionPublicId: string;
  action: string;
  access: ItemAccess;
  key: string;
  tagBags: TagBag[];
}): Promise<void> => {
  requireAuth(args.ctx);
  const itemNotFound = notFound({ noun: 'Item', id: args.key });
  const bags = args.tagBags.length > 0 ? args.tagBags : [null];
  const resource = projectSrn({
    projectId: args.projectPublicId,
    parent: { type: 'collection', id: args.collectionPublicId },
    type: 'collection_item',
    id: args.key,
  });
  for (const tags of bags) {
    const context = buildResourceTagContext({
      resourceType: 'collection_item',
      tags,
    });
    const allowed = await args.ctx.authUser.isAllowed({
      projectPublicId: args.projectPublicId,
      action: args.action,
      resource,
      context,
    });
    if (allowed) continue;
    if (args.access === 'read') {
      throw await readRefusal({
        ctx: args.ctx,
        projectPublicId: args.projectPublicId,
        notFound: itemNotFound,
        action: args.action,
        resource,
        context,
        shownBy: ITEM_READS,
      });
    }
    throw await resourceRefusal({
      ctx: args.ctx,
      projectPublicId: args.projectPublicId,
      notFound: itemNotFound,
      action: args.action,
      resource,
    });
  }
};

/** The item's refusal, or `undefined` when it is allowed. */
const itemRefusal = async (
  args: Parameters<typeof assertItemAllowed>[0]
): Promise<unknown> => {
  try {
    await assertItemAllowed(args);
    return undefined;
  } catch (error) {
    return error;
  }
};

/**
 * The item gate, then the collection gate. The item's own name is asked
 * first, so admission sees it; the collection's refusal is thrown before the
 * item's, so a caller the collection refuses learns nothing of the key.
 * `tagBags` answers `null` when there is no item to act on.
 */
export const requireItemAccess = async (args: {
  ctx: Context;
  action: string;
  access: ItemAccess;
  tagBags: (item: MappedCollectionItem | null) => TagBag[] | null;
}): Promise<{
  collection: CollectionRow;
  access: ResourceAccess;
  item: MappedCollectionItem | null;
}> => {
  const id: string = args.ctx.params.collection_id;
  const key: string = args.ctx.params.key;
  const scope = await collections.findScope({ id });
  const found = scope
    ? await collections.getByPublicId({ id, projectIds: [scope.projectId] })
    : null;
  const item = found
    ? await findCollectionItem({ collection: found, key })
    : null;
  const tagBags = found ? args.tagBags(item) : null;
  const refused =
    scope && found && tagBags
      ? await itemRefusal({
          ctx: args.ctx,
          projectPublicId: scope.projectPublicId,
          collectionPublicId: found.publicId,
          action: args.action,
          access: args.access,
          key,
          tagBags,
        })
      : undefined;
  const { collection, access } = await requireItemCollection(args);
  if (refused !== undefined) throw refused;
  return { collection, access, item };
};

/**
 * Both gates for a route on one existing item, plus the bag a write would
 * leave on it. Answers `404` for an item the collection does not hold.
 */
export const requireCollectionItem = async (args: {
  ctx: Context;
  action: string;
  access: ItemAccess;
  /** The bag the write leaves, when it sets one. */
  nextTags?: Record<string, string> | null;
}) => {
  const { collection, access, item } = await requireItemAccess({
    ...args,
    tagBags: (stored) => {
      if (!stored) return null;
      return args.nextTags === undefined
        ? [stored.tags]
        : [stored.tags, args.nextTags];
    },
  });
  if (!item) {
    throw notFound({ noun: 'Item', id: args.ctx.params.key });
  }
  return { collection, access, item };
};
