import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { isFunction, lookup, parse } from './sourceBindings.mjs';
import { stripComments } from './sourceText.mjs';

const moduleDir = fileURLToPath(
  new URL('../../packages/server/src/lib/formation-modules/', import.meta.url)
);

/** A synchronous check by the repo's naming: it refuses a value by throwing. */
const CHECK_NAME = /^(?:assert|validate|parse|throw|check)[A-Z]/;

/**
 * Synchronous checks a module's create or update reaches that its validation
 * does not run. Each is refused only at deploy; an entry leaves when its
 * module's validation runs the check.
 */
const APPLY_ONLY_CHECKS = {
  'agentsFormationModule.ts': [
    'assertForcedToolChoiceCanStop',
    'assertRunAsHasPolicies',
    'assertValidAgentSettings',
    'assertValidInstructionTokens',
    'parseActiveRelease',
  ],
  'aiProvidersFormationModule.ts': [
    'assertAiProviderCarriesCredential',
    'assertAiProviderConfig',
    'assertLinkedSecretUsable',
    'assertModelAliases',
    'assertModelInputLimits',
    'assertModelInputModalities',
    'assertModelOffered',
  ],
  'chatsFormationModule.ts': ['validateModelRouteExclusivity'],
  'conversationsFormationModule.ts': ['assertEnumField'],
  'datasetItemsFormationModule.ts': [
    'assertValid',
    'validateDatasetItemInput',
    'validateItemMetadata',
  ],
  'evalsFormationModule.ts': [
    'assertValid',
    'validateCriteria',
    'validateEvidence',
    'validateGroupBy',
    'validatePassThreshold',
  ],
  'filesFormationModule.ts': ['assertCallerPath'],
  'memoriesFormationModule.ts': ['assertWritePrecondition'],
  'modelRoutesFormationModule.ts': ['assertModelOffered'],
  'orchestrationsFormationModule.ts': [
    'assertOrchestrationUpdateValid',
    'assertOrchestrationValid',
    'assertSafeMappingPath',
  ],
  'policiesFormationModule.ts': [
    'assertMayWriteDenial',
    'validateOrganizationPolicyDocument',
    'validatePolicyDocument',
  ],
  'pricesFormationModule.ts': ['validatePriceInput'],
  'quotasFormationModule.ts': [
    'validateOnUnpriced',
    'validateQuotaImmutableFields',
    'validateQuotaLimit',
    'validateQuotaShape',
  ],
  'sessionsFormationModule.ts': ['assertEnumField'],
  'webhooksFormationModule.ts': ['assertTenantHttpUrl', 'validateEventFilter'],
  'workflowsFormationModule.ts': ['assertWorkflowValid'],
};

const isAsync = (node) => {
  return (node.modifiers ?? []).some((modifier) => {
    return modifier.kind === ts.SyntaxKind.AsyncKeyword;
  });
};

/**
 * The synchronous checks `fn` (declared in `file`) calls, following the
 * file's own helpers. An awaited or async check reads stored state, which a
 * template validation has none of.
 */
const syncChecks = ({ file, fn, seen = new Set(), found = new Set() }) => {
  if (seen.has(fn)) return found;
  seen.add(fn);
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const callee = lookup(file, name, 'functions');
      if (callee?.file === file) {
        syncChecks({ file, fn: callee.value, seen, found });
      } else if (
        CHECK_NAME.test(name) &&
        !ts.isAwaitExpression(node.parent) &&
        !(callee && isAsync(callee.value))
      ) {
        found.add(name);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return found;
};

/** The `defineFormationModule({ … })` literal's `create` and `update`. */
const writeOperations = (file) => {
  let definition;
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineFormationModule' &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      definition = node.arguments[0];
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file));
  return (definition?.properties ?? []).filter((property) => {
    return (
      ts.isPropertyAssignment(property) &&
      ['create', 'update'].includes(property.name.getText()) &&
      isFunction(property.initializer)
    );
  });
};

/** The checks a module's writes reach and its validation never names. */
const applyOnlyChecks = (fileName) => {
  const file = path.join(moduleDir, fileName);
  const operations = writeOperations(file);
  const reached = new Set();
  for (const operation of operations) {
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const callee = lookup(file, node.expression.text, 'functions');
        if (callee && callee.file !== file) {
          syncChecks({ file: callee.file, fn: callee.value, found: reached });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(operation.initializer);
  }
  let rest = parse(file).getFullText();
  for (const operation of operations) {
    rest = rest.replace(operation.getFullText(), '');
  }
  const validation = stripComments(rest);
  return [...reached]
    .filter((name) => {
      return !new RegExp(`\\b${name}\\b`).test(validation);
    })
    .sort();
};

const moduleFiles = fs.readdirSync(moduleDir).filter((name) => {
  return (
    name.endsWith('FormationModule.ts') &&
    fs
      .readFileSync(path.join(moduleDir, name), 'utf-8')
      .includes('defineFormationModule({')
  );
});

/**
 * A template validate accepts is one deploy does not refuse for its shape: a
 * synchronous check a module's create or update reaches runs in its
 * validation too, by the same function.
 */
describe('formation write checks run at validation', () => {
  test('the scan finds the formation modules', () => {
    assert.ok(moduleFiles.length > 20);
  });

  for (const fileName of moduleFiles) {
    test(`${fileName} validates what its writes check`, () => {
      assert.deepEqual(
        applyOnlyChecks(fileName),
        [...(APPLY_ONLY_CHECKS[fileName] ?? [])].sort()
      );
    });
  }

  test('every exempted module exists', () => {
    for (const fileName of Object.keys(APPLY_ONLY_CHECKS)) {
      assert.ok(moduleFiles.includes(fileName), fileName);
    }
  });
});
