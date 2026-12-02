/**
 * The vocabulary `srnRewritePatterns.ts` rewrites with: the colon form's types
 * and globs, and the placement of each type as of
 * `2026-12-02-hierarchical-srns`, frozen.
 */

/** Types renamed to snake_case. */
export const RENAMED_TYPES: Readonly<Record<string, string>> = {
  aiProvider: 'ai_provider',
  apiKey: 'api_key',
  ingestionRule: 'ingestion_rule',
  triggerFiring: 'trigger_firing',
};

/** Each child type and the one parent it sits under. */
export const CHILD_PARENTS: Readonly<Record<string, string>> = {
  task: 'workflow',
  orchestration_run: 'orchestration',
  eval_run: 'eval',
  trigger_firing: 'trigger',
  playbook_case: 'playbook',
  dataset_item: 'dataset',
  collection_item: 'collection',
  memory: 'memory_store',
  memory_rule: 'memory_store',
};

/**
 * Each type with children, the actions a check on its name alone allowed
 * before the migration (`own`), and those a check on a child's own name gated
 * (`children`), which an `Allow` on it would reach by ancestry.
 * `srnRewriteParents.test.mjs` derives it from the pre-migration annotations.
 */
export const PARENT_ACTIONS: Readonly<
  Record<string, { own: readonly string[]; children: readonly string[] }>
