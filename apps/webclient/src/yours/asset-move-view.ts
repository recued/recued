import type {
  YoursAssetLendingAvailability, YoursAssetReservation, YoursKitReservationPart as Item, YoursMoveDestination,
  YoursReservationMoveResolution, YoursReservationMoveReview,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Named = Pick<Item, 'id' | 'name' | 'serial_number' | 'shared_serial'>;
/** What stands on the thing itself: its serial number. Its record's ID is on no label, so a thing without a number shows
 *  none. Two records that carry one number are told apart by the ID, since nothing else differs. */
const serial = (item: Named) => !item.serial_number ? '' : item.shared_serial ? `${item.serial_number} · ${item.id}` : item.serial_number;
/** What a button or a sentence calls one thing: its serial number, or its name. */
export const moveTag = (item: Named) => serial(item) || item.name;
/** The number under a name, where there is one. */
export const moveSerial = (host: HTMLElement, item: Named) => { if (serial(item)) node(host, 'code', '', serial(item)); };
const label = (item: Named) => [item.name, serial(item)].filter(Boolean).join(' · ');
const listed = (names: string[]) => [...new Set(names)].map((name) => {
  const alike = names.filter((other) => other === name).length;
  return alike > 1 ? `${alike} × ${name}` : name;
}).join(', ');
export const bookedNames = (items: Named[]) => listed(items.map(label));
const bookedTags = (items: Named[]) => listed(items.map(moveTag));
const dates = (booking: YoursAssetReservation) => `${yoursCalendarDate(booking.pickup_on)} to ${yoursCalendarDate(booking.due_on)}`;
const borrower = (booking: YoursAssetReservation) => booking.borrower.name ?? 'Contact no longer on file';

export const moveButton = (host: HTMLElement, text: string, run: () => void, primary = false) => {
  const button = node(host, 'button', primary ? 'yours-primary' : 'yours-quiet', text);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
};

const icon = (host: HTMLElement, name: 'asset' | 'booking' | 'task', className = 'move-icon') => {
  node(host, 'span', className).innerHTML = renderIcon(name, undefined, { decorative: true, size: 20 });
};
export const moveTitle = (host: HTMLElement, text: string, glyph: 'task' | 'asset' = 'asset') => {
  const heading = node(host, 'h3', 'move-title');
  icon(heading, glyph);
  node(heading, 'span', '', text);
};

const equipment = (host: HTMLElement, item: Item) => {
  const line = node(host, 'span', 'kit-name');
  node(line, 'strong', '', item.name);
  moveSerial(line, item);
};

export const moveSummary = (host: HTMLElement, { source, reservation }: YoursReservationMoveReview) => {
  const entry = (title: string, glyph?: 'booking' | 'asset') => {
    const box = node(host, 'div', 'move-fact');
    if (glyph) icon(box, glyph, 'kit-icon');
    else node(box, 'span', 'kit-icon move-avatar', reservation.borrower.name?.split(/\s+/u)
      .slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || '?').setAttribute('aria-hidden', 'true');
    const body = node(box, 'div', 'kit-details');
    node(body, 'span', 'yours-muted', title);
    return body;
  };
  host.replaceChildren();
  node(entry('Reserved for'), 'strong', '', borrower(reservation));
  node(entry('Pickup and return', 'booking'), 'strong', '', dates(reservation));
  equipment(entry('Current reservation', 'asset'), source);
};

const availability = (value: YoursAssetLendingAvailability) => value.status === 'available' ? 'Available'
  : value.status === 'due_back' ? `Due back ${yoursCalendarDate(value.due_on)} before pickup` : value.reason;

const radio = (parent: HTMLElement, group: string, value: string, disabled: boolean, select: () => void) => {
  const card = node(parent, 'label', 'move-option');
  const control = node(card, 'input', '');
  control.type = 'radio';
  control.name = group;
  control.value = value;
  control.disabled = disabled;
  control.addEventListener('change', () => { if (control.checked) select(); });
  return { body: node(card, 'span', 'kit-details'), control };
};

const replaceIssue = (choice: YoursMoveDestination) => {
  if (!choice.parts.length) return 'This asset has no current parts to reserve.';
  const unavailable = choice.parts.find(part => part.availability.status === 'blocked');
  if (unavailable) return `${label(unavailable)} — ${availability(unavailable.availability)}`;
};

export function moveOption(host: HTMLElement, choice: YoursMoveDestination, keepIssue: string | undefined, select: () => void) {
  const { asset, parts, availability: state } = choice;
  const issue = state.status === 'blocked' ? state.reason : keepIssue && replaceIssue(choice);
  const { body, control } = radio(host, 'destination', asset.id, !!issue, select);
  const bar = node(body, 'span', 'kit-bar');
  equipment(bar, asset);
  node(bar, 'span', 'move-state', issue ? 'Unavailable' : availability(state));
  if (issue) node(body, 'span', 'move-reason', issue);
  for (const part of parts) {
    const detail = part.availability.status === 'available' ? '' : ` · ${availability(part.availability)}`;
    node(body, 'span', 'yours-muted', label(part) + detail);
  }
  return control;
}

export function moveDecision(host: HTMLElement, review: YoursReservationMoveReview, choice: YoursMoveDestination | undefined,
  action: string | undefined, select: (value: 'keep' | 'replace') => void) {
  const booked = review.reservation.included_parts;
  moveTitle(host, booked?.length ? 'Which parts go with the booking?' : 'Move this reservation', 'task');
  if (booked?.length) {
    const current = node(host, 'div', 'kit-details');
    node(current, 'span', 'yours-muted', 'Booked parts');
    for (const part of booked) equipment(current, part);
  }
  if (choice) {
    const next = node(host, 'div', 'kit-details');
    node(next, 'span', 'yours-muted', 'Move to');
    equipment(next, choice.asset);
    if (booked?.length) {
      const group = node(host, 'div', 'move-list');
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', 'Parts to reserve');
      const option = (value: 'keep' | 'replace', heading: string, explanation: string, issue?: string) => {
        const { body, control } = radio(group, 'allocation', value, !!issue, () => select(value));
        control.checked = value === action;
        node(body, 'strong', '', heading);
        node(body, 'span', issue ? 'move-reason' : 'yours-muted', issue || explanation);
      };
      option('keep', 'Keep booked parts', `Take ${bookedTags(booked)} with ${moveTag(choice.asset)}.`, review.keep_issue);
      option('replace', 'Use destination parts', `Reserve ${bookedNames(choice.parts)} in place of ${bookedTags(booked)}.`, replaceIssue(choice));
    } else {
      node(host, 'p', 'yours-muted', 'Only the selected item will be reserved. The borrower and dates stay the same.');
    }
  } else node(host, 'p', 'yours-muted', 'Choose an available destination to continue.');
  if (review.source_issue || (!choice && review.keep_issue)) {
    const note = node(host, 'div', 'kit-impact');
    if (review.source_issue) node(note, 'span', '', `${moveTag(review.source)} · ${review.source_issue}`);
    if (!choice && review.keep_issue) node(note, 'span', '', review.keep_issue);
  }
}

export function moveChanges(main: HTMLElement, side: HTMLElement, review: YoursReservationMoveReview,
  choice: YoursMoveDestination, replace: boolean) {
  const booked = review.reservation.included_parts ?? [];
  const selected = replace ? choice.parts : booked;
  const row = (host: HTMLElement, title: string, items: Item[]) => {
    if (!items.length) return;
    const line = node(host, 'div', 'move-change');
    node(line, 'span', 'yours-muted', title);
    const list = node(line, 'div', 'kit-details');
    for (const item of items) equipment(list, item);
  };
  moveTitle(main, 'Equipment changes');
  row(main, 'Currently', [review.source, ...booked]);
  row(main, 'Newly reserved', [choice.asset, ...(replace ? selected : [])]);
  row(main, 'Kept', replace ? [] : booked);
  row(main, 'Released', [review.source, ...(replace ? booked : [])]);
  const note = node(main, 'div', 'kit-impact');
  node(note, 'strong', '', 'Same borrower and dates');
  node(note, 'p', '', 'This updates the existing reservation. Any repair holds stay in place.');
  if (review.source_issue) node(note, 'p', '', `${moveTag(review.source)} · ${review.source_issue}`);
  if (review.keep_issue) node(note, 'p', '', review.keep_issue);
  moveTitle(side, 'Pickup list', 'task');
  row(side, 'Asset', [choice.asset]);
  row(side, 'Parts', selected);
  const summary = node(side, 'div', 'kit-impact');
  node(summary, 'strong', '', replace ? 'Use destination parts' : booked.length ? 'Keep booked parts' : 'Single item');
  node(summary, 'p', '', `Reserve ${bookedTags([choice.asset, ...selected])} for ${borrower(review.reservation)}.`);
  if (choice.availability.status === 'due_back') node(summary, 'p', '', availability(choice.availability));
}

export function moveReceipt(host: HTMLElement, outcome: YoursReservationMoveResolution) {
  const receipt = node(host, 'div', 'kit-receipt');
  receipt.dataset.yoursMoveReceipt = '';
  receipt.tabIndex = -1;
  if (outcome.state === 'stopped') {
    node(receipt, 'strong', '', 'Move request stopped');
    node(receipt, 'p', '', 'This request can no longer move the reservation. You can start again.');
    return;
  }
  if (outcome.state === 'unavailable') {
    node(receipt, 'strong', '', 'The move was saved');
    node(receipt, 'p', '', 'The current booking is no longer available.');
    return;
  }
  const { reservation, asset, destination, state } = outcome;
  const changed = reservation.revision !== outcome.moved_revision;
  const title = state === 'cancelled' ? 'Reservation cancelled after the move'
    : state === 'checked_out' ? 'Already checked out'
    : asset.id !== destination.id ? 'Reservation moved again'
    : changed ? 'Reservation updated after the move' : 'Reservation moved';
  node(receipt, 'strong', '', title);
  if (changed) node(receipt, 'p', 'yours-muted', `The earlier move was to ${label(destination)}.`);
  node(receipt, 'p', '', `${borrower(reservation)} · ${dates(reservation)}`);
  node(receipt, 'span', 'yours-muted', state === 'cancelled' ? 'Cancelled booking' : state === 'checked_out' ? 'Checked out' : 'Current reservation');
  equipment(receipt, asset);
  for (const part of reservation.included_parts ?? []) equipment(receipt, part);
  const link = node(receipt, 'a', '', `View ${label(asset)}`);
  link.href = `#yours/asset/${encodeURIComponent(asset.id)}`;
}
