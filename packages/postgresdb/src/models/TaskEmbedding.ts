import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { getEmbeddingDimensions } from '../utils/embedding';
import { Task } from './Task';

/**
 * The vector channel of a task search: one row per task, in a project whose
 * `task_retrieval` is `embed`. `contentHash` is the hash of the text the vector
 * was made from, so a write that leaves the text unchanged embeds nothing.
 */
@Table({
  tableName: 'task_embeddings',
  indexes: [
    {
      name: 'task_embeddings_task_id_unique',
      unique: true,
      fields: ['task_id'],
    },
    {
      name: 'task_embeddings_embedding_hnsw_idx',
      using: 'hnsw',
      fields: [{ name: 'embedding', operator: 'vector_cosine_ops' }],
    },
  ],
})
export class TaskEmbedding extends Model {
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

  @Column({ type: DataType.STRING(64), allowNull: false })
  declare contentHash: string;

  @Column({
    type: DataType.VECTOR(getEmbeddingDimensions()),
    allowNull: false,
  })
  declare embedding: number[];

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
