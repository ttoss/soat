import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripComments } from './sourceText.mjs';

const serverRoot = fileURLToPath(
  new URL('../../packages/server/', import.meta.url)
);
const moduleDir = path.join(serverRoot, 'src/lib/formation-modules');
const { load } = createRequire(path.join(serverRoot, 'package.json'))(
  'js-yaml'
);

const formations = load(
  fs.readFileSync(
    path.join(serverRoot, 'src/rest/openapi/v1/formations.yaml'),
    'utf-8'
  )
);

/** The resource types whose array items carry their own validated fields. */
const ITEM_VALIDATED = {
  ModelRouteResourceProperties: 'modelRoutesFormationModule.ts',
  OrchestrationResourceProperties: 'orchestrationsFormationModule.ts',
  WorkflowResourceProperties: 'workflowsFormationModule.ts',
};

/** Fields declared as an array of `$ref`ed objects. */
const itemArrayFields = (schemaName) => {
  const { properties } = formations.components.schemas[schemaName];
  return Object.entries(properties)
    .filter(([, field]) => {
      return field.type === 'array' && Boolean(field.items?.$ref);
    })
    .map(([name]) => {
      return name;
    });
};

/**
 * An item's error names the item path (`targets.0.timeout_seconds`), never
 * the array holding it, so a template author sees which entry and field to
 * fix and the schema walk's error on the same field is not repeated.
 */
describe('formation item error paths', () => {
  for (const [schemaName, file] of Object.entries(ITEM_VALIDATED)) {
    const fields = itemArrayFields(schemaName);

    test(`${schemaName} declares item arrays`, () => {
      assert.ok(fields.length > 0);
    });

    test(`${file} reports no error at an item array's own path`, () => {
      const source = stripComments(
        fs.readFileSync(path.join(moduleDir, file), 'utf-8')
      );
      const hits = fields.filter((field) => {
        return new RegExp(`\\$\\{(?:args\\.)?basePath\\}\\.${field}\``).test(
          source
        );
      });
      assert.deepEqual(hits, []);
    });
  }
});
