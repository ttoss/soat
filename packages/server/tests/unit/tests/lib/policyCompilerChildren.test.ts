import { Op } from '@ttoss/postgresdb';
import type { PolicyDocument } from 'src/lib/iam';
import {
  compilePolicy,
  type ListParent,
  registerResourceFieldMap,
} from 'src/lib/policyCompiler';
import { decideOnChain } from 'src/lib/srnEvaluation';
import { projectSrn } from 'src/lib/srnNames';

/**
 * A run, task, firing, case or item is named under its parent; a compiled list
 * of one parent's children, or of every parent's where the list spans them,
 * shows exactly the rows evaluation allows on each row's nested name.
 */

const PROJECT = 'prj_1';
const ACTION = 'children:ListChildren';

/** Each child type with its parent, and whether its list spans parents. */
const CHILD_TYPES = [
  { type: 'task', parent: 'workflow', acrossParents: true },
  { type: 'orchestration_run', parent: 'orchestration', acrossParents: true },
  { type: 'playbook_case', parent: 'playbook', acrossParents: true },
  { type: 'eval_run', parent: 'eval', acrossParents: false },
  { type: 'trigger_firing', parent: 'trigger', acrossParents: false },
  { type: 'dataset_item', parent: 'dataset', acrossParents: false },
] as const;

for (const { type, parent, acrossParents } of CHILD_TYPES) {
  registerResourceFieldMap({
    resourceType: type,
    parentType: parent,
    publicIdColumn: { column: 'publicId' },
    ...(acrossParents
      ? { parentIdColumn: { column: 'publicId', alias: parent } }
      : {}),
  });
}

type Row = { parentId: string; publicId: string };

const ROWS: Row[] = ['a1', 'a2', 'b1'].flatMap((parentId) => {
  return ['c1', 'c2'].map((publicId) => {
    return { parentId, publicId };
  });
});

