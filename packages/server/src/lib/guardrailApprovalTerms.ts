import { DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS } from './agentToolApproval';
import type { CollectedGuardrail } from './guardrailCollection';
import type { GuardrailEvaluationResult } from './guardrailEvaluation';

export type GuardrailApprovalTerms = {
  expiresInSeconds: number;
};

/**
 * The terms of the approval one call files, over every guardrail that routed
 * it to approval: the shortest window (a guardrail without `expires_in` holds
 * the default).
 */
export const routedApprovalTerms = (args: {
  guardrails: CollectedGuardrail[];
  results: GuardrailEvaluationResult[];
}): GuardrailApprovalTerms => {
  const routing = args.results
    .filter((result) => {
      return result.decision === 'route_to_approval';
    })
    .map((result) => {
      return args.guardrails.find((collected) => {
        return collected.guardrailId === result.guardrailId;
      })?.document;
    });
  const windows = routing.map((document) => {
    const expiresIn = document?.expires_in;
    return typeof expiresIn === 'number'
      ? expiresIn
      : DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS;
  });
  return {
    expiresInSeconds:
      windows.length > 0
        ? Math.min(...windows)
        : DEFAULT_TOOL_APPROVAL_EXPIRES_IN_SECONDS,
  };
};
