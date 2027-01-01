/** 2026-12-25 — an email that waits for the owner's yes, as Telegram shows it. It said "Operation: core.mail.send", the
 *  email as one line of code and a checksum; an email reads as an email there now, and what no person can read is folded. */
import { describe, expect, it } from 'vitest';
import type { PreapprovalMemberReview, PreapprovalReview } from '@recued/contracts';
import { createTelegramTransport, telegramMessageFits } from '@recued/transport';
import { formatPreapprovalTelegramReview } from '../preapproval-telegram-delivery.js';

const CONNECTION = 'b92225e0-6674-40f4-9bd0-305a89d3ccec';
const CHECKSUM = `sha256:${'ab12'.repeat(16)}`;
const SENT = { sender_mail_instance: 'work', to: ['ella@parker.example', 'tom@hughes.example'], cc: [], bcc: [], subject: 'Sam’s birthday party',
  body: 'It starts at 3 pm.\n\nRobin', body_format: 'text', in_reply_to: '', references: [], reply_to: '', reconciliation_id: null, attachments: [] };
const member = (over: Partial<PreapprovalMemberReview> = {}): PreapprovalMemberReview => ({
  member_id: 'pam_send', parent_member_id: null, required_child_ids: [], invocation_path: [], op_id: 'core.mail.send', family: 'kernel', risk: 'write',
  label: 'Send: Sam’s birthday party', detail: 'From owner@example.test · To ella@parker.example, tom@hughes.example',
  arguments: SENT, output: {}, connection_id: CONNECTION, account_id: 'owner@example.test',
  resources: [{ kind: 'collection_instance', key: 'mail:work', incarnation: CONNECTION, revision: 5, content_hash: CHECKSUM }],
  conditional: false, eligible: true, reason: null, ...over,
});
const AT = Date.UTC(2026, 11, 28, 15, 0);
const review = (members: PreapprovalMemberReview[] = [member()], over: Partial<PreapprovalReview> = {}): PreapprovalReview => ({
  proposal_id: 'pap_1', revision: 1, future_execution_ref: 'fex_1', status: 'awaiting_owner', coverage: 'complete',
  eligible_members: members.length, uncovered_calls: 0, review_digest: 'd', challenge: 'c', challenge_expires_at: AT,
  requested_through: { contract_id: 'ct_paired', display_name: 'You', credential_label: 'Chrome on macOS' },
  recipe: { recipe_id: 'r', publisher_id: 'recued', display_name: 'Send a composed email' },
  activation: { kind: 'one_shot', run_at: AT, time_zone: 'Europe/London' }, scheduled_for: AT, time_zone: 'Europe/London',
  decision_deadline: AT - 3_600_000, dispatch_deadline: AT + 900_000, members, selected_member_ids: members.map(row => row.member_id),
  uncovered: [], interaction_notes: [], ...over,
});
const lines = (asked: PreapprovalReview): { title: string; text: string[]; folded: string[] } => {
  const message = formatPreapprovalTelegramReview(asked)!;
  return { title: message.title, text: message.text.split('\n'), folded: message.folded.split('\n') };
};

