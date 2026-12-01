export { createClient, createConfig } from './generated/client/index.js';
export { ERROR_CODES, type ErrorCode } from './generated/errorCodes.js';
export * from './generated/index.js';
export {
  buildPathAlias,
  buildSrn,
  decodePathSegment,
  encodePathSegment,
  matchGlob,
  matchSrnPattern,
  type ParsedSrn,
  parseSrn,
  srnAncestors,
  srnLeafType,
  srnPatternCovers,
  srnPatternError,
  srnPatternsOverlap,
  type SrnResult,
  type SrnStep,
} from './generated/srn.js';
export type { SoatClientOptions } from './soatClient.js';
export { SoatClient } from './soatClient.js';
