import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The in-process caller's abort signal, ambient for the request it dispatched:
 * aborted once the work that dispatched it is abandoned. Routes never read
 * it; the long-work boundaries do (a generation segment, a provider call, an
 * embedding, a knowledge search), so every route stops with its caller.
 * A request off the network carries none.
 */
const callerStore = new AsyncLocalStorage<AbortSignal | undefined>();

/**
 * Runs one dispatched request in its caller's scope. The scope's signal
 * aborts only while the request is in flight: work still running once it has
 * answered outlives the caller.
 */
export const runWithCallerSignal = async <T>(args: {
  signal: AbortSignal | undefined;
  fn: () => Promise<T>;
}): Promise<T> => {
  const { signal } = args;
  if (!signal) return args.fn();
  const scoped = new AbortController();
  const forward = () => {
    scoped.abort(signal.reason);
  };
  if (signal.aborted) forward();
  else signal.addEventListener('abort', forward, { once: true });
  try {
    return await callerStore.run(scoped.signal, args.fn);
  } finally {
    signal.removeEventListener('abort', forward);
  }
};

/** The caller's signal in scope, if any. */
export const callerSignal = (): AbortSignal | undefined => {
  return callerStore.getStore();
};

/** `signal` composed with the caller's in scope. */
export const withCallerSignal = (
  signal: AbortSignal | undefined
): AbortSignal | undefined => {
  const caller = callerSignal();
  if (!caller || caller === signal) return signal;
  return signal ? AbortSignal.any([signal, caller]) : caller;
};

/**
 * The one hand-off: `work` meant to outlive its caller (a background
 * generation, an unwaited turn, a queue kick, an event's subscribers) starts
 * outside the caller's scope.
 */
export const outliveCaller = <T>(work: () => T): T => {
  return callerStore.run(undefined, work);
};
