import { installEmbeddingStub } from '../../embeddingStub';
import { authenticatedTestClient, loginAs, testClient } from '../../testClient';

/**
 * `POST /knowledge/search` reads a task's title and the strings of its payload
 * as a third source, under `tasks:GetTask` on each task. The full-text channel
 * needs no embedding; the vector channel embeds a task only in a project whose
 * `task_retrieval` is `embed`.
 */
const dim = Number(process.env.EMBEDDING_DIMENSIONS);

const vector = (args: { a: number; b: number }): number[] => {
  const values = new Array<number>(dim).fill(0);
  values[0] = args.a;
  values[1] = args.b;
  return values;
};

const MARKERS: Array<[string, number[]]> = [
  ['NEARAXIS', vector({ a: 0.9, b: 0.44 })],
  ['AXIS', vector({ a: 1, b: 0 })],
  ['ORTHO', vector({ a: 0, b: 1 })],
];

const embedInputs: string[] = [];

installEmbeddingStub({
  embed: (input) => {
    embedInputs.push(input);
    const marker = MARKERS.find(([name]) => {
      return input.includes(name);
    });
    return [...(marker?.[1] ?? vector({ a: 0.5, b: -0.5 }))];
  },
});

type SearchResult = {
  source_type: 'document' | 'memory' | 'task';
  task_id?: string;
  document_id?: string;
  title?: string;
  state?: string;
  snippet?: string;
  project_id?: string;
  similarity_score?: number;
};

const SEARCH_ACTIONS = [
  'knowledge:SearchKnowledge',
  'embeddings:CreateEmbeddings',
];

let adminToken: string;
let projectId: string;
let embedProjectId: string;
let workflowId: string;
let otherWorkflowId: string;
let embedWorkflowId: string;
let titleTaskId: string;
let payloadTaskId: string;
let hiddenTaskId: string;
let users = 0;

const asAdmin = () => {
  return authenticatedTestClient(adminToken);
};

