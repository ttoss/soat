import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const libDir = path.join(repoRoot, 'packages/server/src/lib');

const read = (file) => {
  return fs.readFileSync(path.join(libDir, file), 'utf-8');
};

const LOADS_POLICY_ROWS = /\bdb\.Policy\.(findAll|findOne|findByPk)\(/;

/**
 * A stored policy's `Allow` acts only within its owner's reach (its project,
 * its project group, or the top level): a meaning the stored document does not
 * carry. Every evaluation of a stored policy reads it with its owner, through
 * `storedPolicyOwner` (`projectGroupPolicies.ts`).
 */
describe('stored policy documents are evaluated under their owner', () => {
  test('only the known modules load policy rows', () => {
    const loaders = fs
      .readdirSync(libDir, { recursive: true })
      .filter((entry) => {
        return entry.endsWith('.ts') && LOADS_POLICY_ROWS.test(read(entry));
      })
      .sort();
    // Evaluation: attachedPolicies.ts and policyGrantCoverage.ts, each
    // owning its rows below. The rest read ids or write documents.
    assert.deepEqual(loaders, [
      'attachedPolicies.ts',
      'iamTokens.ts',
      'policies.ts',
      'policyGrantCoverage.ts',
      'projectGroups.ts',
      'usageRenameBackfill.ts',
      'writerRule.ts',
    ]);
  });

  test('the evaluation loaders own every document', () => {
    assert.match(read('attachedPolicies.ts'), /\bownedPolicies\(/);
    assert.match(read('policyGrantCoverage.ts'), /\bstoredPolicyOwner\(/);
    assert.match(read('projectGroupPolicies.ts'), /\bstoredPolicyOwner\(/);
  });
});
