/** D-342 §69 (2026-12-12) — while a messenger turn works on its answer, the conversation shows the
 *  bot typing, where the vendor's bot can say so (`Transport.sendTyping`: Telegram's "typing…").
 *
 *  Measured live (`d-343-closing-day-live.mjs`, the race evening `date_passed`, 10 runs): the owner's
 *  "I ran it on Sunday, finished in 2 hours 5 minutes." was answered after 112 to 399 s, 3 minutes as a
 *  rule, while the day's record went back and forth and the model thought up to 244 s (14,482 thinking
 *  tokens) for one call; Telegram showed nothing all that time, and a run that took over 5 minutes was
 *  first read as a stall.
 *
 *  Telegram shows "typing…" for five seconds, or until the bot's next message, so it is sent again every
 *  4 s. It starts 2 s in, so an answer that comes at once never flickers it. It stops when the answer is
 *  saved (the turn's commit: the answer is then on its way), and when the turn ends any other way. Best
 *  effort: a failed send changes nothing, and the next one is tried as before. */
import type { Transport, TypingRef } from '@recued/transport';

export const MESSENGER_TYPING_FIRST_MS = 2_000;
export const MESSENGER_TYPING_EVERY_MS = 4_000;

export interface MessengerTypingTimes {
  readonly first_ms: number;
  readonly every_ms: number;
}

/** Starts showing the bot typing in `ref`'s conversation; the returned function stops it, and may be called
 *  any number of times. A transport with no `sendTyping` shows nothing. */
export const startMessengerTyping = (
  transport: Pick<Transport, 'sendTyping'>,
  ref: TypingRef,
  times: MessengerTypingTimes = { first_ms: MESSENGER_TYPING_FIRST_MS, every_ms: MESSENGER_TYPING_EVERY_MS },
): (() => void) => {
  const sendTyping = transport.sendTyping;
  if (sendTyping === undefined) return () => undefined;
  const send = (): Promise<unknown> => sendTyping.call(transport, ref);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number): void => {
    timer = setTimeout(tick, ms);
    // A turn that hangs must not keep the process up for its typing.
    (timer as { unref?: () => void }).unref?.();
  };
  const tick = (): void => {
    if (stopped) return;
    void Promise.resolve().then(send).catch(() => undefined);
    later(times.every_ms);
  };
  later(times.first_ms);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
};
