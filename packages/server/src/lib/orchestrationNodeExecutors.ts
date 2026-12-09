import createDebug from 'debug';

import { DomainError } from '../errors';
import { emitActivityEntry } from './activity';
import { servedMemoryOwner } from './actorOwnership';
import { createGeneration } from './agentGeneration';
import type { EmbeddingBilling } from './embedding';
import { applyInputMapping, evaluateLogic } from './jsonLogicMapping';
import { searchKnowledge } from './knowledge';
import { loggableError } from './loggableError';
import { parseDuration } from './orchestrationDuration';
import { assertSafeMappingPath } from './orchestrationMappingPath';
import { requireNodeField } from './orchestrationNodeFields';
import type { NodeExecutionResult } from './orchestrationNodeTypes';
import type { OrchestrationNode } from './orchestrations';
import type { ToolNodeGateResult } from './orchestrationToolGuardrail';
import { runToolNodeGate } from './orchestrationToolGuardrail';
import { stripMarkdownJsonFence } from './outputSchema';
import { isPlainObject } from './plainObject';
import { isStringRecord } from './tags';
import { callTool } from './tools';
import type { WorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:orchestrations');

/**
 * Writes `value` at a dotted `path` inside `target`, building nested objects:
 * JSON-Logic's `var` descends dot-paths, so a flat `target["a.b"]` key reads
 * back as null. Descends own properties only, so no write reaches a prototype.
 */
export const writeAtDottedPath = (args: {
  target: Record<string, unknown>;
  path: string;
  value: unknown;
}): void => {
  assertSafeMappingPath({ path: args.path, field: 'mapping' });
  const segments = args.path.split('.');
  let cursor = args.target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i] as string;
    const next = Object.hasOwn(cursor, segment) ? cursor[segment] : undefined;
    if (next === null || typeof next !== 'object' || Array.isArray(next)) {
      cursor[segment] = {};
    }
    cursor = cursor[segment] as Record<string, unknown>;
  }
  cursor[segments[segments.length - 1] as string] = args.value;
};

const writeToState = (
  path: string,
  value: unknown,
  state: Record<string, unknown>
): void => {
  const normalizedPath = path.startsWith('state.') ? path : `state.${path}`;
  writeAtDottedPath({
    target: state,
    path: normalizedPath.slice('state.'.length),
    value,
  });
};

// Orchestration nodes and pipeline tools share the evaluator in
// `./jsonLogicMapping`; re-exported for this module's importers.
export { applyInputMapping };

/**
 * Projects a completed node's artifact into run state: each key of
 * `stateMapping` is a state write path, and each value is JSON Logic
 * evaluated against `{ output: artifact, state }` — e.g.
 * `{ "summary": { "var": "output.content" } }` writes the artifact's
 * `content` field to `state.summary`. One evaluator, one mental model, shared
 * with `input_mapping`/`transform`/`condition` (only the context differs).
 */
export const applyStateMapping = (
  stateMapping: Record<string, unknown> | undefined,
  artifact: Record<string, unknown>,
  state: Record<string, unknown>
): void => {
  if (!stateMapping) return;
  const context = { output: artifact, state };
  for (const [statePath, expr] of Object.entries(stateMapping)) {
    // The evaluator returns references, so `{ "var": "state" }` resolves to
    // the live object — writing it back uncloned nests state inside itself and
    // crashes serialization at the next checkpoint.
    writeToState(
      statePath,
      structuredClone(evaluateLogic(expr, context)),
      state
    );
  }
};

/**
 * Fallback for when the AI SDK's own structured output is unavailable: parses
 * `content` itself, stripping a markdown code fence first — the shape a model
 * commonly wraps JSON in even when told to return it bare, which a plain
 * `JSON.parse` rejects outright. A parse failure is logged and read as `null`,
 * so a run never fails on account of the model's prose not being JSON.
 */
const parseAgentOutputContent = (
  content: string
): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(stripMarkdownJsonFence(content));
    if (isPlainObject(parsed)) return parsed;
    log(
      'parseAgentOutput: output_schema configured but parsed content was not a JSON object (got %s)',
      typeof parsed
    );
  } catch (error) {
    log(
      'parseAgentOutput: output_schema configured but content did not parse as JSON: %o',
      loggableError(error)
    );
  }
  return null;
};

