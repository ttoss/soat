import {
  type AuthorityCap,
  serializeCap,
  type WorkAuthority,
} from './workAuthority';

const sameJson = (a: unknown, b: unknown): boolean => {
  return JSON.stringify(a) === JSON.stringify(b);
};

/**
 * `authority` held to `by` as well: `by`'s grant and every cap of its joins
 * `authority`'s caps, so the result allows only what both allow. Who acts, the
 * chain and the project stay `authority`'s. A term `authority` already states
 * is not repeated, so an authority narrowed by itself is itself.
 */
export const narrowAuthority = (args: {
  authority: WorkAuthority;
  by: Pick<WorkAuthority, 'grant' | 'caps'>;
}): WorkAuthority => {
  const { authority, by } = args;
  const caps = [...authority.caps];
  const candidates: AuthorityCap[] = [
    ...(sameJson(by.grant, authority.grant)
      ? []
      : [{ kind: 'grant' as const, grant: by.grant }]),
    ...by.caps,
  ];
  for (const cap of candidates) {
    const serialized = serializeCap(cap);
    if (
      !caps.some((held) => {
        return sameJson(serializeCap(held), serialized);
      })
    ) {
      caps.push(cap);
    }
  }
  return { ...authority, caps };
};

/**
 * The authority stored work resumes under: what it stores, held to whoever
 * resumes it, so a resume never widens it. Work storing none resumes under
 * none; a resume nobody requested (a project's own) narrows nothing.
 */
export const resumedAuthority = (args: {
  stored: WorkAuthority | null;
  resumer: WorkAuthority | null;
}): WorkAuthority | null => {
  const { stored, resumer } = args;
  if (!stored || !resumer) return stored;
  return narrowAuthority({ authority: stored, by: resumer });
};