> = {
  ai_provider: {
    own: [
      'ai-providers:CreateAiProvider',
      'ai-providers:DeleteAiProvider',
      'ai-providers:GetAiProvider',
      'ai-providers:GetAiProviderPrices',
      'ai-providers:ListAiProviderModels',
      'ai-providers:ListAiProviders',
      'ai-providers:ManageAiProviderPrices',
      'ai-providers:UpdateAiProvider',
    ],
    children: [],
  },
  collection: {
    own: [
      'collections:CreateCollection',
      'collections:DeleteCollection',
      'collections:GetCollection',
      'collections:ListCollections',
      'collections:UpdateCollection',
    ],
    children: [
      'collections:DeleteCollectionItem',
      'collections:GetCollectionItem',
      'collections:ListCollectionItems',
      'collections:PutCollectionItem',
      'collections:UpdateCollectionItem',
    ],
  },
  dataset: {
    own: [
      'evaluations:CreateDataset',
      'evaluations:DeleteDataset',
      'evaluations:GetDataset',
      'evaluations:ListDatasets',
    ],
    children: [],
  },
  eval: {
    own: [
      'evaluations:CancelEvalRun',
      'evaluations:CreateEval',
      'evaluations:DeleteEval',
      'evaluations:GetEval',
      'evaluations:LabelEvalResult',
      'evaluations:ListEvals',
      'evaluations:RunEval',
    ],
    children: [],
  },
  memory_store: {
    own: [
      'memories:CreateMemory',
      'memories:CreateMemoryRule',
      'memories:CreateMemoryStore',
      'memories:DeleteMemory',
      'memories:DeleteMemoryRule',
      'memories:DeleteMemoryStore',
      'memories:GetMemory',
      'memories:GetMemoryRule',
      'memories:GetMemoryStore',
      'memories:ListMemoryAssertions',
      'memories:ListMemoryRules',
      'memories:ListMemoryStores',
      'memories:RetractMemory',
      'memories:UpdateMemory',
      'memories:UpdateMemoryRule',
      'memories:UpdateMemoryStore',
    ],
    children: [
      'knowledge:SearchKnowledge',
      'memories:ExportMemories',
      'memories:ListMemories',
    ],
  },
  orchestration: {
    own: [
      'orchestrations:CancelRun',
      'orchestrations:CreateOrchestration',
      'orchestrations:DeleteOrchestration',
      'orchestrations:GetOrchestration',
      'orchestrations:GetOrchestrationVersion',
      'orchestrations:GetQueueStats',
      'orchestrations:GetRun',
      'orchestrations:ListOrchestrationVersions',
      'orchestrations:ListOrchestrations',
      'orchestrations:ListRuns',
      'orchestrations:PauseRun',
      'orchestrations:RestoreOrchestrationVersion',
      'orchestrations:ResumeRun',
      'orchestrations:StartRun',
      'orchestrations:SubmitHumanInput',
      'orchestrations:UpdateOrchestration',
      'orchestrations:ValidateOrchestration',
    ],
    children: [],
  },
  playbook: {
    own: [
      'playbooks:CreatePlaybook',
      'playbooks:CreatePlaybookCase',
      'playbooks:DeletePlaybook',
      'playbooks:GetPlaybook',
      'playbooks:GetPlaybookVersion',
      'playbooks:ListPlaybookVersions',
      'playbooks:ListPlaybooks',
      'playbooks:RestorePlaybookVersion',
      'playbooks:UpdatePlaybook',
      'playbooks:ValidatePlaybook',
    ],
    children: [
      'playbooks:ConfirmPlaybookCaseNode',
      'playbooks:DeletePlaybookCase',
      'playbooks:ExportPlaybookCaseNode',
      'playbooks:GetPlaybookCase',
      'playbooks:GetPlaybookCaseExecution',
      'playbooks:GetPlaybookCaseExport',
      'playbooks:GetPlaybookCaseMissing',
      'playbooks:ListPlaybookCaseEntries',
      'playbooks:ListPlaybookCaseExecutions',
      'playbooks:ListPlaybookCaseExports',
      'playbooks:ListPlaybookCaseUpgrades',
      'playbooks:ListPlaybookCases',
      'playbooks:PausePlaybookCase',
      'playbooks:ResumePlaybookCase',
      'playbooks:RunPlaybookCaseNode',
      'playbooks:UpgradePlaybookCase',
      'playbooks:WritePlaybookCaseInputs',
    ],
  },
  price_book: { own: [], children: [] },
  trigger: {
    own: [
      'triggers:CreateTrigger',
      'triggers:DeleteTrigger',
      'triggers:FireTrigger',
      'triggers:GetTrigger',
      'triggers:GetTriggerSecret',
      'triggers:ListTriggerFirings',
      'triggers:ListTriggers',
      'triggers:RotateTriggerSecret',
      'triggers:UpdateTrigger',
    ],
    children: ['triggers:GetTriggerFiring'],
  },
  user: {
    own: [],
    children: [
      'api-keys:CreateApiKey',
      'api-keys:DeleteApiKey',
      'api-keys:GetApiKey',
      'api-keys:ListApiKeys',
      'api-keys:UpdateApiKey',
    ],
  },
  workflow: {
    own: [
      'workflows:CreateWorkflow',
      'workflows:DeleteWorkflow',
      'workflows:GetWorkflow',
      'workflows:GetWorkflowMigration',
      'workflows:GetWorkflowVersion',
      'workflows:ListWorkflowVersions',
      'workflows:ListWorkflows',
      'workflows:MigrateWorkflowTasks',
      'workflows:RestoreWorkflowVersion',
      'workflows:UpdateWorkflow',
    ],
    children: [
      'tasks:CreateTask',
      'tasks:DeleteTask',
      'tasks:GetTask',
      'tasks:ListTasks',
      'tasks:MigrateTask',
      'tasks:PauseTask',
      'tasks:ResumeTask',
      'tasks:SetTaskHold',
      'tasks:SetTaskPriority',
      'tasks:TransitionTask',
      'tasks:UpdateTask',
      'tasks:UpdateTaskDependencies',
      'tasks:UpdateTaskLinks',
    ],
  },
};

/** Project types whose type alone is the only name: never an item. */
export const TYPE_ONLY = new Set([
  'activity',
  'embedding',
  'iam_token',
  'iam_principal',
  'actor_sign_in_code',
  'usage',
]);

/** Types an accepted share reaches across projects. */
export const SHAREABLE_TYPES = new Set(['tool', 'agent', 'ai_provider']);

/** Project types the colon form named, the expansion of a type glob. */
export const OLD_PROJECT_TYPES = [
  'activity',
  'actor',
  'agent',
  'aiProvider',
  'apiKey',
  'approval',
  'audit',
  'chain',
  'chat',
  'collection',
  'collection_item',
  'conversation',
  'dataset',
  'decider',
  'decision',
  'document',
  'embedding',
  'eval',
  'exception',
  'file',
  'formation',
  'generation',
  'guardrail',
  'iam_principal',
  'iam_token',
  'ingestionRule',
  'memory',
  'memory_store',
  'metadata_schema',
  'model_route',
  'oauth_client',
  'oauth_connection',
  'orchestration',
  'playbook',
  'playbook_case',
  'policy',
  'quota',
  'secret',
  'session',
  'share',
  'task',
  'tool',
  'trace',
  'trigger',
  'triggerFiring',
  'usage',
  'webhook',
  'workflow',
];

