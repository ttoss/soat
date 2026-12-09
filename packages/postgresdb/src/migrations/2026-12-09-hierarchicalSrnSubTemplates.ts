import { defineMigration } from '@ttoss/postgresdb';

import {
  holdsOldSrnForm,
  rewriteStoredSrns,
} from './2026-12-02-hierarchicalSrns';

/**
 * contract-of: 2026-12-02-hierarchical-srns
 *
 * Reruns the rewrite on the rows still in the colon form: a formation
 * template's `{ "sub": … }` resource names.
 */
export const hierarchicalSrnSubTemplates = defineMigration({
  name: '2026-12-09-hierarchical-srn-sub-templates',
  description:
    'Stored SRNs still in the colon form, among them formation templates naming a resource through a sub template, rewritten to the hierarchical form.',
  isApplied: async (context) => {
    return !(await holdsOldSrnForm(context));
  },
  up: async (context) => {
    await rewriteStoredSrns({ context, rows: 'oldForm' });
  },
});
