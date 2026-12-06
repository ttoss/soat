import { eventBus, type NaturaliEngineEvent } from 'src/lib/eventBus';

import { SETTLE_WINDOW_MS } from './poll';

/** Long enough for an emit behind a retried lookup; short of the test timeout. */
const WAIT_MS = 5000;

/**
 * Runs `action` and answers the events of `type` it caused that `where`
 * accepts, once `count` have arrived. An emit that first reads its record
 * lands after the response, so arrival is awaited rather than assumed.
 * `settle` keeps listening `SETTLE_WINDOW_MS` past that, so a test can assert
 * no more than `count` arrive (`count: 0` for none).
 */
export const captureEvents = async (args: {
  type: string;
  where: (event: NaturaliEngineEvent) => boolean;
  action: () => Promise<unknown>;
  count?: number;
  settle?: boolean;
}): Promise<NaturaliEngineEvent[]> => {
  const wanted = args.count ?? 1;
  const seen: NaturaliEngineEvent[] = [];
  let arrived: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const handler = (event: NaturaliEngineEvent) => {
    if (event.type !== args.type) return;
    if (!args.where(event)) return;
    seen.push(event);
    if (seen.length === wanted) arrived();
  };
  if (wanted === 0) arrived();

  let timer: NodeJS.Timeout | undefined;
  eventBus.on('naturali-engine:event', handler);
  try {
    await args.action();
    await Promise.race([
      done,
      new Promise((resolve) => {
        timer = setTimeout(resolve, WAIT_MS);
      }),
    ]);
    if (args.settle) {
      await new Promise((resolve) => {
        setTimeout(resolve, SETTLE_WINDOW_MS);
      });
    }
  } finally {
    clearTimeout(timer);
    eventBus.off('naturali-engine:event', handler);
  }
  return seen;
};

/** A record as it reads on the wire: dates serialized, `undefined` dropped. */
export const asWire = (value: object): unknown => {
  return JSON.parse(JSON.stringify(value));
};
