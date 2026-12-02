/**
 * A statement's `iam:ResourceType` condition kept matching what it matched:
 * renamed types take their new name, and an action checked on a parent's name
 * before the migration and on a child's type after it is tested on the child.
 */
import { CHILD_TYPE_ACTIONS } from './srnRewriteMovedActions';
import { isStringArray, type Statement } from './srnRewriteParents';
import { oldGlobMatches, RENAMED_TYPES } from './srnRewriteVocabulary';

type Condition = Record<string, Record<string, unknown>>;

export const RESOURCE_TYPE_KEY = 'iam:ResourceType';

export const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const renameTypeValue = (value: unknown): unknown => {
  if (typeof value === 'string') return RENAMED_TYPES[value] ?? value;
  if (isStringArray(value)) {
    return value.map((item) => {
      return RENAMED_TYPES[item] ?? item;
    });
  }
  return value;
};

/** `iam:ResourceType` values renamed to snake_case. */
export const renameConditionTypes = (condition: unknown): unknown => {
  if (!isRecord(condition)) return condition;
  return Object.fromEntries(
    Object.entries(condition).map(([operator, block]) => {
      if (!isRecord(block) || !(RESOURCE_TYPE_KEY in block))
        return [operator, block];
      return [
        operator,
        {
          ...block,
          [RESOURCE_TYPE_KEY]: renameTypeValue(block[RESOURCE_TYPE_KEY]),
        },
      ];
    })
  );
};

/** Whether `operator` with `expected` matches a check on `type`. */
const typeMatches = (args: {
  operator: string;
  expected: string;
  type: string;
}): boolean | undefined => {
  if (args.operator === 'StringEquals') return args.expected === args.type;
  if (args.operator === 'StringNotEquals') return args.expected !== args.type;
  if (args.operator === 'StringLike')
    return oldGlobMatches(args.expected, args.type);
  return undefined;
};

/** The one block testing `iam:ResourceType` with a single type. */
const typeBlock = (
  condition: unknown
): { operator: string; expected: string } | null => {
  if (!isRecord(condition)) return null;
  const blocks = Object.entries(condition).filter(([, block]) => {
    return isRecord(block) && RESOURCE_TYPE_KEY in block;
  });
  if (blocks.length !== 1) return null;
  const [operator, block] = blocks[0];
  const expected = (block as Record<string, unknown>)[RESOURCE_TYPE_KEY];
  return typeof expected === 'string' ? { operator, expected } : null;
};

/** The condition testing `iam:ResourceType` for `type` alone in place of `operator`'s test. */
const conditionOnType = (args: {
  condition: Condition;
  operator: string;
  type: string;
}): Condition | null => {
  const rest = Object.fromEntries(
    Object.entries(args.condition[args.operator]).filter(([key]) => {
      return key !== RESOURCE_TYPE_KEY;
    })
  );
  const out: Condition = { ...args.condition, [args.operator]: rest };
  if (Object.keys(rest).length === 0) delete out[args.operator];
  if (isRecord(out.StringEquals) && RESOURCE_TYPE_KEY in out.StringEquals)
    return null;
  return {
    ...out,
    StringEquals: {
      ...(out.StringEquals ?? {}),
      [RESOURCE_TYPE_KEY]: args.type,
    },
  };
};

type ChildFollow =
  | { kind: 'none' }
  | { kind: 'sibling'; statement: Statement }
  | { kind: 'remove'; actions: string[] }
  | { kind: 'report'; line: string };

/** What a statement's type test needs for `moved`, checked on `parent` before and `child` after. */
const followChild = (args: {
  statement: Statement;
  block: { operator: string; expected: string };
  actions: string[];
  parent: string;
  child: string;
  moved: readonly string[];
}): ChildFollow => {
  const { block, actions } = args;
  const matched = args.moved.filter((action) => {
    return actions.some((pattern) => {
      return oldGlobMatches(pattern, action);
    });
  });
  const before = typeMatches({ ...block, type: args.parent });
  const after = typeMatches({ ...block, type: args.child });
  if (matched.length === 0 || before === after) return { kind: 'none' };
  const onChild = before
    ? conditionOnType({
        condition: args.statement.condition as Condition,
        operator: block.operator,
        type: args.child,
      })
    : null;
  if (onChild) {
    const statement = { ...args.statement, action: [...matched].sort() };
    return { kind: 'sibling', statement: { ...statement, condition: onChild } };
  }
  // Taken off only when no glob in the statement still names it.
  const literal =
    !before &&
    matched.every((action) => {
      return actions.every((pattern) => {
        return pattern === action || !oldGlobMatches(pattern, action);
      });
    });
  if (literal) return { kind: 'remove', actions: matched };
  const change = before ? 'no longer matches' : 'now matches';
  return {
    kind: 'report',
    line: `statement's ${RESOURCE_TYPE_KEY} ${block.operator} '${block.expected}' ${change} '${args.child}' for ${matched.join(', ')}`,
  };
};

/**
 * The statement, a sibling on each child type its condition matched through
 * the parent before the migration, and without the literal actions it would
 * match only through the child after it.
 */
export const followChildTypes = (args: {
  statement: Statement;
  reports: string[];
}): Statement[] => {
  const { statement, reports } = args;
  const block = typeBlock(statement.condition);
  if (!block || !isStringArray(statement.action)) return [statement];
  const actions = statement.action;
  const follows = Object.entries(CHILD_TYPE_ACTIONS).flatMap(
    ([parent, byChild]) => {
      return Object.entries(byChild).map(([child, moved]) => {
        return followChild({ statement, block, actions, parent, child, moved });
      });
    }
  );
  const removed = new Set(
    follows.flatMap((follow) => {
      return follow.kind === 'remove' ? follow.actions : [];
    })
  );
  const siblings: Statement[] = [];
  for (const follow of follows) {
    if (follow.kind === 'sibling') siblings.push(follow.statement);
    if (follow.kind === 'report') reports.push(follow.line);
  }
  if (removed.size === 0) return [statement, ...siblings];
  const kept = actions.filter((action) => {
    return !removed.has(action);
  });
  const own = kept.length > 0 ? [{ ...statement, action: kept }] : [];
  return [...own, ...siblings];
};
