/** A stored JSON value holding a name in the colon form, or a renamed type. */
export const OLD_NAME_IN_JSON = `'"(srn|soat):[^:/"]+:'`;
export const OLD_TYPE_IN_JSON = `'"iam:ResourceType":\\s*(\\[[^]]*)?"(aiProvider|apiKey|ingestionRule|triggerFiring)"'`;

/** Which rows a store's rewrite reads: every one, or only those still in the colon form. */
export type RowScope = 'all' | 'oldForm';

/** `where`, narrowed to rows whose `column` holds the colon form when `rows` is `oldForm`. */
export const scoped = (args: {
  rows: RowScope;
  where: string;
  column: string;
  also?: string;
}): string => {
  if (args.rows === 'all') return args.where;
  const old = [
    `${args.column}::text ~ ${OLD_NAME_IN_JSON}`,
    `${args.column}::text ~ ${OLD_TYPE_IN_JSON}`,
    ...(args.also ? [args.also] : []),
  ].join(' OR ');
  return `(${args.where}) AND (${old})`;
};
