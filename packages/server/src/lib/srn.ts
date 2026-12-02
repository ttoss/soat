/**
 * The one builder, parser and matcher of SRNs:
 *
 * ```
 * srn   = "srn:" step *("/" step)
 * step  = type "/" id            ; the last step may be a type alone, and
 *                                ; its parent's id "*" (every parent)
 * type  = [product "."] name     ; name [a-z][a-z0-9_]*
 * alias = "srn:project/" pid "/path" 1*("/" segment)
 * ```
 *
 * Every segment boundary of a name is an ancestor node, so a pattern reaches
 * a name when it matches the name or any prefix of it. Which types may follow
 * which is the registry's (`srnRegistry.ts`); this module is syntax only.
 */

import {
  memoizedWalk,
  ONE,
  STAR,
  type Unit,
  units,
  unitsCover,
  unitsMatch,
  unitsOverlap,
} from './globUnits';

export const SRN_PREFIX = 'srn:';

/** The reserved type naming a project's path alias. */
export const PATH_TYPE = 'path';

const TYPE = /^(?:[a-z][a-z0-9_]*\.)?[a-z][a-z0-9_]*$/;
const UNQUALIFIED_TYPE = /^[a-z][a-z0-9_]*$/;
const ID = /^[A-Za-z0-9._:@-]+$/;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;
const ENCODED_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/;
const PATTERN_ESCAPE = /%(?![0-9A-F]{2})/;

export type SrnStep = { type: string; id?: string };

export type ParsedSrn =
  | { kind: 'name'; steps: SrnStep[] }
  | { kind: 'alias'; projectId: string; segments: string[] };

export type SrnResult<T> =
  { ok: true; value: T } | { ok: false; error: string };

const fail = <T>(error: string): SrnResult<T> => {
  return { ok: false, error };
};

const isDotSegment = (value: string): boolean => {
  return value === '.' || value === '..';
};

const idError = (id: string): string | null => {
  if (!ID.test(id)) return `id '${id}' must match ${ID.source}`;
  if (isDotSegment(id)) return `'${id}' is not an id`;
  return null;
};

/**
 * Whether `value` is spelled as an SRN type; `qualified` also accepts a
 * product's type (`devanity.report`). Every registration validates its type
 * names here.
 */
export const isSrnTypeName = (args: {
  value: unknown;
  qualified: boolean;
}): boolean => {
  if (typeof args.value !== 'string') return false;
  return (args.qualified ? TYPE : UNQUALIFIED_TYPE).test(args.value);
};

/** Whether `value` may be a step's id. */
export const isSrnId = (value: string): boolean => {
  return idError(value) === null;
};

