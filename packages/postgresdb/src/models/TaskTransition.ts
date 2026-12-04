import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Task } from './Task';

export type TaskTransitionLink = {
  action: 'added' | 'removed';
  kind: string;
  from_task_id: string;
  to_task_id: string;
};

/** The dependency end whose close, removal or deletion fired the move. */
export type TaskTransitionDependencyCause = {
  task_id: string;
  state: string;
};

/**
 * Append-only history of a task's state changes. Every move — human, API,
 * automation outcome, approval resolution — writes exactly one row through
 * `transitionTask`, and a version migration one through `migrateTask`, so the history is the audited contract for a task.
 */
@Table({
  tableName: 'task_transitions',
  updatedAt: false,
  indexes: [
    {
      name: 'task_transitions_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'task_transitions_task_id_created_at_idx',
      fields: ['task_id', 'created_at'],
    },
    {
      name: 'task_transitions_task_id_idempotency_key_unique',
      unique: true,
      fields: ['task_id', 'idempotency_key'],
    },
  ],
  hooks: {
    beforeValidate: (instance: TaskTransition) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.taskTransition);
      }
    },
  },
})
export class TaskTransition extends Model {
  @Column({
    type: DataType.STRING(32),
    allowNull: false,
  })
  declare publicId: string;

  @ForeignKey(() => {
    return Task;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare taskId: number;

  @BelongsTo(
    () => {
      return Task;
    },
    { onDelete: 'CASCADE' }
  )
  declare task: Task;

  // null on the initial placement.
  @Column({ type: DataType.STRING, allowNull: true })
  declare fromState: string | null;

  @Column({ type: DataType.STRING, allowNull: false })
  declare toState: string;

  // Transition name fired (null for the initial placement).
  @Column({ type: DataType.STRING, allowNull: true })
  declare transition: string | null;

  // Named `principal*`, not `actor*`: these are never Actor public ids.
  @Column({ type: DataType.STRING, allowNull: false })
  declare principalType: string;

  // Null for `automation`, whose cause is carried by `generationId` /
  // `orchestrationRunId` instead.
  @Column({ type: DataType.STRING, allowNull: true })
  declare principalId: string | null;

  // The opaque principal an IAM token or `On-Behalf-Of` assertion named:
  // whom the principal above moved the task for.
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare actsForType: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare actsForId: string | null;

  // Dispatch that caused the move.
  @Column({ type: DataType.STRING, allowNull: true })
  declare generationId: string | null;

  @Column({ type: DataType.STRING, allowNull: true })
  declare orchestrationRunId: string | null;

  // A `tool` dispatch produces no generation or run to point at, so the tool
  // itself records why the task moved — every automation move stays traceable.
  @Column({ type: DataType.STRING, allowNull: true })
  declare toolId: string | null;

  // Set on a `fire_on` move: the dependency whose close, removal or deletion
  // freed the task (`unblocked`) or released the last dependent (`unheld`).
  @Column({ type: DataType.JSON, allowNull: true })
  declare unblockingTask: TaskTransitionDependencyCause | null;

  @Column({ type: DataType.JSON, allowNull: true })
  declare unholdingTask: TaskTransitionDependencyCause | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare note: string | null;

  // Set only on a migration row, which moves the task between workflow
  // versions; a transition runs within one version and leaves both null.
  @Column({ type: DataType.INTEGER, allowNull: true })
  declare fromWorkflowVersion: number | null;

  @Column({ type: DataType.INTEGER, allowNull: true })
  declare toWorkflowVersion: number | null;

  // Set only on a link row, which records a link added or removed and leaves
  // the state as it was.
  @Column({ type: DataType.JSON, allowNull: true })
  declare link: TaskTransitionLink | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  // The caller's deduplication key, unique per task: a retried move replays
  // instead of applying twice.
  @Column({ type: DataType.STRING(255), allowNull: true })
  declare idempotencyKey: string | null;

  // Digest of the request the key names; a different request under it is
  // refused rather than replayed.
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare idempotencyDigest: string | null;
}
