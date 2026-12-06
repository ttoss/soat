/**
 * The vocabulary every outbound tool call shares, whatever protocol it speaks.
 *
 * Its own leaf module so `agentToolResolverMcp.ts` and
 * `agentToolResolverExternalTools.ts` — the `mcp` and `builtin` halves of
 * external tool calling — can each import it without importing each other.
 */

/** How long an outbound tool call may take before it is abandoned. */
export const toolCallTimeoutMs = (): number => {
  return process.env.NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS
    ? parseInt(process.env.NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS, 10)
    : 300_000;
};

/** {@link toolCallTimeoutMs} as read when the process starts. */
export const NATURALI_ENGINE_TOOL_CALL_TIMEOUT_MS = toolCallTimeoutMs();

export type LogToolCallingError = (args: {
  toolName: string;
  toolType: 'http' | 'mcp' | 'builtin' | 'client';
  // As authored: a resolved URL carries the call's arguments.
  url?: string;
  method?: string;
  error: unknown;
}) => void;
