/** D-410 slice 1b — a kernel op's terms are derived from its tier, whom it reaches, Recued's sends and the reviews the
 *  gate gives each time, and this test pins them equal (§12, 1b; §15.2). Each rule runs over EVERY kernel op, so an op
 *  added later is held to it without anyone listing it here; the table at the end pins the pieces this slice named.
 *  `backend/server/src/__tests__/d-410-slice-1b-kernel-term-args.test.ts` checks each named argument against the op's
 *  own inputs. */
import { describe, expect, it } from 'vitest';
import {
  KERNEL_OP_REGISTRY, OP_TERMS, isOutboundSendSlug, kernelOpTerms, missingPieces, opAlwaysReviewed, opReviewOf,
  opTermDeclarationIssues, type KernelOpEntry,
} from '../index.js';

const writes = KERNEL_OP_REGISTRY.filter((entry) => entry.risk !== 'read');
const verbOf = (entry: KernelOpEntry): string => entry.op.slice(entry.op.lastIndexOf('.') + 1);
const termsOf = (entry: KernelOpEntry): string[] => (kernelOpTerms(entry.op) ?? []).map((declaration) => declaration.term);
const sends = (entry: KernelOpEntry): boolean => entry.backing_slug !== undefined && isOutboundSendSlug(entry.backing_slug);
const review = (entry: KernelOpEntry) => (entry.backing_slug === undefined ? undefined : opReviewOf(entry.backing_slug));

describe('a kernel op\'s terms, derived', () => {
  it('reads the whole registry (a guard over nothing guards nothing)', () => {
    expect(KERNEL_OP_REGISTRY.length).toBeGreaterThan(190);
    expect(writes.length).toBeGreaterThan(100);
  });

  it('a read looks, and only a read', () => {
    for (const entry of KERNEL_OP_REGISTRY) {
      expect([entry.op, termsOf(entry).includes('look_draft')]).toEqual([entry.op, entry.risk === 'read']);
      if (entry.risk === 'read') expect([entry.op, termsOf(entry)]).toEqual([entry.op, ['look_draft']]);
    }
  });

  it('a send sends, and only a send (`OUTBOUND_SEND_INGREDIENT_SLUGS`)', () => {
    for (const entry of writes) expect([entry.op, termsOf(entry).includes('send')]).toEqual([entry.op, sends(entry)]);
    expect(writes.filter(sends).map((entry) => entry.op).sort())
      .toEqual(['core.mail.document-reminder.send', 'core.mail.notify-booking-visitor', 'core.mail.send', 'core.peer.ask']);
  });

  it('a review keeps its term: a customer payment changes what is owed, a quote\'s release accepts it', () => {
    const expected: Record<string, string> = {
      review_customer_payment: 'change_owed', review_approval_workflow: 'change_record', review_commitment: 'create_inside',
    };
    for (const entry of writes) {
      const given = review(entry);
      if (given === undefined) continue;
      const term = given === 'review_quote_signoff'
        ? (entry.op === 'core.work-entity.quote-signoff.release' ? 'accept_or_sign' : 'change_record')
        : expected[given];
      expect([entry.op, termsOf(entry)]).toEqual([entry.op, [term]]);
    }
    expect(writes.filter((entry) => review(entry) !== undefined)).toHaveLength(11);
  });

  it('otherwise a destructive op, or one whose verb is delete, deletes', () => {
    for (const entry of writes) {
      if (sends(entry) || review(entry) !== undefined) continue;
      const deletes = entry.risk === 'destructive' || verbOf(entry) === 'delete';
      expect([entry.op, termsOf(entry).includes('delete')]).toEqual([entry.op, deletes]);
    }
  });

  it('otherwise an op only the owner sees creates inside Recued when it creates, and else changes a record', () => {
    for (const entry of writes) {
      if (sends(entry) || review(entry) !== undefined || entry.risk === 'destructive' || verbOf(entry) === 'delete') continue;
      if (entry.reach !== 'owner') continue;
      const creates = ['create', 'import', 'from_job'].includes(verbOf(entry));
      expect([entry.op, termsOf(entry)]).toEqual([entry.op, [creates ? 'create_inside' : 'change_record']]);
    }
  });

  it('every other write declares none, so rule 6 ranks it, but a task or calendar event that reaches only you creates', () => {
    for (const entry of writes) {
      if (sends(entry) || review(entry) !== undefined || entry.risk === 'destructive' || verbOf(entry) === 'delete') continue;
      if (entry.reach === 'owner') continue;
      expect([entry.op, termsOf(entry)]).toEqual([entry.op, []]);
    }
    expect(kernelOpTerms('core.work-entity.task.create', { title: 'Call back' })).toEqual([{ term: 'create_inside' }]);
    expect(kernelOpTerms('task-create', { title: 'Call back', assigned_contact_id: 'ct_1' })).toEqual([]);
    expect(kernelOpTerms('core.data.calendar.create', { event: { attendees: [] } })).toEqual([{ term: 'create_inside' }]);
    expect(kernelOpTerms('core.data.calendar.create', { event: { attendees: [{ email: 'a@example.com' }] } })).toEqual([]);
  });

  it('asks every time by its term alone for no kernel op: the one whose term does is reviewed each time already', () => {
    const asking = writes.filter((entry) => (kernelOpTerms(entry.op) ?? []).some((d) => OP_TERMS[d.term].asks_every_time));
    expect(asking.map((entry) => entry.op)).toEqual(['core.work-entity.quote-signoff.release']);
    for (const entry of asking) expect([entry.op, opAlwaysReviewed(entry.backing_slug!)]).toEqual([entry.op, true]);
  });

  it('declares nothing a pack could not: every derived declaration is well formed for its tier', () => {
    for (const entry of KERNEL_OP_REGISTRY) {
      const terms = kernelOpTerms(entry.op) ?? [];
      if (terms.length === 0) continue;
      const named = new Set(JSON.stringify(terms).match(/"arg":"([^"]+)"/g)?.map((m) => m.slice(7, -1)) ?? []);
      const errors = opTermDeclarationIssues(terms, { argKeys: named, risk: entry.risk })
        .filter((issue) => issue.severity === 'error');
      expect([entry.op, errors]).toEqual([entry.op, []]);
    }
  });

  it('names a kernel op by its id or its backing slug, and nothing that is not one', () => {
    expect(kernelOpTerms('mail-send')).toEqual(kernelOpTerms('core.mail.send'));
    expect(kernelOpTerms('acme/pay.pay')).toBeUndefined();
    expect(kernelOpTerms('toString')).toBeUndefined();
  });
});

