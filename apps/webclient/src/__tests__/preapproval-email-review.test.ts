/** An email on the page that asks for a yes: a person reads an email there, and nothing it carries is lost. */
import { describe, expect, it } from 'vitest';
import type { PreapprovalActivation, PreapprovalMemberReview, PreapprovalReview } from '@recued/contracts';
import { MAIL_SEND_WORDS, reviewActions, reviewSelection } from '../approvals/preapproval-members.js';

/** As much of a page as the review writes to (this package has no DOM in its unit tests). */
class FakeElement {
  children: FakeElement[] = [];
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  className = '';
  private own = '';
  constructor(readonly tag: string) {}
  get textContent(): string { return this.own + this.children.map(child => child.textContent).join(' '); }
  set textContent(value: string) { this.own = value; }
  get childElementCount(): number { return this.children.length; }
  append(...items: FakeElement[]): void { this.children.push(...items); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  all(tag: string): FakeElement[] { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.all(tag)]); }
  /** What stands there before anyone opens "Technical details". */
  get open(): string { return this.tag === 'details' ? '' : this.own + this.children.map(child => child.open).join(' '); }
}
const page = { createElement: (tag: string) => new FakeElement(tag) } as unknown as Document;

const CONNECTION = 'b92225e0-6674-40f4-9bd0-305a89d3ccec';
const CHECKSUM = `sha256:${'ab12'.repeat(16)}`;
const member = (over: Partial<PreapprovalMemberReview>): PreapprovalMemberReview => ({
  member_id: 'pam_send', parent_member_id: null, required_child_ids: [], invocation_path: [], op_id: 'core.mail.send', family: 'kernel', risk: 'write',
  label: 'Send: Sam’s birthday party', detail: 'From owner@example.test · To ella@parker.example, tom@hughes.example',
  arguments: { sender_mail_instance: 'work', to: ['ella@parker.example', 'tom@hughes.example'], cc: [], bcc: [], subject: 'Sam’s birthday party',
    body: 'It starts at 3 pm.\n\nRobin', body_format: 'text', in_reply_to: '', references: [], reply_to: '', reconciliation_id: null, attachments: [] },
  output: {}, connection_id: CONNECTION, account_id: 'owner@example.test',
  resources: [{ kind: 'collection_instance', key: 'mail:work', incarnation: CONNECTION, revision: 1, content_hash: CHECKSUM }],
  conditional: false, eligible: true, reason: null, ...over,
});
const email = (args: PreapprovalMemberReview['arguments'], over: Partial<PreapprovalMemberReview> = {}) => {
  const base = member(over);
  return { ...base, arguments: { ...base.arguments, ...args } };
};
/** Sent from your own window with "Give me 20 seconds to undo sending"; and any other way: later, by a workflow, by an AI. */
const OWN: PreapprovalActivation = { kind: 'mail_undo_send' };
const ANY_OTHER: PreapprovalActivation = { kind: 'one_shot', run_at: 1_798_000_000_000, time_zone: 'Europe/London' };
/** The page's parts for these actions: each one's rows, what stands open, and what is folded. */
const read = (members: PreapprovalMemberReview[], activation: PreapprovalActivation = OWN) => {
  const review: Pick<PreapprovalReview, 'members' | 'selected_member_ids' | 'uncovered' | 'activation'> = {
    members, selected_member_ids: members.map(row => row.member_id), uncovered: [], activation };
  const cards = reviewActions(page, review, reviewSelection(review, new Set(members.filter(row => !row.parent_member_id).map(row => row.member_id))),
    { disabled: false }) as unknown as FakeElement[];
  return cards.flatMap(card => card.all('article')).map(article => {
    const [names, values] = [article.all('dt'), article.all('dd')];
    return { rows: names.map((name, at) => [name.textContent, values[at]!.textContent]), open: article.open,
      folded: article.all('details').map(part => part.textContent).join(' ') };
  });
};

