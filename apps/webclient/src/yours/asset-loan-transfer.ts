import type {
  YoursAssetLoan, YoursAssetLoanTransferReview as Transfer, YoursKitReservationPart, YoursPickupResolution, YoursSnapshot,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { bookedNames, moveButton, moveSerial, moveTag } from './asset-move-view.js';
import { yoursCalendarDate as date } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Borrower = YoursAssetLoan['borrower'];
const detail = (borrower: Borrower, email?: string) => email || borrower.contact_id;
const person = (borrower: Borrower, email?: string) =>
  [borrower.name ?? 'Contact no longer on file', detail(borrower, email)].join(' · ');
const due = (day: string | null) => day ? 'Due ' + date(day) : 'No due date';

export function outgoingChanges(before: Pick<Transfer, 'outgoing' | 'outgoing_email'>, next: Pick<Transfer, 'outgoing' | 'outgoing_email'>) {
  const changes: string[] = [];
  const from = before.outgoing, current = next.outgoing;
  const old = person(from.borrower, before.outgoing_email), updated = person(current.borrower, next.outgoing_email);
  if (from.borrower.contact_id !== current.borrower.contact_id || old !== updated)
    changes.push(`Current borrower changed from ${old} to ${updated}.`);
  if (from.due_on !== current.due_on) changes.push(`Current loan · ${due(from.due_on)} → ${due(current.due_on)}`);
  return changes;
}

export function borrowerLine(host: HTMLElement, label: string, borrower: Borrower, email?: string) {
  const line = node(host, 'div', 'pickup-line transfer-person');
  const name = borrower.name ?? 'Contact no longer on file';
  const initials = borrower.name?.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || '?';
  node(line, 'span', 'kit-icon pickup-avatar', initials).setAttribute('aria-hidden', 'true');
  const copy = node(line, 'div', 'kit-details');
  node(copy, 'span', 'transfer-caption', label);
  node(copy, 'strong', '', name);
  if (name !== detail(borrower, email)) node(copy, 'bdi', '', detail(borrower, email));
}

export function loanEquipment(gear: HTMLElement, asset: YoursKitReservationPart) {
  const line = node(gear, 'div', 'pickup-line');
  node(line, 'span', 'kit-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 30 });
  const identity = node(line, 'div', 'kit-details');
  node(identity, 'h3', '', asset.name);
  moveSerial(identity, asset);
}

export function showTransfer(host: HTMLElement, plan: Transfer, changes: string[], actions: {
  close(): void; accept(): void; save(parts: string[]): void; retry(): void;
}) {
  const { asset, outgoing, reservation, today, issues } = plan;
  const parts = reservation.included_parts ?? [];
  const blocked = !!plan.unavailable || !!issues.length;
  const checks: HTMLInputElement[] = [];
  if (changes.length) {
    const alert = node(host, 'div', 'pickup-notice');
    alert.setAttribute('role', 'status');
    node(alert, 'strong', '', 'The transfer details changed');
    for (const change of changes) node(alert, 'p', '', change);
  }
  const grid = node(host, 'div', 'transfer-grid');
  const gear = node(grid, 'section', 'kit-panel pickup-gear');
  gear.setAttribute('aria-label', 'Equipment and reservation');
  loanEquipment(gear, asset);
  const warnings = (parent: HTMLElement, item: YoursKitReservationPart) => {
    for (const issue of issues.filter(row => row.asset_id === item.id)) {
      const span = issue.from_on ? date(issue.from_on)
        + (issue.through_on && issue.through_on !== issue.from_on ? ' – ' + date(issue.through_on) : '') : '';
      node(parent, 'p', 'pickup-notice', [issue.reason, span].filter(Boolean).join(' · '));
    }
  };
  warnings(gear, asset);
  const dates = node(gear, 'div', 'pickup-dates');
  const field = (label: string, day: string) => {
    const group = node(dates, 'div', 'kit-details');
    node(group, 'span', 'yours-muted', label);
    node(group, 'strong', '', date(day));
  };
  field('Transfer today', today);
  node(dates, 'span', 'yours-muted', '→').setAttribute('aria-hidden', 'true');
  field('Due back', reservation.due_on);
  if (parts.length) {
    const list = node(gear, 'ul', 'pickup-parts');
    for (const part of parts) {
      const item = node(list, 'li', 'kit-part');
      const label = node(item, 'div', 'kit-bar');
      node(label, 'strong', '', part.name);
      moveSerial(label, part);
      node(item, 'p', 'yours-muted', 'Booked with this item and now listed separately.');
      warnings(item, part);
      if (blocked || changes.length) continue;
      const check = node(item, 'label', 'transfer-check');
      const input = node(check, 'input', '');
      input.type = 'checkbox';
      checks.push(input);
      node(check, 'span', '', `${moveTag(part)} is going with ${moveTag(asset)}`);
    }
  }
  node(gear, 'p', 'transfer-context', blocked ? 'The current loan and reservation stay in place.'
    : 'This closes the current loan and checks out the reservation in one step.');

  const people = node(grid, 'section', 'kit-panel transfer-people');
  people.setAttribute('aria-label', 'Borrowers');
  const flow = node(people, 'div', 'transfer-flow');
  const sameName = outgoing.borrower.name && outgoing.borrower.name === reservation.borrower.name;
  const sharedEmail = plan.outgoing_email && plan.outgoing_email === reservation.borrower_email
    && outgoing.borrower.contact_id !== reservation.borrower.contact_id;
  borrowerLine(flow, 'From · ' + due(outgoing.due_on), outgoing.borrower, sharedEmail ? undefined : plan.outgoing_email);
  borrowerLine(flow, 'To · Reserved for ' + date(reservation.pickup_on), reservation.borrower, sharedEmail ? undefined : reservation.borrower_email);
  if (sameName && !blocked) node(people, 'p', 'transfer-context',
    !sharedEmail && reservation.borrower_email && plan.outgoing_email ? 'Same name. Check both email addresses before handing over the equipment.'
      : 'Same name. Check both contact records before handing over the equipment.');
  if (blocked) node(people, 'strong', 'transfer-blocked', 'Transfer unavailable');
  const buttons = node(people, 'div', 'pickup-actions');
  if (blocked) {
    moveButton(buttons, 'Back to Lending', actions.close, true);
    moveButton(buttons, 'Check again', actions.retry);
  } else {
    buttons.classList.add('pickup-ready');
    moveButton(buttons, 'Back', actions.close);
    if (changes.length) moveButton(buttons, 'Review updated transfer', actions.accept, true);
    else {
      const save = moveButton(buttons, 'Transfer ' + moveTag(asset), () => {
        if (checks.every(box => box.checked)) actions.save(parts.map(part => part.id));
      }, true);
      const update = () => { save.disabled = checks.some(box => !box.checked); };
      for (const input of checks) input.addEventListener('change', update);
      update();
    }
  }
}

export function transferReceipt(host: HTMLElement, asset: YoursKitReservationPart, result: YoursPickupResolution,
  loans: NonNullable<YoursSnapshot['asset_loans']>) {
  const box = node(host, 'section', 'kit-receipt');
  box.dataset.yoursTransferReceipt = '';
  box.setAttribute('role', 'status');
  const { current } = loans;
  const original = result.state === 'stopped' ? undefined : loans.history.find(row => row.id === result.loan_id);
  const state = original?.transfer_to ? 'transferred' : original?.outcome === 'returned' ? 'returned' : original ? 'closed' : result.state;
  const [title, copy] = {
    stopped: ['Transfer stopped', 'This request cannot transfer the loan later.'],
    current: ['Loan transferred', 'The previous loan ended and the reservation was checked out.'],
    returned: [current ? 'Lent again' : 'Already returned', 'The equipment was returned after the transfer.'],
    transferred: ['Transferred again', 'This transfer was saved. The loan was transferred again afterwards.'],
    closed: ['Loan ended', 'The transfer was saved and that loan has since ended.'],
    unavailable: ['Transfer saved', 'The original loan is no longer on file.'],
  }[state];
  node(box, 'strong', '', title);
  node(box, 'p', '', bookedNames([asset]));
  node(box, 'p', '', copy);
  if (current) {
    borrowerLine(box, 'Current borrower · ' + due(current.due_on), current.borrower, loans.current_borrower_email);
    if (current.included_parts?.length) node(box, 'p', '', 'Includes ' + bookedNames(current.included_parts));
  } else node(box, 'strong', '', 'No open loan');
}
