/** D-177 N.10 (2026-12-27) — the app says when an answer to an approval changed nothing.
 *
 *  An AI app adds a change just as the owner presses Yes: a newer approval takes the older one's place, the card they
 *  pressed goes, and another one asks for the same and more. Without a word their yes looks lost, or looks as if it had
 *  covered all of it. The server's reply says so (`changed_nothing`); an older server's has no such words.
 *
 *  It wraps the app's one connection, as the webhook door notices do, so every screen that sends an answer is covered:
 *  Approvals, the list behind the bell, a goal's page, Today's Stop, and one added later. One notice at a time: it stays
 *  until it is dismissed, or until the next answer, which is most often the one it asks for. */

export interface AnswerToast {
  readonly title: string;
  readonly text: string;
  readonly sticky: true;
}

export interface AnswerToasts {
  /** Shows it, and says which one it is. */
  readonly push: (toast: AnswerToast) => string | undefined;
  readonly dismiss: (id: string) => void;
}

export const ANSWER_DID_NOT_COUNT = 'Your answer did not count';

/** Wraps a connection. Every other call passes straight through, and the answer's own result is never changed. */
export const withAnswerNotices = <C extends { readonly call: unknown }>(conn: C, toasts: AnswerToasts): C => {
  const call = conn.call as (method: string, ...rest: unknown[]) => Promise<unknown>;
  let shown: string | undefined;
  const tell = (result: unknown): unknown => {
    const words = (result as { changed_nothing?: unknown } | null | undefined)?.changed_nothing;
    try {
      if (shown !== undefined) toasts.dismiss(shown);
      shown = typeof words === 'string' && words !== ''
        ? toasts.push({ title: ANSWER_DID_NOT_COUNT, text: words, sticky: true })
        : undefined;
    } catch {
      // The notices are gone (the app is closing). What the answer did stands.
    }
    return result;
  };
  const routed = (method: string, ...rest: unknown[]): Promise<unknown> =>
    method === 'notification.submitAnswer' ? call(method, ...rest).then(tell) : call(method, ...rest);
  return { ...conn, call: routed as C['call'] };
};
