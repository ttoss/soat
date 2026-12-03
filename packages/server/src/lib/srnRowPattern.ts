/**
 * Which rows of one listed type a resource pattern reaches, as evaluation
 * decides it for each row's name (`srn:project/<pid>[/<parent>/<id>]/<type>/<id>`)
 * and, for a type with a path, its alias (`srn:project/<pid>/path/...`).
 */
import {
  decodeSrnUnit,
  matchSrnSegment,
  PATH_TYPE,
  splitSrnPattern,
  splitSrnSegment,
  srnPatternError,
  srnPatternKinds,
  type SrnSegmentKind,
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
 * A row matches when its id matches `id` and its parent's id `parentId`
 * (globs over id characters, each absent for any), or its stored path
 * (`/a/b.txt`) matches `pathRegex`, anchored.
 */
export type RowFragment =
  | { id: string; parentId?: string }
  | { id?: undefined; parentId: string }
  | { pathRegex: string };

/** `all`: every row; else the rows any fragment matches, none for `[]`. */
export type RowMatch = 'all' | RowFragment[];

const ANY_SEGMENTS = '**';
const ID_CHARACTER = /^[A-Za-z0-9._:@-]$/;

/** A pattern's segments, each with the kind of position it matches. */
type Pattern = { segments: string[]; kinds: SrnSegmentKind[] };

/** A name segment: a fixed one, or the row's id or its parent's. */
type Slot = { fixed: string } | { holds: 'id' | 'parentId' };
type Held = { id?: string; parentId?: string };

const escapeRegex = (text: string): string => {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/** A segment glob over stored ids: `any`, `none` when no id holds a unit, or itself. */
const idGlob = (segment: string): string => {
  const units = splitSrnSegment(segment);
  if (
    units.every((unit) => {
      return unit === '*';
    })
  ) {
    return 'any';
  }
  const stated = units.every((unit) => {
    return unit === '*' || unit === '?' || ID_CHARACTER.test(unit);
  });
  return stated ? segment : 'none';
};

/** What one segment aligned with one slot leaves held; `null` when it cannot match. */
const alignSegment = (segment: string, slot: Slot, held: Held): Held | null => {
  if ('fixed' in slot) {
    return matchSrnSegment({ pattern: segment, segment: slot.fixed })
      ? held
      : null;
  }
  const glob = idGlob(segment);
  if (glob === 'none') return null;
  return glob === 'any' ? held : { ...held, [slot.holds]: glob };
};

/** The rows an alignment holds; `null` for every row. */
const fragmentOf = (held: Held): RowFragment | null => {
  if (held.id !== undefined) return { id: held.id, parentId: held.parentId };
  if (held.parentId !== undefined) return { parentId: held.parentId };
  return null;
};

/**
 * Every way the pattern aligns with the name or one of its ancestors, each
 * `**` crossing whole segments: the globs an alignment sets on the id slots
 * are one fragment, and the fragments together state the rows exactly.
 */
const matchIdentity = (pattern: Pattern, slots: Slot[]): RowMatch => {
  const fragments = new Map<string, RowFragment>();
  const seen = new Set<string>();
  let all = false;
  const walk = (i: number, j: number, held: Held): void => {
    const key = JSON.stringify([i, j, held]);
    if (all || seen.has(key)) return;
    seen.add(key);
    if (i === pattern.segments.length) {
      const fragment = fragmentOf(held);
      if (fragment) fragments.set(JSON.stringify(held), fragment);
      else all = true;
      return;
    }
    if (j === slots.length) return;
    if (pattern.segments[i] === ANY_SEGMENTS) {
      walk(i + 1, j, held);
      walk(i, j + 1, held);
      return;
    }
    // Identity slots alternate a type and an id.
    if (pattern.kinds[i] !== (j % 2 === 0 ? 'type' : 'id')) return;
    const next = alignSegment(pattern.segments[i], slots[j], held);
    if (next) walk(i + 1, j + 1, next);
  };
  walk(0, 0, {});
  return all ? 'all' : [...fragments.values()];
};

const identitySlots = (scope: RowScope): Slot[] => {
  const { parent } = scope;
  return [
    { fixed: 'project' },
    { fixed: scope.projectPublicId },
    ...(parent
      ? [
          { fixed: parent.type },
          parent.id === undefined
            ? { holds: 'parentId' as const }
            : { fixed: parent.id },
        ]
      : []),
    { fixed: scope.resourceType },
    { holds: 'id' },
  ];
};

/** The first unit of a path segment that spells no character a path holds. */
const strayUnit = (segment: string): string | undefined => {
  return splitSrnSegment(segment).find((unit) => {
    return unit !== '*' && unit !== '?' && decodeSrnUnit(unit) === null;
  });
};

/** One segment glob over a raw path segment; `null` when no segment matches. */
const segmentRegex = (segment: string): string | null => {
  if (strayUnit(segment) !== undefined) return null;
  let out = '';
  for (const unit of splitSrnSegment(segment)) {
    if (unit === '*') out += '[^/]*';
    else if (unit === '?') out += '[^/]';
    else out += escapeRegex(decodeSrnUnit(unit) ?? '');
  }
  return out;
};

/**
 * Why a well-formed pattern's path segment names no path: a unit that is not
 * a character's canonical spelling (`%41`, `%2F`, `%C3` alone, a bare `@`).
 * `null` when every path segment names one.
 */
export const pathSegmentError = (pattern: string): string | null => {
  if (pattern === '*' || srnPatternError(pattern)) return null;
  const segments = splitSrnPattern(pattern);
  const kinds = srnPatternKinds(pattern);
  for (const [index, segment] of segments.entries()) {
    if (kinds[index] !== 'data' || segment === ANY_SEGMENTS) continue;
    const unit = strayUnit(segment);
    if (unit !== undefined) {
      return `path segment '${segment}' spells '${unit}', which is no character's canonical escape, so it names no path`;
    }
  }
  return null;
};

/**
 * The stored paths at or under the alias tail `segments`, `**` crossing whole
 * segments, one character per `?`; JavaScript (`u`) and PostgreSQL (`~`) read
 * it alike. `null` when no path matches.
 */
const pathRegex = (segments: string[]): string | null => {
  let body = '';
  for (const segment of segments) {
    if (segment === ANY_SEGMENTS) {
      body += '(?:/[^/]+)*';
      continue;
    }
    const source = segmentRegex(segment);
    if (source === null) return null;
    body += `/${source}`;
  }
  return body === '' ? '^/' : `^${body}(/|$)`;
};

/**
 * Against the path alias, every way the pattern's head matches the alias
 * root, or one of its ancestors, leaves the rest to the path.
 */
const matchAlias = (pattern: Pattern, scope: RowScope): RowFragment[] => {
  const root = ['project', scope.projectPublicId, PATH_TYPE];
  const rootKinds: SrnSegmentKind[] = ['type', 'id', 'path'];
  const { segments, kinds } = pattern;
  const regexes = new Set<string>();
  const seen = new Set<string>();
  const walk = (i: number, j: number): void => {
    const key = `${i},${j}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (i === segments.length || j === root.length) {
      // Past the root, only path segments match a stored path.
      const tail = kinds.slice(i).every((kind) => {
        return kind === 'data';
      });
      const regex = tail ? pathRegex(segments.slice(i)) : null;
      if (regex !== null) regexes.add(regex);
      return;
    }
    if (segments[i] === ANY_SEGMENTS) {
      walk(i + 1, j);
      walk(i, j + 1);
      return;
    }
    if (
      kinds[i] === rootKinds[j] &&
      matchSrnSegment({ pattern: segments[i], segment: root[j] })
    ) {
      walk(i + 1, j + 1);
    }
  };
  walk(0, 0);
  return [...regexes].map((regex) => {
    return { pathRegex: regex };
  });
};

/** The rows of `scope` one resource pattern reaches; a malformed one reaches none. */
export const matchRows = (args: {
  pattern: string;
  scope: RowScope;
}): RowMatch => {
  if (args.pattern === '*') return 'all';
  if (srnPatternError(args.pattern)) return [];
  const pattern = {
    segments: splitSrnPattern(args.pattern),
    kinds: srnPatternKinds(args.pattern),
  };
  const identity = matchIdentity(pattern, identitySlots(args.scope));
  if (identity === 'all' || !args.scope.hasPath) return identity;
  return [...identity, ...matchAlias(pattern, args.scope)];
};
