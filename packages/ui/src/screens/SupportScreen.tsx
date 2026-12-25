import { useEffect, useState } from 'react';
import { ApiError, api, formatDate, type SystemInfo, type UpdateStatus } from '../api.js';
import { Notice } from '../components/Notice.js';
import { useServiceStatus } from '../useServiceStatus.js';

/**
 * Settings and Support — PRODUCT_SPEC.md §24.
 *
 * Shows what someone needs in order to diagnose a problem on the library
 * computer without a developer present: which version is running, which schema
 * the database is at, where the data lives, and whether the service answers.
 */
export function SupportScreen({ isAdmin }: { readonly isAdmin: boolean }): JSX.Element {
  const { service, online } = useServiceStatus();
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordProblem, setPasswordProblem] = useState<string | null>(null);
  const [passwordDone, setPasswordDone] = useState(false);

  const [lockBusy, setLockBusy] = useState(false);
  const [lockProblem, setLockProblem] = useState<string | null>(null);

  /**
   * An administrator gives a new librarian a first password; this is where the
   * librarian replaces it with one nobody else knows. Every session ends with
   * the change — including this one — so the screen says to sign in again
   * rather than letting the next click fail with something cryptic.
   */
  async function submitPassword(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setPasswordBusy(true);
    setPasswordProblem(null);
    try {
      await api.changeOwnPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordDone(true);
    } catch (cause) {
      setPasswordProblem(cause instanceof ApiError ? cause.message : 'שינוי הסיסמה נכשל.');
    } finally {
      setPasswordBusy(false);
    }
  }

  /**
   * Saves one of the switches on this screen.
   *
   * The screen holds the whole system-info object, so the reply's settings
   * are folded back into it rather than each switch keeping a copy that
   * could drift from what the service actually stored.
   */
  async function save(change: Parameters<typeof api.updateSettings>[0]): Promise<void> {
    setLockBusy(true);
    setLockProblem(null);
    try {
      const reply = await api.updateSettings(change);
      setInfo((current) => (current === null ? current : { ...current, settings: reply.settings }));
    } catch (cause) {
      setLockProblem(cause instanceof ApiError ? cause.message : 'שמירת ההגדרה נכשלה.');
    } finally {
      setLockBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    api
      .systemInfo(controller.signal)
      .then((result) => setInfo(result))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'לא ניתן לקרוא את פרטי המערכת');
      });

    return () => controller.abort();
  }, []);

  /**
   * Only when asked.
   *
   * The check reaches the internet, and this machine is meant to work without
   * it (AD-8). Running it on load would mean a screen that is usually waiting
   * on a request that is usually going to fail.
   */
  async function checkUpdate(): Promise<void> {
    setChecking(true);
    try {
      setUpdate(await api.checkForUpdate());
    } catch {
      setUpdate({
        currentVersion: info?.appVersion ?? '',
        latestVersion: null,
        updateAvailable: false,
        downloadUrl: null,
        publishedAt: null,
        problem: 'הבדיקה נכשלה. נסה שוב.',
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <section className="card">
        <h2>הסיסמה שלי</h2>
        {passwordDone ? (
          <>
            <Notice kind="ok">הסיסמה הוחלפה. התחבר מחדש עם הסיסמה החדשה.</Notice>
            <div className="form-actions">
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                התחבר מחדש
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">
              מנהל המערכת נותן סיסמה ראשונה. כאן אתה מחליף אותה בסיסמה שרק אתה יודע — לפחות 8 תווים.
            </p>
            {passwordProblem !== null && <Notice kind="error">{passwordProblem}</Notice>}
            <form onSubmit={(event) => void submitPassword(event)}>
              <div className="field">
                <label htmlFor="current-password">הסיסמה הנוכחית</label>
                <input
                  id="current-password"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="new-password">סיסמה חדשה</label>
                <input
                  id="new-password"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </div>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={passwordBusy}>
                  {passwordBusy ? 'מחליף…' : 'החלף סיסמה'}
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      <section className="card">
        <h2>מצב המערכת</h2>
        <dl className="info-grid">
          <dt>השירות המקומי</dt>
          <dd>
            {service === 'checking' && <span className="status status-warn">בודק…</span>}
            {service === 'reachable' && <span className="status status-ok">פעיל</span>}
            {service === 'unreachable' && <span className="status status-error">לא זמין</span>}
          </dd>

          <dt>חיבור לאינטרנט</dt>
          <dd>
            {online ? (
              <span className="status status-ok">מחובר</span>
            ) : (
              <span className="status status-warn">לא מחובר</span>
            )}
            {/* §23: this is information, not a fault. */}
            <p className="hint" style={{ margin: '0.4rem 0 0' }}>
              המערכת פועלת גם ללא אינטרנט.
            </p>
          </dd>
        </dl>
      </section>

      {error !== null && (
        <div className="notice notice-error" role="alert">
          {error} — ודא שהשירות המקומי פועל, ורענן את הדף.
        </div>
      )}

      {info !== null && (
        <>
          <section className="card">
            <div className="card-header">
              <h2>גרסאות</h2>
              <button type="button" className="btn" onClick={() => void checkUpdate()} disabled={checking}>
                {checking ? 'בודק…' : 'בדוק עדכון'}
              </button>
            </div>

            <dl className="info-grid">
              <dt>גרסת התוכנה</dt>
              <dd className="value-ltr">{info.appVersion}</dd>
              <dt>גרסת סכימת הנתונים</dt>
              <dd className="value-ltr">{info.schemaVersion}</dd>
            </dl>

            {update !== null && (
              <div
                className={`notice ${update.updateAvailable ? 'notice-ok' : ''}`}
                role="status"
                aria-live="polite"
              >
                {update.problem !== null ? (
                  <>
                    {update.problem}
                    {/* Being offline is not a fault here (§23, AD-8) — the
                        library works without a connection, so the message says
                        what is true rather than what is broken. */}
                    <p className="hint" style={{ margin: '0.4rem 0 0' }}>
                      אפשר לנסות שוב כשיהיה חיבור. התוכנה פועלת כרגיל בינתיים.
                    </p>
                  </>
                ) : update.updateAvailable ? (
                  <>
                    <strong>יש גרסה חדשה: {update.latestVersion}</strong>
                    {update.publishedAt !== null && ` · פורסמה ${formatDate(update.publishedAt)}`}
                    {update.downloadUrl !== null && (
                      <p style={{ margin: '0.5rem 0 0' }}>
                        {/* Opens in the browser: inside the application, an
                            external link is handed to the system browser
                            rather than loaded over the library. */}
                        <a href={update.downloadUrl} target="_blank" rel="noreferrer">
                          פתח את דף ההורדה
                        </a>
                      </p>
                    )}
                    <p className="hint" style={{ margin: '0.5rem 0 0' }}>
                      ההתקנה לא נוגעת בנתונים — הם נשמרים מחוץ לתיקיית התוכנה. כדאי לגבות לפני,
                      מתוך זהירות.
                    </p>
                  </>
                ) : (
                  <>זו הגרסה העדכנית ביותר.</>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <h2>מיקום הנתונים</h2>
            <p className="hint">הנתונים נשמרים מחוץ לתיקיית התוכנה, כדי שעדכון גרסה לא ייגע בהם.</p>
            <dl className="info-grid">
              <dt>תיקיית הנתונים</dt>
              <dd className="value-ltr">{info.paths.root}</dd>
              <dt>קובץ מסד הנתונים</dt>
              <dd className="value-ltr">{info.paths.database}</dd>
              <dt>גיבויים</dt>
              <dd className="value-ltr">{info.paths.backups}</dd>
              <dt>לוגים</dt>
              <dd className="value-ltr">{info.paths.logs}</dd>
            </dl>
          </section>

          {/* Two copies of a month's work, both taken without anyone
              remembering to ask for them. */}
          <section className="card">
            <h2>שמירה אוטומטית</h2>
            <p className="hint" style={{ marginTop: 0 }}>
              הספרייה שומרת על עצמה: עותק של כל הנתונים נשמר פעם ביום על המחשב, והעבודה
              נשלחת לאונליין כמה פעמים ביום. שתיהן רצות בשקט ברקע — אין מה ללחוץ ואין מה לזכור.
            </p>

            {lockProblem !== null && <Notice kind="error">{lockProblem}</Notice>}

            <div className="checkbox-field">
              <input
                id="automatic-backup"
                type="checkbox"
                checked={info.settings.automatic_backup_enabled}
                disabled={!isAdmin || lockBusy}
                onChange={(event) => void save({ automaticBackupEnabled: event.target.checked })}
              />
              <label htmlFor="automatic-backup">💾 גיבוי יומי של כל הנתונים</label>
            </div>

            <div className="checkbox-field">
              <input
                id="automatic-sync"
                type="checkbox"
                checked={info.settings.automatic_sync_enabled}
                disabled={!isAdmin || lockBusy}
                onChange={(event) => void save({ automaticSyncEnabled: event.target.checked })}
              />
              <label htmlFor="automatic-sync">☁️ סנכרון אוטומטי עם האונליין</label>
            </div>

            <p className="hint" style={{ marginBottom: 0 }}>
              {isAdmin
                ? 'מחשב שאינו מחובר לאונליין פשוט לא מסנכרן — זו לא שגיאה. הגיבוי נשמר תמיד, גם בלי אינטרנט.'
                : 'רק מנהל מערכת יכול לשנות את ההגדרות האלה.'}
            </p>
          </section>

          {/* The one setting that is a decision about the room this computer
              stands in rather than about how the library lends books. */}
          <section className="card">
            <h2>נעילה אוטומטית</h2>
            <p className="hint" style={{ marginTop: 0 }}>
              המחשב עומד במקום שילדים עוברים בו, והכניסה נשמרת שבועיים. כשההגדרה הזו דולקת,
              נעילת Windows או סגירת התוכנה מנתקת את כולם — והבא בתור מקליד את הקוד שלו.
            </p>

            <div className="checkbox-field">
              <input
                id="lock-when-unattended"
                type="checkbox"
                checked={info.settings.lock_when_unattended}
                disabled={!isAdmin || lockBusy}
                onChange={(event) => void save({ lockWhenUnattended: event.target.checked })}
              />
              <label htmlFor="lock-when-unattended">
                נעל את התוכנה בנעילת Windows ובסגירתה
              </label>
            </div>

            <p className="hint" style={{ marginBottom: 0 }}>
              {isAdmin
                ? 'הנעילה בסגירה נאכפת בפתיחה הבאה — מחשב שכובה מהחשמל לא מספיק להריץ שום דבר בדרך החוצה.'
                : 'רק מנהל מערכת יכול לשנות את ההגדרה הזו.'}
            </p>
          </section>

          <section className="card">
            <h2>הגדרות</h2>
            <p className="hint">בשלב זה להצגה בלבד. עריכה תתווסף בהמשך.</p>
            <dl className="info-grid">
              <dt>שם בית הספר</dt>
              <dd>{info.settings.school_name || '—'}</dd>
              <dt>ימי השאלה כברירת מחדל</dt>
              <dd>{info.settings.default_loan_days}</dd>
              <dt>מקסימום השאלות לתלמיד</dt>
              <dd>{info.settings.max_active_loans_per_student}</dd>
              <dt>גישה ברשת המקומית</dt>
              <dd>
                {info.settings.lan_enabled ? (
                  <span className="status status-warn">מופעלת</span>
                ) : (
                  <span className="status status-neutral">כבויה</span>
                )}
              </dd>
            </dl>
          </section>
        </>
      )}
    </>
  );
}
