import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { fillAgentPublicId } from '../utils/agentPublicId';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Actor } from './Actor';
import { Agent } from './Agent';
import { Conversation } from './Conversation';
import { Project } from './Project';
import { Session } from './Session';
import { Trace } from './Trace';

@Table({
  tableName: 'generations',
  indexes: [
    {
      name: 'generations_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'generations_project_id_status_started_at_idx',
      fields: ['project_id', 'status', 'started_at'],
    },
    // The list's keyset: its scope, sort key and `public_id` tiebreak.
    {
      name: 'generations_project_id_started_at_public_id_idx',
      fields: ['project_id', 'started_at', 'public_id'],
    },
    {
      name: 'generations_agent_id_status_started_at_idx',
      fields: ['agent_id', 'status', 'started_at'],
    },
    {
      name: 'generations_trace_id_idx',
      fields: ['trace_id'],
    },
    // Backs the continuation-budget count, which runs before every chain hop.
    {
      name: 'generations_root_generation_id_idx',
      fields: ['root_generation_id'],
    },
    // Backs `list-generations` filtered by `chain_id`.
    {
      name: 'generations_chain_id_idx',
      fields: ['chain_id'],
    },
    // Backs the lookup of a settled generation's unreported sub-generations.
    {
      name: 'generations_reports_to_generation_id_idx',
      fields: ['reports_to_generation_id'],
    },
    // Backs the sweep of running generations whose lease lapsed.
    {
      name: 'generations_status_lease_expires_at_idx',
      fields: ['status', 'lease_expires_at'],
    },
    // Backs the walk from a generation up to the conversation it served.
    {
      name: 'generations_conversation_id_idx',
      fields: ['conversation_id'],
    },
    // Backs `list-generations` filtered by `origin_session_id`.
    {
      name: 'generations_origin_session_id_idx',
      fields: ['origin_session_id'],
    },
    // Backs `list-generations` filtered by `orchestration_run_id`/`node_id`.
    {
      name: 'generations_orchestration_run_id_node_id_idx',
      fields: ['orchestration_run_id', 'node_id'],
    },
    // Settles the race a retried request runs against its own first attempt.
    // Null keys do not conflict in Postgres, so an unkeyed generation claims
    // nothing.
    {
      name: 'generations_project_id_idempotency_key_unique',
      unique: true,
      fields: ['project_id', 'idempotency_key'],
    },
  ],
  hooks: {
    beforeValidate: async (instance: Generation, options) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.generation);
      }
      await fillAgentPublicId(instance, options);
    },
  },
})
export class Generation extends Model {
  @Column({
    type: DataType.STRING(32),
    allowNull: false,
  })
  declare publicId: string;

