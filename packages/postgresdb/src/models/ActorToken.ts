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
 * An actor token: access tokens for `audience`, renewed by a rotating
 * refresh token (`ActorTokenRefreshToken`). Revoking deletes the row.
 */
@Table({
  tableName: 'actor_tokens',
  indexes: [
    {
      name: 'actor_tokens_public_id_unique',
      unique: true,
      fields: ['public_id'],
    },
    {
      name: 'actor_tokens_project_id_actor_id_idx',
      fields: ['project_id', 'actor_id'],
    },
  ],
  hooks: {
    beforeValidate: (instance: ActorToken) => {
      if (!instance.publicId) {
        instance.publicId = generatePublicId(PUBLIC_ID_PREFIXES.actorToken);
      }
    },
  },
})
export class ActorToken extends Model {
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

  // Public ids of the policies every access token acts under; queried by policy.
  @Column({ type: DataType.JSONB, allowNull: false, defaultValue: [] })
  declare policyIds: string[];

  /** When the newest refresh token expires; the actor token ends with it. */
  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;

  @Column({ type: DataType.DATE, allowNull: true })
  declare lastRefreshedAt: Date | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;

  @Column({ type: DataType.DATE })
  declare updatedAt: Date;
}