describe('an email that waits for your yes', () => {
  it('reads as an email: who sends it, who gets it, the subject and the text', () => {
    const [shown] = read([email({})]);
    expect(shown!.rows).toEqual([
      ['From', 'owner@example.test'],
      ['To', 'ella@parker.example, tom@hughes.example'],
      ['Subject', 'Sam’s birthday party'],
      ['Message', 'It starts at 3 pm.\n\nRobin'],
    ]);
    // The same two addresses once, and no code outside the folded part.
    expect(shown!.open.match(/ella@parker\.example/gu)).toHaveLength(1);
    expect(shown!.open).not.toMatch(/core\.mail\.send|sha256|\[\]|""|null|b92225e0|\bwork\b/u);
  });

  it('keeps everything it carries under "Technical details"', () => {
    const [shown] = read([email({ in_reply_to: '<party@parker.example>', references: ['<party@parker.example>'] })]);
    expect(shown!.folded).toContain('Technical details');
    for (const kept of ['core.mail.send', 'Account: owner@example.test', `Connection: ${CONNECTION}`, CHECKSUM, '"sender_mail_instance": "work"', '"cc": []', '"bcc": []',
      '"reply_to": ""', '"reconciliation_id": null', '"attachments": []', '"in_reply_to": "<party@parker.example>"']) {
      expect(shown!.folded).toContain(kept);
    }
    expect(shown!.open).not.toContain('<party@parker.example>');
  });

  it('shows every other address it reaches without opening anything', () => {
    const [shown] = read([email({ to: 'ella@parker.example', cc: ['copy@example.test'], bcc: ['hidden@example.test'], reply_to: 'answers@example.test' })]);
    expect(shown!.rows).toEqual([
      ['From', 'owner@example.test'], ['To', 'ella@parker.example'], ['CC', 'copy@example.test'], ['BCC', 'hidden@example.test'],
      ['Reply to', 'answers@example.test'], ['Subject', 'Sam’s birthday party'], ['Message', 'It starts at 3 pm.\n\nRobin'],
    ]);
  });

  it('says so when the subject or the text is missing', () => {
    const [shown] = read([email({ subject: '', body: ' ' })]);
    expect(shown!.rows.slice(2)).toEqual([['Subject', '(No subject)'], ['Message', '(Empty email)']]);
    expect(read([email({ body: ' ', body_format: 'html' })])[0]!.rows.slice(3)).toEqual([['Message', '(Empty email)'], ['Body format', 'html']]);
  });

  // 2026-12-25 — the page showed "<p>Hello <b>Ada</b>…" where the email's text stands.
  it('reads the words of one written in HTML, with its source folded under them', () => {
    const body = '<style>p{color:red}</style><p>Hello <b>Ada</b>,</p><p>it is all <a href="https://pay.example/x">here</a>.</p>';
    for (const activation of [OWN, ANY_OTHER]) {
      const [shown] = read([email({ body, body_format: 'html' })], activation);
      expect(shown!.rows.slice(2)).toEqual([['Subject', 'Sam’s birthday party'], ['Message', 'Hello Ada,\n\nit is all here (https://pay.example/x).']]);
      expect(shown!.open).not.toMatch(/<p>|<style>/u);
      expect(shown!.folded).toContain(`Exactly as it is sent (HTML) Above are its words, and where its links and pictures lead. Its layout is only in here. ${body}`);
    }
    // One sent as plain text shows what it says, tags too, and has no such part.
    const [plain] = read([email({ body: '<p>Hello</p>' })]);
    expect(plain!.rows.at(-1)).toEqual(['Message', '<p>Hello</p>']);
    expect(plain!.folded).not.toContain('Exactly as it is sent');
  });

  it('names its files, and leaves each file its line without its number', () => {
    const file = (id: string, label: string) => member({ member_id: id, parent_member_id: 'pam_send', op_id: 'core.storage.data-file-read', risk: 'read', label,
      detail: 'application/pdf · 47 KB. With your yes, Recued keeps its own copy: later changes to the file do not reach it.',
      arguments: { record_id: `file:${id}`, metadata_only: null }, connection_id: null, account_id: null });
    const files = [file('pam_a', 'invitation.pdf'), file('pam_b', 'map.pdf')];
    const [shown, first] = read([email({ attachments: ['file:pam_a', 'file:pam_b'] }, { required_child_ids: ['pam_a', 'pam_b'] }), ...files]);
    expect(shown!.rows.at(-1)).toEqual(['Attachments', 'invitation.pdf, map.pdf']);
    expect(first!.rows).toEqual([]);
    expect(first!.open).toContain('application/pdf · 47 KB.');
    expect(first!.open).not.toContain('file:pam_a');
    expect(first!.folded).toContain('"record_id": "file:pam_a"');
    // A review that names fewer files than the email carries hides none of them.
    expect(read([email({ attachments: ['file:pam_a', 'file:pam_b'] }, { required_child_ids: ['pam_a'] }), files[0]!])[0]!.rows.at(-1))
      .toEqual(['Attachments', 'file:pam_a, file:pam_b']);
  });

  it('keeps every value in sight when an AI may have written the email, and only its codes out of sight in your own', () => {
    const args = { in_reply_to: '<any words here>', references: ['<any>', '<words>'], reconciliation_id: 'any-words', importance: 'high' };
    expect(read([email(args)], ANY_OTHER)[0]!.rows).toEqual([
      ['From', 'owner@example.test'], ['To', 'ella@parker.example, tom@hughes.example'],
      ['Subject', 'Sam’s birthday party'], ['Message', 'It starts at 3 pm.\n\nRobin'],
      ['Body format', 'text'], ['In reply to', '<any words here>'], ['References', '<any>, <words>'],
      ['Reconciliation ID', 'any-words'], ['Importance', 'high'],
    ]);
    // A field this page does not know is a row in your own email too.
    expect(read([email(args)])[0]!.rows.slice(4)).toEqual([['Importance', 'high']]);
  });
});

it('shows any other action as before: the account and every field, and the connection\'s number only where no account names it', () => {
  const record = { op_id: 'test/crm.record', label: 'Record delivery', detail: 'Example CRM', arguments: { status: 'scheduled', note: '', tags: [] } };
  const [shown] = read([member(record)]);
  expect(shown!.rows).toEqual([['Account', 'owner@example.test'], ['Status', 'scheduled'], ['Note', '""'], ['Tags', '[]']]);
  expect(shown!.open).toContain('Example CRM');
  expect(shown!.folded).toContain(`Connection: ${CONNECTION}`);
  const [unnamed] = read([member({ ...record, account_id: null })]);
  expect(unnamed!.rows[0]).toEqual(['Connection', CONNECTION]);
  expect(unnamed!.folded).not.toContain('Connection: ');
});

it('says where your own email is in words for an email', () => {
  expect(MAIL_SEND_WORDS.prepared).toBe('Not sent yet');
  expect(MAIL_SEND_WORDS.succeeded).toBe('Sent');
  expect(MAIL_SEND_WORDS.in_doubt).toBe('Delivery needs checking');
  // None of them claims a delivery that did not happen.
  expect(Object.entries(MAIL_SEND_WORDS).filter(([, words]) => words === 'Sent').map(([state]) => state)).toEqual(['succeeded']);
});
