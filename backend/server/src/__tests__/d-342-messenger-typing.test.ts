/** D-342 §69 (2026-12-12) — the bot shows typing while a messenger turn works on its answer
 *  (`composition/bin/messenger-typing.ts`); the turn's wiring is in `d-160-messenger-turn-wiring.test.ts`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TypingRef } from '@recued/transport';
import {
  MESSENGER_TYPING_EVERY_MS, MESSENGER_TYPING_FIRST_MS, startMessengerTyping,
} from '../composition/bin/messenger-typing.js';

const REF: TypingRef = { recipient: '99', token: 't:k' };

describe('D-342 §69 — startMessengerTyping', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('first shows it 2 s in, then every 4 s, and never once stopped', async () => {
    const sendTyping = vi.fn(async () => ({ ok: true as const }));
    const stop = startMessengerTyping({ sendTyping }, REF);
    await vi.advanceTimersByTimeAsync(MESSENGER_TYPING_FIRST_MS - 1);
    expect(sendTyping).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sendTyping).toHaveBeenCalledTimes(1);
    expect(sendTyping).toHaveBeenLastCalledWith(REF);
    await vi.advanceTimersByTimeAsync(MESSENGER_TYPING_EVERY_MS * 2);
    expect(sendTyping).toHaveBeenCalledTimes(3);
    stop();
    stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(MESSENGER_TYPING_EVERY_MS * 5);
    expect(sendTyping).toHaveBeenCalledTimes(3);
    // Telegram shows "typing…" for five seconds, so the gap between two is under that.
    expect(MESSENGER_TYPING_EVERY_MS).toBeLessThan(5_000);
  });

  it('shows nothing for an answer that comes at once', async () => {
    const sendTyping = vi.fn(async () => ({ ok: true as const }));
    const stop = startMessengerTyping({ sendTyping }, REF);
    await vi.advanceTimersByTimeAsync(MESSENGER_TYPING_FIRST_MS - 500);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sendTyping).not.toHaveBeenCalled();
  });

  it('keeps going after a send that fails or throws', async () => {
    const sendTyping = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { kind: 'vendor_error', detail: 'Telegram: 502' } })
      .mockImplementationOnce(() => { throw new Error('socket closed'); })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ ok: true });
    const stop = startMessengerTyping({ sendTyping }, REF);
    await vi.advanceTimersByTimeAsync(MESSENGER_TYPING_FIRST_MS + MESSENGER_TYPING_EVERY_MS * 3);
    expect(sendTyping).toHaveBeenCalledTimes(4);
    stop();
  });

  it('does nothing where the vendor has no way to show it', async () => {
    const stop = startMessengerTyping({}, REF);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });
});
