import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Project } from './Project';

/**
 * One evaluation of a question set against a caller's input: a decider's, or
 * one sent with the request (`questions`, null for a decider's decision).
 *
 * `answers` is written once, when the decision settles; the row's other
 * columns move as it does. `input` is stored only when a person may answer,
 * and the project's trace content retention purges it.
 *
 * `deciderId` and `generationId` are public ids rather than foreign keys, so a
 * decision outlives the decider that asked and the generation that answered.
 */
@Table({
  tableName: 'decisions',
  indexes: [
    {
      name: 'decisions_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'decisions_project_id_created_at_idx',
      fields: ['project_id', 'created_at'],
    },
    {
      name: 'decisions_decider_id_created_at_idx',
      fields: ['decider_id', 'created_at'],
    },
    // The sweep's due set: unsettled rows past their lease.
    {
      name: 'decisions_status_lease_expires_at_idx',
      fields: ['status', 'lease_expires_at'],
    },
    // The expiry sweep's due set: pending rows past their deadline.
    {
      name: 'decisions_status_expires_at_idx',
      fields: ['status', 'expires_at'],
    },
    // At most one pending decision per proposal: a re-proposal gets it.
    {
      name: 'decisions_dedup_key_pending_unique',
      unique: true,
      fields: ['dedup_key'],
      where: { status: 'pending' },
    },
    // A parked task transition's idempotency key, unique per task.
    {
      name: 'decisions_source_id_idempotency_key_unique',
      unique: true,
      fields: ['source_id', 'idempotency_key'],
    },
    // What waits on a producer: a generation's, a run's or a task's decisions.
    {
      name: 'decisions_source_type_source_id_idx',
      fields: ['source_type', 'source_id'],
    },
  ],
  hooks: {
    beforeValidate: (instance: Decision) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.decision);
      }
    },
  },
})
export class Decision extends Model {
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

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare deciderId: string | null;

  @Column({ type: DataType.INTEGER, allowNull: true })
  declare deciderVersion: number | null;

  /** `JSON`, not `JSONB`, for the same key order `Decider.questions` keeps. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare questions: object | null;

  /** `queued` | `running` | `pending` | `completed` | `failed` | `expired`. */
  @Column({ type: DataType.STRING, allowNull: false })
  declare status: string;

  @Column({ type: DataType.JSON, allowNull: true })
  declare answers: object | null;

  /** `{ code, message }` for a `failed` decision. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare error: object | null;

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare generationId: string | null;

  @Column({ type: DataType.JSON, allowNull: true, defaultValue: null })
  declare metadata: Record<string, unknown> | null;

  /** `agent` | `tool` | `person`: whom the decision was opened for. */
  @Column({ type: DataType.STRING(16), allowNull: true })
  declare answererType: string | null;

  /** The agent's or tool's public id; null for a person. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare answererId: string | null;

  /** What is judged, kept while a person may answer. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare input: unknown;

  /** `{ type, id, acts_for }`, in the wire shape, once answered. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare answeredBy: object | null;

  /** `{ answerer, answers, error, generation_id }` when a machine escalated. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare escalatedFrom: object | null;

  /** Seconds a person has once the machine escalates; null when it cannot. */
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare escalationExpiresIn: number | null;

  /** Until when a `pending` decision can be answered. */
  @Column({ type: DataType.DATE, allowNull: true })
  declare expiresAt: Date | null;

  /**
   * The action an approval question asks about, frozen when the engine opens
   * the decision: `{ toolId, action?, arguments }`, null for a task transition.
   */
  @Column({ type: DataType.JSON, allowNull: true })
  declare proposedAction: {
    toolId: string;
    action?: string;
    arguments: object;
  } | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare reasoning: string | null;

  @Column({ type: DataType.JSON, allowNull: true })
  declare evidence: object | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare predictedImpact: string | null;

  /** Set while a re-proposal of the same action must find this decision. */
  @Column({ type: DataType.STRING, allowNull: true })
  declare dedupKey: string | null;

  /** The latest rejected decision with this `dedupKey`, when there is one. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare previousDecisionId: string | null;

  @Column({ type: DataType.STRING(64), allowNull: true })
  declare policyVersion: string | null;

  /** `generation` | `orchestration_run` | `task`: the work the decision holds. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare sourceType: string | null;

  /** The public id of that generation, run or task. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare sourceId: string | null;

  /** The run's node that waits, for an `orchestration_run` source. */
  @Column({ type: DataType.STRING, allowNull: true })
  declare sourceNode: string | null;

  /** The transition that waits, for a `task` source. */
  @Column({ type: DataType.STRING, allowNull: true })
  declare sourceTransition: string | null;

  /** The agent whose generation proposed the action, for a `generation` source. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare sourceAgentId: string | null;

  /** The session that generation ran in, which its continuation appends to. */
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare sourceSessionId: string | null;

  /** A parked task transition's idempotency key and request digest. */
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare idempotencyKey: string | null;

  @Column({ type: DataType.STRING(64), allowNull: true })
  declare idempotencyDigest: string | null;

  /** The payload a parked task transition merges when it is approved. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare taskPayload: Record<string, unknown> | null;

  /** Until when the evaluating process owns an unsettled decision. */
  @Column({ type: DataType.DATE, allowNull: true })
  declare leaseExpiresAt: Date | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
