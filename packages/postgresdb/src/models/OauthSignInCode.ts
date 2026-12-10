import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { Actor } from './Actor';
import { OauthConnection } from './OauthConnection';
import { Project } from './Project';

/** The account a sign-in read from the provider's identity endpoint. */
export type OauthSignInProfile = {
  id: string;
  name?: string;
  username?: string;
  email?: string;
  avatarUrl?: string;
};

/**
 * A sign-in's single-use code, by SHA-256: the app trades it, with a project
 * credential, for an actor token of `actorId`. Deleted when spent.
 */
@Table({
  tableName: 'oauth_sign_in_codes',
  indexes: [
    {
      name: 'oauth_sign_in_codes_code_hash_unique',
      unique: true,
      fields: ['code_hash'],
    },
    {
      name: 'oauth_sign_in_codes_oauth_connection_id_idx',
      fields: ['oauth_connection_id'],
    },
  ],
  timestamps: false,
})
export class OauthSignInCode extends Model {
  @Column({ type: DataType.STRING(64), allowNull: false })
  declare codeHash: string;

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
    return OauthConnection;
  })
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare oauthConnectionId: number;

  @BelongsTo(
    () => {
      return OauthConnection;
    },
    { onDelete: 'CASCADE' }
  )
  declare oauthConnection: OauthConnection;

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

  /** Whether the sign-in created the actor. */
  @Column({ type: DataType.BOOLEAN, allowNull: false })
  declare actorCreated: boolean;

  @Column({ type: DataType.JSON, allowNull: false })
  declare profile: OauthSignInProfile;

  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;
}
