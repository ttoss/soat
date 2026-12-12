import {
  type FormationModuleFixtures,
  setupFormationModuleFixtures,
} from '../../fixtures/formationModules';
import { authenticatedTestClient } from '../../testClient';

// A guardrail declared in a formation carries the REST document's
// `expires_in`, and the class-C approval it files expires on that window.

const EXPIRES_IN = 7200;

let fx: FormationModuleFixtures;

beforeAll(async () => {
  fx = await setupFormationModuleFixtures({ prefix: 'fmguardexp' });
});

const physicalIdOf = (
  resources: { logical_id: string; physical_resource_id: string }[],
  logicalId: string
): string => {
  const resource = resources.find((candidate) => {
    return candidate.logical_id === logicalId;
  });
  if (!resource) throw new Error(`no resource ${logicalId}`);
  return resource.physical_resource_id;
};

test('a formation guardrail with expires_in files approvals on that window', async () => {
  const client = authenticatedTestClient(fx.adminToken);
  const deployed = await client.post('/api/v1/formations').send({
    project_id: fx.projectId,
    name: 'guardrail-expiry',
    template: {
      resources: {
        Guard: {
          type: 'guardrail',
          properties: {
            name: 'Windowed Guardrail',
            class: 'C',
            expires_in: EXPIRES_IN,
          },
        },
        Act: {
          type: 'tool',
          properties: {
            name: 'windowed-act',
            type: 'http',
            execute: { url: 'https://example.com/act', method: 'POST' },
            guardrail_ids: [{ ref: 'Guard' }],
          },
        },
      },
    },
  });
  expect(deployed.body.error).toBeNull();
  expect(deployed.status).toBe(201);
  const guardrailId = physicalIdOf(deployed.body.resources, 'Guard');
  const toolId = physicalIdOf(deployed.body.resources, 'Act');

  const guardrail = await client.get(`/api/v1/guardrails/${guardrailId}`);
  expect(guardrail.body.document).toMatchObject({ expires_in: EXPIRES_IN });

  const orchestration = await client.post('/api/v1/orchestrations').send({
    name: 'Windowed Formation Pipeline',
    project_id: fx.projectId,
    nodes: [{ id: 'act', type: 'tool', tool_id: toolId, input_mapping: {} }],
    edges: [],
  });
  expect(orchestration.status).toBe(201);
  const run = await client.post('/api/v1/orchestration-runs').send({
    wait: true,
    orchestration_id: orchestration.body.id,
    input: {},
  });
  expect(run.body.status).toBe('awaiting_input');

  const approval = await client.get(
    `/api/v1/decisions/${run.body.required_action.decision_id}`
  );
  const windowSeconds =
    (new Date(approval.body.expires_at).getTime() -
      new Date(approval.body.created_at).getTime()) /
    1000;
  expect(Math.abs(windowSeconds - EXPIRES_IN)).toBeLessThan(120);
});

test('a formation guardrail refuses a non-positive expires_in at that field', async () => {
  const res = await authenticatedTestClient(fx.adminToken)
    .post('/api/v1/formations/validate')
    .send({
      template: {
        resources: {
          Guard: {
            type: 'guardrail',
            properties: { name: 'Bad Window', class: 'C', expires_in: 0 },
          },
        },
      },
    });

  expect(res.status).toBe(200);
  expect(res.body.valid).toBe(false);
  expect(
    res.body.errors.map((error: { path: string }) => {
      return error.path;
    })
  ).toEqual(['resources.Guard.properties.expires_in']);
});
