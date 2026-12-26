import { createBackup, listBackups, pruneBackups } from './backup.js';
import type { AppContext } from './context.js';
import type { Logger } from './logger.js';
import { readSettings } from './settings.js';
import { syncStatus, synchronise } from './sync/service.js';

/**
 * The work nobody remembers to do.
 *
 * A month of real use settled this. The library catalogued two hundred books,
 * counted fifteen hundred and lent to children every week — and the online
 * copy stood still from the second of December, because syncing only ever
 * happened when somebody opened the sync screen and pressed the button. No
 * backup had ever been taken automatically either: the setting for it existed
 * and nothing read it. A month of work was sitting on one disk.
 *
 * Neither of those is a thing to ask a volunteer to remember. The library
 * keeps its own copies now: a backup once a day, an exchange with the online
 * library a few times a day, both silent, both skipped quietly when there is
 * nothing to do or nowhere to send it.
 *
 * Nothing here ever throws. This runs beside a librarian with a queue of
 * children, and a failed backup must never be the reason a book cannot be
 * lent — the failure is written to the log and to the sync screen, and the
 * next turn tries again.
 */

/** How often the work is considered. Not how often it is done. */
const CHECK_EVERY_MS = 30 * 60 * 1000;

/**
 * How long after the program opens the first check runs.
 *
 * Long enough to be out of the way of the morning: the window has painted,
 * the librarian has signed in, and the first barcode is already scanned
 * before the first copy of the database is made.
 */
const FIRST_CHECK_AFTER_MS = 90 * 1000;

/**
 * A backup a day, and an exchange every few hours.
 *
 * Twenty hours rather than twenty-four so the daily backup does not drift
 * later each day and eventually land after the library has closed.
 */
const BACKUP_EVERY_MS = 20 * 60 * 60 * 1000;
const SYNC_EVERY_MS = 3 * 60 * 60 * 1000;

export interface Upkeep {
  /** Stops the schedule. Safe to call more than once. */
  stop(): void;
  /** Runs one round now, for a test or a menu item. Never throws. */
  runOnce(): Promise<void>;
}

export interface UpkeepOptions {
  readonly checkEveryMs?: number;
  readonly backupEveryMs?: number;
  readonly syncEveryMs?: number;
  readonly firstCheckAfterMs?: number;
}

/** Milliseconds since a timestamp, or Infinity when there is none. */
function sinceMs(timestamp: string | null): number {
  if (timestamp === null) return Number.POSITIVE_INFINITY;
  const at = Date.parse(timestamp);
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : Date.now() - at;
}

/**
 * Takes a copy of the database if the last automatic one is old enough.
 *
 * Only automatic backups are counted when deciding whether one is due: a
 * librarian who took a manual copy on Sunday has not thereby cancelled
 * Monday's.
 */
async function backupIfDue(
  context: AppContext,
  logger: Logger,
  everyMs: number,
): Promise<void> {
  if (!readSettings(context.db).automatic_backup_enabled) return;

  const newest = listBackups(context.paths)
    .filter((backup) => backup.reason === 'automatic')
    .map((backup) => backup.createdAt)
    .sort()
    .at(-1);

  if (sinceMs(newest ?? null) < everyMs) return;

  const backup = await createBackup(context.db, context.paths, 'automatic');
  const pruned = pruneBackups(context.paths, readSettings(context.db).backup_retention_count);

  logger.info(
    { backup: backup.id, bytes: backup.sizeBytes, pruned: pruned.length },
    'Automatic backup taken',
  );
}

/**
 * Exchanges with the online library if it is due and there is a connection.
 *
 * A computer that was never connected, or whose connection has been removed,
 * is left alone: there is nowhere to send anything, and an error every half
 * hour in the log of a library that works offline by design is noise.
 */
async function syncIfDue(context: AppContext, logger: Logger, everyMs: number): Promise<void> {
  if (!readSettings(context.db).automatic_sync_enabled) return;

  const status = syncStatus(context.db);
  if (!status.connected) return;
  if (sinceMs(status.lastAttemptAt) < everyMs) return;

  const report = await synchronise(context.db);
  logger.info(
    { pushed: report.pushed, pulled: report.pulled, problems: report.problems.length },
    'Automatic sync finished',
  );
}

/**
 * Starts the schedule. Call it once, after the service is up.
 *
 * Deliberately not started by `buildApp`: the tests build the application
 * hundreds of times, and a timer taking copies of a temporary database in the
 * background is not something a test suite should have to know about.
 */
export function startUpkeep(
  context: AppContext,
  logger: Logger,
  options: UpkeepOptions = {},
): Upkeep {
  const checkEvery = options.checkEveryMs ?? CHECK_EVERY_MS;
  const backupEvery = options.backupEveryMs ?? BACKUP_EVERY_MS;
  const syncEvery = options.syncEveryMs ?? SYNC_EVERY_MS;
  const firstAfter = options.firstCheckAfterMs ?? FIRST_CHECK_AFTER_MS;

  let stopped = false;
  /** One round at a time: a slow sync must not overlap the next tick. */
  let running = false;

  const runOnce = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;

    // Each on its own. A library that cannot reach the internet must still
    // get its daily copy, and a disk that refuses the copy must not stop the
    // exchange that would have put the work somewhere else safe.
    try {
      await backupIfDue(context, logger, backupEvery);
    } catch (cause) {
      logger.error({ err: cause }, 'Automatic backup failed');
    }

    try {
      await syncIfDue(context, logger, syncEvery);
    } catch (cause) {
      // Expected on this machine: it works offline by design, and the school
      // filter sits between it and the internet. The sync screen shows the
      // message; this is only so a pattern is visible in the log.
      logger.warn({ err: cause }, 'Automatic sync did not finish');
    } finally {
      running = false;
    }
  };

  const first = setTimeout(() => void runOnce(), firstAfter);
  const every = setInterval(() => void runOnce(), checkEvery);

  // Neither timer should hold the process open: the program must still close
  // when the librarian closes the window.
  first.unref?.();
  every.unref?.();

  return {
    stop(): void {
      stopped = true;
      clearTimeout(first);
      clearInterval(every);
    },
    runOnce,
  };
}
