/**
 * The platform's names, built and read through the one grammar (`srn.ts`):
 * no other module assembles or splits an SRN (`srnChokepoint.test.mjs`).
 */
import {
  ANY_PARENT_ID,
  buildPathAlias,
  buildSrn,
  isSrnId,
  parseSrn,
  type SrnStep,
} from './srn';
import { srnPlacementError } from './srnRegistry';

/** The parent a nested type sits under; with no `id`, every parent of its type. */
export type SrnParent = { type: string; id?: string };

type ProjectTarget = {
  projectId: string;
  type?: string;
  id?: string;
  parent?: SrnParent;
};

/** The one book each scope holds: the global one, and each project's own. */
export const DEFAULT_PRICE_BOOK_ID = 'default';

const PRICE_BOOK_STEP: SrnStep = {
  type: 'price_book',
  id: DEFAULT_PRICE_BOOK_ID,
};

/**
 * Types held under a fixed parent, placed there by every name built of them:
 * a price with no provider sits in its book.
 */
const FIXED_PARENTS: Readonly<Record<string, SrnStep>> = {
  price: PRICE_BOOK_STEP,
};

/** The chain of a project, a collection or singleton in it, or one of its items. */
export const projectSteps = (args: ProjectTarget): SrnStep[] => {
  const steps: SrnStep[] = [{ type: 'project', id: args.projectId }];
  if (args.type === undefined) return steps;
  if (args.parent) {
    steps.push({
      type: args.parent.type,
      id: args.parent.id ?? ANY_PARENT_ID,
    });
  } else {
    const fixed = FIXED_PARENTS[args.type];
    if (fixed) steps.push(fixed);
  }
  steps.push({ type: args.type, id: args.id });
  return steps;
};

/** The global price book, `srn:price_book/default`, or a project's own. */
export const priceBookSrn = (args: { projectId?: string }): string => {
  return buildSrn({
    steps:
      args.projectId === undefined
        ? [PRICE_BOOK_STEP]
        : [{ type: 'project', id: args.projectId }, PRICE_BOOK_STEP],
  });
};

/** `srn:project/<pid>`, a collection or singleton in it, or one of its items. */
export const projectSrn = (args: ProjectTarget): string => {
  return buildSrn({ steps: projectSteps(args) });
};

/** The root a resource's name sits in; `null` for the top level. */
export type SrnRoot = {
  type: 'project' | 'project_group' | 'user';
  id: string;
} | null;

/**
 * A resource's identity name, the `srn` its every response carries: under
 * `parent` when it has one, else in `root`. Throws on a name the registry
 * does not place, so a mapper can never return a name no policy reaches.
 */
export const resourceSrn = (args: {
  type: string;
  /** Omitted for a singleton. */
  id?: string;
  root: SrnRoot;
  parent?: { type: string; id: string };
}): string => {
  const steps: SrnStep[] = args.root ? [{ ...args.root }] : [];
  const parent = args.parent ?? FIXED_PARENTS[args.type];
  if (parent) steps.push({ type: parent.type, id: parent.id });
  steps.push({ type: args.type, id: args.id });
  const error = srnPlacementError({ kind: 'name', steps });
  if (error) throw new Error(error);
  return buildSrn({ steps });
};

/** A bound resource's root: its project, else its project group, else its user, else the top level. */
export const bindingRoot = (args: {
  projectId?: string | null;
  projectGroupId?: string | null;
  userId?: string | null;
}): SrnRoot => {
  if (args.projectId) return { type: 'project', id: args.projectId };
  if (args.projectGroupId) {
    return { type: 'project_group', id: args.projectGroupId };
  }
  if (args.userId) return { type: 'user', id: args.userId };
  return null;
};

/**
 * The `srn` of a resource in a project, from its row's ids; throws when the
 * row was read without its project.
 */
export const projectResourceSrn = (args: {
  type: string;
  id: string;
  projectId: string | undefined;
  parent?: { type: string; id: string | undefined };
}): string => {
  const { projectId, parent } = args;
  if (!projectId) throw new Error(`${args.type} ${args.id} has no project`);
  if (parent && !parent.id) {
    throw new Error(`${args.type} ${args.id} has no ${parent.type}`);
  }
  return resourceSrn({
    type: args.type,
    id: args.id,
    root: { type: 'project', id: projectId },
    parent: parent?.id ? { type: parent.type, id: parent.id } : undefined,
  });
};

