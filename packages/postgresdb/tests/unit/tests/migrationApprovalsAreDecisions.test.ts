import type { Sequelize } from '@ttoss/postgresdb';
import { createMigrationRunner } from '@ttoss/postgresdb';

// The built output, not `src`: Babel rejects a decorated `declare` field.
import { MIGRATIONS } from '../../../dist/index.cjs';
import { rewriteApprovalGrants } from '../../../src/migrations/approvalGrantRewrite';
import { createDatabase, dropDatabase, selectRows } from './migrationFixtures';

jest.setTimeout(180_000);

const DATABASE = `naturali_engine_migration_approvals_are_decisions_${process.pid}`;
const NAME = '2026-12-12-approvals-are-decisions';

const runnerFor = (args: { client: Sequelize }) => {
  return createMigrationRunner({
    migrations: MIGRATIONS,
    sequelize: args.client,
    log: () => {
      return undefined;
    },
  });
};

const answerFor = (sourceType: string, extra: object = {}) => {
  return {
    effect: 'Allow',
    action: ['deciders:AnswerDecision'],
    ...extra,
    condition: { StringEquals: { 'deciders:SourceType': sourceType } },
  };
};

describe('rewriteApprovalGrants', () => {
  test('each read names the deciders read that reaches the same wait', () => {
    expect(
      rewriteApprovalGrants({
        statement: [
          {
            effect: 'Allow',
            action: [
              'agents:GetAgent',
              'approvals:GetApproval',
              'approvals:ListApprovals',
              'approvals:ListApprovalRecurrences',
            ],
          },
        ],
      })
    ).toEqual({
      statement: [
        {
          effect: 'Allow',
          action: [
            'agents:GetAgent',
            'deciders:GetDecision',
            'deciders:ListDecisions',
            'deciders:ListDecisionRecurrences',
          ],
        },
      ],
    });
  });

  test('resolving becomes answering, once per producer', () => {
    expect(
      rewriteApprovalGrants({
        statement: [
          {
            effect: 'Allow',
            action: ['approvals:ResolveApproval'],
            resource: ['srn:project/proj_A/approval/*'],
          },
        ],
      })
    ).toEqual({
      statement: ['generation', 'orchestration_run', 'task'].map((type) => {
        return answerFor(type, {
          resource: ['srn:project/proj_A/decision/*'],
        });
      }),
    });
  });

  test('a wildcard on the module reaches every action', () => {
    const { statement } = rewriteApprovalGrants({
      statement: [{ effect: 'Deny', action: ['approvals:*'] }],
    }) as { statement: Array<{ effect: string; action: string[] }> };
    expect(statement[0]).toEqual({
      effect: 'Deny',
      action: [
        'deciders:GetDecision',
        'deciders:ListDecisions',
        'deciders:ListDecisionRecurrences',
      ],
    });
    expect(statement.slice(1)).toEqual(
      ['generation', 'orchestration_run', 'task'].map((type) => {
        return { ...answerFor(type), effect: 'Deny' };
      })
    );
  });

  test('a statement naming no approvals action stays as it is', () => {
    const doc = { statement: [{ effect: 'Allow', action: ['*'] }] };
    expect(rewriteApprovalGrants(doc)).toEqual(doc);
  });
});

afterAll(async () => {
  await dropDatabase(DATABASE);
});

