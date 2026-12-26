import {
  customerDayText, exactAmountText, type CustomerAccountPaymentCorrectionPreview, type CustomerPaymentCorrectionRecord,
} from '@recued/contracts';

/** 2026-12-11 — an element made by the document the mount was given (`bootstrapReceptionRoute`'s, which its tests replace
 *  with their own), as before 65a8c5c001, not by its host's `ownerDocument`: the route's fake document gives a host none,
 *  and the Customer jobs section failed to mount there (d-149-settings-reception-bootstrap.test.ts). */
export const correctionElements = (doc: Document) => <K extends keyof HTMLElementTagNameMap>(
  host: HTMLElement, tag: K, text = '',
): HTMLElementTagNameMap[K] => {
  const element = doc.createElement(tag);
  element.textContent = text;
  host.appendChild(element);
  return element;
};
type CorrectionElements = ReturnType<typeof correctionElements>;

const paymentDetailChanges = ({ before, after }: CustomerPaymentCorrectionRecord) => after
  ? ([
      ['Received on', customerDayText(before.received_on), customerDayText(after.received_on)],
      ['Method', before.method ?? '', after.method ?? ''],
      ['Reference', before.reference ?? '', after.reference ?? ''],
    ] as const).filter(([, from, to]) => from !== to)
  : [];

function changed(entry: CustomerPaymentCorrectionRecord): boolean {
  const { before, after, before_balance: from, after_balance: to } = entry;
  return !after || before.amount !== after.amount || paymentDetailChanges(entry).length > 0
    || from.amount_paid !== to.amount_paid || from.outstanding !== to.outstanding || from.status !== to.status
    || from.amount_credited !== to.amount_credited || from.settled_on !== to.settled_on;
}

function showAllocations(add: CorrectionElements, host: HTMLElement, entries: CustomerPaymentCorrectionRecord[]) {
  const list = add(host, 'ul');
  list.className = 'account-correction-comparisons';
  for (const entry of entries) {
    const { before, after, currency, before_balance: from, after_balance: to } = entry;
    const money = (amount: string) => exactAmountText(amount, currency);
    const row = add(list, 'li');
    add(row, 'strong', entry.invoice_ref);
    const comparison = add(row, 'dl');
    const balances = [
      ['Allocation', after
        ? `${money(before.amount)} → ${money(after.amount)}`
        : `${money(before.amount)} → Removed`],
      ['Outstanding', `${money(from.outstanding)} → ${money(to.outstanding)}`],
    ];
    for (const [label, value] of balances) {
      const pair = add(comparison, 'div');
      add(pair, 'dt', label);
      add(pair, 'dd', value);
    }

    const details = paymentDetailChanges(entry);
    if (details.length) {
      const changes = add(row, 'ul');
      changes.className = 'account-correction-field-changes';
      for (const [label, oldValue, newValue] of details) {
        add(changes, 'li', `${label}: ${oldValue || 'None'} → ${newValue || 'None'}`);
      }
    }
  }
}

export function renderAccountPaymentCorrectionReview(
  doc: Document, totals: HTMLElement, evidence: HTMLElement, preview: CustomerAccountPaymentCorrectionPreview,
) {
  const add = correctionElements(doc);
  const { correction } = preview;
  totals.replaceChildren();
  evidence.replaceChildren();

  const amounts = add(totals, 'dl');
  for (const [label, amount] of [
    ['Currently allocated', correction.before_amount],
    ['After correction', correction.after_amount],
  ] as const) {
    const pair = add(amounts, 'div');
    add(pair, 'dt', label);
    add(pair, 'dd', exactAmountText(amount, correction.currency));
  }

  const changedEntries: CustomerPaymentCorrectionRecord[] = [];
  const unchangedEntries: CustomerPaymentCorrectionRecord[] = [];
  for (const entry of correction.allocations) {
    (changed(entry) ? changedEntries : unchangedEntries).push(entry);
  }
  if (changedEntries.length) {
    add(evidence, 'h5', 'Invoice changes');
    showAllocations(add, evidence, changedEntries);
  }
  if (unchangedEntries.length) {
    const unchanged = add(evidence, 'details');
    add(unchanged, 'summary', `Unchanged invoices (${unchangedEntries.length})`);
    showAllocations(add, unchanged, unchangedEntries);
  }
  const reason = add(evidence, 'div');
  reason.className = 'account-correction-reason';
  add(reason, 'h5', 'Correction reason');
  add(reason, 'p', correction.reason);
  const fullDetails = add(evidence, 'details');
  add(fullDetails, 'summary', 'Full approval details');
  add(fullDetails, 'pre', preview.review.summary);
}
