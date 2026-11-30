import type { AuthUser } from '../Context';
import type { db } from '../db';
import { actsForColumns, actsForOf, servedActsFor } from './actsFor';
import type { TriggerAuthor } from './workAuthority';

/** What a trigger's writer carries that names whom it acts for. */
export type TriggerWriterCredential = Pick<
  AuthUser,
  'iamToken' | 'onBehalfOfPrincipal' | 'actsForIssuedAt'
>;

/** The columns a write stores: whom the writer acts for, and since when. */
export const triggerAuthorColumns = (
  writer: TriggerWriterCredential
): {
  actsForType: string | null;
  actsForId: string | null;
  actsForIssuedAt: Date | null;
} => {
  const actsFor = actsForOf(writer);
  return {
    ...actsForColumns(actsFor),
    actsForIssuedAt:
      actsFor && writer.actsForIssuedAt !== undefined
        ? new Date(writer.actsForIssuedAt)
        : null,
  };
};

/** Whom a stored trigger's firings act for. */
export const triggerAuthorOf = (
  trigger: Pick<
    InstanceType<(typeof db)['Trigger']>,
    'actsForType' | 'actsForId' | 'actsForIssuedAt'
  >
): TriggerAuthor => {
  const actsFor = servedActsFor({
    type: trigger.actsForType,
    id: trigger.actsForId,
  });
  return {
    actsFor,
    ...(actsFor && trigger.actsForIssuedAt
      ? { actsForIssuedAt: trigger.actsForIssuedAt.getTime() }
      : {}),
  };
};
