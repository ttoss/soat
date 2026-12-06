import type { ToolDefinition } from './naturaliEngineTools';
import { isStringRecord } from './stringBag';
import { filterToolContext, withoutReservedPrefixKeys } from './toolContext';
import { overlayToolContext } from './toolContextLayer';

/**
 * What goes into the request body of a naturali engine action a `builtin` tool invokes: the
 * operation's own body plus the ambient fields the action's schema declares it
 * accepts. Pure body assembly, with no outbound I/O of its own.
 */

// A `builtin` action propagates the bag to whatever it starts, so the allowlist
// applies here too — unfiltered, it would be advisory on the one path that
// carries context furthest. Reserved-prefix keys stay behind: the started work
// holds the token's layer on its authority, and a write refuses them.
// The propagated bag is stamped per key over the action's own `tool_context`
// argument; one that is not a bag of strings is left for the route to refuse.
const withToolContext = (args: {
  body: Record<string, unknown>;
  toolContext?: Record<string, string>;
  contextKeys?: string[] | null;
  acceptedBodyFields: string[];
}) => {
  if (!args.acceptedBodyFields.includes('tool_context')) return args.body;
  const propagated = filterToolContext({
    toolContext:
      args.toolContext && withoutReservedPrefixKeys(args.toolContext),
    contextKeys: args.contextKeys,
  });
  if (!propagated || Object.keys(propagated).length === 0) return args.body;
  const own = args.body.tool_context ?? {};
  if (!isStringRecord(own)) return args.body;
  return {
    ...args.body,
    tool_context: overlayToolContext({ under: own, over: propagated }),
  };
};

const withTraceIds = (args: {
  body: Record<string, unknown>;
  traceId?: string;
  rootTraceId?: string | null;
  acceptedBodyFields: string[];
}) => {
  const acceptsTrace =
    args.acceptedBodyFields.includes('parent_trace_id') &&
    args.acceptedBodyFields.includes('root_trace_id');
  if (!args.traceId || !acceptsTrace) return args.body;
  return {
    ...args.body,
    parent_trace_id: args.traceId,
    root_trace_id: args.rootTraceId ?? args.traceId,
  };
};

const withMaxCallDepth = (args: {
  body: Record<string, unknown>;
  remainingDepth?: number;
  acceptedBodyFields: string[];
}) => {
  if (
    args.remainingDepth === undefined ||
    !args.acceptedBodyFields.includes('max_call_depth')
  ) {
    return args.body;
  }
  return {
    ...args.body,
    max_call_depth: Math.max(0, args.remainingDepth - 1),
  };
};

/**
 * Assembles the request body a naturali engine action is called with: the operation's own
 * body, plus the ambient fields the action's schema declares it accepts —
 * `tool_context`, the trace lineage, and the remaining call depth. Exported for
 * direct testing: which fields get injected into which action is a per-action
 * rule with a large input space, and the schema check that enforces it is
 * invisible from the outside once the body has been sent.
 */
export const buildNaturaliEngineRequestBody = (args: {
  def: ToolDefinition;
  rawArgs: Record<string, unknown>;
  toolContext?: Record<string, string>;
  contextKeys?: string[] | null;
  traceId?: string;
  rootTraceId?: string | null;
  remainingDepth?: number;
}) => {
  const naturaliEngineBody = args.def.body
    ? args.def.body(args.rawArgs)
    : undefined;
  if (!naturaliEngineBody) return naturaliEngineBody;

  const acceptedBodyFields = args.def.acceptedBodyFields;
  const withContext = withToolContext({
    body: naturaliEngineBody,
    toolContext: args.toolContext,
    contextKeys: args.contextKeys,
    acceptedBodyFields,
  });
  const withTrace = withTraceIds({
    body: withContext,
    traceId: args.traceId,
    rootTraceId: args.rootTraceId,
    acceptedBodyFields,
  });
  return withMaxCallDepth({
    body: withTrace,
    remainingDepth: args.remainingDepth,
    acceptedBodyFields,
  });
};