  @ForeignKey(() => {
    return Project;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare projectId: number;

  @BelongsTo(() => {
    return Project;
  })
  declare project: Project;

  // Null once the agent is deleted from another project: a shared agent's
  // records belong to the project it ran in, and outlive the agent.
  @ForeignKey(() => {
    return Agent;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare agentId: number | null;

  @BelongsTo(
    () => {
      return Agent;
    },
    { onDelete: 'SET NULL' }
  )
  declare agent: Agent | null;

  @Column({ type: DataType.STRING(32), allowNull: false })
  declare agentPublicId: string;

  @ForeignKey(() => {
    return Trace;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare traceId: number;

  @BelongsTo(
    () => {
      return Trace;
    },
    { onDelete: 'RESTRICT' }
  )
  declare trace: Trace;

  // Self-referencing FK for generation chain (nested agent calls)
  @ForeignKey(() => {
    return Generation;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare initiatorGenerationId: number | null;

  @BelongsTo(
    () => {
      return Generation;
    },
    { onDelete: 'RESTRICT' }
  )
  declare initiatorGeneration: Generation | null;

  // Public id of the generation this continuation chain is rooted at; null when
  // this generation is not a continuation. Deliberately **not** a foreign key,
  // like `orchestrationRunId` below: the continuation budget counts rows by this
  // value, so it has to survive every cleanup path unchanged. An FK would drag
  // it into `agentDelete`'s null-out of self-referencing references — the same
  // rewrite that, applied to trace lineage, let a chain re-root itself and reset
  // its budget when an unrelated ancestor agent was deleted.
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare rootGenerationId: string | null;

  // Public id of the `GenerationChain` row this generation belongs to; null when
  // it is not part of a chain. Denormalized from `rootGenerationId` (which the
  // chain is keyed on) at insert time so a generation names its chain without a
  // join, and not a foreign key for the same delete-immunity reason as above.
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare chainId: string | null;

  @ForeignKey(() => {
    return Actor;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare startedByActorId: number | null;

  @BelongsTo(
    () => {
      return Actor;
    },
    { onDelete: 'SET NULL' }
  )
  declare startedByActor: Actor | null;

  // With `startedByActorId`, the end-user attribution chain the usage event
  // copies at metering time. SET NULL on delete so removing a session never
  // blocks on the generations it produced.
  @ForeignKey(() => {
    return Session;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare sessionId: number | null;

  @BelongsTo(
    () => {
      return Session;
    },
    { foreignKey: 'sessionId', as: 'session', onDelete: 'SET NULL' }
  )
  declare session: Session | null;

  // The session whose turn began this generation's chain: its own session for
  // a session turn, inherited by every generation the chain's tools start.
  @ForeignKey(() => {
    return Session;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare originSessionId: number | null;

  @BelongsTo(
    () => {
      return Session;
    },
    { foreignKey: 'originSessionId', as: 'originSession', onDelete: 'SET NULL' }
  )
  declare originSession: Session | null;

  /**
   * The conversation this generation served, when it served one. Neither model
   * carried the other's id before: the conversation path passed its id to the
   * post-turn side effects at runtime and persisted nothing, so a generation
   * could not be walked up to the conversation it answered. `SET NULL` so
   * deleting a conversation never blocks on the generations it produced.
   */
  @ForeignKey(() => {
    return Conversation;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare conversationId: number | null;

  @BelongsTo(
    () => {
      return Conversation;
    },
    { onDelete: 'SET NULL' }
  )
  declare conversation: Conversation | null;

  // The `position` of the last conversation message the turn read (`-1` for an
  // empty conversation). Its reply is stored right after it, so a turn resumed
  // from a client-tool pause lands where it would have without the pause.
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare conversationSnapshotPosition: number | null;

  // The conversation messages the turn read, as `{ firstMessageId,
  // lastMessageId, count }`: ids, never content, so a purge keeps them. Its
  // input is rebuilt from them; `inputMessages` holds no copy.
  @Column({ type: DataType.JSON, allowNull: true })
  declare conversationWindow: Record<string, unknown> | null;

  // Denormalized principal info (set from JWT/API key context)
  @Column({ type: DataType.STRING, allowNull: true })
  declare startedByPrincipalType: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare startedByPrincipalId: string | null;

  // The principal the latest segment's tool calls ran as: the starter, until a
  // `tool-outputs` submitter resumes the turn under their own credential.
  @Column({ type: DataType.STRING, allowNull: true })
  declare actedAsPrincipalType: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare actedAsPrincipalId: string | null;

  // The authority the work runs under (`lib/workAuthority.ts`); null when it
  // has none, and such work is refused.
  @Column({ type: DataType.JSON, allowNull: true })
  declare authority: object | null;

  @Column({
    type: DataType.STRING(32),
    allowNull: false,
    defaultValue: 'running',
  })
  declare status: string;

  @Column({ type: DataType.DATE, allowNull: false })
  declare startedAt: Date;

  @Column({ type: DataType.DATE, allowNull: true })
  declare completedAt: Date | null;

  @Column({ type: DataType.DATE, allowNull: true })
  declare lastActivityAt: Date | null;

  @Column({ type: DataType.STRING(64), allowNull: true })
  declare stopReason: string | null;

  // Structured error payload recorded when the generation fails
  // (e.g. upstream AI provider errors).
  @Column({ type: DataType.JSON, allowNull: true })
  declare error: Record<string, unknown> | null;

  // Usage attribution, copied onto the UsageEvent at metering time. Typed
  // columns rather than the `metadata` bag because this is billing identity the
  // platform enforces — a caller must not be able to attribute spend to another
  // action, trigger or run. `orchestrationRunId` holds the run's *public* id.
  @Column({ type: DataType.STRING, allowNull: true })
  declare actionId: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare triggerId: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare orchestrationRunId: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare nodeId: string | null;

  // Completes the replay identity the two columns above start: a retried node
  // produces one generation per attempt, otherwise distinguishable only by
  // guessing from timestamps.
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare nodeAttempt: number | null;

  // `eval` for an eval run's items, null for production. Copied onto the
  // UsageEvent's `source` at metering time so verification spend is separable
  // from production spend. Typed, not `metadata`, for the same reason as above.
  @Column({ type: DataType.STRING, allowNull: true })
  declare source: string | null;

  // Forging this would misattribute a canary's behavior to the stable version
  // in every downstream comparison.
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare agentVersion: number | null;

  // The timezone the turn's instruction tokens rendered in; `startedAt` is
  // the instant they rendered. Null on a turn refused before its context.
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare timezone: string | null;

  // The model route's own record of which target served the generation and
  // every attempt it burned getting there. Written by modelRouteMetadata.ts.
  @Column({ type: DataType.JSON, allowNull: true })
  declare routing: Record<string, unknown> | null;

  // Memory-extraction summary written on completion (memoryExtraction.ts).
  // Derived from the generation's content, so a content purge clears it.
  @Column({ type: DataType.JSON, allowNull: true })
  declare extraction: Record<string, unknown> | null;

  // Recovery state for a generation paused on a client tool. Its own column
  // rather than an exclusion rule on `metadata`, so it cannot reach a response.
  @Column({ type: DataType.JSON, allowNull: true })
  declare pendingState: Record<string, unknown> | null;

  // What the turn's tool definitions cost to send (`toolSurfaceMeasure.ts`).
  // Three integers and no text, so unlike `inputMessages` it is not content: it
  // survives a purge, which is what keeps it readable on a zero-retention
  // project. Written once at turn start; a resumed turn re-resolves the same
  // surface and does not rewrite it.
  @Column({ type: DataType.JSON, allowNull: true })
  declare toolSurface: Record<string, unknown> | null;

  // What `knowledge_config` retrieval injected (`knowledgeRetrievalRecord.ts`):
  // ids, versions and similarity, never the text. Not content, so it survives a
  // purge and is written under zero retention — it is the audit trail of what
  // the turn read. Null when no retrieval ran; empty when it ran and matched
  // nothing.
  @Column({ type: DataType.JSON, allowNull: true })
  declare retrieval: Array<Record<string, unknown>> | null;

  // What the answer cited, verified (`citations.ts`): pointers and spans, never
  // the quoted text, so it survives a purge like `retrieval`. Null when the turn
  // did not ask for citations; empty from creation until a citing turn settles.
  @Column({ type: DataType.JSON, allowNull: true })
  declare citations: Array<Record<string, unknown>> | null;

  // Which file and page each attached-file label of a citing turn names
  // (`attachedFileCitations.ts`): ids, never text. Null when none was labelled.
  @Column({ type: DataType.JSON, allowNull: true })
  declare attachedSources: Array<Record<string, unknown>> | null;

  // How many results from untrusted tools, and from knowledge, had entered the
  // turn's context, its continuation chain included. Counts, not content, so a
  // purge keeps them; only `generationProvenance.ts` computes their writes.
  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare untrustedToolResults: number;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare knowledgeResults: number;

  // The part of those counts a conversation turn took from the messages it was
  // sent, so its reply's message is stamped with only what the turn added.
  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare replayedUntrustedToolResults: number;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare replayedKnowledgeResults: number;

  // Caller-owned. The server writes nothing here, so there is no reserved-key
  // list to maintain and no key a caller sets that reaches platform state.
  @Column({ type: DataType.JSON, allowNull: true })
  declare metadata: Record<string, unknown> | null;

  // The resolved messages this turn answered, without the agent's instructions
  // or knowledge injections — those are config recoverable from `agentVersion`,
  // and replaying them as messages would double them up. Recorded so a real
  // turn can be promoted into an eval dataset item. Counts as content, so
  // zero-retention never writes it and a purge clears it. Null on a
  // conversation turn, whose input is its `conversationWindow`.
  @Column({ type: DataType.JSON, allowNull: true })
  declare inputMessages: unknown[] | null;

  // The part types the turn's input carried (`text`, `image`, `file`,
  // `audio`), never their content, so zero retention still writes it: a price
  // row reads it after the content is gone.
  @Column({ type: DataType.JSON, allowNull: false, defaultValue: [] })
  declare inputModalities: string[];

  // Public id of the generation whose tool call started this one and stopped
  // waiting for it; its outcome is reported there once both have settled. Not a
  // foreign key, like `rootGenerationId`: a deleted parent reports nothing.
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare reportsToGenerationId: string | null;

  // The parent's tool call that started this generation.
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare reportsToToolCallId: string | null;

  // Set once the outcome is reported, so it is reported exactly once.
  @Column({ type: DataType.DATE, allowNull: true })
  declare reportedAt: Date | null;

  // The running segment's claim: only the writer holding this token may settle
  // the row. Null while paused or settled.
  @Column({ type: DataType.STRING(36), allowNull: true })
  declare leaseToken: string | null;

  // Renewed while the segment makes progress; past it, the sweep fails the row.
  @Column({ type: DataType.DATE, allowNull: true })
  declare leaseExpiresAt: Date | null;

  // When the running segment is aborted, however it renews.
  @Column({ type: DataType.DATE, allowNull: true })
  declare deadlineAt: Date | null;

  // Steps this generation counts in its trace's `stepCount`: skeleton, kept by
  // a purge. Null for a generation whose steps live in the trace's legacy
  // steps object, which `Trace.stepSegments` counts.
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare stepCount: number | null;

  // The caller's deduplication key, claimed for as long as this row exists.
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare idempotencyKey: string | null;

  // SHA-256 of the request the key names, so a key reused for a different
  // request is refused. A digest, not the fields: the request carries values
  // (`tool_context`, `guardrail_context`) no other column stores.
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare idempotencyDigest: string | null;

  // Set once the content fields are cleared. The skeleton the billing/audit
  // ledger depends on survives.
  @Column({ type: DataType.DATE, allowNull: true })
  declare contentRedactedAt: Date | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare contentRedactedByPrincipalType: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare contentRedactedByPrincipalId: string | null;

  /** Whom that principal acted for: an IAM token's or `On-Behalf-Of` principal. */
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare contentRedactedByActsForType: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare contentRedactedByActsForId: string | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
