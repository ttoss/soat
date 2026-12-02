import { Op } from '@ttoss/postgresdb';

import type { RowFragment } from './srnRowPattern';

/**
 * Describes how a resource's fields map to Sequelize column references.
 * - `column`: the model attribute (e.g. 'publicId', 'path', 'tags')
 * - `alias`: if the column is on an associated (joined) model, the association
 *   alias used in the query (e.g. 'file'). When set, the column reference is
 *   rendered as `$alias.column$` which requires `subQuery: false` in the query.
 */
export type ColumnSpec = {
  column: string;
  alias?: string;
};

/**
 * Registry entry that maps resource field roles to Sequelize column specs.
 * Register one entry per resource type via `registerResourceFieldMap`.
 */
export type ResourceFieldMap = {
  resourceType: string;
  /** The type every row sits under, for a type nested in a parent. */
  parentType?: string;
  publicIdColumn: ColumnSpec;
  /**
   * The parent's public id, on the join a list spanning several parents
   * carries, so a pattern naming one parent reaches that parent's rows.
   */
  parentIdColumn?: ColumnSpec;
  pathColumn?: ColumnSpec;
  tagsColumn?: ColumnSpec;
  /**
   * The tagged parent's tags column, on the join a list spanning several
   * parents carries, so it decides each row's parent bag; required for a type
   * under a tagged parent that is listed across parents.
   */
  parentTagsColumn?: ColumnSpec;
};

/**
 * Sequelize maps a root attribute to its field but splices a `$alias.column$`
 * reference into SQL verbatim, so that form names the underscored field.
 */
export const colRef = (spec: ColumnSpec): string => {
  if (!spec.alias) return spec.column;
  const field = spec.column.replace(/[A-Z]/g, (letter) => {
    return `_${letter.toLowerCase()}`;
  });
  return `$${spec.alias}.${field}$`;
};

export const globToLike = (pattern: string): string => {
  return pattern
    .replace(/%/g, '\\%') // escape literal %
    .replace(/_/g, '\\_') // escape literal _
    .replace(/\*/g, '%') // glob * → SQL LIKE %
    .replace(/\?/g, '_'); // glob ? → SQL LIKE _
};

const isGlob = (s: string): boolean => {
  return /[*?]/.test(s);
};

const idCondition = (spec: ColumnSpec, id: string) => {
  const col = colRef(spec);
  return isGlob(id) ? { [col]: { [Op.like]: globToLike(id) } } : { [col]: id };
};

/** A WHERE fragment for the rows one pattern fragment matches. */
export const buildRowFragment = (
  fragment: RowFragment,
  fieldMap: ResourceFieldMap
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> => {
  if (!('pathRegex' in fragment)) {
    const { parentIdColumn } = fieldMap;
    if (fragment.parentId !== undefined && !parentIdColumn) {
      throw new Error(`'${fieldMap.resourceType}' has no parentIdColumn`);
    }
    const parts = [
      ...(fragment.parentId === undefined || !parentIdColumn
        ? []
        : [idCondition(parentIdColumn, fragment.parentId)]),
      ...(fragment.id === undefined
        ? []
        : [idCondition(fieldMap.publicIdColumn, fragment.id)]),
    ];
    return parts.length === 1 ? parts[0] : { [Op.and]: parts };
  }
  const col = colRef(fieldMap.pathColumn!);
  return { [col]: { [Op.regexp]: fragment.pathRegex } };
};
