/**
 * Which rows of one listed type a resource pattern reaches, as evaluation
 * decides it for each row's name (`srn:project/<pid>[/<parent>/<id>]/<type>/<id>`)
 * and, for a type with a path, its alias (`srn:project/<pid>/path/...`).
 */
import {
  buildSrn,
  decodePathSegment,
  matchSrnPattern,
  PATH_TYPE,
  srnPatternError,
  srnPatternsOverlap,
} from './srn';

export type RowScope = {
  projectPublicId: string;
  /**
   * The parent every listed row sits under, for a type nested in one; with no
   * `id`, rows of every parent of that type.
   */
  parent?: { type: string; id?: string };
  resourceType: string;
  hasPath: boolean;
};

/**
 * A row matches when its id matches `id` (a glob), or its stored path
 * (`/a/b.txt`) matches `pathRegex`, anchored.
 */
export type RowFragment = { id: string } | { pathRegex: string };

/**
 * `all`: every row; `uncertain`: no fragment states the rows exactly; else
 * the rows any fragment matches, none for `[]`.
 */
export type RowMatch = 'all' | 'uncertain' | RowFragment[];

const ANY_SEGMENTS = '**';
const PROBE = 'srn_row_probe';
/** A parent id no pattern names, standing for any parent. */
const ANY_PARENT = 'srn_row_any_parent';

const segmentsOf = (pattern: string): string[] => {
  return pattern.slice('srn:'.length).split('/');
};

const joinSegments = (segments: string[]): string => {
  return `srn:${segments.join('/')}`;
};

/** True when `head` matches `name` itself, not only one of its ancestors. */
const matchesExactly = (head: string[], name: string): boolean => {
  if (head.length === 0) return false;
  return matchSrnPattern({
    pattern: joinSegments([...head, PROBE]),
    name: `${name}/${PROBE}`,
  });
};

const rowPrefix = (scope: RowScope): string => {
  const { parent } = scope;
  return buildSrn({
    steps: [
      { type: 'project', id: scope.projectPublicId },
      ...(parent ? [{ type: parent.type, id: parent.id ?? ANY_PARENT }] : []),
      { type: scope.resourceType },
    ],
  });
};

/**
 * Rows of every parent: a pattern reaching a stand-in parent reaches every
 * parent alike; one reaching none may still name one parent, which no
 * fragment states.
 */
const anyParentMatch = (pattern: string, match: RowMatch, scope: RowScope) => {
  if (match !== 'all' && match.length === 0 && scope.parent) {
    const rows = `srn:project/${scope.projectPublicId}/${scope.parent.type}/*/${scope.resourceType}/*`;
    if (srnPatternsOverlap({ a: pattern, b: rows })) return 'uncertain';
  }
  return match;
};

/**
 * Against the row's name, a pattern matches an ancestor (every row) or
 * aligns its last segment with the id once the rest matches the type
 * exactly; nothing else can match, `**` included, as no pattern ends in it.
 */
const matchIdentity = (pattern: string[], scope: RowScope): RowMatch => {
  const prefix = rowPrefix(scope);
  if (matchSrnPattern({ pattern: joinSegments(pattern), name: prefix })) {
    return 'all';
  }
  const last = pattern[pattern.length - 1];
  if (!matchesExactly(pattern.slice(0, -1), prefix)) return [];
  return last === '*' ? 'all' : [{ id: last }];
};

const escapeRegex = (text: string): string => {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/**
 * A regex over the stored path; `none` for a run no name holds (`%41`, `%2F`:
 * not a canonical encoding of a segment); `uncertain` for a run that is not
 * whole UTF-8 (`%C3?`), which pairs with a glob over bytes the raw path hides.
 */
type PathMatch = string | 'none' | 'uncertain';

const encodedRunRegex = (run: string): PathMatch => {
  let raw: string;
  try {
    raw = decodeURIComponent(run);
  } catch {
    return 'uncertain';
  }
  if (raw.includes('/') || decodePathSegment(run) !== raw) return 'none';
  return escapeRegex(raw);
};

/** One encoded segment glob over the raw segment: `*` any run, `?` one ASCII unit. */
const segmentRegex = (segment: string): PathMatch => {
  let out = '';
  for (const part of segment.split(/(\*|\?|(?:%[0-9A-F]{2})+)/)) {
    if (part === '*') out += '[^/]*';
    else if (part === '?') out += '[ -.0-~]';
    else if (part.startsWith('%')) {
      const run = encodedRunRegex(part);
      if (run === 'none' || run === 'uncertain') return run;
      out += run;
    } else out += escapeRegex(part);
  }
  return out;
};

/**
 * The stored paths at or under the alias tail `segments`, `**` crossing whole
 * segments; JavaScript and PostgreSQL (`~`) read it alike.
 */
const pathRegex = (segments: string[]): PathMatch => {
  let body = '';
  for (const segment of segments) {
    if (segment === ANY_SEGMENTS) {
      body += '(?:/[^/]+)*';
      continue;
    }
    const source = segmentRegex(segment);
    if (source === 'none' || source === 'uncertain') return source;
    body += `/${source}`;
  }
  return body === '' ? '^/' : `^${body}(/|$)`;
};

/**
 * Against the path alias, a head matching the root exactly leaves the rest to
 * the path; a head ending in `**` lets it run on into the path. Every split
 * is a way the alias can match, so the fragments together state it exactly.
 */
const matchAlias = (pattern: string[], scope: RowScope): RowMatch => {
  const root = `srn:project/${scope.projectPublicId}/${PATH_TYPE}`;
  if (matchSrnPattern({ pattern: joinSegments(pattern), name: root })) {
    return [{ pathRegex: '^/' }];
  }
  const fragments: RowFragment[] = [];
  for (let split = 1; split < pattern.length; split += 1) {
    const head = pattern.slice(0, split);
    if (!matchesExactly(head, root)) continue;
    const tail = pattern.slice(split);
    const regex = pathRegex(
      head[split - 1] === ANY_SEGMENTS ? [ANY_SEGMENTS, ...tail] : tail
    );
    if (regex === 'uncertain') return 'uncertain';
    if (regex !== 'none') fragments.push({ pathRegex: regex });
  }
  return fragments;
};

const combine = (a: RowMatch, b: RowMatch): RowMatch => {
  if (a === 'all' || b === 'all') return 'all';
  if (a === 'uncertain' || b === 'uncertain') return 'uncertain';
  return [...a, ...b];
};

/** The rows of `scope` one resource pattern reaches; a malformed one reaches none. */
export const matchRows = (args: {
  pattern: string;
  scope: RowScope;
}): RowMatch => {
  if (args.pattern === '*') return 'all';
  if (srnPatternError(args.pattern)) return [];
  const pattern = segmentsOf(args.pattern);
  const identity =
    args.scope.parent && args.scope.parent.id === undefined
      ? anyParentMatch(
          args.pattern,
          matchIdentity(pattern, args.scope),
          args.scope
        )
      : matchIdentity(pattern, args.scope);
  if (!args.scope.hasPath) return identity;
  return combine(identity, matchAlias(pattern, args.scope));
};
