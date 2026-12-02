/**
 * The colon-form SRN (`srn:<project>:<type>:<id>`, `srn:project-group:<g>:…`)
 * and the flat child names, rewritten to the hierarchical grammar, as of
 * `2026-12-02-hierarchical-srns`. A frozen copy of the registry's placement:
 * a migration never reads the live registry, which keeps moving.
 *
 * The colon form matched as one string, `*` crossing every separator; the
 * hierarchical one matches step by step, a pattern on a name reaching every
 * descendant. Where the two cannot agree, a `Deny` is widened and an `Allow`
 * narrowed, and the result says so.
 */

import {
  CHILD_PARENTS,
  type Effect,
  ID_PATTERN,
  isGlob,
  lossyNote,
  OLD_PROJECT_TYPES,
  oldGlobMatches,
  pathPattern,
  type PatternRewrite,
  REMOVED_GROUP_TYPES,
  RENAMED_TYPES,
  SHAREABLE_TYPES,
  type SrnLookups,
  TYPE,
  TYPE_ONLY,
} from './srnRewriteVocabulary';

type TypedTarget = {
  project: string;
  /** The hierarchical type, renamed. */
  type: string;
  id: string;
  effect: Effect;
  lookups: SrnLookups;
};

const childPatterns = (args: TypedTarget, parent: string): string[] => {
  const base = `srn:project/${args.project}/${parent}`;
  if (args.id === '*') return [`${base}/*/${args.type}`];
  const parentId =
    isGlob(args.id) || isGlob(args.project)
      ? null
      : args.lookups.parentOf({
          type: args.type,
          project: args.project,
          id: args.id,
        });
  return [`${base}/${parentId ?? '*'}/${args.type}/${args.id}`];
};

const sharePatterns = (args: TypedTarget): string[] => {
  const base = `srn:project/${args.project}`;
  if (args.id === '*') return [`${base}/share`, `${base}/received_share`];
  const publisher =
    isGlob(args.id) || isGlob(args.project)
      ? null
      : args.lookups.ownerOf({ type: 'share', id: args.id });
  if (publisher === args.project) return [`${base}/share/${args.id}`];
  if (publisher !== null) return [`${base}/received_share/${args.id}`];
  return [`${base}/share/${args.id}`, `${base}/received_share/${args.id}`];
};

/** A resource a grantee named under its own project is its publisher's. */
const ownerProject = (args: TypedTarget): string => {
  if (
    !SHAREABLE_TYPES.has(args.type) ||
    isGlob(args.id) ||
    isGlob(args.project)
  ) {
    return args.project;
  }
  return args.lookups.ownerOf({ type: args.type, id: args.id }) ?? args.project;
};

/** `srn:<project>:<type>:<id>` with a literal type, already renamed. */
const typedRewrite = (args: TypedTarget): PatternRewrite => {
  const { project, type, id } = args;
  if (id.startsWith('/')) {
    const { pattern, lossy } = pathPattern({
      project,
      path: id,
      effect: args.effect,
    });
    if (pattern === null)
      return { kind: 'invalid', reason: `path '${id}' names no segment` };
    return { kind: 'patterns', patterns: [pattern], leafType: type, lossy };
  }
  if (!ID_PATTERN.test(id)) {
    return { kind: 'invalid', reason: `id '${id}' is not a valid id pattern` };
  }
  if (TYPE_ONLY.has(type)) {
    // The colon form only ever checked these on `<type>:*`.
    const patterns = oldGlobMatches(id, '*')
      ? [`srn:project/${project}/${type}`]
      : [];
    return { kind: 'patterns', patterns };
  }
  const parent = CHILD_PARENTS[type];
  if (parent)
    return { kind: 'patterns', patterns: childPatterns(args, parent) };
  if (type === 'share')
    return { kind: 'patterns', patterns: sharePatterns(args) };
  const base = `srn:project/${ownerProject(args)}/${type}`;
  return { kind: 'patterns', patterns: [id === '*' ? base : `${base}/${id}`] };
};

