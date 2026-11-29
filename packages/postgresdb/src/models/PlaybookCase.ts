import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  HasMany,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Actor } from './Actor';
import { Playbook } from './Playbook';
import { PlaybookEntry } from './PlaybookEntry';
import { Project } from './Project';

/**
 * One subject filled against one pinned version of a playbook. Its values are
 * the append-only `PlaybookEntry` rows; node states are computed from them and
 * never stored.
 */
@Table({
  tableName: 'playbook_cases',
  indexes: [
    {
      name: 'playbook_cases_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'playbook_cases_project_id_created_at_idx',
      fields: ['project_id', 'created_at'],
    },
    {
      name: 'playbook_cases_playbook_id_created_at_idx',
      fields: ['playbook_id', 'created_at'],
    },
    {
      name: 'playbook_cases_actor_id_idx',
      fields: ['actor_id'],
    },
    {
      name: 'playbook_cases_playbook_id_actor_id_reusable_subject_unique',
      unique: true,
      fields: ['playbook_id', 'actor_id', 'reusable_subject'],
    },
  ],
  hooks: {
    beforeValidate: (instance: PlaybookCase) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.playbookCase);
      }
    },
  },
})
export class PlaybookCase extends Model {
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

  /**
   * RESTRICT: a case is the record of what was filled and decided, so its
   * playbook cannot be deleted from under it.
   */
  @ForeignKey(() => {
    return Playbook;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare playbookId: number;

  @BelongsTo(
    () => {
      return Playbook;
    },
    { onDelete: 'RESTRICT' }
  )
  declare playbook: Playbook;

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare playbookVersion: number;

  /** Who or what the case is about, as the caller names it. */
  @Column({ type: DataType.STRING, allowNull: false })
  declare subject: string;

  /**
   * The end user the case belongs to. SET NULL: a case outlives its actor, and
   * a call pinned to an actor then reaches it no more.
   */
  @ForeignKey(() => {
    return Actor;
  })
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare actorId: number | null;

  @BelongsTo(
    () => {
      return Actor;
    },
    { onDelete: 'SET NULL' }
  )
  declare actor: Actor | null;

  /**
   * The subject of a case created with `reuse_existing`, else null: the unique
   * index over it keeps one reusable case per playbook, actor and subject.
   */
  @Column({ type: DataType.STRING, allowNull: true })
  declare reusableSubject: string | null;

  /**
   * The case's revision counter: every entry takes the next value, so a
   * revision names one entry across all nodes and fields.
   */
  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare revision: number;

  @HasMany(() => {
    return PlaybookEntry;
  })
  declare entries: PlaybookEntry[];

  /** Set while the case starts no new execution; cleared by a resume. */
  @Column({ type: DataType.DATE, allowNull: true })
  declare pauseRequestedAt: Date | null;

  /**
   * Why the playbook's `autoUpgrade` left the case on its version, as a
   * `StoredError`; cleared when the case moves to another version.
   */
  @Column({ type: DataType.JSON, allowNull: true })
  declare upgradeError: object | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
