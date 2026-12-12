import { resolveNaturaliEngineTools } from 'src/lib/agentToolResolverExternalTools';
import {
  AGENT_EXCLUDED_ACTIONS,
  isAgentExcludedAction,
  withoutAgentExcludedActions,
} from 'src/lib/naturaliEngineAgentActions';
import { naturaliEngineTools } from 'src/lib/naturaliEngineTools';

import { ORPHAN_AUTHORITY } from '../../fixtures/workAuthority';

// A protocol test reads the call, not its meter: no project, so the
// recorder's write is refused and swallowed.
const UNMETERED = {
  projectId: 0,
  toolId: null,
  workId: null,
  attribution: {},
  sender: { authority: ORPHAN_AUTHORITY },
};

/**
 * The exclusions are declared in the OpenAPI specs, so these assert against the
 * real catalog rather than a fixture: a spec that loses its annotation, or an
 * operationId that is renamed out from under one, fails here.
 */
describe('actions withheld from the agent tool surface', () => {
  // Named one by one rather than by a pattern: each is on the list for a reason
  // that a rule over names would not capture, and a rule would quietly admit
  // whatever a later spec happens to call something.
  test.each([
    // A human label is what a judge's calibration is measured against, and
    // calibration can hold a promotion.
    ['label-eval-result'],
    ['clear-eval-result-label'],
    // Minting or reading a credential.
    ['create-api-key'],
    ['update-api-key'],
    ['delete-api-key'],
    ['get-api-key'],
    ['login-user'],
    ['bootstrap-user'],
    ['get-trigger-secret'],
    ['rotate-trigger-secret'],
    ['get-webhook-secret'],
    ['rotate-webhook-secret'],
    ['create-secret'],
    ['update-secret'],
    ['delete-secret'],
    // Changing who may do what.
    ['attach-user-policies'],
    ['create-policy'],
    ['update-policy'],
    ['delete-policy'],
    ['create-user'],
    ['delete-user'],
    ['list-users'],
    ['get-user'],
    // Rewriting the meter its own spend is priced against.
    ['update-ai-provider-prices'],
    ['update-project-prices'],
  ])('%s is excluded', (action) => {
    expect(isAgentExcludedAction(action)).toBe(true);
  });

  // The exclusion is per surface, not a removal: an MCP client is a person
  // acting as themselves, and these are ordinary operations for them.
  test('every excluded action is still in the catalog', () => {
    for (const action of AGENT_EXCLUDED_ACTIONS) {
      expect(
        naturaliEngineTools.some((tool) => {
          return tool.name === action;
        })
      ).toBe(true);
    }
  });

  test.each([
    ['search-knowledge'],
    ['create-agent-generation'],
    ['get-secret'],
    ['list-decisions'],
    // Refused per decision instead: one holding an approval is never answered
    // by a builtin call (`DECISION_ANSWERED_BY_PERSON`).
    ['answer-decision'],
    ['get-ai-provider-prices'],
  ])('%s stays available', (action) => {
    expect(isAgentExcludedAction(action)).toBe(false);
  });

  // `get-secret` answers `has_value` rather than the value, so reading a
  // secret's metadata is not reading its material — which is why the three
  // writes are excluded and the read is not.
  test('get-secret returns no secret material', () => {
    const def = naturaliEngineTools.find((tool) => {
      return tool.name === 'get-secret';
    });
    expect(def?.acceptedBodyFields ?? []).not.toContain('value');
  });

  describe('withoutAgentExcludedActions', () => {
    test('drops excluded actions and keeps the rest', () => {
      expect(
        withoutAgentExcludedActions({
          actions: ['search-knowledge', 'create-api-key', 'list-agents'],
          toolName: 'mixed',
        })
      ).toEqual(['search-knowledge', 'list-agents']);
    });

    test('leaves an unexcluded binding untouched', () => {
      const actions = ['search-knowledge', 'list-agents'];
      expect(withoutAgentExcludedActions({ actions, toolName: 't' })).toEqual(
        actions
      );
    });
  });

  // The write refuses these, so a stored row can only name one by having been
  // written elsewhere — the surface must still not carry it.
  test('a stored binding naming an excluded action resolves without it', () => {
    const resolved = resolveNaturaliEngineTools({
      authority: null,
      meter: UNMETERED,
      typedTool: {
        name: 'legacy',
        description: null,
        actions: ['create-api-key', 'list-decisions'],
      },
      buildContextHeaders: () => {
        return {};
      },
      logToolCallingError: () => {},
    });

    expect(Object.keys(resolved)).toEqual(['legacy_list-decisions']);
  });
});
