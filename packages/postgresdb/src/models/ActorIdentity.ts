import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  Table,
} from '@ttoss/postgresdb';

import { Actor } from './Actor';
import { Project } from './Project';

/** Who proved an identity: an OAuth client, or the caller that linked it. */
export const ACTOR_IDENTITY_SOURCE_TYPES = ['oauth_client', 'caller'] as const;

export type ActorIdentitySourceType =
  (typeof ACTOR_IDENTITY_SOURCE_TYPES)[number];

/**
 * A sign-in identity of an actor, `<provider>:<id>`, unique within its
 * project. `sourceOauthClientId` is a public id, not a foreign key, so an
 * identity outlives the client that proved it.
 */
@Table({
  tableName: 'actor_identities',
  indexes: [
    {
      name: 'actor_identities_project_id_identity_unique',
      unique: true,
      fields: ['project_id', 'identity'],
    },
    {
      name: 'actor_identities_actor_id_idx',
      fields: ['actor_id'],
    },
  ],
  updatedAt: false,
})
export class ActorIdentity extends Model {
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

  @Column({ type: DataType.STRING(255), allowNull: false })
  declare identity: string;

  @Column({ type: DataType.STRING(16), allowNull: false })
  declare sourceType: ActorIdentitySourceType;

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare sourceOauthClientId: string | null;

  @Column({ type: DataType.STRING(16), allowNull: true })
  declare createdByPrincipalType: string | null;

  @Column({ type: DataType.STRING(32), allowNull: true })
  declare createdByPrincipalId: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare createdByActsForType: string | null;

  @Column({ type: DataType.STRING(255), allowNull: true })
  declare createdByActsForId: string | null;

  @Column({ type: DataType.DATE })
  declare createdAt: Date;
}
