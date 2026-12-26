import type { ReactNode } from 'react';

interface NoticeProps {
  /**
   * `warn` is for something that is not wrong yet but will be if nobody
   * looks — work that has not reached the online library in days, say.
   */
  readonly kind: 'error' | 'ok' | 'warn';
  /**
   * Usually a sentence. It takes nodes too, because a notice that says what
   * is wrong and offers nothing to press about it is one a librarian with a
   * queue of children reads once and then stops seeing.
   */
  readonly children: ReactNode;
}

const CLASS: Record<NoticeProps['kind'], string> = {
  error: 'notice-error',
  ok: 'notice-ok',
  warn: 'notice-warn',
};

/** §24: a short message with a clear action, never a stack trace. */
export function Notice({ kind, children }: NoticeProps): JSX.Element {
  return (
    <div
      className={`notice ${CLASS[kind]}`}
      role={kind === 'error' ? 'alert' : 'status'}
      style={{ marginBottom: '1rem' }}
    >
      {children}
    </div>
  );
}
