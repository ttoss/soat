import createDebug from 'debug';

import { DomainError } from '../errors';
import { servedMemoryOwner } from './actorOwnership';
import { readKnowledgeConfig } from './agentKnowledgeConfig';
import { hasKnowledgeFilters, knowledgeScopes } from './agentKnowledgeScopes';
import type { EmbeddingBilling } from './embedding';
import { type KnowledgeResult, searchKnowledge } from './knowledge';
import type { KnowledgeSearchPolicy } from './knowledgeSearchPolicy';
import {
  caseDefinition,
  type PlaybookCaseRow,
  playbookCases,
} from './playbookCaseStore';
import type { PlaybookDefinition } from './playbookDefinition';
import { nodeKnowledgeConfig } from './playbookKnowledge';
import { playbooks } from './playbooks';
import { playbookVersionStore } from './playbookVersionSnapshot';
import { parsePlaybookDefinition } from './playbookWire';
import { toResourceRef } from './resourceVersions';

const log = createDebug('naturali-engine:playbookKnowledgeSearch');

/** What the caller asks of a playbook's knowledge. */
export type PlaybookKnowledgeQuery = {
  node: unknown;
  query?: string;
  limit?: number;
  minScore?: number;
};

/** How a search reads: the knowledge policy and who pays for the query. */
export type KnowledgeSearchAccess = {
  policy: KnowledgeSearchPolicy;
  embeddingBilling: EmbeddingBilling;
};

const readNode = (args: {
  definition: PlaybookDefinition;
  node: unknown;
}): string | null => {
  if (args.node === undefined || args.node === null) return null;
  const found =
    typeof args.node === 'string' &&
    args.definition.nodes.some((node) => {
      return node.id === args.node;
    });
  if (!found) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'node_id must name a node of the playbook version.',
      { node_id: args.node }
    );
  }
  return args.node as string;
};

/**
 * One search for both routes: the definition's knowledge, the node's merged
 * over it, read under the access's policy. The body narrows the ranking, never
 * the declared sources.
 */
const searchDefinitionKnowledge = async (args: {
  definition: PlaybookDefinition;
  nodeId: string | null;
  ask: PlaybookKnowledgeQuery;
  projectId: number;
  access: KnowledgeSearchAccess;
  actorId?: string;
}): Promise<KnowledgeResult[]> => {
  const node = args.definition.nodes.find((candidate) => {
    return candidate.id === args.nodeId;
  });
  const config = readKnowledgeConfig(
    nodeKnowledgeConfig({
      playbook: args.definition.knowledge,
      node: node?.knowledge,
    })
  );
  if (!config) return [];
  if (!args.ask.query && !hasKnowledgeFilters(config)) return [];

  const [scope] = knowledgeScopes({
    merged: config,
    stored: config,
    storedPolicy: args.access.policy,
  });
  if (!scope) return [];

  return searchKnowledge({
    projectIds: [args.projectId],
    embeddingBilling: args.access.embeddingBilling,
    query: args.ask.query,
    ...scope,
    owner: servedMemoryOwner(args.actorId),
    minSimilarity: args.ask.minScore ?? config.minScore,
    rrfK: config.rrfK,
    recencyHalfLifeDays: config.recencyHalfLifeDays,
    limit: args.ask.limit ?? config.limit,
  });
};

/** A case's knowledge, from the version the case is on. */
export const searchPlaybookCaseKnowledge = async (args: {
  projectIds?: number[];
  id: string;
  ask: PlaybookKnowledgeQuery;
  access: (row: PlaybookCaseRow) => Promise<KnowledgeSearchAccess>;
}) => {
  log('searchPlaybookCaseKnowledge: id=%s node=%s', args.id, args.ask.node);
  const row = await playbookCases.getByPublicId(args);
  const definition = await caseDefinition({ row });
  const nodeId = readNode({ definition, node: args.ask.node });
  const results = await searchDefinitionKnowledge({
    definition,
    nodeId,
    ask: args.ask,
    projectId: row.projectId,
    access: await args.access(row),
    actorId: row.actor?.publicId,
  });
  return {
    case_id: row.publicId,
    node_id: nodeId,
    playbook_version: row.playbookVersion,
    results,
  };
};

/** A playbook's knowledge, from `version` or the current one. */
export const searchPlaybookKnowledge = async (args: {
  projectIds?: number[];
  id: string;
  version?: number;
  ask: PlaybookKnowledgeQuery;
  access: (projectId: number) => Promise<KnowledgeSearchAccess>;
}) => {
  log('searchPlaybookKnowledge: id=%s version=%s', args.id, args.version);
  const row = await playbooks.getByPublicId(args);
  const version = args.version ?? row.version;
  const archived = await playbookVersionStore.findVersionRow({
    resource: toResourceRef(row),
    version,
  });
  const definition = parsePlaybookDefinition({
    definition: playbookVersionStore.readArchivedConfig(archived).definition,
  });
  const nodeId = readNode({ definition, node: args.ask.node });
  const results = await searchDefinitionKnowledge({
    definition,
    nodeId,
    ask: args.ask,
    projectId: row.projectId,
    access: await args.access(row.projectId),
  });
  return {
    playbook_id: row.publicId,
    node_id: nodeId,
    playbook_version: version,
    results,
  };
};
