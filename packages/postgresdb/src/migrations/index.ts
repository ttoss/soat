import type { Migration } from '@ttoss/postgresdb';

import { memoryTagsToJsonb } from './2026-09-11-memoryTagsToJsonb';
import { memoriesRenameAndProvenance } from './2026-09-16-memoriesRenameAndProvenance';
import { memoryAssertionsAndSharedContent } from './2026-09-16-memoryAssertionsAndSharedContent';
import { memoryRulesFromAgentExtraction } from './2026-09-16-memoryRulesFromAgentExtraction';
import { memoryAssertionsDeclared } from './2026-09-17-memoryAssertionsDeclared';
import { activityEntryGenerationId } from './2026-09-18-activityEntryGenerationId';
import { orchestrationRunIdempotencyKey } from './2026-09-18-orchestrationRunIdempotencyKey';
import { orchestrationNodeExecutionDispatches } from './2026-09-20-orchestrationNodeExecutionDispatches';
import { triggerToolContext } from './2026-09-20-triggerToolContext';
import { documentMetadataJsonb } from './2026-09-21-documentMetadataJsonb';
import { documentVersions } from './2026-09-21-documentVersions';
import { durableEventFirings } from './2026-09-21-durableEventFirings';
import { memoryVersion } from './2026-09-21-memoryVersion';
import { fileMetadataJsonb } from './2026-09-22-fileMetadataJsonb';
import { tagBagGinIndexes } from './2026-09-22-tagBagGinIndexes';
import { apiKeySha256 } from './2026-09-24-apiKeySha256';
import { foreignKeyNullability } from './2026-09-24-foreignKeyNullability';
import { generationIdempotencyKey } from './2026-09-24-generationIdempotencyKey';
import { orchestrationOutputMapping } from './2026-09-24-orchestrationOutputMapping';
import { usageEventGenerationPublicId } from './2026-09-25-usageEventGenerationPublicId';
import { usageEventDocumentAndMemoryStore } from './2026-09-26-usageEventDocumentAndMemoryStore';
import { usageEventDurablePublicIds } from './2026-09-26-usageEventDurablePublicIds';
import { deciderToolBackend } from './2026-09-27-deciderToolBackend';
import { evalGroupBy } from './2026-09-29-evalGroupBy';
import { evalRunDeciderVersions } from './2026-09-29-evalRunDeciderVersions';
import { agentRecordsOutliveAgent } from './2026-09-30-agentRecordsOutliveAgent';
import { ingestionRulesOutliveConverter } from './2026-09-30-ingestionRulesOutliveConverter';
import { usageEventPublisherProject } from './2026-09-30-usageEventPublisherProject';
import { generationInputModalities } from './2026-10-01-generationInputModalities';
import { priceBookResource } from './2026-10-01-priceBookResource';
import { shareCap } from './2026-10-01-shareCap';
import { decisionsOpenaiShape } from './2026-10-07-decisionsOpenaiShape';
import { conversationMessageIdempotencyDigest } from './2026-10-12-conversationMessageIdempotencyDigest';
import { eventNames } from './2026-10-17-eventNames';
import { failureReasonsStoredError } from './2026-10-17-failureReasonsStoredError';
import { onBehalfOf } from './2026-10-17-onBehalfOf';
import { playbookNodeIds } from './2026-10-17-playbookNodeIds';
import { principalPairs } from './2026-10-17-principalPairs';
import { runStatusVocabulary } from './2026-10-17-runStatusVocabulary';
import { approvalItemTaskPayload } from './2026-10-19-approvalItemTaskPayload';
import { documentPendingEndUser } from './2026-10-19-documentPendingEndUser';
import { taskIdempotencyKey } from './2026-10-19-taskIdempotencyKey';
import { taskTransitionIdempotencyKey } from './2026-10-19-taskTransitionIdempotencyKey';
import { taskTransitionWorkflowVersions } from './2026-10-19-taskTransitionWorkflowVersions';
import { playbookCaseActor } from './2026-10-20-playbookCaseActor';
import { listKeysetIndexes } from './2026-10-23-listKeysetIndexes';
import { memoryContentNormalizedHash } from './2026-10-23-memoryContentNormalizedHash';
import { definitionsKeepKeyOrder } from './2026-11-01-definitionsKeepKeyOrder';
import { modelFacingSchemasJson } from './2026-11-01-modelFacingSchemasJson';
import { payloadsKeepKeyOrder } from './2026-11-01-payloadsKeepKeyOrder';
import { agentPolicyIds } from './2026-11-10-agentPolicyIds';
import { generationActedAs } from './2026-11-10-generationActedAs';
import { policyProjectId } from './2026-11-10-policyProjectId';
import { triggerPolicyIds } from './2026-11-10-triggerPolicyIds';
import { webhookPolicyIds } from './2026-11-10-webhookPolicyIds';
import { iamConditionKeys } from './2026-11-11-iamConditionKeys';
import { memoryActor } from './2026-11-12-memoryActor';
import { principalBound } from './2026-11-12-principalBound';
import { agentRunAs } from './2026-11-13-agentRunAs';
import { policyIdsPublic } from './2026-11-13-policyIdsPublic';
import { workAuthority } from './2026-11-13-workAuthority';
import { generationProvenance } from './2026-11-14-generationProvenance';
import { resourceGrants } from './2026-11-14-resourceGrants';
import { evalRunDefinition } from './2026-11-15-evalRunDefinition';
import { expireWorkWithoutAuthority } from './2026-11-16-expireWorkWithoutAuthority';
import { evalRunCancelAction } from './2026-11-18-evalRunCancelAction';
import { usageEventModelAliases } from './2026-11-18-usageEventModelAliases';
import { agentVersionClaims } from './2026-11-21-agentVersionClaims';
import { agentVersionPromotionClaims } from './2026-11-21-agentVersionPromotionClaims';
import { evalClaim } from './2026-11-21-evalClaim';
import { evalRunDropPassed } from './2026-11-21-evalRunDropPassed';
import { evalRunVerdict } from './2026-11-21-evalRunVerdict';
import { evalResultHumanLabel } from './2026-11-22-evalResultHumanLabel';
import { formationParameterTypes } from './2026-11-23-formationParameterTypes';
import { evalCriteria } from './2026-11-24-evalCriteria';
import { pinnedVersionsRequired } from './2026-11-24-pinnedVersionsRequired';
import { evalRunScorerModels } from './2026-11-25-evalRunScorerModels';
import { scorerNamesRequired } from './2026-11-25-scorerNamesRequired';
import { lexicalGinIndexes } from './2026-11-26-lexicalGinIndexes';
import { recordActsFor } from './2026-11-26-recordActsFor';
import { taskTransitionActsFor } from './2026-11-26-taskTransitionActsFor';
import { taskTransitionLink } from './2026-11-26-taskTransitionLink';
import { projectGroupControlPolicyIds } from './2026-11-28-projectGroupControlPolicyIds';
import { projectGroupFixedPolicyIdsDropped } from './2026-11-28-projectGroupFixedPolicyIdsDropped';
import { actorSessionsAreActorTokens } from './2026-11-29-actorSessionsAreActorTokens';
import { actorSessionViewsDropped } from './2026-11-30-actorSessionViewsDropped';
import { generationConversationWindow } from './2026-11-30-generationConversationWindow';
import { playbookCaseReusableSubject } from './2026-11-30-playbookCaseReusableSubject';
import { principalRevocationRevokedAt } from './2026-11-30-principalRevocationRevokedAt';
import { triggerActsFor } from './2026-11-30-triggerActsFor';
import { evaluationActionSplit } from './2026-12-01-evaluationActionSplit';
import { hierarchicalSrns } from './2026-12-02-hierarchicalSrns';
import { organizationRename } from './2026-12-02-organizationRename';
import { organizationTables } from './2026-12-02-organizationTables';
import { organizationTablesContracted } from './2026-12-03-organizationTablesContracted';
import { shareActionsContracted } from './2026-12-03-shareActionsContracted';
import { shareActionsNullable } from './2026-12-03-shareActionsNullable';
import { triggerActsForIssuedAtDropped } from './2026-12-03-triggerActsForIssuedAtDropped';
import { triggerGrantHolder } from './2026-12-03-triggerGrantHolder';
import { platformPriceRows } from './2026-12-06-platformPriceRows';
import { platformPriceRowsContracted } from './2026-12-06-platformPriceRowsContracted';
import { auditEntryIntents } from './2026-12-07-auditEntryIntents';
import { auditEntryIntentsContracted } from './2026-12-07-auditEntryIntentsContracted';
import { hierarchicalSrnsContracted } from './2026-12-09-hierarchicalSrnsContracted';
import { hierarchicalSrnSubTemplates } from './2026-12-09-hierarchicalSrnSubTemplates';
import { oauthConsentGrantsDropped } from './2026-12-09-oauthConsentGrantsDropped';
import { actorIdentities } from './2026-12-10-actorIdentities';
import { actorIdentitiesContracted } from './2026-12-10-actorIdentitiesContracted';
import { actorTokenPolicyIds } from './2026-12-10-actorTokenPolicyIds';
import { actorTokenPolicyIdsContracted } from './2026-12-10-actorTokenPolicyIdsContracted';
import { approvalItemResolverKindsDropped } from './2026-12-10-approvalItemResolverKindsDropped';
import { oauthConnectionSignInActor } from './2026-12-10-oauthConnectionSignInActor';
import { sessionConversationActor } from './2026-12-10-sessionConversationActor';
import { sessionConversationActorContracted } from './2026-12-10-sessionConversationActorContracted';
import { approvalsAreDecisions } from './2026-12-12-approvalsAreDecisions';

