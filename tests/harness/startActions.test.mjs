import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');

/** Every action a start on someone's behalf checks, as `startActions.ts` holds it. */
const START_ACTIONS = [
  'agents:CreateAgentGeneration',
  'tools:CallTool',
  'deciders:CreateDecision',
  'tasks:CreateTask',
  'orchestrations:StartRun',
  'evaluations:RunEval',
];

/**
 * Starting work for someone else — a playbook's author, a trigger's creator —
 * is allowed only when that principal could start it directly. The action each
 * kind of work takes is answered once, in `lib/startActions.ts`; a module
 * spelling one of those actions itself to guard a delegated start is a second
 * answer that can drift from the first.
 */
test('only startActions.ts maps a delegated start to its action', () => {
  const modules = [
    'lib/playbookStarts.ts',
    'lib/triggerValidation.ts',
    'lib/triggerDispatch.ts',
    'rest/v1/triggers.ts',
  ];
  const spelling = modules.filter((module) => {
    const source = fs.readFileSync(path.join(srcDir, module), 'utf-8');
    return START_ACTIONS.some((action) => {
      return source.includes(`'${action}'`);
    });
  });

  assert.deepEqual(spelling, []);
});

/** A task create's action lives with the builder of its checks, which startActions.ts imports. */
test('startActions.ts or taskChecks.ts holds every start action', () => {
  const source = ['lib/startActions.ts', 'lib/taskChecks.ts']
    .map((module) => {
      return fs.readFileSync(path.join(srcDir, module), 'utf-8');
    })
    .join('\n');
  for (const action of START_ACTIONS) {
    assert.ok(source.includes(`'${action}'`), action);
  }
});

/**
 * A trigger's firing on a workflow moves its tasks rather than opening one, so
 * every start a trigger site names asks for the firing's action: each takes
 * its target from `firingOf`, which marks it a firing and carries the
 * transition.
 */
test('every start a trigger site names is a firing', () => {
  const read = (module) => {
    return fs.readFileSync(path.join(srcDir, module), 'utf-8');
  };
  assert.match(
    read('lib/triggerValidation.ts'),
    /export const firingOf = [\s\S]*?firing: true[\s\S]*?\n\};/
  );
  for (const module of ['lib/triggerValidation.ts', 'rest/v1/triggers.ts']) {
    const source = read(module);
    const starts = source.match(/\b(startOf|startCheck|mayStart)\(/g) ?? [];
    const firings =
      source.match(
        /\b(startOf|startCheck|mayStart)\((firingOf\(|\{[^)]*?\.\.\.firing\b)/g
      ) ?? [];
    assert.ok(starts.length > 0, module);
    assert.equal(firings.length, starts.length, module);
  }
});
