import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { ActorSession } from './ActorSession';

/**
 * Every refresh token a session issued, by SHA-256: the newest is unspent;
 * presenting a spent one is reuse and revokes the session.
 */
@Table({
  tableName: 'actor_session_refresh_tokens',
  indexes: [
    {
      name: 'actor_session_refresh_tokens_token_hash_unique',
      unique: true,
      fields: ['token_hash'],
    },
    {
      name: 'actor_session_refresh_tokens_actor_session_id_idx',
      fields: ['actor_session_id'],
    },
  ],
  timestamps: false,
})
export class ActorSessionRefreshToken extends Model {
  @Column({ type: DataType.STRING(64), allowNull: false })
  declare tokenHash: string;

  @ForeignKey(() => {
    return ActorSession;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare actorSessionId: number;

  @BelongsTo(
    () => {
      return ActorSession;
    },
    { onDelete: 'CASCADE' }
  )
  declare actorSession: ActorSession;

  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;

  @Column({ type: DataType.DATE, allowNull: true })
  declare spentAt: Date | null;
}
