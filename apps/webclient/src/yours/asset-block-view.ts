import type {
  YoursAssetLendingBlockReview as Review, YoursAssetLendingDates as Dates, YoursBlockBooking,
  YoursKitReservationPart, YoursLendingBlockResolution,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { bookedNames, moveButton as button, moveSerial, moveTitle as title } from './asset-move-view.js';
import { returnDateWords, yoursCalendarDate as date } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

export const lendingDatesWords = ({ from_on, through_on }: Dates): string =>
  from_on === through_on ? date(from_on) : `${date(from_on)} through ${date(through_on)}`;

const medium = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dates = ({ from_on, through_on }: Dates) => medium.formatRange(new Date(from_on), new Date(through_on));

const equipment = (host: HTMLElement, item: YoursKitReservationPart) => {
  const line = node(host, 'span', 'kit-name');
  node(line, 'strong', '', item.name);
  moveSerial(line, item);
};

export function blockFacts(host: HTMLElement, asset: YoursKitReservationPart, before: Review['before']) {
  host.replaceChildren();
  const fact = (label: string, glyph: 'asset' | 'booking' | 'task') => {
    const box = node(host, 'div', 'move-fact');
    node(box, 'span', 'kit-icon').innerHTML = renderIcon(glyph, undefined, { decorative: true, size: 20 });
    const body = node(box, 'div', 'kit-details');
    node(body, 'span', 'yours-muted', label);
    return body;
  };
  equipment(fact('Equipment', 'asset'), asset);
  node(fact('Current block', 'booking'), 'strong', '', before ? dates(before) : 'New block');
  if (before) node(fact('Current reason', 'task'), 'strong', '', before.reason || 'None given');
}

const dayMs = 86_400_000;
const day = (value: string) => Date.parse(value + 'T00:00:00Z') / dayMs;
const iso = (value: number) => new Date(value * dayMs).toISOString().slice(0, 10);
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const labels = { release: 'Reopens', add: 'Newly blocked', kept: 'Still blocked', other: 'Other block' };

// Partition at block boundaries. A multi-year block must cost no more than a short one.
function spans({ today, before, after, other_blocks }: Review) {
  const events = new Map<number, number>();
  const mark = (n: number, delta: number) => events.set(n, (events.get(n) ?? 0) + delta);
  const add = (range: Dates | undefined, weight: number) => {
    if (!range || range.through_on < today) return;
    mark(day(range.from_on < today ? today : range.from_on), weight);
    mark(day(range.through_on) + 1, -weight);
  };
  add(before, 1);
  add(after, 2);
  for (const row of other_blocks) add(row, 4);
  const intervals: Array<{ first: number; last: number; kind: keyof typeof labels }> = [];
  const points = [...events.keys()].sort((a, b) => a - b);
  let count = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const first = points[i], last = points[i + 1] - 1;
    count += events.get(first)!;
    const kind = count >= 4 ? 'other' : count === 3 ? 'kept' : count === 2 ? 'add' : count === 1 ? 'release' : undefined;
    if (!kind) continue;
    const previous = intervals.at(-1);
    if (previous?.kind === kind && previous.last + 1 === first) previous.last = last;
    else intervals.push({ first, last, kind });
  }
  return intervals;
}

export function drawCalendar(host: HTMLElement, review: Review) {
  host.replaceChildren();
  const ranges = spans(review);
  if (!ranges.length) return;
  const start = ranges[0].first, end = ranges[ranges.length - 1].last;
  let offset = Math.max(day(review.today), start - 2);
  const bar = node(host, 'div', 'kit-bar');
  const caption = node(bar, 'strong', '');
  const tools = node(bar, 'div', 'block-tools');
  const grid = node(host, 'div', 'block-days');
  grid.setAttribute('role', 'list');
  grid.setAttribute('aria-label', 'Daily lending changes');
  const draw = () => {
    grid.replaceChildren();
    const last = Math.min(offset + 13, day('9999-12-31'));
    caption.textContent = new Date(offset * dayMs).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric' });
    if (iso(offset).slice(0, 7) !== iso(last).slice(0, 7)) caption.textContent = `${date(iso(offset))} – ${date(iso(last))}`;
    for (let n = offset; n <= last; n++) {
      const kind = ranges.find(row => n >= row.first && n <= row.last)?.kind;
      const cell = node(grid, 'div', 'block-day ' + (kind ?? ''));
      cell.setAttribute('role', 'listitem');
      cell.setAttribute('aria-label', `${date(iso(n))} · ${kind ? labels[kind] : 'Outside this change'}`);
      node(cell, 'small', '', weekday.format(n * dayMs));
      node(cell, 'span', '', String(new Date(n * dayMs).getUTCDate()));
    }
    previous.disabled = offset <= start;
    next.disabled = last >= end;
    tools.hidden = previous.disabled && next.disabled;
  };
  const previous = button(tools, 'Earlier', () => {
    const prior = ranges.filter(row => row.first < offset).at(-1);
    if (prior) offset = Math.max(day(review.today), Math.min(offset - 1, prior.last) - 13);
    draw();
  });
  const next = button(tools, 'Later', () => {
    const following = ranges.find(row => row.last >= offset + 14);
    if (following) offset = Math.max(offset + 14, following.first);
    draw();
  });
  draw();
  const key = node(host, 'div', 'block-key');
  for (const { first, last, kind } of ranges) {
    const label = node(key, 'span', '');
    node(label, 'i', kind).setAttribute('aria-hidden', 'true');
    const format = (d: number) => iso(d).slice(0, 4) === review.today.slice(0, 4) ? shortDate.format(d * dayMs) : date(iso(d));
    const range = first === last ? format(first) : `${format(first)} – ${format(last)}`;
    node(label, 'span', '', `${labels[kind]} · ${range}`);
  }
  for (const block of review.other_blocks) node(host, 'p', 'block-other', `${block.reason || 'Other block'} · ${lendingDatesWords(block)}`);
}

