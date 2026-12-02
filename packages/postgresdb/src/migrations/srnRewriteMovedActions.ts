/**
 * The actions the hierarchical SRN rewrite follows from a parent onto a child,
 * and the split evaluations actions it reads them by. No imports, so the
 * harness loads it as it stands.
 */

/** Each evaluations action and the actions split from it, which reach part of its routes. */
export const EVALUATION_ACTION_SPLIT: Readonly<
  Record<string, readonly string[]>
> = {
  GetEval: ['GetEvalRun'],
  ListEvals: ['ListEvalRuns', 'ListEvalResults'],
  CreateEval: ['UpdateEval'],
  CreateDataset: [
    'UpdateDataset',
    'CreateDatasetItem',
    'UpdateDatasetItem',
    'DeleteDatasetItem',
  ],
  ListDatasets: ['ListDatasetItems'],
};

/**
 * Actions checked on a child's type after the migration, whose routes were
 * checked on the parent's name alone before it (a split action through the
 * action it was split from): a statement conditioned on the parent's
 * `iam:ResourceType` matched them there.
 */
export const CHILD_TYPE_ACTIONS: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  dataset: {
    dataset_item: [
      'evaluations:CreateDatasetItem',
      'evaluations:DeleteDatasetItem',
      'evaluations:ListDatasetItems',
      'evaluations:UpdateDatasetItem',
    ],
  },
  eval: {
    eval_run: [
      'evaluations:CancelEvalRun',
      'evaluations:GetEvalRun',
      'evaluations:LabelEvalResult',
      'evaluations:ListEvalResults',
      'evaluations:ListEvalRuns',
    ],
  },
  memory_store: {
    memory: [
      'memories:DeleteMemory',
      'memories:GetMemory',
      'memories:ListMemoryAssertions',
      'memories:RetractMemory',
      'memories:UpdateMemory',
    ],
    memory_rule: [
      'memories:DeleteMemoryRule',
      'memories:GetMemoryRule',
      'memories:ListMemoryRules',
      'memories:UpdateMemoryRule',
    ],
  },
  orchestration: {
    orchestration_run: [
      'orchestrations:CancelRun',
      'orchestrations:GetRun',
      'orchestrations:ListRuns',
      'orchestrations:PauseRun',
      'orchestrations:ResumeRun',
      'orchestrations:SubmitHumanInput',
    ],
  },
  playbook: { playbook_case: ['playbooks:CreatePlaybookCase'] },
  trigger: { trigger_firing: ['triggers:ListTriggerFirings'] },
};
