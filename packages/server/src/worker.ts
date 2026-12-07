import 'dotenv/config';

import createDebug from 'debug';

import { app } from './app';
import { initializeDatabase, logDatabaseConnectionError } from './db';
import { auditor } from './lib/auditor';
import { loadBootConfigOrExit } from './lib/bootConfig';
import { startEvalWorker, stopEvalWorker } from './lib/evaluationWorker';
import {
  startOrchestrationScheduler,
  stopOrchestrationScheduler,
} from './lib/orchestrationScheduler';
import {
  inFlightTaskCount,
  startOrchestrationWorker,
  stopOrchestrationWorker,
} from './lib/orchestrationWorker';
import { prepareSchemaOrExit } from './schema';

const log = createDebug('naturali-engine:worker');

const SHUTDOWN_TIMEOUT_MS = 30_000;
const SHUTDOWN_POLL_MS = 50;

/**
 * Waits for tasks this process has already claimed to finish (be acked), up to
 * `SHUTDOWN_TIMEOUT_MS`. Tasks not finished in time are left un-acked; their
 * lease expires and another worker (or this one on restart) redelivers them, so
 * no work is lost. Resolves with the number of tasks still in flight.
 */
const drainInFlight = async (): Promise<number> => {
  const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS;
  while (inFlightTaskCount() > 0 && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, SHUTDOWN_POLL_MS);
    });
  }
  return inFlightTaskCount();
};

/**
 * Standalone worker entrypoint: the scheduler tick (which enqueues
 * `wake`/`continue` tasks for due and orphaned runs) and the worker loop (which
 * claims and drives them), with no HTTP listener.
 *
 * Global concurrency is capped per process via `ORCHESTRATION_WORKER_CONCURRENCY`;
 * a fleet of P workers bounds it at `P × CONCURRENCY`. On `SIGTERM`/`SIGINT`
 * the process stops claiming and waits for already-claimed tasks to finish
 * before exiting. Run the API tier with `ORCHESTRATION_WORKER_DISABLED=true` so
 * it stays request-only and this process owns draining.
 */
const startWorker = async () => {
  loadBootConfigOrExit();

  try {
    const database = await initializeDatabase(app);
    await prepareSchemaOrExit({ sequelize: database.sequelize });
    startOrchestrationScheduler();
    startOrchestrationWorker();
    // The same process also drains the eval queue, so a deployment that moves
    // background work off the API tier moves *all* of it: an API running with
    // EVAL_WORKER_DISABLED would otherwise leave async eval runs queued forever.
    startEvalWorker();
    log('startWorker: orchestration and eval workers running');
  } catch (error) {
    logDatabaseConnectionError(error);
    process.exit(1);
  }
};

// Graceful shutdown: stop the tick so no new tasks are claimed, finish in-flight
// tasks, then exit. Tasks not finished before the timeout are left un-acked and
// redelivered — no work lost.
const gracefulShutdown = (signal: string) => {
  log('gracefulShutdown: received %s, draining', signal);
  stopOrchestrationScheduler();
  stopOrchestrationWorker();
  stopEvalWorker();
  void drainInFlight()
    .then(async (remaining) => {
      // Stores the results of audit intents in-flight tasks opened.
      await auditor.close();
      return remaining;
    })
    .then((remaining) => {
      log('gracefulShutdown: exiting (%d task(s) still in flight)', remaining);
      process.exit(0);
    });
};

process.on('SIGTERM', () => {
  return gracefulShutdown('SIGTERM');
});
process.on('SIGINT', () => {
  return gracefulShutdown('SIGINT');
});

startWorker();
