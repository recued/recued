import {
  assessReturnDate, type YoursKitReservationPart, type YoursReturnDateReview, type YoursReturnDateResolution,
  type YoursReturnWindow,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { moveButton, moveSerial, moveTag } from './asset-move-view.js';
import { returnDateWords, yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

const words = (day: string | null, today: string) => !day ? day === null ? 'No date' : 'Choose a date'
  : new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
    ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }),
  });
const name = (host: HTMLElement, item: YoursKitReservationPart) => {
  const line = node(host, 'div', 'kit-name');
  node(line, 'strong', '', item.name);
  moveSerial(line, item);
};
const itemFor = ({ asset, loan }: YoursReturnDateReview, w: YoursReturnWindow) =>
  loan.included_parts?.find(part => part.id === w.asset_id) ?? asset;

export function dateSummary(host: HTMLElement, current: string | null, draft: string | null, today: string, pending = false) {
  const row = node(host, 'div', 'return-comparison');
  const column = (label: string, value: string | null) => {
    const group = node(row, 'div', '');
    node(group, 'span', 'yours-muted', label);
    node(group, 'strong', '', words(value, today));
  };
  column(pending ? 'Last confirmed' : 'Current return', current);
  node(row, 'span', 'return-arrow', '→').setAttribute('aria-hidden', 'true');
  column(pending ? 'Requested' : 'Proposed return', draft);
}

function explain(review: YoursReturnDateReview, draft: string | null) {
  const { loan, today, windows } = review;
  const { conflicts, blocker, suggested, unverified } = assessReturnDate(review, draft);
  const when = (day: string | null) => words(day, today);
  const next = windows.find(w => draft && w.from_on > draft);
  if (draft === '') return { title: 'Choose a date', text: loan.due_on ? 'Enter a date or choose Remove return date.' : 'Enter a new return date.', disabled: true };
  if (draft === loan.due_on) {
    if (draft === null) return { title: 'No return date', text: 'Set a date to plan the next booking.', disabled: true, conflicts };
    if (draft < today) return { title: 'This loan is overdue', text: 'Choose a new date or record the return in Lending.', disabled: true, warning: true, conflicts };
    const limit = assessReturnDate(review, null);
    if (limit.suggested && limit.suggested > draft) return {
      title: 'Can extend to ' + when(limit.suggested), text: 'The return day counts as part of the loan.',
      suggested: limit.suggested, conflicts: windows, blocked: true,
    };
    return { title: 'Current return date', text: next ? 'The next booking or service starts ' + when(next.from_on) + '.'
      : 'Choose a day to review a change.', disabled: true, conflicts: windows };
  }
  if (unverified) return { title: 'A part is unavailable', text: 'Check the loaned parts before extending this loan.', warning: true, disabled: true };
  if (blocker) {
    const kind = blocker.kind === 'reservation' ? 'has a pickup' : 'is blocked';
    const text = draft ? `${moveTag(itemFor(review, blocker))} ${kind} on ${when(blocker.from_on)}. The return day counts as part of the loan.`
      : 'Removing the date would keep the loan open through the next booking or service.';
    return { title: suggested ? 'Return by ' + when(suggested) : 'This date conflicts', text, warning: true, conflicts, suggested, blocked: true };
  }
  if (draft === null) return { title: 'No return date', warning: true,
    text: 'The loan will stay open. New bookings will need a return date or a recorded return first.' };
  if (draft < today) return { title: 'This loan will be overdue', warning: true, conflicts,
    text: 'New bookings will be blocked until you record the return or set a current date.' };
  if (conflicts.length) return { title: 'An overlap remains', warning: true, conflicts,
    text: 'You can set this earlier return date. The loan will still overlap a block on lending.' };
  return { title: 'This date works', text: next
    ? `${moveTag(itemFor(review, next))} ${next.kind === 'reservation' ? 'has a pickup' : 'is blocked'} on ${when(next.from_on)}. This leaves it free in time.`
    : `No bookings or service conflicts through ${when(draft)}.` };
}

