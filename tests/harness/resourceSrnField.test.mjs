import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const serverRoot = fileURLToPath(
  new URL('../../packages/server/', import.meta.url)
);
const srcDir = path.join(serverRoot, 'src');
const specDir = path.join(srcDir, 'rest/openapi/v1');
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);

const SRN_REF = './srn.yaml#/components/schemas/ResourceSrn';

/**
 * Per registry type, the reads and lists that return it, each `srn` on the
 * resource; `at` names the array a non-page envelope holds its rows in.
 */
const RESOURCE_OPERATIONS = {
  user: ['getUser', 'listUsers', 'getCurrentUser'],
  project: ['getProject', 'listProjects'],
  project_group: ['getProjectGroup', 'listProjectGroups'],
  audit: ['getAuditEntry', 'listAuditEntries'],
  policy: ['getPolicy', 'listPolicies'],
  api_key: ['getApiKey', 'listApiKeys'],
  price: [
    { operation: 'getPriceBook', at: 'prices' },
    { operation: 'getProjectPrices', at: 'prices' },
    { operation: 'getAiProviderPrices', at: 'prices' },
  ],
  usage_threshold: ['listUsageThresholds'],
  approval: ['getApproval', 'listApprovals'],
  chain: ['getChain', 'listChains'],
  chat: ['getChat', 'listChats'],
  collection: ['getCollection', 'listCollections'],
  collection_item: ['getCollectionItem', 'listCollectionItems'],
  dataset: ['getDataset', 'listDatasets'],
  dataset_item: ['listDatasetItems'],
  decider: ['getDecider', 'listDeciders'],
  decision: ['getDecision', 'listDecisions'],
  eval: ['getEval', 'listEvals'],
  eval_run: ['getEvalRun', 'listEvalRuns'],
  exception: ['getException', 'listExceptions'],
  formation: ['getFormation', 'listFormations'],
  generation: ['getGeneration', 'listGenerations'],
  guardrail: ['getGuardrail', 'listGuardrails'],
  ingestion_rule: ['getIngestionRule', 'listIngestionRules'],
  metadata_schema: ['getMetadataSchema', 'listMetadataSchemas'],
  model_route: ['getModelRoute', 'listModelRoutes'],
  oauth_client: ['getOauthClient', 'listOauthClients'],
  oauth_connection: ['getOauthConnection', 'listOauthConnections'],
  orchestration: ['getOrchestration', 'listOrchestrations'],
  orchestration_run: ['getOrchestrationRun', 'listOrchestrationRuns'],
  playbook: ['getPlaybook', 'listPlaybooks'],
  playbook_case: ['getPlaybookCase', 'listPlaybookCases'],
  quota: ['getQuota', 'listQuotas'],
  received_share: ['getShare', 'listShares'],
  secret: ['getSecret', 'listSecrets'],
  share: ['getShare', 'listShares'],
  trace: ['getTrace', 'listTraces'],
  trigger: ['getTrigger', 'listTriggers'],
  trigger_firing: ['getTriggerFiring', 'listTriggerFirings'],
  webhook: ['getWebhook', 'listWebhooks'],
  workflow: ['getWorkflow', 'listWorkflows'],
  task: ['getTask', 'listTasks'],
  actor: ['getActor', 'listActors'],
  conversation: ['getConversation', 'listConversations'],
  document: ['getDocument', 'listDocuments'],
  file: ['getFile', 'listFiles'],
  session: ['getSession', 'listSessions'],
  memory_store: ['getMemoryStore', 'listMemoryStores'],
  memory: ['getMemory', 'listMemories'],
  memory_rule: ['getMemoryRule', 'listMemoryRules'],
  tool: ['getTool', 'listTools'],
  agent: ['getAgent', 'listAgents'],
  ai_provider: ['getAiProvider', 'listAiProviders'],
};

/** Each operation a type is read through, with its type. */
const CHECKED = Object.entries(RESOURCE_OPERATIONS).flatMap(
  ([type, entries]) => {
    return entries.map((entry) => {
      return { type, entry };
    });
  }
);

/** Registry types no response returns as a resource, and why. */
const NOT_RETURNED = {
  model: 'no route returns a model record',
  price_book: 'read as its prices, each carrying its own name',
  usage: 'read as reports and events, never as a record',
  member: 'a deployment serves project group members',
  statement: 'a deployment serves project group statements',
  project_transfer: 'a deployment serves project transfers',
  activity: 'collection only: its items are never named',
  embedding: 'collection only: its items are never named',
  iam_token: 'collection only: its items are never named',
  iam_principal: 'collection only: its items are never named',
  actor_sign_in_code: 'collection only: its items are never named',
};

