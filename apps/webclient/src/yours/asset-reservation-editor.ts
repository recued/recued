import {
  isAssetDate, shiftAssetDate, type Asset, type YoursAssetReservation, type YoursAssetReservationDates,
  type YoursCommand, type YoursCommandResult, type YoursKitReservationReview, type YoursKitReservationReviewRequest,
  type YoursReadRequest, type YoursReservationResolution, type YoursSnapshot,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import type { RefPicker } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetAvailabilityWords } from './asset-lending-availability.js';
import { bookingDays, mountReservationCalendar } from './asset-reservation-calendar.js';
import { yoursFieldError } from './yours-field-errors.js';
import { yoursNode as node } from './yours-view.js';

type Save = Extract<YoursCommand, { action: 'asset.reserve' | 'asset.reservation.edit' }>;
type Attempt = { command: Save & { request_id: string }; name: string };
type Dates = YoursAssetReservationDates;

interface ReservationEditor {
  asset: Asset;
  reservation?: YoursAssetReservation;
  loans?: YoursSnapshot['asset_loans'];
  form: HTMLFormElement;
  caption: HTMLLabelElement;
  host: HTMLElement;
  picker: RefPicker.RefPickerHandle;
  input: HTMLInputElement;
  pickup: HTMLInputElement;
  due: HTMLInputElement;
  include?: HTMLInputElement;
  actions: HTMLElement;
  active(): boolean;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  reviewKit?(request: YoursKitReservationReviewRequest): Promise<YoursKitReservationReview>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  changed(): void;
  clear(): void;
}

function released(saved: Dates, draft: Dates) {
  if (saved.due_on < draft.pickup_on || saved.pickup_on > draft.due_on) return bookingDays(saved);
  const ranges: string[] = [];
  if (saved.pickup_on < draft.pickup_on)
    ranges.push(bookingDays({ ...saved, due_on: shiftAssetDate(draft.pickup_on, { amount: 1, unit: 'days' }, -1) }));
  if (saved.due_on > draft.due_on)
    ranges.push(bookingDays({ ...saved, pickup_on: shiftAssetDate(draft.due_on, { amount: 1, unit: 'days' }) }));
  return ranges.join(' and ');
}