describe('an email that waits for your yes, in Telegram', () => {
  it('reads as an email: when it goes, who asked, who gets it, the subject and the text; the rest is folded', () => {
    expect(lines(review())).toEqual({
      title: 'Approve: Send an email',
      text: [
        'When: Monday, December 28, 2026 at 3:00 PM GMT',
        'Answer by: Monday, December 28, 2026 at 2:00 PM GMT',
        'Not sent by Monday, December 28, 2026 at 3:15 PM GMT: it does not go out.',
        'Asked for by: You · Chrome on macOS',
        '',
        'From: owner@example.test',
        'To: ella@parker.example, tom@hughes.example',
        'Subject: Sam’s birthday party',
        'Body format: text',
        'Message: It starts at 3 pm.', '', 'Robin',
      ],
      folded: [
        'Technical details',
        'Contract: ct_paired',
        'Operation: core.mail.send',
        'Account: owner@example.test',
        `Connection: ${CONNECTION}`,
        'Other values: {"sender_mail_instance":"work","cc":[],"bcc":[],"in_reply_to":"","references":[],"reply_to":"","reconciliation_id":null,"attachments":[]}',
        `Read: mail:work; version 5; ${CHECKSUM}`,
      ],
    });
  });

  it('shows every other address and value an AI may have written, and tells a file with its email, above the text', () => {
    const file = member({ member_id: 'pam_a', parent_member_id: 'pam_send', op_id: 'core.storage.data-file-read', risk: 'read', label: 'invitation.pdf',
      detail: 'application/pdf · 47 KB.', arguments: { record_id: 'file:pam_a', metadata_only: null }, connection_id: null, account_id: null, resources: [] });
    const { text, folded } = lines(review([member({ required_child_ids: ['pam_a'],
      arguments: { ...SENT, bcc: ['hidden@example.test'], references: ['<any words>'], attachments: ['file:pam_a'] } }), file]));
    expect(text.slice(5)).toEqual(['From: owner@example.test', 'To: ella@parker.example, tom@hughes.example', 'BCC: hidden@example.test',
      'Subject: Sam’s birthday party', 'Attachments: invitation.pdf', 'Body format: text', 'References: <any words>',
      '- invitation.pdf: application/pdf · 47 KB.', 'Message: It starts at 3 pm.', '', 'Robin']);
    expect(folded).toContain('Operation: core.storage.data-file-read');
    expect(folded).toContain('Other values: {"record_id":"file:pam_a","metadata_only":null}');
    expect(folded.join('\n')).toContain('"attachments":["file:pam_a"]');
  });

  it('any other run: its name, when it runs, and each action with its values', () => {
    const { title, text, folded } = lines(review([
      member({ member_id: 'pam_1', op_id: 'test/crm.record', label: 'Record delivery', detail: 'Example CRM', arguments: { status: 'scheduled', note: '' } }),
      member({ member_id: 'pam_2', op_id: 'test/crm.remove', label: 'Remove the old order', detail: 'Example CRM', risk: 'destructive', conditional: true,
        arguments: { order: 'A-1' }, account_id: null }),
    ], { recipe: { recipe_id: 'r', publisher_id: 'recued', display_name: 'Deliveries' }, scheduled_for: null, coverage: 'partial',
      activation: { kind: 'next_trigger', trigger_id: 't', expected_revision: 1 }, interaction_notes: ['Operations finish separately.'],
      uncovered: [{ invocation_path: [], op_id: null, reason: 'Its values are known only when it runs.', subtree: true }] }));
    expect(title).toBe('Approve in advance: Deliveries');
    expect(text).toEqual([
      'When: once, the next time it is triggered after your yes',
      'Answer by: Monday, December 28, 2026 at 2:00 PM GMT',
      'Not started by Monday, December 28, 2026 at 3:15 PM GMT: it does not run.',
      'Asked for by: You · Chrome on macOS',
      'This says yes to the next run only. Later runs still ask you as usual. If you decline, the next run still comes, and asks you then if it has to.',
      'Operations finish separately.',
      '',
      '1. Record delivery', 'Example CRM', 'Account: owner@example.test', 'Status: scheduled', 'Note: ""',
      '',
      '2. Remove the old order', 'Example CRM', 'This may change or delete things for good.', 'Runs only when the condition you saw is true.',
      `Connection: ${CONNECTION}`, 'Order: A-1',
      '',
      'This does not cover everything. If these need your yes, they ask when their turn comes:',
      '- An action Recued cannot name in advance',
    ]);
    // Every value stands in the open, so none is folded; whose operation it is, is, and why one is not covered.
    expect(folded).toEqual(['Technical details', 'Contract: ct_paired', '', 'Record delivery', 'Operation: test/crm.record', 'Account: owner@example.test',
      `Connection: ${CONNECTION}`, `Read: mail:work; version 5; ${CHECKSUM}`, '', 'Remove the old order', 'Operation: test/crm.remove',
      `Connection: ${CONNECTION}`, `Read: mail:work; version 5; ${CHECKSUM}`, '', 'Not covered:', '- unknown: Its values are known only when it runs.']);
  });

  it('a run of which only an email can be said yes to in advance is asked by its name, with what else it does named', () => {
    const { title, text } = lines(review([member()], { coverage: 'partial', recipe: { recipe_id: 'r', publisher_id: 'recued', display_name: 'Party invitations' },
      uncovered: [{ invocation_path: [], op_id: 'core.work-entity.task.create', reason: 'Its title comes from an earlier step.', subtree: true }] }));
    expect(title).toBe('Approve in advance: Party invitations');
    expect(text[2]).toBe('Not started by Monday, December 28, 2026 at 3:15 PM GMT: it does not run.');
    expect(text).toContain('1. Send: Sam’s birthday party');
    expect(text.at(-1)).toBe('- Create a task');
  });

  it('one written in HTML reads as its words, with its source whole in the folded part', () => {
    const body = '<p>It starts at <b>3 pm</b>.</p><p><a href="https://hall.example/way">The way there</a></p>';
    const said = lines(review([member({ arguments: { ...SENT, body, body_format: 'html' } })]));
    const words = said.text.slice(said.text.findIndex(line => line.startsWith('Message: '))).join('\n');
    expect(words).toContain('It starts at 3 pm.'); expect(words).toContain('https://hall.example/way');
    expect(said.text.join('\n')).not.toMatch(/<p>|Body format/u);
    expect(said.folded).toContain(`Body, exactly as it is sent (HTML): ${body}`);
  });

  it('an email of a page and a half still fits: its text stands once', () => {
    const body = 'We meet at the hall. '.repeat(145);
    const message = formatPreapprovalTelegramReview(review([member({ arguments: { ...SENT, body } })]))!;
    expect(telegramMessageFits(message)).toBe(true);
    expect(message.folded).not.toContain('We meet at the hall');
    expect(formatPreapprovalTelegramReview(review([member({ arguments: { ...SENT, body: body.repeat(2) } })]))).toBeNull();
  });

  it('goes to Telegram with the technical part as a closed quote, exactly where it stands', async () => {
    const sent: Record<string, unknown>[] = [];
    const transport = createTelegramTransport({ fetchImpl: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 });
    }) as never });
    // Its text carries an emoji and marks of its own: neither moves the quote or marks anything.
    const message = formatPreapprovalTelegramReview(review([member({ arguments: { ...SENT, body: '🎂 <blockquote>*Party*</blockquote>' } })]))!;
    expect(await transport.sendPrompt({ ...message, recipient: '42', token: '1:t', correlation_id: 'ask-1', options: [{ id: 'approve', label: 'Approve once' }] }))
      .toMatchObject({ ok: true });
    const { text, entities, parse_mode } = sent[0] as { text: string; parse_mode?: string; entities: Array<{ type: string; offset: number; length: number }> };
    expect(parse_mode).toBeUndefined();
    expect(entities).toHaveLength(1);
    expect(entities[0]!.type).toBe('expandable_blockquote');
    expect(text.slice(entities[0]!.offset, entities[0]!.offset + entities[0]!.length)).toBe(message.folded);
    expect(text.slice(0, entities[0]!.offset)).toBe(`${message.title}\n\n${message.text}\n\n`);
    // An ordinary question marks nothing.
    await transport.sendPrompt({ text: 'Send it?', recipient: '42', token: '1:t', correlation_id: 'ask-2', options: [{ id: 'yes', label: 'Yes' }] });
    expect(sent[1]).not.toHaveProperty('entities');
  });
});
