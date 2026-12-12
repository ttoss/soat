/**
 * Every expand whose contract has not merged (`.claude/rules/postgresdb.md`).
 * `tests/harness/pendingContractions.test.mjs` fails when an entry outlives the
 * release after its expand, or disagrees with the code's markers.
 */
export type PendingContraction = {
  /** The expand migration's `name`. */
  expand: string;
  /** The column, table or value form the contract removes. */
  oldShape: string;
  /** Every file outside `src/migrations/` carrying this expand's marker. */
  shims: string[];
};

export const PENDING_CONTRACTIONS: PendingContraction[] = [
  {
    expand: '2026-12-12-approvals-are-decisions',
    oldShape:
      'approval_items and the ApprovalItem model; approvals: actions in stored statements; the approval_created and approval_resolved activity kinds',
    shims: [
      'packages/postgresdb/src/models/ActivityEntry.ts',
      'packages/server/src/lib/projectDependents.ts',
    ],
  },
];
