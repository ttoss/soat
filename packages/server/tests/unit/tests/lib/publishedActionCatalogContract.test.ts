import * as fs from 'node:fs';
import * as path from 'node:path';

import { load } from 'js-yaml';
import {
  deploymentModules,
  findActionResourceTypes,
  findOrganizationActionResourceTypes,
} from 'src/lib/iamRegistrations';

// A consumer checks a policy document against the published specs alone: every
// action the validator accepts is an operation's `x-iam-action` or an entry of
// its module's spec `x-iam-actions-without-operation`.

const OPENAPI_DIR = path.resolve(__dirname, '../../../../src/rest/openapi/v1');

const EXTENSION = 'x-iam-actions-without-operation';

type Spec = {
  paths?: Record<string, Record<string, { 'x-iam-action'?: unknown }>>;
  [EXTENSION]?: Record<string, { resource_types?: string[] }>;
};

const specs = fs
  .readdirSync(OPENAPI_DIR)
  .filter((file) => {
    return file.endsWith('.yaml');
  })
  .map((file) => {
    return {
      file,
      spec: load(
        fs.readFileSync(path.join(OPENAPI_DIR, file), 'utf-8')
      ) as Spec,
    };
  });

const operationActions = new Set(
  specs.flatMap(({ spec }) => {
    return Object.values(spec.paths ?? {}).flatMap((item) => {
      return Object.values(item ?? {}).flatMap((operation) => {
        const action = operation?.['x-iam-action'];
        return typeof action === 'string' ? [action] : [];
      });
    });
  })
);

const listedActions = specs.flatMap(({ file, spec }) => {
  return Object.entries(spec[EXTENSION] ?? {}).map(([action, entry]) => {
    return { file, action, resourceTypes: entry.resource_types };
  });
});

const validatorActions = [
  ...new Set(
    deploymentModules().flatMap((module) => {
      return module.actions.map(({ action }) => {
        return action;
      });
    })
  ),
].sort();

/** Where the validator checks `action`: its organization types, else its module's project types. */
const checkedTypes = (action: string): string[] | undefined => {
  const types =
    findOrganizationActionResourceTypes(action) ??
    findActionResourceTypes(action)?.types;
  return types && [...types].sort();
};

describe('the published action catalog', () => {
  test('names every action the policy validator knows', () => {
    const published = new Set([
      ...operationActions,
      ...listedActions.map(({ action }) => {
        return action;
      }),
    ]);
    expect(
      validatorActions.filter((action) => {
        return !published.has(action);
      })
    ).toEqual([]);
  });

  test('lists an action only when no operation carries it, in its module spec', () => {
    const misplaced = listedActions
      .filter(({ file, action }) => {
        return (
          operationActions.has(action) ||
          file !== `${action.split(':')[0]}.yaml`
        );
      })
      .map(({ file, action }) => {
        return `${file} ${action}`;
      });
    expect(misplaced).toEqual([]);
  });

  test('states the types the validator checks each listed action on', () => {
    const wrong = listedActions
      .filter(({ action, resourceTypes }) => {
        const expected = checkedTypes(action);
        return (
          !expected ||
          JSON.stringify(expected) !== JSON.stringify(resourceTypes)
        );
      })
      .map(({ action, resourceTypes }) => {
        return `${action}: spec=${resourceTypes} validator=${checkedTypes(action)}`;
      });
    expect(wrong).toEqual([]);
  });
});
