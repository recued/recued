/** D-265 / D-419 (2026-12-24) — an answer's sources and the app's other links, where the answer leaves the app.
 *
 *  Seen live on a phone: "That's everything recorded against the boiler [source](#source/src_a8ea…)." The app shows that
 *  mark as a link; a messenger, an email and a notification open no address of the app's and showed it as written. Every
 *  way out takes them out through one function, and the stored answer keeps them. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Channel, ChannelOutbound } from '@recued/chat';
import { createInMemorySessionStore } from '@recued/chat';
import { deriveSubDEK } from '@recued/crypto';
import type { ChatMailReplyDraft, ExecutionSource, InternalToolRegistry, RecuedServerSignature } from '@recued/contracts';
import type { OutboundMessage } from '@recued/transport';

import { answerOutsideApp } from '../chat-answer-outside-app.js';
import { createChatMessengerBridge } from '../chat-messenger-bridge.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { mailChatAnswerBody } from '../mail-chat-door/answers.js';
import { DONE_TEXT_MAX_CHARS, promptScheduleDoneMessage } from '../prompt-schedule-done.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const SOURCE = '#source/src_a8ea0e9d315bc99a03898b64';
const OTHER = '#source/src_033f1bcdbe0297357bc1f473';
const MAIL = '#data/mail/record/personal/3f2a%3A118';
const EMAIL = 'mail:8fa09fbca9f1c53c034be57cc71210a2'; const EMAIL_B = 'mail:21bce97a86fdede070ab3861342930c2';
const CODE_A = 'rec_350e5e8d-dfce-4146-a195-341e730913cc'; const CODE_B = 'rec_9f0e5e8d-dfce-4146-a195-341e730913cd';
const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' };
const DRAFT: ChatMailReplyDraft = { slug: 'gmail', record_id: 'mail:1', from: 'Anna Keller <anna@example.com>',
  subject: 'Lease renewal', received_at: 30, original_message_id: '<offer@example.test>',
  conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } };

describe('what an answer says outside the app', () => {
  it.each([
    // The two seen live, and the ways three models set a mark in five languages (2026-12-24).
    [`That's everything recorded against the boiler [source](${SOURCE}).`, "That's everything recorded against the boiler."],
    [`Done on 19 January 2026 [source](${SOURCE}). Before that it was £146.`, 'Done on 19 January 2026. Before that it was £146.'],
    [`The next one is due in January. [source](${SOURCE})`, 'The next one is due in January.'],
    [`The next one is due in January. [source](${SOURCE}).`, 'The next one is due in January.'],
    [`Due in January ([relationships](${SOURCE})), a year on.`, 'Due in January, a year on.'],
    [`Due in January [source](${SOURCE}), [relationships](${OTHER}).`, 'Due in January.'],
    [`Due in January, [source](${SOURCE}). A year on.`, 'Due in January. A year on.'],
    [`Due in January. [Link](${MAIL})`, 'Due in January.'],
    [`It is **due in January [source](${SOURCE})**.`, 'It is **due in January**.'],
    [`Die nächste ist im Januar geplant. [Quelle](${SOURCE})`, 'Die nächste ist im Januar geplant.'],
    [`Ihre Tassen kommen am Mittwoch an [source](${MAIL}).`, 'Ihre Tassen kommen am Mittwoch an.'],
    [`Toca en enero. Fuente: [relationships](${SOURCE})`, 'Toca en enero.'],
    [`Prévue en janvier. **Source :** [source](${SOURCE})`, 'Prévue en janvier.'],
    [`U mag één kat houden [bron](${SOURCE}).`, 'U mag één kat houden.'],
    [`契約は1月です。出典：[出典](${SOURCE})`, '契約は1月です。'],
  ])('takes a mark that says only "source" out: %s', (answer, outside) => {
    expect(answerOutsideApp(answer)).toBe(outside);
  });

  it.each([
    [`Kommt am Mittwoch an. Quelle: ${MAIL}`, 'Kommt am Mittwoch an.'],
    [`Arrives on Wednesday. [${MAIL}]`, 'Arrives on Wednesday.'],
    [`Llegan el miércoles, según el correo de Kiln & Co (${MAIL}).`, 'Llegan el miércoles, según el correo de Kiln & Co.'],
    [`Arrives on Wednesday <${MAIL}>.`, 'Arrives on Wednesday.'],
  ])('and an address written bare: %s', (answer, outside) => {
    expect(answerOutsideApp(answer)).toBe(outside);
  });

  it('keeps the words of a link that has its own, and a figure or a number', () => {
    expect(answerOutsideApp(`Arrives on Wednesday ([Your order 4417](${MAIL})).`)).toBe('Arrives on Wednesday (Your order 4417).');
    expect(answerOutsideApp('Set. [Open the goal](#automation/goals/g-1)')).toBe('Set. Open the goal');
    expect(answerOutsideApp(`It cost [£89.00](${SOURCE}) in all [1](${OTHER}).`)).toBe('It cost [£89.00] in all [1].');
  });

  it('keeps the word a sentence needs', () => {
    expect(answerOutsideApp(`According to the [source](${SOURCE}), one cat is fine.`)).toBe('According to the source, one cat is fine.');
    expect(answerOutsideApp(`One cat is fine, see [source](${SOURCE}).`)).toBe('One cat is fine, see source.');
    expect(answerOutsideApp(`One cat is fine. [Source](${SOURCE}) says dogs need a yes.`)).toBe('One cat is fine. Source says dogs need a yes.');
    expect(answerOutsideApp(`[source](${SOURCE})`)).toBe('source');
  });

  it('a list of sources goes with its heading, and stays when a line of it has words', () => {
    expect(answerOutsideApp(`One cat is fine.\n\n---\n\n**Sources:**\n- [source](${SOURCE})\n- [source](${OTHER})`)).toBe('One cat is fine.');
    expect(answerOutsideApp(`One cat is fine.\n\n## Quellen\n1. [Quelle](${SOURCE})\n2. ${MAIL}\n\nNoch etwas?`)).toBe('One cat is fine.\n\nNoch etwas?');
    expect(answerOutsideApp(`One cat is fine.\n\nSources:\n- [source](${SOURCE})\n- [Your order 4417](${MAIL})`))
      .toBe('One cat is fine.\n\nSources:\n- Your order 4417');
    expect(answerOutsideApp(`|Year|Cost|\n|--|--|\n|2026|£89 [source](${SOURCE})|`)).toBe('|Year|Cost|\n|--|--|\n|2026|£89|');
  });

  it('⛔ leaves everything else as it is: code, pages of the web, a hashtag, the sources somebody writes about', () => {
    for (const answer of [
      `Write \`[source](${SOURCE})\` like this.`, `\`\`\`\n[source](${SOURCE})\n\`\`\``,
      'See [the guide](https://example.com/guide#top) or https://owner.example/#chat/session/abc.',
      '#garden #data/ C# and issue #12  \n\n\n  stay', 'Our sources: two emails and a call.\n\n---\n', '',
    ]) expect(answerOutsideApp(answer)).toBe(answer);
  });

  // 2026-12-25 — an answer about two rents said ", receipt rec_350e5e8d-…" on a phone, in all 20 answers kept from asking.
  it.each([
    // The forms those 20 had.
    [`- Grace Miller — £850.00 against her contract, receipt ${CODE_A}\n- Nina Holt — £875.00, for 2027-01, receipt ${CODE_B}`,
      '- Grace Miller — £850.00 against her contract\n- Nina Holt — £875.00, for 2027-01'],
    [`Grace Miller — 850.00, dated 2027-01-04 (today), receipt ${CODE_A}.`, 'Grace Miller — 850.00, dated 2027-01-04 (today).'],
    [`- Grace Miller — £850.00, against the January period (receipt ${CODE_A}).`, '- Grace Miller — £850.00, against the January period.'],
    [`- Grace Miller (Flat 1): 850.00 — receipt ${CODE_A}`, '- Grace Miller (Flat 1): 850.00'],
    [`Grace Miller — 850.00, for the 2027-01 period. Receipt ${CODE_A}.\n\nNina Holt — 875.00.`, 'Grace Miller — 850.00, for the 2027-01 period.\n\nNina Holt — 875.00.'],
    [`Grace's rent came today, receipt ${CODE_A}. Nina's is in too, receipt ${CODE_B}. Both are square.`, "Grace's rent came today. Nina's is in too. Both are square."],
    // The same in other languages, several at once, in a list of what was written, beside a source.
    [`- Grace Miller — 850,00 €, Quittung ${CODE_A}\n- Nina Holt — 875,00 €, Beleg-Nr. ${CODE_B}`, '- Grace Miller — 850,00 €\n- Nina Holt — 875,00 €'],
    [`Grace Miller: 850,00 € (recibo n.º ${CODE_A})`, 'Grace Miller: 850,00 €'],
    [`850,00 € pour Grace Miller, reçu ${CODE_A}, et 875,00 € pour Nina Holt, reçu ${CODE_B}.`, '850,00 € pour Grace Miller, et 875,00 € pour Nina Holt.'],
    [`Grace Miller：850.00，收据 ${CODE_A}`, 'Grace Miller：850.00'],
    [`Both are recorded (receipts ${CODE_A} and ${CODE_B}).`, 'Both are recorded.'],
    [`Recorded £850.00 as receipt \`${CODE_A}\`. Nina still owes January.`, 'Recorded £850.00. Nina still owes January.'],
    [`Grace paid.\n\n- Method: bank transfer\n- **Receipt ID:** \`${CODE_A}\``, 'Grace paid.\n\n- Method: bank transfer'],
    [`Paid (receipt ${CODE_A}, bank transfer) for contract rental, contract rental_contract/${CODE_B}.`, 'Paid (bank transfer) for contract rental.'],
    [`Paid, receipt ${CODE_A} [source](${SOURCE}).`, 'Paid.'],
  ])('takes the code of a record out where it only stands beside what is said: %s', (answer, outside) => {
    expect(answerOutsideApp(answer)).toBe(outside);
  });

  // 2026-12-25 — the same for an email's id, as three models wrote it where they were asked for their source.
  it.each([
    [`That message itself — record ${EMAIL} in bench-mail.`, `That message itself — record ${EMAIL} in bench-mail.`],
    [`It comes on Thursday (record ${EMAIL}).`, 'It comes on Thursday.'],
    [`The email in your mailbox — record ${EMAIL}, ${MAIL}. It is the only one.`, 'The email in your mailbox. It is the only one.'],
    [`1. "Keys for the hall" — from ben@ito.example.\n   Reference: ${EMAIL}\n   Link: ${MAIL}\n2. "Chairs" — from ella@parker.example.\n   Reference: ${EMAIL_B}`,
      '1. "Keys for the hall" — from ben@ito.example.\n2. "Chairs" — from ella@parker.example.'],
    [`- Ben — [Keys for the hall](${MAIL})\n  Reference: \`${EMAIL}\``, '- Ben — Keys for the hall'],
    [`Das steht in seiner E-Mail (Nachricht ${EMAIL}).`, 'Das steht in seiner E-Mail.'],
    [`Lo dice su correo, mensaje ${EMAIL}.`, 'Lo dice su correo.'],
    [`It is in your own mailbox, message ${EMAIL}.`, 'It is in your own mailbox.'],
  ])('takes the id of an email out in the same places: %s', (answer, outside) => {
    expect(answerOutsideApp(answer)).toBe(outside);
  });

  it('⛔ keeps a code that is what the answer says, one beside words it does not know, and every other number', () => {
    for (const answer of [
      `The receipt's id is ${CODE_A}.`, `Receipt ID: ${CODE_A}`, `\`${CODE_A}\``, `It is saved as ${CODE_A}.`,
      `Here are the receipts:\n- Receipt ${CODE_A}\n- Receipt ${CODE_B}`, `Grace Miller:\nReceipt id: ${CODE_A}\n\nNina Holt:\nReceipt id: ${CODE_B}`,
      `Two are in: Grace Miller ${CODE_A}, Nina Holt ${CODE_B}.`, `Grace Miller — £850.00, not paid ${CODE_A}`,
      `Paid, reference ${CODE_A.slice(4)}, parcel JD014600003123456789, commit 9fceb02d0ae598e95dc970b74767f19372d61af8.`,
      `See https://owner.example/records/${CODE_A}, receipt ${CODE_A}.pdf.`, `\`\`\`\nvoid it, receipt ${CODE_A}\n\`\`\``,
    ]) expect(answerOutsideApp(answer)).toBe(answer);
  });

  it('a mark the text was cut in goes with the cut', () => {
    expect(answerOutsideApp('Due in January [source](#source/src_a8ea0e…')).toBe('Due in January');
  });
});

const ANSWER = `Due on 19 January [source](${SOURCE}). It was £89 in the [order](${MAIL}).`;
const OUTSIDE = 'Due on 19 January. It was £89 in the order.';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

describe('every way an answer leaves the app', () => {
  const messenger = (vendor: 'telegram' | 'slack') => {
    const db = new Database(':memory:');
    ensureChatSchema(db);
    const key = deriveSubDEK(Buffer.alloc(32, 5), 'chat');
    const store = createChatStore(db, () => key);
    store.createSession({ id: 's' });
    const bridge = createChatMessengerBridge({ db, store, getKey: () => key, pollMs: 5, minSendIntervalMs: 0, publicBaseUrl: () => null });
    cleanups.push(() => bridge.close());
    bridge.bind(vendor, '42', `${vendor}:bot`, 's');
    const sends: OutboundMessage[] = [];
    bridge.register(vendor, {
      resolve: async () => ({ token: 'fixture', recipient: '42', account: `${vendor}:bot` }),
      send: async (message) => { sends.push(message); return { ok: true, vendor_message_id: String(sends.length) }; },
    });
    const append = (id: string, role: 'user' | 'assistant', content: string, more: object = {}) => store.appendMessage({
      id, session_id: 's', role, content, target_server: 'self', picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'fixture', model_id: 'fixture' }, ...more });
    return { store, sends, append };
  };

  it('a messenger: without its marks, and the stored answer keeps them for the app', async () => {
    const { store, sends, append } = messenger('telegram');
    await append('answer', 'assistant', ANSWER);
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]!.text).toBe(OUTSIDE);
    expect((await store.listMessages('s'))[0]!.content).toBe(ANSWER);
  });

  it('a messenger: without the code of a record, which the stored answer keeps for the next turn', async () => {
    const { store, sends, append } = messenger('telegram');
    const answer = `Both rents are in.\n\n- Grace Miller — £850.00, receipt ${CODE_A}\n- Nina Holt — £875.00, receipt ${CODE_B}`;
    await append('rent', 'assistant', answer);
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]!.text).toBe('Both rents are in.\n\n- Grace Miller — £850.00\n- Nina Holt — £875.00');
    expect((await store.listMessages('s'))[0]!.content).toBe(answer);
  });

  it('what the owner writes in the app goes as they wrote it, and an answer they quote without its marks', async () => {
    const { sends, append } = messenger('slack');
    await append('answer', 'assistant', ANSWER);
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    await append('ask', 'user', `Is [source](${SOURCE}) right?`, { reply_to: { message_id: 'answer' } });
    await vi.waitFor(() => expect(sends).toHaveLength(2));
    expect(sends[1]!.text).toBe(`Replying to Recued: ${OUTSIDE}\n\nOwner (via webclient)\nIs [source](${SOURCE}) right?`);
  });

  it('⛔ a reply draft goes as it is, on a messenger and by email: its text is the email that Save keeps', async () => {
    const { sends, append } = messenger('telegram');
    await append('draft', 'assistant', ANSWER, { mail_reply_draft: DRAFT });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]!.text.startsWith(`${ANSWER}\n\nA reply to “Lease renewal”`)).toBe(true);
    expect(mailChatAnswerBody({ content: ANSWER, mail_reply_draft: DRAFT, session_id: 's' }, null).startsWith(`${ANSWER}\n\nA reply to`)).toBe(true);
  });

  it('a channel the bridge does not carry', async () => {
    const db = new Database(':memory:'); cleanups.push(() => db.close());
    ensureChatSchema(db);
    const store = createChatStore(db);
    const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null, subscribeRefresh: () => () => {},
      dispatch: async () => ({ ok: true, result: {} }) };
    const orchestrator = createChatOrchestrator({ chatStore: store, registry, selfSignature: signature,
      auditLog: { logActivity: async () => {} } as never,
      executeAiCall: async (_manifest, input) => ({ body: 'tool_results_since' in (JSON.parse(String(input['llm.prompt'])) as object)
        ? { intent: '', constraints: [], pending: [], findings: [], completed: [] } : { response: ANSWER, events: [], tool_calls: [] } }) });
    const sent: string[] = [];
    const channel: Channel = { surface: 'messenger-whatsapp', onInbound: () => {},
      deliver: async (event: ChannelOutbound) => { if (event.kind === 'message') sent.push(event.text); } };
    await orchestrator.runMessengerTurn({ channel, sessionStore: createInMemorySessionStore(), inbound: {
      session_id: 'messenger:whatsapp:1', surface: 'messenger-whatsapp', text: 'When is the boiler due?', from: '1', dispatch_depth: 0, ts: 1,
      source: { channel: 'messenger', actor: 'user_self', vendor: 'whatsapp', from: '1' } as ExecutionSource } });
    expect(sent).toEqual([OUTSIDE]);
    expect((await store.listMessages('messenger:whatsapp:1')).at(-1)!.content).toBe(ANSWER);
  });

  it('an email, and a scheduled prompt\'s notice, which takes them out before its cut', () => {
    expect(mailChatAnswerBody({ content: ANSWER }, null)).toBe(OUTSIDE);
    const schedule = { title: 'Boiler', session_id: 's' };
    expect(promptScheduleDoneMessage(schedule, { id: 'a', content: ANSWER }).message.text).toBe(OUTSIDE);
    const long = `${'x'.repeat(DONE_TEXT_MAX_CHARS - 10)} [source](${SOURCE})`;
    expect(promptScheduleDoneMessage(schedule, { id: 'a', content: long }).message.text).toBe('x'.repeat(DONE_TEXT_MAX_CHARS - 10));
  });
});
