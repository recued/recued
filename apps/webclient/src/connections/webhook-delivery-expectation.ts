import type { WebhookDeliveryExpectation, WebhookDeliveryExpectationSettings, WebhookIngressView } from '@recued/contracts';
import { e, stampZone } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { timezoneCatalog } from '../timezone-picker.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STATUS = { waiting: 'Waiting for delivery', received: 'Received on time', missing: 'Delivery missing',
  received_late: 'Received late', paused: 'Paused' } as const;
const when = (at: number, timeZone: string): string => {
  try { return new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(at); }
  catch { return new Date(at).toISOString(); }
};

export const deliveryExpectationSummary = (expectation: WebhookDeliveryExpectation): string[] => {
  const { settings, receipt, status, next_cutoff_at } = expectation;
  const lines = [STATUS[status],
    `${settings.event_type} · ${settings.weekdays.map(day => DAYS[day]?.slice(0, 3)).join(', ')} · ${settings.cutoff} (${settings.time_zone})`];
  if (status === 'paused') lines.push(expectation.pause_reason === 'event_unselected'
    ? 'This webhook no longer takes the selected event.' : 'Checks resume when the webhook is enabled.');
  if (status === 'missing' && expectation.cutoff_at !== undefined) lines.push(`Cutoff ${when(expectation.cutoff_at, settings.time_zone)}`);
  if (receipt) lines.push(`Received ${when(receipt.received_at, settings.time_zone)}`);
  if (next_cutoff_at !== undefined) lines.push(`Next cutoff ${when(next_cutoff_at, settings.time_zone)}`);
  return lines;
};

export const openWebhookDeliveryExpectation = (opts: {
  document: Document;
  ingress: WebhookIngressView;
  save: (settings: WebhookDeliveryExpectationSettings | null) => Promise<void>;
  /** D-269 — the owner's zone, which a new expectation starts in: the server reads its cutoffs in the zone saved with
   *  it, so a browser opened abroad must not choose it. Absent or unknown: the browser's, as before. */
  serverTimeZone?: () => string | undefined;
}) => {
  const { document: doc, ingress } = opts;
  const saved = ingress.delivery_expectation?.settings;
  const selectedZone = saved?.time_zone ?? stampZone(opts.serverTimeZone);
  const ui = createFilePickerDialog<void>(doc, saved ? 'Edit delivery expectation' : 'Expect a delivery');
  ui.body.innerHTML = `
    <style>
      .webhook-expectation-fields { display:grid; gap:12px; padding:2px; }
      .webhook-expectation-fields p { margin:0; }
      .webhook-expectation-fields .webhook-expectation-field { display:grid; gap:4px; }
      .webhook-expectation-fields fieldset { min-inline-size:0; margin:0; display:grid; grid-template-columns:1fr 1fr; gap:8px; }
      .webhook-expectation-fields fieldset label { min-height:26px; }
    </style>
    <form class="webhook-expectation-fields">
      <p>Recued checks for this event on the selected days and notifies you if it misses the cutoff. Checks start when you save or re-enable the webhook.</p>
      <label class="webhook-expectation-field">Event type <select name="event" required><option value="">Choose an event</option>
        ${ingress.selected_event_types.map(type => `<option value="${e(type)}">${e(type)}</option>`).join('')}
      </select></label>
      <fieldset><legend>Expected days</legend>${DAYS.map((day, value) => `<label>
        <input type="checkbox" name="day" value="${value}"${(saved?.weekdays ?? [1, 2, 3, 4, 5]).includes(value) ? ' checked' : ''}> ${day}
      </label>`).join('')}</fieldset>
      <label class="webhook-expectation-field">Cutoff <input type="time" name="cutoff" value="${e(saved?.cutoff ?? '09:00')}" required></label>
      <label class="webhook-expectation-field">Time zone <select name="zone" required>
        ${timezoneCatalog([selectedZone]).map(zone => `<option value="${e(zone)}">${e(zone)}</option>`).join('')}
      </select></label>
      <p role="alert" hidden></p>
    </form>`;
  const form = ui.body.querySelector<HTMLFormElement>('form')!;
  const event = form.querySelector<HTMLSelectElement>('[name=event]')!;
  event.value = saved?.event_type ?? ingress.selected_event_types[0] ?? '';
  form.querySelector<HTMLSelectElement>('[name=zone]')!.value = selectedZone;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const save = doc.createElement('button');
  save.type = 'button'; save.textContent = 'Save expectation';
  const remove = doc.createElement('button');
  remove.type = 'button'; remove.textContent = 'Remove expectation';
  if (saved) ui.actions.append(remove);
  let pending = false;
  const showError = (copy: string) => { error.textContent = copy; error.hidden = false; error.scrollIntoView?.({ block: 'nearest' }); };
  const persist = async (settings: WebhookDeliveryExpectationSettings | null): Promise<void> => {
    if (pending || !ui.alive()) return;
    pending = true;
    error.hidden = true;
    const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select'));
    for (const field of [...fields, save, remove, ui.cancel]) field.disabled = true;
    save.textContent = 'Saving…';
    try { await opts.save(settings); ui.close(); }
    catch (cause) { if (ui.alive()) showError(humanizeRpcError(cause)); }
    finally {
      pending = false;
      for (const field of [...fields, save, remove, ui.cancel]) field.disabled = false;
      save.textContent = 'Save expectation';
    }
  };
  form.addEventListener('submit', action => {
    action.preventDefault();
    const values = new FormData(form);
    const weekdays = values.getAll('day').map(Number);
    if (!weekdays.length) { showError('Choose at least one day.'); return; }
    void persist({ event_type: event.value, weekdays, cutoff: String(values.get('cutoff')), time_zone: String(values.get('zone')) });
  });
  save.addEventListener('click', () => form.requestSubmit());
  remove.addEventListener('click', () => { void persist(null); });
  ui.show();
  ui.actions.append(save);
  event.focus();
  return { close: ui.close, result: ui.result, pending: () => pending };
};
