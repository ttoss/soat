export { createClient, createConfig } from './generated/client/index.js';
export { ERROR_CODES, type ErrorCode } from './generated/errorCodes.js';
export { matchGlob } from './generated/globUnits.js';
export * from './generated/index.js';
export {
  buildPathAlias,
  decodePathSegment,
  decodeSrnUnit,
  encodePathSegment,
  isPathAliasPattern,
  isSrnId,
  isSrnTypeName,
  matchSrnPattern,
  matchSrnSegment,
  type ParsedSrn,
  splitSrnPattern,
  splitSrnSegment,
  srnAncestors,
  srnLeafType,
  srnPatternCovers,
  srnPatternError,
  srnPatternKinds,
  srnPatternRegex,
  srnPatternsOverlap,
  srnPatternTypes,
  type SrnResult,
  type SrnSegmentKind,
  type SrnStep,
} from './generated/srn.js';
export {
  BUILT_IN_SRN_TYPES,
  type BuiltInSrnType,
} from './generated/srnTypes.js';
export type { SoatClientOptions } from './soatClient.js';
export { SoatClient } from './soatClient.js';
export {
  buildSrn,
  createSrnBuilder,
  parseSrn,
  type SrnBuilder,
  type SrnTypeDeclaration,
} from './srn.js';
