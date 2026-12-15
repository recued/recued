import {
  isAssetDate, YOURS_LENDING_BLOCK_REASON_LIMIT, type Asset, type YoursAssetLendingBlock,
  type YoursAssetLendingBlockReview, type YoursAssetLendingBlockReviewRequest, type YoursAssetLendingBlockSave,
  type YoursAssetLendingDates, type YoursCommandResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { yoursCalendarDate } from './yours-dates.js';

export const lendingDatesWords = ({ from_on, through_on }: YoursAssetLendingDates): string =>
  from_on === through_on ? yoursCalendarDate(from_on) : `${yoursCalendarDate(from_on)} through ${yoursCalendarDate(through_on)}`;

export const openAssetLendingBlock = (doc: Document, opts: {
  asset: Pick<Asset, 'id' | 'created_at' | 'name'>;
  today: string;
  block?: YoursAssetLendingBlock;
  appointments: ReadonlyArray<{ title: string; dates: YoursAssetLendingDates }>;
  review(input: YoursAssetLendingBlockReviewRequest): Promise<YoursAssetLendingBlockReview>;
  save(input: YoursAssetLendingBlockSave): Promise<YoursCommandResult>;
  signal: AbortSignal;
}): Promise<YoursCommandResult | null> => {
  const ui = createFilePickerDialog<YoursCommandResult>(doc, opts.block ? 'Edit blocked dates' : 'Block lending dates', opts.signal);
  const assetName = doc.createElement('strong');
  assetName.textContent = opts.asset.name;
  const fields = doc.createElement('fieldset');
  fields.className = 'file-options';
  const legend = doc.createElement('legend');
  legend.textContent = 'Lending dates';
  fields.append(legend);
  const label = (text: string, control: HTMLInputElement | HTMLSelectElement) => {
    const row = doc.createElement('label');
    row.style.flexWrap = 'wrap';
    row.append(text, control);
    fields.append(row);
  };

  const appointment = doc.createElement('select');
  if (opts.appointments.length) {
    const addOption = (text: string, value: string): void => {
      const option = doc.createElement('option');
      option.textContent = text; option.value = value;
      appointment.append(option);
    };
    addOption('Choose an appointment', '');
    opts.appointments.forEach(({ title, dates }, index) => addOption(`${title} · ${lendingDatesWords(dates)}`, String(index)));
    label('Use dates from a service appointment', appointment);
  }
  const from = doc.createElement('input');
  from.type = 'date'; from.required = true;
  from.value = opts.block?.from_on ?? opts.today;
  from.min = opts.block && opts.block.from_on < opts.today ? opts.block.from_on : opts.today;
  label('First blocked day', from);
  const through = doc.createElement('input');
  through.type = 'date'; through.required = true;
  through.value = opts.block?.through_on ?? opts.today;
  label('Last blocked day', through);
  const reason = doc.createElement('input');
  reason.type = 'text'; reason.maxLength = YOURS_LENDING_BLOCK_REASON_LIMIT;
  reason.value = opts.block?.reason ?? '';
  label('Reason (optional)', reason);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1; error.hidden = true;
  const affected = doc.createElement('section');
  affected.setAttribute('aria-label', 'Affected bookings');
  affected.hidden = true;
  const action = doc.createElement('button');
  action.type = 'button';
  let pending: 'review' | 'save' | null = null;
  let checked: YoursAssetLendingBlockSave | undefined;
  let retrySave = false;
  const validDates = () => isAssetDate(from.value) && isAssetDate(through.value)
    && (from.value >= opts.today || from.value === opts.block?.from_on)
    && through.value >= opts.today && through.value >= from.value;
  const paint = () => {
    fields.disabled = pending !== null || retrySave;
    ui.cancel.disabled = pending === 'save';
    action.disabled = pending !== null || !validDates();
    action.textContent = pending === 'review' ? 'Reviewing bookings…' : pending === 'save' ? 'Saving…'
      : retrySave ? 'Retry save' : checked ? 'Save blocked dates' : 'Review dates';
  };
  const edited = () => {
    through.min = from.value > opts.today ? from.value : opts.today;
    checked = undefined; retrySave = false;
    affected.hidden = true; error.hidden = true; status.textContent = '';
    paint();
  };
  for (const field of [from, through, reason]) field.addEventListener('input', edited);
  appointment.addEventListener('change', () => {
    const choice = appointment.value === '' ? undefined : opts.appointments[Number(appointment.value)];
    if (!choice) return;
    from.value = choice.dates.from_on < opts.today ? opts.today : choice.dates.from_on;
    through.value = choice.dates.through_on;
    appointment.value = '';
    edited();
  });

  const drawReview = (review: YoursAssetLendingBlockReview) => {
    const list = doc.createElement('ul');
    const add = (text: string) => {
      const row = doc.createElement('li');
      row.textContent = text;
      list.append(row);
    };
    if (review.loan) {
      const { borrower, due_on } = review.loan;
      add(`On loan to ${borrower.name ?? 'a contact no longer on file'}${due_on ? ` · Due back ${yoursCalendarDate(due_on)}` : ' · No return date'}`);
    }
    for (const reservation of review.reservations) {
      add(`Reserved for ${reservation.borrower.name ?? 'a contact no longer on file'} · ${lendingDatesWords({
        from_on: reservation.pickup_on, through_on: reservation.due_on,
      })}`);
    }
    const heading = doc.createElement('h3');
    heading.textContent = 'Affected bookings'; heading.tabIndex = -1;
    const description = doc.createElement('p');
    description.textContent = list.childElementCount
      ? 'Review these bookings before saving the block. You can move affected reservations from Lending.'
      : 'No existing loans or reservations overlap these dates.';
    affected.replaceChildren(heading, description);
    if (list.childElementCount) affected.append(list);
    affected.hidden = false;
    heading.focus();
  };

  action.addEventListener('click', async () => {
    if (pending || !validDates() || !ui.alive()) return;
    pending = checked ? 'save' : 'review';
    error.hidden = true; status.textContent = pending === 'review' ? 'Checking for affected bookings…' : 'Saving blocked dates…'; paint();
    try {
      if (checked) {
        const result = await opts.save(checked);
        if (ui.alive()) ui.close(result);
        return;
      }
      const request: YoursAssetLendingBlockReviewRequest = {
        asset_id: opts.asset.id, asset_created_at: opts.asset.created_at, from_on: from.value, through_on: through.value,
        ...(reason.value.trim() ? { reason: reason.value.trim() } : {}),
        ...(opts.block ? { block: { id: opts.block.id, revision: opts.block.revision } } : {}),
      };
      const result = await opts.review(request);
      if (!ui.alive()) return;
      checked = { ...request, action: 'asset.lending_block.save',
        request_id: `lending-block:${globalThis.crypto.randomUUID()}`, review_revision: result.revision };
      drawReview(result);
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (pending === 'save' && failure.code === 'resource_changed') edited();
      else if (pending === 'save') retrySave = failure.kind === 'in_doubt' || failure.kind === 'unresponsive';
      error.textContent = humanizeRpcError(cause);
      error.hidden = false; error.focus();
    } finally {
      pending = null;
      if (ui.alive()) { status.textContent = ''; paint(); }
    }
  });

  ui.body.append(assetName, fields, status, error, affected);
  ui.actions.append(action);
  edited();
  ui.show();
  if (ui.alive()) from.focus();
  return ui.result;
};
