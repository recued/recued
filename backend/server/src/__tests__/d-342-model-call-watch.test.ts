/** D-342 §70 (2026-12-12; the owner: "Lift Node's limit, but when user send another message after a hanged call, say
 *  maybe 10 or 15 min, it can determinate the previous hang one?") — an owner's turn waits for its model's answer
 *  however long, and the watch stops a call that has run 10 minutes while someone waits on it
 *  (`chat-model-call-watch.ts`). The queue and the turn's own wiring: `d-342-model-call-wait.test.ts`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IngredientManifest } from '@recued/contracts';
import {
  ChatModelCallStopped, createChatModelCallWatch, HUNG_MODEL_CALL_MS, OWNER_MESSAGE_FAMILIES, watchedModelCall,
} from '../chat-model-call-watch.js';
import type { ChatAiCallOptions, ExecuteChatAiCall } from '../chat-orchestrator.js';
import { MAIL_CHAT_QUEUE_FAMILY } from '../mail-chat-door/turns.js';

const MIN = 60_000;
const reasonOf = (signal: AbortSignal): string | undefined =>
  signal.aborted ? (signal.reason as ChatModelCallStopped).why : undefined;

describe('D-342 §70 — the watch', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T20:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('lets a call run however long while nobody waits on it', async () => {
    const watch = createChatModelCallWatch();
    const call = watch.start('s1', Date.now());
    await vi.advanceTimersByTimeAsync(3 * HUNG_MODEL_CALL_MS);
    expect(call.signal.aborted).toBe(false);
    expect(HUNG_MODEL_CALL_MS).toBe(10 * MIN);
  });

  it('stops it at 10 minutes when a newer message waits from earlier, and at once when one comes after', async () => {
    const watch = createChatModelCallWatch();
    const early = watch.start('s1', Date.now());
    await vi.advanceTimersByTimeAsync(2 * MIN);
    watch.waiting('s1', 1);
    await vi.advanceTimersByTimeAsync(8 * MIN - 1);
    expect(early.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(reasonOf(early.signal)).toBe('new_message');

    const late = watch.start('s2', Date.now());
    await vi.advanceTimersByTimeAsync(12 * MIN);
    expect(late.signal.aborted).toBe(false);
    watch.waiting('s2', 1);
    expect(reasonOf(late.signal)).toBe('new_message');
  });

  it("is not stopped by another conversation's message, or by a message withdrawn before its time", async () => {
    const watch = createChatModelCallWatch();
    const call = watch.start('s1', Date.now());
    watch.waiting('s2', 3);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    watch.waiting('s1', 1);
    await vi.advanceTimersByTimeAsync(2 * MIN);
    watch.waiting('s1', 0);
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(call.signal.aborted).toBe(false);
  });

  it('times each call of a turn from its own start, while a message still waits', async () => {
    const watch = createChatModelCallWatch();
    const first = watch.start('s1', Date.now());
    watch.waiting('s1', 1);
    await vi.advanceTimersByTimeAsync(4 * MIN);
    first.end();
    expect(vi.getTimerCount()).toBe(0);
    const second = watch.start('s1', Date.now());
    await vi.advanceTimersByTimeAsync(10 * MIN - 1);
    expect(second.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(reasonOf(second.signal)).toBe('new_message');
    expect(first.signal.aborted).toBe(false);
  });

  it('stops a call of 10 minutes when every slot is taken and a turn waits for one', async () => {
    const watch = createChatModelCallWatch();
    const old = watch.start('s1', Date.now());
    await vi.advanceTimersByTimeAsync(3 * MIN);
    const young = watch.start('s2', Date.now());
    watch.queueFull(true);
    expect(old.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(7 * MIN);
    expect(reasonOf(old.signal)).toBe('queue_full');
    expect(young.signal.aborted).toBe(false);
    watch.queueFull(false);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(young.signal.aborted).toBe(false);
  });

  it("stops the call at once on the owner's cancel, whatever its age, and nothing once it has ended", async () => {
    const watch = createChatModelCallWatch();
    const call = watch.start('s1', Date.now());
    watch.cancel('s1');
    expect(reasonOf(call.signal)).toBe('cancelled');
    const ended = watch.start('s2', Date.now());
    ended.end();
    watch.cancel('s2');
    watch.waiting('s2', 1);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(ended.signal.aborted).toBe(false);
  });
});

describe('D-342 §70 — the turn\'s model call, watched', () => {
  const manifest = { slug: 'chat' } as unknown as IngredientManifest;

  it('goes out with no network limit and the watch\'s signal, and a stop fails it as ChatModelCallStopped', async () => {
    const watch = createChatModelCallWatch();
    let seen: ChatAiCallOptions | undefined;
    // The provider layer makes its own error of an abort ("LLM call was cancelled"): the stop is what the turn reads.
    const hangs: ExecuteChatAiCall = async (_manifest, _input, opts) => {
      seen = opts;
      return new Promise((_, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new Error('LLM call was cancelled')), { once: true });
      });
    };
    const pending = watchedModelCall(hangs, (started) => watch.start('s1', started))(manifest, {}, { browser_action_mode: true });
    watch.cancel('s1');
    await expect(pending).rejects.toBeInstanceOf(ChatModelCallStopped);
    expect(seen?.unbounded_wait).toBe(true);
    expect(seen?.browser_action_mode).toBe(true);
    expect(seen?.signal?.aborted).toBe(true);
  });

  it("passes a failure of the call's own through, and keeps a caller's signal", async () => {
    const watch = createChatModelCallWatch();
    const fails: ExecuteChatAiCall = async () => { throw new Error('provider 502'); };
    await expect(watchedModelCall(fails, (started) => watch.start('s1', started))(manifest, {}))
      .rejects.toThrow('provider 502');
    const caller = new AbortController();
    let seen: AbortSignal | undefined;
    const answers: ExecuteChatAiCall = async (_m, _i, opts) => { seen = opts?.signal; return { body: {} } as never; };
    await watchedModelCall(answers, (started) => watch.start('s1', started))(manifest, {}, { signal: caller.signal });
    caller.abort();
    expect(seen?.aborted).toBe(true);
  });

  it("counts the owner's messages of the app, a messenger and email", () => {
    expect([...OWNER_MESSAGE_FAMILIES].sort()).toEqual(['chat', MAIL_CHAT_QUEUE_FAMILY, 'messenger'].sort());
  });
});
