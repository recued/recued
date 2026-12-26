import type { Asset, YoursAssetLoan, YoursRepairReview as Review } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { openFilePreview } from '../files/file-preview.js';
import { bookedNames, moveButton, moveSerial, moveTag } from './asset-move-view.js';
import { pickupContact } from './asset-pickup-view.js';
import type { RepairPhotoPicker } from './asset-repair-hold.js';
import { yoursCalendarDate as date } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Choice = 'return' | 'keep';
type Origin = { asset: Asset; loan?: YoursAssetLoan };
const owner = (loan: NonNullable<Review['loan']>) => [loan.borrower.name ?? 'Contact no longer on file',
  loan.email ?? loan.borrower.contact_id].filter(Boolean).join(' · ');

export function repairChanges(before: Origin | Review, next: Review) {
  const messages: string[] = [];
  const a = before.asset, b = next.asset;
  if (a.name !== b.name || a.serial_number !== b.serial_number || ('revision' in before && moveTag(a) !== moveTag(b))) messages.push(`${bookedNames([a])} changed to ${bookedNames([b])}. Check the label before continuing.`);
  if (before.loan?.id !== next.loan?.id && ('revision' in before || before.loan || next.loan?.can_return)) messages.push('The loan changed. Check who has the equipment.');
  if ('revision' in before && before.revision !== next.revision) {
    if (before.loan && next.loan && before.loan.id === next.loan.id && owner(before.loan) !== owner(next.loan))
      messages.push(`The borrower changed from ${owner(before.loan)} to ${owner(next.loan)}.`);
    const added = next.bookings.filter(item => !before.bookings.some(old => old.reservation.id === item.reservation.id));
    for (const { reservation: r } of added) messages.push(`New reservation · ${r.borrower.name ?? pickupContact(r)} · ${date(r.pickup_on)} to ${date(r.due_on)}`);
    if (!added.length && JSON.stringify(before.bookings) !== JSON.stringify(next.bookings))
      messages.push('Review the updated reservations and pickup conflicts.');
    if (!messages.length) messages.push('The equipment, loan or lending dates changed. Check the current details.');
  }
  return messages;
}

function bookingDates(host: HTMLElement, start: string, end: string) {
  const dates = node(host, 'span', 'repair-dates');
  const from = new Date(`${start}T12:00:00`), to = new Date(`${end}T12:00:00`);
  if (start.slice(0, 7) !== end.slice(0, 7)) {
    dates.classList.add('repair-range');
    dates.textContent = `${date(start)} – ${date(end)}`;
    return;
  }
  node(dates, 'span', '', from.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }));
  const day = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric' });
  node(dates, 'strong', '', start === end ? day(from) : `${day(from)}–${day(to)}`);
}

