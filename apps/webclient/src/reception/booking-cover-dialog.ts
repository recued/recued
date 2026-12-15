import {
  calendarWallClockCandidates, calendarWallClockValue, zoneOffsetMsAt,
  type BookingCoverApplyRequest, type BookingCoverApplyResult, type BookingCoverReview, type BookingCoverScope,
  type SchedulingLinkHost,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export interface BookingCoverCallers {
  review(input: BookingCoverScope): Promise<BookingCoverReview>;
  apply(input: BookingCoverApplyRequest): Promise<BookingCoverApplyResult>;
}

const coverTimeRange = (start: number, end: number, timeZone: string, includeTimeZone = false): string => {
  try {
    const crossesOffset = zoneOffsetMsAt(start, timeZone) !== zoneOffsetMsAt(end, timeZone);
    const format = new Intl.DateTimeFormat(undefined, includeTimeZone || crossesOffset
      ? { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        timeZoneName: crossesOffset ? 'shortOffset' : 'short', timeZone }
      : { dateStyle: 'medium', timeStyle: 'short', timeZone });
    return crossesOffset ? `${format.format(start)} to ${format.format(end)}` : format.formatRange(start, end);
  } catch {
    const options = { timeZone, includeSeconds: false };
    return `${formatClientDateTime(start, options)} to ${formatClientDateTime(end, options)}`;
  }
};

export const openBookingCoverDialog = (doc: Document, opts: {
  endpointId: string; timeZone: string; hosts: readonly SchedulingLinkHost[];
  callers: BookingCoverCallers; signal: AbortSignal;
}): Promise<null | void> => {
  const ui = createFilePickerDialog<void>(doc, 'Cover a staff absence', opts.signal);
  const dialog = ui.body.parentElement!;
  dialog.setAttribute('data-booking-cover', '');
  ui.cancel.textContent = 'Close';
  const style = doc.createElement('style');
  style.textContent = `
    .booking-cover label { display:grid; gap:4px; }
    .booking-cover input { min-width:0; min-height:36px; padding:6px 8px; font:inherit; color:inherit;
      border:1px solid var(--border,#888); border-radius:6px; background:var(--surface); }
    .booking-cover-appointments { margin-block-end:0; padding:0; list-style:none; }
    .booking-cover-appointments li { border-top:1px solid var(--border,#888); padding:10px 0; }
    .booking-cover-appointments p { margin-block:4px; }
    .booking-cover-appointments a { color:var(--accent); }
    .booking-cover-columns, .booking-cover-short-time { display:none; }
    .booking-cover-controls { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
    .booking-cover-summary, .booking-cover-feedback { flex-basis:100%; min-width:0; overflow-wrap:anywhere; }
    .booking-cover-summary { display:grid; gap:4px; }
    .booking-cover-summary p, [data-booking-cover] .booking-cover-feedback p { margin:0; }
    .booking-cover-counts { color:var(--fg-muted); }
    .booking-cover-feedback [role=alert] { color:var(--danger); }
    dialog[data-booking-cover][data-cover-reviewed] {
      max-height:min(max(80dvh,30rem),calc(100dvh - 32px));
    }
    [data-booking-cover] .booking-cover-controls :is([data-cover-action=apply],button[type=submit]):not(:disabled) {
      background:var(--accent); border-color:var(--accent); color:var(--on-accent);
    }
    @media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
      dialog[data-booking-cover][data-cover-reviewed] {
        width:min(72rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px);
      }
      [data-cover-reviewed] .booking-cover { --coverage-columns:minmax(0,1.1fr) minmax(0,1.5fr) minmax(12rem,1fr) 6.5rem; }
      [data-cover-reviewed] .booking-cover h3 { margin:0 0 8px; }
      .booking-cover-columns, .booking-cover-appointments li {
        display:grid; grid-template-columns:var(--coverage-columns); column-gap:16px; align-items:center;
        padding:8px 10px;
      }
      .booking-cover-columns {
        position:sticky; inset-block-start:0; z-index:1; font-weight:600; background:var(--surface);
      }
      .booking-cover-appointments { margin:0; }
      .booking-cover-appointments p { margin:0; }
      .booking-cover-appointments .booking-cover-short-time { display:inline; font-variant-numeric:tabular-nums; }
      .booking-cover-appointments .booking-cover-full-time, .booking-cover-appointments .booking-cover-select-label { display:none; }
      .booking-cover-appointments :is(a,select) { scroll-margin-block-start:3rem; }
      .booking-cover-appointments a { justify-self:end; }
      .booking-cover-appointments select {
        appearance:none; box-sizing:border-box; height:40px; min-width:0; padding-inline-end:27px;
      }
      .booking-cover-appointments label { position:relative; }
      .booking-cover-appointments label::after {
        content:""; position:absolute; inset-inline-end:14px; inset-block-start:15px; width:7px; height:7px;
        border:solid currentColor; border-width:0 1px 1px 0; transform:rotate(45deg); pointer-events:none;
      }
      [data-booking-cover][data-cover-reviewed] .file-picker-actions {
        display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px 20px; align-items:center;
        border-block-start:1px solid var(--border); padding-block-start:12px;
      }
      .booking-cover-feedback { grid-column:1 / -1; }
    }
  `;
  ui.body.before(style);
  const footer = doc.createElement('div');
  footer.style.display = 'contents';
  const controls = doc.createElement('div');
  controls.className = 'booking-cover-controls';
  controls.append(footer);
  const summary = doc.createElement('aside');
  summary.className = 'booking-cover-summary';
  summary.setAttribute('aria-label', 'Coverage summary');
  const scopeText = doc.createElement('p');
  const counts = doc.createElement('p');
  counts.className = 'booking-cover-counts';
  counts.setAttribute('aria-live', 'polite');
  summary.append(scopeText, counts);
  const feedback = doc.createElement('div');
  feedback.className = 'booking-cover-feedback';
  ui.actions.append(feedback, summary, controls);
  const formId = 'booking-cover-' + crypto.randomUUID();
  const initial = Math.ceil(Date.now() / 60_000) * 60_000;
  let absent = '';
  let start = calendarWallClockValue(initial, opts.timeZone);
  let end = calendarWallClockValue(initial + 4 * 60 * 60_000, opts.timeZone);
  let work: 'review' | 'apply' | null = null;
  let error = '';
  let stale = false;
  let reviewed: { input: BookingCoverScope; view: BookingCoverReview } | undefined;
  let result: BookingCoverApplyResult | undefined;
  let attempt: { signature: string; id: string } | undefined;
  const selected = new Map<string, string>();

  const action = (name: string, label: string, disabled = false) =>
    `<button type="button" data-cover-action="${name}"${work || disabled ? ' disabled' : ''}>${label}</button>`;
  const syncCounts = () => {
    if (!reviewed) return;
    const rows = reviewed.view.appointments;
    const unavailable = rows.filter(row => !row.candidates.length).length;
    const chosen = result?.transfers.length ?? selected.size;
    counts.textContent = rows.length
      ? `${chosen} ${result ? 'covered' : 'selected'} · ${rows.length - chosen - unavailable} left for review · ${unavailable} unavailable`
      : '';
    counts.hidden = !counts.textContent;
  };
  const syncFeedback = () => {
    const applied = result?.transfers.length;
    feedback.innerHTML = error ? `<p role="alert" tabindex="-1">${e(error)}</p>`
      : work ? `<p role="status">${work === 'apply' ? 'Applying coverage…' : 'Reviewing bookings…'}</p>`
      : applied !== undefined ? `<p role="status" tabindex="-1">${applied} ${applied === 1 ? 'appointment covered' : 'appointments covered'}. Team notices queued.</p>`
      : '';
    feedback.hidden = !feedback.firstElementChild;
  };
  const paint = (focus?: string) => {
    if (!ui.alive()) return;
    const busy = work !== null;
    ui.body.setAttribute('aria-busy', String(busy));
    const scroll = ui.body.scrollTop;
    const atEnd = scroll > 0 && ui.body.scrollHeight - ui.body.clientHeight - scroll <= 1;
    dialog.toggleAttribute('data-cover-reviewed', !!reviewed);
    summary.hidden = !reviewed;
    if (!reviewed) {
      ui.body.innerHTML = `<div class="booking-cover">
        <p>Use a time window already marked Busy on the teammate’s Outlook calendar.</p>
        <form id="${formId}" class="file-options">
          <label>Unavailable teammate<select name="absent" required${busy ? ' disabled' : ''}>
            <option value="">Choose a teammate</option>
            ${opts.hosts.map(host => `<option value="${e(host.email)}"${host.email === absent ? ' selected' : ''}>${e(host.name)}</option>`).join('')}
          </select></label>
          <label>Absence starts<input type="datetime-local" name="start" required value="${e(start)}"${busy ? ' disabled' : ''}></label>
          <label>Absence ends<input type="datetime-local" name="end" required value="${e(end)}"${busy ? ' disabled' : ''}></label>
        </form>
        <p>Times in ${e(opts.timeZone)}</p>
      </div>`;
      footer.innerHTML = `<button type="submit" form="${formId}"${busy ? ' disabled' : ''}>Review affected bookings</button>`;
    } else {
      const { input, view } = reviewed;
      const unavailableTeammate = opts.hosts.find(host => host.email === input.absent_email)?.name ?? input.absent_email;
      scopeText.textContent = `${unavailableTeammate} · ${coverTimeRange(input.start_at, input.end_at, view.time_zone)} · ${view.time_zone}`;
      syncCounts();
      const transferred = new Map(result?.transfers.map(transfer => [transfer.booking_id, transfer.new_host]) ?? []);
      ui.body.innerHTML = `<div class="booking-cover">
        <h3 tabindex="-1">Affected bookings</h3>
        ${view.appointments.length ? `<div class="booking-cover-columns" aria-hidden="true">
          <span>Booking</span><span>Time</span><span>Covering teammate</span><span></span>
        </div><ul class="booking-cover-appointments" aria-label="Affected bookings">
          ${view.appointments.map(row => {
            const href = serializeShellRoute('data', 'booking', row.booking_id);
            const time = formatClientDateTime(row.start_at, { timeZone: view.time_zone, includeSeconds: false });
            const through = formatClientDateTime(row.end_at, { timeZone: view.time_zone, includeSeconds: false });
            const covering = transferred.get(row.booking_id);
            return `<li>
              <strong>${e(row.title)}</strong>
              <p><span class="booking-cover-full-time">${e(time)} to ${e(through)}</span><span class="booking-cover-short-time">${e(coverTimeRange(row.start_at, row.end_at, view.time_zone, true))}</span></p>
              <div>${covering ? `<p>Covered by ${e(covering)}</p>`
                : result ? `<p>Needs attention</p>${row.candidates.length ? '' : '<p>No teammate available at this time</p>'}`
                : row.candidates.length ? `<label><span class="booking-cover-select-label">Covering teammate</span><select data-cover-booking="${e(row.booking_id)}"
                  aria-label="${e('Covering teammate for ' + row.title)}"${busy || stale ? ' disabled' : ''}>
                  <option value="">Leave for review</option>
                  ${row.candidates.map(candidate => `<option value="${e(candidate.email)}"${candidate.email === selected.get(row.booking_id) ? ' selected' : ''}>${e(candidate.name)}</option>`).join('')}
                </select></label>` : '<p>No teammate available at this time</p>'}</div>
              <a href="${e(href)}" target="_blank" rel="noopener noreferrer">Open booking</a>
            </li>`;
          }).join('')}
        </ul>` : '<p>No upcoming confirmed bookings for this teammate overlap the absence.</p>'}
      </div>`;
      footer.innerHTML = action('change', 'Change absence') + (stale ? action('review', 'Review again')
        : result || !view.appointments.some(row => row.candidates.length) ? ''
          : action('apply', error ? 'Retry coverage' : 'Apply coverage', !selected.size));
    }
    syncFeedback();
    ui.body.scrollTop = atEnd ? ui.body.scrollHeight : scroll;
    if (focus) {
      const target = dialog.querySelector<HTMLElement>(focus) ?? ui.cancel;
      target.focus({ preventScroll: ui.actions.contains(target) });
    }
  };
  const run = async (kind: 'review' | 'apply', task: () => Promise<void>) => {
    if (work || !ui.alive()) return;
    work = kind;
    error = '';
    ui.cancel.disabled = kind === 'apply';
    paint();
    try { await task(); }
    catch (cause) {
      if (ui.alive()) {
        const problem = classifyRpcError(cause);
        error = problem.copy;
        if (kind === 'apply') stale = problem.code === 'booking_cover_changed';
      }
    }
    finally {
      work = null;
      ui.cancel.disabled = false;
      paint(error ? '[role="alert"]' : result ? '[role="status"]' : 'h3');
    }
  };
  const load = (input: BookingCoverScope) => run('review', async () => {
    const view = await opts.callers.review(input);
    if (!ui.alive()) return;
    selected.clear();
    reviewed = { input, view };
    stale = false;
    attempt = result = undefined;
  });

  ui.body.addEventListener('submit', event => {
    event.preventDefault();
    if (work || reviewed) return;
    const form = ui.body.querySelector('form');
    if (!form) return;
    const values = new FormData(form);
    absent = String(values.get('absent') ?? '');
    start = String(values.get('start') ?? '');
    end = String(values.get('end') ?? '');
    const first = calendarWallClockCandidates(start, opts.timeZone);
    const last = calendarWallClockCandidates(end, opts.timeZone);
    if (first.length !== 1 || last.length !== 1 || first[0]! >= last[0]!) {
      error = 'Choose valid start and end times with the end after the start. Use times outside any repeated or skipped clock hour.';
      paint('[role="alert"]');
      return;
    }
    void load({ endpoint_id: opts.endpointId, absent_email: absent, start_at: first[0]!, end_at: last[0]! });
  });
  ui.body.addEventListener('change', event => {
    const select = event.target as HTMLSelectElement;
    const booking = select.dataset.coverBooking;
    if (!booking || work || stale || result) return;
    if (select.value) selected.set(booking, select.value);
    else selected.delete(booking);
    const apply = footer.querySelector<HTMLButtonElement>('[data-cover-action="apply"]');
    if (apply) {
      apply.disabled = selected.size === 0;
      apply.textContent = 'Apply coverage';
    }
    if (error) {
      error = '';
      syncFeedback();
    }
    syncCounts();
  });
  footer.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-cover-action]');
    if (!reviewed || work) return;
    if (button?.dataset.coverAction === 'change') {
      reviewed = result = attempt = undefined;
      error = '';
      stale = false;
      selected.clear();
      paint('select');
      return;
    }
    if (button?.dataset.coverAction === 'review') { void load(reviewed.input); return; }
    if (button?.dataset.coverAction !== 'apply' || stale || !selected.size || result) return;
    const { input, view } = reviewed;
    const transfers = view.appointments.flatMap(row => {
      const replacement_email = selected.get(row.booking_id);
      return replacement_email ? [{ booking_id: row.booking_id, revision: row.revision, replacement_email }] : [];
    });
    const signature = JSON.stringify([input, transfers]);
    if (attempt?.signature !== signature) attempt = { signature, id: crypto.randomUUID() };
    const request_id = attempt.id;
    void run('apply', async () => {
      const applied = await opts.callers.apply({ ...input, request_id, transfers });
      if (ui.alive()) result = applied;
    });
  });
  paint();
  ui.show();
  controls.append(ui.cancel);
  ui.body.querySelector<HTMLElement>('select')?.focus();
  return ui.result;
};
