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

const APPEND_ONLY_MESSAGE =
  'AuditEntry is append-only; rows cannot be updated.';

/**
 * One immutable audit record. A mutation writes two: an intent (`outcome`
 * `pending`, no `status`) before its effect, and a result naming that intent
 * in `intentId` after it. Entries are attributed to the principal that made
 * the request. `action` is the
 * permission-action that authorized it and `resourceSrn` the SRN it targeted,
 * so the log reuses the permission registry as its vocabulary.
 *
 * A few entries describe platform-originated events no principal authorized
 * (a monitor-mode quota breach). Those leave `principalType`/`principalId`
 * null and are identified by their `action` — the principal columns never hold
 * a synthetic value. (Named `principal*`, not `actor*`, to avoid confusion with
 * the unrelated Actor resource.)
 *
 * Append-only: the model hooks reject every UPDATE and single-row DELETE; the
 * sole deletion path is the retention sweep's bulk `destroy({ where })`.
 */
@Table({
  tableName: 'audit_entries',
  updatedAt: false,
  indexes: [
    {
      name: 'audit_entries_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'audit_entries_project_id_created_at_idx',
      fields: ['project_id', 'created_at'],
    },
    // The list's keyset: its scope, sort key and `public_id` tiebreak.
    {
      name: 'audit_entries_project_id_created_at_public_id_idx',
      fields: ['project_id', 'created_at', 'public_id'],
    },
    {
      name: 'audit_entries_principal_id_created_at_idx',
      fields: ['principal_id', 'created_at'],
    },
    {
      name: 'audit_entries_action_created_at_idx',
      fields: ['action', 'created_at'],
    },
    {
      name: 'audit_entries_resource_public_id_created_at_idx',
      fields: ['resource_public_id', 'created_at'],
    },
    {
      name: 'audit_entries_intent_id_idx',
      fields: ['intent_id'],
    },
  ],
  hooks: {
    beforeValidate: (instance: AuditEntry) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.auditEntry);
      }
    },
    beforeUpdate: () => {
      throw new Error(APPEND_ONLY_MESSAGE);
    },
    beforeBulkUpdate: () => {
      throw new Error(APPEND_ONLY_MESSAGE);
    },
    beforeDestroy: () => {
      throw new Error(
        'AuditEntry rows can only be removed by the retention sweep.'
      );
    },
  },
})
export class AuditEntry extends Model {
  @Column({
    type: DataType.STRING(64),
    allowNull: false,
  })
  declare publicId: string;

  // Nullable: global actions (e.g. `users:CreateUser`) have no project.
  @ForeignKey(() => {
    return Project;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare projectId: number | null;

  @BelongsTo(() => {
    return Project;
  })
  declare project: Project | null;

  /**
   * `user` | `api_key` — the kind of principal that made the request. Null for
   * platform-originated (non-principal) entries. Only ever holds a real
   * principal kind, never a synthetic sentinel. Named `principalType` (not
   * `actorType`) to avoid confusion with the unrelated Actor resource.
   */
  @Column({ type: DataType.STRING, allowNull: true })
  declare principalType: string | null;

  /**
   * Public id of the principal (`user_…` / `key_…`). Null for
   * platform-originated entries (identified by their `action` instead).
   */
  @Column({ type: DataType.STRING, allowNull: true })
  declare principalId: string | null;

  /** Whom that principal acted for: an IAM token's or `On-Behalf-Of` principal. */
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare actsForType: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare actsForId: string | null;

  /**
   * The tool call the write was made on behalf of (`tool_id`, `agent_id`,
   * `generation_id`, `session_id`, `actor_id`), verified from the request's
   * `On-Behalf-Of` assertion; null for a write made as the credential alone.
   */
  @Column({ type: DataType.JSON, allowNull: true })
  declare onBehalfOf: Record<string, string | null> | null;

  /** The permission-action string that authorized the request. */
  @Column({ type: DataType.STRING, allowNull: false })
  declare action: string;

  /**
   * The identity name of the resource the action targeted
   * (`srn:project/{project}/{type}/{id}`), never a path alias. Null for an
   * action with no resource, or one whose type is unknown.
   */
  @Column({ type: DataType.STRING, allowNull: true })
  declare resourceSrn: string | null;

  /**
   * The path alias the action was checked on
   * (`srn:project/{project}/path/...`), as it stood then; null when the check
   * named none.
   */
  @Column({ type: DataType.TEXT, allowNull: true })
  declare resourcePathSrn: string | null;

  /**
   * The identity name's last id; on a create, the response body `id`.
   */
  @Column({ type: DataType.STRING, allowNull: true })
  declare resourcePublicId: string | null;

  /** HTTP status of the response; null on an intent. */
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare status: number | null;

  /** `pending` on an intent; `success`, `failure` or `denied` on a result. */
  @Column({ type: DataType.STRING(16), allowNull: false })
  declare outcome: string;

  /** On a result, the `publicId` of the intent it completes. */
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare intentId: string | null;

  /** The type of the resource `resourcePublicId` names. */
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare resourceType: string | null;

  /** Per-request correlation id (echoed in the `X-Request-Id` header). */
  @Column({ type: DataType.STRING, allowNull: true })
  declare requestId: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare ip: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare userAgent: string | null;

  /** Kind-specific payload; guardrail evaluation records live here. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare detail: Record<string, unknown> | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;
}
