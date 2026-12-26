import type { AssetRequests } from './asset-requests.js';
import {
  isAssetDate, shiftAssetDate, type Asset, type YoursCommand, type YoursCommandResult,
  type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import type { RefPicker } from '@recued/ui-shared';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetWithSerial } from './asset-parent-editor.js';
import { bookingDays } from './asset-reservation-calendar.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Loans = NonNullable<YoursSnapshot['asset_loans']>;
type Change = (command: YoursCommand) => Promise<YoursCommandResult>;

function nextHold(loans: Loans) {
  const today = loans.reservations?.today ?? loans.lending_blocks?.today;
  if (!today) return;
  const holds = [
    ...(loans.reservations?.entries ?? []).map(row => ({ ...row, label: 'Reserved' })),
    ...(loans.lending_blocks?.entries ?? []).map(row => ({ pickup_on: row.from_on, due_on: row.through_on, label: 'Lending blocked' })),
    ...(loans.kit_holds ?? []).flatMap(row => row.kind === 'reservation' ? [{ ...row, label: `Reserved with ${row.kit_name}` }] : []),
  ].filter(row => row.due_on >= today).sort((a, b) => a.pickup_on.localeCompare(b.pickup_on));
  const first = holds[0];
  if (!first) return;
  const last = first.pickup_on > today ? shiftAssetDate(first.pickup_on, { amount: 1, unit: 'days' }, -1) : null;
  return { last, text: `${first.label} ${bookingDays(first)}. ${last ? 'Due back by ' + yoursCalendarDate(last) + '.' : 'Unavailable today.'}` };
}

