import { formatReminderWhen, readReminderEventReference, type CalendarEventDetails, type CalendarFollowUpPromptRequest,
  type PromptSchedule, type ReminderEventReference } from '@recued/contracts';
import { calendarFollowUpIssueText, calendarFollowUpPromptStatus, calendarFollowUpTimingText } from '../automation/calendar-follow-up-prompt.js';
import { promptScheduleHref, readPromptSchedules } from '../automation/prompt-search.js';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeChatAnswerAddress, serializeChatPlanAddress, serializeChatSessionAddress } from '../shell/route.js';

export type CalendarFollowUpPromptCaller = (request: CalendarFollowUpPromptRequest) => Promise<PromptSchedule | PromptSchedule[]>;

export const openCalendarFollowUpPromptDialog = (doc: Document, event: CalendarEventDetails, anchor: ReminderEventReference,
  call: CalendarFollowUpPromptCaller, signal: AbortSignal): Promise<null> => {
  const now = Date.now();
  const ui = createFilePickerDialog<never>(doc, 'Schedule a follow-up prompt', signal);
  const addText = (tag: 'p' | 'h3', text: string, parent: HTMLElement) => {
    const el = doc.createElement(tag); el.textContent = text; parent.append(el); return el;
  };
  const matches = (row: PromptSchedule) =>
    JSON.stringify(readReminderEventReference(row.calendar_follow_up?.event)) === JSON.stringify(readReminderEventReference(anchor));
  const read = (raw: unknown) => {
    const rows = readPromptSchedules(raw);
    if (rows.some(row => !matches(row))) throw new Error('The response did not match this event. Refresh and try again.');
    return rows;
  };
  const timezone = (() => {
    try { new Intl.DateTimeFormat('en', { timeZone: event.timezone }).format(0); return event.timezone; }
    catch { return 'UTC'; }
  })();
  const eventTitle = event.summary.trim() || 'Untitled event';
  addText('p', eventTitle, ui.body);
  const list = doc.createElement('section'); ui.body.append(list);
  const feedback = addText('p', 'Checking for scheduled follow-ups…', ui.body);
  feedback.setAttribute('role', 'status'); feedback.tabIndex = -1;
  const reload = doc.createElement('button'); reload.type = 'button'; reload.textContent = 'Refresh follow-ups';
  ui.body.append(reload); reload.hidden = true;

  const form = doc.createElement('form'); form.id = 'calendar-follow-up-' + crypto.randomUUID();
  form.className = 'calendar-follow-up-fields'; ui.body.append(form);
  form.hidden = true;
  const fields = doc.createElement('fieldset'); fields.disabled = true; form.append(fields);
  const field = (name: string, input: HTMLInputElement | HTMLTextAreaElement) => {
    const label = doc.createElement('label'); label.textContent = name; label.append(input); fields.append(label);
  };
  const title = doc.createElement('input'); title.type = 'text'; title.required = true; title.maxLength = 160;
  title.value = ('Follow up on ' + eventTitle).slice(0, 160); field('Title', title);
  const prompt = doc.createElement('textarea'); prompt.required = true; prompt.maxLength = 32000; prompt.rows = 4;
  field('Request to run', prompt);
  const delay = doc.createElement('input'); delay.type = 'number'; delay.inputMode = 'numeric';
  delay.required = true; delay.min = '1'; delay.max = '10080'; delay.step = '1'; delay.value = '30';
  field('Minutes after the event ends', delay);
  const notify = doc.createElement('input'); notify.type = 'checkbox';
  const notifyLabel = doc.createElement('label'); notifyLabel.append(notify, doc.createTextNode('Notify me when it’s done'));
  fields.append(notifyLabel);
  const preview = addText('p', '', form);
  delay.addEventListener('input', () => showTiming());
  addText('p', 'The run follows changes to this event. Actions that need approval will still ask.', form);
  const styles = doc.createElement('style');
  styles.textContent = `[data-chat-file-picker] .calendar-follow-up-fields fieldset{display:grid;gap:12px;margin:0;padding:0;border:0;min-width:0}
    [data-chat-file-picker] .calendar-follow-up-fields label:has(input:not([type=checkbox]),textarea){display:grid}
    [data-chat-file-picker] .calendar-follow-up-fields :is(input:not([type=checkbox]),textarea){box-sizing:border-box;width:100%;padding:8px;font:inherit;
      background:var(--surface,#fff);color:var(--fg,#222);border:1px solid var(--border,#888);border-radius:6px}
    [data-chat-file-picker] .calendar-follow-up-fields textarea{resize:vertical;min-height:4em}
    [data-chat-file-picker] .calendar-follow-up-results li + li{margin-top:10px}
    [data-chat-file-picker] .calendar-follow-up-results p{margin:4px 0}`;
  ui.body.append(styles);
  const save = doc.createElement('button'); save.type = 'submit'; save.setAttribute('form', form.id);
  save.textContent = 'Schedule follow-up'; save.disabled = true; save.hidden = true;
  let rows: PromptSchedule[] = [];
  let submitting = false;
  let request: Extract<CalendarFollowUpPromptRequest, { action: 'create' }> | undefined;
  const showTiming = () => {
    const at = event.end_at + delay.valueAsNumber * 60_000;
    preview.textContent = delay.validity.valid && Number.isFinite(new Date(at).getTime())
      ? `Expected run ${formatReminderWhen(at, timezone, now)}` : '';
  };
  showTiming();

  const link = (text: string, href: string) => {
    const a = doc.createElement('a'); a.textContent = text; a.href = href;
    a.addEventListener('click', () => ui.close()); return a;
  };
  const renderRows = () => {
    list.replaceChildren();
    if (!rows.length) return;
    addText('h3', 'Scheduled follow-ups', list);
    const items = doc.createElement('ul'); items.className = 'calendar-follow-up-results'; list.append(items);
    for (const row of rows) {
      const item = doc.createElement('li');
      const title = doc.createElement('strong'); title.textContent = row.title;
      item.append(title);
      addText('p', `${calendarFollowUpPromptStatus(row)} · ${calendarFollowUpTimingText(row.calendar_follow_up!)}`, item);
      if (row.next_run_at !== null) addText('p', `Next run ${formatReminderWhen(row.next_run_at, row.time_zone, now)}`, item);
      if (row.calendar_issue) addText('p', calendarFollowUpIssueText(row.calendar_issue), item);
      item.append(link('Open scheduled prompt', promptScheduleHref(row.schedule_id)));
      const target = row.pending_approvals ?? row.pending_work ?? row.last_outcome;
      if (target?.plan_id || target?.message_id || row.last_status === 'completed') {
        const href = target?.plan_id ? serializeChatPlanAddress({ sessionId: row.session_id, planId: target.plan_id,
          ...(target.message_id ? { messageId: target.message_id } : {}) })
          : target?.message_id ? serializeChatAnswerAddress({ sessionId: row.session_id, messageId: target.message_id })
            : serializeChatSessionAddress({ sessionId: row.session_id });
        item.append(doc.createTextNode(' · '), link('View result', href));
      }
      items.append(item);
    }
  };
  const load = async () => {
    reload.disabled = true;
    feedback.textContent = 'Checking for scheduled follow-ups…';
    try {
      const found = read(await call({ action: 'list', event: anchor }));
      if (!ui.alive()) return;
      rows = found; renderRows();
      const cancelled = event.status === 'cancelled';
      form.hidden = save.hidden = cancelled;
      fields.disabled = save.disabled = cancelled;
      feedback.textContent = cancelled ? 'This event was cancelled.' : '';
      if (!cancelled && doc.activeElement === ui.cancel) prompt.focus();
    } catch (failure) {
      if (ui.alive()) {
        feedback.textContent = humanizeRpcError(failure);
        reload.hidden = false;
      }
    } finally { if (ui.alive()) reload.disabled = false; }
  };
  reload.addEventListener('click', () => { void load(); });
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (submitting || !ui.alive() || !request && (!title.value.trim() || !prompt.value.trim())) {
      if (!prompt.value.trim()) prompt.focus();
      return;
    }
    request ??= { action: 'create', event: anchor, title: title.value.trim(), prompt: prompt.value.trim(), time_zone: timezone,
      minutes_after_end: delay.valueAsNumber, notify_on_done: notify.checked, creation_id: crypto.randomUUID() };
    submitting = save.disabled = fields.disabled = ui.cancel.disabled = true;
    reload.hidden = true;
    feedback.textContent = 'Scheduling follow-up…';
    void call(request).then(result => {
      if (!ui.alive()) return;
      const [saved] = read([result]);
      if (!saved || !saved.calendar_follow_up) throw new Error('The saved follow-up could not be confirmed.');
      rows = [saved, ...rows.filter(row => row.schedule_id !== saved.schedule_id)];
      renderRows();
      form.hidden = save.hidden = true;
      ui.cancel.textContent = 'Close';
      feedback.textContent = 'Follow-up scheduled.';
      feedback.focus({ preventScroll: true });
    }).catch(failure => {
      if (!ui.alive()) return;
      if (['bad_request', 'resource_changed', 'conflict', 'unauthorized', 'forbidden', 'not_configured', 'unknown_method']
        .includes(classifyRpcError(failure).code ?? '')) request = undefined;
      fields.disabled = request !== undefined;
      save.textContent = request ? 'Retry schedule' : 'Schedule follow-up';
      feedback.textContent = request ? humanizeRpcError(failure) + ' Retry uses the same request.' : humanizeRpcError(failure);
      feedback.focus();
    }).finally(() => {
      if (ui.alive()) submitting = save.disabled = ui.cancel.disabled = false;
    });
  });
  ui.show(); ui.actions.append(save);
  void load();
  return ui.result;
};
