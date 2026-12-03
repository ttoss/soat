import type { AuthUser } from '../Context';
import { actsForColumns, actsForOf } from './actsFor';

/** What a trigger's writer carries that names whom it acts for. */
export type TriggerWriterCredential = Pick<
  AuthUser,
  'iamToken' | 'onBehalfOfPrincipal'
>;

/**
 * The record of whom a trigger's last write acted for. A firing never acts
 * for it: revoking the writer leaves the trigger firing.
 */
export const triggerAuthorColumns = (
  writer: TriggerWriterCredential
): {
  actsForType: string | null;
  actsForId: string | null;
  actsForIssuedAt: null;
} => {
  return { ...actsForColumns(actsForOf(writer)), actsForIssuedAt: null };
};
