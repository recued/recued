/** D-177 N.10 (2026-12-27) — the app says when an answer changed nothing, whichever screen sent it. The wiring into the
 *  app's one connection is in `webclient-bootstrap.test.ts`; what the server says, in `d-177-batch-answer-race.test.ts`. */
import { describe, expect, it, vi } from 'vitest';

import { ANSWER_DID_NOT_COUNT, withAnswerNotices, type AnswerToast } from '../approvals/answer-notices.js';

const WORDS = 'A newer approval has replaced this one.';

const app = (replies: readonly unknown[]) => {
  const shown = new Map<string, AnswerToast>(), sent: unknown[][] = [];
  const waiting = [...replies];
  let made = 0;
  const conn = withAnswerNotices({
    call: async (...args: unknown[]): Promise<unknown> => {
      sent.push(args);
      const reply = waiting.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
    dispose: () => 'as it was',
  }, {
    push: (toast) => { const id = `toast-${(made += 1)}`; shown.set(id, toast); return id; },
    dismiss: (id) => { shown.delete(id); },
  });
  return { conn, sent, texts: () => [...shown.values()].map((toast) => toast.text), toasts: () => [...shown.values()] };
};
const answer = { ask_id: 'ask-1', option_id: 'approve' };

describe('an answer that changed nothing', () => {
  it('is said, and stays until the next answer, which is most often the one it asks for', async () => {
    const { conn, sent, toasts } = app([{ ok: true, changed_nothing: WORDS }, { ok: true }]);
    // The screen that sent it gets the reply as it came.
    expect(await conn.call('notification.submitAnswer', answer, { replay: false })).toEqual({ ok: true, changed_nothing: WORDS });
    expect(sent).toEqual([['notification.submitAnswer', answer, { replay: false }]]);
    expect(toasts()).toEqual([{ title: ANSWER_DID_NOT_COUNT, text: WORDS, sticky: true }]);
    await conn.call('notification.submitAnswer', { ...answer, ask_id: 'ask-2' });
    expect(toasts()).toEqual([]);
  });

  it('is said once at a time, however often the approval grew under the owner\'s hand', async () => {
    const { conn, texts } = app([{ ok: true, changed_nothing: 'first' }, { ok: true, changed_nothing: 'second' }]);
    await conn.call('notification.submitAnswer', answer);
    await conn.call('notification.submitAnswer', { ...answer, ask_id: 'ask-2' });
    expect(texts()).toEqual(['second']);
  });

  it('is not made up: an answer that counted, an older server and a reply in another shape say nothing', async () => {
    const replies = [{ ok: true }, undefined, null, 'ok', { ok: true, changed_nothing: '' }, { ok: true, changed_nothing: 7 }];
    const { conn, texts } = app(replies);
    for (const reply of replies) expect(await conn.call('notification.submitAnswer', answer)).toBe(reply);
    expect(texts()).toEqual([]);
  });

  it('stays while an answer cannot be sent, and the screen hears of the failure', async () => {
    const { conn, texts } = app([{ ok: true, changed_nothing: WORDS }, new Error('offline')]);
    await conn.call('notification.submitAnswer', answer);
    await expect(conn.call('notification.submitAnswer', answer)).rejects.toThrow('offline');
    expect(texts()).toEqual([WORDS]);
  });

  it('never fails the answer: the notices may be gone while the app closes', async () => {
    const gone = vi.fn(() => { throw new Error('closed'); });
    const conn = withAnswerNotices({ call: async (_method: string): Promise<unknown> => ({ ok: true, changed_nothing: WORDS }) },
      { push: gone, dismiss: gone });
    expect(await conn.call('notification.submitAnswer')).toEqual({ ok: true, changed_nothing: WORDS });
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('is about answers alone: every other call and the rest of the connection are left as they were', async () => {
    const { conn, texts } = app([{ changed_nothing: WORDS }]);
    expect(await conn.call('notification.pending_asks')).toEqual({ changed_nothing: WORDS });
    expect(texts()).toEqual([]);
    expect(conn.dispose()).toBe('as it was');
  });
});
