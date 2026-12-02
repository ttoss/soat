export { createClient, createConfig } from './generated/client/index.js';
export { ERROR_CODES, type ErrorCode } from './generated/errorCodes.js';
export { matchGlob } from './generated/globUnits.js';
export * from './generated/index.js';
export {
  buildPathAlias,
  buildSrn,
  decodePathSegment,
  decodeSrnUnit,
  encodePathSegment,
  isPathAliasPattern,
  isSrnId,
  isSrnTypeName,
  matchSrnPattern,
  matchSrnSegment,
  type ParsedSrn,
  parseSrn,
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
export type { SoatClientOptions } from './soatClient.js';
export { SoatClient } from './soatClient.js';