/**
 * Builds an `agent` node's artifact, which always has the same two keys:
 * `content` is the model's text response and `object` the parsed value when a
 * schema applied, `null` otherwise. One shape means one `state_mapping` reads
 * a node whether or not a schema is in play, and `output.content` never stops
 * resolving because a schema was added.
 *
 * `generation.output.object` is preferred wherever it exists: whichever schema
 * asked for it — the agent's own or the node's — `buildStructuredOutput`
 * already parsed and validated it at generation time. Only a node that
 * declares a schema and got no object back (a provider/model that ignores
 * structured-output mode) re-reads the text through
 * {@link parseAgentOutputContent}; a node that declares none never does, since
 * prose that happens to be JSON is not an answer anyone asked for.
 */
const parseAgentOutput = (
  output: { content: unknown; object?: unknown } | undefined,
  outputSchema: object | undefined
): Record<string, unknown> => {
  const content = output?.content ?? null;

  if (isPlainObject(output?.object)) {
    return { content, object: output.object };
  }

  if (!outputSchema || typeof content !== 'string') {
    return { content, object: null };
  }

  return { content, object: parseAgentOutputContent(content) };
};

export const executeAgentNode = async (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
  projectIds: number[];
  // The run's project, where the node's turn runs and is recorded.
  projectId: number;
  traceId: string | null;
  authority: WorkAuthority | null;
  // Stamped onto the generation's usage event so spend rolls up per run, per
  // node and per trigger.
  runPublicId?: string;
  triggerId?: string;
  // The node execution row stores no generation id, so this is what tells a
  // retried node's generations apart without guessing from timestamps.
  nodeAttempt?: number;
  // The run's `tool_context`, forwarded to this generation so the agent's
  // `http`/`mcp`/`builtin` tool calls carry the caller's context headers.
  toolContext?: Record<string, string>;
}): Promise<NodeExecutionResult> => {
  const {
    node,
    state,
    projectIds,
    traceId,
    authority,
    runPublicId,
    triggerId,
    nodeAttempt,
    toolContext,
  } = args;
  const agentId = requireNodeField(node, 'agentId');

  const inputs = applyInputMapping(node.inputMapping, state);
  const contextLines = Object.entries(inputs)
    .map(([k, v]) => {
      return `${k}: ${JSON.stringify(v)}`;
    })
    .join('\n');
  const messages: Array<{ role: string; content: string }> = [
    { role: 'user', content: contextLines || '(no input)' },
  ];

  const result = await createGeneration({
    projectIds,
    runProjectId: args.projectId,
    agentId,
    messages,
    parentTraceId: traceId,
    authority,
    orchestrationRunId: runPublicId,
    nodeId: node.id,
    nodeAttempt,
    triggerId,
    toolContext,
  });

  if (result instanceof ReadableStream) {
    throw new DomainError(
      'ORCHESTRATION_NODE_FAILED',
      `Agent node '${node.id}' returned a streaming response, which is not supported in orchestrations.`
    );
  }

  const artifact = parseAgentOutput(result.output, node.outputSchema);
  return { kind: 'artifact', artifact, traceId: result.traceId };
};