const createWorkflow = async (args: {
  project: string;
  name: string;
}): Promise<string> => {
  const res = await asAdmin()
    .post('/api/v1/workflows')
    .send({
      project_id: args.project,
      name: args.name,
      states: [
        { name: 'open', initial: true },
        { name: 'done', terminal: true },
      ],
      transitions: [{ name: 'finish', from: ['open'], to: 'done' }],
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const createTask = async (args: {
  title: string;
  payload?: Record<string, unknown>;
  workflow?: string;
  project?: string;
}): Promise<string> => {
  const res = await asAdmin()
    .post('/api/v1/tasks')
    .send({
      project_id: args.project ?? projectId,
      workflow_id: args.workflow ?? workflowId,
      title: args.title,
      payload: args.payload,
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

const search = (body: Record<string, unknown>, token = adminToken) => {
  return authenticatedTestClient(token)
    .post('/api/v1/knowledge/search')
    .send({ project_id: projectId, ...body });
};

const taskIds = (results: SearchResult[]): Array<string | undefined> => {
  return results
    .filter((result) => {
      return result.source_type === 'task';
    })
    .map((result) => {
      return result.task_id;
    });
};

const userWith = async (
  statement: Array<{ effect: 'Allow'; action: string[]; resource: string[] }>
): Promise<string> => {
  users += 1;
  const username = `knowtasks${users}`;
  const created = await asAdmin()
    .post('/api/v1/users')
    .send({ username, password: `${username}pass` });
  const policy = await asAdmin()
    .post('/api/v1/policies')
    .send({ document: { statement } });
  expect(policy.status).toBe(201);
  await asAdmin()
    .put(`/api/v1/users/${created.body.id}/policies`)
    .send({ policy_ids: [policy.body.id] });
  return loginAs(username, `${username}pass`);
};

beforeAll(async () => {
  await testClient
    .post('/api/v1/users/bootstrap')
    .send({ username: 'knowtasksadmin', password: 'supersecret' });
  adminToken = await loginAs('knowtasksadmin', 'supersecret');

  const project = await asAdmin()
    .post('/api/v1/projects')
    .send({ name: 'Knowledge tasks' });
  projectId = project.body.id;
  const embedProject = await asAdmin()
    .post('/api/v1/projects')
    .send({ name: 'Knowledge tasks embedded' });
  embedProjectId = embedProject.body.id;
  const switched = await asAdmin()
    .patch(`/api/v1/projects/${embedProjectId}`)
    .send({ task_retrieval: 'embed' });
  expect(switched.status).toBe(200);

  workflowId = await createWorkflow({ project: projectId, name: 'board' });
  otherWorkflowId = await createWorkflow({
    project: projectId,
    name: 'private-board',
  });
  embedWorkflowId = await createWorkflow({
    project: embedProjectId,
    name: 'embedded-board',
  });

  titleTaskId = await createTask({ title: 'Rotate the ZEPHYRKEY credentials' });
  payloadTaskId = await createTask({
    title: 'Plain title',
    payload: {
      notes: 'the customer mentioned QUOKKAWORD twice',
      count: 3,
      nested: { list: ['MARMOTLEAF'] },
    },
  });
  hiddenTaskId = await createTask({
    title: 'Private ZEPHYRKEY rotation',
    workflow: otherWorkflowId,
  });

  const document = await asAdmin().post('/api/v1/documents').send({
    project_id: projectId,
    content: 'The ZEPHYRKEY runbook',
    path: '/runbooks/zephyr.txt',
  });
  expect(document.status).toBe(201);
});

describe('POST /api/v1/knowledge/search — tasks', () => {
  test('a word of a task title returns the task as a task result', async () => {
    const res = await search({ query: 'ZEPHYRKEY' });
    expect(res.status).toBe(200);
    const task = (res.body.results as SearchResult[]).find((result) => {
      return result.task_id === titleTaskId;
    });
    expect(task).toEqual(
      expect.objectContaining({
        source_type: 'task',
        task_id: titleTaskId,
        project_id: projectId,
        title: 'Rotate the ZEPHYRKEY credentials',
        state: 'open',
        snippet: expect.stringContaining('ZEPHYRKEY'),
      })
    );
    expect(task).not.toHaveProperty('payload');
  });

  test('a string anywhere in the payload finds the task', async () => {
    const top = await search({ query: 'QUOKKAWORD' });
    expect(taskIds(top.body.results)).toEqual([payloadTaskId]);
    const nested = await search({ query: 'MARMOTLEAF' });
    expect(taskIds(nested.body.results)).toEqual([payloadTaskId]);
    expect(
      (nested.body.results as SearchResult[]).find((result) => {
        return result.task_id === payloadTaskId;
      })?.snippet
    ).toContain('MARMOTLEAF');
  });

  test('payload keys and numbers are not task text', async () => {
    const res = await search({ query: 'notes' });
    expect(taskIds(res.body.results)).toEqual([]);
  });

  test('a caller sees only the tasks tasks:GetTask allows', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: SEARCH_ACTIONS,
        resource: [`srn:project/${projectId}`],
      },
      {
        effect: 'Allow',
        action: ['tasks:GetTask'],
        resource: [`srn:project/${projectId}/workflow/${workflowId}/task/*`],
      },
    ]);
    const res = await search({ query: 'ZEPHYRKEY' }, token);
    expect(res.status).toBe(200);
    expect(taskIds(res.body.results)).toEqual([titleTaskId]);
    expect(taskIds(res.body.results)).not.toContain(hiddenTaskId);
  });

  test('a caller without tasks:GetTask finds documents and no task', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: SEARCH_ACTIONS,
        resource: [`srn:project/${projectId}`],
      },
    ]);
    const res = await search({ query: 'ZEPHYRKEY' }, token);
    expect(res.status).toBe(200);
    expect(taskIds(res.body.results)).toEqual([]);
    expect(
      (res.body.results as SearchResult[]).map((result) => {
        return result.source_type;
      })
    ).toContain('document');
  });

  test('a deleted task is gone from the results', async () => {
    const id = await createTask({ title: 'Ephemeral VANISHWORD task' });
    const before = await search({ query: 'VANISHWORD' });
    expect(taskIds(before.body.results)).toEqual([id]);

    const deleted = await asAdmin().delete(`/api/v1/tasks/${id}`);
    expect(deleted.status).toBe(204);
    const after = await search({ query: 'VANISHWORD' });
    expect(taskIds(after.body.results)).toEqual([]);
  });

  test('a payload update is what the search reads', async () => {
    const id = await createTask({
      title: 'Evolving',
      payload: { note: 'OLDWORDX' },
    });
    const updated = await asAdmin()
      .patch(`/api/v1/tasks/${id}`)
      .send({ payload: { note: 'NEWWORDX' } });
    expect(updated.status).toBe(200);

    expect(taskIds((await search({ query: 'NEWWORDX' })).body.results)).toEqual(
      [id]
    );
    expect(taskIds((await search({ query: 'OLDWORDX' })).body.results)).toEqual(
      []
    );
  });

  test('a payload a transition writes is what the search reads', async () => {
    const id = await createTask({ title: 'Moving' });
    const moved = await asAdmin()
      .post(`/api/v1/tasks/${id}/transitions`)
      .send({ transition: 'finish', payload: { outcome: 'SHIPPEDWORD' } });
    expect(moved.status).toBe(200);
    const res = await search({
      query: 'SHIPPEDWORD',
      include_documents: false,
    });
    expect(res.body.results).toEqual([
      expect.objectContaining({ task_id: id, state: 'done' }),
    ]);
  });

  test('include_tasks false leaves tasks out and documents unchanged', async () => {
    const withTasks = await search({ query: 'ZEPHYRKEY' });
    const without = await search({ query: 'ZEPHYRKEY', include_tasks: false });
    expect(without.status).toBe(200);
    expect(taskIds(without.body.results)).toEqual([]);
    const documentsOf = (results: SearchResult[]) => {
      return results
        .filter((result) => {
          return result.source_type === 'document';
        })
        .map((result) => {
          return result.document_id;
        });
    };
    expect(documentsOf(without.body.results)).toEqual(
      documentsOf(withTasks.body.results)
    );
  });

  test('documents and memories switched off search tasks alone', async () => {
    const res = await search({
      query: 'ZEPHYRKEY',
      include_documents: false,
      include_memories: false,
    });
    expect(res.status).toBe(200);
    expect(
      (res.body.results as SearchResult[]).map((result) => {
        return result.source_type;
      })
    ).toEqual(['task', 'task']);
  });

  test('every source switched off is 400', async () => {
    const res = await search({
      query: 'ZEPHYRKEY',
      include_documents: false,
      include_memories: false,
      include_tasks: false,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  test('a filter-only search reads no task', async () => {
    const res = await search({ document_paths: ['/runbooks/'] });
    expect(res.status).toBe(200);
    expect(taskIds(res.body.results)).toEqual([]);
  });

  test('a task write in a project that does not embed tasks embeds nothing', async () => {
    await createTask({ title: 'Unembedded LYNXWORD' });
    await asAdmin()
      .patch(`/api/v1/tasks/${titleTaskId}`)
      .send({ payload: { more: 'LYNXWORD again' } });
    expect(
      embedInputs.filter((input) => {
        return input.includes('LYNXWORD');
      })
    ).toEqual([]);
  });

  test('similar_to_task_id is 409 for a task in a project that does not embed tasks', async () => {
    const res = await search({ similar_to_task_id: titleTaskId });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SIMILARITY_SOURCE_NOT_EMBEDDED');
  });

  test('similar_to_task_id is 404 for a task the caller cannot read', async () => {
    const token = await userWith([
      {
        effect: 'Allow',
        action: SEARCH_ACTIONS,
        resource: [`srn:project/${projectId}`],
      },
    ]);
    const res = await search({ similar_to_task_id: titleTaskId }, token);
    expect(res.status).toBe(404);
    const unknown = await search({ similar_to_task_id: 'task_unknown' });
    expect(unknown.status).toBe(404);
  });

  test('similar_to_task_id takes no query', async () => {
    const res = await search({
      similar_to_task_id: titleTaskId,
      query: 'ZEPHYRKEY',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('POST /api/v1/knowledge/search — tasks with the vector channel on', () => {
  let sourceId: string;
  let nearId: string;
  let farId: string;

  beforeAll(async () => {
    const create = (title: string, payload?: Record<string, unknown>) => {
      return createTask({
        title,
        payload,
        project: embedProjectId,
        workflow: embedWorkflowId,
      });
    };
    sourceId = await create('The AXIS task');
    nearId = await create('Neighbour', { detail: 'NEARAXIS work' });
    farId = await create('The ORTHO task');
  });

  test('a task write embeds its title and payload text', () => {
    expect(embedInputs).toEqual(
      expect.arrayContaining([
        expect.stringContaining('The AXIS task'),
        expect.stringContaining('NEARAXIS work'),
      ])
    );
  });

  test('similar_to_task_id ranks tasks by the stored vector and leaves the source out', async () => {
    const res = await search({
      project_id: embedProjectId,
      similar_to_task_id: sourceId,
    });
    expect(res.status).toBe(200);
    const ids = taskIds(res.body.results);
    expect(ids).not.toContain(sourceId);
    expect(ids.slice(0, 2)).toEqual([nearId, farId]);
    expect(
      (res.body.results as SearchResult[])[0].similarity_score
    ).toBeGreaterThan(0.85);
  });

  test('a payload update re-embeds the task', async () => {
    const updated = await asAdmin()
      .patch(`/api/v1/tasks/${farId}`)
      .send({ title: 'Now NEARAXIS too' });
    expect(updated.status).toBe(200);
    const res = await search({
      project_id: embedProjectId,
      similar_to_task_id: sourceId,
      min_similarity: 0.85,
    });
    expect(taskIds(res.body.results).sort()).toEqual([nearId, farId].sort());
  });
});

describe('task_retrieval on a project', () => {
  test('defaults to none', async () => {
    const res = await asAdmin().get(`/api/v1/projects/${projectId}`);
    expect(res.status).toBe(200);
    expect(res.body.task_retrieval).toBe('none');
  });

  test('refuses an unknown mode', async () => {
    const res = await asAdmin()
      .patch(`/api/v1/projects/${projectId}`)
      .send({ task_retrieval: 'always' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});
