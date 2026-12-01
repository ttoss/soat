import fs from 'node:fs';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { storageDir } from '../../setupTests';
import { authenticatedTestClient, loginAs } from '../../testClient';

/**
 * A formation writes a path-addressed resource through the same path check as
 * the REST routes: a create asks on the path it writes, a move asks on its
 * destination, and a version restore asks on the path it restores. A path
 * that cannot be read is judged on every path before it is refused as invalid.
 */
describe('Path-addressed writes - formations and restores', () => {
  let adminToken: string;
  let projectId: string;
  let pathToken: string;

  const PATH_ACTIONS = [
    'documents:CreateDocument',
    'documents:UpdateDocument',
    'documents:GetDocument',
    'documents:RestoreDocumentVersion',
    'files:CreateFile',
    'files:UpdateFileMetadata',
  ];

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'formpathwrites',
      policyActions: ['documents:GetDocument'],
    });
    adminToken = setup.adminToken;
    projectId = setup.projectId;

    const userRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/users')
      .send({ username: 'formpathwritespathuser', password: 'formpathpass' });
    expect(userRes.status).toBe(201);
    const policyRes = await authenticatedTestClient(adminToken)
      .post('/api/v1/policies')
      .send({
        document: {
          statement: [
            {
              effect: 'Allow',
              action: PATH_ACTIONS,
              resource: [
                `srn:project/${projectId}/path/allowed/*`,
                `srn:project/${projectId}/path/allowed/*`,
              ],
            },
            // A formation update asks on the resource's id first; the
            // destination path is what the move check then decides.
            {
              effect: 'Allow',
              action: ['documents:UpdateDocument', 'files:UpdateFileMetadata'],
              resource: [
                `srn:project/${projectId}/document/doc_*`,
                `srn:project/${projectId}/file/file_*`,
              ],
            },
            {
              effect: 'Allow',
              action: [
                'formations:CreateFormation',
                'formations:UpdateFormation',
                'formations:GetFormation',
              ],
              resource: ['*'],
            },
          ],
        },
      });
    expect(policyRes.status).toBe(201);
    await authenticatedTestClient(adminToken)
      .put(`/api/v1/users/${userRes.body.id}/policies`)
      .send({ policy_ids: [policyRes.body.id] });
    await authenticatedTestClient(adminToken)
      .post(`/api/v1/projects/${projectId}/members`)
      .send({ user_id: userRes.body.id });
    pathToken = await loginAs('formpathwritespathuser', 'formpathpass');
  });

  afterAll(() => {
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  const createFormation = (args: { resources: Record<string, unknown> }) => {
    return authenticatedTestClient(pathToken)
      .post('/api/v1/formations')
      .send({
        project_id: projectId,
        name: `path-${Math.random()}`.replace('.', ''),
        template: { resources: args.resources },
      });
  };

  const physicalId = (body: {
    resources: { logical_id: string; physical_resource_id: string }[];
  }) => {
    return body.resources[0].physical_resource_id;
  };

  const docAt = (path: string) => {
    return { Doc: { type: 'document', properties: { content: 'body', path } } };
  };

  const fileAt = (prefix: string, filename: string) => {
    return { File: { type: 'file', properties: { prefix, filename } } };
  };

  describe('document', () => {
    test('a create under a granted directory is admitted', async () => {
      const res = await createFormation({
        resources: docAt(`/allowed/form-${Math.random()}.txt`),
      });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
    });

    test('a create outside the granted directory is refused', async () => {
      const res = await createFormation({
        resources: docAt(`/other/form-${Math.random()}.txt`),
      });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('an update moving the document outside the grant is refused', async () => {
      const from = `/allowed/move-${Math.random()}.txt`;
      const created = await createFormation({ resources: docAt(from) });
      expect(created.status).toBe(201);
      const docId = physicalId(created.body);

      const res = await authenticatedTestClient(pathToken)
        .put(`/api/v1/formations/${created.body.id}`)
        .send({
          template: { resources: docAt(`/other/moved-${Math.random()}.txt`) },
        });
      expect(res.status).toBe(200);
      expect(res.body.error.code).toBe('FORBIDDEN');

      const doc = await authenticatedTestClient(adminToken).get(
        `/api/v1/documents/${docId}`
      );
      expect(doc.body.path).toBe(from);
    });

    test('an update moving the document within the grant is admitted', async () => {
      const created = await createFormation({
        resources: docAt(`/allowed/stay-${Math.random()}.txt`),
      });
      const to = `/allowed/sub/moved-${Math.random()}.txt`;
      const res = await authenticatedTestClient(pathToken)
        .put(`/api/v1/formations/${created.body.id}`)
        .send({ template: { resources: docAt(to) } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('active');
    });
  });

  describe('file', () => {
    test('a create outside the granted directory is refused', async () => {
      const res = await createFormation({
        resources: fileAt('/other', `form-${Math.random()}.txt`),
      });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('a create under a granted directory is admitted', async () => {
      const res = await createFormation({
        resources: fileAt('/allowed', `form-${Math.random()}.txt`),
      });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('active');
    });

    test('an update moving the file outside the grant is refused', async () => {
      const filename = `move-${Math.random()}.txt`;
      const created = await createFormation({
        resources: fileAt('/allowed', filename),
      });
      expect(created.status).toBe(201);
      const fileId = physicalId(created.body);

      const res = await authenticatedTestClient(pathToken)
        .put(`/api/v1/formations/${created.body.id}`)
        .send({ template: { resources: fileAt('/other', filename) } });
      expect(res.status).toBe(200);
      expect(res.body.error.code).toBe('FORBIDDEN');

      const file = await authenticatedTestClient(adminToken).get(
        `/api/v1/files/${fileId}`
      );
      expect(file.body.path).toBe(`/allowed/${filename}`);
    });
  });

  describe('PATCH /documents/{document_id}', () => {
    const createAllowedDoc = async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'body',
          path: `/allowed/unreadable-${Math.random()}.txt`,
        });
      expect(created.status).toBe(201);
      return created.body.id as string;
    };

    test('a move to an unreadable path is judged on every path', async () => {
      const docId = await createAllowedDoc();
      const res = await authenticatedTestClient(pathToken)
        .patch(`/api/v1/documents/${docId}`)
        .send({ path: '/../escape.txt' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    test('a move to an unreadable path is refused as invalid once allowed', async () => {
      const docId = await createAllowedDoc();
      const res = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/documents/${docId}`)
        .send({ path: '/../escape.txt' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /documents/{document_id}/versions/{version}/restore', () => {
    test('restoring a path outside the grant is refused', async () => {
      const created = await authenticatedTestClient(adminToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'body',
          path: `/other/restore-${Math.random()}.txt`,
        });
      expect(created.status).toBe(201);
      const moved = await authenticatedTestClient(adminToken)
        .patch(`/api/v1/documents/${created.body.id}`)
        .send({ path: `/allowed/restore-${Math.random()}.txt` });
      expect(moved.status).toBe(200);

      const res = await authenticatedTestClient(pathToken)
        .post(`/api/v1/documents/${created.body.id}/versions/1/restore`)
        .send({});
      expect(res.status).toBe(403);
    });
  });
});
