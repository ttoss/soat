import createDebug from 'debug';

import { deciders, type MappedDecider, updateDecider } from './deciders';
import { deciderVersionStore } from './deciderVersionSnapshot';
import type { RequestPrincipal } from './principals';
import {
  type ArchivedVersionRow,
  configObject,
  makeVersionArchive,
  mapArchivedVersionFields,
  toResourceRef,
} from './resourceVersions';
import type { Writer } from './writerRule';

const log = createDebug('naturali-engine:deciders');

/**
 * A decider's history of question sets and escalations. Versions are archived by the write path in
 * `deciders.ts`, never from here; a restore is an ordinary update carrying an
 * archived question set, so it is validated and versioned like any other.
 */

export const mapDeciderVersion = (
  version: ArchivedVersionRow,
  deciderPublicId: string
) => {
  return {
    decider_id: deciderPublicId,
    ...mapArchivedVersionFields(version),
  };
};

const deciderVersionArchive = makeVersionArchive({
  store: deciderVersionStore,
  loadResource: async (args) => {
    return toResourceRef(await deciders.getByPublicId(args));
  },
  mapVersion: mapDeciderVersion,
  applyConfig: async (args): Promise<MappedDecider> => {
    return updateDecider({
      projectIds: args.projectIds,
      id: args.id,
      questions: args.config.questions,
      // An archived set with no escalation clears the live one.
      escalation: configObject(args.config.escalation),
      versionLabel: args.label,
      createdBy: args.createdBy,
      writer: args.writer,
    });
  },
});

export const listDeciderVersions = async (args: {
  projectIds?: number[];
  deciderId: string;
  limit?: number;
  cursor?: string;
}) => {
  log('listDeciderVersions: id=%s', args.deciderId);
  return deciderVersionArchive.listVersions({
    projectIds: args.projectIds,
    resourceId: args.deciderId,
    limit: args.limit,
    cursor: args.cursor,
  });
};

export const getDeciderVersion = async (args: {
  projectIds?: number[];
  deciderId: string;
  version: number;
}) => {
  log('getDeciderVersion: id=%s version=%d', args.deciderId, args.version);
  return deciderVersionArchive.getVersion({
    projectIds: args.projectIds,
    resourceId: args.deciderId,
    version: args.version,
  });
};

/** Appends the archived question set as a new version. */
export const restoreDeciderVersion = async (args: {
  projectIds?: number[];
  deciderId: string;
  version: number;
  label?: string | null;
  createdBy: RequestPrincipal | null;
  writer: Writer;
}): Promise<MappedDecider> => {
  log('restoreDeciderVersion: id=%s version=%d', args.deciderId, args.version);
  return deciderVersionArchive.restoreVersion({
    projectIds: args.projectIds,
    resourceId: args.deciderId,
    version: args.version,
    label: args.label,
    createdBy: args.createdBy,
    writer: args.writer,
  });
};