/** `srn:project-group:<g>:*` or `…:<type>/<id>`. */
const groupRewrite = (rest: string): PatternRewrite => {
  const colon = rest.indexOf(':');
  if (colon === -1)
    return { kind: 'invalid', reason: 'a project group name has no resource' };
  const group = rest.slice(0, colon);
  const target = rest.slice(colon + 1);
  const root = `srn:project_group/${group}`;
  if (target === '*') return { kind: 'patterns', patterns: [root] };
  const match = /^([a-z][a-z0-9_]*)\/([A-Za-z0-9._:@*?-]+)$/.exec(target);
  if (!match)
    return {
      kind: 'invalid',
      reason: `project group resource '${target}' is not <type>/<id>`,
    };
  const [, type, id] = match;
  if (REMOVED_GROUP_TYPES.has(type)) {
    return {
      kind: 'unknown_type',
      reason: `project group type '${type}' is gone`,
    };
  }
  return {
    kind: 'patterns',
    patterns: [id === '*' ? `${root}/${type}` : `${root}/${type}/${id}`],
  };
};

type ProjectTarget = {
  project: string;
  type: string;
  id: string;
  effect: Effect;
  lookups: SrnLookups;
};

const invalidId = (id: string): PatternRewrite => {
  return { kind: 'invalid', reason: `id '${id}' is not a valid id pattern` };
};

/** `srn:<project>:*:<id>`: every type. */
const anyTypeRewrite = (args: ProjectTarget): PatternRewrite => {
  const { project, id } = args;
  if (id === '*')
    return { kind: 'patterns', patterns: [`srn:project/${project}`] };
  if (id.startsWith('/')) {
    const { pattern, lossy } = pathPattern({
      project,
      path: id,
      effect: args.effect,
    });
    if (pattern === null)
      return { kind: 'invalid', reason: `path '${id}' names no segment` };
    return { kind: 'patterns', patterns: [pattern], lossy };
  }
  if (!ID_PATTERN.test(id)) return invalidId(id);
  // A flat item, or a child one step below its parent.
  return {
    kind: 'patterns',
    patterns: [
      `srn:project/${project}/*/${id}`,
      `srn:project/${project}/*/*/*/${id}`,
    ],
  };
};

/** A literal type, renamed and placed. */
const literalTypeRewrite = (args: ProjectTarget): PatternRewrite => {
  const renamed = RENAMED_TYPES[args.type] ?? args.type;
  if (!TYPE.test(renamed)) {
    return {
      kind: 'unknown_type',
      reason: `type '${args.type}' is not a type name`,
    };
  }
  return typedRewrite({ ...args, type: renamed });
};

/** `doc*`: each type the colon form held that the glob matched. */
const expandTypeGlob = (args: ProjectTarget): PatternRewrite => {
  if (args.effect === 'Deny') {
    const any = anyTypeRewrite(args);
    if (any.kind !== 'patterns') return any;
    return {
      ...any,
      lossy: lossyNote(
        any.lossy,
        `type glob '${args.type}' widened to every type`
      ),
    };
  }
  if (args.id.startsWith('/')) {
    return {
      kind: 'patterns',
      patterns: [],
      lossy: `path pattern under type glob '${args.type}' dropped: an alias names no type`,
    };
  }
  const patterns: string[] = [];
  let lossy: string | undefined;
  for (const oldType of OLD_PROJECT_TYPES) {
    if (!oldGlobMatches(args.type, oldType)) continue;
    const one = literalTypeRewrite({ ...args, type: oldType });
    if (one.kind !== 'patterns') continue;
    patterns.push(...one.patterns);
    lossy = lossyNote(lossy, one.lossy);
  }
  return {
    kind: 'patterns',
    patterns: [...new Set(patterns)],
    lossy: lossyNote(
      lossy,
      `type glob '${args.type}' narrowed to the built-in types it matched`
    ),
  };
};

/** A literal or globbed type, renamed and placed. */
const projectRewrite = (args: ProjectTarget): PatternRewrite => {
  if (args.type === '*') return anyTypeRewrite(args);
  if (isGlob(args.type)) return expandTypeGlob(args);
  return literalTypeRewrite(args);
};

