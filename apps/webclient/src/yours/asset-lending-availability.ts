import type { YoursAssetLendingAvailability, YoursAssetReservationDates } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { yoursCalendarDate } from './yours-dates.js';

export const assetAvailabilityWords = (entry: YoursAssetLendingAvailability): string => {
  switch (entry.status) {
    case 'available': return 'Available';
    case 'due_back': return `Due back ${yoursCalendarDate(entry.due_on)} before pickup`;
    case 'blocked': return 'Unavailable';
  }
};

export const chooseAssetLendingDates = (
  doc: Document, today: string, current: YoursAssetReservationDates | undefined, signal: AbortSignal,
) => {
  const ui = createFilePickerDialog<YoursAssetReservationDates>(doc, 'Check lending dates', signal);
  const form = doc.createElement('form');
  form.id = 'yours-lending-date-search';
  const dateField = (name: string, initial: string) => {
    const label = doc.createElement('label');
    const input = doc.createElement('input');
    input.type = 'date';
    input.value = initial;
    input.min = today;
    input.required = true;
    label.append(name, input);
    form.append(label);
    return input;
  };
  const pickup = dateField('Pickup date', current?.pickup_on ?? '');
  const due = dateField('Return date', current?.due_on ?? '');
  const update = () => { due.min = pickup.value || today; };
  pickup.addEventListener('input', update);
  update();
  const check = doc.createElement('button');
  check.type = 'submit';
  check.setAttribute('form', form.id);
  check.textContent = 'Check availability';
  form.addEventListener('submit', event => {
    event.preventDefault();
    ui.close({ pickup_on: pickup.value, due_on: due.value });
  });
  ui.body.append(form);
  ui.actions.append(check);
  ui.show();
  if (ui.alive()) pickup.focus();
  return ui.result;
};
