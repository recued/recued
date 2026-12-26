import type { Asset, YoursAssetLoan, YoursAssetReservation, YoursReturnReview, YoursReturnResolution, YoursSnapshot } from '@recued/contracts';
import { borrowerLine, loanEquipment, outgoingChanges } from './asset-loan-transfer.js';
import { bookedNames, moveButton, moveTag } from './asset-move-view.js';
import { pickupChanges } from './asset-pickup-view.js';
import { yoursCalendarDate as date, yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Selection = Pick<YoursReturnReview, 'asset' | 'outgoing' | 'outgoing_email' | 'reservation'>;

export function returnChanges(before: Selection, next: YoursReturnReview) {
  const changes = outgoingChanges(before, next);
  const prior = before.asset;
  if (prior.name !== next.asset.name || prior.serial_number !== next.asset.serial_number ||
    ('revision' in before && prior.shared_serial !== next.asset.shared_serial))
    changes.push(`${bookedNames([prior])} → ${bookedNames([next.asset])}`);
  const a = before.reservation, b = next.reservation;
  if (a && b && a.id === b.id) {
    changes.push(...pickupChanges({ asset: next.asset, reservation: a }, { asset: next.asset, reservation: b }));
  } else if (a || b) {
    changes.push(!a ? 'There is a new reservation.' : !b ? 'The reservation is no longer upcoming.' : 'The next reservation changed.');
  }
  return changes;
}

export function showReturn(body: HTMLElement, plan: YoursReturnReview, changes: string[], actions: {
  save(): void; accept(): void; damage(): void; transfer?: (reservation: YoursAssetReservation) => void;
}) {
  const { asset, outgoing, today, reservation, pause, issues } = plan;
  if (changes.length) {
    const notice = node(body, 'div', 'pickup-notice');
    notice.setAttribute('role', 'status');
    node(notice, 'strong', '', 'The return details changed');
    for (const change of changes) node(notice, 'p', '', change);
  }
  const grid = node(body, 'div', 'transfer-grid');
  const gear = node(grid, 'section', 'kit-panel pickup-gear');
  gear.setAttribute('aria-label', 'Equipment and borrower');
  loanEquipment(gear, asset);
  const shared = reservation && plan.outgoing_email && plan.outgoing_email === reservation.borrower_email
    && outgoing.borrower.contact_id !== reservation.borrower.contact_id;
  borrowerLine(gear, 'Current borrower', outgoing.borrower, shared ? undefined : plan.outgoing_email);
  const due = node(gear, 'div', 'kit-bar return-due');
  node(due, 'span', 'yours-muted', outgoing.due_on ? 'Due ' + date(outgoing.due_on) : 'No due date');
  if (outgoing.due_on && outgoing.due_on < today) node(due, 'strong', 'transfer-blocked', 'Overdue');
  else if (outgoing.due_on === today) node(due, 'strong', '', 'Due today');

  const decision = node(grid, 'section', 'kit-panel transfer-people');
  decision.setAttribute('aria-label', 'Return and next reservation');
  const summary = node(decision, 'div', 'kit-details');
  node(summary, 'h3', '', 'Return today · ' + date(today));
  node(summary, 'p', '', reservation ? 'Close the current loan and keep the next reservation open.' : 'Close the current loan.');
  if (pause) node(decision, 'p', 'pickup-notice', pause);
  for (const issue of issues) {
    const target = reservation?.included_parts?.find(part => part.id === issue.asset_id);
    const range = issue.from_on && date(issue.from_on) + (issue.through_on && issue.through_on !== issue.from_on ? ' – ' + date(issue.through_on) : '');
    node(decision, 'p', 'pickup-notice', [target && moveTag(target), issue.reason, range].filter(Boolean).join(' · '));
  }
  if (reservation) {
    const box = node(decision, 'div', 'return-booking');
    borrowerLine(box, `Reserved for ${date(reservation.pickup_on)} – ${date(reservation.due_on)}`,
      reservation.borrower, shared ? undefined : reservation.borrower_email);
    if (reservation.included_parts?.length) node(box, 'p', 'yours-muted', 'Includes ' + bookedNames(reservation.included_parts));
    const transfer = actions.transfer;
    if (plan.can_transfer && transfer && !changes.length) moveButton(box, 'Review transfer', () => transfer(reservation));
  }
  const buttons = node(decision, 'div', 'pickup-actions');
  if (changes.length) moveButton(buttons, 'Review updated return', actions.accept, true);
  else {
    moveButton(buttons, 'Record return of ' + moveTag(asset), actions.save, true);
    if (plan.can_report) moveButton(buttons, 'Return with damage…', actions.damage);
  }
}

export function showCurrentLoan(host: HTMLElement, current: YoursAssetLoan | null, email?: string) {
  if (current) borrowerLine(host, 'Current borrower' + (current.due_on ? ' · Due ' + date(current.due_on) : ''), current.borrower, email);
  else node(host, 'p', '', 'No open loan');
}

export function returnReceipt(host: HTMLElement, asset: Asset, result: YoursReturnResolution,
  loans: NonNullable<YoursSnapshot['asset_loans']>, repair: string | undefined, pickup?: (booking: YoursAssetReservation) => void) {
  const box = node(host, 'section', 'kit-receipt');
  box.dataset.yoursReturnReceipt = '';
  box.setAttribute('role', 'status');
  const { current, reservations } = loans;
  const saved = result.state === 'saved';
  node(box, 'strong', '', !saved ? 'Return stopped' : current ? 'Returned and lent again' : 'Return recorded');
  node(box, 'p', '', bookedNames([asset]));
  if (saved) {
    const original = loans.history.find(row => row.id === result.loan_id);
    const when = 'Returned ' + yoursDateTime(result.returned_at);
    if (original) borrowerLine(box, when, original.borrower, result.borrower_email);
    else node(box, 'p', '', when);
  } else node(box, 'p', '', 'This request cannot close a loan later.');
  if (current || !saved) showCurrentLoan(box, current, loans.current_borrower_email);
  if (repair) node(box, 'p', '', 'Lending stays paused for repair. ' + repair);
  if (loans.lending_pause) node(box, 'p', '', 'Lending remains paused. Check the kit before resuming.');
  const next = reservations?.entries.find(row => row.due_on >= reservations.today);
  const blocks = loans.lending_blocks;
  const block = blocks?.entries.find(row => row.id === next?.blocked_by || row.from_on <= blocks.today);
  if (block) node(box, 'p', '', `${block.reason || 'Lending blocked'} · ${date(block.from_on)} – ${date(block.through_on)}`);
  if (!current && saved && next && reservations) {
    borrowerLine(box, 'Reserved for ' + date(next.pickup_on), next.borrower, next.borrower_email);
    if (next.part_conflict) node(box, 'p', '', next.part_conflict);
    if (pickup && !block && !repair && !loans.lending_pause && !next.part_conflict && next.pickup_on <= reservations.today
      && next.borrower.name && asset.status === 'active' && !loans.kit_holds?.some(hold => hold.kind === 'loan'))
      moveButton(box, 'Review pickup for ' + next.borrower.name, () => pickup(next));
  }
}
