import { onInterruptedProblems } from './dispatchInterruption';
import type { ValidationProblem } from './validationProblems';
import type { WorkflowState } from './workflowsTypes';

/**
 * Every problem with a state's `dispatch.on_interrupted` and `on_unknown`.
 * `on_unknown` fires only for a dispatch that settles unknown, so it needs
 * `on_interrupted: unknown`, and names a declared transition.
 */
export const interruptionProblems = (args: {
  state: WorkflowState;
  path: string;
  transitionNames: Set<string>;
}): ValidationProblem[] => {
  const { state, path } = args;
  const onEnter = state.onEnter;
  if (!onEnter || typeof onEnter.dispatch !== 'object' || !onEnter.dispatch) {
    return [];
  }
  const dispatch = onEnter.dispatch;
  const problems = onInterruptedProblems({
    value: dispatch.onInterrupted,
    path: `${path}.dispatch.on_interrupted`,
    subject: `State '${state.name}' dispatch`,
    isToolCall: dispatch.kind === 'tool',
    retryPath: onEnter.retry == null ? null : `${path}.retry`,
  });
  if (onEnter.onUnknown == null) return problems;
  if (dispatch.onInterrupted !== 'unknown') {
    problems.push({
      code: 'FIELD_NOT_ALLOWED',
      path: `${path}.on_unknown`,
      message: `State '${state.name}' declares on_unknown without dispatch on_interrupted 'unknown'.`,
    });
  } else if (!args.transitionNames.has(onEnter.onUnknown)) {
    problems.push({
      code: 'UNKNOWN_TRANSITION',
      path: `${path}.on_unknown`,
      message: `State '${state.name}' on_unknown references unknown transition '${onEnter.onUnknown}'.`,
    });
  }
  return problems;
};