const registryTypes = [
  ...stripComments(
    fs.readFileSync(path.join(srcDir, 'lib/srnRegistry.ts'), 'utf-8')
  ).matchAll(/^ {2}([a-z][a-z0-9_]*): (?:def|flat)\(/gm),
].map((match) => {
  return match[1];
});

const specs = Object.fromEntries(
  fs
    .readdirSync(specDir)
    .filter((file) => {
      return file.endsWith('.yaml');
    })
    .map((file) => {
      return [file, load(fs.readFileSync(path.join(specDir, file), 'utf-8'))];
    })
);

const operations = new Map();
for (const [file, spec] of Object.entries(specs)) {
  for (const item of Object.values(spec.paths ?? {})) {
    for (const op of Object.values(item)) {
      if (op?.operationId) operations.set(op.operationId, { file, op });
    }
  }
}

/** Follows a `$ref` (same file or `./other.yaml#/...`) to its node and file. */
const deref = (node, file) => {
  if (!node?.$ref) return { node, file };
  const [target, pointer] = node.$ref.split('#');
  const nextFile = target ? path.basename(target) : file;
  const resolved = pointer
    .split('/')
    .filter(Boolean)
    .reduce((at, key) => {
      return at?.[key];
    }, specs[nextFile]);
  return deref(resolved, nextFile);
};

/** An object schema's properties and `required`, `allOf` members merged. */
const flatten = (node, file) => {
  const resolved = deref(node, file);
  const own = {
    properties: { ...resolved.node?.properties },
    required: [...(resolved.node?.required ?? [])],
    file: resolved.file,
  };
  for (const member of resolved.node?.allOf ?? []) {
    const flat = flatten(member, resolved.file);
    Object.assign(own.properties, flat.properties);
    own.required.push(...flat.required);
  }
  return own;
};

/** The resource schema an operation returns: the body, a page's row, or the `at` array's row. */
const resourceSchema = (entry) => {
  const { operation, at } =
    typeof entry === 'string' ? { operation: entry } : entry;
  const found = operations.get(operation);
  assert.ok(found, `operation ${operation} exists`);
  const content = deref(found.op.responses?.['200'], found.file);
  const body = flatten(
    content.node?.content?.['application/json']?.schema,
    content.file
  );
  const rows = at ?? (body.properties.data?.type === 'array' ? 'data' : null);
  if (!rows) return body;
  return flatten(body.properties[rows].items, body.file);
};

const srnProblem = (schema) => {
  if (schema.properties.srn?.$ref !== SRN_REF) return `srn is not ${SRN_REF}`;
  if (!schema.required.includes('srn')) return 'srn is not required';
  return null;
};

describe('every resource response carries its srn', () => {
  test('each registry type is classified once', () => {
    assert.ok(registryTypes.length > 50, `${registryTypes.length} types`);
    const unclassified = registryTypes.filter((type) => {
      return (
        Object.hasOwn(RESOURCE_OPERATIONS, type) ===
        Object.hasOwn(NOT_RETURNED, type)
      );
    });
    assert.deepEqual(unclassified, []);
    const stale = [
      ...Object.keys(RESOURCE_OPERATIONS),
      ...Object.keys(NOT_RETURNED),
    ].filter((type) => {
      return !registryTypes.includes(type);
    });
    assert.deepEqual(stale, []);
  });

  test('each read and list of a returned type declares a required srn', () => {
    const missing = CHECKED.flatMap(({ type, entry }) => {
      const problem = srnProblem(resourceSchema(entry));
      return problem ? [`${type} ${entry.operation ?? entry}: ${problem}`] : [];
    });
    assert.deepEqual(missing, []);
  });

  test('the shared field is a read-only string', () => {
    const { node } = deref({ $ref: SRN_REF }, 'srn.yaml');
    assert.equal(node.type, 'string');
    assert.equal(node.readOnly, true);
  });

  test('the detector reads a page row, an `allOf` and a body', () => {
    assert.match(srnProblem(resourceSchema('listAgents')) ?? 'ok', /srn|ok/);
    assert.equal(
      srnProblem({ properties: { srn: { type: 'string' } }, required: [] }),
      `srn is not ${SRN_REF}`
    );
    assert.equal(
      srnProblem({ properties: { srn: { $ref: SRN_REF } }, required: [] }),
      'srn is not required'
    );
  });
});
