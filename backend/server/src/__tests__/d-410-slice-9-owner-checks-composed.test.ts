/** D-410 ruling 16 — the composed server hands its gate what the owner's own checks need (spec §3.8), from its own
 *  database and mail: the ledger of the evidence they vouched with, so a check that vouches once keeps its word in
 *  every run, and (part 2) the reader of an emailed approval, from a real email read into a mail fact by a real
 *  template, its sender checked as the email was stored. Only the network is scripted: Gmail. */
import type { MailTemplateDefinition, OwnerCheckMailFactSource } from '@recued/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { OWNER, bootMailFactsServer, type GmailMessage, type GmailSent } from './helpers/mail-facts-live-server.js';

const servers: Array<Awaited<ReturnType<typeof bootMailFactsServer>>> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

describe('D-410 ruling 16 — the composed server keeps the owner\'s checks\' evidence', () => {
  it('its execute deps carry the store, which binds a piece to the first action and keeps it there', async () => {
    const server = await bootMailFactsServer([], {});
    servers.push(server);
    const evidence = server.execution.executeDeps.ownerCheckEvidence;
    expect(evidence).toBeDefined();
    const piece = { source: 'acme/erp.approval.get@erp', evidence_id: 'ap_1', ingredient_id: 'acme/payouts',
      operation_id: 'acme/payouts.pay', check_id: 'finance' };
    expect(evidence!.claim({ ...piece, action: 'a1' })).toBe(true);
    expect(evidence!.usedByAnother({ ...piece, action: 'a2' })).toBe(true);
    expect(evidence!.claim({ ...piece, action: 'a2' })).toBe(false);
    // D-410 ruling 16, part 3 — and the checks' tests, whose standing the gate reads.
    expect(server.execution.executeDeps.ownerCheckTests).toBeDefined();
    expect(server.execution.executeDeps.ownerCheckTests!.get('acme/payouts', 'acme/payouts.pay', 'finance')).toBeUndefined();
    // D-410 slice 9, piece 3 — and the ledger of actions on the owner's word, which each call's emitter tells.
    expect(server.execution.executeDeps.ownerWordLedger).toBeDefined();
  });

  it('5c-2: emails a colleague\'s ask from the owner\'s notification mailbox, through the server\'s own mail seam', async () => {
    const server = await bootMailFactsServer([], { sendCapable: true });
    servers.push(server);
    const sent: GmailSent[] = [];
    await server.firstSync([], sent);
    // The owner's email connection: asks go out from the `work` mailbox.
    server.app.connectionStoreRef!.upsert({ kind: 'notification', name: 'email', subtype: 'email', display_name: 'email',
      auth_ciphertext: '', config_json: JSON.stringify({ sender_mail_instance: 'work', default_recipient: OWNER }),
      enrolled_at: 1, updated_at: 1 });
    const ask = server.storage.ownerCheckPersonAskStore.hold({ ingredient_id: 'acme-payouts',
      operation_id: 'acme-payouts.payout.create', connection_name: 'acme-payouts', check_id: 'boss', name: 'The boss\'s yes',
      from: ['boss@acme.test'], within_hours: 24, action: 'run_1|pay|acme-payouts|payout.create|h', counterparty: ['acct_ana'],
      details: [{ label: 'What', value: 'Pay out: acme-payouts.payout.create, in Acme payouts' }, { label: 'Amount', value: '125.00 USD' }],
      run_id: 'run_1', gated_step_id: 'pay', checkpoint_id: 'cp_1' });
    const deliver = server.execution.executeDeps.deliverOwnerCheckPersonAsk;
    expect(deliver).toBeDefined();
    expect(await deliver!(ask.ask_id)).toEqual({ sent: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.raw).toContain('boss@acme.test');
    expect(sent[0]!.raw).toContain(`Your approval is needed: Pay out [#${ask.ask_id}]`);
    expect(sent[0]!.raw).toContain('Amount: 125.00 USD');
    expect(server.storage.ownerCheckPersonAskStore.get(ask.ask_id)?.delivered).toEqual(['boss@acme.test']);
  });
});

/** Finance's approvals, as the owner's template reads them: a bill fact, by its issuer and invoice. */
const approvals: MailTemplateDefinition = {
  name: 'Finance approvals',
  type: 'bill',
  entrance: {
    conditions: [
      { field: 'from', op: 'domain_is', value: 'ownercompany.example' },
      { field: 'subject', op: 'contains', value: 'Approved' },
    ],
    variables: ['issuer', 'invoice_number'],
  },
  rules: [
    { target: { variable: 'issuer' }, source: 'body', find: { kind: 'after_label', label: 'Issuer:' } },
    { target: { variable: 'invoice_number' }, source: 'body', find: { kind: 'after_label', label: 'Invoice:' } },
  ],
  html: false,
  ai: { enabled: false },
};

/** An approval email from `from`, stamped by Gmail's own check (`pass`), or by nobody (`none`). */
const approval = (id: string, from: string, invoice: string, at: number, auth: 'pass' | 'none'): GmailMessage => {
  const domain = from.split('@')[1]!;
  return {
    id,
    at,
    raw: [
      ...(auth === 'pass' ? [`Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@${domain} header.s=s1;\r\n`
        + `       spf=pass smtp.mailfrom=${from};\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`] : []),
      `From: Finance <${from}>`,
      `To: ${OWNER}`,
      `Subject: Approved: invoice ${invoice}`,
      `Date: ${new Date(at).toUTCString()}`,
      `Message-ID: <${id}@${domain}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Issuer: Acme Supplies',
      `Invoice: ${invoice}`,
      '',
    ].join('\r\n'),
  };
};

describe('D-410 ruling 16, part 2 — an emailed approval, read by the composed server', () => {
  it('reads the call\'s bill\'s approval from the people named, saying the one with no checked sender cannot vouch', async () => {
    const server = await bootMailFactsServer([], { templates: [approvals] });
    servers.push(server);
    const now = Date.now();
    await server.firstSync([
      approval('a_good', 'super@ownercompany.example', 'INV-7', now - 300_000, 'pass'),
      // The same approval with no stamp from Gmail: anyone can type Finance's address in From.
      approval('a_forged', 'super@ownercompany.example', 'INV-7', now - 200_000, 'none'),
      // Someone the check does not name; and another bill's approval.
      approval('a_other', 'clerk@ownercompany.example', 'INV-7', now - 100_000, 'pass'),
      approval('a_inv8', 'super@ownercompany.example', 'INV-8', now - 50_000, 'pass'),
    ]);
    const read = server.execution.executeDeps.readOwnerCheckSource;
    expect(read).toBeDefined();
    const source: OwnerCheckMailFactSource = { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'],
      identity: { issuer: { value: 'Acme Supplies' }, invoice_number: 'body.bill_id' } };
    const out = await read!({ source, args: { 'body.bill_id': 'INV-7' }, counterparty: ['acct_ana'], compares: ['issuer', 'invoice_number'] });
    if (!('pieces' in out)) throw new Error(`expected pieces, got ${JSON.stringify(out)}`);
    expect(out.pieces.map((piece) => [piece.record.invoice_number, piece.cannot ?? 'vouches'])).toEqual([
      ['INV-7', 'its email\'s sender did not pass authentication'],
      ['INV-7', 'vouches'],
    ]);
    // Each piece is its own fact, by which it vouches once.
    expect(new Set(out.pieces.map((piece) => piece.evidence_id)).size).toBe(2);
    // A call naming another bill finds that bill's approval only.
    const other = await read!({ source, args: { 'body.bill_id': 'INV-8' }, counterparty: [], compares: [] });
    expect('pieces' in other ? other.pieces.map((piece) => piece.cannot ?? 'vouches') : other).toEqual(['vouches']);
  });
});
