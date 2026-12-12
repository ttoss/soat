import { findOrganizationActionResourceTypes } from '../../../../src/lib/iamRegistrations';
import {
  conditionKeysOf,
  getPermissionCatalog,
  listAllActions,
  readsShowing,
} from '../../../../src/lib/permissionCatalog';

describe('permissionCatalog', () => {
  describe('when the permissions directory cannot be found', () => {
    test('returns an empty catalog instead of throwing', () => {
      jest.isolateModules(() => {
        jest.doMock('node:fs', () => {
          return {
            ...jest.requireActual('node:fs'),
            existsSync: () => {
              return false;
            },
          };
        });

        // jest.isolateModules requires require() for synchronous module loading
        // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any
        const isolated: any = require('../../../../src/lib/permissionCatalog');

        expect(isolated.getPermissionCatalog()).toEqual({ modules: [] });
      });
    });

    test('a policy naming an action key is refused', () => {
      jest.isolateModules(() => {
        jest.doMock('node:fs', () => {
          return {
            ...jest.requireActual('node:fs'),
            existsSync: () => {
              return false;
            },
          };
        });

        // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any
        const isolated: any = require('../../../../src/lib/iamEngine');

        expect(
          isolated.validatePolicyDocument({
            statement: [
              {
                effect: 'Allow',
                action: ['tasks:TransitionTask'],
                condition: { StringEquals: { 'tasks:Transition': 'start' } },
              },
            ],
          }).valid
        ).toBe(false);
      });
    });
  });

  describe('getPermissionCatalog', () => {
    test('loads modules with their actions from permissions/*.json', () => {
      const catalog = getPermissionCatalog();

      expect(Array.isArray(catalog.modules)).toBe(true);
      expect(catalog.modules.length).toBeGreaterThan(0);

      const agents = catalog.modules.find((m) => {
        return m.module === 'agents';
      });
      expect(agents).toBeDefined();
      expect(
        agents?.actions.some((a) => {
          return a.action === 'agents:CreateAgent';
        })
      ).toBe(true);
      // every action carries a human description for the consent screen
      for (const action of agents?.actions ?? []) {
        expect(action.action.startsWith('agents:')).toBe(true);
        expect(typeof action.description).toBe('string');
      }
    });

    test('deduplicates actions that map to the same permission', () => {
      const catalog = getPermissionCatalog();
      const agents = catalog.modules.find((m) => {
        return m.module === 'agents';
      });
      const generationActions =
        agents?.actions.filter((a) => {
          return a.action === 'agents:CreateAgentGeneration';
        }) ?? [];
      // createAgentGeneration and submitAgentToolOutputs share one action
      expect(generationActions.length).toBe(1);
    });

    test('modules are sorted and unique', () => {
      const catalog = getPermissionCatalog();
      const names = catalog.modules.map((m) => {
        return m.module;
      });
      expect(names).toEqual([...new Set(names)].sort());
    });
  });

  describe('listAllActions', () => {
    test('returns a flat set of every known action', () => {
      const actions = listAllActions();
      expect(actions.has('agents:CreateAgent')).toBe(true);
      expect(actions.has('projects:GetProject')).toBe(true);
    });
  });

  describe('readsShowing', () => {
    test('names the Get and List reads of the noun and of what it holds', () => {
      expect(
        readsShowing({ module: 'collections', noun: 'Collection' })
      ).toEqual(
        [
          'collections:ListCollections',
          'collections:GetCollection',
          'collections:ListCollectionItems',
          'collections:GetCollectionItem',
        ].sort()
      );
    });

    test('reads a plural that ends in -ies', () => {
      expect(readsShowing({ module: 'audit', noun: 'AuditEntry' })).toEqual([
        'audit:GetAuditEntry',
        'audit:ListAuditEntries',
      ]);
    });

    test('keeps a sibling noun of the module out', () => {
      expect(readsShowing({ module: 'deciders', noun: 'Decision' })).toEqual([
        'deciders:GetDecision',
        'deciders:ListDecisionRecurrences',
        'deciders:ListDecisions',
      ]);
    });

    test('throws when the noun names no read of the module', () => {
      expect(() => {
        return readsShowing({ module: 'tools', noun: 'Tol' });
      }).toThrow(/tools.*Tol/);
    });
  });
  describe('condition_keys', () => {
    const declaring = [...listAllActions()].filter((action) => {
      return conditionKeysOf(action).size > 0;
    });

    test('tasks declares tasks:Transition and tasks:State', () => {
      expect([...conditionKeysOf('tasks:TransitionTask')]).toEqual([
        'tasks:Transition',
      ]);
      expect([...conditionKeysOf('tasks:CreateTask')]).toEqual(['tasks:State']);
      expect(conditionKeysOf('tasks:GetTask').size).toBe(0);
    });

    test.each(declaring)(
      '%s declares only keys of its own module',
      (action) => {
        const module = action.split(':')[0];
        for (const key of conditionKeysOf(action)) {
          expect(key).toMatch(new RegExp(`^${module}:[A-Z][A-Za-z]*$`));
        }
      }
    );

    // An organization check carries request tags only, and a list read is
    // compiled to SQL with no per-request value: neither can supply a key.
    test.each(declaring)(
      '%s is neither an organization action nor a list read',
      (action) => {
        expect(findOrganizationActionResourceTypes(action)).toBeUndefined();
        expect(action).not.toMatch(/^[a-z-]+:List/);
      }
    );
  });
});
