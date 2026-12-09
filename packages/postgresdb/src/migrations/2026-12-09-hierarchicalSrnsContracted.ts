import { defineMigration } from '@ttoss/postgresdb';

import {
  holdsOldSrnForm,
  rewriteStoredSrns,
} from './2026-12-02-hierarchicalSrns';
import {
  holdsProjectGroupForm,
  organizationRename,
} from './2026-12-02-organizationRename';

/**
 * contract-of: 2026-12-02-hierarchical-srns
 * contract-of: 2026-12-02-organization-rename
 *
 * Reruns both rewrites on the rows the previous release wrote in the colon or
 * project-group form while they deployed, in their order.
 */
export const hierarchicalSrnsContracted = defineMigration({
  name: '2026-12-09-hierarchical-srns-contracted',
  description:
    'Stored SRNs the previous release wrote while 2026-12-02-hierarchical-srns and 2026-12-02-organization-rename deployed, rewritten to the organization and hierarchical form.',
  isApplied: async (context) => {
    return (
      !(await holdsOldSrnForm(context)) &&
      !(await holdsProjectGroupForm(context))
    );
  },
  up: async (context) => {
    await rewriteStoredSrns({ context, rows: 'oldForm' });
    await organizationRename.up(context);
  },
});
