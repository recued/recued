import type {
  AssetCheckIdentity, AssetContentsCheck, AssetContentsFinding, AssetContentsResolution, AssetContentsReview,
  YoursKitReturnReview,
} from '@recued/contracts';
import { lendingDatesWords } from './asset-lending-block.js';
import { yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Equipment = Pick<AssetCheckIdentity, 'id' | 'name' | 'serial_number'>;
export const contentsOutcomeLabel = {
  found: 'Found',
  missing: 'Missing',
  on_loan: 'On loan',
} satisfies Record<AssetContentsCheck['parts'][number]['outcome'], string>;

/** What tells an item from the others beside its name: its serial number, and its place among those a person could not tell
 *  apart by name and serial number (`2 of 3`), in the kit's own order. A part without a serial number showed its record ID. */
export const equipmentTag = (item: Equipment, items: readonly Equipment[]) => {
  const alike = items.filter(other => other.name === item.name && other.serial_number === item.serial_number);
  return [item.serial_number, alike.length > 1 && `${alike.findIndex(other => other.id === item.id) + 1} of ${alike.length}`]
    .filter(Boolean).join(' · ');
};
export const equipmentName = (item: Equipment, items: readonly Equipment[]) =>
  [item.name, equipmentTag(item, items)].filter(Boolean).join(' · ');
/** A list of things in words, those nothing tells apart counted: `2 × Battery`. */
export const equipmentList = (items: readonly Equipment[]) => {
  const lines = new Map<string, number>();
  for (const { name, serial_number } of items) {
    const line = [name, serial_number].filter(Boolean).join(' · ');
    lines.set(line, (lines.get(line) ?? 0) + 1);
  }
  return [...lines].map(([line, count]) => count === 1 ? line : `${count} × ${line}`);
};

export function contentsFindings(doc: Document, check: AssetContentsCheck) {
  const list = doc.createElement('ul');
  list.className = 'kit-findings';
  const items = check.kit ? [check.kit, ...check.parts] : check.parts;
  if (check.kit) node(list, 'li', '', equipmentName(check.kit, items));
  for (const part of check.parts)
    node(list, 'li', '', `${equipmentName(part, items)} · ${contentsOutcomeLabel[part.outcome]}`);
  const returned = check.returned;
  if (returned?.lending_paused) node(list, 'li', '', 'Kit lending was paused at return.');
  if (returned?.repair) node(list, 'li', '', `Repair hold · ${equipmentName(returned.repair, items)}`);
  return list;
}

export function contentsReceipt(host: HTMLElement, resolution: AssetContentsResolution) {
  const receipt = node(host, 'div', 'kit-receipt');
  receipt.dataset.yoursContentsReceipt = '';
  receipt.tabIndex = -1;
  if (resolution.status === 'stopped') {
    node(receipt, 'strong', '', 'Request stopped');
    node(receipt, 'p', '', 'This request can no longer save changes. You can start again.');
    return;
  }
  const { check } = resolution;
  node(receipt, 'strong', '', check.returned ? 'Kit returned' : 'Contents check saved');
  node(receipt, 'span', 'yours-muted', yoursDateTime(check.checked_at));
  receipt.append(contentsFindings(host.ownerDocument, check));
  const held = check.returned?.repair;
  if (held && held.id !== check.kit?.id) {
    const link = node(receipt, 'a', '', `View ${equipmentName(held, check.kit ? [check.kit, ...check.parts] : check.parts)}`);
    link.href = `#yours/asset/${encodeURIComponent(held.id)}`;
  }
}

export function returnSummary(host: HTMLElement, review: AssetContentsReview, findings: ReadonlyMap<string, AssetContentsFinding>,
  returning?: YoursKitReturnReview, damage?: AssetCheckIdentity) {
  const missing = review.parts.filter(part => findings.get(part.id) === 'missing');
  const count = review.parts.filter(part => !part.loan).length;
  const complete = findings.size === count;
  const row = (label: string, value: string) => {
    const line = node(host, 'div', 'kit-line');
    node(line, 'span', 'yours-muted', label);
    node(line, 'strong', '', value);
  };
  node(host, 'h3', '', returning ? 'Return summary' : 'Check summary');
  if (returning) row('Loan', 'Ends on return');
  else row('Lending', 'No change');
  const out = review.parts.length - count;
  if (out) row(out === 1 ? 'Separate loan' : 'Separate loans', out === 1 ? 'Stays out' : `${out} stay out`);
  if (missing.length) row('Missing', missing.map(part => equipmentName(part, [review.kit!, ...review.parts])).join(', '));
  if (!returning) {
    node(host, 'p', 'yours-muted', 'This saves the findings only. It leaves loans and holds in place.');
    return 'Save check';
  }
  const kit = review.kit!;
  const items = [kit, ...review.parts];
  const pause = !!missing.length && !returning.lending_paused;
  const hold = returning.kit_under_repair || damage?.id === kit.id;
  row('Kit lending', pause ? 'Pause for missing parts' : returning.lending_paused ? 'Stays paused'
    : hold ? 'Held for repair' : complete ? 'No kit hold' : 'Check all parts');
  if (pause || returning.lending_paused)
    node(host, 'p', 'yours-muted', 'Verify the contents in a new check before resuming lending.');
  if (damage) {
    row('Repair hold', equipmentName(damage, items));
    node(host, 'p', 'yours-muted', 'Record a recheck after repair to return this item to service.');
  }
  if (missing.length || damage) {
    const bookings = new Map((missing.length ? returning.reservations : []).map(item => [item.id, { ...item, asset_name: kit.name }]));
    const target = returning.repair_targets?.find(item => item.id === damage?.id);
    for (const item of target?.bookings ?? []) bookings.set(item.id, item);
    const impact = node(host, 'div', 'kit-impact');
    impact.setAttribute('role', 'region');
    impact.setAttribute('aria-label', 'Affected reservations');
    node(impact, 'strong', '', 'Affected reservations');
    if (!bookings.size) node(impact, 'p', '', 'No upcoming reservations.');
    for (const item of bookings.values()) {
      const dates = lendingDatesWords({ from_on: item.pickup_on, through_on: item.due_on });
      node(impact, 'p', '', `${item.asset_name} · Reserved for ${item.borrower.name ?? 'a contact no longer on file'} · ${dates}`);
    }
    if (bookings.size) node(impact, 'p', '', 'Reservations stay in place. Review or move them separately.');
  }
  if (damage) {
    const label = damage.id === kit.id ? 'kit' : damage.serial_number && !items.some(other => other.id !== damage.id && other.serial_number === damage.serial_number)
      ? damage.serial_number : 'damaged part';
    if (pause && damage.id === kit.id) return 'Return, pause and hold kit';
    return pause ? `Return, pause kit and hold ${label}` : `Return and hold ${label}`;
  }
  return pause ? 'Return and pause kit' : 'Record return';
}
