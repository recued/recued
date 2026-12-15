import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type { WebhookDeliveryExpectationStore } from './storage/webhook-delivery-expectation-store.js';
import { PUSH_GRACE_MS, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';

export const createWebhookDeliveryExpectationAlerts = (deps: {
  store: Pick<WebhookDeliveryExpectationStore, 'pending' | 'claim'>;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  canRun: () => boolean;
  isQuiet: (at: number) => boolean;
  getPublicBaseUrl: () => string | null;
  now?: () => number;
}) => {
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined;
  let stopped = false, pushing = false;
  const now = deps.now ?? Date.now;
  const ready = () => !stopped && deps.canRun() && !deps.isQuiet(now());
  const tick = (): Promise<void> => {
    if (!ready()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      for (const notice of deps.store.pending().slice(0, 10)) {
        if (!ready()) return;
        const hash = `#connections/webhooks/webhook/${encodeURIComponent(notice.ingress_id)}`;
        const base = deps.getPublicBaseUrl();
        const cutoff = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: notice.time_zone }).format(notice.cutoff_at);
        const message: NotificationMessage = {
          title: 'Expected webhook delivery missing',
          text: `${notice.label} had no accepted ${notice.event_type} delivery by ${cutoff} (${notice.time_zone}).`,
          ...(base ? { link_url: `${base.replace(/\/+$/, '')}/${hash}` } : {}),
        };
        // Durable history survives a stop between recording and claiming the push.
        await deps.auditLog.logActivity({ activity_id: notice.activity_id, timestamp: notice.cutoff_at,
          action: 'notification_fired', target: notice.ingress_id, detail: JSON.stringify({ ...message, link_url: message.link_url ?? hash }) });
        if (!ready() || !deps.store.claim(notice)) continue;
        pushing = true;
        try { await deps.notifier.notify(message, undefined, { persisted_activity_id: notice.activity_id, ui_link_url: hash }); }
        catch { /* A claimed push is attempted once. Its history is already saved. */ }
        finally { pushing = false; }
      }
    })().catch(() => { if (!stopped) console.warn('[webhook expectations] Could not check delivery notices. Checking again later.'); })
      .finally(() => { running = undefined; });
    return running;
  };
  return {
    tick,
    start() {
      if (timer || stopped) return;
      timer = setInterval(() => { void tick(); }, 60_000);
      timer.unref(); void tick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      if (running) await settleWithin(running, pushing ? PUSH_GRACE_MS : STOP_GRACE_MS);
    },
  };
};
