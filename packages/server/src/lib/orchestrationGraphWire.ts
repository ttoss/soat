import { DomainError } from '../errors';
import { assertSafeMappingPath } from './orchestrationMappingPath';
import type {
  NodeRetryPolicy,
  OrchestrationEdge,
  OrchestrationNode,
  RetryBackoffStrategy,
} from './orchestrations';
import { isPlainObject } from './plainObject';

/**
 * The boundary between the snake_case orchestration graph on the wire and the
 * camelCase `OrchestrationNode` / `OrchestrationEdge` the engine reads.
 *
 * A graph is author-authored data persisted as JSON, so two things hold. The
 * internal type stays camelCase — 22 modules read `node.toolId` and every
 * stored orchestration has camelCase node JSON, so flipping it would need a
 * data migration while mapping here needs none. And every value is copied as a
 * value: `expression`, `arguments`, `input_mapping`, `output_schema` and the
 * rest are JSON Logic or caller-owned payloads whose inner keys must round-trip
 * byte-for-byte, so nothing here recurses into one — which makes a rewritten
 * inner key unrepresentable rather than merely avoided.
 *
 * Both directions are explicit field lists, so a field added to the spec but
 * forgotten here fails `strictFields` instead of being silently dropped.
 */

/** Drops keys whose value is `undefined` so a node round-trips without gaining them. */
const compact = <T extends Record<string, unknown>>(value: T): Partial<T> => {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => {
      return v !== undefined;
    })
  ) as Partial<T>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

// ── retry ────────────────────────────────────────────────────────────────

const parseRetry = (value: unknown): NodeRetryPolicy | undefined => {
  if (!isRecord(value)) return undefined;

  const backoff = isRecord(value.backoff) ? value.backoff : undefined;

  return compact({
    maxAttempts: value.max_attempts as number | undefined,
    backoff: backoff
      ? compact({
          strategy: backoff.strategy as RetryBackoffStrategy | undefined,
          delayMs: backoff.delay_ms as number | undefined,
          maxDelayMs: backoff.max_delay_ms as number | undefined,
        })
      : undefined,
  }) as NodeRetryPolicy;
};

const mapRetry = (retry: NodeRetryPolicy | undefined) => {
  if (!retry) return undefined;

  return compact({
    max_attempts: retry.maxAttempts,
    backoff: retry.backoff
      ? compact({
          strategy: retry.backoff.strategy,
          delay_ms: retry.backoff.delayMs,
          max_delay_ms: retry.backoff.maxDelayMs,
        })
      : undefined,
  });
};

// ── nodes ────────────────────────────────────────────────────────────────

/** Wire node -> engine node. Unknown keys are dropped; `strictFields` has already rejected them. */
export const parseOrchestrationNode = (raw: unknown): OrchestrationNode => {
  const node = isRecord(raw) ? raw : {};

  return compact({
    id: node.id,
    type: node.type,
    agentId: node.agent_id,
    toolId: node.tool_id,
    operationId: node.operation_id,
    expression: node.expression,
    prompt: node.prompt,
    options: node.options,
    arguments: node.arguments,
    expiresIn: node.expires_in,
    resolverKinds: node.resolver_kinds,
    instructions: node.instructions,
    reasoning: node.reasoning,
    evidence: node.evidence,
    predictedImpact: node.predicted_impact,
    collection: node.collection,
    itemVariable: node.item_variable,
    parallelism: node.parallelism,
    onItemError: node.on_item_error,
    contextKeys: node.context_keys,
    itemToolContext: node.item_tool_context,
    exitCondition: node.exit_condition,
    interval: node.interval,
    failOnTimeout: node.fail_on_timeout,
    duration: node.duration,
    mode: node.mode,
    eventType: node.event_type,
    orchestrationId: node.orchestration_id,
    maxIterations: node.max_iterations,
    inputMapping: node.input_mapping,
    stateMapping: node.state_mapping,
    outputSchema: node.output_schema,
    retry: parseRetry(node.retry),
    onInterrupted: node.on_interrupted,
  }) as OrchestrationNode;
};

