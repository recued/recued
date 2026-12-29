import type { HeldBrowserTarget } from '@recued/contracts';
import type { BridgeDispatcher, DispatchOutcome, DispatchRequest } from './dispatcher.js';

export type HeldBrowserRead = (dispatcher: BridgeDispatcher, request: DispatchRequest) => Promise<DispatchOutcome | 'late'>;

/** One click, typing or sequence, including the gate's first read of a loop. */
export const singleHeldRead: HeldBrowserRead = async (dispatcher, request) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), request.timeout_ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([dispatcher.dispatch(request), late]);
  } finally {
    clearTimeout(timer);
  }
};

/** Measured 2026-12-26 with lists of 100 and the Bridge's real queue, which runs one command and holds 32. Eight at a time are never
 *  refused and name every button up to a round trip of 300 ms. Four let another recipe's command wait half as long, and from 200 ms
 *  on they leave buttons without a name. */
const MAX_COMMANDS = 8;
export interface BrowserListReads {
  sequence: boolean;
  timeoutMs: number;
  read: (args: Record<string, unknown>, send: HeldBrowserRead) => Promise<HeldBrowserTarget | undefined>;
}

/** The gate's answer is reused for the first item. All further reads, including
 *  tabs, page outlines and both ends of a drag, share one deadline and queue. */
export const readHeldBrowserList = async (
  items: Record<string, unknown>[], { sequence, timeoutMs, read }: BrowserListReads,
): Promise<Array<HeldBrowserTarget | undefined>> => {
  const controller = new AbortController();
  // The timer releases silent reads. If the event loop is busy, an answer can
  // beat the overdue timer, so check the clock before sending and on return.
  const limit = 2 * timeoutMs;
  const deadline = performance.now() + limit;
  const expired = () => controller.signal.aborted || performance.now() >= deadline;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve('late'); }, limit);
    timer.unref?.();
  });

  // A sequence can ask about more than eight elements at once. Hand a free
  // slot directly to the earliest waiting command, even when a read fails.
  let active = 0;
  const waiting: Array<() => void> = [];
  const send: HeldBrowserRead = async (dispatcher, request) => {
    if (active < MAX_COMMANDS) active++;
    else await new Promise<void>((resume) => waiting.push(resume));
    try {
      if (expired()) return 'late';
      const result = await Promise.race([dispatcher.dispatch({
        ...request, held_read: { signal: controller.signal, deadline },
      }), late]);
      return expired() ? 'late' : result;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };

  const targets = new Array<HeldBrowserTarget | undefined>(items.length);
  let cursor = 0;
  const worker = async () => {
    // Preparing a sequence can also look up local files without sending a command.
    while (cursor < items.length && !expired()) {
      const index = cursor++;
      targets[index] = await read(items[index]!, send).catch(() => undefined);
    }
  };
  try {
    // Give the first sequence all the slots before starting the next item.
    await Promise.all(Array.from({ length: sequence ? 1 : Math.min(items.length, MAX_COMMANDS) }, worker));
    return targets;
  } finally {
    clearTimeout(timer);
  }
};
