import { browserApprovalReference } from '@recued/contracts';
import { isPreflightApprovalKind } from '@recued/gateway';
import type { NotificationBlock, PendingAsk } from '@recued/notification';
import {
  BROWSER_PUSH_LIFETIME_MS, createBrowserPushQueue, type BrowserPushOptions, type BrowserPushRun,
} from './browser-push-queue.js';

const isRecipeHold = (payload: object): boolean =>
  'recipe_id' in payload && typeof payload.recipe_id === 'string' && payload.recipe_id.length > 0
  && !('raw_op_id' in payload);

const canNotify = (ask: PendingAsk): boolean => {
  if (ask.status !== 'open' || !isPreflightApprovalKind(ask.handler_kind) || !ask.fanout_channels.includes('ui')) return false;
  // D-410 slice 10, part 3 — a listed ask has no notice of its own, a push included.
  if (ask.listed_only === true) return false;
  const { members } = ask.handler_payload;
  return isRecipeHold(ask.handler_payload) || Array.isArray(members)
    && members.some(member => member && typeof member === 'object' && isRecipeHold(member));
};

export function createBrowserApprovalPush(opts: BrowserPushOptions) {
  const queue = createBrowserPushQueue(opts, 'approval');
  type Inputs = BrowserPushRun & { asks: Pick<NotificationBlock, 'getAsk' | 'listOpenAsks'> };
  const collect = opts.db.transaction((asks: PendingAsk[], now: number) => {
    queue.pruneExpired(now);
    for (const ask of asks) {
      const expires = ask.created_at + BROWSER_PUSH_LIFETIME_MS;
      if (expires > now && canNotify(ask)) queue.enqueue(ask.ask_id, ask.created_at, expires, now);
    }
  });
  let running: Promise<void> | undefined;

  return {
    status: queue.status,
    key: queue.key,
    enable: queue.enable,
    disable: queue.disable,
    tick(input: Inputs): Promise<void> {
      if (running) return running;
      if (input.signal.aborted || !input.maySend(input.now()) || !queue.hasSubscriptions()) return Promise.resolve();
      // The open-ask store is durable. Reading it repairs a missed scan after
      // restart or pause, while settled jobs deduplicate per ask and browser.
      running = (async () => {
        const asks = await input.asks.listOpenAsks();
        if (input.signal.aborted) return;
        collect(asks, input.now());
        await queue.flush({
          ...input,
          async read(job) {
            const approval_ref = await browserApprovalReference(job.record_id);
            const ask = await input.asks.getAsk(job.record_id);
            return ask?.created_at === job.record_at && canNotify(ask) ? { approval_ref } : null;
          },
        });
      })().finally(() => { running = undefined; });
      return running;
    },
  };
}

export type BrowserApprovalPush = ReturnType<typeof createBrowserApprovalPush>;