/**
 * The schema changes `sync` cannot make, in the order they run. Order is a
 * contract — a later migration may assume an earlier one has happened, and
 * nothing may assume the reverse. Here the rename meets tables whose `tags`
 * column the first migration has already converted.
 *
 * A name is the migration's identity in the ledger and is permanent: renaming
 * or removing one that has run anywhere leaves the ledger holding a name
 * nothing declares, and the runner refuses to start.
 *
 * Each name and file carries the change's date as a `YYYY-MM-DD-` prefix, so
 * `ls` and `migrate status` both read in the order they run. The prefix is a
 * label, not the ordering itself — this array is what the runner applies, and
 * `tests/unit/tests/migrations.test.ts` fails if the two disagree.
 *
 * Every entry declares `isApplied`, so adopting the ledger needs no operator
 * step — a database that already carries a change records it rather than
 * replaying it. `tests/unit/tests/migrations.test.ts` enforces that.
 */
export const MIGRATIONS: Migration[] = [
  memoryTagsToJsonb,
  memoriesRenameAndProvenance,
  memoryAssertionsAndSharedContent,
  memoryRulesFromAgentExtraction,
  memoryAssertionsDeclared,
  activityEntryGenerationId,
  orchestrationRunIdempotencyKey,
  orchestrationNodeExecutionDispatches,
  triggerToolContext,
  durableEventFirings,
  documentMetadataJsonb,
  documentVersions,
  memoryVersion,
  fileMetadataJsonb,
  tagBagGinIndexes,
  generationIdempotencyKey,
  apiKeySha256,
  foreignKeyNullability,
  orchestrationOutputMapping,
  usageEventGenerationPublicId,
  usageEventDocumentAndMemoryStore,
  usageEventDurablePublicIds,
  deciderToolBackend,
  evalRunDeciderVersions,
  evalGroupBy,
  usageEventPublisherProject,
  agentRecordsOutliveAgent,
  ingestionRulesOutliveConverter,
  shareCap,
  priceBookResource,
  generationInputModalities,
  decisionsOpenaiShape,
  conversationMessageIdempotencyDigest,
  onBehalfOf,
  runStatusVocabulary,
  principalPairs,
  failureReasonsStoredError,
  eventNames,
  playbookNodeIds,
  documentPendingEndUser,
  taskTransitionIdempotencyKey,
  approvalItemTaskPayload,
  taskTransitionWorkflowVersions,
  taskIdempotencyKey,
  playbookCaseActor,
  memoryContentNormalizedHash,
  listKeysetIndexes,
  modelFacingSchemasJson,
  definitionsKeepKeyOrder,
  payloadsKeepKeyOrder,
  generationActedAs,
  agentPolicyIds,
  triggerPolicyIds,
  webhookPolicyIds,
  policyProjectId,
  iamConditionKeys,
  principalBound,
  memoryActor,
  policyIdsPublic,
  agentRunAs,
  workAuthority,
  resourceGrants,
  generationProvenance,
  evalRunDefinition,
  expireWorkWithoutAuthority,
  evalRunCancelAction,
  usageEventModelAliases,
  evalRunVerdict,
  evalRunDropPassed,
  evalClaim,
  agentVersionClaims,
  agentVersionPromotionClaims,
  evalResultHumanLabel,
  formationParameterTypes,
  pinnedVersionsRequired,
  evalCriteria,
  evalRunScorerModels,
  scorerNamesRequired,
  taskTransitionActsFor,
  lexicalGinIndexes,
  recordActsFor,
  taskTransitionLink,
  projectGroupControlPolicyIds,
  projectGroupFixedPolicyIdsDropped,
  actorSessionsAreActorTokens,
  actorSessionViewsDropped,
  playbookCaseReusableSubject,
  principalRevocationRevokedAt,
  triggerActsFor,
  generationConversationWindow,
  evaluationActionSplit,
  hierarchicalSrns,
  organizationTables,
  organizationRename,
  organizationTablesContracted,
  shareActionsNullable,
  shareActionsContracted,
  triggerGrantHolder,
  triggerActsForIssuedAtDropped,
  platformPriceRows,
  platformPriceRowsContracted,
  auditEntryIntents,
  auditEntryIntentsContracted,
  oauthConsentGrantsDropped,
  hierarchicalSrnsContracted,
  hierarchicalSrnSubTemplates,
  sessionConversationActor,
  sessionConversationActorContracted,
  actorTokenPolicyIds,
  actorTokenPolicyIdsContracted,
  oauthConnectionSignInActor,
  approvalItemResolverKindsDropped,
  actorIdentities,
  actorIdentitiesContracted,
  approvalsAreDecisions,
];