describe('the pieces this slice named (pinned)', () => {
  const pinned = (op: string): string => {
    const terms = kernelOpTerms(op);
    if (terms === undefined) return 'not a kernel op';
    return terms.map((declaration) => {
      const missing = missingPieces(declaration);
      const record = declaration.record?.from.map((source) => ('arg' in source ? source.arg : `read.${source.read}`)).join('+');
      return `${declaration.term}${record ? ` [${record}]` : ''}${missing.length > 0 ? ` (leaves out ${missing.join(', ')})` : ''}`;
    }).join(' + ') || 'none';
  };

  it('each record an op changes or removes, where its input names one; elsewhere left out, asking every time', () => {
    expect(Object.fromEntries([
      'core.mail.sent.reconcile', 'core.mail.mark', 'core.mail.flag', 'core.mail.move', 'core.mail.delete',
      'core.contact.upsert', 'core.mail.draft.create', 'core.mail.draft.update', 'core.mail.draft.delete',
      'core.mail.draft.save-to-mailbox', 'core.work-entity.note.delete', 'core.work-entity.task.delete',
      'core.work-entity.booking.delete', 'core.work-entity.asset.delete', 'core.memory.annotation.create',
      'core.memory.annotation.delete', 'core.memory.link.create', 'core.memory.link.delete', 'core.data.enrichment.upsert',
      'core.data.calendar.delete', 'core.storage.shared.write', 'core.storage.shared.compare-and-set',
      'core.storage.shared.patch', 'core.storage.shared.delete', 'core.storage.shared.delete-prefix',
      'core.storage.file.write', 'core.storage.file.delete', 'core.storage.file.move', 'core.storage.file.persist',
      'core.storage.file.put-ref', 'core.storage.file.set-scan-status', 'core.storage.csv.filter',
      'core.storage.csv.transform', 'core.kitchen.draft.import', 'core.kitchen.draft.update', 'core.kitchen.draft.from_job',
    ].map((op) => [op, pinned(op)]))).toEqual({
      'core.mail.sent.reconcile': 'change_record (leaves out record)',
      'core.mail.mark': 'change_record [record_id]',
      'core.mail.flag': 'change_record [record_id]',
      'core.mail.move': 'change_record [record_id]',
      'core.mail.delete': 'delete [record_id]',
      'core.contact.upsert': 'change_record [email]',
      'core.mail.draft.create': 'create_inside',
      'core.mail.draft.update': 'change_record [draft_id]',
      'core.mail.draft.delete': 'delete [draft_id]',
      'core.mail.draft.save-to-mailbox': 'change_record [draft_id]',
      'core.work-entity.note.delete': 'delete [id]',
      'core.work-entity.task.delete': 'delete [id]',
      'core.work-entity.booking.delete': 'delete [id]',
      'core.work-entity.asset.delete': 'delete [id]',
      'core.memory.annotation.create': 'create_inside',
      'core.memory.annotation.delete': 'delete [target_collection+target_id+key]',
      'core.memory.link.create': 'create_inside',
      'core.memory.link.delete': 'delete [from_collection+from_id+to_collection+to_id+role]',
      'core.data.enrichment.upsert': 'change_record [topic+scope+id]',
      'core.data.calendar.delete': 'delete [source_id]',
      'core.storage.shared.write': 'change_record [key]',
      'core.storage.shared.compare-and-set': 'change_record [key]',
      'core.storage.shared.patch': 'change_record [key]',
      'core.storage.shared.delete': 'delete [key]',
      'core.storage.shared.delete-prefix': 'delete [prefix]',
      'core.storage.file.write': 'change_record [slug+path]',
      'core.storage.file.delete': 'delete [slug+path]',
      'core.storage.file.move': 'delete [from_slug+from_path]',
      'core.storage.file.persist': 'change_record (leaves out record)',
      'core.storage.file.put-ref': 'change_record [slug+path]',
      'core.storage.file.set-scan-status': 'change_record [record_id]',
      'core.storage.csv.filter': 'change_record (leaves out record)',
      'core.storage.csv.transform': 'change_record (leaves out record)',
      'core.kitchen.draft.import': 'create_inside',
      'core.kitchen.draft.update': 'change_record [draft_id]',
      'core.kitchen.draft.from_job': 'create_inside',
    });
  });

  it('the reviewed ops, each naming its plan\'s record; who and how much are in the plan, so left out', () => {
    expect(Object.fromEntries([
      'core.work-entity.customer-invoice.credit', 'core.work-entity.customer-refund.apply',
      'core.work-entity.customer-refund.correct', 'core.work-entity.customer-invoice.credit.correct',
      'core.work-entity.customer-account-payment.correct', 'core.work-entity.customer-account-payment.apply',
      'core.work-entity.customer-payment.correct', 'core.work-entity.quote-signoff.release',
      'core.work-entity.quote-completion.review', 'core.work-entity.approval-workflow.continue',
      'core.work-entity.commitment.propose',
    ].map((op) => [op, pinned(op)]))).toEqual({
      'core.work-entity.customer-invoice.credit': 'change_owed [credit_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-refund.apply': 'change_owed [action_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-refund.correct': 'change_owed [correction_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-invoice.credit.correct': 'change_owed [correction_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-account-payment.correct': 'change_owed [correction_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-account-payment.apply': 'change_owed [account_payment_id] (leaves out counterparty, measure)',
      'core.work-entity.customer-payment.correct': 'change_owed [correction_id] (leaves out counterparty, measure)',
      'core.work-entity.quote-signoff.release': 'accept_or_sign [signoff_id] (leaves out counterparty)',
      'core.work-entity.quote-completion.review': 'change_record [completion_id]',
      'core.work-entity.approval-workflow.continue': 'change_record [intent_id]',
      'core.work-entity.commitment.propose': 'create_inside',
    });
  });

  it('the sends, each leaving out what only its call knows', () => {
    expect(kernelOpTerms('core.mail.send')).toEqual([{
      term: 'send',
      counterparty: { kind: 'person', from: [{ arg: 'to' }, { arg: 'cc' }, { arg: 'bcc' }] },
      discloses: { from: [{ arg: 'subject' }, { arg: 'body' }, { arg: 'attachments' }] },
      measure: { kind: 'count' },
      promises: { from: [{ arg: 'subject' }, { arg: 'body' }] },
    }]);
    // 2026-12-24 — a client's document reminder: whom it reaches, and what the client reads.
    expect(kernelOpTerms('core.mail.document-reminder.send')).toEqual([{
      term: 'send',
      counterparty: { kind: 'person', from: [{ arg: 'to' }] },
      discloses: { from: [{ arg: 'subject' }, { arg: 'body' }, { arg: 'documents' }] },
      measure: { kind: 'count' },
      promises: { from: [{ arg: 'subject' }, { arg: 'body' }] },
    }]);
    expect(pinned('core.mail.send')).toBe('send (leaves out purpose)');
    expect(pinned('core.mail.notify-booking-visitor')).toBe('send (leaves out counterparty)');
    expect(pinned('core.peer.ask')).toBe('send (leaves out purpose)');
  });
});