const likeMatches = (pattern: string, value: string): boolean => {
  const source = pattern
    .split(/(\\[%_]|%|_)/)
    .map((part) => {
      if (part === '%') return '.*';
      if (part === '_') return '.';
      const literal = part.startsWith('\\') ? part.slice(1) : part;
      return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`).test(value);
};

const valueMatches = (condition: unknown, value: string): boolean => {
  if (typeof condition === 'string') return condition === value;
  const like = (condition as Record<symbol, string>)[Op.like];
  if (like === undefined) throw new Error('unexpected condition');
  return likeMatches(like, value);
};

/** Reads the subset of a WHERE clause the compiler emits for ids. */
const rowMatches = (
  where: Record<string | symbol, unknown>,
  row: Row,
  parentType: string
): boolean => {
  return Reflect.ownKeys(where).every((key): boolean => {
    const value = where[key];
    if (key === Op.and) {
      return (value as Record<string, unknown>[]).every((part) => {
        return rowMatches(part, row, parentType);
      });
    }
    if (key === Op.or) {
      return (value as Record<string, unknown>[]).some((part) => {
        return rowMatches(part, row, parentType);
      });
    }
    if (key === Op.not) {
      return !rowMatches(value as Record<string, unknown>, row, parentType);
    }
    if (key === 'publicId') return valueMatches(value, row.publicId);
    if (key === `$${parentType}.public_id$`) {
      return valueMatches(value, row.parentId);
    }
    throw new Error(`unexpected column ${String(key)}`);
  });
};

const owned = (statement: PolicyDocument['statement']) => {
  return [{ owner: { kind: 'top' as const }, document: { statement } }];
};

const allow = (...resource: string[]) => {
  return { effect: 'Allow' as const, action: [ACTION], resource };
};

const deny = (...resource: string[]) => {
  return { effect: 'Deny' as const, action: [ACTION], resource };
};

const statementsFor = (parent: string, type: string) => {
  const root = `srn:project/${PROJECT}`;
  return {
    everything: [allow('*')],
    project: [allow(root)],
    oneParentsChildren: [allow(`${root}/${parent}/a1/${type}/*`)],
    everyParentsCollection: [allow(`${root}/${parent}/*/${type}`)],
    oneParent: [allow(`${root}/${parent}/a1`)],
    parentGlobOneChild: [allow(`${root}/${parent}/a?/${type}/c1`)],
    anyParentOneChild: [allow(`${root}/${parent}/*/${type}/c2`)],
    oneChild: [allow(`${root}/${parent}/a1/${type}/c1`)],
    denyOneParent: [allow('*'), deny(`${root}/${parent}/a2`)],
    denyChildEverywhere: [allow('*'), deny(`${root}/${parent}/*/${type}/c1`)],
    denyOneChild: [allow('*'), deny(`${root}/${parent}/a1/${type}/c2`)],
    otherProject: [allow(`srn:project/prj_2/${parent}/a1/${type}/*`)],
    otherType: [allow(`${root}/agent/a1`)],
    mixed: [
      allow(`${root}/${parent}/a1/${type}/*`, `${root}/${parent}/b?`),
      deny(`${root}/${parent}/b1/${type}/c2`),
    ],
  };
};

const evaluated = (args: {
  statement: PolicyDocument['statement'];
  parent: string;
  type: string;
  row: Row;
}): boolean => {
  const name = projectSrn({
    projectId: PROJECT,
    type: args.type,
    parent: { type: args.parent, id: args.row.parentId },
    id: args.row.publicId,
  });
  return decideOnChain({
    policies: owned(args.statement),
    chain: { name, links: [], tagBags: [] },
    action: ACTION,
  }).allowed;
};

const listed = (args: {
  statement: PolicyDocument['statement'];
  parent: string;
  type: string;
  listParent?: ListParent;
}): Row[] => {
  const compiled = compilePolicy({
    policies: [owned(args.statement)],
    action: ACTION,
    resourceType: args.type,
    projectPublicId: PROJECT,
    links: [],
    parent: args.listParent,
  });
  const rows = args.listParent
    ? ROWS.filter((row) => {
        return row.parentId === args.listParent!.id;
      })
    : ROWS;
  if (!compiled.hasAccess) return [];
  return rows.filter((row) => {
    return rowMatches(compiled.where, row, args.parent);
  });
};

describe.each(CHILD_TYPES)(
  'a compiled list of $type rows',
  ({ type, parent, acrossParents }) => {
    const cases = Object.entries(statementsFor(parent, type));

    test.each(cases)('under one parent, %s', (_, statement) => {
      const rows = listed({
        statement,
        parent,
        type,
        listParent: { id: 'a1', tags: null },
      });
      const allowed = ROWS.filter((row) => {
        return (
          row.parentId === 'a1' && evaluated({ statement, parent, type, row })
        );
      });
      expect(rows).toEqual(allowed);
    });

    if (!acrossParents) return;

    test.each(cases)('across parents, %s', (_, statement) => {
      const rows = listed({ statement, parent, type });
      const allowed = ROWS.filter((row) => {
        return evaluated({ statement, parent, type, row });
      });
      expect(rows).toEqual(allowed);
    });

    test('across parents, a `**` before the parent lists exactly the rows evaluation allows', () => {
      const statement = [
        allow(`srn:project/${PROJECT}/**/${type}/c1`, `srn:**/b1/${type}/*`),
        deny(`srn:**/${parent}/a2`),
      ];
      const rows = listed({ statement, parent, type });
      const allowed = ROWS.filter((row) => {
        return evaluated({ statement, parent, type, row });
      });
      expect(rows).toEqual(allowed);
    });
  }
);

describe('every pattern over a short alphabet lists exactly the rows evaluation allows', () => {
  const { type, parent } = CHILD_TYPES[0];
  const alphabet = [
    '**',
    '*',
    'project',
    PROJECT,
    parent,
    'a1',
    'a?',
    '*1',
    type,
    'c1',
    'c%31',
  ];
  let level = alphabet.map((segment) => {
    return `srn:${segment}`;
  });
  const all: string[] = [];
  for (let length = 1; length <= 4; length += 1) {
    all.push(
      ...level.filter((pattern) => {
        return !pattern.endsWith('**');
      })
    );
    level = level.flatMap((head) => {
      return alphabet.map((segment) => {
        return `${head}/${segment}`;
      });
    });
  }

  test.each(['Allow', 'Deny'] as const)('as an %s', (effect) => {
    for (const pattern of all) {
      const statement =
        effect === 'Allow' ? [allow(pattern)] : [allow('*'), deny(pattern)];
      for (const listParent of [undefined, { id: 'a1', tags: null }]) {
        const rows = listed({ statement, parent, type, listParent });
        const allowed = ROWS.filter((row) => {
          return (
            (!listParent || row.parentId === listParent.id) &&
            evaluated({ statement, parent, type, row })
          );
        });
        expect({ pattern, listParent, rows }).toEqual({
          pattern,
          listParent,
          rows: allowed,
        });
      }
    }
  });
});

test('a type listed across parents with no parent id column refuses to compile', () => {
  expect(() => {
    return listed({
      statement: [allow('*')],
      parent: 'trigger',
      type: 'trigger_firing',
    });
  }).toThrow(/parentIdColumn/);
});

describe('the names the acceptance names', () => {
  const decide = (resource: string, name: string): boolean => {
    return decideOnChain({
      policies: owned([allow(resource)]),
      chain: { name, links: [], tagBags: [] },
      action: ACTION,
    }).allowed;
  };
  const root = `srn:project/${PROJECT}`;

  test('a grant on one run allows that run only', () => {
    const grant = `${root}/orchestration/o1/orchestration_run/r1`;
    expect(decide(grant, grant)).toBe(true);
    expect(decide(grant, `${root}/orchestration/o1/orchestration_run/r2`)).toBe(
      false
    );
    expect(decide(grant, `${root}/orchestration/o2/orchestration_run/r1`)).toBe(
      false
    );
  });

  test("a grant on one workflow's tasks reaches them and no other's", () => {
    const grant = `${root}/workflow/w1/task/*`;
    expect(decide(grant, `${root}/workflow/w1/task/t1`)).toBe(true);
    expect(decide(grant, `${root}/workflow/w2/task/t1`)).toBe(false);
  });

  test("the every-workflow collection is reached by a grant on every workflow's tasks, not one's", () => {
    const collection = projectSrn({
      projectId: PROJECT,
      type: 'task',
      parent: { type: 'workflow' },
    });
    expect(collection).toBe(`${root}/workflow/*/task`);
    expect(decide(`${root}/workflow/*/task`, collection)).toBe(true);
    expect(decide(`${root}/workflow/w1/task`, collection)).toBe(false);
    expect(decide(`${root}/workflow/w1`, collection)).toBe(false);
  });
});