export function showReturnReview(panel: HTMLElement, jump: HTMLButtonElement, review: YoursReturnDateReview,
  draft: string | null, choose: (day: string | null) => void, cancel: () => void, acknowledge?: () => void) {
  const { asset, loan, today, borrower_email, unavailable_parts } = review;
  const borrower = loan.borrower.name || borrower_email || 'Contact no longer on file';
  const parts = loan.included_parts ?? [];
  const decision = explain(review, draft);
  panel.replaceChildren();
  const identity = node(panel, 'div', 'return-identity');
  node(identity, 'span', 'kit-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 23 });
  const details = node(identity, 'div', 'kit-details');
  name(details, asset);
  node(details, 'span', 'yours-muted', `On loan to ${borrower}` + (parts.length ? ` · ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}` : ''));
  if (borrower_email && borrower_email !== borrower) node(details, 'span', 'yours-muted', borrower_email);
  dateSummary(panel, loan.due_on, draft, today);
  const tone = decision.warning ? 'warning' : decision.disabled ? 'neutral' : 'clear';
  jump.dataset.tone = tone;
  jump.replaceChildren();
  const headline = node(jump, 'span', 'kit-details');
  node(headline, 'strong', '', decision.title);
  node(headline, 'span', '', `${borrower} · ${words(loan.due_on, today)} → ${words(draft, today)} · Review`);
  node(jump, 'span', 'return-arrow', '↓').setAttribute('aria-hidden', 'true');
  const notice = node(panel, 'div', 'return-notice');
  notice.dataset.tone = tone;
  const title = node(notice, 'strong', '');
  node(title, 'span', 'return-symbol').innerHTML = renderIcon(decision.warning || decision.disabled ? 'info' : 'check',
    undefined, { size: 18, decorative: true });
  node(title, 'span', '', decision.title);
  node(notice, 'p', '', decision.text);
  const conflicts = decision.conflicts ?? [];
  if (parts.length || conflicts.length) {
    const list = node(panel, 'ul', 'return-parts');
    const entry = (item: YoursKitReservationPart, description?: string) => {
      const row = node(list, 'li', '');
      name(row, item);
      if (description) node(row, 'span', 'yours-muted', description);
    };
    for (const hold of conflicts) {
      const start = yoursCalendarDate(hold.from_on);
      const dates = hold.through_on === hold.from_on ? start : `${start} – ${yoursCalendarDate(hold.through_on)}`;
      const why = hold.reason || (hold.kind === 'reservation' ? 'Reserved' : 'Lending blocked');
      entry(itemFor(review, hold), `${why} · ${dates}`);
    }
    for (const item of parts) if (!conflicts.some(w => w.asset_id === item.id))
      entry(item, unavailable_parts.includes(item.id) ? 'No longer available' : undefined);
  }
  const actions = node(panel, 'div', 'return-actions');
  if (decision.blocked) {
    const suggestion = decision.suggested;
    moveButton(actions, suggestion ? 'Use ' + words(suggestion, today) : 'Keep current date',
      () => choose(suggestion ?? loan.due_on), true);
  } else if (acknowledge && !decision.disabled) {
    moveButton(actions, 'Review updated loan', acknowledge, true);
  } else {
    const label = draft === null && loan.due_on !== null ? 'Clear return date' : draft && draft < today ? 'Save overdue date' : 'Save return date';
    const submit = node(actions, 'button', 'yours-primary', label);
    submit.type = 'submit';
    submit.disabled = !!decision.disabled;
  }
  moveButton(actions, 'Cancel', cancel);
  return !decision.blocked && !decision.disabled && !acknowledge;
}

export function dateReceipt(receipt: YoursReturnDateResolution, message: string, today?: string) {
  if (receipt.state === 'stopped' || receipt.state === 'closed') return message;
  const current = receipt.current_due_on ? returnDateWords(receipt.current_due_on, today) + '.' : 'No return date is set.';
  if (receipt.state === 'later_changed') {
    const action = receipt.requested_due_on ? 'Your change to ' + yoursCalendarDate(receipt.requested_due_on) : 'Your request to clear the date';
    return `${action} was saved. A later change is in place. ${current}`;
  }
  return receipt.current_due_on ? `${message} ${current}` : 'Return date cleared. The loan is still open.';
}
