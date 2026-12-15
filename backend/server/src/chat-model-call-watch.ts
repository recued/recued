/** D-342 §70 (2026-12-12) — an owner's turn waits for its model's answer however long, until someone waits on it.
 *
 *  The owner, told that Node's fetch ends a model call with no answer in 300 s: *"Lift Node's limit, but when user
 *  send another message after a hanged call, say maybe 10 or 15 min, it can determinate the previous hang one?"*.
 *  `packages/llm/src/timeout.ts` already sets no timer of its own (the owner pays for the tokens of a call cut short);
 *  Node's fetch did, and an answer that came after 5 minutes was lost as "The AI provider failed partway through this
 *  turn". The race evening's slowest call thought 244 s (14,482 thinking tokens) before answering.
 *
 *  So the main model calls of a turn the owner's own message started, in the app or a messenger, go out with no
 *  header or body timeout (`unbounded_wait`), and this watch stops one when it has run `HUNG_MODEL_CALL_MS` while:
 *  - a newer message of the owner's waits behind it in its conversation (`new_message`); or
 *  - a turn of any conversation waits for one of the queue's slots, all of them taken (`queue_full`): a call left
 *    to hang where nobody writes again would hold its slot until the server restarts, and four would stop every
 *    conversation.
 *  The owner's cancel of the running turn stops its call at once (`cancelled`): it used to end only at Node's limit.
 *  Background turns (suggestions, schedules) keep Node's limit: no owner's message comes to stop theirs. */

import type { ChatAiCallOptions, ExecuteChatAiCall } from './chat-orchestrator.js';

/** The queue families of the owner's own messages: the app's chat, a messenger's (`wire-messenger-turn.ts`) and an
 *  email's (`MAIL_CHAT_QUEUE_FAMILY`, the D-318 door). One of them queued behind a running turn is a newer message. */
export const OWNER_MESSAGE_FAMILIES: readonly string[] = ['chat', 'messenger', 'mail'];

/** 10 minutes, the shorter of the owner's "10 or 15 min": 2.5 times the slowest call measured live (244 s). */
export const HUNG_MODEL_CALL_MS = 10 * 60_000;

export type ModelCallStopReason = 'new_message' | 'queue_full' | 'cancelled';

/** A model call this watch stopped, as the turn sees it. */
export class ChatModelCallStopped extends Error {
  constructor(readonly why: ModelCallStopReason) {
    super(`the model call was stopped (${why})`);
    this.name = 'ChatModelCallStopped';
  }
}

export interface ChatModelCallWatch {
  /** A main model call of `session_id`'s turn started: its signal, and `end` once it has answered or failed. */
  start(session_id: string, started_at: number): { readonly signal: AbortSignal; end(): void };
  /** How many of the owner's messages wait behind `session_id`'s running turn (the queue, on each change). */
  waiting(session_id: string, count: number): void;
  /** Whether a turn waits for a slot, every slot taken (the queue, on each round). */
  queueFull(full: boolean): void;
  /** The owner cancelled `session_id`'s running turn: its call stops now. */
  cancel(session_id: string): void;
}

export const createChatModelCallWatch = (opts: { now?: () => number; hung_ms?: number } = {}): ChatModelCallWatch => {
  const now = opts.now ?? Date.now;
  const hungMs = opts.hung_ms ?? HUNG_MODEL_CALL_MS;
  interface Running { readonly started_at: number; readonly controller: AbortController; timer?: ReturnType<typeof setTimeout> }
  const running = new Map<string, Running>();
  const waitingIn = new Map<string, number>();
  let full = false;
  const why = (session: string): ModelCallStopReason | undefined =>
    (waitingIn.get(session) ?? 0) > 0 ? 'new_message' : full ? 'queue_full' : undefined;
  const disarm = (call: Running): void => {
    if (call.timer !== undefined) clearTimeout(call.timer);
    call.timer = undefined;
  };
  const stop = (call: Running, reason: ModelCallStopReason): void => {
    disarm(call);
    if (!call.controller.signal.aborted) call.controller.abort(new ChatModelCallStopped(reason));
  };
  /** Stops the call if someone waits on it and it has run its time; else, while someone waits, at that time. */
  const review = (session: string, call: Running): void => {
    const reason = why(session);
    if (reason === undefined) { disarm(call); return; }
    const left = call.started_at + hungMs - now();
    if (left <= 0) { stop(call, reason); return; }
    if (call.timer !== undefined) return;
    call.timer = setTimeout(() => {
      call.timer = undefined;
      if (running.get(session) === call) review(session, call);
    }, left);
    (call.timer as { unref?: () => void }).unref?.();
  };
  return {
    start(session, started_at) {
      const previous = running.get(session);
      if (previous !== undefined) disarm(previous);
      const call: Running = { started_at, controller: new AbortController() };
      running.set(session, call);
      review(session, call);
      return {
        signal: call.controller.signal,
        end: () => {
          disarm(call);
          if (running.get(session) === call) running.delete(session);
        },
      };
    },
    waiting(session, count) {
      if (count > 0) waitingIn.set(session, count); else waitingIn.delete(session);
      const call = running.get(session);
      if (call !== undefined) review(session, call);
    },
    queueFull(value) {
      if (value === full) return;
      full = value;
      for (const [session, call] of running) review(session, call);
    },
    cancel(session) {
      const call = running.get(session);
      if (call !== undefined) stop(call, 'cancelled');
    },
  };
};

/** The turn's model call, watched: it goes out with no network timeout (`unbounded_wait`) and the watch's signal, and a
 *  stop reaches the turn as {@link ChatModelCallStopped}, whatever the provider layer made of the abort. */
export const watchedModelCall = (
  call: ExecuteChatAiCall,
  watch: (started_at: number) => { readonly signal: AbortSignal; end(): void },
  now: () => number = Date.now,
): ExecuteChatAiCall => async (manifest, input, opts) => {
  const watched = watch(now());
  const options: ChatAiCallOptions = { ...opts, unbounded_wait: true,
    signal: opts?.signal !== undefined ? AbortSignal.any([opts.signal, watched.signal]) : watched.signal };
  try {
    return await call(manifest, input, options);
  } catch (error) {
    const reason: unknown = watched.signal.reason;
    if (watched.signal.aborted && reason instanceof ChatModelCallStopped) throw reason;
    throw error;
  } finally {
    watched.end();
  }
};
