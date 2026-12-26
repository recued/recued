/** One Email chat test belongs to the saved mailbox and its saved subject rule.
 *  The server identifies the message. Recent activity is never evidence of a match. */
import {
  MAIL_CHAT_TEST_TTL_MS,
  type MailChatDoorRecentArgs,
  type MailChatDoorRecentRequest,
  type MailChatDoorRecentResult,
  type MailChatDoorSettings,
} from '@recued/contracts';

export const MAIL_CHAT_DOOR_TEST_POLL_MS = 3_000;
export const MAIL_CHAT_DOOR_TEST_HINT_MS = 2 * 60_000;
export const MAIL_CHAT_DOOR_TEST_WATCH_MS = MAIL_CHAT_TEST_TTL_MS;

export interface MailChatTestState {
  phase: 'preparing' | 'waiting' | 'progress' | 'finished' | 'unavailable' | 'legacy' | 'expired' | 'changed';
  code?: string;
  request: MailChatDoorRecentRequest | null;
  hint: boolean;
}

const settled = (request: MailChatDoorRecentRequest): boolean =>
  request.state === 'not_proven' || request.state === 'ignored'
  || request.chat === 'dropped' || request.chat === 'gave_up'
  || request.answer === 'sent' || request.answer === 'failed' || request.answer === 'dropped';

export const createMailChatTest = (opts: {
  read(args: MailChatDoorRecentArgs): Promise<MailChatDoorRecentResult>;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  update(state: MailChatTestState, recent?: readonly MailChatDoorRecentRequest[]): void;
}) => {
  type Watch = { query: MailChatDoorRecentArgs['test']; started: number; state: MailChatTestState };
  let active: Watch | null = null;
  let timer: unknown = null;

  const stop = (): void => {
    if (timer !== null) opts.clearTimer(timer);
    timer = null;
    // Invalidate even a starting read still in flight. A retry gets a new owner.
    active = null;
  };

  const read = async (watch: Watch): Promise<void> => {
    timer = null;
    const elapsed = (): number => opts.now() - watch.started;
    const update = (phase: MailChatTestState['phase'], recent?: readonly MailChatDoorRecentRequest[]): void => {
      watch.state = { ...watch.state, phase };
      opts.update(watch.state, recent);
    };
    if (elapsed() >= MAIL_CHAT_DOOR_TEST_WATCH_MS) return update('expired');
    let result: MailChatDoorRecentResult;
    try {
      result = await opts.read({ test: watch.query });
    } catch {
      if (active === watch) update(elapsed() >= MAIL_CHAT_DOOR_TEST_WATCH_MS ? 'expired' : 'unavailable');
      return;
    }
    if (active !== watch) return;
    if (!Array.isArray(result?.requests)) return update('unavailable');
    const match = result.test;
    if (match === undefined) return update('legacy', result.requests);
    if (match?.status === 'changed' || match?.status === 'expired') return update(match.status, result.requests);
    if (elapsed() >= MAIL_CHAT_DOOR_TEST_WATCH_MS) return update('expired', result.requests);
    if (match?.status !== 'watching' || !match.code || match.request === undefined
      || (watch.query.code !== undefined && watch.query.code !== match.code)) {
      return update('unavailable');
    }
    watch.query = { ...watch.query, code: match.code };
    const phase = match.request === null ? 'waiting' : settled(match.request) ? 'finished' : 'progress';
    watch.state = { phase, code: match.code, request: match.request, hint: elapsed() >= MAIL_CHAT_DOOR_TEST_HINT_MS };
    opts.update(watch.state, result.requests);
    if (phase === 'finished' || active !== watch) return;
    timer = opts.setTimer(() => {
      if (active === watch) void read(watch);
    }, Math.min(MAIL_CHAT_DOOR_TEST_POLL_MS, MAIL_CHAT_DOOR_TEST_WATCH_MS - elapsed()));
  };

  const start = (settings: MailChatDoorSettings): void => {
    const { chat_mailbox, chat_address, ask_prefix } = settings;
    stop();
    active = {
      query: { chat_mailbox, chat_address, ask_prefix }, started: opts.now(),
      state: { phase: 'preparing', request: null, hint: false },
    };
    opts.update(active.state);
    void read(active);
  };
  return {
    start,
    retry(settings: MailChatDoorSettings): void {
      const previous = active;
      if (!previous?.query.code) return start(settings);
      // A temporary loss of the connection must not make the user send twice.
      stop();
      active = { ...previous, state: { ...previous.state, phase: 'preparing' } };
      opts.update(active.state);
      void read(active);
    },
    stop,
  };
};
