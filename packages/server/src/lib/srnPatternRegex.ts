/**
 * Resource patterns compiled for a store that filters rows by name: the
 * regular expression reaches exactly the names `matchSrnPattern` does.
 */
import {
  PATH_TYPE,
  SRN_PREFIX,
  srnPatternError,
  type SrnPatternSegment,
  srnPatternSegments,
} from './srn';

type Element = Extract<SrnPatternSegment, { any: false }>;

// One `%XX` or one other character of a segment: the unit the matcher reads.
const UNIT_SOURCE = '(?:%[0-9A-F]{2}|[^/%])';
// A type position whose segment is not the alias's `path` node.
const NOT_PATH = `(?!${PATH_TYPE}(?:/|$))`;
// One whole step: a type other than `path`, then its id.
const STEP = `${NOT_PATH}[^/]+/[^/]+`;

const escapeUnit = (unit: string): string => {
  return unit.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&');
};

const isWildcard = (unit: string): boolean => {
  return unit === '*' || unit === '?';
};

const elementSource = (segment: Element): string => {
  const guard =
    segment.kind === 'type' && segment.units.some(isWildcard) ? NOT_PATH : '';
  const units = segment.units.map((unit) => {
    if (unit === '*') return `${UNIT_SOURCE}*`;
    if (unit === '?') return UNIT_SOURCE;
    return escapeUnit(unit);
  });
  return `${guard}${units.join('')}`;
};

/** `**` outside path segments: whole steps, so the next segment is a type. */
const stepsSource = (args: { atStart: boolean; atType: boolean }): string => {
  if (args.atStart) return `(?:${STEP}/)*`;
  return `${args.atType ? '' : '/[^/]+'}(?:/${STEP})*`;
};

/**
 * The regular expression matching exactly the names `matchSrnPattern` says
 * `pattern` reaches; JavaScript and PostgreSQL (`~`) read it alike.
 */
export const srnPatternRegex = (args: { pattern: string }): string => {
  if (args.pattern === '*') return `^${SRN_PREFIX}`;
  let body = '';
  let atStart = true;
  let atType = true;
  let inPath = false;
  for (const segment of srnPatternSegments(args.pattern)) {
    if (segment.any) {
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

/** The index of the `path` node a pattern names, `-1` when it names none. */
export const srnPatternPathIndex = (args: { pattern: string }): number => {
  if (args.pattern === '*' || srnPatternError(args.pattern)) return -1;
  return srnPatternSegments(args.pattern).findIndex((segment) => {
    return !segment.any && segment.kind === 'path';
  });
};

/** Whether `pattern` names path aliases: it names the `path` node. */
export const isPathAliasPattern = (args: { pattern: string }): boolean => {
  return srnPatternPathIndex(args) !== -1;
};
