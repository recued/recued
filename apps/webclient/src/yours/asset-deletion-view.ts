import { formatMinorAmount, type YoursDeletionReview, type YoursDeletionResolution } from '@recued/contracts';
import { borrowerLine, loanEquipment } from './asset-loan-transfer.js';
import { bookedNames, moveButton, moveTag } from './asset-move-view.js';
import { yoursCalendarDate as date, yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

const count = (n: number, label: string) => n > 0 ? `${n} ${label}${n === 1 ? '' : 's'}` : '';

function impact(host: HTMLElement, plan: YoursDeletionReview) {
  const { asset, history: h, latest_visit: visit, children, parent, reservations, loan } = plan;
  loanEquipment(host, asset);
  if (parent) node(host, 'p', 'yours-muted', `This item will be removed from ${bookedNames([parent])}.`);
  const history = [
    count(h.loans - Number(!!loan && !loan.kit), 'past loan'),
    count(h.reservations - reservations.filter(row => !row.kit).length, 'reservation record'),
    count(h.blocks - plan.blocks.length, 'past lending block'), count(h.pauses - Number(plan.paused), 'past lending pause'),
    count(h.rules, 'rule'),
    count(h.checks, 'contents check'), count(h.readings, 'reading'), count(h.visits, 'service visit'),
    count(h.appointments, 'appointment record'), count(h.repairs, 'repair hold'),
    count(h.attachments, 'file attachment'), count(h.links, 'record link'), count(h.notes, 'note'),
    count(h.bindings, 'automatic update connection'), count(plan.reminders.length, 'open reminder'),
  ].filter(Boolean);
  const hasHistory = history.length || plan.repair || plan.paused || plan.blocks.length;
  if (hasHistory) {
    const section = node(host, 'div', 'deletion-section');
    node(section, 'strong', '', 'Removed with this asset');
    if (history.length) node(section, 'p', '', history.join(' · '));
    if (visit) {
      const cost = visit.cost && formatMinorAmount(visit.cost.amount_minor, visit.cost.currency);
      node(section, 'p', 'yours-muted', ['Latest service', visit.work_performed, date(visit.serviced_on), cost].filter(Boolean).join(' · '));
    }
    for (const reminder of plan.reminders) node(section, 'p', 'yours-muted', reminder);
    if (plan.repair) node(section, 'p', '', 'Held for repair · ' + plan.repair);
    if (plan.paused) node(section, 'p', '', 'Lending paused');
    for (const block of plan.blocks)
      node(section, 'p', '', [`Blocked ${date(block.from_on)} to ${date(block.through_on)}`, block.reason].filter(Boolean).join(' · '));
    if (h.appointments) node(section, 'p', 'yours-muted', 'Any calendar events stay on your calendar.');
  }
  if (children.length) {
    const section = node(host, 'div', 'deletion-section');
    node(section, 'strong', '', 'Kept as separate assets');
    for (const child of children) {
      const row = node(section, 'div', 'kit-details');
      node(row, 'span', '', bookedNames([child]));
      if (child.contract) node(row, 'span', 'yours-muted', 'Deleting this record won’t cancel the agreement.');
      if (child.attached.length) node(row, 'span', 'yours-muted', 'Still attached here · ' + bookedNames(child.attached));
    }
  }
  if (plan.files.length) {
    const section = node(host, 'div', 'deletion-section');
    node(section, 'strong', '', 'Kept in the file library');
    for (const name of plan.files) node(section, 'span', '', name);
  }
  if (!hasHistory && !children.length && !plan.files.length && !loan && !reservations.length) {
    const details = node(host, 'div', 'deletion-section');
    node(details, 'strong', '', 'No open loans or upcoming reservations');
    node(details, 'p', 'yours-muted', 'The asset and its saved details will leave Yours.');
  }
}

interface Actions {
  close(): void;
  save(): void;
  accept(): void;
  edit(): void;
  returnLoan(): void;
  manage(reservation: string): void;
  kit(id: string): void;
}

export function showDeletion(host: HTMLElement, plan: YoursDeletionReview, changes: string[], actions: Actions) {
  const { asset, loan, reservations } = plan;
  const blocked = !!loan || !!reservations.length;
  const grid = node(host, 'div', 'transfer-grid');
  const gear = node(grid, 'div', 'kit-panel pickup-gear');
  impact(gear, plan);
  if (loan && !loan.kit) {
    const help = node(gear, 'div', 'deletion-section');
    node(help, 'strong', '', 'Check that the item is back');
    node(help, 'p', 'yours-muted', 'If it’s missing, you can review the Lost status in Edit.');
    moveButton(help, 'Edit status', actions.edit);
  }
  const side = node(grid, 'div', 'kit-panel transfer-people');
  const tag = moveTag(asset);
  if (blocked || changes.length) {
    const alert = node(side, 'div', 'pickup-notice');
    alert.setAttribute('role', 'status');
    node(alert, 'strong', '', blocked ? 'Resolve lending first' : 'The asset changed');
    for (const change of changes) node(alert, 'p', '', change);
    if (blocked) node(alert, 'p', '', loan && reservations.length ? 'This item has an open loan and ' + count(reservations.length, 'reservation') + '.'
      : loan ? 'This item is still on loan.' : 'Someone has reserved this item.');
  }
  if (loan) {
    const row = node(side, 'div', 'deletion-loan');
    const due = loan.due_on ? `Due ${date(loan.due_on)}${loan.due_on < plan.today ? ' · Overdue' : ''}` : 'No due date';
    borrowerLine(row, 'Current borrower · ' + due, loan.borrower, loan.email);
    const kit = loan.kit;
    if (kit) moveButton(row, 'Open kit · ' + bookedNames([kit]), () => actions.kit(kit.id), true);
    else moveButton(row, 'Review return', actions.returnLoan, true);
  }
  for (const booking of reservations) {
    const row = node(side, 'div', 'deletion-loan');
    borrowerLine(row, `Reserved · ${date(booking.pickup_on)} to ${date(booking.due_on)}`, booking.borrower, booking.borrower_email);
    const kit = booking.kit;
    if (kit) moveButton(row, 'Open kit · ' + bookedNames([kit]), () => actions.kit(kit.id), !loan);
    else moveButton(row, 'Manage reservation', () => actions.manage(booking.id), !loan && booking === reservations[0]);
  }
  if (blocked) return;
  if (changes.length) moveButton(side, 'Review updated asset', actions.accept, true);
  else {
    node(side, 'h3', '', 'Delete this asset?');
    node(side, 'p', '', 'Check the ' + (!asset.serial_number ? 'name' : asset.shared_serial ? 'asset ID' : 'serial number') + ' before deleting this record from Yours.');
    const end = node(side, 'div', 'deletion-end');
    node(end, 'strong', '', 'You can’t undo this in Yours.');
    moveButton(end, 'Delete ' + tag, actions.save).className = 'deletion-confirm';
  }
  moveButton(side, 'Keep ' + tag, actions.close);
}

export function deletionOutcome(host: HTMLElement, receipt: YoursDeletionResolution | undefined, id: string,
  pending: boolean, actions: { check(): void; refresh(): void; back(): void; leave(): void }) {
  const box = node(host, 'div', 'kit-receipt deletion-result');
  if (!receipt) {
    box.dataset.yoursDeletePending = '';
    node(box, 'h2', '', 'Was the asset deleted?');
    node(box, 'p', 'yours-muted', 'Asset ID · ' + id);
    node(box, 'p', '', 'Checking confirms the saved deletion or stops this request if it hasn’t arrived yet.');
    moveButton(box, 'Check deletion', actions.check, true);
    moveButton(box, 'Leave and check later', actions.leave);
    return;
  }
  box.dataset.yoursDeleteReceipt = '';
  const deleted = receipt.state === 'deleted';
  node(box, 'h2', '', deleted ? 'Asset deleted' : 'Deletion stopped');
  if (deleted) {
    node(box, 'strong', '', receipt.asset ? bookedNames([receipt.asset]) : 'Asset ID · ' + id);
    node(box, 'p', 'yours-muted', yoursDateTime(receipt.deleted_at));
  } else node(box, 'p', '', 'This request can no longer delete the asset.');
  if (pending) {
    node(box, 'p', '', 'The asset list couldn’t refresh. Your result is confirmed.');
    moveButton(box, 'Refresh assets', actions.refresh, true);
  } else if (!deleted) moveButton(box, 'Back to asset', actions.back, true);
  moveButton(box, 'View assets', actions.leave, deleted && !pending);
}
