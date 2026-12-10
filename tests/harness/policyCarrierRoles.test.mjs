import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { stripComments } from './sourceText.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcDir = path.join(repoRoot, 'packages/server/src');
const DECLARATION = 'lib/policyCarrierRoles.ts';
const CHOKEPOINT = 'lib/attachedPolicies.ts';
const iamDoc = path.join(repoRoot, 'packages/website/docs/modules/iam.md');

/** Source with comments dropped, so prose naming a symbol is not a hit. */
const code = (entry) => {
  return stripComments(fs.readFileSync(path.join(srcDir, entry), 'utf-8'));
};

const sourceFiles = fs
  .readdirSync(srcDir, { recursive: true })
  .filter((entry) => {
    return entry.endsWith('.ts');
  })
  .sort();

const filesMatching = (pattern) => {
  return sourceFiles.filter((entry) => {
    return pattern.test(code(entry));
  });
};

/**
 * A list of policy ids read for its emptiness: its length, or a fallback that
 * makes absent read as empty.
 */
const EMPTINESS =
  /\b\w*(policyIds|PolicyIds|policy_ids)\b(\??\.length|\s*(\?\?|\|\|)\s*\[\])/;

/**
 * Files that read a list's emptiness to validate or render it, never to decide
 * what a carrier allows: the reason each one may.
 */
const READS_EMPTINESS_OUTSIDE_AUTHORITY = {
  'lib/agentRunAs.ts': 'a `run_as: agent` write must name policies',
  'lib/apiKeys.ts': 'renders a key boundary refusal; writes a key',
  'lib/deciders.ts': 'renders `policy_ids`',
  'lib/evaluations.ts': 'renders `policy_ids`',
  'lib/iamTokens.ts': 'an IAM token bound write must name policies',
  'lib/ingestionRules.ts': 'renders `policy_ids`',
  'lib/memoryRules.ts': 'renders `policy_ids`',
  'lib/playbooks.ts': 'renders `policy_ids`',
  'lib/policies.ts': 'lists the policies a user carries',
  'lib/policyGrantCoverage.ts': 'a write attaching none has nothing to cover',
  'lib/principalBound.ts': 'a bound read back must name policies',
  'lib/triggers.ts': 'renders and writes `policy_ids`',
  'lib/webhooks.ts': 'renders and writes `policy_ids`',
  'lib/writerRule.ts': 'refuses a required list written empty',
};

describe('one chokepoint reads an empty policy_ids', () => {
  test('only the chokepoint and write or render sites read emptiness', () => {
    assert.deepEqual(
      filesMatching(EMPTINESS),
      [CHOKEPOINT, ...Object.keys(READS_EMPTINESS_OUTSIDE_AUTHORITY)].sort()
    );
  });

  test('only the chokepoint reads a carrier role', () => {
    assert.deepEqual(filesMatching(/\bPOLICY_CARRIER_ROLES\b/), [
      CHOKEPOINT,
      DECLARATION,
    ]);
  });

  test('only the chokepoint loads the policies a carrier names', () => {
    assert.deepEqual(filesMatching(/\bloadPolicies\(/), [CHOKEPOINT]);
  });

  test('no resolver reads policy_ids without the carrier', () => {
    assert.deepEqual(
      filesMatching(
        /\bresolveAttached(Policies|Document|PolicySet)\b|\bresolveCarriedPolicies\(\{(?![^}]*\bcarrier\b)/
      ),
      []
    );
  });
});

/** The object literal `export const <name> =` holds in the declaration. */
const declared = (name) => {
  const file = path.join(srcDir, DECLARATION);
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf-8'),
    ts.ScriptTarget.Latest,
    true
  );
  let found;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      let init = node.initializer;
      while (!ts.isObjectLiteralExpression(init)) init = init.expression;
      found = init;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(source);
  const valueOf = (node) => {
    return ts.isObjectLiteralExpression(node)
      ? Object.fromEntries(
          node.properties.map((prop) => {
            return [prop.name.getText(source), valueOf(prop.initializer)];
          })
        )
      : node.text;
  };
  return valueOf(found);
};

/** The declaration's entries, each as the docs table states it. */
const declaredCarriers = () => {
  const readings = declared('EMPTY_READING');
  return Object.values(declared('POLICY_CARRIER_ROLES')).map((entry) => {
    return {
      carrier: entry.label,
      role: entry.role,
      field: entry.field,
      required: entry.required,
      empty: entry.empty ?? readings[entry.role],
    };
  });
};

/** A cell's text: links, code spans and emphasis reduced to their words. */
const plain = (cell) => {
  return cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .trim();
};

/** The rows of the carrier table under `### Grant and caps`. */
const documentedCarriers = () => {
  const doc = fs.readFileSync(iamDoc, 'utf-8');
  const start = doc.indexOf('\n### Grant and caps\n');
  const section = doc.slice(start, doc.indexOf('\n### ', start + 1));
  const rows = section.split('\n').filter((line) => {
    return line.startsWith('|');
  });
  const header = rows[0].split('|').slice(1, -1).map(plain);
  assert.deepEqual(header, ['Carrier', 'Role', 'Field', 'Required', 'Empty']);
  return rows.slice(2).map((row) => {
    const [carrier, role, field, required, empty] = row
      .split('|')
      .slice(1, -1)
      .map(plain);
    return { carrier, role, field, required, empty };
  });
};

const byCarrier = (rows) => {
  return [...rows].sort((a, b) => {
    return a.carrier.localeCompare(b.carrier);
  });
};

describe('iam.md §Grant and caps is the carrier declaration', () => {
  test('every carrier, role, field, requiredness and empty reading agree', () => {
    assert.deepEqual(
      byCarrier(documentedCarriers()),
      byCarrier(declaredCarriers())
    );
  });
});
