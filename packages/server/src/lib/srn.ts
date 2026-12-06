/**
 * naturali engine's resource names, bound to `@ttoss/iam`'s grammar:
 *
 * ```
 * srn   = "srn:" step *("/" step)
 * step  = type "/" id            ; the last step may be a type alone, and
 *                                ; its parent's id "*" (every parent)
 * type  = [product "."] name     ; name [a-z][a-z0-9_]*
 * alias = "srn:project/" pid "/path" 1*("/" segment)
 * ```
 *
 * Which types may follow which is the registry's (`srnRegistry.ts`).
 */
import {
  ANY_PARENT_ID,
  createResourceNames,
  decodeNameUnit,
  decodePathSegment,
  encodePathSegment,
  isNameId,
  isTypeName,
  matchNameSegment,
  type NameResult,
  type NameStep,
  type ParsedName,
  PATH_TYPE,
  type SegmentKind,
  splitPatternSegment,
} from '@ttoss/iam';

export const SRN_PREFIX = 'srn:';

export const SRN_NAMES = createResourceNames({
  prefix: SRN_PREFIX,
  pathAliasRootType: 'project',
});

export { ANY_PARENT_ID, decodePathSegment, encodePathSegment, PATH_TYPE };

export type SrnStep = NameStep;
export type ParsedSrn = ParsedName;
export type SrnResult<T> = NameResult<T>;
export type SrnSegmentKind = SegmentKind;

export const isSrnTypeName = isTypeName;
export const isSrnId = isNameId;
export const splitSrnSegment = splitPatternSegment;
export const matchSrnSegment = matchNameSegment;
export const decodeSrnUnit = decodeNameUnit;

export const buildSrn = SRN_NAMES.buildName;
export const parseSrn = SRN_NAMES.parseName;
export const srnLeafType = SRN_NAMES.leafType;
export const srnAncestors = SRN_NAMES.ancestors;
export const srnPatternError = SRN_NAMES.patternError;
export const srnPatternTypes = SRN_NAMES.patternTypes;
export const splitSrnPattern = SRN_NAMES.splitPattern;
export const srnPatternKinds = SRN_NAMES.patternKinds;
export const isPathAliasPattern = SRN_NAMES.isPathAliasPattern;
export const matchSrnPattern = SRN_NAMES.matchPattern;
export const srnPatternCovers = SRN_NAMES.patternCovers;
export const srnPatternsOverlap = SRN_NAMES.patternsOverlap;
export const srnPatternRegex = SRN_NAMES.patternRegex;

/** Builds a project's path alias from raw (unencoded) path segments. */
export const buildPathAlias = (args: {
  projectId: string;
  segments: string[];
}): string => {
  return SRN_NAMES.buildPathAlias({
    rootId: args.projectId,
    segments: args.segments,
  });
};
