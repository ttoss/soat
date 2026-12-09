/**
 * The resource names a list holds, as patterns the rewrite reads: a string
 * as it is, a template's `{ "sub": … }` with each `${…}` standing in as an
 * opaque id, so it is rewritten like any name and restored after.
 */

const PLACEHOLDER = /\$\{[^}]*\}/g;

const isSub = (value: unknown): value is { sub: string } => {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof (value as { sub?: unknown }).sub === 'string'
  );
};

export type NameList = {
  /** Every string and `sub` entry, placeholders as opaque ids. */
  patterns: string[];
  /** Entries resolved at deploy that name no pattern here (`ref`, `srn`, …). */
  opaque: unknown[];
  /** Patterns the rewrite returned, a placeholder's carrier back to its `sub`. */
  restore: (patterns: string[]) => unknown[];
};

/** `null` when `value` is not a list of names. */
export const nameList = (value: unknown): NameList | null => {
  if (!Array.isArray(value)) return null;
  const tokens = new Map<string, string>();
  const tokenFor = (placeholder: string): string => {
    const token = `subplaceholder${tokens.size}x`;
    tokens.set(token, placeholder);
    return token;
  };
  const patterns: string[] = [];
  const opaque: unknown[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') patterns.push(entry);
    else if (isSub(entry))
      patterns.push(entry.sub.replace(PLACEHOLDER, tokenFor));
    else opaque.push(entry);
  }
  const clash = [...tokens.keys()].find((token) => {
    return value.some((entry) => {
      return JSON.stringify(entry).includes(token);
    });
  });
  if (clash) throw new Error(`a resource name holds '${clash}'`);
  const restore = (rewritten: string[]): unknown[] => {
    return rewritten.map((pattern) => {
      let sub = pattern;
      for (const [token, placeholder] of tokens)
        sub = sub.replaceAll(token, () => {
          return placeholder;
        });
      return sub === pattern ? pattern : { sub };
    });
  };
  return { patterns, opaque, restore };
};
