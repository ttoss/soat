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
type Segment = Unit[] | typeof ANY_SEGMENTS;

/** Validates a resource pattern; `null` when it is well formed. */
export const srnPatternError = (pattern: string): string | null => {
  if (pattern === '*') return null;
  if (!pattern.startsWith(SRN_PREFIX)) {
    return `a resource pattern is '*' or starts with '${SRN_PREFIX}'`;
  }
  const parts = pattern.slice(SRN_PREFIX.length).split('/');
  if (
    parts.some((part) => {
      return part === '';
    })
  )
    return 'a segment is never empty';
  if (
    parts.some((part) => {
      return isDotSegment(part);
    })
  )
    return "'.' and '..' are refused";
  if (
    parts.some((part) => {
      return part.includes('**') && part !== '**';
    })
  ) {
    return "'**' is a whole segment";
  }
  if (parts[parts.length - 1] === '**') return "'**' is never the last segment";
  if (
    parts.some((part) => {
      return PATTERN_ESCAPE.test(part);
    })
  ) {
    return "'%' is followed by two uppercase hex digits";
  }
  return null;
};

const segmentsOf = (pattern: string): Segment[] => {
  const error = srnPatternError(pattern);
  if (error) throw new Error(error);
  return pattern
    .slice(SRN_PREFIX.length)
    .split('/')
    .map((part) => {
      return part === '**'
        ? ANY_SEGMENTS
        : units({ text: part, glob: true, percent: true });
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
  const name = args.name
    .slice(SRN_PREFIX.length)
    .split('/')
    .map((part) => {
      return units({ text: part, glob: false, percent: true });
    });
  return memoizedWalk((walk, i, j) => {
    if (i === pattern.length) return true;
    if (j === name.length) return false;
    const segment = pattern[i];
    if (segment === ANY_SEGMENTS) return walk(i + 1, j) || walk(i, j + 1);
    return unitsMatch(segment, name[j]) && walk(i + 1, j + 1);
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
    return unitsCover(o, n) && walk(i + 1, j + 1);
  });
};

/** True when some name is reached by both patterns. */
export const srnPatternsOverlap = (args: { a: string; b: string }): boolean => {
  if (args.a === '*' || args.b === '*') return true;
  const a = segmentsOf(args.a);
  const b = segmentsOf(args.b);
  return memoizedWalk((walk, i, j) => {
    if (i === a.length || j === b.length) return true;
    const x = a[i];
    const y = b[j];
    if (x === ANY_SEGMENTS) return walk(i + 1, j) || walk(i, j + 1);
    if (y === ANY_SEGMENTS) return walk(i, j + 1) || walk(i + 1, j);
    return unitsOverlap(x, y) && walk(i + 1, j + 1);
  });
};

// One `%XX` or one other character of a segment: the unit the matcher reads.
const UNIT_SOURCE = '(?:%[0-9A-F]{2}|[^/%])';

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

/**
 * The regular expression matching exactly the names {@link matchSrnPattern}
 * says `pattern` reaches, for a store that filters rows by it; JavaScript and
 * PostgreSQL (`~`) read it alike.
 */
export const srnPatternRegex = (args: { pattern: string }): string => {
  if (args.pattern === '*') return `^${SRN_PREFIX}`;
  let body = '';
  let joined = false;
  for (const segment of segmentsOf(args.pattern)) {
    if (segment === ANY_SEGMENTS) {
      body += joined ? '(?:/[^/]+)*' : '(?:[^/]+/)*';
      continue;
    }
    body += `${joined ? '/' : ''}${segmentSource(segment)}`;
    joined = true;
  }
  return `^${SRN_PREFIX}${body}(?:/.*)?$`;
};

/** Whether `pattern` names path aliases: its third segment is the `path` type. */
export const isPathAliasPattern = (args: { pattern: string }): boolean => {
  if (args.pattern === '*' || srnPatternError(args.pattern)) return false;
  return args.pattern.slice(SRN_PREFIX.length).split('/')[2] === PATH_TYPE;
};
