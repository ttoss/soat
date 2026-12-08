import { createHash } from 'node:crypto';

import createDebug from 'debug';

import { db } from '../db';
import type { Transaction } from './dbTransaction';
import { getEmbedding, projectEmbeddingBilling } from './embedding';
import { askEmbeddingWrite } from './embeddingAdmission';
import { loggableError } from './loggableError';
import { principalOfAuthority } from './principals';
import { assertProjectSpendWithinQuota } from './quotaEnforcement';
import { parseWorkAuthority } from './workAuthority';

const log = createDebug('naturali-engine:taskSearchIndex');

/**
 * The one chokepoint a task's search index is written through: a hook on every
 * saved `Task` row. The full-text channel is an expression index on `tasks`
 * itself, so only the vector channel (`task_embeddings`) is written here.
 */

/** What the vector channel embeds: a provider bounds its input. */
const MAX_EMBEDDED_CHARS = 8000;

const HOOK_NAME = 'taskSearchIndex';

const collectStrings = (value: unknown, into: string[]): void => {
  if (typeof value === 'string') {
    into.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, into);
  }
};

/** A task's searchable texts: its title, then every string in its payload. */
export const taskSearchTexts = (args: {
  title: string;
  payload: unknown;
}): string[] => {
  const texts = [args.title];
  collectStrings(args.payload, texts);
  return texts;
};

type TaskRow = InstanceType<(typeof db)['Task']>;

export type TaskRetrievalMode = 'embed' | 'none';

const embedTask = async (args: {
  taskId: number;
  projectId: number;
  text: string;
  contentHash: string;
  authority: unknown;
}): Promise<void> => {
  const ask = await askEmbeddingWrite({
    projectId: args.projectId,
    principal: principalOfAuthority(parseWorkAuthority(args.authority)),
    work: 'The task write',
  });
  await assertProjectSpendWithinQuota({ projectId: args.projectId });
  const embedding = await getEmbedding({
    text: args.text,
    billing: projectEmbeddingBilling({ projectId: args.projectId }),
    subject: { taskId: args.taskId },
    ask,
  });
  await db.TaskEmbedding.upsert(
    { taskId: args.taskId, contentHash: args.contentHash, embedding },
    { conflictFields: ['task_id'] }
  );
};

/**
 * Brings a task's vector in line with its text. A vector is kept only while
 * the project embeds tasks and only for the text it was made from: on any
 * other outcome the row is removed, so a stale vector never ranks a task.
 */
const syncTaskEmbedding = async (args: {
  taskId: number;
  projectId: number;
  title: string;
  payload: unknown;
  authority: unknown;
}): Promise<void> => {
  const project = await db.Project.findByPk(args.projectId, {
    attributes: ['taskRetrieval'],
  });
  const remove = () => {
    return db.TaskEmbedding.destroy({ where: { taskId: args.taskId } });
  };
  if (project?.taskRetrieval !== 'embed') {
    await remove();
    return;
  }
  const text = taskSearchTexts(args).join('\n').slice(0, MAX_EMBEDDED_CHARS);
  const contentHash = createHash('sha256').update(text).digest('hex');
  const stored = await db.TaskEmbedding.findOne({
    where: { taskId: args.taskId },
    attributes: ['contentHash'],
  });
  if (stored?.contentHash === contentHash) return;
  try {
    await embedTask({ ...args, text, contentHash });
  } catch (error) {
    // A task write never fails on its embedding, refused or failed: the task
    // stays findable by full text, and its next write embeds it again.
    log(
      'syncTaskEmbedding: task=%d not embedded: %o',
      args.taskId,
      loggableError(error)
    );
    await remove();
  }
};

const afterTaskSave = async (
  task: TaskRow,
  options: { transaction?: Transaction | null }
): Promise<void> => {
  if (!task.changed('title') && !task.changed('payload')) return;
  const sync = () => {
    return syncTaskEmbedding({
      taskId: task.id as number,
      projectId: task.projectId,
      title: task.title,
      payload: task.payload,
      authority: task.authority,
    });
  };
  // Embedded once the write commits, never inside it: a provider call does
  // not hold the task's row lock, and a rolled-back write embeds nothing.
  if (options.transaction) {
    options.transaction.afterCommit(sync);
    return;
  }
  await sync();
};

/** Installed once per process, by `initializeDatabase`. */
export const installTaskSearchIndex = (): void => {
  db.Task.removeHook('afterSave', HOOK_NAME);
  db.Task.addHook('afterSave', HOOK_NAME, afterTaskSave);
};
