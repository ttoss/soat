import type { ValidationProblem } from './validationProblems';

/**
 * What a tool call found started with no recorded result does: `redeliver`
 * makes it again under the same idempotency key, `unknown` never makes it
 * again and routes the outcome as unknown. One vocabulary for a task's
 * `on_enter.dispatch` and an orchestration `tool` node.
 */
export const ON_INTERRUPTED_MODES = ['redeliver', 'unknown'] as const;

export type OnInterrupted = (typeof ON_INTERRUPTED_MODES)[number];

export const settlesUnknown = (
  value: OnInterrupted | null | undefined
): boolean => {
  return value === 'unknown';
};

/**
 * Every problem with an `on_interrupted` declaration. Only a tool call takes
 * one, and `unknown` refuses `retry`, since a retry makes the call again.
 */
export const onInterruptedProblems = (args: {
  value: unknown;
  path: string;
  subject: string;
  isToolCall: boolean;
  retryPath: string | null;
}): ValidationProblem[] => {
  if (args.value === undefined || args.value === null) return [];
  if (
    !ON_INTERRUPTED_MODES.some((mode) => {
      return mode === args.value;
    })
  ) {
    return [
      {
        code: 'INVALID_VALUE',
        path: args.path,
        message: `${args.subject} has on_interrupted '${String(args.value)}'; expected one of ${ON_INTERRUPTED_MODES.join(', ')}.`,
      },
    ];
  }
  if (!args.isToolCall) {
    return [
      {
        code: 'FIELD_NOT_ALLOWED',
        path: args.path,
        message: `${args.subject} declares on_interrupted, which only a tool call takes.`,
      },
    ];
  }
  if (args.value === 'unknown' && args.retryPath !== null) {
    return [
      {
        code: 'FIELD_NOT_ALLOWED',
        path: args.retryPath,
        message: `${args.subject} declares retry with on_interrupted 'unknown': a retry makes the call again.`,
      },
    ];
  }
  return [];
};