/** Project-group types gone from the registry. */
export const REMOVED_GROUP_TYPES = new Set(['balance']);

export const TYPE = /^[a-z][a-z0-9_]*$/;
export const ID_PATTERN = /^[A-Za-z0-9._:@*?-]+$/;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;

/**
 * What the migration asks the database: a child's parent id, a resource's
 * owning project, a share's publisher. `null` when no row holds the id.
 */
export type SrnLookups = {
  parentOf: (args: {
    type: string;
    project: string;
    id: string;
  }) => string | null;
  ownerOf: (args: { type: string; id: string }) => string | null;
};

/** One pattern's rewrite. */
export type PatternRewrite =
  | {
      kind: 'patterns';
      patterns: string[];
      /** A path pattern, valid only on this leaf type (`iam:ResourceType`). */
      leafType?: string;
      /** Set when the rewrite is not exact: what was widened or narrowed. */
      lossy?: string;
    }
  /** The pattern names a type no longer placed: its statement goes. */
  | { kind: 'unknown_type'; reason: string }
  | { kind: 'invalid'; reason: string };

export type Effect = 'Allow' | 'Deny';

/** The colon form's one-string glob, as it matched. */
export const oldGlobMatches = (pattern: string, value: string): boolean => {
  if (pattern === '*' || pattern === value) return true;
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${source}$`).test(value);
};

export const isGlob = (value: string): boolean => {
  return value.includes('*') || value.includes('?');
};

/** A path segment pattern, percent-encoded but for its `*` and `?`. */
const encodeSegmentPattern = (raw: string): string => {
  let out = '';
  for (const char of raw) {
    if (UNRESERVED.test(char) || char === '*' || char === '?') {
      out += char;
      continue;
    }
    for (const byte of new TextEncoder().encode(char)) {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
};

/** A `?` or `*` beside a multi-byte character reads one encoded byte now. */
const globUnitChanges = (raw: string): boolean => {
  return /[*?][\u0080-\u{10FFFF}]|[\u0080-\u{10FFFF}][*?]/u.test(raw);
};

export const lossyNote = (
  current: string | undefined,
  next: string | undefined
): string | undefined => {
  if (!next) return current;
  return current ? `${current}; ${next}` : next;
};

/** `/a/b*`: its alias pattern; a `*` that crossed a `/` is widened or narrowed. */
export const pathPattern = (args: {
  project: string;
  path: string;
  effect: Effect;
}): { pattern: string | null; lossy?: string } => {
  const segments = args.path.split('/').filter((segment) => {
    return segment !== '';
  });
  if (segments.length === 0) return { pattern: null };
  let lossy: string | undefined;
  const kept: string[] = [];
  for (const [index, segment] of segments.entries()) {
    if (segment === '.' || segment === '..') return { pattern: null };
    if (globUnitChanges(segment)) {
      lossy = lossyNote(
        lossy,
        `a glob beside a multi-byte character in '${segment}' reads one encoded byte`
      );
    }
    const last = index === segments.length - 1;
    const star = segment.indexOf('*');
    // A trailing `*` on the last segment reaches what the old `*` reached:
    // the name and, by ancestry, everything under it.
    const crosses = star !== -1 && !(last && star === segment.length - 1);
    if (!crosses) {
      kept.push(encodeSegmentPattern(segment));
      continue;
    }
    if (args.effect === 'Deny') {
      kept.push(encodeSegmentPattern(segment.slice(0, star + 1)));
      lossy = lossyNote(
        lossy,
        `'*' in '${segment}' crossed '/': widened to '${segment.slice(0, star + 1)}' and below`
      );
      break;
    }
    kept.push(encodeSegmentPattern(segment));
    lossy = lossyNote(
      lossy,
      `'*' in '${segment}' crossed '/': narrowed to one segment`
    );
  }
  return {
    pattern: `srn:project/${args.project}/path/${kept.join('/')}`,
    lossy,
  };
};