export function mountReservationEditor(options: ReservationEditor) {
  const { asset, form, actions, pickup, due, include, picker, input, active } = options;
  const { id, created_at } = asset;
  let loans = options.loans?.asset_id === id ? options.loans : undefined;
  let saved = options.reservation;
  let pending: Attempt | undefined;
  let checked: Attempt | undefined;
  let outcome: YoursReservationResolution | undefined;
  let comparing = false;
  let changedAgain = false;
  let checkingFailed = false;
  let review: YoursKitReservationReview | undefined;
  let reviewing = false;
  let generation = 0;
  let reading = 0;

  form.dataset.yoursReservation = '';
  const header = node(form, 'header', 'booking-title');
  node(header, 'span', 'booking-icon').innerHTML = renderIcon('booking', undefined, { decorative: true, size: 24 });
  header.append(form.querySelector('h2')!);
  node(header, 'p', 'yours-muted', [asset.name, asset.serial_number].filter(Boolean).join(' · '));
  const card = node(form, 'div', 'booking-card');
  const notice = node(card, 'div', 'booking-notice');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-label', 'Booking status');
  notice.tabIndex = -1;
  const entry = node(card, 'section', 'booking-entry');
  const comparison = node(entry, 'div', 'booking-compare');
  const fields = node(entry, 'div', 'booking-fields');
  const contact = node(fields, 'div', 'booking-borrower');
  contact.append(options.caption, options.host);
  const days = node(fields, 'div', 'booking-days');
  days.append(pickup.parentElement!, due.parentElement!);
  const toggle = include?.parentElement;
  if (toggle) fields.append(toggle);
  const contents = node(entry, 'div', 'booking-parts');
  const help = node(entry, 'p', 'yours-muted');
  entry.append(actions);
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const keep = node(actions, 'button', '', 'Keep current booking');
  const edit = node(actions, 'button', 'yours-quiet', 'Edit draft');
  keep.type = edit.type = 'button';
  const aside = node(card, 'aside', 'booking-calendar');
  aside.setAttribute('aria-label', 'Lending calendar');
  const calendar = mountReservationCalendar(aside);
  const dates = () => ({ pickup_on: pickup.value, due_on: due.value });
  const validDates = () => isAssetDate(pickup.value) && isAssetDate(due.value) && pickup.value <= due.value;
  const borrower = () => {
    const person = picker.getValue();
    return person && picker.getQuery() === person.label ? person : null;
  };
  const terminal = () => outcome?.state === 'moved' || outcome?.state === 'cancelled' || outcome?.state === 'checked_out';
  const matches = (row: YoursAssetReservation) => row.borrower.contact_id === borrower()?.id
    && row.pickup_on === pickup.value && row.due_on === due.value;
  const kitBlocked = () => review?.kit.status === 'blocked' || review?.parts.some(part => part.availability.status === 'blocked');
  const blocker = () => comparing && outcome?.state === 'reserved' ? outcome.unavailable : undefined;
  const drawCalendar = (day?: string) => calendar(loans, saved, terminal() ? undefined : dates(), day,
    outcome && outcome.state !== 'stopped' ? outcome.reservation.id : undefined);
  const focusNotice = () => {
    notice.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'start' });
  };
  const banner = (title: string, detail: string, warning = false) => {
    notice.classList.toggle('warning', warning);
    node(notice, 'span', 'booking-info').innerHTML = renderIcon('info', undefined, { decorative: true, size: 18 });
    node(notice, 'h3', '', title);
    node(notice, 'p', '', detail);
  };
  const slot = (title: string, name: string, range: Dates, draft = false) => {
    const box = node(comparison, 'div', draft ? 'booking-slot proposal' : 'booking-slot');
    node(box, 'span', 'yours-muted', `${title} · ${name}`);
    node(box, 'strong', '', bookingDays(range));
  };

  const paintParts = () => {
    contents.replaceChildren();
    const parts = saved?.included_parts;
    if (pending && review && include?.checked) {
      node(contents, 'p', '', `Requested parts · ${review.parts.map(part => part.name).join(', ')}`);
    } else if (parts?.length) {
      node(contents, 'h3', '', 'Booked parts');
      const list = node(contents, 'ul', '');
      for (const part of parts) node(list, 'li', '', comparing && !blocker() ? `${part.name} · Available` : part.name);
    } else if (review && include?.checked && !terminal()) {
      const heading = node(contents, 'h3', '', 'Kit parts');
      heading.tabIndex = -1;
      if (review.kit.status === 'blocked') node(contents, 'p', 'yours-notice', review.kit.reason);
      const list = node(contents, 'ul', '');
      for (const { name, availability } of review.parts) {
        const reason = availability.status === 'blocked' ? availability.reason : assetAvailabilityWords(availability);
        node(list, 'li', availability.status === 'blocked' ? 'booking-blocked' : '', `${name} · ${reason}`);
      }
    }
    contents.hidden = !contents.childElementCount;
  };
  const paintAction = () => {
    submit.disabled = reviewing;
    if (pending) submit.textContent = checkingFailed ? 'Check again' : 'Check booking';
    else if (terminal()) submit.textContent = outcome?.state === 'cancelled' ? 'Start a new booking' : 'Close';
    else if (blocker()) submit.textContent = 'Choose other dates';
    else if (comparing) submit.textContent = saved?.included_parts?.length ? 'Change kit booking' : 'Change reservation';
    else if (saved) submit.textContent = outcome ? 'Review change' : 'Save reservation';
    else if (include?.checked) submit.textContent = reviewing ? 'Reviewing kit…' : !review ? 'Review kit' : kitBlocked() ? 'Review kit again' : 'Reserve kit';
    else submit.textContent = 'Reserve asset';
  };

  const paint = () => {
    // Keep the check beside the uncertain request, even with a long kit list.
    actions.classList.toggle('booking-check', !!pending);
    if (pending) comparison.after(actions);
    else entry.append(actions);
    notice.replaceChildren();
    comparison.replaceChildren();
    help.textContent = '';
    fields.hidden = comparing || terminal();
    form.noValidate = !!pending || fields.hidden;
    keep.hidden = !comparing;
    edit.hidden = !comparing || !!blocker();
    cancel.hidden = comparing || (terminal() && outcome?.state !== 'cancelled');
    cancel.textContent = terminal() ? 'Close' : 'Cancel';
    if (toggle) toggle.hidden = !!saved || (!include?.checked && !loans?.reservations?.can_include_parts);
    if (include) include.disabled = !!pending;
    if (pending) {
      banner(checkingFailed ? 'Still waiting for the booking' : 'Did the booking go through?',
        'Your draft stays here. Checking stops the request if it hasn’t arrived yet.', true);
      slot('Sent', pending.name, pending.command);
    } else if (outcome?.state === 'cancelled' || outcome?.state === 'checked_out' || outcome?.state === 'moved') {
      if (outcome.state === 'cancelled') banner('Reservation cancelled', 'This booking no longer holds any dates. You can start a new one.');
      else if (outcome.state === 'checked_out') banner('Already checked out', 'This reservation became a loan. Check Lending for the latest details.');
      else if (outcome.state === 'moved') banner('Reservation moved', `This booking is now on ${outcome.asset.name}. Review it there before making changes.`);
      slot(outcome.state === 'cancelled' ? 'Cancelled' : 'Reservation', outcome.reservation.borrower.name ?? 'Former contact', outcome.reservation);
    } else if (saved) {
      const unavailable = blocker();
      if (unavailable) banner('These dates are unavailable', unavailable, true);
      else if (comparing) {
        banner(changedAgain ? 'The booking changed again' : 'Change the existing reservation?',
          changedAgain ? 'Review the latest booking before applying your draft.' : 'You can change this booking or keep it as it is.');
      } else if (outcome) {
        banner('Edit your draft', 'Check the saved booking before applying any changes.');
      }
      slot('Booked now', saved.borrower.name ?? 'Former contact', saved);
      if (comparing) {
        slot('Your draft', borrower()!.label, dates(), true);
        if (!unavailable) {
          const release = released(saved, dates());
          help.textContent = release ? `Changing the dates will release ${release}.` : 'The existing days will stay reserved.';
        }
      }
    } else if (outcome?.state === 'stopped') {
      banner('No booking was made', 'The original request has been stopped. Review your draft and reserve when ready.');
    }
    notice.hidden = !notice.childElementCount;
    comparison.hidden = !comparison.childElementCount;
    help.hidden = !help.textContent;
    paintParts();
    paintAction();
    drawCalendar();
  };

  const loadCalendar = async () => {
    const token = ++reading;
    try {
      const result = await options.read({ asset_id: id, mark_shown: false });
      if (!active() || reading !== token || result.asset_loans?.asset_id !== id) return;
      loans = result.asset_loans;
      if (toggle) toggle.hidden = !!saved || (!include?.checked && !loans.reservations?.can_include_parts);
      drawCalendar();
    } catch {
      // The calendar is advisory. Only resolving the request can unlock another save.
      if (active() && reading === token) drawCalendar();
    }
  };
  const resetReview = () => {
    generation++;
    reviewing = false;
    review = undefined;
    paintParts();
    paintAction();
  };
  const reviewKit = async () => {
    if (!options.reviewKit || reviewing) return;
    const token = ++generation;
    reviewing = true;
    paintAction();
    try {
      const result = await options.reviewKit({ asset_id: id, asset_created_at: created_at, ...dates() });
      if (!active() || generation !== token) return;
      review = result;
      paintParts();
      contents.querySelector('h3')?.focus();
    } catch (error) {
      if (active() && generation === token) throw error;
    } finally {
      if (active() && generation === token) { reviewing = false; paintAction(); }
    }
  };

  const close = () => options.write(async () => ({ id, message: '' }));
  const resolve = async (attempt: Attempt, conflict = false): Promise<YoursCommandResult | undefined> => {
    const { command } = attempt;
    pending = attempt;
    checkingFailed = false;
    comparing = false;
    try {
      const result = await options.change({
        action: 'asset.reservation.resolve', id, asset_created_at: created_at, request_id: command.request_id,
        ...(validDates() ? { proposed_dates: dates() } : {}),
        ...(command.action === 'asset.reservation.edit' ? { reservation_id: command.reservation_id } : {}),
      });
      if (!active()) return;
      const current = result.reservation_resolution;
      if (!current) throw new Error('Update your Recued server to check this booking.');
      if (current.state === 'reserved' && matches(current.reservation))
        return { id, message: `Reservation confirmed. ${bookingDays(current.reservation)}.` };
      changedAgain = conflict || (current.state === 'reserved' && current.reservation.revision >
        (command.action === 'asset.reserve' ? 1 : command.expected_revision + 1));
      outcome = current;
      checked = attempt;
      pending = undefined;
      saved = current.state === 'reserved' ? current.reservation : undefined;
      comparing = !!saved && !!borrower() && validDates();
      review = undefined;
      void loadCalendar();
    } catch (error) {
      checkingFailed = true;
      throw error;
    }
  };

  async function save() {
    if (!active() || reviewing) return;
    options.clear();
    if (terminal()) {
      if (outcome?.state !== 'cancelled') return close();
      outcome = undefined;
      checked = undefined;
      options.changed();
      paint();
      input.focus();
      return;
    }
    if (pending) {
      const attempt = pending;
      await options.write(() => resolve(attempt));
      if (active()) { paint(); focusNotice(); }
      return;
    }
    const person = borrower();
    if (!person) yoursFieldError(input, 'Choose a saved contact from the matches.');
    if (!validDates()) yoursFieldError(due, 'Choose a return date on or after pickup.');
    if (!saved && include?.checked && (!review || kitBlocked())) return reviewKit();
    if (blocker()) return editDraft();
    if (saved && checked && !comparing) {
      const attempt = checked;
      await options.write(() => resolve(attempt));
      if (active()) { paint(); focusNotice(); }
      return;
    }
    const details = { id, borrower_id: person.id, expected_asset_created_at: created_at, ...dates() };
    const command: Attempt['command'] = saved
      ? { action: 'asset.reservation.edit', ...details, reservation_id: saved.id, expected_revision: saved.revision,
          request_id: `edit:${globalThis.crypto.randomUUID()}` }
      : { action: 'asset.reserve', ...details, request_id: `reserve:${globalThis.crypto.randomUUID()}`,
          ...(include?.checked && review ? { kit_review_revision: review.revision } : {}) };
    const attempt = { command, name: person.label };
    await options.write(async () => {
      try { return await options.change(command); }
      catch (cause) {
        if (!active()) return;
        const failure = classifyRpcError(cause);
        if (failure.kind === 'in_doubt' || failure.kind === 'unresponsive' || failure.kind === 'offline') {
          pending = attempt;
          comparing = false;
          checkingFailed = false;
          options.changed();
          return;
        }
        if (failure.code === 'resource_changed' && command.action === 'asset.reservation.edit') return resolve(attempt, true);
        if (failure.code === 'resource_changed') review = undefined;
        comparing = false;
        void loadCalendar();
        throw cause;
      }
    });
    if (!active()) return;
    paint();
    if (!notice.hidden) focusNotice();
    else actions.scrollIntoView({ block: 'nearest' });
  }

  keep.addEventListener('click', () => { if (active() && comparing) void close(); });
  function editDraft() {
    comparing = false;
    options.clear();
    paint();
    pickup.focus();
  }
  edit.addEventListener('click', editDraft);
  pickup.required = due.required = true;
  pickup.min = '0001-01-01';
  pickup.max = due.max = '9999-12-31';
  due.min = pickup.value || pickup.min;
  pickup.addEventListener('input', () => { due.min = pickup.value || pickup.min; });
  for (const field of [pickup, due]) field.addEventListener('input', () => {
    if (!pending) resetReview();
    drawCalendar(field.value);
  });
  include?.addEventListener('input', resetReview);
  paint();
  if (!loans) void loadCalendar();
  return { save, pending: () => !!pending, refresh: loadCalendar };
}
