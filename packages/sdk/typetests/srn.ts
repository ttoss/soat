/**
 * Compiled by `pnpm typecheck`: each `@ts-expect-error` line is a name the
 * registry refuses, so an SDK that accepts it fails the check.
 */
import {
  buildSrn,
  BUILT_IN_SRN_TYPES,
  type BuiltInSrnType,
  createSrnBuilder,
  type SrnStep,
} from '../src/index';

export const built = [
  buildSrn({ steps: [{ type: 'project', id: 'prj_a' }] }),
  buildSrn({ steps: [{ type: 'project' }] }),
  buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      { type: 'agent', id: 'agt_1' },
    ],
  }),
  buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      { type: 'memory_store', id: 'mst_1' },
      { type: 'memory' },
    ],
  }),
  buildSrn({ steps: [{ type: 'policy', id: 'pol_1' }] }),
  buildSrn({
    steps: [
      { type: 'project_group', id: 'grp_1' },
      { type: 'policy', id: 'pol_1' },
    ],
  }),
];

export const refused = (wide: SrnStep[]) => {
  return [
    // @ts-expect-error an unknown type
    buildSrn({ steps: [{ type: 'agnet', id: 'agt_1' }] }),
    buildSrn({
      steps: [
        { type: 'project', id: 'prj_a' },
        // @ts-expect-error an unknown type under a known parent
        { type: 'agnet', id: 'agt_1' },
      ],
    }),
    // @ts-expect-error `agent` sits under `project`, never at the top level
    buildSrn({ steps: [{ type: 'agent', id: 'agt_1' }] }),
    buildSrn({
      steps: [
        { type: 'project', id: 'prj_a' },
        // @ts-expect-error `memory` sits under `memory_store`
        { type: 'memory', id: 'mem_1' },
      ],
    }),
    buildSrn({
      steps: [
        // @ts-expect-error only the last step omits its id
        { type: 'project' },
        { type: 'agent', id: 'agt_1' },
      ],
    }),
    // @ts-expect-error steps whose types the table cannot vouch for
    buildSrn({ steps: wide }),
  ];
};

const naturali = createSrnBuilder({
  types: [
    { type: 'channel', parents: ['project'], tagged: true },
    { type: 'channel_message', parents: ['channel'] },
  ],
});

export const deployment = [
  naturali.buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      { type: 'channel', id: 'chn_1' },
      { type: 'channel_message', id: 'msg_1' },
    ],
  }),
  naturali.buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      { type: 'agent', id: 'agt_1' },
    ],
  }),
  naturali.buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      // @ts-expect-error `channel_message` sits under `channel`
      { type: 'channel_message', id: 'msg_1' },
    ],
  }),
  buildSrn({
    steps: [
      { type: 'project', id: 'prj_a' },
      // @ts-expect-error a deployment type is unknown to the built-in builder
      { type: 'channel', id: 'chn_1' },
    ],
  }),
];

/** A table known only at run time vouches for nothing, so every type is open. */
export const runtimeTable = (
  types: { type: string; parents: (string | null)[] }[]
) => {
  return createSrnBuilder({ types }).buildSrn({
    steps: [{ type: 'anything', id: 'x' }],
  });
};

export const table: readonly (string | null)[] =
  BUILT_IN_SRN_TYPES.memory.parents;
export const typeNames: BuiltInSrnType[] = ['project', 'ai_provider'];
// @ts-expect-error not a built-in type
export const notAType: BuiltInSrnType = 'agnet';
