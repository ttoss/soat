/**
 * An `Allow` on a type with children, narrowed so that ancestry adds none of
 * its children's actions: a stored pattern reached a parent alone.
 */
import {
  CHILD_PARENTS,
  isGlob,
  OLD_PROJECT_TYPES,
  oldGlobMatches,
  PARENT_ACTIONS,
  RENAMED_TYPES,
  TYPE_ONLY,
} from './srnRewriteVocabulary';

export type Statement = {
  effect?: unknown;
  action?: unknown;
  resource?: unknown;
  condition?: unknown;
  [key: string]: unknown;
};

export const isStringArray = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string';
    })
  );
};

export const actionsMatching = (
  actions: string[],
  candidates: readonly string[]
): boolean => {
  return actions.some((pattern) => {
    return candidates.some((action) => {
      return oldGlobMatches(pattern, action);
    });
  });
};

/** The type a pattern's last step names, when it is a type with children. */
const parentTypeOf = (pattern: string): string | undefined => {
  if (!pattern.startsWith('srn:')) return undefined;
  const segments = pattern.slice('srn:'.length).split('/');
  const type =
    segments[
      segments.length % 2 === 0 ? segments.length - 2 : segments.length - 1
    ];
  return Object.hasOwn(PARENT_ACTIONS, type) ? type : undefined;
};

/** The actions with every child action of `parent` taken off; wildcards spelled out. */
const withoutChildActions = (actions: string[], parent: string): string[] => {
  const { own, children } = PARENT_ACTIONS[parent];
  const kept = actions.flatMap((pattern) => {
    if (!actionsMatching([pattern], children)) return [pattern];
    return own.filter((action) => {
      return oldGlobMatches(pattern, action);
    });
  });
  return [...new Set(kept)];
};

/** The types an item sits under its project as, directly. */
const ITEM_TYPES = [
  ...OLD_PROJECT_TYPES.map((type) => {
    return RENAMED_TYPES[type] ?? type;
  }),
  'received_share',
].filter((type) => {
  return !Object.hasOwn(CHILD_PARENTS, type) && !TYPE_ONLY.has(type);
});

type GlobTypeItem = { project: string; typeStep: string; id: string };

/** `srn:project/<p>/<glob>/<id>`: an item of any type its step matches. */
const globTypeItem = (pattern: string): GlobTypeItem | undefined => {
  const match = /^srn:project\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pattern);
  if (!match || !isGlob(match[2]) || match[3] === '*') return undefined;
  return { project: match[1], typeStep: match[2], id: match[3] };
};

/**
 * An `Allow` on an item of any type, without the child actions it reaches on
 * the children of a parent with that id. A glob action matching one is kept
 * on each listed type alone, as no pattern names every type but the parents.
 * `null` when no child action is at stake.
 */
const splitGlobType = (args: {
  statement: Statement;
  pattern: string;
  item: GlobTypeItem;
  actions: string[];
  reports: string[];
}): Statement[] | null => {
  const { statement, pattern, item, actions, reports } = args;
  const types = ITEM_TYPES.filter((type) => {
    return oldGlobMatches(item.typeStep, type);
  });
  const children = types.flatMap((type) => {
    return Object.hasOwn(PARENT_ACTIONS, type)
      ? PARENT_ACTIONS[type].children
      : [];
  });
  if (!actionsMatching(actions, children)) return null;
  reports.push(`child actions taken off the Allow on ${pattern}`);
  const reaching = (action: string) => {
    return actionsMatching([action], children);
  };
  const kept = actions.filter((action) => {
    return !reaching(action);
  });
  const globs = actions.filter((action) => {
    return isGlob(action) && reaching(action);
  });
  const out =
    kept.length > 0
      ? [{ ...statement, action: kept, resource: [pattern] }]
      : [];
  if (globs.length === 0) return out;
  reports.push(
    `'${pattern}': ${globs.join(', ')} narrowed to the built-in types`
  );
  const byActions = new Map<string, { action: string[]; resource: string[] }>();
  for (const type of types) {
    const action = Object.hasOwn(PARENT_ACTIONS, type)
      ? withoutChildActions(globs, type)
      : globs;
    if (action.length === 0) continue;
    const key = JSON.stringify(action);
    const entry = byActions.get(key) ?? { action, resource: [] };
    entry.resource.push(`srn:project/${item.project}/${type}/${item.id}`);
    byActions.set(key, entry);
  }
  for (const { action, resource } of byActions.values())
    out.push({ ...statement, action, resource });
  return out;
};

/** Each resource's narrowed statements, `null` for a resource kept as it is. */
const narrowGlobTypes = (args: {
  statement: Statement;
  resources: string[];
  actions: string[];
  reports: string[];
}): (Statement[] | null)[] => {
  return args.resources.map((pattern) => {
    const item = globTypeItem(pattern);
    return item ? splitGlobType({ ...args, pattern, item }) : null;
  });
};

/** An `Allow` on literal parents, without the child actions ancestry would add. */
const splitLiteralParents = (
  statement: Statement,
  actions: string[],
  reports: string[]
): Statement[] => {
  const resources = isStringArray(statement.resource) ? statement.resource : [];
  const byParent = new Map<string, string[]>();
  const others: string[] = [];
  for (const pattern of resources) {
    const parent = parentTypeOf(pattern);
    if (!parent || !actionsMatching(actions, PARENT_ACTIONS[parent].children)) {
      others.push(pattern);
      continue;
    }
    byParent.set(parent, [...(byParent.get(parent) ?? []), pattern]);
  }
  if (byParent.size === 0) return [statement];
  const out = others.length > 0 ? [{ ...statement, resource: others }] : [];
  for (const [parent, patterns] of byParent) {
    reports.push(`child actions taken off the Allow on ${patterns.join(', ')}`);
    const narrowed = withoutChildActions(actions, parent);
    if (narrowed.length > 0)
      out.push({ ...statement, action: narrowed, resource: patterns });
  }
  return out;
};

/** An `Allow` on parents, literal or matched by a type glob. */
export const splitParents = (
  statement: Statement,
  actions: string[],
  reports: string[]
): Statement[] => {
  const resources = isStringArray(statement.resource) ? statement.resource : [];
  const splits = narrowGlobTypes({ statement, resources, actions, reports });
  const rest = resources.filter((_, index) => {
    return splits[index] === null;
  });
  const literal =
    rest.length === resources.length
      ? statement
      : { ...statement, resource: rest };
  return [
    ...(rest.length > 0 ? splitLiteralParents(literal, actions, reports) : []),
    ...splits.flatMap((split) => {
      return split ?? [];
    }),
  ];
};
