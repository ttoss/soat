import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { ActorToken } from './ActorToken';

/**
 * Every refresh token an actor token issued, by SHA-256: the newest is
 * unspent; presenting a spent one is reuse and revokes the actor token.
 */
@Table({
  tableName: 'actor_token_refresh_tokens',
  indexes: [
    {
      name: 'actor_token_refresh_tokens_token_hash_unique',
      unique: true,
      fields: ['token_hash'],
    },
    {
      name: 'actor_token_refresh_tokens_actor_token_id_idx',
      fields: ['actor_token_id'],
    },
  ],
  timestamps: false,
})
export class ActorTokenRefreshToken extends Model {
  @Column({ type: DataType.STRING(64), allowNull: false })
  declare tokenHash: string;

  @ForeignKey(() => {
    return ActorToken;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare actorTokenId: number;

  @BelongsTo(
    () => {
      return ActorToken;
    },
    { onDelete: 'CASCADE' }
  )
  declare actorToken: ActorToken;

  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;

  @Column({ type: DataType.DATE, allowNull: true })
  declare spentAt: Date | null;
}
