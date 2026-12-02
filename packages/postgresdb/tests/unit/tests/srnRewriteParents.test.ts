import { rewritePolicyDocument } from '../../../src/migrations/srnRewriteDocuments';
import {
  CHILD_PARENTS,
  OLD_PROJECT_TYPES,
  oldGlobMatches,
  PARENT_ACTIONS,
  RENAMED_TYPES,
  type SrnLookups,
} from '../../../src/migrations/srnRewriteVocabulary';

const lookups: SrnLookups = {
  parentOf: () => {
    return null;
  },
  ownerOf: () => {
    return null;
  },
};

type Statement = { effect: string; action: string[]; resource: string[] };

const rewrite = (args: { action: string[]; resource: string }) => {
  const result = rewritePolicyDocument({
    document: {
      statement: [
        { effect: 'Allow', action: args.action, resource: [args.resource] },
      ],
    },
    lookups,
    where: 'policies row 1',
  });
  return (result.value as { statement: Statement[] }).statement;
};

/** Whether a statement on `name` allows `action`. */
const allows = (args: {
  statements: Statement[];
  name: string;
  action: string;
}): boolean => {
  return args.statements.some((statement) => {
    return (
      statement.effect === 'Allow' &&
      statement.resource.includes(args.name) &&
      statement.action.some((pattern) => {
        return oldGlobMatches(pattern, args.action);
      })
    );
  });
};

const oldName = (type: string): string => {
  return (
    Object.entries(RENAMED_TYPES).find(([, renamed]) => {
      return renamed === type;
    })?.[0] ?? type
  );
};

/** Each stored form naming one parent, and the name it is rewritten to. */
const storedForms = (parent: string): [string, string][] => {
  if (parent === 'user') return [['srn:user/usr_1', 'srn:user/usr_1']];
  const name = `srn:project/proj_A/${parent}/x_1`;
  const forms: [string, string][] = [[name, name]];
  if (OLD_PROJECT_TYPES.includes(oldName(parent)))
    forms.push([`srn:proj_A:${oldName(parent)}:x_1`, name]);
  return forms;
};

const cases = Object.entries(PARENT_ACTIONS).flatMap(([parent, actions]) => {
  return storedForms(parent).map(([stored, name]) => {
    return { parent, stored, name, ...actions };
  });
});

describe('an Allow on a parent after the migration', () => {
  test.each(cases)(
    "'$stored' grants none of its children's actions",
    ({ stored, name, own, children }) => {
      for (const action of [[...own, ...children], ['*']]) {
        const statements = rewrite({ action, resource: stored });
        for (const child of children) {
          expect(allows({ statements, name, action: child })).toBe(false);
        }
      }
    }
  );

  test.each(cases)(
    "'$stored' keeps its own actions",
    ({ stored, name, own }) => {
      for (const action of [[...own], ['*']]) {
        const statements = rewrite({ action, resource: stored });
        for (const one of own) {
          expect(allows({ statements, name, action: one })).toBe(true);
        }
      }
    }
  );

  test('every type with children states its actions', () => {
    for (const parent of new Set(Object.values(CHILD_PARENTS))) {
      expect(Object.keys(PARENT_ACTIONS)).toContain(parent);
    }
  });
});

/** Whether `pattern` reaches `name`: the name itself or an ancestor of it. */
const reaches = (pattern: string, name: string): boolean => {
  const steps = pattern.split('/');
  const parts = name.split('/');
  return (
    steps.length <= parts.length &&
    steps.every((step, index) => {
      return oldGlobMatches(step, parts[index]);
    })
  );
};

/** Whether a statement reaching `name` allows `action`. */
const grants = (args: {
  statements: Statement[];
  name: string;
  action: string;
}): boolean => {
  return args.statements.some((statement) => {
    return (
      statement.effect === 'Allow' &&
      statement.resource.some((pattern) => {
        return reaches(pattern, args.name);
      }) &&
      statement.action.some((pattern) => {
        return oldGlobMatches(pattern, args.action);
      })
    );
  });
};

const ANY_TYPE_FORMS = ['srn:proj_A:*:x_1', 'srn:project/proj_A/*/x_1'];

const anyTypeCases = Object.entries(CHILD_PARENTS).flatMap(
  ([child, parent]) => {
    return ANY_TYPE_FORMS.map((stored) => {
      return { stored, child, parent, ...PARENT_ACTIONS[parent] };
    });
  }
);

describe('an Allow on every type with one id after the migration', () => {
  test.each(anyTypeCases)(
    "'$stored' grants no $child of the $parent with that id",
    ({ stored, child, parent, own, children }) => {
      const name = `srn:project/proj_A/${parent}/x_1/${child}/c_1`;
      for (const action of [[...own, ...children], ['*']]) {
        const statements = rewrite({ action, resource: stored });
        for (const one of children) {
          expect(grants({ statements, name, action: one })).toBe(false);
        }
      }
    }
  );

  test.each(anyTypeCases)(
    "'$stored' keeps the $parent and the $child with that id",
    ({ stored, child, parent, own, children }) => {
      for (const action of [[...own, ...children], ['*']]) {
        const statements = rewrite({ action, resource: stored });
        const parentName = `srn:project/proj_A/${parent}/x_1`;
        for (const one of own) {
          expect(grants({ statements, name: parentName, action: one })).toBe(
            true
          );
        }
        const childName = `srn:project/proj_A/${parent}/p_9/${child}/x_1`;
        for (const one of children) {
          expect(grants({ statements, name: childName, action: one })).toBe(
            true
          );
        }
      }
    }
  );

  test.each(ANY_TYPE_FORMS)(
    "'%s' keeps every action on an item with that id",
    (stored) => {
      const statements = rewrite({ action: ['*'], resource: stored });
      const name = 'srn:project/proj_A/agent/x_1';
      expect(grants({ statements, name, action: 'agents:GetAgent' })).toBe(
        true
      );
    }
  );

  test.each(ANY_TYPE_FORMS)(
    "'%s' keeps a named action on a type the migration does not list",
    (stored) => {
      const statements = rewrite({
        action: ['channels:GetChannel', 'orchestrations:GetRun'],
        resource: stored,
      });
      const name = 'srn:project/proj_A/channel/x_1';
      expect(grants({ statements, name, action: 'channels:GetChannel' })).toBe(
        true
      );
    }
  );
});
