import { oldGlobMatches } from './srnRewriteVocabulary';

/**
 * A statement granting an `approvals:` action grants the `deciders:` action
 * that reaches the same wait. Answering is conditioned on the producers that
 * open an approval, so nobody gains the right to answer any other decision.
 */
const READS: Record<string, string> = {
  'approvals:GetApproval': 'deciders:GetDecision',
  'approvals:ListApprovals': 'deciders:ListDecisions',
  'approvals:ListApprovalRecurrences': 'deciders:ListDecisionRecurrences',
};

const RESOLVE = 'approvals:ResolveApproval';

const ANSWER = 'deciders:AnswerDecision';

const SOURCE_TYPE_KEY = 'deciders:SourceType';

export const APPROVAL_SOURCE_TYPES = [
  'generation',
  'orchestration_run',
  'task',
] as const;

type Statement = Record<string, unknown> & { action: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isStringArray = (value: unknown): value is string[] => {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string';
    })
  );
};

const isStatement = (value: unknown): value is Statement => {
  return (
    isRecord(value) &&
    (value.effect === 'Allow' || value.effect === 'Deny') &&
    isStringArray(value.action)
  );
};

const isApprovalPattern = (action: string): boolean => {
  return action.startsWith('approvals:');
};

/** An approval's name names the decision that holds it. */
const decisionResource = (resource: unknown): unknown => {
  const rename = (name: string) => {
    return name.replace(/\/approval(\/|$)/g, '/decision$1');
  };
  if (typeof resource === 'string') return rename(resource);
  if (isStringArray(resource)) return resource.map(rename);
  return resource;
};

const conditionedOn = (args: {
  condition: unknown;
  sourceType: string;
}): Record<string, unknown> => {
  const condition = isRecord(args.condition) ? args.condition : {};
  const equals = isRecord(condition.StringEquals) ? condition.StringEquals : {};
  return {
    ...condition,
    StringEquals: { ...equals, [SOURCE_TYPE_KEY]: args.sourceType },
  };
};

const holds = (patterns: string[], action: string): boolean => {
  return patterns.some((pattern) => {
    return oldGlobMatches(pattern, action);
  });
};

/** The non-approvals actions kept, plus the reads the approvals ones reached. */
const keptActions = (args: {
  actions: string[];
  approvals: string[];
}): string[] => {
  const kept = args.actions.filter((action) => {
    return !isApprovalPattern(action);
  });
  for (const [old, reached] of Object.entries(READS)) {
    const granted = args.approvals.some((pattern) => {
      return oldGlobMatches(pattern, old);
    });
    if (granted && !holds(kept, reached)) kept.push(reached);
  }
  return kept;
};

/** The resource, renamed when the statement names one. */
const resourceOf = (statement: Statement) => {
  return 'resource' in statement
    ? { resource: decisionResource(statement.resource) }
    : {};
};

/** The statements one statement becomes; itself when it names no approvals. */
const rewriteStatement = (statement: Statement): Statement[] => {
  const approvals = statement.action.filter(isApprovalPattern);
  if (approvals.length === 0) return [statement];

  const kept = keptActions({ actions: statement.action, approvals });
  const out: Statement[] = [];
  if (kept.length > 0) {
    out.push({ ...statement, action: kept, ...resourceOf(statement) });
  }
  if (holds(approvals, RESOLVE) && !holds(kept, ANSWER)) {
    for (const sourceType of APPROVAL_SOURCE_TYPES) {
      out.push({
        ...statement,
        action: [ANSWER],
        ...resourceOf(statement),
        condition: conditionedOn({
          condition: statement.condition,
          sourceType,
        }),
      });
    }
  }
  return out;
};

/** The value with every statement naming an `approvals:` action rewritten. */
export const rewriteApprovalGrants = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    if (value.some(isStatement)) {
      return value.flatMap((item) => {
        return isStatement(item)
          ? rewriteStatement(item)
          : [rewriteApprovalGrants(item)];
      });
    }
    return value.map(rewriteApprovalGrants);
  }
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      return [key, rewriteApprovalGrants(item)];
    })
  );
};