/** A colon-form pattern of two or three parts, matching only through a crossing `*`. */
const shortRewrite = (args: {
  parts: string[];
  effect: Effect;
  lookups: SrnLookups;
}): PatternRewrite => {
  const [project, type] = args.parts;
  if (args.parts.length === 1) {
    if (project === '*') return { kind: 'patterns', patterns: ['*'] };
    if (!project.endsWith('*')) return { kind: 'patterns', patterns: [] };
    return { kind: 'patterns', patterns: [`srn:project/${project}`] };
  }
  if (!type.endsWith('*')) return { kind: 'patterns', patterns: [] };
  return projectRewrite({
    project,
    type,
    id: '*',
    effect: args.effect,
    lookups: args.lookups,
  });
};

/** A hierarchical name stored before every child was nested. */
const hierarchicalRewrite = (args: {
  pattern: string;
  lookups: SrnLookups;
  effect: Effect;
}): PatternRewrite => {
  const { pattern } = args;
  if (pattern === 'srn:price_book')
    return { kind: 'patterns', patterns: ['srn:price_book/default'] };
  const flat = /^srn:project\/([^/]+)\/([a-z][a-z0-9_]*)(?:\/([^/]+))?$/.exec(
    pattern
  );
  // A flat name holds a child as an item of its own, which a `*` type reaches by id.
  const anyType = /^srn:project\/([^/]+)\/\*\/([^/]+)$/.exec(pattern);
  if (anyType && anyType[2] !== '*') {
    return anyTypeRewrite({
      project: anyType[1],
      type: '*',
      id: anyType[2],
      effect: args.effect,
      lookups: args.lookups,
    });
  }
  if (flat) {
    const [, project, type, id] = flat;
    if (type === 'price') {
      return {
        kind: 'patterns',
        patterns: [
          `srn:project/${project}/price_book/default/price${id ? `/${id}` : ''}`,
        ],
      };
    }
    if (CHILD_PARENTS[type]) {
      return projectRewrite({
        project,
        type,
        id: id ?? '*',
        effect: args.effect,
        lookups: args.lookups,
      });
    }
  }
  return { kind: 'patterns', patterns: [pattern] };
};

/** `srn:proj_A*` is the colon form's: its `*` crossed every separator. */
const isHierarchical = (body: string): boolean => {
  const shortGlob =
    !body.includes(':') && !body.includes('/') && body.endsWith('*');
  return !shortGlob && (/^[^:/]+\//.test(body) || !body.includes(':'));
};

/** A colon-form body: a project group's, or a project's of up to four parts. */
const colonRewrite = (args: {
  body: string;
  effect: Effect;
  lookups: SrnLookups;
}): PatternRewrite => {
  if (args.body.startsWith('project-group:'))
    return groupRewrite(args.body.slice('project-group:'.length));
  const parts = args.body.split(':');
  if (parts[0].includes('/'))
    return { kind: 'invalid', reason: `project '${parts[0]}' holds a '/'` };
  if (parts.length < 3) return shortRewrite({ ...args, parts });
  const [project, type, ...idParts] = parts;
  const id = idParts.join(':');
  const result = projectRewrite({
    project,
    type,
    id,
    effect: args.effect,
    lookups: args.lookups,
  });
  // `srn:*:*:*` reached the project groups too.
  if (
    result.kind === 'patterns' &&
    project === '*' &&
    type === '*' &&
    id === '*'
  ) {
    return { ...result, patterns: [...result.patterns, 'srn:project_group/*'] };
  }
  return result;
};

/** One stored pattern or name, rewritten. */
export const rewriteSrnPattern = (args: {
  pattern: string;
  effect: Effect;
  lookups: SrnLookups;
}): PatternRewrite => {
  const pattern = args.pattern.startsWith('soat:')
    ? `srn:${args.pattern.slice('soat:'.length)}`
    : args.pattern;
  if (pattern === '*') return { kind: 'patterns', patterns: ['*'] };
  if (!pattern.startsWith('srn:'))
    return { kind: 'invalid', reason: `'${args.pattern}' is not an SRN` };
  const body = pattern.slice('srn:'.length);
  if (isHierarchical(body)) return hierarchicalRewrite({ ...args, pattern });
  return colonRewrite({ body, effect: args.effect, lookups: args.lookups });
};