export const executeToolNode = async (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
  // The run's own project id — scopes guardrail collection, the call itself and
  // its activity entry to the run's project.
  projectId: number;
  authority: WorkAuthority | null;
  // Run-scoped idempotency key, forwarded to the HTTP tool executor as the
  // `Idempotency-Key` request header (D7).
  idempotencyKey?: string;
  // The run's public id — threaded into the guardrail evaluation identity so a
  // guard can read `runtime.orchestrations.*`.
  orchestrationRunId?: string | null;
  // The arguments a human approved. Their presence bypasses the guardrail gate
  // and input mapping — the call was already adjudicated, and re-evaluating
  // would re-route to approval and loop forever.
  approvedArguments?: Record<string, unknown> | null;
  // The run's `tool_context`, forwarded to the tool call so a `{{context:}}`
  // header or preset on the tool resolves from the run's own bag — the same
  // reach an `agent` node's generation already has.
  toolContext?: Record<string, string>;
  abortSignal?: AbortSignal;
}): Promise<NodeExecutionResult> => {
  const { node, state, authority, idempotencyKey, toolContext } = args;
  const toolId = requireNodeField(node, 'toolId');

  const inputs =
    args.approvedArguments ?? applyInputMapping(node.inputMapping, state);

  // Classify at project + tool scope and enact the strictest decision before
  // dispatch. Skipped on an approved re-dispatch, already adjudicated.
  const gated: ToolNodeGateResult =
    args.approvedArguments != null
      ? { kind: 'execute', input: inputs, guardrailIds: [] }
      : await runToolNodeGate({
          node,
          inputs,
          projectId: args.projectId,
          authority,
          orchestrationRunId: args.orchestrationRunId,
        });
  if (gated.kind === 'result') return gated.result;

  const result = await callTool({
    // `runToolNodeGate` adjudicated this node's call before dispatch.
    guardrails: 'already-adjudicated',
    projectId: args.projectId,
    reach: 'shares',
    id: toolId,
    action: node.operationId,
    input: gated.input,
    authority,
    idempotencyKey,
    toolContext,
    abortSignal: args.abortSignal,
    attribution: {
      orchestrationRunId: args.orchestrationRunId,
      nodeId: node.id,
      guardrailIds: gated.guardrailIds,
    },
  });

  const artifact: Record<string, unknown> =
    typeof result === 'object' && result !== null
      ? (result as Record<string, unknown>)
      : { result };

  // The run-scoped call site: a tool node runs in no generation, so no
  // generation instrumentation records it. Fire-and-forget.
  void emitActivityEntry({
    projectId: args.projectId,
    kind: 'action_executed',
    summary: `Tool '${toolId}' executed by node '${node.id}'`,
    detail: { nodeId: node.id, action: node.operationId },
    orchestrationRunId: args.orchestrationRunId,
    refId: toolId,
  });

  return { kind: 'artifact', artifact };
};

export const executeTransformNode = (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
}): NodeExecutionResult => {
  const { node, state } = args;
  const result = evaluateLogic(requireNodeField(node, 'expression'), state);
  return { kind: 'artifact', artifact: { result } };
};

export const executeKnowledgeNode = async (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
  projectIds: number[];
  /** The run's own project — what the query embedding is billed to. */
  embeddingBilling: EmbeddingBilling;
  /** The actor the run serves, if any. */
  actorId: string | null;
}): Promise<NodeExecutionResult> => {
  const { node, state, projectIds } = args;
  const inputs = applyInputMapping(node.inputMapping, state);

  const results = await searchKnowledge({
    projectIds,
    embeddingBilling: args.embeddingBilling,
    query: typeof inputs['query'] === 'string' ? inputs['query'] : undefined,
    memoryStoreIds: Array.isArray(inputs['memoryStoreIds'])
      ? (inputs['memoryStoreIds'] as string[])
      : undefined,
    tags: isStringRecord(inputs['tags']) ? inputs['tags'] : undefined,
    owner: servedMemoryOwner(args.actorId),
  });

  return { kind: 'artifact', artifact: { results } };
};

export const executeConditionNode = (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
}): NodeExecutionResult => {
  const { node, state } = args;
  const label = String(
    evaluateLogic(requireNodeField(node, 'expression'), state)
  );
  return { kind: 'condition', label };
};

export const executeHumanNode = (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
}): NodeExecutionResult => {
  const { node, state } = args;
  const context = applyInputMapping(node.inputMapping, state);
  return {
    kind: 'requires_action',
    type: 'human_input',
    nodeId: node.id,
    prompt: node.prompt ?? 'Human input required.',
    context,
    options: node.options,
  };
};

export const executeDelayNode = (args: {
  node: OrchestrationNode;
}): NodeExecutionResult => {
  const { node } = args;
  const duration = requireNodeField(node, 'duration');
  const ms = parseDuration(duration);
  const artifact = { waited: duration };
  // A zero-length delay completes immediately; anything longer is offloaded to
  // the scheduler as a durable wait rather than blocking the run loop.
  if (ms <= 0) {
    return { kind: 'artifact', artifact };
  }
  return {
    kind: 'wait',
    nodeId: node.id,
    resumeInMs: ms,
    resume: { kind: 'delay', artifact },
  };
};
