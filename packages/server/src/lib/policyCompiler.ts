/**
 * Compiles a caller's policy sets into the Sequelize `where` of one listed
 * type: a row passes exactly when evaluation allows the action on it
 * (`@ttoss/iam`'s `compileRowFilter`, rendered by `@ttoss/iam-postgresdb`).
 */
import {
  type ColumnSpec,
  compilePolicyWhere,
  hasPolicyConstraints,
  type RowColumns,
} from '@ttoss/iam-postgresdb';
import { Op } from '@ttoss/postgresdb';

import type { PolicySets } from './iam';
import { IAM } from './iamEngine';
import type { SrnLink } from './srnEvaluation';
import { findSrnType } from './srnRegistry';

export type { ColumnSpec };

/**
 * `where` is always a plain object, `{}` when it restricts nothing, so a
 * caller may spread it into its own clause.
 */
export type CompiledPolicy = {
  where: Record<string, unknown>;
  hasAccess: boolean;
};

/** Where one resource type stores what a policy reads of its rows. */
export type ResourceFieldMap = {
  resourceType: string;
  parentType?: string;
  publicIdColumn: ColumnSpec;
  parentIdColumn?: ColumnSpec;
  pathColumn?: ColumnSpec;
  tagsColumn?: ColumnSpec;
  parentTagsColumn?: ColumnSpec;
};

const registeredMaps = new Map<string, ResourceFieldMap>();

export const registerResourceFieldMap = (map: ResourceFieldMap): void => {
  registeredMaps.set(map.resourceType, map);
};

/** A column under `root`, the include the listed model is reached through. */
const rooted = (
  spec: ColumnSpec | undefined,
  root: string | undefined
): ColumnSpec | undefined => {
  if (!spec || !root) return spec;
  return {
    column: spec.column,
    alias: spec.alias ? `${root}.${spec.alias}` : root,
  };
};

const columnsOf = (map: ResourceFieldMap, root?: string): RowColumns => {
  return {
    // Stryker disable next-line LogicalOperator: publicIdColumn is required, so rooted never answers undefined.
    id: rooted(map.publicIdColumn, root) ?? map.publicIdColumn,
    parentId: rooted(map.parentIdColumn, root),
    path: rooted(map.pathColumn, root),
    tags: rooted(map.tagsColumn, root),
    parentTags: rooted(map.parentTagsColumn, root),
  };
};

export type ListParent = { id: string; tags: Record<string, string> | null };

/** Fails at the first list a registration cannot answer. */
const assertListable = (map: ResourceFieldMap, parent?: ListParent): void => {
  const { parentType, resourceType } = map;
  if (!parentType || parent) return;
  if (!map.parentIdColumn) {
    throw new Error(
      `ResourceFieldMap '${resourceType}' lists across '${parentType}' parents with no parentIdColumn`
    );
  }
  // Stryker disable next-line OptionalChaining: every registered parentType is a catalog SRN type.
  if (findSrnType(parentType)?.tagged && !map.parentTagsColumn) {
    throw new Error(
      `ResourceFieldMap '${resourceType}' lists across tagged '${parentType}' parents with no parentTagsColumn`
    );
  }
};

/**
 * The `where` of the rows of `resourceType` in a project the policy sets
 * allow `action` on; `hasAccess` is `false` when none can pass.
 */
export const compilePolicy = (args: {
  policies: PolicySets;
  action: string;
  resourceType: string;
  projectPublicId: string;
  links: readonly SrnLink[];
  parent?: ListParent;
  columnRoot?: string;
}): CompiledPolicy => {
  const map = registeredMaps.get(args.resourceType);
  if (!map) {
    throw new Error(
      `No ResourceFieldMap registered for resourceType '${args.resourceType}'`
    );
  }
  assertListable(map, args.parent);
  const { parentType } = map;
  const compiled = compilePolicyWhere({
    iam: IAM,
    policies: args.policies,
    action: args.action,
    list: {
      root: { type: 'project', id: args.projectPublicId },
      resourceType: map.resourceType,
      parent: parentType
        ? { type: parentType, id: args.parent?.id, tags: args.parent?.tags }
        : undefined,
      hasPath: map.pathColumn !== undefined,
      rowTagged: map.tagsColumn !== undefined,
      // Stryker disable next-line OptionalChaining,BooleanLiteral: parentType is a catalog SRN type; with no parent, parentTagged is unread.
      parentTagged: parentType ? !!findSrnType(parentType)?.tagged : false,
      links: args.links,
    },
    columns: columnsOf(map, args.columnRoot),
  });
  return {
    where: hasPolicyConstraints(compiled.where)
      ? { [Op.and]: [compiled.where] }
      : {},
    hasAccess: compiled.hasAccess,
  };
};
