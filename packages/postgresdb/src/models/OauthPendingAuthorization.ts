import { Column, DataType, Model, Table } from '@ttoss/postgresdb';

/**
 * An `/authorize` request held while its user decides on the consent screen.
 * The approval columns are null until approved; an approval is redeemable only
 * with the secret whose hash `resumeSecretHash` holds.
 */
@Table({
  tableName: 'oauth_pending_authorizations',
  indexes: [
    {
      name: 'oauth_pending_authorizations_request_id_unique',
      unique: true,
      fields: ['request_id'],
    },
  ],
  timestamps: false,
})
export class OauthPendingAuthorization extends Model {
  @Column({ type: DataType.TEXT, allowNull: false })
  declare requestId: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare clientId: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare redirectUri: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare scopes: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare state: string | null;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare codeChallenge: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare codeChallengeMethod: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare resource: string | null;

  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare approvalSubject: string | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare approvalScopes: string | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  declare resumeSecretHash: string | null;
}
