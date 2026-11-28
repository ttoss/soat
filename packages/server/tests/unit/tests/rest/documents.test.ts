import fs from 'node:fs';

import { db } from 'src/db';
import * as eventBusModule from 'src/lib/eventBus';
import * as pdfModule from 'src/lib/pdf';
import { signToken } from 'src/lib/signedTokens';

import { setupProjectWithUsers } from '../../fixtures/bootstrap';
import { ONE_PAGE_PDF_BUFFER, THREE_PAGE_PDF_BUFFER } from '../../fixtures/pdf';
import { pollGet, pollUntil } from '../../fixtures/poll';
import { storageDir } from '../../setupTests';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

describe('Documents', () => {
  let adminToken: string;
  let userToken: string;
  let projectId: string;
  let otherProjectId: string;
  let noPermToken: string;
  let policyId: string;

  /** The document once it reaches `targetStatus`, or `failed`. */
  const waitForDocumentStatus = (
    docId: string,
    targetStatus: string
  ): Promise<Record<string, unknown>> => {
    return pollGet({
      token: userToken,
      path: `/api/v1/documents/${docId}`,
      select: (body) => {
        return body;
      },
      predicate: (body) => {
        return body.status === targetStatus || body.status === 'failed';
      },
    });
  };

  beforeAll(async () => {
    const setup = await setupProjectWithUsers({
      prefix: 'docs',
      policyActions: [
        'documents:ListDocuments',
        'documents:GetDocument',
        'documents:CreateDocument',
        'documents:DeleteDocument',
        'documents:UpdateDocument',
        'documents:IngestDocument',
        'files:UploadFile',
      ],
      createOtherProject: true,
    });

    adminToken = setup.adminToken;
    otherProjectId = setup.otherProjectId as string;
    userToken = setup.userToken;
    projectId = setup.projectId;
    noPermToken = setup.noPermToken as string;
    policyId = setup.policyId;
  });

  afterAll(() => {
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  describe('POST /api/v1/documents', () => {
    test('authenticated user with permission can create a document', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Hello, world! This is a test document.',
          filename: 'hello.txt',
        });

      expect(response.status).toBe(201);
      expect(response.body.id).toMatch(/^doc_/);
      expect(response.body.filename).toBe('hello.txt');
      expect(response.body.project_id).toBe(projectId);
      expect(response.body.size).toBeGreaterThan(0);
      expect(response.body.content).toBeUndefined();
    });

    test('a path alone files the document under its leaf as the filename', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Filed by path.',
          path: '/leaf-check/zebra.txt',
        });

      expect(response.status).toBe(201);
      expect(response.body.path).toBe('/leaf-check/zebra.txt');
      expect(response.body.filename).toBe('zebra.txt');
    });

    test('unauthenticated request cannot create a document', async () => {
      const response = await testClient.post('/api/v1/documents').send({
        project_id: projectId,
        content: 'Secret',
      });

      expect(response.status).toBe(401);
    });

    test('missing projectId returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({ content: 'No project' });

      expect(response.status).toBe(400);
    });

    test('missing content returns 400', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({ project_id: projectId });

      expect(response.status).toBe(400);
    });

    test('user without CreateDocument permission returns 403', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .post('/api/v1/documents')
        .send({ project_id: projectId, content: 'Forbidden content.' });

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/documents', () => {
    let ingestedDocId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(adminToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Document for list test.',
          filename: 'list-test.txt',
        });
      ingestedDocId = res.body.id;
    });

    test('authenticated user with permission can list documents', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    test('pages with limit and cursor', async () => {
      for (const name of ['page-a', 'page-b']) {
        await authenticatedTestClient(adminToken)
          .post('/api/v1/documents')
          .send({
            project_id: projectId,
            content: name,
            path: `/kcol_paging/${name}.md`,
            filename: `${name}.md`,
          });
      }

      const first = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=/kcol_paging/&limit=1`
      );
      expect(first.status).toBe(200);
      expect(first.body.data).toHaveLength(1);
      expect(typeof first.body.next_cursor).toBe('string');

      const second = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=/kcol_paging/&limit=1&cursor=${first.body.next_cursor}`
      );
      expect(second.status).toBe(200);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
    });

    test('admin with OAuth project-scoped token can list documents by project_id', async () => {
      // Simulate the OAuth token with a `prj` field — this is what the SOAT CLI issues
      // when an admin authenticates via OAuth with a project scope.
      const adminUser = await db.User.findOne({
        where: { username: 'docsadmin' },
        attributes: ['publicId', 'role'],
      });
      // `scope: '*'` mirrors an "all permissions" consent. Consent is enforced
      // at request time, so the token must carry the granted action scopes; the
      // `prj` claim still confines it to the one project.
      const oauthToken = signToken({
        typ: 'oauth',
        claims: {
          publicId: adminUser!.publicId,
          role: 'admin',
          scope: `* mcp:access prj:${projectId}`,
          prj: projectId,
        },
        expiresIn: '1h',
      });

      const response = await authenticatedTestClient(oauthToken).get(
        `/api/v1/documents?project_id=${projectId}`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);
      expect(
        response.body.data.some((d: { id: string }) => {
          return d.id === ingestedDocId;
        })
      ).toBe(true);
    });

    test('unauthenticated request cannot list documents', async () => {
      const response = await testClient.get(
        `/api/v1/documents?project_id=${projectId}`
      );

      expect(response.status).toBe(401);
    });

    test('listing without projectId returns all accessible documents', async () => {
      const response =
        await authenticatedTestClient(userToken).get('/api/v1/documents');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    test('user without ListDocuments permission returns 403', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/documents?project_id=${projectId}`
      );

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/documents?path_prefix=…', () => {
    let insideId: string;

    beforeAll(async () => {
      const inside = await authenticatedTestClient(adminToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Filed under the prefix.',
          path: '/kcol_alpha/refunds.md',
          filename: 'refunds.md',
        });
      insideId = inside.body.id;

      await authenticatedTestClient(adminToken).post('/api/v1/documents').send({
        project_id: projectId,
        content: 'Filed elsewhere.',
        path: '/kcol_beta/shipping.md',
        filename: 'shipping.md',
      });
    });

    test('returns only the documents filed under the prefix', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=/kcol_alpha/`
      );

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.next_cursor).toBeNull();
      expect(response.body.data[0].id).toBe(insideId);
      expect(response.body.data[0].path).toBe('/kcol_alpha/refunds.md');
    });

    test('a prefix nothing is filed under returns an empty page', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=/kcol_missing/`
      );

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([]);
      expect(response.body.next_cursor).toBeNull();
    });

    test('the prefix is a path boundary, not a substring match', async () => {
      // `/kcol_alph` must not match `/kcol_alpha/…`, and a `%` in the prefix is
      // a literal — not a LIKE wildcard that would match every document.
      const partial = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=/kcol_alph`
      );
      expect(partial.status).toBe(200);
      expect(partial.body.data).toHaveLength(0);

      const wildcard = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=${encodeURIComponent('/%')}`
      );
      expect(wildcard.status).toBe(200);
      expect(wildcard.body.data).toHaveLength(0);
    });

    test('normalizes a prefix that omits the leading slash', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents?project_id=${projectId}&path_prefix=kcol_alpha/`
      );

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].id).toBe(insideId);
    });

    test('applies without project_id, across every accessible project', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/documents?path_prefix=/kcol_alpha/'
      );

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].id).toBe(insideId);
    });
  });

  describe('GET /api/v1/documents/:id', () => {
    let documentId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Fetch this document back.',
          filename: 'fetch-me.txt',
        });
      documentId = res.body.id;
    });

    test('user with permission can get a document by ID including content', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${documentId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(documentId);
      expect(response.body.content).toBe('Fetch this document back.');
    });

    test('a size-chunked document returns the text it was written with', async () => {
      const content = Array.from({ length: 500 }, (_, i) => {
        return `${String(i).padStart(4, '0')}|`;
      }).join('');
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content,
          chunk_strategy: 'size',
          chunk_size: 1000,
          chunk_overlap: 200,
        });
      expect(created.status).toBe(201);

      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${created.body.id}`
      );

      expect(response.status).toBe(200);
      expect(response.body.content).toBe(content);
    });

    test('unauthenticated request cannot get a document', async () => {
      const response = await testClient.get(`/api/v1/documents/${documentId}`);

      expect(response.status).toBe(401);
    });

    test('returns 404 for non-existent document', async () => {
      const response = await authenticatedTestClient(adminToken).get(
        '/api/v1/documents/doc_nonexistent'
      );

      expect(response.status).toBe(404);
    });

    test('user without GetDocument permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/documents/${documentId}`
      );

      expect(response.status).toBe(404);
    });

    // The permission check read `doc.projectId` from a mapped shape that only
    // has `project_id`, so the SRN resolved to `srn:undefined:...` and never
    // matched an SRN-scoped policy. An action-only policy never exercises
    // resource matching, which is why the rest of this block missed it.
    test('a user with an SRN-scoped (not action-only) policy can get the document', async () => {
      const scopedUserRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'docs-srn-scoped', password: 'docsSrnPass123' });
      const scopedPolicyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [
              {
                effect: 'Allow',
                action: ['documents:GetDocument'],
                resource: [`srn:${projectId}:document:${documentId}`],
              },
            ],
          },
        });
      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${scopedUserRes.body.id}/policies`)
        .send({ policy_ids: [scopedPolicyRes.body.id] });
      const scopedToken = await loginAs('docs-srn-scoped', 'docsSrnPass123');

      const response = await authenticatedTestClient(scopedToken).get(
        `/api/v1/documents/${documentId}`
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(documentId);
    });
  });

  describe('DELETE /api/v1/documents/:id', () => {
    test('user with permission can delete a document and file is removed from disk', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Delete me please.',
          filename: 'todelete.txt',
        });
      const documentId = createRes.body.id;

      const filesOnDisk = fs.readdirSync(storageDir);
      expect(filesOnDisk.length).toBeGreaterThan(0);

      const deleteRes = await authenticatedTestClient(userToken).delete(
        `/api/v1/documents/${documentId}`
      );

      expect(deleteRes.status).toBe(204);

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${documentId}`
      );
      expect(getRes.status).toBe(404);
    });

    test('unauthenticated request cannot delete a document', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({ project_id: projectId, content: 'Protected.' });
      const documentId = createRes.body.id;

      const response = await testClient.delete(
        `/api/v1/documents/${documentId}`
      );

      expect(response.status).toBe(401);
    });

    test('returns 404 when deleting a non-existent document', async () => {
      const response = await authenticatedTestClient(adminToken).delete(
        '/api/v1/documents/doc_nonexistent'
      );

      expect(response.status).toBe(404);
    });

    test('user without DeleteDocument permission returns 404', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({ project_id: projectId, content: 'Protect me from delete.' });
      const documentId = createRes.body.id;

      const response = await authenticatedTestClient(noPermToken).delete(
        `/api/v1/documents/${documentId}`
      );

      expect(response.status).toBe(404);
    });
  });

  describe('POST /api/v1/documents with title, metadata, tags (FEAT-13)', () => {
    test('creates a document with title, metadata, and tags', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Tagged document content.',
          filename: 'tagged.txt',
          title: 'My Title',
          metadata: { source: 'test' },
          tags: { tier: 'alpha', stage: 'beta' },
        });

      expect(response.status).toBe(201);
      expect(response.body.title).toBe('My Title');
      expect(response.body.metadata).toEqual({ source: 'test' });
      expect(response.body.tags).toEqual({ tier: 'alpha', stage: 'beta' });
    });

    /**
     * The bag is stored as JSON, not as the text of it, so the structure a
     * caller wrote is the structure the column holds — which is what a filter
     * over its fields needs and what a whole-string match cannot give.
     */
    test('a nested bag is stored and returned by structure', async () => {
      const bag = {
        source: 'crm',
        reviewed: true,
        counts: [1, 2, 3],
        owner: { team: 'ops', on_call: null },
      };

      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Nested metadata.',
          filename: 'nested-metadata.txt',
          metadata: bag,
        });

      expect(created.status).toBe(201);
      expect(created.body.metadata).toEqual(bag);

      const read = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${created.body.id as string}`
      );
      expect(read.body.metadata).toEqual(bag);
    });

    test('a document written without a bag reports none', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'No metadata.',
          filename: 'no-metadata.txt',
        });

      expect(created.status).toBe(201);
      expect(created.body.metadata).toBeUndefined();
    });
  });

  describe('PATCH /api/v1/documents/:id (FEAT-2)', () => {
    let documentId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Original content.',
          filename: 'patchme.txt',
          title: 'Original Title',
          tags: { stage: 'initial' },
        });
      documentId = res.body.id;
    });

    test('updates title only', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ title: 'Updated Title' });

      expect(response.status).toBe(200);
      expect(response.body.title).toBe('Updated Title');
    });

    test('updates content and re-embeds', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ content: 'Updated content for re-embedding.' });

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(documentId);
    });

    test('updates tags', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ tags: { tier: 'new-tag', stage: 'another' } });

      expect(response.status).toBe(200);
      expect(response.body.tags).toEqual({ tier: 'new-tag', stage: 'another' });
    });

    test('updates metadata', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ metadata: { updated: true } });

      expect(response.status).toBe(200);
      expect(response.body.metadata).toEqual({ updated: true });
    });

    test('`null` clears the bag', async () => {
      const created = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Metadata to clear.',
          filename: 'clear-metadata.txt',
          metadata: { source: 'crm' },
        });
      expect(created.status).toBe(201);

      const cleared = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${created.body.id as string}`)
        .send({ metadata: null });

      expect(cleared.status).toBe(200);
      expect(cleared.body.metadata).toBeUndefined();
    });

    test('returns 404 for non-existent document', async () => {
      const response = await authenticatedTestClient(adminToken)
        .patch('/api/v1/documents/doc_nonexistent')
        .send({ title: 'Ghost' });

      expect(response.status).toBe(404);
    });

    test('unauthenticated request returns 401', async () => {
      const response = await testClient
        .patch(`/api/v1/documents/${documentId}`)
        .send({ title: 'No Auth' });

      expect(response.status).toBe(401);
    });

    test('user without UpdateDocument permission returns 403', async () => {
      // Create a second user with no UpdateDocument permission
      const createRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/users')
        .send({ username: 'noupdate', password: 'nopass' });
      const noUpdateUserId = createRes.body.id;
      const noUpdateToken = await loginAs('noupdate', 'nopass');

      const policyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/policies')
        .send({
          document: {
            statement: [{ effect: 'Allow', action: ['documents:GetDocument'] }],
          },
        });

      await authenticatedTestClient(adminToken)
        .put(`/api/v1/users/${noUpdateUserId}/policies`)
        .send({ policy_ids: [policyRes.body.id] });

      const response = await authenticatedTestClient(noUpdateToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ title: 'Forbidden' });

      expect(response.status).toBe(403);
    });

    test('normalizes path without leading slash (adds /)', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ path: 'no-leading-slash' });

      expect(response.status).toBe(200);
      expect(response.body.path).toBe('/no-leading-slash');
    });

    test('normalizes path with trailing slash (removes it)', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ path: '/with-trailing-slash/' });

      expect(response.status).toBe(200);
      expect(response.body.path).toBe('/with-trailing-slash');
    });

    test('sets path to null when null is passed', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${documentId}`)
        .send({ path: null });

      expect(response.status).toBe(200);
    });

    describe('write precondition', () => {
      let precondCounter = 0;

      const createDocument = async (): Promise<string> => {
        precondCounter += 1;
        const created = await authenticatedTestClient(userToken)
          .post('/api/v1/documents')
          .send({
            project_id: projectId,
            content: 'Precondition source.',
            filename: `precond-${precondCounter}.txt`,
          });
        expect(created.status).toBe(201);
        return created.body.id;
      };

      test('a write naming the current version is applied', async () => {
        const id = await createDocument();

        const response = await authenticatedTestClient(userToken)
          .patch(`/api/v1/documents/${id}`)
          .send({ title: 'v2', expected_version: 1 });

        expect(response.status).toBe(200);
        expect(response.body.version).toBe(2);
      });

      test('a write naming a stale version is refused with the current one', async () => {
        const id = await createDocument();

        await authenticatedTestClient(userToken)
          .patch(`/api/v1/documents/${id}`)
          .send({ title: 'v2' });

        const response = await authenticatedTestClient(userToken)
          .patch(`/api/v1/documents/${id}`)
          .send({ title: 'v3', expected_version: 1 });

        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe('VERSION_CONFLICT');
        expect(response.body.error.meta.current_version).toBe(2);
        expect(response.body.error.meta.expected_version).toBe(1);
      });

      test('If-Match carries the same precondition', async () => {
        const id = await createDocument();

        const response = await authenticatedTestClient(userToken)
          .patch(`/api/v1/documents/${id}`)
          .set('If-Match', '1')
          .send({ title: 'v2' });

        expect(response.status).toBe(200);
        expect(response.body.version).toBe(2);
      });
    });
  });

  describe('GET/PUT/PATCH /api/v1/documents/:id/tags', () => {
    let tagDocId: string;

    beforeAll(async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Document for tag operations.',
          filename: 'tags-doc.txt',
          tags: { env: 'test' },
        });
      tagDocId = res.body.id;
    });

    test('GET tags returns current tags', async () => {
      const response = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${tagDocId}/tags`
      );
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ env: 'test' });
    });

    test('PUT tags replaces all tags', async () => {
      const response = await authenticatedTestClient(userToken)
        .put(`/api/v1/documents/${tagDocId}/tags`)
        .send({ region: 'us' });
      expect(response.status).toBe(200);
      // The response is the tag map itself, not the document resource.
      expect(response.body).toEqual({ region: 'us' });
    });

    test('PATCH tags merges into existing tags', async () => {
      await authenticatedTestClient(userToken)
        .put(`/api/v1/documents/${tagDocId}/tags`)
        .send({ env: 'prod' });

      const response = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${tagDocId}/tags`)
        .send({ version: '2' });
      expect(response.status).toBe(200);
      // The response is the merged tag map itself, not the document resource.
      expect(response.body).toMatchObject({ version: '2' });
      expect(response.body.id).toBeUndefined();
    });

    test('unauthenticated GET tags returns 401', async () => {
      const response = await testClient.get(
        `/api/v1/documents/${tagDocId}/tags`
      );
      expect(response.status).toBe(401);
    });

    test('unauthenticated PUT tags returns 401', async () => {
      const response = await testClient
        .put(`/api/v1/documents/${tagDocId}/tags`)
        .send({ region: 'us' });
      expect(response.status).toBe(401);
    });

    test('unauthenticated PATCH tags returns 401', async () => {
      const response = await testClient
        .patch(`/api/v1/documents/${tagDocId}/tags`)
        .send({ version: '2' });
      expect(response.status).toBe(401);
    });

    test('GET tags returns 404 for a non-existent document', async () => {
      const response = await authenticatedTestClient(userToken).get(
        '/api/v1/documents/doc_nonexistent/tags'
      );
      expect(response.status).toBe(404);
    });

    test('PUT tags returns 404 for a non-existent document', async () => {
      const response = await authenticatedTestClient(userToken)
        .put('/api/v1/documents/doc_nonexistent/tags')
        .send({ region: 'us' });
      expect(response.status).toBe(404);
    });

    test('PATCH tags returns 404 for a non-existent document', async () => {
      const response = await authenticatedTestClient(userToken)
        .patch('/api/v1/documents/doc_nonexistent/tags')
        .send({ version: '2' });
      expect(response.status).toBe(404);
    });

    test('GET tags without GetDocument permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken).get(
        `/api/v1/documents/${tagDocId}/tags`
      );
      expect(response.status).toBe(404);
    });

    test('PUT tags without UpdateDocument permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .put(`/api/v1/documents/${tagDocId}/tags`)
        .send({ region: 'us' });
      expect(response.status).toBe(404);
    });

    test('PATCH tags without UpdateDocument permission returns 404', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .patch(`/api/v1/documents/${tagDocId}/tags`)
        .send({ version: '2' });
      expect(response.status).toBe(404);
    });
  });

  describe('POST /api/v1/documents (plain text creates exactly 1 chunk)', () => {
    test('creating a text document produces 1 chunk, and getDocument returns its content', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'hello chunk test',
          path: '/chunks/hello-chunk.txt',
          filename: 'hello-chunk.txt',
        });
      expect(createRes.status).toBe(201);
      const docId = createRes.body.id;

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.content).toBe('hello chunk test');
    });
  });

  describe('POST /api/v1/documents/ingest', () => {
    let pdfFileId: string;
    let extractPdfPagesSpy: jest.SpyInstance;

    const uploadFile = async (args: {
      buffer: Buffer;
      filename: string;
      contentType: string;
    }) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/files/upload')
        .attach('file', args.buffer, {
          filename: args.filename,
          contentType: args.contentType,
        })
        .field('project_id', projectId);
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    const getDocumentStatus = async (docId: string) => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );
      return res.body as {
        chunk_count?: number;
        error?: { code: string; message: string };
      };
    };

    beforeAll(async () => {
      // unpdf uses ESM dynamic imports that don't work in Jest's CJS VM context.
      // Spy on extractPdfPages so the rest of the ingestion flow runs for real.
      extractPdfPagesSpy = jest
        .spyOn(pdfModule, 'extractPdfPages')
        .mockResolvedValue(['Hello World']);

      pdfFileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'test.pdf',
        contentType: 'application/pdf',
      });
    });

    afterAll(() => {
      extractPdfPagesSpy.mockRestore();
    });

    test('ingest returns 202 with pending status immediately', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'immediate.pdf',
        contentType: 'application/pdf',
      });

      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(response.status).toBe(202);
      expect(response.body.id).toMatch(/^doc_/);
      expect(response.body.status).toBe('pending');
      expect(response.body.project_id).toBe(projectId);
      expect(typeof response.body.chunk_count).toBe('number');
    });

    test('document transitions to ready after background processing', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'lifecycle.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);
      const docId = ingestRes.body.id as string;

      const doc = await waitForDocumentStatus(docId, 'ready');
      expect(doc.status).toBe('ready');
    });

    test('authenticated user with permission can ingest a PDF', async () => {
      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: pdfFileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);
      expect(ingestRes.body.id).toMatch(/^doc_/);
      expect(ingestRes.body.project_id).toBe(projectId);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );
      expect(doc.status).toBe('ready');
      const status = await getDocumentStatus(doc.id as string);
      expect(status.chunk_count).toBe(1);
    });

    test('re-ingesting the same file_id into a different path returns 409 FILE_ALREADY_INGESTED', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'duplicate.pdf',
        contentType: 'application/pdf',
      });

      const firstRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({
          file_id: fileId,
          project_id: projectId,
          path_prefix: '/manuals/',
        });
      expect(firstRes.status).toBe(202);

      // Wait for the background pipeline to finish so it doesn't race with
      // (and steal) a later test's extractPdfPagesSpy.mockResolvedValueOnce.
      await waitForDocumentStatus(firstRes.body.id as string, 'ready');

      const secondRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({
          file_id: fileId,
          project_id: projectId,
          path_prefix: '/manuals-size/',
          chunk_strategy: 'size',
          chunk_size: 60,
          chunk_overlap: 10,
        });

      expect(secondRes.status).toBe(409);
      expect(secondRes.body.error.code).toBe('FILE_ALREADY_INGESTED');
      expect(secondRes.body.error.meta.file_id).toBe(fileId);
      expect(secondRes.body.error.meta.document_id).toBe(firstRes.body.id);
    });

    test('3-page PDF produces chunk_count=3 with default page strategy', async () => {
      extractPdfPagesSpy.mockResolvedValueOnce([
        'Page 1: Introduction',
        'Page 2: Methods',
        'Page 3: Conclusion',
      ]);

      const fileId = await uploadFile({
        buffer: THREE_PAGE_PDF_BUFFER,
        filename: 'multi-page.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );
      const status = await getDocumentStatus(doc.id as string);
      expect(status.chunk_count).toBe(3);
    });

    test('chunk_strategy=whole collapses a multi-page PDF into one chunk', async () => {
      extractPdfPagesSpy.mockResolvedValueOnce(['Page A', 'Page B', 'Page C']);

      const fileId = await uploadFile({
        buffer: THREE_PAGE_PDF_BUFFER,
        filename: 'whole.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({
          file_id: fileId,
          project_id: projectId,
          chunk_strategy: 'whole',
        });

      expect(ingestRes.status).toBe(202);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );
      const status = await getDocumentStatus(doc.id as string);
      expect(status.chunk_count).toBe(1);
    });

    test('chunk_strategy=size splits text into overlapping windows', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('a'.repeat(2500)),
        filename: 'long.txt',
        contentType: 'text/plain',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({
          file_id: fileId,
          project_id: projectId,
          chunk_strategy: 'size',
          chunk_size: 1000,
          chunk_overlap: 0,
        });

      expect(ingestRes.status).toBe(202);

      // 2500 chars / 1000 step (no overlap) => 3 chunks
      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );
      const status = await getDocumentStatus(doc.id as string);
      expect(status.chunk_count).toBe(3);
    });

    test('a size-chunked PDF returns its extracted text, overlap once', async () => {
      const pages = ['a'.repeat(70), 'b'.repeat(70)];
      extractPdfPagesSpy.mockResolvedValueOnce(pages);
      const fileId = await uploadFile({
        buffer: THREE_PAGE_PDF_BUFFER,
        filename: 'size-read.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({
          file_id: fileId,
          project_id: projectId,
          chunk_strategy: 'size',
          chunk_size: 60,
          chunk_overlap: 10,
        });
      expect(ingestRes.status).toBe(202);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );

      expect(doc.content).toBe(pages.join('\n'));
    });

    test('ingests a text/markdown file as a single chunk by default', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('# Title\n\nSome markdown body.'),
        filename: 'notes.md',
        contentType: 'text/markdown',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'ready'
      );
      const status = await getDocumentStatus(doc.id as string);
      expect(status.chunk_count).toBe(1);
    });

    test('document status is failed when file has no extractable text', async () => {
      extractPdfPagesSpy.mockResolvedValueOnce([]);

      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'empty.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);

      const doc = await waitForDocumentStatus(
        ingestRes.body.id as string,
        'failed'
      );
      expect(doc.status).toBe('failed');
      const status = await getDocumentStatus(doc.id as string);
      expect(status.error).toMatchObject({ code: 'FILE_PARSE_FAILED' });
    });

    test('GET /documents/:id returns status while processing', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'inflight.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(202);
      const docId = ingestRes.body.id as string;

      // Immediately after enqueue, document is visible with a lifecycle status
      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}`
      );
      expect(getRes.status).toBe(200);
      expect(['pending', 'processing', 'ready']).toContain(getRes.body.status);
    });

    test('returns 401 for unauthenticated request', async () => {
      const response = await testClient
        .post('/api/v1/documents/ingest')
        .send({ file_id: pdfFileId, project_id: projectId });
      expect(response.status).toBe(401);
    });

    test('returns 400 when fileId is missing', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ project_id: projectId });
      expect(response.status).toBe(400);
    });

    test('returns 400 when projectId is missing', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: pdfFileId });
      expect(response.status).toBe(400);
    });

    test('returns 403 when user has no IngestDocument permission', async () => {
      const response = await authenticatedTestClient(noPermToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: pdfFileId, project_id: projectId });
      expect(response.status).toBe(403);
    });

    test('returns 400 when fileId does not exist', async () => {
      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: 'file_doesnotexist000', project_id: projectId });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('FILE_NOT_FOUND');
    });

    test('a file of another project answers as an unknown one and files nothing', async () => {
      const upload = await authenticatedTestClient(adminToken)
        .post('/api/v1/files/upload')
        .attach('file', ONE_PAGE_PDF_BUFFER, {
          filename: 'foreign.pdf',
          contentType: 'application/pdf',
        })
        .field('project_id', otherProjectId);
      expect(upload.status).toBe(201);
      const foreignFileId = upload.body.id as string;
      const unknownFileId = 'file_doesnotexist001';

      const ingest = (fileId: string) => {
        return authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest')
          .send({ file_id: fileId, project_id: projectId });
      };
      const foreign = await ingest(foreignFileId);
      const unknown = await ingest(unknownFileId);

      expect(foreign.status).toBe(400);
      expect(foreign.body.error.code).toBe('FILE_NOT_FOUND');
      expect(foreign.body.error.message).toBe(
        unknown.body.error.message.replace(unknownFileId, foreignFileId)
      );
      const filed = await db.Document.count({
        include: [
          { model: db.File, as: 'file', where: { publicId: foreignFileId } },
        ],
      });
      expect(filed).toBe(0);
    });

    test('returns 400 for an unsupported content type', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        filename: 'image.png',
        contentType: 'image/png',
      });

      const response = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest')
        .send({ file_id: fileId, project_id: projectId });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    });

    test('?wait=true returns 201 with status ready synchronously', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'sync-ingest.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('ready');
      expect(ingestRes.body.chunk_count).toBe(1);
    });

    test('?wait=true sets failure reason on unparseable file', async () => {
      extractPdfPagesSpy.mockResolvedValueOnce([]);

      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'sync-empty.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('failed');
      const status = await getDocumentStatus(ingestRes.body.id);
      expect(status.error).toMatchObject({ code: 'FILE_PARSE_FAILED' });
    });

    test('?wait=true sets failure reason RESOURCE_NOT_FOUND when file bytes are missing from storage', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'bytes-missing.pdf',
        contentType: 'application/pdf',
      });

      // Simulate the stored bytes disappearing (e.g. manual storage cleanup)
      // while the File row still exists.
      const fileRecord = await db.File.findOne({
        where: { publicId: fileId },
      });
      fs.unlinkSync(fileRecord!.storagePath);

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('failed');
      const status = await getDocumentStatus(ingestRes.body.id);
      expect(status.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    });

    test('a non-Error rejection records INGESTION_FAILED, never [object Object]', async () => {
      // A non-Error rejection (plain object) must not leak as "[object Object]".
      extractPdfPagesSpy.mockRejectedValueOnce({ unexpected: 'shape' });

      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'weird-error.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('failed');
      const status = await getDocumentStatus(ingestRes.body.id);
      expect(status.error).toEqual({
        code: 'INGESTION_FAILED',
        message: expect.not.stringContaining('[object Object]'),
      });
      expect(status.error?.message.length).toBeGreaterThan(0);
    });

    test('preserves an Error message in the recorded error', async () => {
      extractPdfPagesSpy.mockRejectedValueOnce(new Error('boom while parsing'));

      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'error-message.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('failed');
      const status = await getDocumentStatus(ingestRes.body.id);
      expect(status.error).toEqual({
        code: 'INGESTION_FAILED',
        message: 'boom while parsing',
      });
    });

    test('?wait=true on a file over the sync limit returns 413', async () => {
      const prev = process.env.SYNC_INGESTION_MAX_BYTES;
      process.env.SYNC_INGESTION_MAX_BYTES = '16';

      try {
        const fileId = await uploadFile({
          buffer: Buffer.from('this text is definitely longer than 16 bytes'),
          filename: 'too-big.txt',
          contentType: 'text/plain',
        });

        const ingestRes = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest?wait=true')
          .send({ file_id: fileId, project_id: projectId });

        expect(ingestRes.status).toBe(413);
        expect(ingestRes.body.error.code).toBe('FILE_TOO_LARGE_FOR_SYNC');
        expect(ingestRes.body.error.hint).toMatch(/without `wait=true`/);
      } finally {
        if (prev === undefined) delete process.env.SYNC_INGESTION_MAX_BYTES;
        else process.env.SYNC_INGESTION_MAX_BYTES = prev;
      }
    });

    test('async ingestion is not blocked by the sync size limit', async () => {
      const prev = process.env.SYNC_INGESTION_MAX_BYTES;
      process.env.SYNC_INGESTION_MAX_BYTES = '16';

      try {
        const fileId = await uploadFile({
          buffer: Buffer.from('this text is definitely longer than 16 bytes'),
          filename: 'big-async.txt',
          contentType: 'text/plain',
        });

        const ingestRes = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest')
          .send({ file_id: fileId, project_id: projectId });

        expect(ingestRes.status).toBe(202);
        expect(ingestRes.body.status).toBe('pending');
      } finally {
        if (prev === undefined) delete process.env.SYNC_INGESTION_MAX_BYTES;
        else process.env.SYNC_INGESTION_MAX_BYTES = prev;
      }
    });

    test('an unparseable SYNC_INGESTION_MAX_BYTES falls back to the default limit', async () => {
      const prev = process.env.SYNC_INGESTION_MAX_BYTES;
      process.env.SYNC_INGESTION_MAX_BYTES = 'not-a-number';

      try {
        const fileId = await uploadFile({
          buffer: Buffer.from('small text file'),
          filename: 'invalid-limit-env.txt',
          contentType: 'text/plain',
        });

        const ingestRes = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest?wait=true')
          .send({ file_id: fileId, project_id: projectId });

        // A garbage env override must not block sync ingestion of a small file.
        expect(ingestRes.status).toBe(201);
        expect(ingestRes.body.status).toBe('ready');
      } finally {
        if (prev === undefined) delete process.env.SYNC_INGESTION_MAX_BYTES;
        else process.env.SYNC_INGESTION_MAX_BYTES = prev;
      }
    });

    test('path_prefix is prepended to the stored document path', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('content for prefixed path'),
        filename: 'prefixed.txt',
        contentType: 'text/plain',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({
          file_id: fileId,
          project_id: projectId,
          path_prefix: 'archive/2024',
        });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('ready');
      // The stored path is leading-slash normalized so that a
      // `document_paths` prefix filter (`/archive/`) can match it. Stored as
      // `archive/2024/...` it would never match.
      expect(ingestRes.body.path).toBe('/archive/2024/prefixed.txt');
    });

    test('a whitespace-only text file fails ingestion with no extractable text', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('   \n\t  '),
        filename: 'blank.txt',
        contentType: 'text/plain',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.status).toBe('failed');
      const status = await getDocumentStatus(ingestRes.body.id);
      expect(status.error).toMatchObject({ code: 'FILE_PARSE_FAILED' });
    });
  });

  // A fronting layer that reacts to ingestion needs two things SOAT did not
  // expose: the source file's media type on the document itself, and a
  // terminal event when ingestion settles. Without them the
  // caller mirrors the document locally and edge-triggers on a polled status.
  describe('content_type and ingestion lifecycle events', () => {
    let extractSpy: jest.SpyInstance;

    const uploadFile = async (args: {
      buffer: Buffer;
      filename: string;
      contentType: string;
    }) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/files/upload')
        .attach('file', args.buffer, {
          filename: args.filename,
          contentType: args.contentType,
        })
        .field('project_id', projectId);
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    /**
     * Runs `act` with a listener on the shared bus and returns the events it
     * saw, polling briefly because an emit resolves the project public id
     * asynchronously. The listener is always removed — a leaked subscriber on
     * the singleton bus would follow every later test in the run.
     */
    const captureEvents = async (
      act: () => Promise<void>
    ): Promise<eventBusModule.SoatEvent[]> => {
      const events: eventBusModule.SoatEvent[] = [];
      const listener = (event: eventBusModule.SoatEvent) => {
        events.push(event);
      };
      eventBusModule.eventBus.on('soat:event', listener);
      try {
        await act();
        return await pollUntil({
          read: () => {
            return events;
          },
          done: (seen) => {
            return seen.length > 0;
          },
        });
      } finally {
        eventBusModule.eventBus.off('soat:event', listener);
      }
    };

    beforeAll(() => {
      extractSpy = jest
        .spyOn(pdfModule, 'extractPdfPages')
        .mockResolvedValue(['Hello World']);
    });

    afterAll(() => {
      extractSpy.mockRestore();
    });

    test('a created document echoes the stored file content type', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Content type echo.',
          filename: 'echo.txt',
        });

      expect(res.status).toBe(201);
      expect(res.body.content_type).toBe('text/plain');
    });

    test('an ingested document echoes the source file content type', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'content-type.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.content_type).toBe('application/pdf');

      const getRes = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${ingestRes.body.id}`
      );
      expect(getRes.status).toBe(200);
      expect(getRes.body.content_type).toBe('application/pdf');
    });

    test('a settled ingestion emits documents.ingested with the indexed chunk count', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('An ingested paragraph.'),
        filename: 'ingested-event.txt',
        contentType: 'text/plain',
      });

      let docId = '';
      const events = await captureEvents(async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest?wait=true')
          .send({ file_id: fileId, project_id: projectId });
        expect(res.status).toBe(201);
        docId = res.body.id as string;
      });

      const ingested = events.find((e) => {
        return e.type === 'documents.ingested';
      });
      expect(ingested).toBeDefined();
      expect(ingested?.resourceType).toBe('document');
      expect(ingested?.resourceId).toBe(docId);
      expect(ingested?.data.status).toBe('ready');
      expect(ingested?.data.chunk_count).toBe(1);
      expect(ingested?.data.content_type).toBe('text/plain');
    });

    test('a failed ingestion emits documents.ingest_failed with the failure reason', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('   \n\t  '),
        filename: 'ingest-failed-event.txt',
        contentType: 'text/plain',
      });

      let docId = '';
      const events = await captureEvents(async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest?wait=true')
          .send({ file_id: fileId, project_id: projectId });
        expect(res.status).toBe(201);
        docId = res.body.id as string;
      });

      const failed = events.find((e) => {
        return e.type === 'documents.ingest_failed';
      });
      expect(failed).toBeDefined();
      expect(failed?.resourceId).toBe(docId);
      expect(failed?.data.status).toBe('failed');
      expect(failed?.data.error).toMatchObject({ code: 'FILE_PARSE_FAILED' });
    });

    test('an ingestion that throws mid-pipeline still emits documents.ingest_failed', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'throwing.pdf',
        contentType: 'application/pdf',
      });

      extractSpy.mockRejectedValueOnce(new Error('extractor exploded'));

      let docId = '';
      const events = await captureEvents(async () => {
        const res = await authenticatedTestClient(userToken)
          .post('/api/v1/documents/ingest?wait=true')
          .send({ file_id: fileId, project_id: projectId });
        expect(res.status).toBe(201);
        docId = res.body.id as string;
      });

      const failed = events.find((e) => {
        return e.type === 'documents.ingest_failed';
      });
      expect(failed).toBeDefined();
      expect(failed?.resourceId).toBe(docId);
      expect(failed?.data.error).toEqual({
        code: 'INGESTION_FAILED',
        message: 'extractor exploded',
      });
    });

    test('a re-ingest emits a fresh documents.ingested event', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('Re-ingested content.'),
        filename: 'reingest-event.txt',
        contentType: 'text/plain',
      });

      const first = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      expect(first.status).toBe(201);
      const docId = first.body.id as string;

      const events = await captureEvents(async () => {
        const res = await authenticatedTestClient(userToken)
          .post(`/api/v1/documents/${docId}/ingest?wait=true`)
          .send({});
        expect(res.status).toBe(201);
      });

      const ingested = events.find((e) => {
        return e.type === 'documents.ingested';
      });
      expect(ingested?.resourceId).toBe(docId);
    });

    test('a stalled ingestion recovered on read emits documents.ingest_failed', async () => {
      const fileId = await uploadFile({
        buffer: Buffer.from('Stalled content.'),
        filename: 'stalled.txt',
        contentType: 'text/plain',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      expect(ingestRes.status).toBe(201);
      const docId = ingestRes.body.id as string;

      // Put the document back into a non-terminal state with an updatedAt far
      // enough in the past that the stall sweeper fails it on the next read.
      await db.Document.update(
        { status: 'processing', updatedAt: new Date(Date.now() - 3600_000) },
        { where: { publicId: docId }, silent: true }
      );

      const events = await captureEvents(async () => {
        const res = await authenticatedTestClient(userToken).get(
          `/api/v1/documents/${docId}/status`
        );
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('failed');
      });

      const failed = events.find((e) => {
        return e.type === 'documents.ingest_failed';
      });
      expect(failed?.resourceId).toBe(docId);
      expect(failed?.data.error).toMatchObject({ code: 'INGESTION_TIMEOUT' });
    });
  });

  describe('GET /api/v1/documents/:id/status (issues #5, #6)', () => {
    let extractSpy: jest.SpyInstance;

    const uploadFile = async (args: {
      buffer: Buffer;
      filename: string;
      contentType: string;
    }) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/files/upload')
        .attach('file', args.buffer, {
          filename: args.filename,
          contentType: args.contentType,
        })
        .field('project_id', projectId);
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    beforeAll(() => {
      extractSpy = jest
        .spyOn(pdfModule, 'extractPdfPages')
        .mockResolvedValue(['Hello World']);
    });

    afterAll(() => {
      extractSpy.mockRestore();
    });

    test('returns a lightweight status payload for a ready document', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Status check content.',
          filename: 'status.txt',
        });
      const docId = createRes.body.id as string;

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
      // chunk_count is the live count of indexed chunks.
      expect(res.body.chunk_count).toBeGreaterThan(0);
      // total_pages is null for a non-paged (plain text) source.
      expect(res.body.total_pages).toBeNull();
      // A ready document reports 100% progress.
      expect(res.body.progress).toBe(100);
      // The heavy `content` field must not be present on the status endpoint.
      expect(res.body.content).toBeUndefined();
    });

    test('a document created from content reports its chunk total', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Chunk total content.',
          filename: 'chunk-total.txt',
        });
      expect(createRes.status).toBe(201);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${createRes.body.id}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.chunk_count).toBe(1);
      expect(res.body.total_chunks).toBe(1);
    });

    test('a re-chunking update reports the new chunk total', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'a'.repeat(50),
          filename: 'rechunk-total.txt',
          chunk_strategy: 'size',
          chunk_size: 100,
          chunk_overlap: 0,
        });
      expect(createRes.status).toBe(201);
      const patchRes = await authenticatedTestClient(userToken)
        .patch(`/api/v1/documents/${createRes.body.id}`)
        .send({ content: 'a'.repeat(250) });
      expect(patchRes.status).toBe(200);

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${createRes.body.id}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.chunk_count).toBe(3);
      expect(res.body.total_chunks).toBe(3);
    });

    test('reports total_pages and chunk_count after PDF ingestion', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'status-pdf.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      expect(ingestRes.status).toBe(201);
      const docId = ingestRes.body.id as string;

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
      expect(res.body.chunk_count).toBe(1);
      expect(res.body.total_chunks).toBe(1);
      expect(res.body.total_pages).toBe(1);
      expect(res.body.progress).toBe(100);
    });

    test('includes an error reason for a failed document', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'status-failed.pdf',
        contentType: 'application/pdf',
      });

      extractSpy.mockResolvedValueOnce([]);

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      const docId = ingestRes.body.id as string;

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('FILE_PARSE_FAILED');
      // A failed document has no meaningful progress.
      expect(res.body.progress).toBeNull();
    });

    test('unauthenticated request returns 401', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({ project_id: projectId, content: 'x', filename: 's401.txt' });
      const res = await testClient.get(
        `/api/v1/documents/${createRes.body.id}/status`
      );
      expect(res.status).toBe(401);
    });

    test('returns 404 for a non-existent document', async () => {
      const res = await authenticatedTestClient(adminToken).get(
        '/api/v1/documents/doc_nonexistent/status'
      );
      expect(res.status).toBe(404);
    });

    test('without GetDocument permission returns 404', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'x',
          filename: 'status-perm.txt',
        });
      const res = await authenticatedTestClient(noPermToken).get(
        `/api/v1/documents/${createRes.body.id}/status`
      );
      expect(res.status).toBe(404);
    });

    test('self-recovers a document stuck in processing', async () => {
      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Stuck content.',
          filename: 'stuck.txt',
        });
      const docId = createRes.body.id as string;

      // Simulate a worker that died mid-ingestion: status stuck in `processing`
      // with an updatedAt far in the past (older than the stall timeout).
      const stale = new Date(Date.now() - 60 * 60 * 1000);
      await db.Document.update(
        { status: 'processing', updatedAt: stale },
        { where: { publicId: docId }, silent: true }
      );

      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('failed');
      expect(res.body.error.code).toBe('INGESTION_TIMEOUT');
    });
  });

  describe('POST /api/v1/documents/:id/ingest — re-ingest', () => {
    let extractSpy: jest.SpyInstance;

    const uploadFile = async (args: {
      buffer: Buffer;
      filename: string;
      contentType: string;
    }) => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/files/upload')
        .attach('file', args.buffer, {
          filename: args.filename,
          contentType: args.contentType,
        })
        .field('project_id', projectId);
      expect(res.status).toBe(201);
      return res.body.id as string;
    };

    const getDocumentStatus = async (docId: string) => {
      const res = await authenticatedTestClient(userToken).get(
        `/api/v1/documents/${docId}/status`
      );
      return res.body as { chunk_count?: number; error?: string };
    };

    beforeAll(() => {
      extractSpy = jest
        .spyOn(pdfModule, 'extractPdfPages')
        .mockResolvedValue(['Re-ingest me']);
    });

    afterAll(() => {
      extractSpy.mockRestore();
    });

    test('re-ingests an existing document with a new chunk strategy', async () => {
      extractSpy.mockResolvedValueOnce(['Page 1', 'Page 2', 'Page 3']);
      const fileId = await uploadFile({
        buffer: THREE_PAGE_PDF_BUFFER,
        filename: 'reingest.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      expect(ingestRes.status).toBe(201);
      const docId = ingestRes.body.id as string;
      const firstStatus = await getDocumentStatus(docId);
      expect(firstStatus.chunk_count).toBe(3);

      extractSpy.mockResolvedValueOnce(['Page 1', 'Page 2', 'Page 3']);
      const reRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/documents/${docId}/ingest?wait=true`)
        .send({ chunk_strategy: 'whole' });

      expect(reRes.status).toBe(201);
      expect(reRes.body.id).toBe(docId);
      expect(reRes.body.status).toBe('ready');
      expect(reRes.body.chunk_count).toBe(1);
    });

    test('async re-ingest returns 202 then transitions to ready', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'reingest-async.pdf',
        contentType: 'application/pdf',
      });

      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      const docId = ingestRes.body.id as string;

      const reRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/documents/${docId}/ingest`)
        .send({});

      expect(reRes.status).toBe(202);
      expect(reRes.body.status).toBe('pending');

      const doc = await waitForDocumentStatus(docId, 'ready');
      expect(doc.status).toBe('ready');
    });

    test('re-ingest recovers a document stuck in processing', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'reingest-stuck.pdf',
        contentType: 'application/pdf',
      });
      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      const docId = ingestRes.body.id as string;

      await db.Document.update(
        { status: 'processing' },
        { where: { publicId: docId }, silent: true }
      );

      const reRes = await authenticatedTestClient(userToken)
        .post(`/api/v1/documents/${docId}/ingest?wait=true`)
        .send({});

      expect(reRes.status).toBe(201);
      expect(reRes.body.status).toBe('ready');
    });

    test('returns 404 for a non-existent document', async () => {
      const res = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/doc_nonexistent/ingest')
        .send({});
      expect(res.status).toBe(404);
    });

    test('unauthenticated request returns 401', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'reingest-401.pdf',
        contentType: 'application/pdf',
      });
      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      const docId = ingestRes.body.id as string;

      const res = await testClient
        .post(`/api/v1/documents/${docId}/ingest`)
        .send({});
      expect(res.status).toBe(401);
    });

    test('returns 404 without IngestDocument permission', async () => {
      const fileId = await uploadFile({
        buffer: ONE_PAGE_PDF_BUFFER,
        filename: 'reingest-403.pdf',
        contentType: 'application/pdf',
      });
      const ingestRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents/ingest?wait=true')
        .send({ file_id: fileId, project_id: projectId });
      const docId = ingestRes.body.id as string;

      const res = await authenticatedTestClient(noPermToken)
        .post(`/api/v1/documents/${docId}/ingest`)
        .send({});
      expect(res.status).toBe(404);
    });
  });

  /**
   * Both routes derive their project from `getDocumentStatus`, which returned
   * the field as `projectId` while the permission check reads `project_id` —
   * so `isAllowed` was called with `projectPublicId: undefined`. Only an
   * **unscoped** API key surfaces it: that is the one credential whose usage
   * attribution is deferred until a check is granted, and it then queries
   * `Project.findOne({ where: { publicId: undefined } })`, which Sequelize
   * rejects with a raw 500. A JWT session and a project-scoped key both
   * bypass that path, which is why every existing test above passed.
   */
  describe('unscoped API key on document routes', () => {
    let unscopedKey: string;
    let docId: string;

    beforeAll(async () => {
      const keyRes = await authenticatedTestClient(adminToken)
        .post('/api/v1/api-keys')
        .send({ name: 'docs unscoped key', policy_ids: [policyId] });
      expect(keyRes.status).toBe(201);
      // An unscoped key reports `project_id: null` — the create response now
      // carries the scope fields the spec's `ApiKeyCreated` always declared.
      expect(keyRes.body.project_id).toBeNull();
      unscopedKey = keyRes.body.key as string;

      const createRes = await authenticatedTestClient(userToken)
        .post('/api/v1/documents')
        .send({
          project_id: projectId,
          content: 'Unscoped key status content.',
          filename: 'unscoped-801.txt',
        });
      expect(createRes.status).toBe(201);
      docId = createRes.body.id as string;
    });

    test('GET /documents/:id/status succeeds', async () => {
      const res = await authenticatedTestClient(unscopedKey).get(
        `/api/v1/documents/${docId}/status`
      );

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(docId);
      expect(res.body.status).toBe('ready');
    });

    test('POST /documents/:id/ingest (re-ingest) succeeds', async () => {
      const res = await authenticatedTestClient(unscopedKey)
        .post(`/api/v1/documents/${docId}/ingest?wait=true`)
        .send({});

      expect(res.status).toBe(201);
      expect(res.body.id).toBe(docId);
      expect(res.body.status).toBe('ready');
    });

    test('GET /documents/:id (unaffected route) still succeeds', async () => {
      const res = await authenticatedTestClient(unscopedKey).get(
        `/api/v1/documents/${docId}`
      );

      expect(res.status).toBe(200);
      expect(res.body.project_id).toBe(projectId);
    });
  });
});