interface LoanEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  caption: HTMLLabelElement;
  host: HTMLElement;
  picker: RefPicker.RefPickerHandle;
  input: HTMLInputElement;
  due: HTMLInputElement;
  asset: Asset;
  loans: Loans;
  requests: AssetRequests;
  active(): boolean;
  changed(): void;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  change: Change;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountLoanEditor(options: LoanEditor) {
  const { form, actions, input, due, picker, active, requests } = options;
  let { asset, loans } = options;
  let person: RefPicker.RefPickerOption | null = null;
  let pending: string | undefined;
  let previous: Asset | undefined;
  let generation = 0;
  let reading = false;
  let failed = false;
  let message = '';
  let hold = nextHold(loans);
  form.dataset.yoursLoan = '';
  const header = node(form, 'header', 'loan-title');
  node(header, 'span', 'loan-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 25 });
  const heading = form.querySelector('h2')!;
  header.append(heading);
  const equipment = node(header, 'p', 'yours-muted');
  const card = node(form, 'div', 'loan-card');
  const notice = node(card, 'div', 'loan-notice');
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  const explanation = node(notice, 'p', '');
  const accept = node(notice, 'button', '', 'Use current details');
  accept.type = 'button';
  const fields = node(card, 'fieldset', 'loan-fields');
  fields.setAttribute('aria-label', 'Loan details');
  const entry = node(fields, 'div', 'loan-entry');
  entry.append(options.caption, options.host);
  const contact = node(entry, 'p', 'loan-contact');
  contact.id = 'yours-borrower-detail';
  input.setAttribute('aria-describedby', contact.id);
  const dates = node(fields, 'div', 'loan-entry');
  dates.append(due.parentElement!);
  const hint = node(dates, 'p', 'yours-muted');
  hint.id = 'yours-loan-dates';
  due.setAttribute('aria-describedby', hint.id);
  const review = node(card, 'section', 'loan-review');
  const title = node(review, 'h3', '');
  title.id = 'yours-loan-title';
  review.setAttribute('aria-labelledby', title.id);
  const summary = node(review, 'dl', '');
  const fact = (label: string) => {
    const row = node(summary, 'div', '');
    node(row, 'dt', 'yours-muted', label);
    return node(row, 'dd', '');
  };
  const item = fact('Equipment');
  const borrower = fact('Borrower');
  const when = fact('Due back');
  review.append(actions);
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;

  const selected = () => person && picker.getValue()?.id === person.id && picker.getQuery() === person.label ? person : null;
  const blocked = () => !!hold && (!hold.last || !due.value || due.value > hold.last);
  const ready = () => !reading && !failed && !previous && loans.can_lend && !!loans.lend_revision &&
    !!selected() && !blocked() && due.validity.valid && (!due.value || isAssetDate(due.value));

  function paint() {
    const chosen = selected();
    const alreadyLent = asset.status === 'lent';
    heading.textContent = alreadyLent ? 'Record a loan' : 'Lend equipment';
    equipment.textContent = assetWithSerial(asset);
    fields.hidden = fields.disabled = !!pending;
    title.textContent = pending ? 'Loan unconfirmed' : 'Review loan';
    item.textContent = equipment.textContent;
    borrower.textContent = chosen?.label ?? 'Choose a saved contact';
    const address = chosen?.sublabel && chosen.sublabel !== chosen.label ? chosen.sublabel : '';
    contact.textContent = address || (chosen ? 'Saved contact' : 'Search by name or email, then choose a match.');
    if (address) node(borrower, 'span', 'yours-muted', address);
    when.textContent = due.value ? yoursCalendarDate(due.value) : 'No return date';
    hint.textContent = hold?.text ?? (due.value ? 'You can change this date in Lending.'
      : 'Without a date, new reservations are blocked until you set one or record the return.');
    hint.classList.toggle('loan-conflict', blocked());
    if (hold?.last) due.max = hold.last;
    else due.removeAttribute('max');
    if (blocked()) due.setAttribute('aria-invalid', 'true');
    else due.removeAttribute('aria-invalid');
    const reason = failed ? 'Could not refresh this equipment. Try Refresh before lending.'
      : !loans.can_lend ? (loans.current ? `Already lent to ${loans.current.borrower.name ?? 'a former contact'}.` : 'This item is no longer available to lend.')
      : !loans.lend_revision ? 'Update the server to review loans here.'
      : previous ? (assetWithSerial(previous) === assetWithSerial(asset)
        ? 'The lending history or status changed. Review the equipment before recording a loan.'
        : `${assetWithSerial(previous)} is now listed as ${assetWithSerial(asset)}. Check the serial number on the item.`)
      : alreadyLent ? 'This item is marked lent. Add the borrower to its record.' : '';
    explanation.textContent = pending
      ? `${message} Checking confirms the loan or stops the request if it hasn’t arrived yet.`
      : [message, reason].filter(Boolean).join(' ');
    accept.hidden = !previous || !!pending || failed || !loans.can_lend;
    accept.disabled = reading;
    notice.hidden = !explanation.textContent;
    submit.textContent = pending ? 'Check loan' : 'Record loan';
    submit.disabled = !pending && !ready();
    cancel.textContent = pending ? 'Leave' : 'Cancel';
  }

  accept.onclick = () => {
    previous = undefined;
    message = '';
    paint();
    (submit.disabled ? input : submit).focus();
  };
  // Enter can choose a borrower or finish date entry. Only the action records a loan.
  form.addEventListener('keydown', event => {
    if ((event.target === input || event.target === due) && event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  input.addEventListener('input', () => { options.changed(); message = ''; paint(); });
  due.addEventListener('input', () => { message = ''; paint(); });

  async function refresh() {
    if (pending) return;
    const version = ++generation;
    reading = true;
    paint();
    try {
      const fresh = await options.read({ asset_id: asset.id, mark_shown: false });
      if (!active() || version !== generation) return;
      const row = fresh.assets.find(a => a.id === asset.id);
      if (!row || row.deleted_at != null || row.created_at !== asset.created_at || fresh.asset_loans?.asset_id !== asset.id)
        throw new Error('Equipment unavailable');
      if (loans.lend_revision !== fresh.asset_loans.lend_revision) previous ??= asset;
      asset = row;
      loans = fresh.asset_loans;
      hold = nextHold(loans);
      failed = false;
    } catch {
      if (active() && version === generation) failed = true;
    } finally {
      if (active() && version === generation) { reading = false; paint(); }
    }
  }

  async function save() {
    const choice = selected();
    if (pending) {
      const request = pending;
      await options.write(async () => {
        try {
          const result = await requests.check(options.change, request);
          if (result.loan_resolution !== 'stopped') return result;
          pending = undefined;
          message = 'No loan was recorded. The original request was stopped. Review the draft before trying again.';
          await refresh();
        } catch {
          message = 'The loan could not be checked. Try again when connected.';
        }
      });
    } else {
      if (!ready() || !choice || !loans.lend_revision) return;
      const request_id = `loan:${globalThis.crypto.randomUUID()}`;
      const command: YoursCommand = { action: 'asset.lend', id: asset.id, request_id, borrower_id: choice.id,
        ...(due.value ? { due_on: due.value } : {}),
        expected: { revision: loans.lend_revision, borrower_label: choice.label, borrower_email: choice.sublabel ?? null } };
      await options.write(async () => {
        requests.remember(request_id);
        try {
          const result = await options.change(command);
          requests.forget(request_id);
          return result;
        } catch (cause) {
          const error = classifyRpcError(cause);
          if (error.kind === 'in_doubt' || error.kind === 'unresponsive' || error.kind === 'offline' || error.kind === 'cancelled') {
            pending = request_id;
            message = 'The server did not confirm this loan.';
            return;
          }
          requests.forget(request_id);
          if (!active()) return;
          message = error.copy;
          await refresh();
          if (active() && error.code === 'resource_changed' && !previous) {
            picker.setValue(null);
            person = null;
          }
        }
      });
    }
    if (!active()) return;
    paint();
    if (!notice.hidden) {
      notice.focus({ preventScroll: true });
      notice.scrollIntoView({ block: 'nearest' });
    }
  }

  paint();
  return { refresh, save, pending: () => !!pending, choose(value: RefPicker.RefPickerOption | null) {
    person = value; message = ''; options.changed(); paint();
  } };
}
