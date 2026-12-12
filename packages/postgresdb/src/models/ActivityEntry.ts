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
 * One append-only entry per autonomously executed action, for "what did agents
 * do today" auditability. Distinct from `AuditEntry`: that table is
 * principal-centric (who authorized a request to the platform), while this one
 * is agent/run-centric (what an agent did during a run) — kinds here are never
 * permission-action strings. Security-relevant events (denies, guardrail
 * evaluations that changed an outcome) stay on `AuditEntry`; only autonomous
 * execution telemetry lands here.
 */
@Table({
  tableName: 'activity_entries',
  updatedAt: false,
  indexes: [
    {
      name: 'activity_entries_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'activity_entries_project_id_created_at_idx',
      fields: ['project_id', 'created_at'],
    },
    // Tiebreaker for keyset pagination when two rows share a `created_at`.
    {
      name: 'activity_entries_project_id_created_at_public_id_idx',
      fields: ['project_id', 'created_at', 'public_id'],
    },
    // One per provenance filter. Each carries the whole keyset order after the
    // filtered column, so a filtered page is a range scan rather than a scan of
    // the project's feed followed by a sort.
    {
      name: 'activity_entries_project_agent_keyset_idx',
      fields: ['project_id', 'agent_id', 'created_at', 'public_id'],
    },
    {
      name: 'activity_entries_project_generation_keyset_idx',
      fields: ['project_id', 'generation_id', 'created_at', 'public_id'],
    },
    {
      name: 'activity_entries_project_run_keyset_idx',
      fields: ['project_id', 'orchestration_run_id', 'created_at', 'public_id'],
    },
  ],
  hooks: {
    beforeValidate: (instance: ActivityEntry) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.activityEntry);
      }
    },
  },
})
export class ActivityEntry extends Model {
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

  @Column({
    type: DataType.ENUM(
      'action_executed',
      // expand-contract: 2026-12-12-approvals-are-decisions — the previous
      // release writes these two while this one deploys.
      'approval_created',
      'approval_resolved',
      'decision_answered',
      'decision_created',
      'exception_created',
      'schedule_fired',
      'share_cap_exceeded',
      'share_resumed',
      'share_revoked',
      'share_suspended',
      'tool_resolution_failed',
      'usage_quantity_invalid'
    ),
    allowNull: false,
  })
  declare kind:
    | 'action_executed'
    | 'decision_answered'
    | 'decision_created'
    | 'exception_created'
    | 'schedule_fired'
    | 'share_cap_exceeded'
    | 'share_resumed'
    | 'share_revoked'
    | 'share_suspended'
    | 'tool_resolution_failed'
    | 'usage_quantity_invalid';

  // ExceptionItem's vocabulary, so the two surfaces stay consistent.
  @Column({
    type: DataType.ENUM('info', 'warning', 'critical'),
    allowNull: false,
    defaultValue: 'info',
  })
  declare severity: 'info' | 'warning' | 'critical';

  @Column({ type: DataType.TEXT, allowNull: false })
  declare summary: string;

  // Tool, args digest, policy version, or other kind-specific context.
  @Column({ type: DataType.JSON, allowNull: true })
  declare detail: object | null;

  // ── Provenance (producer-dependent, held as public ids — no FK) ──────────
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare orchestrationRunId: string | null;

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare agentId: string | null;

  // A column rather than a `detail` key, so "what happened during this
  // generation?" is one indexed predicate instead of a probe into `detail` the
  // feed's indexes cannot serve.
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare generationId: string | null;

  // Whichever public id the `kind` implies. Untyped beyond "some public id" so
  // a new kind never needs a schema change.
  @Column({ type: DataType.STRING(32), allowNull: true })
  declare refId: string | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;
}
