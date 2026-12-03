import {
  resourceGrantAuthority,
  type WorkAuthority,
} from 'src/lib/workAuthority';

/** An unprompted firing's authority, as `firingWorkAuthority` builds it. */
export const triggerWorkAuthority = (args: {
  triggerPublicId: string;
  projectPublicId: string;
}): WorkAuthority => {
  return {
    ...resourceGrantAuthority({
      carrier: 'triggers',
      id: args.triggerPublicId,
      projectPublicId: args.projectPublicId,
    }),
    trigger: args.triggerPublicId,
  };
};