/** Percent-encodes one raw path segment: every byte outside RFC 3986 unreserved, uppercase hex. */
export const encodePathSegment = (raw: string): string => {
  if (raw === '' || isDotSegment(raw)) {
    throw new Error(`'${raw}' is not a path segment`);
  }
  let out = '';
  for (const char of raw) {
    if (UNRESERVED.test(char)) {
      out += char;
      continue;
    }
    for (const byte of new TextEncoder().encode(char)) {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
};

/** The raw segment of a canonical encoded one, `null` when not canonical. */
export const decodePathSegment = (encoded: string): string | null => {
  if (!ENCODED_SEGMENT.test(encoded)) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (raw === '' || isDotSegment(raw)) return null;
  return encodePathSegment(raw) === encoded ? raw : null;
};

/** The parent id of a collection that spans every parent of its type. */
export const ANY_PARENT_ID = '*';

/** Only the parent of a collection leaf, below the root, may be every parent. */
const isAnyParent = (steps: SrnStep[], index: number): boolean => {
  return (
    steps[index].id === ANY_PARENT_ID &&
    index > 0 &&
    index === steps.length - 2 &&
    steps[index + 1].id === undefined
  );
};

const stepsError = (steps: SrnStep[]): string | null => {
  if (steps.length === 0) return 'an SRN has at least one step';
  for (const [index, step] of steps.entries()) {
    if (!TYPE.test(step.type)) {
      return `type '${step.type}' must match ${TYPE.source}`;
    }
    if (step.type === PATH_TYPE) return `'${PATH_TYPE}' is a reserved type`;
    if (step.id === undefined) {
      if (index < steps.length - 1) return 'only the last step may omit its id';
      continue;
    }
    if (isAnyParent(steps, index)) continue;
    const error = idError(step.id);
    if (error) return error;
  }
  return null;
};

/** Builds a name from its containment chain, root first. */
export const buildSrn = (args: { steps: SrnStep[] }): string => {
  const error = stepsError(args.steps);
  if (error) throw new Error(error);
  const parts = args.steps.flatMap((step) => {
    return step.id === undefined ? [step.type] : [step.type, step.id];
  });
  return `${SRN_PREFIX}${parts.join('/')}`;
};

/** Builds a project's path alias from raw (unencoded) path segments. */
export const buildPathAlias = (args: {
  projectId: string;
  segments: string[];
}): string => {
  const error = idError(args.projectId);
  if (error) throw new Error(error);
  if (args.segments.length === 0) throw new Error('an alias has a segment');
  const encoded = args.segments.map(encodePathSegment);
  return `${SRN_PREFIX}project/${args.projectId}/${PATH_TYPE}/${encoded.join('/')}`;
};

const parseAlias = (parts: string[]): SrnResult<ParsedSrn> => {
  const projectId = parts[1];
  const idProblem = idError(projectId);
  if (idProblem) return fail(idProblem);
  const rest = parts.slice(3);
  if (rest.length === 0) return fail('an alias has a segment');
  const segments: string[] = [];
  for (const segment of rest) {
    const raw = decodePathSegment(segment);
    if (raw === null) return fail(`'${segment}' is not a canonical segment`);
    segments.push(raw);
  }
  return { ok: true, value: { kind: 'alias', projectId, segments } };
};

/** Parses a name or a path alias; never a pattern. */
export const parseSrn = (value: string): SrnResult<ParsedSrn> => {
  if (!value.startsWith(SRN_PREFIX)) {
    return fail(`an SRN starts with '${SRN_PREFIX}'`);
  }
  const parts = value.slice(SRN_PREFIX.length).split('/');
  if (parts[0] === 'project' && parts[2] === PATH_TYPE) {
    return parseAlias(parts);
  }
  const steps: SrnStep[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    steps.push(
      i + 1 < parts.length
        ? { type: parts[i], id: parts[i + 1] }
        : { type: parts[i] }
    );
  }
  const error = stepsError(steps);
  if (error) return fail(error);
  return { ok: true, value: { kind: 'name', steps } };
};

/** The leaf's type: the last step's, `path` for an alias. */
export const srnLeafType = (parsed: ParsedSrn): string => {
  return parsed.kind === 'alias'
    ? PATH_TYPE
    : parsed.steps[parsed.steps.length - 1].type;
};

/** Every ancestor node of a name, itself first, the root last. */
export const srnAncestors = (value: string): string[] => {
  const segments = value.slice(SRN_PREFIX.length).split('/');
  return segments.map((_, index) => {
    return `${SRN_PREFIX}${segments.slice(0, segments.length - index).join('/')}`;
  });
};

const ANY_SEGMENTS = Symbol('any_segments');

/**
 * Where a segment sits: a step's type or id, an alias's `path` node, or one
 * of its path segments. A pattern segment matches only a segment of its kind.
 */
export type SrnSegmentKind = 'type' | 'id' | 'path' | 'data';
type Kind = SrnSegmentKind;
type Segment = { units: Unit[]; kind: Kind } | typeof ANY_SEGMENTS;

const kindAfter = (kind: Kind): Kind => {
  if (kind === 'type') return 'id';
  if (kind === 'id') return 'type';
  return 'data';
};

/** Types and ids alternate, a type follows `**`, and `path` turns the rest into path segments. */
const kindsOf = (parts: string[]): Kind[] => {
  let next: Kind = 'type';
  return parts.map((part) => {
    const kind = next === 'type' && part === PATH_TYPE ? 'path' : next;
    if (part !== '**') next = kindAfter(kind);
    else if (kind !== 'data') next = 'type';
    return kind;
  });
};

/** The types a pattern names literally, its wildcards aside. */
const literalTypes = (parts: string[]): string[] => {
  const kinds = kindsOf(parts);
  return parts.filter((part, index) => {
    return kinds[index] === 'type' && !/[*?]/.test(part);
  });
};

const segmentShapeError = (parts: string[]): string | null => {
  for (const part of parts) {
    if (part === '') return 'a segment is never empty';
    if (isDotSegment(part)) return "'.' and '..' are refused";
    if (part.includes('**') && part !== '**') return "'**' is a whole segment";
    if (PATTERN_ESCAPE.test(part)) {
      return "'%' is followed by two uppercase hex digits";
    }
  }
  if (parts[parts.length - 1] === '**') return "'**' is never the last segment";
  return null;
};

const segmentUnits = (segment: string): Unit[] => {
  return units({ text: segment, glob: true, percent: true });
};

/** One pattern segment's units: `*`, `?`, else one encoded character. */
export const splitSrnSegment = (segment: string): string[] => {
  return segmentUnits(segment).map((unit) => {
    if (unit === STAR) return '*';
    if (unit === ONE) return '?';
    return unit;
  });
};

/** True when one pattern segment (never `**`) matches one name segment. */
export const matchSrnSegment = (args: {
  pattern: string;
  segment: string;
}): boolean => {
  return unitsMatch(
    segmentUnits(args.pattern),
    units({ text: args.segment, glob: false, percent: true })
  );
};

/** The raw character one name unit stands for; `null` for a unit no name holds. */
export const decodeSrnUnit = (unit: string): string | null => {
  if (UNRESERVED.test(unit)) return unit;
  if (!unit.startsWith('%')) return null;
  const raw = decodePathSegment(unit);
  return raw === null || raw === '/' ? null : raw;
};

/** Validates a resource pattern; `null` when it is well formed. */
export const srnPatternError = (pattern: string): string | null => {
  if (pattern === '*') return null;
  if (!pattern.startsWith(SRN_PREFIX)) {
    return `a resource pattern is '*' or starts with '${SRN_PREFIX}'`;
  }
  const parts = pattern.slice(SRN_PREFIX.length).split('/');
  const shapeError = segmentShapeError(parts);
  if (shapeError) return shapeError;
  const badType = literalTypes(parts).find((type) => {
    return !TYPE.test(type);
  });
  if (badType !== undefined) {
    return `type '${badType}' must match ${TYPE.source}`;
  }
  return null;
};

/** The types a well-formed pattern names literally, for a registry to check. */
export const srnPatternTypes = (pattern: string): string[] => {
  if (pattern === '*' || srnPatternError(pattern)) return [];
  return literalTypes(pattern.slice(SRN_PREFIX.length).split('/'));
};

/** A well-formed pattern's segments, `**` among them. */
export const splitSrnPattern = (pattern: string): string[] => {
  const error = srnPatternError(pattern);
  if (error) throw new Error(error);
  return pattern.slice(SRN_PREFIX.length).split('/');
};

/** The kind of each segment of a well-formed pattern, aligned with {@link splitSrnPattern}. */
export const srnPatternKinds = (pattern: string): SrnSegmentKind[] => {
  return kindsOf(splitSrnPattern(pattern));
};

const segmentsOf = (pattern: string): Segment[] => {
  const parts = splitSrnPattern(pattern);
  const kinds = kindsOf(parts);
  return parts.map((part, index) => {
    return part === '**'
      ? ANY_SEGMENTS
      : { units: segmentUnits(part), kind: kinds[index] };
  });
};

/** True when `pattern` matches `name` or any of its ancestors. */
export const matchSrnPattern = (args: {
  pattern: string;
  name: string;
}): boolean => {
  if (args.pattern === '*') return true;
  if (srnPatternError(args.pattern) || !args.name.startsWith(SRN_PREFIX)) {
    return false;
  }
  const pattern = segmentsOf(args.pattern);
  const parts = args.name.slice(SRN_PREFIX.length).split('/');
  const kinds = kindsOf(parts);
  const name = parts.map((part) => {
    return units({ text: part, glob: false, percent: true });
  });
  return memoizedWalk((walk, i, j) => {
    if (i === pattern.length) return true;
    if (j === name.length) return false;
    const segment = pattern[i];
    if (segment === ANY_SEGMENTS) return walk(i + 1, j) || walk(i, j + 1);
    return (
      segment.kind === kinds[j] &&
      unitsMatch(segment.units, name[j]) &&
      walk(i + 1, j + 1)
    );
  });
};

/** True when every name `inner` reaches, `outer` reaches. Sound, like `unitsCover`. */
export const srnPatternCovers = (args: {
  outer: string;
  inner: string;
}): boolean => {
  if (args.outer === '*') return true;
  if (args.inner === '*') return false;
  const outer = segmentsOf(args.outer);
  const inner = segmentsOf(args.inner);
  return memoizedWalk((walk, i, j) => {
    if (i === outer.length) return true;
    if (j === inner.length) return false;
    const o = outer[i];
    const n = inner[j];
    if (o === ANY_SEGMENTS) return walk(i + 1, j) || walk(i, j + 1);
    if (n === ANY_SEGMENTS) return false;
    return (
      o.kind === n.kind && unitsCover(o.units, n.units) && walk(i + 1, j + 1)
    );
  });
};

/**
 * Whether the names past a matched pattern can still meet `rest`: past path
 * segments only path segments follow.
 */
const continues = (args: { ended: Segment[]; rest: Segment[] }): boolean => {
  const last = args.ended[args.ended.length - 1];
  if (last === ANY_SEGMENTS || (last.kind !== 'path' && last.kind !== 'data')) {
    return true;
  }
  return args.rest.every((segment) => {
    return segment === ANY_SEGMENTS || segment.kind === 'data';
  });
};

/** True when some name is reached by both patterns. */
export const srnPatternsOverlap = (args: { a: string; b: string }): boolean => {
  if (args.a === '*' || args.b === '*') return true;
  const a = segmentsOf(args.a);
  const b = segmentsOf(args.b);
  return memoizedWalk((walk, i, j) => {
    if (i === a.length) return continues({ ended: a, rest: b.slice(j) });
    if (j === b.length) return continues({ ended: b, rest: a.slice(i) });
    const x = a[i];
    const y = b[j];
    if (x === ANY_SEGMENTS) return walk(i + 1, j) || walk(i, j + 1);
    if (y === ANY_SEGMENTS) return walk(i, j + 1) || walk(i + 1, j);
    return (
      x.kind === y.kind && unitsOverlap(x.units, y.units) && walk(i + 1, j + 1)
    );
  });
};

// One character of a canonical name segment: the unit the matcher reads.
const UNIT_SOURCE =
  '(?:[^/%]|%[0-7][0-9A-F]|%[C-D][0-9A-F]%[89AB][0-9A-F]|%E[0-9A-F](?:%[89AB][0-9A-F]){2}|%F[0-7](?:%[89AB][0-9A-F]){3})';

const escapeUnit = (unit: string): string => {
  return unit.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&');
};

const segmentSource = (segment: Unit[]): string => {
  return segment
    .map((unit) => {
      if (unit === STAR) return `${UNIT_SOURCE}*`;
      if (unit === ONE) return UNIT_SOURCE;
      return escapeUnit(unit);
    })
    .join('');
};

// A type position whose segment is not the alias's `path` node.
const NOT_PATH = `(?!${PATH_TYPE}(?:/|$))`;
// One whole step: a type other than `path`, then its id.
const STEP = `${NOT_PATH}[^/]+/[^/]+`;

const elementSource = (segment: { units: Unit[]; kind: Kind }): string => {
  const glob = segment.units.some((unit) => {
    return unit === STAR || unit === ONE;
  });
  const guard = segment.kind === 'type' && glob ? NOT_PATH : '';
  return `${guard}${segmentSource(segment.units)}`;
};

/** `**` outside path segments: whole steps, so the next segment is a type. */
const stepsSource = (args: { atStart: boolean; atType: boolean }): string => {
  if (args.atStart) return `(?:${STEP}/)*`;
  return `${args.atType ? '' : '/[^/]+'}(?:/${STEP})*`;
};

/**
 * The regular expression matching exactly the names {@link matchSrnPattern}
 * says `pattern` reaches, for a store that filters rows by it; JavaScript and
 * PostgreSQL (`~`) read it alike.
 */
export const srnPatternRegex = (args: { pattern: string }): string => {
  if (args.pattern === '*') return `^${SRN_PREFIX}`;
  let body = '';
  let atStart = true;
  let atType = true;
  let inPath = false;
  for (const segment of segmentsOf(args.pattern)) {
    if (segment === ANY_SEGMENTS) {
      body += inPath ? '(?:/[^/]+)*' : stepsSource({ atStart, atType });
      atType = true;
      continue;
    }
    body += `${atStart ? '' : '/'}${elementSource(segment)}`;
    atStart = false;
    atType = !atType;
    inPath = inPath || segment.kind === 'path';
  }
  return `^${SRN_PREFIX}${body}(?:/.*)?$`;
};

/** Whether `pattern` names path aliases: it names the `path` node. */
export const isPathAliasPattern = (args: { pattern: string }): boolean => {
  if (args.pattern === '*' || srnPatternError(args.pattern)) return false;
  return srnPatternKinds(args.pattern).includes('path');
};