/** Engine node -> wire node, matching `OrchestrationNode` in the spec. */
export const mapOrchestrationNode = (node: OrchestrationNode) => {
  return compact({
    id: node.id,
    type: node.type,
    agent_id: node.agentId,
    tool_id: node.toolId,
    operation_id: node.operationId,
    expression: node.expression,
    prompt: node.prompt,
    options: node.options,
    arguments: node.arguments,
    expires_in: node.expiresIn,
    resolver_kinds: node.resolverKinds,
    instructions: node.instructions,
    reasoning: node.reasoning,
    evidence: node.evidence,
    predicted_impact: node.predictedImpact,
    collection: node.collection,
    item_variable: node.itemVariable,
    parallelism: node.parallelism,
    on_item_error: node.onItemError,
    context_keys: node.contextKeys,
    item_tool_context: node.itemToolContext,
    exit_condition: node.exitCondition,
    interval: node.interval,
    fail_on_timeout: node.failOnTimeout,
    duration: node.duration,
    mode: node.mode,
    event_type: node.eventType,
    orchestration_id: node.orchestrationId,
    max_iterations: node.maxIterations,
    input_mapping: node.inputMapping,
    state_mapping: node.stateMapping,
    output_schema: node.outputSchema,
    retry: mapRetry(node.retry),
    on_interrupted: node.onInterrupted,
  });
};

// ── edges ────────────────────────────────────────────────────────────────

export const parseOrchestrationEdge = (raw: unknown): OrchestrationEdge => {
  const edge = isRecord(raw) ? raw : {};

  return compact({
    from: edge.from,
    to: edge.to,
    condition: edge.condition,
    activationGroup: edge.activation_group,
    activationCondition: edge.activation_condition,
  }) as OrchestrationEdge;
};

export const mapOrchestrationEdge = (edge: OrchestrationEdge) => {
  return compact({
    from: edge.from,
    to: edge.to,
    condition: edge.condition,
    activation_group: edge.activationGroup,
    activation_condition: edge.activationCondition,
  });
};

// ── graph helpers ────────────────────────────────────────────────────────

/** `undefined` in, `undefined` out — so a PATCH that omits `nodes` leaves them alone. */
export const parseOrchestrationNodes = (
  raw: unknown
): OrchestrationNode[] | undefined => {
  return Array.isArray(raw) ? raw.map(parseOrchestrationNode) : undefined;
};

export const parseOrchestrationEdges = (
  raw: unknown
): OrchestrationEdge[] | undefined => {
  return Array.isArray(raw) ? raw.map(parseOrchestrationEdge) : undefined;
};

export const parseOrchestrationGraph = (args: {
  nodes: unknown;
  edges: unknown;
}): { nodes: OrchestrationNode[]; edges: OrchestrationEdge[] } => {
  return {
    nodes: parseOrchestrationNodes(args.nodes) ?? [],
    edges: parseOrchestrationEdges(args.edges) ?? [],
  };
};

export const mapOrchestrationGraph = (args: {
  nodes: OrchestrationNode[];
  edges: OrchestrationEdge[];
}) => {
  return {
    nodes: args.nodes.map(mapOrchestrationNode),
    edges: args.edges.map(mapOrchestrationEdge),
  };
};

/**
 * An orchestration's `output_mapping` as sent: absent leaves it untouched,
 * `null` clears it, and anything but a keyed object is refused — each key is
 * an output field.
 */
export const parseOutputMapping = (
  raw: unknown
): Record<string, unknown> | null | undefined => {
  if (raw === undefined || raw === null) return raw;
  if (isPlainObject(raw)) {
    for (const path of Object.keys(raw)) {
      assertSafeMappingPath({ path, field: 'output_mapping' });
    }
    return raw;
  }
  throw new DomainError(
    'VALIDATION_FAILED',
    'output_mapping must be an object mapping output fields to JSON Logic'
  );
};