export function repairBookings(host: HTMLElement, plan: Review, clearing: boolean, saved = false) {
  const { bookings } = plan;
  const main = node(host, 'section', 'repair-bookings');
  main.setAttribute('aria-label', 'Affected reservations');
  const title = node(main, 'h3', 'repair-title');
  node(title, 'span', '').innerHTML = renderIcon('booking', undefined, { decorative: true, size: 22 });
  node(title, 'span', '', bookings.length === 1 ? '1 reservation' : `${bookings.length} reservations`);
  if (!bookings.length) {
    node(main, 'p', 'yours-muted', clearing ? 'No upcoming reservations.'
      : 'No upcoming reservations. New loans and bookings pause until a recheck.');
    return;
  }
  const first = bookings[0]!.asset;
  const shared = bookings.every(row => row.asset.id === first.id) ? first : undefined;
  if (shared && shared.id !== plan.asset.id) node(title, 'span', 'yours-muted', bookedNames([shared]));
  const list = node(main, 'ul', 'repair-list');
  let blocked = 0;
  for (const { reservation: r, asset, remaining } of bookings) {
    const item = node(list, 'li', 'repair-row');
    bookingDates(item, r.pickup_on, r.due_on);
    const details = node(item, 'div', 'kit-details');
    const row = node(details, 'div', 'kit-bar');
    node(row, 'strong', '', r.borrower.name ?? 'Contact no longer on file');
    if (clearing) node(row, 'span', remaining.length ? 'repair-badge repair-warn' : 'repair-badge',
      remaining.length ? 'Blocked' : saved ? 'Clear' : 'Would clear');
    if (r.borrower.name && pickupContact(r) !== r.borrower.name) node(details, 'span', 'yours-muted', pickupContact(r));
    if (!shared && asset.id !== plan.asset.id) node(details, 'span', 'yours-muted', bookedNames([asset]));
    if (remaining.length) blocked++;
    for (const issue of remaining) {
      const part = r.included_parts?.find(p => p.id === issue.asset_id) ?? asset;
      const dates = issue.from_on && issue.through_on ? date(issue.from_on)
        + (issue.from_on === issue.through_on ? '' : ' – ' + date(issue.through_on)) : '';
      node(item, 'p', 'repair-conflict', [bookedNames([part]), issue.reason, dates].filter(Boolean).join(' · '));
    }
  }
  if (!saved) node(main, 'p', 'repair-tip', !clearing ? 'Bookings stay in place. Pickup is blocked until a recheck.'
    : blocked ? 'Clearing this hold leaves other pickup conflicts in place.' : 'No other pickup conflicts found.');
}

export function repairDetails(host: HTMLElement, plan: Review, input: HTMLElement, options: {
  files?: RepairPhotoPicker; signal: AbortSignal; selected?: Choice; choose(value: Choice): void;
}) {
  const { asset, loan, hold, parent } = plan;
  const section = node(host, 'section', 'kit-panel repair-details');
  const head = node(section, 'div', 'repair-identity');
  node(head, 'span', 'kit-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 30 });
  const identity = node(head, 'div', 'kit-details');
  node(identity, 'h3', '', asset.name);
  const meta = node(identity, 'div', 'kit-name');
  moveSerial(meta, asset);
  if (parent) node(meta, 'span', 'yours-muted', bookedNames([parent]));
  if (hold) {
    const original = node(section, 'section', 'repair-original');
    node(original, 'strong', '', 'Original report');
    node(original, 'span', 'yours-muted', new Date(hold.reported_at).toLocaleDateString(undefined, { dateStyle: 'medium' }));
    node(original, 'p', 'kit-note', hold.description);
    const photo = hold.photo, files = options.files;
    if (photo && files) moveButton(original, `Open damage photo · ${photo.filename}`, () => {
      void openFilePreview(host.ownerDocument, { record_id: photo.file_id, filename: photo.filename }, files, options.signal);
    });
    else if (photo) node(original, 'span', 'yours-muted', photo.filename);
  }
  if (loan) {
    const ask = loan.can_return && !hold;
    const box = node(section, 'fieldset', 'repair-loan');
    node(box, 'legend', '', ask ? 'Where is the equipment?' : 'Current loan');
    node(box, 'p', 'yours-muted', `${owner(loan)} · ${loan.due_on ? 'Due ' + date(loan.due_on) : 'No return date'}`);
    if (ask) {
      for (const mode of ['return', 'keep'] as const) {
        const label = node(box, 'label', 'repair-option');
        const pick = node(label, 'input', '');
        pick.type = 'radio'; pick.name = 'repair-return'; pick.value = mode;
        pick.checked = mode === options.selected;
        pick.addEventListener('change', () => { if (pick.checked) options.choose(mode); });
        const words = node(label, 'span', '');
        node(words, 'strong', '', mode === 'return' ? 'Back with me' : 'Still with the borrower');
        node(words, 'span', 'yours-muted', mode === 'return' ? 'Record the return and pause lending.' : 'Leave the loan open and pause lending.');
      }
    } else node(box, 'p', '', `The loan for ${bookedNames([loan.asset])} stays open.`);
  }
  section.append(input);
}
