/** D-410 slice 4a, part 1's sixth step — a case's reply kept in its Chat as a draft the owner sends, edits or drops
 *  (ruling 15): the message `createAiAutomationDraftKeeper` writes, and the target the Chat's Save reads from it
 *  (`aiAutomationDraftTarget`).
 *
 *  On the chat's real store and the plan store's real in-memory one; the email is the mail collection's own stored row
 *  (`buildRecord`), so nothing here invents its shape. Each "kept" is paired with what keeps nothing.
 *  `d-410-slice-3-automation-composed.test.ts` takes one through the composed server and the Chat's Save. */
import Database from 'better-sqlite3';
import { chatMailReplyDraftOf, MAIL_DRAFT_SOURCE_MAX, type ChatPlanProposal, type CollectionRecord } from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRecord } from '../collections/mail/mail-collection.js';
import type { CanonicalMessage } from '../collections/mail/provider.js';
import type { ServerEventInput } from '../events/bus.js';
import { aiAutomationDraftTarget, createAiAutomationDraftKeeper } from '../serve/compose-ai-automation.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const SIGNATURE = { server_kind: 'recued', version: '0.0.0', instance_id: 'srv-1' } as const;
const CHAT = 'chat-th-1';
const RECEIVED = 1_700_000_000_000;

/** The email a case answers, as the mail collection stores it. */
const email = (over: Partial<CanonicalMessage> = {}): CollectionRecord => buildRecord({
  source_id: 'gm-1', rfc_message_id: '<m1@shop.example>', from: 'Ana Ruiz <ana@shop.example>', to: ['me@owner.example'],
  cc: [], subject: 'Hours', thread_id: 'th-1', folder_or_label: 'INBOX', direction: 'inbound', is_read: false,
  is_flagged: false, has_attachments: false, received_at: RECEIVED, body_text: 'When do you open on Saturday?', ...over,
}, () => RECEIVED + 500, 'me@owner.example').record;

const setup = (opts: { readonly row?: CollectionRecord | null; readonly incarnation?: string | null; readonly chat?: false } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const store = createChatStore(db);
  store.createSession({ id: CHAT, title: 'Hours', now: 1 });
  const plans = planApproval.createPlanApprovalStore();
  const row = opts.row === undefined ? email() : opts.row;
  const told: ServerEventInput[] = [];
  let clock = 1_800_000_000_000;
  const keep = createAiAutomationDraftKeeper({
    chat: () => (opts.chat === false ? undefined : { store, planApprovalStore: plans }),
    mailRow: (ref) => (row !== null && ref.slug === 'work' && ref.record_id === row.record_id ? row : null),
    mailboxIncarnation: (slug) => (slug === 'work' ? (opts.incarnation === undefined ? 'inc-1' : opts.incarnation) : null),
    signature: SIGNATURE,
    bus: { emit: (event) => { told.push(event); return event as never; } },
    now: () => clock,
  });
  const answers = { slug: 'work', record_id: row?.record_id ?? 'mail:gone' };
  /** A case's reply, as the service hands it over. */
  const reply = (body: string, key = `case_1\nmessage:work/${answers.record_id}\n${body}`) =>
    keep({ session_id: CHAT, body, answers, key });
  /** A case's ask for a reply, held as the chat's gate holds it. */
  const ask = (run_id: string, args: Record<string, unknown>): void => plans.put({
    plan_id: `plan-${run_id}`, session_id: CHAT, turn_id: 'turn-1', tool: 'case.reply', tier: 1, classification: 'write',
    args, args_hash: run_id, status: 'proposed', created_at: 1, hold: { run_id },
  } as ChatPlanProposal);
  return { store, plans, keep, told, row, answers, reply, ask, advance: (ms: number) => { clock += ms; } };
};

