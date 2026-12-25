import type { Db } from '../db/open.js';
import { DomainError } from '../domain/errors.js';
import { runSync } from './run.js';
import { disconnect, readSyncState, writeSyncState, type SyncState } from './state.js';
import { connectWithPassword, connectWithToken, SyncAuthError } from './supabase.js';
import type { SyncReport } from './types.js';

/**
 * What the rest of the application asks of the sync.
 *
 * Deliberately small: connect, disconnect, exchange, and say where things
 * stand. Everything else — the order of the tables, the rules about
 * suggestions — is below this line and does not need to be understood in order
 * to press the button.
 */

export interface SyncStatus extends SyncState {
  readonly connected: boolean;
  /** Loans this computer has not yet managed to send up. */
  readonly waitingToSend: number;
  /** Books, copies, categories and shelves catalogued here and not yet sent. */
  readonly catalogueWaitingToSend: number;
  /** Suggestions from the office still waiting for the book to come back. */
  readonly waitingSuggestions: number;
  /** Accounts that arrived from the office and cannot sign in here yet. */
  readonly accountsWithoutPassword: number;
}

export function syncStatus(db: Db): SyncStatus {
  const state = readSyncState(db);

  const count = (sql: string, ...params: unknown[]): number =>
    (db.prepare(sql).get(...params) as { n: number }).n;

  return {
    ...state,
    connected: state.refreshToken !== null,
    waitingToSend: count(
      `SELECT COUNT(*) AS n FROM loans
        WHERE (synced_at IS NULL OR updated_at > synced_at)
          AND NOT (origin = 'office' AND confirmed_at IS NULL)`,
    ),
    catalogueWaitingToSend: count(
      `SELECT (SELECT COUNT(*) FROM books       WHERE synced_at IS NULL OR updated_at > synced_at)
            + (SELECT COUNT(*) FROM book_copies WHERE synced_at IS NULL OR updated_at > synced_at)
            + (SELECT COUNT(*) FROM categories  WHERE synced_at IS NULL OR updated_at > synced_at)
            + (SELECT COUNT(*) FROM shelf_locations WHERE synced_at IS NULL OR updated_at > synced_at)
         AS n`,
    ),
    waitingSuggestions: count(
      `SELECT COUNT(*) AS n FROM loans
        WHERE origin = 'office' AND confirmed_at IS NULL AND returned_at IS NULL`,
    ),
    accountsWithoutPassword: count(
      "SELECT COUNT(*) AS n FROM staff_users WHERE password_hash = 'no-local-password' AND active = 1",
    ),
  };
}

/**
 * Connects this computer to the online library, once.
 *
 * The password is used to obtain a token and is then gone: what is kept is the
 * refresh token, which Supabase replaces on every use and which an
 * administrator can revoke from the office without changing anyone's password.
 */
export async function connectSync(db: Db, email: unknown, password: unknown): Promise<SyncStatus> {
  if (typeof email !== 'string' || email.trim() === '') {
    throw new DomainError('VALIDATION', 'כתובת דוא״ל היא שדה חובה.', 'email');
  }
  if (typeof password !== 'string' || password === '') {
    throw new DomainError('VALIDATION', 'סיסמה היא שדה חובה.', 'password');
  }

  try {
    const connection = await connectWithPassword(email.trim(), password);
    writeSyncState(db, {
      connectedEmail: connection.email,
      refreshToken: connection.refreshToken,
      lastError: null,
    });
  } catch (cause) {
    throw asDomainError(cause);
  }

  return syncStatus(db);
}

export function disconnectSync(db: Db): SyncStatus {
  disconnect(db);
  return syncStatus(db);
}

/**
 * One exchange, start to finish.
 *
 * A failure is recorded before it is thrown, so the sync screen can say what
 * went wrong last time even after the message that reported it has gone.
 */
/**
 * The exchange currently in flight, if there is one.
 *
 * Syncing happens on a schedule now as well as on a button, so the two can
 * land together: a librarian pressing "סנכרן" while the half-hourly check is
 * already running used to start a second exchange against the same rows. The
 * second caller waits for the first and is given its report, which is also
 * the honest answer to "what happened when I pressed it".
 */
let inFlight: Promise<SyncReport> | null = null;

export async function synchronise(db: Db): Promise<SyncReport> {
  if (inFlight !== null) return inFlight;

  inFlight = exchange(db);
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

async function exchange(db: Db): Promise<SyncReport> {
  const state = readSyncState(db);
  if (state.refreshToken === null) {
    throw new DomainError('VALIDATION', 'המחשב עדיין לא מחובר לאונליין.');
  }

  try {
    const connection = await connectWithToken(state.refreshToken);
    // Stored before the exchange rather than after: Supabase has already
    // invalidated the old token by now, and a crash half way through would
    // otherwise leave this computer holding a token that no longer works.
    writeSyncState(db, { refreshToken: connection.refreshToken, connectedEmail: connection.email });

    return await runSync(db, connection.remote);
  } catch (cause) {
    const error = asDomainError(cause);
    writeSyncState(db, { lastError: error.message });
    throw error;
  }
}

function asDomainError(cause: unknown): DomainError {
  if (cause instanceof DomainError) return cause;
  if (cause instanceof SyncAuthError) return new DomainError('VALIDATION', cause.message);
  const message = cause instanceof Error ? cause.message : 'הסנכרון נכשל.';
  return new DomainError('VALIDATION', message);
}
