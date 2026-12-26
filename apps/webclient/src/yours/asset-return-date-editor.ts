import { isAssetDate, type Asset, type YoursAssetLoan, type YoursCommandResult, type YoursReturnDateReview } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { bookedNames, moveButton } from './asset-move-view.js';
import { confirmedReturnDate, type AssetRequests } from './asset-requests.js';
import { mountReturnCalendar } from './asset-return-calendar.js';
import { dateSummary, showReturnReview } from './asset-return-date-view.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  form: HTMLFormElement;
  asset: Asset;
  loan: YoursAssetLoan;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  dirty(value: boolean): void;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountReturnDateEditor(options: Options) {
  const { form, asset, loan, active, rpc, requests } = options;
  let review: YoursReturnDateReview | undefined;
  let draft = loan.due_on;
  let edited = false;
  let canSave = false;
  let needsReview = false;
  let saving = false;
  let reading = 0;
  let pending: string | undefined;
  form.dataset.yoursReturnDate = '';
  const heading = form.querySelector('h2')!;
  const status = node(form, 'div', 'kit-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const reveal = (target: HTMLElement) => {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  };
  const jump = moveButton(form, '', () => reveal(panel));
  jump.className = 'return-jump';
  jump.hidden = true;
  const grid = node(form, 'div', 'kit-grid return-grid');
  const picker = node(grid, 'div', 'kit-panel return-picker');
  const field = node(picker, 'label', 'return-field', 'Due back (optional)');
  const due = node(field, 'input', '');
  due.name = 'loan-due-on';
  due.type = 'date';
  due.max = '9999-12-31';
  due.value = draft ?? '';
  const calendar = node(picker, 'div', 'return-calendar');
  const draw = mountReturnCalendar(calendar, day => choose(day));
  const bottom = node(picker, 'div', 'kit-bar');
  const today = node(bottom, 'span', 'yours-muted');
  const clear = moveButton(bottom, 'Remove return date', () => {
    if (!review) return;
    choose(draft === null ? review.loan.due_on ?? review.today : review.loan.due_on === null ? review.today : null);
    reveal(panel);
  });
  clear.hidden = true;
  const panel = node(grid, 'div', 'kit-panel return-review');
  panel.tabIndex = -1;
  panel.setAttribute('aria-live', 'polite');
  const cancel = () => {
    if (edited && form.ownerDocument.defaultView?.confirm && !form.ownerDocument.defaultView.confirm('Discard these unsaved changes?')) return;
    options.close();
  };
  const render = () => {
    if (!review) return;
    const current = review.loan.due_on;
    edited = draft !== current;
    options.dirty(edited);
    today.textContent = 'Today · ' + yoursCalendarDate(review.today);
    jump.hidden = clear.hidden = false;
    clear.textContent = current === null ? 'Choose today' : draft === null ? 'Restore date' : 'Remove return date';
    // Clearing is an explicit action. WebKit can retain incomplete native segments after value = ''.
    due.disabled = current !== null && draft === null;
    draw(review, draft);
    canSave = showReturnReview(panel, jump, review, draft, day => { choose(day); reveal(panel); }, cancel,
      needsReview ? () => { needsReview = false; render(); reveal(panel); } : undefined);
  };
  function choose(day: string | null) {
    if (saving || pending) return;
    draft = day;
    if (due.value !== (day ?? '')) due.value = day ?? '';
    edited = draft !== (review ? review.loan.due_on : loan.due_on);
    options.dirty(edited);
    render();
  }
  due.addEventListener('input', () => {
    // Empty or partially typed native date segments never implicitly remove a date.
    choose(isAssetDate(due.value) && due.validity.valid ? due.value : '');
  });

  const unavailable = (copy: string, retry = false) => {
    review = undefined;
    canSave = false;
    jump.hidden = clear.hidden = calendar.hidden = true;
    panel.replaceChildren();
    node(panel, 'p', '', copy);
    if (retry) moveButton(panel, 'Try again', () => { void load(); }, true);
    moveButton(panel, 'Cancel', cancel);
  };
  const load = async (warning = '') => {
    if (pending || saving || !active()) return;
    const ticket = ++reading;
    if (!review) unavailable('Checking the loan and its bookings…');
    if (warning) {
      canSave = false;
      const save = panel.querySelector<HTMLButtonElement>('button[type=submit]');
      if (save) save.disabled = true;
    }
    try {
      const loans = (await rpc.read({ asset_id: asset.id, review_return_date: true, mark_shown: false })).asset_loans;
      if (!active() || ticket !== reading) return;
      const next = loans?.return_date_review;
      if (!loans?.can_change_return_date || loans.current?.id !== loan.id) {
        unavailable('This loan is no longer open. Return to Lending to see the current loan.');
        return;
      }
      if (!next?.revision || next.loan.id !== loan.id || next.asset.id !== asset.id || next.asset.created_at !== asset.created_at) {
        unavailable('Couldn’t verify this loan. Refresh the asset and check the server version.', true);
        return;
      }
      const previous = review;
      if (!warning && previous?.revision === next.revision) return;
      const before = previous?.asset ?? asset;
      const saved = previous?.loan ?? loan;
      const changed = before.name !== next.asset.name || before.serial_number !== next.asset.serial_number;
      status.textContent = changed
        ? `The equipment changed from ${bookedNames([before])} to ${bookedNames([next.asset])}. Review it before saving.`
        : saved.due_on !== next.loan.due_on ? 'The saved return date changed. Review the current date before saving.'
        : previous && previous.revision !== next.revision ? 'The loan or its schedule changed. Review the updated details before saving.' : warning;
      // A broadcast must never silently bind an existing draft to a newer revision.
      if (edited && !warning && previous && previous.revision !== next.revision) needsReview = true;
      review = next;
      calendar.hidden = false;
      if (!edited) { draft = next.loan.due_on; due.value = draft ?? ''; }
      render();
      if (warning) reveal(status);
    } catch (error) {
      if (active() && ticket === reading) unavailable(classifyRpcError(error).copy, true);
    }
  };

  const uncertain = (checking: boolean) => {
    if (!review) return;
    grid.hidden = jump.hidden = true;
    heading.textContent = 'Check date change';
    status.className = 'kit-panel return-pending';
    status.replaceChildren();
    node(status, 'strong', '', bookedNames([review.asset]));
    node(status, 'span', 'yours-muted', 'On loan to ' + (review.loan.borrower.name || review.borrower_email || 'a contact no longer on file'));
    dateSummary(status, review.loan.due_on, draft, review.today, true);
    node(status, 'p', '', (checking ? 'Couldn’t check the change. ' : 'The change may have been saved. ')
      + 'Checking shows the current date or stops the request if it hasn’t arrived yet.');
    moveButton(status, 'Check change', () => { void save(true); }, true);
    moveButton(status, 'Leave and check later', options.close);
    options.dirty(false);
    reveal(status);
  };

  const save = async (checking = false) => {
    if (saving || !active() || !review || !canSave || checking !== !!pending) return;
    const request_id = pending ?? `return-date:${globalThis.crypto.randomUUID()}`;
    const command = { action: 'asset.change_return_date', id: asset.id, asset_created_at: asset.created_at, loan_id: loan.id,
      request_id, review_revision: review.revision, expected_due_on: review.loan.due_on, due_on: draft } as const;
    reading++;
    saving = true;
    let warning = '';
    await options.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, request_id);
        requests.remember(request_id);
        const result = await rpc.change(command);
        const receipt = result.return_date_resolution;
        if (!confirmedReturnDate(result, request_id, asset) || !receipt || receipt.state === 'stopped'
          || receipt.loan_id !== loan.id || receipt.requested_due_on !== draft) throw new Error('Return date unconfirmed.');
        if (active()) requests.forget(request_id);
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        if (!checking && ['bad_request', 'resource_changed', 'conflict'].includes(failure.code ?? '')) {
          requests.forget(request_id);
          warning = failure.copy;
        } else pending = request_id;
        return undefined;
      }
    });
    saving = false;
    if (!active()) return;
    if (pending) uncertain(checking);
    else if (warning) await load(warning);
  };
  void load();
  return { save, refresh: () => load(), dispose: () => { reading++; } };
}
