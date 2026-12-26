import { useEffect, useState } from 'react';
import {
  api,
  formatDate,
  plural,
  type DashboardSummary,
  type Loan,
  type Role,
  type SyncStatus,
} from '../api.js';
import { Notice } from '../components/Notice.js';

interface HomeScreenProps {
  readonly displayName: string;
  readonly role: Role;
  readonly onGo: (screen: string) => void;
}

/**
 * The home screen — PRODUCT_SPEC.md §25.
 *
 * A KPI row rather than a chart: these are a handful of headline numbers, and
 * a bar chart of four counts would say less than the numbers themselves. Each
 * tile carries a word as well as a colour, so nothing depends on hue alone.
 *
 * Below them, the two things a librarian does all day, as targets big enough
 * to hit without looking.
 */
export function HomeScreen({ displayName, role, onGo }: HomeScreenProps): JSX.Element {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [overdue, setOverdue] = useState<Loan[]>([]);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [dashboard, loans, status] = await Promise.all([
          api.dashboard(),
          api.listLoans({ status: 'overdue' }),
          // Not fatal if it fails: the home screen is about today's books.
          api.syncStatus().catch(() => null),
        ]);
        if (cancelled) return;
        setSummary(dashboard);
        setOverdue(loans.items.slice(0, 8));
        setSync(status);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'טעינת המצב נכשלה');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const canLend = role !== 'read_only';

  return (
    <>
      <div className="page-head">
        <h2>שלום, {displayName}</h2>
        <p>תמונת מצב של הספרייה</p>
      </div>

      {error !== null && <Notice kind="error">{error}</Notice>}

      <StaleSync status={sync} onGo={onGo} />

      {/*
        What the volunteers came to do, before anything else.
        
        The librarians here are children. They are not going to read a sidebar
        and work out which entry means "a child wants to borrow this". Two
        targets, coloured differently, large enough to hit from a step away,
        and above everything — the numbers are for the adult, and the adult can
        scroll.
      */}
      {canLend && (
        <div className="big-actions">
          <button type="button" className="big-action big-action-lend" onClick={() => onGo('checkout')}>
            <span className="big-action-icon" aria-hidden="true">📚</span>
            <span className="big-action-title">השאלה</span>
            <span className="big-action-subtitle">ילד לוקח ספר</span>
          </button>
          <button type="button" className="big-action big-action-return" onClick={() => onGo('return')}>
            <span className="big-action-icon" aria-hidden="true">↩️</span>
            <span className="big-action-title">החזרה</span>
            <span className="big-action-subtitle">ילד מחזיר ספר</span>
          </button>
        </div>
      )}

      {canLend && (
        <div className="action-row">
          <button type="button" className="action" onClick={() => onGo('stocktake')}>
            <div className="title">בדיקת מלאי</div>
            <div className="subtitle">סריקת המדפים</div>
          </button>
          <button type="button" className="action" onClick={() => onGo('intake')}>
            <div className="title">קליטת ספרים</div>
            <div className="subtitle">הוספת ספר חדש למדף</div>
          </button>
          <button type="button" className="action" onClick={() => onGo('books')}>
            <div className="title">חיפוש ספר</div>
            <div className="subtitle">מי לקח, ואיפה הוא</div>
          </button>
        </div>
      )}

      {summary !== null && (
        <>
          <div className="kpi-row">
            <div className="tile">
              <div className="label">מושאלים כעת</div>
              <div className="value">{summary.activeLoans}</div>
              <div className="note">{summary.copiesOnShelf} על המדף</div>
            </div>

            <div className={`tile ${summary.overdue > 0 ? 'tile-error' : 'tile-ok'}`}>
              <div className="label">באיחור</div>
              <div className="value">{summary.overdue}</div>
              <div className="note">{summary.overdue > 0 ? 'דורש טיפול' : 'אין איחורים'}</div>
            </div>

            <div className="tile">
              <div className="label">הושאלו היום</div>
              <div className="value">{summary.checkedOutToday}</div>
              <div className="note">{summary.returnedToday} הוחזרו</div>
            </div>

            <div className="tile">
              <div className="label">בקטלוג</div>
              <div className="value">{summary.titles}</div>
              <div className="note">
                {plural(summary.copies, 'עותק', 'עותקים')} ·{' '}
                {plural(summary.students, 'תלמיד', 'תלמידים')}
              </div>
            </div>
          </div>

        </>
      )}

      <section className="card">
        <div className="card-header">
          <h2>ספרים באיחור</h2>
          <button type="button" className="btn-link" onClick={() => onGo('loans')}>
            כל ההשאלות
          </button>
        </div>

        {overdue.length === 0 ? (
          <p className="empty">אין ספרים באיחור.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>ספר</th>
                  <th>תלמיד</th>
                  <th>כיתה</th>
                  <th>היה להחזרה עד</th>
                </tr>
              </thead>
              <tbody>
                {overdue.map((loan) => (
                  <tr key={loan.publicId}>
                    <td>{loan.bookTitle}</td>
                    <td>
                      {loan.studentLastName} {loan.studentFirstName}
                    </td>
                    <td>{loan.className ?? '—'}</td>
                    <td className="overdue-text">
                      {formatDate(loan.dueAt)} · {loan.daysOverdue} ימי איחור
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/**
 * Says so when the work has not left this computer for a while.
 *
 * The library worked for three weeks without the online copy moving, and
 * nothing on any screen said so. The exchange runs on its own now, but a
 * filter, a dead connection or a signed-out account can still stop it — and
 * the whole point is that somebody notices on the first day rather than the
 * twenty-first.
 *
 * Quiet until it matters: nothing is drawn while the sync is recent, and
 * nothing at all on a computer that was never connected, which is a library
 * working offline by choice rather than one with a problem.
 */
function StaleSync({
  status,
  onGo,
}: {
  readonly status: SyncStatus | null;
  readonly onGo: (screen: string) => void;
}): JSX.Element | null {
  if (status === null || !status.connected) return null;

  const last = status.lastPushedAt ?? status.lastPulledAt;
  const days = last === null ? null : Math.floor((Date.now() - Date.parse(last)) / 86_400_000);
  if (days !== null && days < 3) return null;

  const waiting = status.waitingToSend + status.catalogueWaitingToSend;

  return (
    <Notice kind="warn">
      <strong>
        {days === null ? 'העבודה עוד לא נשלחה לאונליין.' : `הסנכרון האחרון היה לפני ${days} ימים.`}
      </strong>{' '}
      {waiting > 0 && `${waiting.toLocaleString('he-IL')} רשומות ממתינות לשליחה. `}
      התוכנה מסנכרנת מעצמה, אז אם זה לא קורה — כנראה החיבור נותק.{' '}
      <button type="button" className="btn btn-link" onClick={() => onGo('sync')}>
        פתח את מסך הסנכרון
      </button>
    </Notice>
  );
}
