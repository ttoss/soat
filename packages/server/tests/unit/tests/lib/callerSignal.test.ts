import {
  callerSignal,
  outliveCaller,
  runWithCallerSignal,
  withCallerSignal,
} from 'src/lib/callerSignal';

describe("the caller's signal", () => {
  test('is ambient for the request and aborts with its caller', async () => {
    const caller = new AbortController();
    await runWithCallerSignal({
      signal: caller.signal,
      fn: async () => {
        await Promise.resolve();
        const seen = callerSignal();
        expect(seen?.aborted).toBe(false);
        caller.abort('gone');
        expect(seen?.aborted).toBe(true);
        expect(seen?.reason).toBe('gone');
      },
    });
  });

  test('stops aborting once the request has answered', async () => {
    const caller = new AbortController();
    let seen: AbortSignal | undefined;
    await runWithCallerSignal({
      signal: caller.signal,
      fn: async () => {
        seen = callerSignal();
      },
    });
    caller.abort();
    expect(seen?.aborted).toBe(false);
  });

  test('is absent from work handed off to outlive the caller', async () => {
    const caller = new AbortController();
    caller.abort();
    await runWithCallerSignal({
      signal: caller.signal,
      fn: async () => {
        expect(callerSignal()?.aborted).toBe(true);
        await outliveCaller(async () => {
          await Promise.resolve();
          expect(callerSignal()).toBeUndefined();
          expect(withCallerSignal(undefined)).toBeUndefined();
        });
        expect(callerSignal()?.aborted).toBe(true);
      },
    });
  });

  test('composes with a signal of the call', async () => {
    const caller = new AbortController();
    const own = new AbortController();
    await runWithCallerSignal({
      signal: caller.signal,
      fn: async () => {
        const composed = withCallerSignal(own.signal);
        caller.abort();
        expect(composed?.aborted).toBe(true);
        expect(own.signal.aborted).toBe(false);
      },
    });
  });

  test('a request with no signal keeps the scope it runs in', async () => {
    const caller = new AbortController();
    await runWithCallerSignal({
      signal: caller.signal,
      fn: () => {
        const outer = callerSignal();
        return runWithCallerSignal({
          signal: undefined,
          fn: async () => {
            expect(callerSignal()).toBe(outer);
          },
        });
      },
    });
  });
});
