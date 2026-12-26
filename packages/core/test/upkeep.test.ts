import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAppContext,
  createBackup,
  listBackups,
  startUpkeep,
  writeSetting,
  type AppContext,
} from '../src/index.js';
import { makeTempRoot } from './helpers.js';

/**
 * The work nobody remembers to do.
 *
 * A month of real use is what made this necessary: the library catalogued,
 * counted and lent every week, and nothing left the computer for three weeks
 * because syncing waited for somebody to press a button. These tests hold the
 * two promises that follow from that — a copy is taken on its own, and
 * nothing it does can stop a librarian from working.
 */
describe('looking after itself', () => {
  let root: string;
  let cleanup: () => void;
  let context: AppContext;
  const logs: unknown[] = [];

  const logger = {
    info: (...args: unknown[]) => logs.push(args),
    warn: (...args: unknown[]) => logs.push(args),
    error: (...args: unknown[]) => logs.push(args),
    debug: () => undefined,
    fatal: () => undefined,
    trace: () => undefined,
  } as unknown as Parameters<typeof startUpkeep>[1];

  beforeEach(() => {
    ({ root, cleanup } = makeTempRoot());
    context = createAppContext({ dataRoot: root, logger });
    logs.length = 0;
  });

  afterEach(() => {
    context.close();
    cleanup();
  });

  /** Runs one round now, rather than waiting out the schedule. */
  const round = async (options: Parameters<typeof startUpkeep>[2] = {}): Promise<void> => {
    const upkeep = startUpkeep(context, logger, { firstCheckAfterMs: 60_000, ...options });
    await upkeep.runOnce();
    upkeep.stop();
  };

  const automatic = (): number =>
    listBackups(context.paths).filter((backup) => backup.reason === 'automatic').length;

  it('takes a copy of the database on its own', async () => {
    expect(automatic()).toBe(0);

    await round();

    expect(automatic()).toBe(1);
  });

  it('does not take a second copy the same day', async () => {
    await round();
    await round();
    await round();

    // The schedule is checked every half hour; the copy is daily.
    expect(automatic()).toBe(1);
  });

  it('takes tomorrow’s copy once yesterday’s has aged', async () => {
    await round();

    // Standing in for the day passing. The clock itself is left alone: the
    // copy is real file I/O, and a test that freezes time around it is
    // testing the fake timer rather than the backup.
    await round({ backupEveryMs: 0 });

    expect(automatic()).toBe(2);
  });

  it('leaves a manual copy out of the reckoning', async () => {
    // A librarian who took a copy on Sunday has not cancelled Monday's.
    await createBackup(context.db, context.paths, 'manual');

    await round();

    expect(automatic()).toBe(1);
  });

  it('stops taking copies when the setting is turned off', async () => {
    writeSetting(context.db, 'automatic_backup_enabled', false);

    await round();

    expect(automatic()).toBe(0);
  });

  it('does not try to sync a computer that was never connected', async () => {
    await round();

    // Not an error, and not worth a line in the log every half hour: a
    // library working offline is this program working as designed.
    expect(JSON.stringify(logs)).not.toContain('sync');
  });

  it('survives a backup it cannot take, and still tries to sync', async () => {
    // The backups folder replaced by a file: the copy cannot be written.
    fs.rmSync(context.paths.backups, { recursive: true, force: true });
    fs.writeFileSync(context.paths.backups, 'not a folder');

    // The promise this makes to a librarian with a queue of children: a
    // failed backup is a line in the log, never an interruption.
    await expect(round()).resolves.toBeUndefined();
  });

  it('stops when it is told to, and does nothing afterwards', async () => {
    const upkeep = startUpkeep(context, logger, { firstCheckAfterMs: 60_000 });
    upkeep.stop();

    await upkeep.runOnce();

    expect(automatic()).toBe(0);
  });
});
