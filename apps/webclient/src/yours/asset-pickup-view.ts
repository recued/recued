import type { YoursAssetReservation, YoursKitReservationPart as Item, YoursPickupReview } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { bookedNames, moveButton, moveSerial, moveTag } from './asset-move-view.js';
import { yoursCalendarDate as date } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Selection = { asset: Item; reservation: YoursAssetReservation };
export const pickupContact = (r: YoursAssetReservation) =>
  r.borrower.name ? r.borrower_email || r.borrower.contact_id : 'Contact no longer on file';

export function pickupChanges(before: Selection, next: Selection): string[] {
  const changes: string[] = [];
  const a = before.reservation, b = next.reservation;
  if (a.borrower.contact_id !== b.borrower.contact_id || a.borrower.name !== b.borrower.name || pickupContact(a) !== pickupContact(b)) {
    const person = (r: YoursAssetReservation) => [r.borrower.name, pickupContact(r)].filter(Boolean).join(' · ');
    changes.push(`Borrower changed from ${person(a)} to ${person(b)}.`);
  }
  if (a.pickup_on !== b.pickup_on || a.due_on !== b.due_on)
    changes.push(`The previous booking was ${date(a.pickup_on)} to ${date(a.due_on)}.`);
  const old = [before.asset, ...a.included_parts ?? []];
  const items = [next.asset, ...b.included_parts ?? []];
  for (const item of old) {
    const current = items.find(i => i.id === item.id && i.created_at === item.created_at);
    if (!current) changes.push(`No longer included · ${bookedNames([item])}`);
    else if (item.name === current.name && item.serial_number && current.serial_number && moveTag(item) !== moveTag(current))
      changes.push(`${item.name} · ${moveTag(item)} → ${moveTag(current)}`);
    else if (bookedNames([item]) !== bookedNames([current])) changes.push(`${bookedNames([item])} → ${bookedNames([current])}`);
  }
  for (const item of items) if (!old.some(i => i.id === item.id && i.created_at === item.created_at))
    changes.push(`Now included · ${bookedNames([item])}`);
  if (!changes.length && a.revision !== b.revision) changes.push('The reservation was revised.');
  return changes;
}

function showBorrower(host: HTMLElement, { reservation: r, today }: YoursPickupReview) {
  const panel = node(host, 'section', 'kit-panel pickup-person');
  panel.setAttribute('aria-label', 'Borrower and dates');
  const person = node(panel, 'div', 'pickup-line');
  const name = r.borrower.name || 'Contact no longer on file';
  node(person, 'span', 'kit-icon pickup-avatar', name.split(/\s+/u).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toUpperCase()).setAttribute('aria-hidden', 'true');
  const details = node(person, 'div', 'kit-details');
  node(details, 'h3', '', name);
  if (pickupContact(r) !== name) node(details, 'span', 'yours-muted', pickupContact(r));
  const dates = node(panel, 'div', 'pickup-dates');
  const field = (title: string, day: string) => {
    const group = node(dates, 'div', 'kit-details');
    node(group, 'span', 'yours-muted', title);
    node(group, 'strong', '', date(day));
  };
  field('Pickup', r.pickup_on);
  node(dates, 'span', 'yours-muted', '→').setAttribute('aria-hidden', 'true');
  field('Due back', r.due_on);
  if (today > r.pickup_on && today <= r.due_on)
    node(panel, 'span', 'yours-muted', 'Picking up today, ' + date(today) + '. The return date stays the same.');
}

