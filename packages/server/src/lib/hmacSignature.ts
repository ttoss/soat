import { naturaliEngineHeader } from './headerPrefix';

/**
 * The header every outbound request naturali engine signs carries:
 * `t=<unix seconds>,v1=<hex hmac-sha256 of "<t>.<body>">`, signed and verified
 * with `@ttoss/auth-core`'s timestamped webhook signature.
 */
export const signatureHeader = (): string => {
  return naturaliEngineHeader('Signature');
};
