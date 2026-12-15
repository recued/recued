import { createECDH } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { browserApprovalReference, type BrowserReminderSubscription } from '@recued/contracts';
import type { PendingAsk } from '@recued/notification';
import { createBrowserApprovalPush } from '../reminders/browser-approval-push.js';
import { BROWSER_PUSH_LIFETIME_MS } from '../reminders/browser-push-queue.js';
import { makeBrowserApprovalHandlers } from '../reminders/browser-reminder-push-handler.js';
import { createBrowserReminderPush } from '../reminders/browser-reminder-push.js';
import { sendBrowserPush } from '../reminders/browser-push-protocol.js';
import type { WsClient } from '../ws-server.js';

vi.mock('../reminders/browser-push-protocol.js', async importActual => ({
  ...await importActual<typeof import('../reminders/browser-push-protocol.js')>(),
  sendBrowserPush: vi.fn(),
}));

const ASK_TIME = Date.UTC(2026, 11, 3, 18);
const minute = 60_000;
const prompt = (id: string, created_at = ASK_TIME): PendingAsk => ({
  ask_id: id, created_at, status: 'open', handler_kind: 'gateway.preflight',
  handler_payload: { recipe_id: 'review-order', checkpoint_id: 'checkpoint', run_id: 'run' },
  message: { title: 'Private message', text: 'An internal order needs review.' },
  options: [{ id: 'approve', label: 'Approve' }], fanout_channels: ['ui'],
});

function subscription(instance: string, key: { application_server_key: string }): BrowserReminderSubscription {
  return {
    ...key,
    endpoint: `https://fcm.googleapis.com/wp/${instance}`,
    p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: Buffer.alloc(16, 2).toString('base64url'),
  };
}

it('delivers a recipe approval once to the opted-in browser using a non-authorizing fingerprint', async () => {
  const db = new Database(':memory:');
  try {
    vi.mocked(sendBrowserPush).mockReset().mockResolvedValue(201);
    const opts = { db, now: () => ASK_TIME - 1, deviceIsPaired: () => true };
    const push = createBrowserApprovalPush(opts);
    const reminders = createBrowserReminderPush(opts);
    const { handlers } = makeBrowserApprovalHandlers(push)!;
    const browser = { client_kind: 'webclient', client_token_id: 'token', token_instance_id: 'browser' } as WsClient;
    const key = await handlers['notifications.browser_approvals.key'](undefined, browser);
    const delivery = subscription('browser-approval', key);
    await expect(handlers['notifications.browser_approvals.enable'](delivery, { ...browser, client_kind: 'bridge' }))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(handlers['notifications.browser_approvals.status'](undefined, browser)).resolves.toEqual({ enabled: false });
    await expect(handlers['notifications.browser_approvals.enable'](delivery, browser)).resolves.toEqual({ enabled: true });
    reminders.enable('browser', subscription('browser-reminder', reminders.key('browser')));
    reminders.enable('another-browser', subscription('another-reminder', reminders.key('another-browser')));

    const approved = prompt('ask-order');
    const excluded = [
      prompt('ask-before-opt-in', ASK_TIME - minute),
      { ...prompt('ask-reminder'), handler_kind: 'core.reminder' },
      { ...prompt('ask-raw-operation'), handler_payload: { raw_op_id: 'raw' } },
      { ...prompt('ask-restricted'), fanout_channels: ['email'] as const },
      // D-410 slice 10, part 3 — a listed ask has no notice of its own, a push included.
      { ...prompt('ask-listed'), listed_only: true as const },
    ];
    const rows: PendingAsk[] = [approved, ...excluded.map(row => ({ ...row, fanout_channels: [...row.fanout_channels] }))];
    const asks = { listOpenAsks: async () => rows, getAsk: async (id: string) => rows.find(row => row.ask_id === id) ?? null };
    const input = { asks, now: () => ASK_TIME, maySend: () => true, signal: new AbortController().signal };
    await push.tick(input);
    // Recompose the queue over the same DB to exercise restart deduplication.
    await createBrowserApprovalPush(opts).tick(input);
    expect(sendBrowserPush).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendBrowserPush).mock.calls[0]?.[0]).toMatchObject({ subscription: { endpoint: delivery.endpoint } });
    expect(vi.mocked(sendBrowserPush).mock.calls[0]?.[0].message).toEqual({
      approval_ref: await browserApprovalReference(approved.ask_id),
    });
    await handlers['notifications.browser_approvals.disable'](undefined, browser);
    expect(reminders.status('browser')).toEqual({ enabled: true });
    expect(push.status('browser')).toEqual({ enabled: false });
  } finally { db.close(); }
});

it('stops retries after an answer or alert expiry, and retries a request still waiting', async () => {
  const db = new Database(':memory:');
  try {
    vi.mocked(sendBrowserPush).mockReset().mockResolvedValue(503);
    const push = createBrowserApprovalPush({ db, now: () => ASK_TIME - 1, deviceIsPaired: () => true });
    push.enable('browser', subscription('browser', push.key('browser')));
    let clock = ASK_TIME;
    let deliver = true;
    const answered = prompt('ask-answered');
    const expires = prompt('ask-expires');
    const rows = [answered, expires];
    const asks = {
      listOpenAsks: async () => rows.filter(ask => ask.status === 'open'),
      getAsk: async (id: string) => rows.find(row => row.ask_id === id) ?? null,
    };
    const tick = () => push.tick({ asks, now: () => clock, maySend: () => deliver, signal: new AbortController().signal });
    await tick();
    expect(sendBrowserPush).toHaveBeenCalledTimes(2);
    answered.status = 'answered';
    clock += minute;
    deliver = false;
    await tick();
    expect(sendBrowserPush).toHaveBeenCalledTimes(2);
    deliver = true;
    await tick();
    expect(sendBrowserPush).toHaveBeenCalledTimes(3);
    expect(vi.mocked(sendBrowserPush).mock.lastCall?.[0].message).toEqual({ approval_ref: await browserApprovalReference(expires.ask_id) });
    clock = ASK_TIME + BROWSER_PUSH_LIFETIME_MS;
    await tick();
    expect(sendBrowserPush).toHaveBeenCalledTimes(3);
  } finally { db.close(); }
});