export function blockChanges(host: HTMLElement, review: Review) {
  host.replaceChildren();
  title(host, 'What changes', 'task');
  const row = (label: string, range: Review['after']) => {
    const line = node(host, 'div', 'move-change');
    node(line, 'span', 'yours-muted', label);
    const box = node(line, 'div', 'kit-details');
    node(box, 'strong', '', range ? dates(range) : 'No block');
    if (range) node(box, 'span', 'yours-muted', range.reason || 'No reason given');
  };
  row('Before', review.before);
  row('After', review.after);
  drawCalendar(node(host, 'div', 'block-calendar'), review);
}

function pickup(booking: YoursBlockBooking, today: string, done: boolean) {
  if (booking.after_issue) return done ? 'Blocked' : booking.before_issue ? 'Still blocked' : 'Newly blocked';
  if (booking.pickup_on <= today) return 'Can check out';
  return booking.before_issue && !done ? 'Conflict removed' : 'No conflict';
}

export function blockBookings(host: HTMLElement, review: Review, visit?: (id: string) => void) {
  const { reservations, today, loan } = review;
  const done = !!visit;
  const highlights: string[] = [];
  const entry = (borrower: string, label: string, blocked: boolean, asset: YoursKitReservationPart, span: string) => {
    const card = node(host, 'div', 'block-entry');
    const line = node(card, 'div', 'kit-bar');
    const person = node(line, 'span', 'block-person');
    const initials = borrower.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
    node(person, 'span', 'kit-icon move-avatar', initials).setAttribute('aria-hidden', 'true');
    node(person, 'strong', '', borrower);
    const tag = node(line, 'span', 'move-state' + (blocked ? ' block-wait' : ''));
    tag.innerHTML = renderIcon(blocked ? 'info' : 'check', undefined, { decorative: true, size: 16 });
    node(tag, 'span', '', label);
    equipment(card, asset);
    node(card, 'span', 'yours-muted', span);
    highlights.push(`${borrower} · ${label}`);
    return card;
  };
  const link = (card: HTMLElement, item: YoursKitReservationPart) => {
    const a = node(card, 'a', 'block-link', `View ${bookedNames([item])}`);
    a.href = `#yours/asset/${encodeURIComponent(item.id)}`;
  };
  if (loan) {
    const status = loan.other_block ? 'Other block remains' : loan.overlaps_after ? 'Loan overlaps'
      : loan.overlaps_before && !done ? 'Overlap removed' : 'Loan unchanged';
    const card = entry(loan.borrower.name || 'Current borrower', status, !!loan.other_block || loan.overlaps_after, loan.asset,
      loan.due_on ? returnDateWords(loan.due_on, today) : 'No return date set');
    if (loan.other_block) node(card, 'p', '', `${loan.other_block.reason || 'Another block'} · ${dates(loan.other_block)}`);
    node(card, 'p', '', loan.other_block || loan.overlaps_after
      ? 'The loan stays open. Check the return plan before service.' : 'The return date stays unchanged.');
    if (done && loan.asset.id !== review.asset.id) link(card, loan.asset);
  }
  for (const booking of reservations) {
    const card = entry(booking.borrower.name ?? 'Former contact', pickup(booking, today, done), !!booking.after_issue, booking.asset,
      dates({ from_on: booking.pickup_on, through_on: booking.due_on }));
    if (booking.asset.id !== review.asset.id) node(card, 'span', 'yours-muted', `Includes ${bookedNames([review.asset])}`);
    if (booking.after_block) node(card, 'p', '', [`Blocked ${dates(booking.after_block)}`, booking.after_block.reason].filter(Boolean).join(' · '));
    else if (booking.after_issue) node(card, 'p', '', booking.after_issue);
    else if (booking.before_issue && !done) node(card, 'p', '', 'This change removes the pickup conflict.');
    if (visit) {
      if (booking.asset.id !== review.asset.id) link(card, booking.asset);
      else button(card, 'View reservation', () => visit(booking.id));
    }
  }
  if (!highlights.length) node(host, 'p', 'yours-muted', 'No loans or reservations overlap the affected days.');
  return highlights.slice(0, 2).concat(highlights.length > 2 ? [`+ ${highlights.length - 2} more`] : []);
}

export function blockReceipt(host: HTMLElement, result: YoursLendingBlockResolution, visit: (id: string) => void) {
  const receipt = node(host, 'div', 'kit-receipt');
  receipt.dataset.yoursBlockReceipt = '';
  receipt.tabIndex = -1;
  const heading = {
    created: 'Lending dates blocked', updated: 'Blocked dates updated', cleared: 'Block cleared',
    later_changed: 'Block changed after saving', later_cleared: 'Block cleared after saving',
    stopped: 'Request stopped', ended: 'Blocked dates have passed',
  }[result.state];
  node(receipt, 'strong', '', heading);
  if (result.state === 'stopped') {
    node(receipt, 'p', '', 'This request can no longer change lending dates. You can start again.');
    return;
  }
  const { review } = result;
  if (review.after) node(receipt, 'p', '', [dates(review.after), review.after.reason].filter(Boolean).join(' · '));
  else if (result.state === 'later_cleared') node(receipt, 'p', '', 'The original save went through. A later change cleared that block.');
  if (review.loan || review.reservations.length) {
    node(receipt, 'span', 'yours-muted', 'Bookings at confirmation');
    blockBookings(receipt, review, visit);
  }
}