/** A row read with its project, or whose parent row was. */
type SrnRow = {
  publicId: string;
  project?: { publicId: string } | null;
};

/**
 * The `srn` of a project resource from its row: its project is the row's,
 * else its parent row's.
 */
export const rowSrn = (args: {
  type: string;
  row: SrnRow;
  parent?: { type: string; row: SrnRow | null | undefined };
}): string => {
  const { row, parent } = args;
  return projectResourceSrn({
    type: args.type,
    id: row.publicId,
    projectId: row.project?.publicId ?? parent?.row?.project?.publicId,
    parent: parent && { type: parent.type, id: parent.row?.publicId },
  });
};

/** A price's `srn`: under its AI provider when it has one, else in its book. */
export const priceSrn = (args: {
  id: string;
  projectId: string | undefined;
  aiProvider: { id: string; projectId: string | undefined } | null | undefined;
}): string => {
  if (args.aiProvider) {
    return projectResourceSrn({
      type: 'price',
      id: args.id,
      projectId: args.aiProvider.projectId,
      parent: { type: 'ai_provider', id: args.aiProvider.id },
    });
  }
  return resourceSrn({
    type: 'price',
    id: args.id,
    root: bindingRoot({ projectId: args.projectId }),
  });
};

/** `srn:project_group/<gid>`, a collection or singleton in it, or one of its items. */
export const projectGroupSrn = (args: {
  projectGroupId: string;
  type?: string;
  id?: string;
}): string => {
  const steps: SrnStep[] = [{ type: 'project_group', id: args.projectGroupId }];
  if (args.type !== undefined) steps.push({ type: args.type, id: args.id });
  return buildSrn({ steps });
};

/** A top-level name (`srn:user`, `srn:user/<id>`); `null` for an id no name holds. */
export const topLevelSrn = (args: {
  type: string;
  id?: string;
}): string | null => {
  if (args.id !== undefined && !isSrnId(args.id)) return null;
  return buildSrn({ steps: [{ type: args.type, id: args.id }] });
};

/** Of a resource's names, its identity name and its path alias. */
export const srnIdentityAndPath = (
  names: readonly (string | null | undefined)[]
): { name: string | null; path: string | null } => {
  let name: string | null = null;
  let path: string | null = null;
  for (const value of names) {
    if (!value) continue;
    const parsed = parseSrn(value);
    if (!parsed.ok) continue;
    if (parsed.value.kind === 'alias') path = path ?? value;
    else name = name ?? value;
  }
  return { name, path };
};

/** The path alias of a stored path (`/a/b.txt`); `null` for the root. */
export const projectPathSrn = (args: {
  projectId: string;
  path: string;
}): string | null => {
  const segments = args.path.split('/').filter((segment) => {
    return segment !== '';
  });
  if (segments.length === 0) return null;
  return buildPathAlias({ projectId: args.projectId, segments });
};

/** A path-addressed resource's names: its identity, then its path alias. */
export const pathResourceSrns = (args: {
  projectId: string;
  type: string;
  id: string;
  path?: string | null;
}): string[] => {
  const names = [projectSrn(args)];
  const alias = args.path
    ? projectPathSrn({ projectId: args.projectId, path: args.path })
    : null;
  if (alias) names.push(alias);
  return names;
};

/** A name's containment chain, root first; `null` for an alias, a pattern or no name. */
export const srnChain = (
  value: string | null | undefined
): SrnStep[] | null => {
  if (!value) return null;
  const parsed = parseSrn(value);
  return parsed.ok && parsed.value.kind === 'name' ? parsed.value.steps : null;
};

/** A name's last step: its type, and its id unless it names a collection. */
export const srnLeaf = (value: string | null | undefined): SrnStep | null => {
  const chain = srnChain(value);
  return chain ? chain[chain.length - 1] : null;
};

/** A collection's name narrowed to its item `id`; `null` for any other name or id. */
export const srnWithLeafId = (args: {
  name: string;
  id: string;
}): string | null => {
  const chain = srnChain(args.name);
  if (!chain || !isSrnId(args.id)) return null;
  const leaf = chain[chain.length - 1];
  if (leaf.id !== undefined) return null;
  return buildSrn({
    steps: [...chain.slice(0, -1), { type: leaf.type, id: args.id }],
  });
};
