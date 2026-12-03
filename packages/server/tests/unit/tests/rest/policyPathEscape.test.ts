import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { authenticatedTestClient } from '../../testClient';

/**
 * A path segment in a resource pattern spells each character as its one
 * canonical escape; any other spelling names no path, so writing it is
 * refused rather than stored as a statement that matches nothing.
 */
describe('a policy path segment spells each character canonically', () => {
  let adminToken: string;
  let projectId: string;

  const client = () => {
    return authenticatedTestClient(adminToken);
  };

  const documentOn = (segment: string) => {
    return {
      statement: [
        {
          effect: 'Allow',
          action: ['files:GetFile'],
          resource: [`srn:project/${projectId}/path/drafts/${segment}`],
        },
      ],
    };
  };

  const formationOn = (segment: string) => {
    return {
      resources: {
        Res: { type: 'policy', properties: { document: documentOn(segment) } },
      },
    };
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'polpathesc',
      policyActions: [],
      createNoPermUser: false,
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;
  });

  const refused = ['%41', 'a%2Fb', '%C3', '%C3*', 'caf%C3', 'a@b'];

  describe('POST /api/v1/policies', () => {
    test.each(refused)(
      "'%s' is 400 naming statement and segment",
      async (segment) => {
        const res = await client()
          .post('/api/v1/policies')
          .send({ project_id: projectId, document: documentOn(segment) });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(res.body.error)).toContain('statement[0]');
        expect(JSON.stringify(res.body.error)).toContain(`'${segment}'`);
      }
    );

    test.each(['what%3F.md', '%C3%A9', 'caf?', '*.pdf'])(
      "'%s' is accepted",
      async (segment) => {
        const res = await client()
          .post('/api/v1/policies')
          .send({ project_id: projectId, document: documentOn(segment) });

        expect(res.status).toBe(201);
      }
    );
  });

  describe('PUT /api/v1/policies/:policy_id', () => {
    test("'%41' is 400", async () => {
      const created = await client()
        .post('/api/v1/policies')
        .send({ project_id: projectId, document: documentOn('a') });
      expect(created.status).toBe(201);

      const res = await client()
        .put(`/api/v1/policies/${created.body.id}`)
        .send({ document: documentOn('%41') });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/v1/formations/plan', () => {
    test("a formation policy with '%2F' is 400", async () => {
      const res = await client()
        .post('/api/v1/formations/plan')
        .send({ project_id: projectId, template: formationOn('a%2Fb') });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    test("a formation policy with '%3F' is accepted", async () => {
      const res = await client()
        .post('/api/v1/formations/plan')
        .send({ project_id: projectId, template: formationOn('what%3F.md') });

      expect(res.status).toBe(200);
    });
  });
});
