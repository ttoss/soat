import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Generation } from './Generation';
import { PlaybookCase } from './PlaybookCase';
import { Session } from './Session';

/**
 * One write to one field of a case: a manual input, a node's output, a
 * confirmation or a rejection. Append-only: the latest entry of a field is its
 * value, and every earlier one stays readable.
 */
@Table({
  tableName: 'playbook_entries',
  indexes: [
    {
      name: 'playbook_entries_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'playbook_entries_case_id_revision_unique',
      unique: true,
      fields: ['case_id', 'revision'],
    },
    {
      name: 'playbook_entries_case_id_node_revision_idx',
      fields: ['case_id', 'node', 'revision'],
    },
    {
      name: 'playbook_entries_case_id_generation_id_idx',
      fields: ['case_id', 'generation_id'],
    },
  ],
  updatedAt: false,
  hooks: {
    beforeValidate: (instance: PlaybookEntry) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.playbookEntry);
      }
    },
  },
})
export class PlaybookEntry extends Model {
  @Column({
    type: DataType.STRING(32),
    allowNull: false,
  })
  declare publicId: string;

  @ForeignKey(() => {
    return PlaybookCase;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare caseId: number;

  @BelongsTo(
    () => {
      return PlaybookCase;
    },
    { onDelete: 'CASCADE' }
  )
  declare case: PlaybookCase;

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare revision: number;

  /** The node's id, stable across playbook versions. */
  @Column({ type: DataType.STRING, allowNull: false })
  declare node: string;

  /** `input` | `output` | `confirmation` | `rejection`. */
  @Column({ type: DataType.STRING, allowNull: false })
  declare kind: string;

  /** The input's name for an `input` entry, null otherwise. */
  @Column({ type: DataType.STRING, allowNull: true })
  declare field: string | null;

  /** `JSON`, not `JSONB`, so an object value reads back in its key order. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare value: unknown;

  /** What an output, confirmation or rejection was decided on. */
  @Column({ type: DataType.JSON, allowNull: true })
  declare basis: object | null;

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare playbookVersion: number;

  @Column({ type: DataType.STRING(16), allowNull: true })
  declare createdByPrincipalType: string | null;

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare createdByPrincipalId: string | null;

  /** Whom that principal acted for: an IAM token's or `On-Behalf-Of` principal. */
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare createdByActsForType: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare createdByActsForId: string | null;

  /**
   * The tool call the write was made on behalf of (`tool_id`, `agent_id`,
   * `generation_id`, `session_id`, `actor_id`), verified from the request's
   * `On-Behalf-Of` assertion; null for a write made as the credential alone.
   */
  @Column({ type: DataType.JSON, allowNull: true })
  declare onBehalfOf: Record<string, string | null> | null;

  /** The generation whose tool call made the write; null outside one. */
  @ForeignKey(() => {
    return Generation;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare generationId: number | null;

  @BelongsTo(
    () => {
      return Generation;
    },
    { onDelete: 'SET NULL' }
  )
  declare generation: Generation | null;

  /** That generation's session, when it ran in one. */
  @ForeignKey(() => {
    return Session;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare sessionId: number | null;

  @BelongsTo(
    () => {
      return Session;
    },
    { onDelete: 'SET NULL' }
  )
  declare session: Session | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;
}
