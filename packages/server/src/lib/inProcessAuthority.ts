import type { IncomingMessage } from 'node:http';

import type { ParentToolCall } from './generationProgress';
import type { WorkAuthority } from './workAuthority';

/**
 * What an in-process request carries from the work making it: the authority
 * it runs under, the end user (actor) that work serves and, from a
 * generation's turn, that generation and the tool call making the request.
 */
export type AttachedWork = {
  authority: WorkAuthority;
  actor: string | null;
  generation: string | null;
  call?: ParentToolCall | null;
};

/**
 * Keyed by the request object itself: no header carries it, so nothing
 * outside the process can claim one.
 */
const ATTACHED = new WeakMap<IncomingMessage, AttachedWork>();

export const attachWork = (args: {
  req: IncomingMessage;
  work: AttachedWork;
}): void => {
  ATTACHED.set(args.req, args.work);
};

export const attachedWork = (
  req: IncomingMessage
): AttachedWork | undefined => {
  return ATTACHED.get(req);
};

const SIGNALS = new WeakMap<IncomingMessage, AbortSignal>();

export const attachSignal = (args: {
  req: IncomingMessage;
  signal: AbortSignal;
}): void => {
  SIGNALS.set(args.req, args.signal);
};

/**
 * The in-process caller's signal: aborted once the work that dispatched the
 * request is abandoned. A route that starts long work hands it on, so that
 * work stops too. A request off the network carries none.
 */
export const requestSignal = (
  req: IncomingMessage
): AbortSignal | undefined => {
  return SIGNALS.get(req);
};