describe(NAME, () => {
  let client: Sequelize;

  beforeAll(async () => {
    client = await createDatabase(DATABASE);
    await client.query(`
      CREATE TABLE orchestration_runs (
        id serial PRIMARY KEY, public_id varchar(32));
      INSERT INTO orchestration_runs (public_id) VALUES ('orun_1');
      CREATE TYPE origin_enum AS ENUM ('node', 'tool_call', 'task_transition');
      CREATE TABLE approval_items (
        id serial PRIMARY KEY, public_id varchar(32), project_id integer,
        origin origin_enum, status varchar(16), proposed_action json,
        reasoning text, evidence json, predicted_impact text,
        expires_at timestamptz, dedup_key varchar(255),
        orchestration_run_id integer, node_id varchar(255),
        generation_id varchar(32), session_id varchar(32),
        agent_id varchar(32), task_id varchar(32),
        task_transition varchar(255), idempotency_key varchar(255),
        idempotency_digest varchar(64), task_payload jsonb,
        policy_version varchar(64), previous_item_id varchar(32),
        created_at timestamptz, updated_at timestamptz);
      INSERT INTO approval_items VALUES
        (1, 'apr_node', 7, 'node', 'pending',
         '{"toolId":"tool_1","arguments":{"amount":800}}', 'why', NULL, NULL,
         now() + interval '1 day', NULL, 1, 'review', NULL, NULL, NULL, NULL,
         NULL, NULL, NULL, NULL, NULL, NULL, now(), now()),
        (2, 'apr_call', 7, 'tool_call', 'pending',
         '{"toolId":"tool_1","arguments":{}}', NULL, NULL, NULL,
         now() + interval '1 day', 'dk', NULL, NULL, 'gen_1', 'sess_1',
         'agt_1', NULL, NULL, NULL, NULL, NULL, NULL, NULL, now(), now()),
        (3, 'apr_task', 7, 'task_transition', 'pending', NULL, NULL, NULL,
         NULL, now() + interval '1 day', NULL, NULL, NULL, NULL, NULL, NULL,
         'task_1', 'deliver', 'idem', 'digest', '{"a":1}', NULL, NULL,
         now(), now()),
        (4, 'apr_done', 7, 'tool_call', 'approved', NULL, NULL, NULL, NULL,
         now(), NULL, NULL, NULL, 'gen_2', NULL, NULL, NULL, NULL, NULL, NULL,
         NULL, NULL, NULL, now(), now());
      CREATE TABLE decisions (
        id serial PRIMARY KEY, public_id varchar(32) NOT NULL,
        project_id integer NOT NULL, questions json, status varchar(255),
        answerer_type varchar(16), expires_at timestamptz,
        created_at timestamptz, updated_at timestamptz);
      CREATE TABLE policies (id serial PRIMARY KEY, document json NOT NULL);
      INSERT INTO policies (document) VALUES
        ('{"statement":[{"effect":"Allow","action":["approvals:GetApproval"]}]}');
    `);
    await runnerFor({ client }).run({ names: [NAME] });
  });

  afterAll(async () => {
    await client?.close();
  });

  test('every pending approval becomes a pending decision under its id', async () => {
    expect(
      await selectRows({
        client,
        sql: `SELECT public_id, status, answerer_type, source_type, source_id,
                     source_node, source_transition, source_agent_id,
                     source_session_id, dedup_key, idempotency_key,
                     reasoning, questions::text AS questions
                FROM decisions ORDER BY public_id`,
      })
    ).toEqual([
      expect.objectContaining({
        public_id: 'apr_call',
        status: 'pending',
        answerer_type: 'person',
        source_type: 'generation',
        source_id: 'gen_1',
        source_agent_id: 'agt_1',
        source_session_id: 'sess_1',
        dedup_key: 'dk',
      }),
      expect.objectContaining({
        public_id: 'apr_node',
        source_type: 'orchestration_run',
        source_id: 'orun_1',
        source_node: 'review',
        reasoning: 'why',
        questions:
          '[{"type":"approval","name":"approval","instructions":"Approve or reject the proposed action."}]',
      }),
      expect.objectContaining({
        public_id: 'apr_task',
        source_type: 'task',
        source_id: 'task_1',
        source_transition: 'deliver',
        idempotency_key: 'idem',
      }),
    ]);
  });

  test('stored approvals grants name the deciders actions', async () => {
    expect(
      await selectRows({ client, sql: 'SELECT document FROM policies' })
    ).toEqual([
      {
        document: {
          statement: [{ effect: 'Allow', action: ['deciders:GetDecision'] }],
        },
      },
    ]);
  });

  test('a second run is a no-op', async () => {
    const result = await runnerFor({ client }).run({ names: [NAME] });
    expect(result.applied).toEqual([]);
    expect(
      await selectRows({
        client,
        sql: 'SELECT count(*)::int AS n FROM decisions',
      })
    ).toEqual([{ n: 3 }]);
  });
});
