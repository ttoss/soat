/**
 * The one builder, parser and matcher of SRNs:
 *
 * ```
 * srn   = "srn:" step *("/" step)
 * step  = type "/" id            ; the last step may be a type alone
 * type  = [product "."] name     ; name [a-z][a-z0-9_]*
 * alias = "srn:project/" pid "/path" 1*("/" segment)
 * ```
 *
 * Every segment boundary of a name is an ancestor node, so a pattern reaches
 * a name when it matches the name or any prefix of it. Which types may follow
 * which is the registry's (`srnRegistry.ts`); this module is syntax only.
 */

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

// One tokenizer for every glob: SRN segments read `%XX` as one unit; actions
// and condition values read characters, with `*` crossing anything.

const STAR = Symbol('star');
const ONE = Symbol('one');
type Unit = string | typeof STAR | typeof ONE;

const units = (args: { text: string; glob: boolean; percent: boolean }) => {
  const out: Unit[] = [];
  const { text } = args;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (args.glob && char === '*') out.push(STAR);
    else if (args.glob && char === '?') out.push(ONE);
    else if (args.percent && char === '%') {
      out.push(text.slice(i, i + 3));
      i += 2;
    } else out.push(char);
  }
  return out;
};

type Walk = (i: number, j: number) => boolean;

const memoizedWalk = (step: (walk: Walk, i: number, j: number) => boolean) => {
  const memo = new Map<string, boolean>();
  const walk: Walk = (i, j) => {
    const key = `${i},${j}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    const result = step(walk, i, j);
    memo.set(key, result);
    return result;
  };
  return walk(0, 0);
};

const unitsMatch = (pattern: Unit[], value: Unit[]): boolean => {
  return memoizedWalk((walk, i, j) => {
    if (i === pattern.length) return j === value.length;
    if (pattern[i] === STAR) {
      return walk(i + 1, j) || (j < value.length && walk(i, j + 1));
    }
    if (j === value.length) return false;
    return (
      (pattern[i] === ONE || pattern[i] === value[j]) && walk(i + 1, j + 1)
    );
  });
};

/** Sound: `true` is never wrong; an exotic pair may answer `false`. */
const unitsCover = (outer: Unit[], inner: Unit[]): boolean => {
  return memoizedWalk((walk, i, j) => {
    if (i === outer.length) return j === inner.length;
    if (outer[i] === STAR) {
      return walk(i + 1, j) || (j < inner.length && walk(i, j + 1));
    }
    if (j === inner.length || inner[j] === STAR) return false;
    if (outer[i] === ONE) return walk(i + 1, j + 1);
    return inner[j] === outer[i] && walk(i + 1, j + 1);
  });
};

/** A `*` on either side matches empty or swallows the other side's next unit. */
const starOverlap = (args: {
  a: Unit[];
  b: Unit[];
  walk: Walk;
  i: number;
  j: number;
}): boolean | undefined => {
  const { a, b, walk, i, j } = args;
  if (a[i] === STAR) return walk(i + 1, j) || (j < b.length && walk(i, j + 1));
  if (b[j] === STAR) return walk(i, j + 1) || (i < a.length && walk(i + 1, j));
  return undefined;
};

const unitsOverlap = (a: Unit[], b: Unit[]): boolean => {
  return memoizedWalk((walk, i, j) => {
    const starred = starOverlap({ a, b, walk, i, j });
    if (starred !== undefined) return starred;
    if (i === a.length || j === b.length) {
      return i === a.length && j === b.length;
    }
    const same = a[i] === ONE || b[j] === ONE || a[i] === b[j];
    return same && walk(i + 1, j + 1);
  });
};

const chars = (text: string, glob: boolean): Unit[] => {
  return units({ text, glob, percent: false });
};

/** True when every value `inner` matches, `outer` matches. Sound, like `unitsCover`. */
export const globCovers = (args: { outer: string; inner: string }): boolean => {
  return unitsCover(chars(args.outer, true), chars(args.inner, true));
};

/** True when some value matches both globs. */
export const globOverlaps = (args: { a: string; b: string }): boolean => {
  return unitsOverlap(chars(args.a, true), chars(args.b, true));
};

/** An action or condition-value glob: `*` any run, `?` one character. */
export const matchGlob = (args: {
  pattern: string;
  value: string;
}): boolean => {
  return unitsMatch(
    units({ text: args.pattern, glob: true, percent: false }),
    units({ text: args.value, glob: false, percent: false })
  );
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

const isGlob = (part: string): boolean => {
  return part.includes('*') || part.includes('?');
};

/** The types a pattern names literally, its wildcards aside. */
const literalTypes = (parts: string[]): string[] => {
  const kinds = kindsOf(parts);
  return parts.filter((part, index) => {
    return kinds[index] === 'type' && !isGlob(part);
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

const segmentsOf = (pattern: string): Segment[] => {
  const error = srnPatternError(pattern);
  if (error) throw new Error(error);
  const parts = pattern.slice(SRN_PREFIX.length).split('/');
  const kinds = kindsOf(parts);
  return parts.map((part, index) => {
    return part === '**'
      ? ANY_SEGMENTS
      : {
          units: units({ text: part, glob: true, percent: true }),
          kind: kinds[index],
        };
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

/** A pattern segment for a store to compile: `**`, or its units of a kind, `*` and `?` the wildcards. */
export type SrnPatternSegment =
  { any: true } | { any: false; kind: SrnSegmentKind; units: string[] };

/** A well-formed pattern's segments as the matcher reads them; throws on a malformed one. */
export const srnPatternSegments = (pattern: string): SrnPatternSegment[] => {
  return segmentsOf(pattern).map((segment) => {
    if (segment === ANY_SEGMENTS) return { any: true };
    const unitTexts = segment.units.map((unit) => {
      if (unit === STAR) return '*';
      if (unit === ONE) return '?';
      return unit;
    });
    return { any: false, kind: segment.kind, units: unitTexts };
  });
};
