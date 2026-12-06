import * as fs from 'node:fs';
import * as path from 'node:path';

import { load } from 'js-yaml';
import {
  findActionResourceTypes,
  findOrganizationActionResourceTypes,
} from 'src/lib/iamRegistrations';
import { naturaliEngineTools } from 'src/lib/naturaliEngineTools';
import { listAllActions } from 'src/lib/permissionCatalog';
import {
  BUILT_IN_SRN_TYPES,
  findSrnType,
  listModuleCheckedTypes,
  MODULES_CHECKED_OFF_PROJECT,
  organizationPlacementError,
  WHOLE_ROOT,
} from 'src/lib/srnRegistry';
import { carriedActionsOfTool } from 'src/lib/toolCarriedActions';

/** Each module some registry type's `checkedBy` names, with those types. */
const checkedModules = (): Map<string, string[]> => {
  const modules = new Map<string, string[]>();
  for (const definition of Object.values(BUILT_IN_SRN_TYPES)) {
    for (const module of definition.checkedBy ?? []) {
      modules.set(module, listModuleCheckedTypes(module));
    }
  }
  return modules;
};

/** A module checked on the whole project or on no project name names no type. */
const namesNoType = (module: string): boolean => {
  return (
    module in MODULES_CHECKED_OFF_PROJECT ||
    listModuleCheckedTypes(module).includes(WHOLE_ROOT)
  );
};

const routesDir = path.resolve(__dirname, '../../../../src/rest/v1');
const specDir = path.resolve(__dirname, '../../../../src/rest/openapi/v1');

const actionModules = (): Set<string> => {
  return new Set(
    [...listAllActions()].map((action) => {
      return action.split(':')[0];
    })
  );
};

const routeSources = (): Array<{ file: string; lines: string[] }> => {
  return fs
    .readdirSync(routesDir)
    .filter((file) => {
      return file.endsWith('.ts');
    })
    .map((file) => {
      return {
        file,
        lines: fs.readFileSync(path.join(routesDir, file), 'utf-8').split('\n'),
      };
    });
};

