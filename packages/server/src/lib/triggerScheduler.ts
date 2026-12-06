import { Op } from '@ttoss/postgresdb';
import createDebug from 'debug';

import { db } from '../db';
import { emitActivityEntry } from './activity';
import { loggableError } from './loggableError';
import { createScheduler, createSweep } from './scheduler';
import {
  failExhaustedEventFirings,
  sweepDueEventFirings,
} from './triggerEventFirings';
import { recordRefusedFiring } from './triggerFirings';
import { computeNextFireAt } from './triggerValidation';

const log = createDebug('naturali-engine:triggers');

/**
 * Finds active schedule triggers whose fire is due (`type='schedule'`,
 * `active=true`, `nextFireAt <= now`), atomically claims each one by advancing
 * `nextFireAt` to the next occurrence computed from **now**, and fires it.
 *
 * The claim is a guarded conditional `UPDATE` (advance only if `nextFireAt` is
 * still the value we read), so overlapping ticks or multiple server instances
 * fire each due trigger exactly once. Recomputing from `now` (not from the
 * missed due time) is the misfire-coalescing rule: occurrences missed while the
 * server was down collapse into at most one catch-up firing, then the normal
 * cadence resumes.
 *
 * Returns the number of triggers claimed for firing this tick.
 */
export const fireDueTriggers = createSweep({
  log,
  name: 'fireDueTriggers',
  inFlight: new Set<number>(),
  findDue: ({ now, limit }) => {
    return db.Trigger.findAll({
      where: {
        type: 'schedule',
        active: true,
        nextFireAt: { [Op.lte]: now },
        // A paused project's schedules are not fired at all, rather than fired
        // and refused: a `* * * * *` trigger would otherwise write a failed
        // firing every minute of the pause. Its resume re-anchors them.
        projectId: {
          [Op.notIn]: db.sequelize.literal(
            '(SELECT "id" FROM "projects" WHERE "paused_at" IS NOT NULL)'
          ),
        },
      },
      order: [['nextFireAt', 'ASC']],
      limit,
    });
  },
  idOf: (trigger) => {
    return trigger.id as number;
  },
  claim: async ({ row: trigger, now }) => {
    const cron = trigger.cron as string | null;
    const dueAt = trigger.nextFireAt as Date | null;
    if (!cron || !dueAt) return false;

    let nextFireAt: Date | null;
    try {
      nextFireAt = computeNextFireAt(cron, now);
    } catch (error) {
      log(
        'fireDueTriggers: invalid cron trigger=%s %o',
        trigger.publicId,
        loggableError(error)
      );
      return false;
    }

    // Atomic claim: advance nextFireAt only if it still equals the value we
    // read, so a single worker fires each due occurrence.
    const [claimed] = await db.Trigger.update(
      { nextFireAt },
      { where: { id: trigger.id as number, nextFireAt: dueAt } }
    );
    return claimed > 0;
  },
  // Lazy so this scheduler stays off the orchestrations↔engine import cycle,
  // matching the `/hooks` router. A static import front-loads triggerDispatch's
  // graph at app init and 500s every orchestration-run POST.
  handle: async ({ row: trigger }) => {
    const { prepareFiring, runFiringDispatch } =
      await import('./triggerDispatch');
    let prepared: Awaited<ReturnType<typeof prepareFiring>>;
    try {
      prepared = await prepareFiring({
        triggerPublicId: trigger.publicId as string,
        source: 'schedule',
        fireInput: null,
      });
    } catch (error) {
      await recordRefusedFiring({
        trigger,
        source: 'schedule',
        input: (trigger.input as Record<string, unknown> | null) ?? null,
        error,
      });
      return;
    }
    await runFiringDispatch(prepared);
    void emitActivityEntry({
      projectId: trigger.projectId as number,
      kind: 'schedule_fired',
      summary: `Schedule trigger '${trigger.publicId as string}' fired`,
      refId: trigger.publicId as string,
    });
  },
});

const scheduler = createScheduler({
  log,
  defaultIntervalMs: 30000,
  envVar: 'NATURALI_ENGINE_TRIGGER_SCHEDULER_INTERVAL_MS',
  disabledEnvVar: 'NATURALI_ENGINE_TRIGGER_SCHEDULER_DISABLED',
  sweeps: [fireDueTriggers, sweepDueEventFirings, failExhaustedEventFirings],
});

/**
 * Starts the background trigger scheduler loop. Called once from `server.ts` at
 * startup; unit tests never import the server entrypoint, so the timer is not
 * created during tests (they drive {@link fireDueTriggers} directly). Disabled
 * with `NATURALI_ENGINE_TRIGGER_SCHEDULER_DISABLED=true`; interval from
 * `NATURALI_ENGINE_TRIGGER_SCHEDULER_INTERVAL_MS` (default 30s). The timer is unref'd so it
 * never keeps the process alive, and repeated calls are a no-op.
 */
export const startTriggerScheduler = scheduler.start;
