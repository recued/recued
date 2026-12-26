import {
  RECORDS_MAX_INDEXED_STRING_BYTES, type RecordsFieldEditApplyRequest, type RecordsFieldEditResult,
  type RecordsFieldEditReview, type RecordsFieldEditReviewRequest, type RecordsFieldSnapshot, type RecordsPackRef,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { recordsFieldLabel } from './records-view-controls.js';

export interface RecordsFieldEditCallers {
  review(input: RecordsFieldEditReviewRequest): Promise<RecordsFieldEditReview>;
  apply(input: RecordsFieldEditApplyRequest): Promise<RecordsFieldEditResult>;
}

export const openRecordsFieldEdit = (
  doc: Document, owner: RecordsPackRef, entity: string, fields: readonly RecordsFieldSnapshot[],
  ids: readonly string[], callers: RecordsFieldEditCallers, signal: AbortSignal,
) => {
  const ui = createFilePickerDialog<never>(doc, 'Edit selected rows', signal);
  const form = doc.createElement('form'); form.id = 'records-field-edit';
  const fieldLabel = doc.createElement('label');
  const field = doc.createElement('select');
  for (const entry of fields) {
    const option = doc.createElement('option');
    option.value = entry.key; option.textContent = recordsFieldLabel(entry);
    field.append(option);
  }
  fieldLabel.append('Field', field);
  const valueLabel = doc.createElement('label');
  const value = doc.createElement('input');
  value.type = 'text'; value.required = true; value.maxLength = RECORDS_MAX_INDEXED_STRING_BYTES;
  valueLabel.append('New value', value);
  form.append(fieldLabel, valueLabel);
  // Each name above its box: beside it, a phone breaks "Field" in two.
  form.style.cssText = 'display:grid;gap:12px;';
  for (const label of [fieldLabel, valueLabel]) label.style.cssText = 'display:grid;gap:4px;';
  for (const box of [field, value]) box.style.cssText = 'width:100%;box-sizing:border-box;';
  const list = doc.createElement('ul');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status'); status.tabIndex = -1;
  status.style.cssText = 'flex-basis:100%;margin:0;overflow-wrap:anywhere;';
  const action = doc.createElement('button'); action.type = 'submit'; action.setAttribute('form', form.id);
  ui.body.append(form, list);
  ui.actions.append(status, action);

  let busy: 'review' | 'save' | undefined;
  let review: RecordsFieldEditReview | undefined;
  let request: RecordsFieldEditApplyRequest | undefined;
  let saved = false;
  let attempted = false;
  const report = (message: string) => { status.textContent = message; status.hidden = !message; };
  const paint = () => {
    field.disabled = value.disabled = !!busy || !!request || !!saved;
    ui.cancel.disabled = busy === 'save';
    ui.cancel.textContent = saved ? 'Done' : request && !busy ? 'Close' : 'Cancel';
    action.hidden = saved;
    action.disabled = !!busy || !value.value.trim() || review?.rows.every(row => row.before === value.value) === true;
    action.textContent = busy === 'review' ? 'Reviewing…' : busy === 'save' ? 'Saving…'
      : request ? 'Retry save' : review ? 'Save changes' : 'Review changes';
  };
  const clearReview = () => { review = undefined; list.replaceChildren(); };
  const edit = () => { clearReview(); report(''); paint(); };
  field.addEventListener('change', edit);
  value.addEventListener('input', edit);

  const act = async () => {
    if (busy || action.disabled || !ui.alive() || saved) return;
    const scope = { owner, entity, field: field.value, value: value.value };
    busy = review ? 'save' : 'review';
    report(busy === 'save' ? 'Saving edits…' : 'Reading current values…');
    paint();
    try {
      if (review) {
        request ??= { ...scope, request_id: globalThis.crypto.randomUUID(), review_revision: review.revision,
          rows: review.rows.map(({ id, revision }) => ({ id, revision })) };
        attempted = true;
        const result = await callers.apply(request);
        if (!ui.alive()) return;
        if (result.request_id !== request.request_id || result.changed + result.unchanged !== ids.length) {
          throw new Error('Recued could not verify that this edit was saved.');
        }
        saved = true;
        request = undefined;
        report(`Updated ${result.changed} ${result.changed === 1 ? 'record' : 'records'}.`
          + (result.unchanged ? ` ${result.unchanged} already had this value.` : ''));
        status.focus();
      } else {
        const found = await callers.review({ ...scope, record_ids: [...ids] });
        if (!ui.alive()) return;
        if (found.field !== scope.field || found.value !== scope.value || !/^[a-f0-9]{64}$/u.test(found.revision)
          || found.rows.length !== ids.length || found.rows.some((row, index) => row.id !== ids[index])) {
          throw new Error('Recued could not verify the rows in this review.');
        }
        review = found;
        for (const row of review.rows) {
          const item = doc.createElement('li');
          const title = doc.createElement('strong');
          title.textContent = row.label === row.id ? row.id : `${row.label} · ${row.id}`;
          const values = doc.createElement('div');
          values.textContent = row.before === review.value ? `${review.value} · Already set` : `${row.before ?? 'Empty'} → ${review.value}`;
          item.append(title, values); list.append(item);
        }
        report(found.rows.every(row => row.before === found.value) ? 'Every selected record already has this value.' : '');
      }
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (failure.code?.startsWith('records_') || failure.code === 'bad_request' || failure.code === 'unauthorized') {
        request = undefined;
        clearReview();
      }
      report(request ? `${failure.copy} Retry to check whether the edit was saved.` : failure.copy);
      status.focus();
    } finally {
      busy = undefined;
      if (ui.alive()) paint();
    }
  };

  form.addEventListener('submit', event => { event.preventDefault(); void act(); });
  report(`${ids.length} selected`);
  paint();
  ui.show();
  if (ui.alive()) field.focus({ preventScroll: true });
  return { result: ui.result.then(() => attempted), pending: () => busy === 'save' };
};
