/** D-410 ruling 22, slice 1c — REMINDING A COLLEAGUE, AND A CHAT CALL'S WAIT IN APPROVALS.
 *
 *  The owner: "where do user get to find or resume that task or just discard and restart? we should have a place to let
 *  user manage what is there". Approvals lists each colleague's wait; a call of the owner's chat names its chat, not a
 *  run it does not have; and Remind emails the ask again, at most once an hour, to each colleague it reached, each
 *  reminder its own send. It never answers for them: their reply to a reminder is their reply to the ask. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_CHECK_PERSON_REMIND_AFTER_MS, type OwnerCheckPersonHold } from '@recued/contracts';
import type { MailRpcSendInput } from '@recued/ingredients';

import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { heldCallConversationOf } from '../owner-check-person-chat-call.js';
import {
  createOwnerCheckPersonMailer, ownerCheckPersonReconciliationId, ownerCheckPersonReminderReconciliationId,
} from '../owner-check-person-mail.js';
import { createOwnerCheckPersonAskStore } from '../storage/owner-check-person-store.js';
import type { WsClient } from '../ws-server.js';

const HOUR = 3_600_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const HOLD: OwnerCheckPersonHold = {
  ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', connection_name: 'acct', check_id: 'boss',
  name: 'The boss\'s yes', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 24,
  action: 'hold-1|raw_op|acme/payouts|pay|h1', counterparty: ['ana@payee.test'],
  details: [{ label: 'What', value: 'Pay out: acme/payouts.pay, in Payouts' }, { label: 'Amount', value: '125.00 USD' }],
};
const NOTIFICATION = { name: 'email', config_json: JSON.stringify({ sender_mail_instance: 'alerts' }) };
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;

const world = (opts: { readonly mailbox?: 'none' } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  const store = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
  const sent: MailRpcSendInput[] = [];
  const failing = new Set<string>();
  const mailer = createOwnerCheckPersonMailer({
    mailRpc: { send: async (mail) => {
      if (failing.has(mail.to[0]!)) throw new Error(`${mail.to[0]!} bounced`);
      sent.push(mail);
      return { source_id: 'alerts', message_id: `<m${String(sent.length)}@alerts>`, sent_at: clock.now };
    } },
    ownerConnection: async () => (opts.mailbox === 'none' ? { reason: 'missing' } : NOTIFICATION),
    problem: () => 'No email connection to send from (Settings → Notifications).',
    store,
  });
  const hold = (gated_step_id = 'raw_op') => store.hold({ ...HOLD, run_id: 'hold-1', gated_step_id, checkpoint_id: 'cp-1' });
  return { db, clock, store, mailer, sent, failing, hold };
};

describe('D-410 ruling 22, slice 1c — a reminder, as the store keeps it', () => {
  it('only an open hold that reached someone, at most once an hour since its first email or the last reminder', () => {
    const w = world();
    const ask = w.hold();
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toEqual({ kind: 'not_emailed' });
    w.store.markDelivered(ask.ask_id, 'boss@acme.test');
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS))
      .toEqual({ kind: 'too_soon', next_at: ask.asked_at + HOUR });
    w.clock.now += HOUR;
    const noted = w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS);
    expect(noted).toMatchObject({ kind: 'noted', at: w.clock.now, ask: { ask_id: ask.ask_id, reminded_at: w.clock.now } });
    expect(noted).not.toHaveProperty('previous');
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS))
      .toEqual({ kind: 'too_soon', next_at: w.clock.now + HOUR });
    // Taken back (none of its emails went): it can be tried again at once, as if it never was.
    w.store.undoReminder(ask.ask_id, w.clock.now);
    expect(w.store.get(ask.ask_id)).not.toHaveProperty('reminded_at');
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toMatchObject({ kind: 'noted' });
    // A later reminder keeps the one it replaced, to restore; a stale undo changes nothing.
    const first = w.clock.now;
    w.clock.now += HOUR;
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toMatchObject({ kind: 'noted', previous: first });
    w.store.undoReminder(ask.ask_id, first);
    expect(w.store.get(ask.ask_id)?.reminded_at).toBe(w.clock.now);
    w.store.undoReminder(ask.ask_id, w.clock.now, first);
    expect(w.store.get(ask.ask_id)?.reminded_at).toBe(first);
    // Answered, lapsed, or a test ask: nothing to remind.
    w.clock.now += HOUR;
    w.store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'no' });
    expect(w.store.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toEqual({ kind: 'not_open' });
    const lapsing = world();
    const late = lapsing.hold();
    lapsing.store.markDelivered(late.ask_id, 'boss@acme.test');
    lapsing.clock.now = late.expires_at;
    expect(lapsing.store.noteReminder(late.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toEqual({ kind: 'not_open' });
    const [test] = lapsing.store.startTest({ ...HOLD, definition_hash: 'h' });
    lapsing.store.markDelivered(test!.ask_id, 'boss@acme.test');
    lapsing.clock.now += 2 * HOUR;
    expect(lapsing.store.noteReminder(test!.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toEqual({ kind: 'not_open' });
  });

  it('a table from before reminders gains the column, and its asks read as never reminded', () => {
    const w = world();
    const ask = w.hold();
    w.db.exec('ALTER TABLE owner_check_person_asks DROP COLUMN reminded_at');
    const again = createOwnerCheckPersonAskStore(w.db, { now: () => w.clock.now });
    expect(again.get(ask.ask_id)).not.toHaveProperty('reminded_at');
    again.markDelivered(ask.ask_id, 'boss@acme.test');
    w.clock.now += HOUR;
    expect(again.noteReminder(ask.ask_id, OWNER_CHECK_PERSON_REMIND_AFTER_MS)).toMatchObject({ kind: 'noted' });
  });
});

describe('D-410 ruling 22, slice 1c — the reminder, by email', () => {
  it('goes to each colleague the ask reached, as a reminder, each its own send; their reply answers the same ask', async () => {
    const w = world();
    const ask = w.hold();
    await w.mailer.deliver(ask.ask_id);
    expect(w.sent.map((mail) => mail.to)).toEqual([['boss@acme.test'], ['cfo@acme.test']]);
    w.clock.now += HOUR;
    expect(await w.mailer.remind(ask.ask_id)).toEqual({ reminded: true, sent: 2 });
    const reminders = w.sent.slice(2);
    expect(reminders.map((mail) => mail.to)).toEqual([['boss@acme.test'], ['cfo@acme.test']]);
    expect(reminders[0]!.subject).toBe(`Reminder: your approval is needed: Pay out [#${ask.ask_id}]`);
    expect(reminders[0]!.body_text.startsWith('A reminder: Recued is still holding an action until you approve it.')).toBe(true);
    expect(reminders[0]!.body_text).toContain('Amount: 125.00 USD');
    // Its own send, apart from the first and from any other reminder: the mail seam never reads it as a repeat.
    expect(reminders[0]!.reconciliation_id).toBe(ownerCheckPersonReminderReconciliationId(ask.ask_id, 'boss@acme.test', w.clock.now));
    expect(reminders[0]!.reconciliation_id).not.toBe(ownerCheckPersonReconciliationId(ask.ask_id, 'boss@acme.test'));
    // Too soon again; an hour on, a new send.
    expect(await w.mailer.remind(ask.ask_id)).toEqual({ reminded: false, why: 'too_soon', next_at: w.clock.now + HOUR });
    w.clock.now += HOUR;
    await w.mailer.remind(ask.ask_id);
    expect(w.sent[4]!.reconciliation_id).not.toBe(reminders[0]!.reconciliation_id);
  });

  it('reaches only those the ask reached; one it never reached is the sweep\'s', async () => {
    const w = world();
    const ask = w.hold();
    w.failing.add('cfo@acme.test');
    await w.mailer.deliver(ask.ask_id);
    w.failing.clear();
    w.clock.now += HOUR;
    w.sent.length = 0;
    expect(await w.mailer.remind(ask.ask_id)).toEqual({ reminded: true, sent: 1 });
    expect(w.sent.map((mail) => mail.to)).toEqual([['boss@acme.test']]);
  });

  it('one that could not go is taken back, to try again at once; one that partly went says who it missed', async () => {
    const w = world();
    const ask = w.hold();
    await w.mailer.deliver(ask.ask_id);
    w.clock.now += HOUR;
    w.failing.add('boss@acme.test').add('cfo@acme.test');
    expect(await w.mailer.remind(ask.ask_id)).toEqual({ reminded: false, why: 'not_sent', failed: 'cfo@acme.test bounced' });
    expect(w.store.get(ask.ask_id)).not.toHaveProperty('reminded_at');
    w.failing.delete('boss@acme.test');
    expect(await w.mailer.remind(ask.ask_id)).toEqual({ reminded: true, sent: 1, failed: 'cfo@acme.test bounced' });
    expect(w.store.get(ask.ask_id)?.reminded_at).toBe(w.clock.now);
    // No mailbox: nothing is noted, and it says why.
    const bare = world({ mailbox: 'none' });
    const other = bare.hold();
    bare.store.markDelivered(other.ask_id, 'boss@acme.test');
    bare.clock.now += HOUR;
    expect(await bare.mailer.remind(other.ask_id)).toEqual({ reminded: false, why: 'not_sent',
      failed: 'No email connection to send from (Settings → Notifications).' });
    expect(bare.store.get(other.ask_id)).not.toHaveProperty('reminded_at');
  });
});

describe('D-410 ruling 22, slice 1c — the owner\'s calls', () => {
  const rpc = (w: ReturnType<typeof world>, wired: 'all' | 'no_remind' = 'all') => {
    const logged: Array<{ action: string; detail: Record<string, unknown> }> = [];
    const conversationOf = vi.fn(async () => heldCallConversationOf({ raw_op: { execution_source: {
      channel: 'chat', actor: 'user_self', user_id: 'u1', chat_session_id: 's1' } } as never }));
    const slice = makeOwnerCheckRpcHandlers({
      store: { get: () => null, put: () => undefined, delete: () => false, scan: () => [] } as never,
      getManifest: () => null, now: () => w.clock.now,
      auditLog: { logActivity: async (entry: { action: string; detail?: string }) => {
        logged.push({ action: entry.action, detail: JSON.parse(entry.detail ?? '{}') as Record<string, unknown> });
      } } as never,
      personWaits: { store: w.store, cancel: async () => ({ cancelled: false }), conversationOf,
        ...(wired === 'all' ? { remind: w.mailer.remind } : {}) },
    })!;
    const call = (method: string, args: Record<string, unknown>) =>
      (slice.handlers as Record<string, (a: unknown, c: WsClient) => Promise<unknown>>)[method]!(args, owner);
    return { call, logged, conversationOf };
  };

  it('a chat call\'s wait names its chat; a run\'s names none, and is never looked up', async () => {
    const w = world();
    const chat = w.hold();
    const { call, conversationOf } = rpc(w);
    expect(await call('collection.operation.listPersonWaits', {})).toEqual({ waits: [
      expect.objectContaining({ ask_id: chat.ask_id, conversation: { session_id: 's1' } })] });
    const runs = world();
    runs.hold('pay');
    const listed = await rpc(runs).call('collection.operation.listPersonWaits', {}) as { waits: Array<Record<string, unknown>> };
    expect(listed.waits[0]).not.toHaveProperty('conversation');
    expect(conversationOf).toHaveBeenCalledTimes(1);
  });

  it('reminds, audited with what went; says when it may again; refused where nothing can send it', async () => {
    const w = world();
    const ask = w.hold();
    await w.mailer.deliver(ask.ask_id);
    const { call, logged } = rpc(w);
    expect(await call('collection.operation.remindPersonWait', { ask_id: ask.ask_id }))
      .toEqual({ reminded: false, why: 'too_soon', next_at: ask.asked_at + HOUR });
    w.clock.now += HOUR;
    expect(await call('collection.operation.remindPersonWait', { ask_id: ask.ask_id })).toEqual({ reminded: true, sent: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(logged).toEqual([{ action: 'owner_check_wait_reminded', detail: { ask_id: ask.ask_id, run_id: 'hold-1',
      ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, check_id: 'boss', sent: 2 } }]);
    // The list says when they were reminded.
    expect(await call('collection.operation.listPersonWaits', {}))
      .toEqual({ waits: [expect.objectContaining({ reminded_at: w.clock.now })] });
    await expect(call('collection.operation.remindPersonWait', {})).rejects.toMatchObject({ code: 'bad_request' });
    await expect(rpc(w, 'no_remind').call('collection.operation.remindPersonWait', { ask_id: ask.ask_id }))
      .rejects.toMatchObject({ code: 'not_configured' });
  });
});
