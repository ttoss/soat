import type { ValidationProblem } from './validationProblems';
import {
  FIRE_ON_MOMENTS,
  type FireOnMoment,
  type WorkflowTransition,
} from './workflowsTypes';

const isFireOnMoment = (value: unknown): value is FireOnMoment => {
  return FIRE_ON_MOMENTS.some((moment) => {
    return moment === value;
  });
};

/**
 * A `fire_on` transition is fired by the engine, so it cannot wait on an
 * approval, and at most one per moment may leave a state: the engine has no
 * caller to choose between two.
 */
export const fireOnProblems = (
  transitions: WorkflowTransition[]
): ValidationProblem[] => {
  const problems: ValidationProblem[] = [];
  const claimed = new Map<string, string>();
  for (const [index, t] of transitions.entries()) {
    if (t.fireOn == null) continue;
    const path = `transitions[${index}].fire_on`;
    if (!isFireOnMoment(t.fireOn)) {
      problems.push({
        code: 'INVALID_VALUE',
        path,
        message: `Transition '${t.name}' fire_on must be one of ${FIRE_ON_MOMENTS.map(
          (m) => {
            return `'${m}'`;
          }
        ).join(', ')}.`,
      });
      continue;
    }
    if (t.requiresApproval === true) {
      problems.push({
        code: 'FIELD_NOT_ALLOWED',
        path,
        message: `Transition '${t.name}' cannot declare fire_on with requires_approval: the engine fires it.`,
      });
    }
    for (const from of Array.isArray(t.from) ? t.from : []) {
      const key = `${t.fireOn}\u0000${from}`;
      const other = claimed.get(key);
      if (other !== undefined) {
        problems.push({
          code: 'AMBIGUOUS_FIRE_ON',
          path,
          message: `Transitions '${other}' and '${t.name}' both fire_on '${t.fireOn}' from state '${from}'.`,
        });
      } else {
        claimed.set(key, t.name);
      }
    }
  }
  return problems;
};