function showEquipment(host: HTMLElement, plan: YoursPickupReview, matchable: boolean, ready: (complete: boolean) => void) {
  const { asset, reservation, detached, staying } = plan;
  const parts = reservation.included_parts ?? [];
  const panel = node(host, 'section', 'kit-panel pickup-gear');
  const bar = node(panel, 'div', 'kit-bar');
  node(bar, 'h3', '', 'Reserved equipment');
  node(bar, 'span', 'pickup-count', !parts.length ? '1 item' : `${parts.length + 1} items`);
  const identity = node(panel, 'div', 'pickup-line');
  node(identity, 'span', 'kit-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 30 });
  const main = node(identity, 'div', 'kit-details');
  node(main, 'strong', '', asset.name);
  moveSerial(main, asset);
  if (parts.length) {
    const tools = node(panel, 'div', 'kit-bar pickup-tools');
    const heading = node(tools, 'strong', '', 'Included parts');
    heading.setAttribute('aria-live', 'polite');
    const list = node(panel, 'ul', 'pickup-parts');
    const checks: HTMLInputElement[] = [];
    let matching = false;
    const progress = () => {
      const count = checks.filter(input => input.checked).length;
      heading.textContent = matching ? `${count} of ${parts.length} matched` : 'Included parts';
      ready(!matching || count === parts.length);
    };
    if (matchable) {
      const toggle = moveButton(tools, 'Match labels', () => {
        matching = !matching;
        toggle.textContent = matching ? 'Stop matching' : 'Match labels';
        for (const input of checks) { input.checked = false; input.hidden = !matching; }
        progress();
      });
    }
    for (const part of parts) {
      const li = node(list, 'li', '');
      const line = node(li, matchable ? 'label' : 'div', 'pickup-part');
      const item = node(line, 'span', 'kit-bar');
      node(item, 'strong', '', part.name);
      moveSerial(item, part);
      if (matchable) {
        const input = node(line, 'input', '');
        input.type = 'checkbox';
        input.hidden = true;
        input.setAttribute('aria-label', bookedNames([part]));
        input.addEventListener('change', progress);
        checks.push(input);
      }
      if (detached.includes(part.id))
        node(li, 'p', 'pickup-note', 'This part is no longer in the kit. It is still on this reservation.');
    }
  }
  if (staying.length) node(panel, 'p', 'yours-muted',
    (parts.length ? 'These parts stay here' : 'Only the main item is reserved. Staying here') + ' · ' + bookedNames(staying));
}

function showIssues(host: HTMLElement, { issues, asset, reservation }: YoursPickupReview) {
  const box = node(host, 'div', 'pickup-notice');
  node(box, 'strong', '', 'Pickup unavailable');
  const list = node(box, 'ul', 'kit-findings');
  for (const issue of issues) {
    const item = reservation.included_parts?.find(p => p.id === issue.asset_id) ?? asset;
    const span = issue.from_on && issue.through_on ? date(issue.from_on)
      + (issue.from_on === issue.through_on ? '' : ' – ' + date(issue.through_on)) : '';
    node(list, 'li', '', [bookedNames([item]), span, issue.reason].filter(Boolean).join(' · '));
  }
}

export function showPickup(host: HTMLElement, plan: YoursPickupReview, changes: string[], actions: {
  close(): void; accept(): void; save(): void; retry(): void;
}) {
  const blocked = plan.issues.length > 0;
  if (changes.length) {
    const notice = node(host, 'div', 'pickup-notice');
    node(notice, 'strong', '', 'The pickup changed');
    for (const change of changes) node(notice, 'p', '', change);
  }
  if (blocked) showIssues(host, plan);
  const grid = node(host, 'div', 'pickup-grid');
  showBorrower(grid, plan);
  const confirm = node(grid, 'div', 'kit-panel pickup-decision');
  const title = node(confirm, 'strong', '');
  const copy = node(confirm, 'p', 'yours-muted');
  const buttons = node(confirm, 'div', 'pickup-actions');
  let checkout: HTMLButtonElement | undefined;
  const ready = (complete: boolean) => {
    if (!checkout) return;
    checkout.disabled = !complete;
    title.className = complete ? 'pickup-ok' : '';
    title.replaceChildren();
    if (complete) node(title, 'span', '').innerHTML = renderIcon('check', undefined, { decorative: true, size: 18 });
    node(title, 'span', '', complete ? 'Ready for pickup' : 'Match the remaining labels');
    copy.textContent = complete ? 'Checkout starts the loan today.'
      : 'Check each booked part as you find it. Matching labels leaves the booking unchanged.';
  };
  if (blocked) {
    title.textContent = 'Checkout is blocked';
    copy.textContent = 'Return to Lending to review the reservation or check availability again.';
    moveButton(buttons, 'Back to Lending', actions.close, true);
    moveButton(buttons, 'Check again', actions.retry);
  } else if (changes.length) {
    title.textContent = 'Review the updated details';
    copy.textContent = 'Nothing has been checked out.';
    moveButton(buttons, 'Review updated pickup', actions.accept, true);
    moveButton(buttons, 'Back to Lending', actions.close);
  } else {
    buttons.classList.add('pickup-ready');
    moveButton(buttons, 'Back', actions.close);
    checkout = moveButton(buttons, plan.reservation.included_parts?.length ? 'Check out kit' : 'Check out item', actions.save, true);
    ready(true);
  }
  // Keep the part checkboxes ahead of checkout in keyboard order.
  showEquipment(grid, plan, !!checkout, ready);
  grid.append(confirm);
}