/** `resourceType: 'x'`, or the `type` of a name built with `projectSrn`. */
const literalTypes = (text: string): string[] => {
  return [
    ...text.matchAll(
      /(?:resourceType|projectSrn\(\{[^}]{0,80}?\btype): '([A-Za-z_]+)'(?! \|)/g
    ),
  ].map((match) => {
    return match[1];
  });
};

/** Each route helper's name with the SRN types its body authorizes on. */
const helperTypes = (): Map<string, string[]> => {
  const helpers = new Map<string, string[]>();
  for (const { lines } of routeSources()) {
    for (const [index, line] of lines.entries()) {
      const name = /^(?:export )?const (\w+) = async/.exec(line)?.[1];
      if (!name) continue;
      const end = lines.findIndex((next, at) => {
        return at > index && next === '};';
      });
      const body = lines.slice(index, end === -1 ? undefined : end).join('\n');
      helpers.set(name, literalTypes(body));
    }
  }
  return helpers;
};

/**
 * Each `<module>:<Action>` a route authorizes with the SRN types written
 * beside it, or inside the route helper it is passed to.
 */
const routePairs = (): Array<{
  file: string;
  action: string;
  type: string;
}> => {
  const helpers = helperTypes();
  return routeSources().flatMap(({ file, lines }) => {
    return lines.flatMap((line, index) => {
      const action = /'([a-z-]+:[A-Za-z]+)'/.exec(line)?.[1];
      if (!action) return [];
      const before = lines.slice(Math.max(0, index - 4), index + 1).join('\n');
      const helper = [...before.matchAll(/(\w+)\(\{/g)].pop()?.[1];
      const near = lines.slice(Math.max(0, index - 3), index + 9).join('\n');
      return [
        ...literalTypes(near),
        ...((helper && helpers.get(helper)) ?? []),
      ].map((type) => {
        return { file, action, type };
      });
    });
  });
};

type SpecOperation = {
  operationId: string;
  action: string;
  module: string;
  resourceType?: unknown;
  /** The operation names its resource by a path id. */
  item: boolean;
};

/** Operations naming the resource they authorize on by a body id. */
const BODY_ITEM_OPERATIONS = new Set(['createMemory', 'createMemoryRule']);

/** Collection operations whose route checks no type, and why. */
const UNCHECKED_OPERATIONS = new Map([
  [
    'validateOrchestration',
    'validates a graph in the body, reading no project resource',
  ],
]);

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'];

const specOperations = (): SpecOperation[] => {
  return fs
    .readdirSync(specDir)
    .filter((file) => {
      return file.endsWith('.yaml');
    })
    .flatMap((file) => {
      const spec = load(fs.readFileSync(path.join(specDir, file), 'utf-8')) as {
        paths?: Record<string, Record<string, Record<string, unknown>>>;
      };
      return Object.entries(spec.paths ?? {}).flatMap(([route, item]) => {
        return HTTP_METHODS.flatMap((method) => {
          const op = item[method];
          const action = op?.['x-iam-action'];
          if (typeof action !== 'string') return [];
          return [
            {
              operationId: String(op.operationId),
              action,
              module: action.split(':')[0],
              resourceType: op['x-iam-resource-type'],
              item:
                route.includes('{') ||
                BODY_ITEM_OPERATIONS.has(String(op.operationId)),
            },
          ];
        });
      });
    });
};

describe('the types each registry type declares its module checked on', () => {
  test('classifies every built-in module exactly once', () => {
    const typed = [...checkedModules().keys()];
    const untyped = Object.keys(MODULES_CHECKED_OFF_PROJECT);

    expect(
      [...typed, ...untyped].sort((a, b) => {
        return a.localeCompare(b);
      })
    ).toEqual(
      [...actionModules()].sort((a, b) => {
        return a.localeCompare(b);
      })
    );
  });

  test('holds every SRN type a route authorizes its module action on', () => {
    const pairs = routePairs();
    expect(pairs.length).toBeGreaterThan(50);

    const missing = pairs.filter(({ action, type }) => {
      const types = checkedModules().get(action.split(':')[0]);
      return types !== undefined && !types.includes(type);
    });

    expect(missing).toEqual([]);
  });
});

/**
 * `x-iam-resource-type` is the SRN type an operation's route first authorizes
 * its action on: `POST /api/v1/iam/check` answers that action on
 * `srn:project/<project>/<x-iam-resource-type>`.
 */
describe('x-iam-resource-type', () => {
  const operations = specOperations();
  const routeTypes = new Map<string, Set<string>>();
  for (const { action, type } of routePairs()) {
    routeTypes.set(action, (routeTypes.get(action) ?? new Set()).add(type));
  }

  test('reads operations from disk', () => {
    expect(operations.length).toBeGreaterThan(300);
  });

  test('a module checked on the whole project or on no project name declares none', () => {
    const declared = operations.filter(({ module, resourceType }) => {
      return namesNoType(module) && resourceType !== undefined;
    });

    expect(declared).toEqual([]);
  });

  test('every typed operation declares a type iam/check accepts', () => {
    const wrong = operations.filter(({ module, resourceType }) => {
      const types = checkedModules().get(module);
      if (!types || namesNoType(module)) return false;
      return typeof resourceType !== 'string' || !types.includes(resourceType);
    });

    expect(wrong).toEqual([]);
  });

  // An item operation resolves its SRN from the id it names, and a module
  // checked on the whole project declares none;
  // `naturaliEngineToolResourceKinds.test.ts` checks those through a real turn.
  test('every collection operation of a multi-type module declares a type its route checks', () => {
    const wrong = operations.filter(
      ({ module, action, resourceType, item, operationId }) => {
        const types = listModuleCheckedTypes(module);
        if (item || types.length < 2 || namesNoType(module)) return false;
        if (UNCHECKED_OPERATIONS.has(operationId)) return false;
        return !routeTypes.get(action)?.has(String(resourceType));
      }
    );

    expect(wrong).toEqual([]);
  });
});

/**
 * The writer rule asks a `builtin` tool's writer for each native action on
 * the type its route authorizes on, `x-iam-resource-type`, and nothing else.
 */
describe('the writer rule on a native builtin action', () => {
  const carried = (name: string) => {
    return carriedActionsOfTool({
      type: 'builtin',
      mcp: null,
      actions: [name],
    });
  };

  test('holds each action on its x-iam-resource-type', () => {
    const wrong = naturaliEngineTools.flatMap((def) => {
      if (!def.iamResourceType) return [];
      const [{ resourceType }] = carried(def.name);
      return resourceType === def.iamResourceType
        ? []
        : [`${def.name}: ${resourceType} ≠ ${def.iamResourceType}`];
    });

    expect(wrong).toEqual([]);
  });

  test("holds a whole-project module's action on the whole project", () => {
    const def = naturaliEngineTools.find((tool) => {
      return tool.name === 'get-project';
    });

    expect(def?.iamResourceType).toBeUndefined();
    expect(carried('get-project')).toEqual([
      { action: 'projects:GetProject', resourceType: '*' },
    ]);
  });

  test('refuses an action declaring no type, never a module default', () => {
    expect(() => {
      return carried('check-iam-permission');
    }).toThrow('declares no resource type');
  });
});

describe('a project price book', () => {
  test('is checked with the project actions, beside the whole project', () => {
    expect(
      findActionResourceTypes('projects:ManageProjectPrices')?.types
    ).toEqual(new Set([WHOLE_ROOT, 'price_book']));
  });
});

describe('organization actions on registry types', () => {
  test('each built-in one is checked on the types declaring it', () => {
    expect(
      findOrganizationActionResourceTypes('organizations:GetOrganization')
    ).toEqual(new Set(['*']));
    expect(
      findOrganizationActionResourceTypes('organizations:CreateApiKey')
    ).toEqual(new Set(['api_key']));
    expect(
      findOrganizationActionResourceTypes('organizations:ListStatements')
    ).toEqual(new Set(['statement']));
    expect(
      findOrganizationActionResourceTypes('organizations:GetStatement')
    ).toEqual(new Set(['statement']));
  });

  test('each built-in one is checked on a type an organization SRN names', () => {
    const misplaced = Object.entries(BUILT_IN_SRN_TYPES)
      .filter(([type, definition]) => {
        return (
          (definition.groupActions?.length ?? 0) > 0 &&
          organizationPlacementError(type) !== null
        );
      })
      .map(([type]) => {
        return type;
      });

    expect(misplaced).toEqual([]);
  });

  test('GetBalance is no action and balance no type', () => {
    expect(
      findOrganizationActionResourceTypes('organizations:GetBalance')
    ).toBeUndefined();
    expect(listAllActions().has('organizations:GetBalance')).toBe(false);
    expect(findSrnType('balance')).toBeUndefined();
  });
});