describe('D-410 slice 4a — a case\'s reply kept in its Chat as a draft (ruling 15)', () => {
  it('keeps it as one message of Recued\'s own, outside any turn, carrying the email it answers for Save', async () => {
    const t = setup();
    expect(await t.reply('  We open 9 to 1.  ')).toBe(true);
    const messages = await t.store.listMessages(CHAT);
    expect(messages).toHaveLength(1);
    const [kept] = messages;
    expect(kept).toMatchObject({
      role: 'assistant', content: 'We open 9 to 1.', target_server: 'self',
      picker_at_send: { display_name: 'self', signature: SIGNATURE },
      model_used: { provider: 'recued', model_id: 'ai-automation-draft' }, ts: 1_800_000_000_000,
    });
    expect(kept!.id).toMatch(/^ai-automation-draft:[0-9a-f]{32}$/u);
    expect(kept!.turn_id).toBeUndefined();
    // What Save reads again: the email it answers, in its thread, on the mailbox as it is enrolled now.
    const target = chatMailReplyDraftOf(kept!.mail_reply_draft);
    expect(target).toMatchObject({
      slug: 'work', record_id: t.row!.record_id, from: 'Ana Ruiz <ana@shop.example>', subject: 'Hours', received_at: RECEIVED,
      conversation: { thread_id: 'th-1', incarnation: 'inc-1' },
    });
    expect(target!.original_message_id).toContain('m1@shop.example');
    // Told under its own id, never under a turn's: the app would read that turn as finished.
    expect(t.told).toEqual([{ kind: 'chat.message_complete', session_id: CHAT, turn_id: kept!.id, final: kept }]);
  });

  it('kept twice, it is kept once; another text, or the same text for another email, is another draft', async () => {
    const t = setup();
    expect(await t.reply('We open 9 to 1.')).toBe(true);
    t.advance(1000);
    expect(await t.reply('We open 9 to 1.')).toBe(true);
    expect(await t.store.listMessages(CHAT)).toHaveLength(1);
    expect(await t.reply('We open 9 to 2.')).toBe(true);
    t.advance(1000);
    expect(await t.reply('We open 9 to 1.', 'case_1\nmessage:work/mail:other\nWe open 9 to 1.')).toBe(true);
    expect((await t.store.listMessages(CHAT)).map((message) => message.content))
      .toEqual(['We open 9 to 1.', 'We open 9 to 2.', 'We open 9 to 1.']);
    expect(t.told).toHaveLength(3);
  });

  it('a reply a take-over withdrew is read from its held write, as the owner last left it, once', async () => {
    const t = setup();
    t.ask('run-1', { body: 'We open 9 to 1, Ana.', to: 'ana@shop.example', answers: t.answers });
    // Withdrawn: the plan is cancelled, and still found by its hold.
    t.plans.replaceHold('plan-run-1', 'run-1', 5, 'taken_over');
    expect(await t.keep({ hold_run_id: 'run-1' })).toBe(true);
    expect(await t.keep({ hold_run_id: 'run-1' })).toBe(true);
    const messages = await t.store.listMessages(CHAT);
    expect(messages.map((message) => message.content)).toEqual(['We open 9 to 1, Ana.']);
    expect(chatMailReplyDraftOf(messages[0]!.mail_reply_draft)).toMatchObject({ record_id: t.row!.record_id });
    // Not the same draft as a reply that carries the same text.
    expect(await t.reply('We open 9 to 1, Ana.')).toBe(true);
    expect(await t.store.listMessages(CHAT)).toHaveLength(2);
  });

  it('keeps nothing it cannot hold: no held write, one that is no reply, an empty text, a Chat that is gone, no chat', async () => {
    const t = setup();
    expect(await t.keep({ hold_run_id: 'run-none' })).toBe(false);
    t.ask('run-task', { kind: 'task', title: 'Call Ana back' });
    expect(await t.keep({ hold_run_id: 'run-task' })).toBe(false);
    t.ask('run-blank', { body: '   ', answers: t.answers });
    expect(await t.keep({ hold_run_id: 'run-blank' })).toBe(false);
    t.ask('run-no-email', { body: 'Hi', answers: { slug: 'work' } });
    expect(await t.keep({ hold_run_id: 'run-no-email' })).toBe(false);
    expect(await t.reply(' \n ')).toBe(false);
    expect(await t.keep({ session_id: 'chat-gone', body: 'Hi', answers: t.answers, key: 'k' })).toBe(false);
    expect(await t.store.listMessages(CHAT)).toEqual([]);
    expect(t.told).toEqual([]);
    expect(await setup({ chat: false }).reply('Hi')).toBe(false);
  });

  it('keeps the text even when Save could not take it, with no target: the email gone, not enrolled, or an outbound one', async () => {
    for (const opts of [{ row: null }, { incarnation: null }, { row: email({ direction: 'outbound' }) }] as const) {
      const t = setup(opts);
      expect(await t.reply('We open 9 to 1.')).toBe(true);
      const [kept] = await t.store.listMessages(CHAT);
      expect(kept!.content).toBe('We open 9 to 1.');
      expect(kept!.mail_reply_draft).toBeUndefined();
    }
  });
});

describe('D-410 slice 4a — what Save reads from a kept draft (aiAutomationDraftTarget)', () => {
  const ref = (row: CollectionRecord) => ({ slug: 'work', record_id: row.record_id });

  it('the email it answers and its conversation, for a text Save takes', () => {
    const row = email();
    const target = aiAutomationDraftTarget(ref(row), row, 'inc-1', 'We open 9 to 1.');
    expect(chatMailReplyDraftOf(target)).toEqual(target);
    expect(target).toMatchObject({ slug: 'work', record_id: row.record_id, received_at: RECEIVED,
      conversation: { thread_id: 'th-1', incarnation: 'inc-1' } });
  });

  it('none for a text Save would refuse: empty, too long, holding a NUL, or an alias Recued could not restore', () => {
    const row = email();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', '  ')).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', 'x'.repeat(MAIL_DRAFT_SOURCE_MAX + 1))).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', 'x'.repeat(MAIL_DRAFT_SOURCE_MAX))).toBeDefined();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', 'We open\0 9 to 1.')).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', 'Dear pii.Person1, we open 9 to 1.')).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), row, 'inc-1', 'Dear Ana, we open 9 to 1.')).toBeDefined();
  });

  it('none for an email Save could not answer: gone, on a mailbox with no enrollment, sent by the owner, or no Message-ID', () => {
    const row = email();
    expect(aiAutomationDraftTarget(ref(row), null, 'inc-1', 'Hi')).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), row, null, 'Hi')).toBeUndefined();
    expect(aiAutomationDraftTarget(ref(row), email({ direction: 'outbound' }), 'inc-1', 'Hi')).toBeUndefined();
    const unnamed = email({ rfc_message_id: undefined });
    expect(aiAutomationDraftTarget(ref(unnamed), unnamed, 'inc-1', 'Hi')).toBeUndefined();
  });
});
