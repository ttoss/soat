import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { generatePublicId, PUBLIC_ID_PREFIXES } from '../utils/publicId';
import { Actor } from './Actor';
import { Project } from './Project';

/**
 * An actor's session: access tokens for `audience`, renewed by a rotating
 * refresh token (`ActorSessionRefreshToken`). Revoking deletes the row.
 */
@Table({
  tableName: 'actor_sessions',
  indexes: [
    {
      name: 'actor_sessions_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'actor_sessions_project_id_actor_id_idx',
      fields: ['project_id', 'actor_id'],
    },
  ],
  hooks: {
    beforeValidate: (instance: ActorSession) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.actorSession);
      }
    },
  },
})
export class ActorSession extends Model {
  @Column({ type: DataType.STRING(32), allowNull: false })
  declare publicId: string;

  @ForeignKey(() => {
    return Project;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare projectId: number;

  @BelongsTo(
    () => {
      return Project;
    },
    { onDelete: 'CASCADE' }
  )
  declare project: Project;

  @ForeignKey(() => {
    return Actor;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare actorId: number;

  @BelongsTo(
    () => {
      return Actor;
    },
    { onDelete: 'CASCADE' }
  )
  declare actor: Actor;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare audience: string;

  /** When the newest refresh token expires; the session ends with it. */
  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;

  @Column({ type: DataType.DATE, allowNull: true })
  declare lastRefreshedAt: Date | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
