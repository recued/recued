import type { RetainerMonthRequest, RetainerReminder } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { openMonthlyRetainers, retainerHours, type MonthlyRetainerCallers } from '../packs/monthly-retainers.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface TodayRetainerCallers extends MonthlyRetainerCallers {
  reminders(): Promise<{ reminders: RetainerReminder[] }>;
  dismiss(input: RetainerMonthRequest): Promise<{ dismissed: true }>;
}

export const RETAINER_REMINDER_OPEN = 'today-retainer-open';
export const RETAINER_REMINDER_DISMISS = 'today-retainer-dismiss';
export const RETAINER_REMINDER_REFRESH = 'today-retainer-refresh';

export function createTodayRetainerReminders(doc: Document, callers: TodayRetainerCallers | undefined,
  changed: () => void, returnFocus: (id: string) => void) {
  const lifetime = new AbortController();
  let rows: RetainerReminder[] = [];
  let error: string | undefined;
  let generation = 0;
  let dismissing = false;
  let dialog: ReturnType<typeof openMonthlyRetainers> | undefined;

  const load = async () => {
    if (!callers || dismissing || lifetime.signal.aborted) return;
    const token = ++generation;
    try {
      const { reminders } = await callers.reminders();
      if (lifetime.signal.aborted || token !== generation) return;
      if (error || JSON.stringify(reminders) !== JSON.stringify(rows)) {
        rows = reminders; error = undefined; changed();
      }
    } catch (err) {
      if (lifetime.signal.aborted || token !== generation) return;
      const failure = classifyRpcError(err);
      if (failure.code === 'unknown_method' || failure.code === 'method_not_found' || failure.code === 'not_configured') return;
      if (failure.copy !== error) { error = failure.copy; changed(); }
    }
  };

  const open = (id: string) => {
    const reminder = rows.find(row => row.engagement.id === id);
    if (!callers || !reminder || lifetime.signal.aborted || dialog || dismissing) return;
    const visit = openMonthlyRetainers(doc, callers, lifetime.signal, reminder);
    dialog = visit;
    void visit.result.then(async () => {
      dialog = undefined;
      await load();
      if (!lifetime.signal.aborted && doc.activeElement === doc.body) returnFocus(id);
    });
  };
  const dismiss = async (id: string) => {
    const reminder = rows.find(row => row.engagement.id === id);
    if (!callers || !reminder || lifetime.signal.aborted || dismissing) return;
    generation += 1; dismissing = true; changed();
    try {
      await callers.dismiss({ engagement_id: id, engagement_revision: reminder.engagement.revision, month: reminder.month });
      rows = rows.filter(row => row !== reminder);
      error = undefined;
    } catch (err) { error = classifyRpcError(err).copy; }
    finally {
      dismissing = false;
      if (!lifetime.signal.aborted) {
        changed();
        if (doc.activeElement === doc.body) returnFocus(id);
      }
    }
  };

  return {
    open, dismiss, load,
    busy: () => dismissing || dialog?.writing() === true,
    canClaimEmpty: () => rows.length === 0 && !error,
    render(action: string) {
      if (!rows.length && !error) return '';
      return `<section class="today-reminders" aria-label="Client retainers">
        <header class="today-reminders-header"><h2>Client retainers</h2></header>
        ${error ? `<p role="alert">${e(error)} <button type="button" ${action}="${RETAINER_REMINDER_REFRESH}">Retry</button></p>` : ''}
        ${rows.map(row => `<div class="today-retainer-reminder">
          <strong>${e(row.engagement.label)}</strong>
          <p>${e(retainerHours(row.used_minutes))} used of ${e(retainerHours(row.included_minutes))} · ${e(row.month)}</p>
          <div class="today-task-actions">
            <button type="button" ${action}="${RETAINER_REMINDER_OPEN}" data-retainer-engagement="${e(row.engagement.id)}">Review retainer</button>
            <button type="button" ${action}="${RETAINER_REMINDER_DISMISS}" data-retainer-engagement="${e(row.engagement.id)}"${dismissing ? ' disabled' : ''}>Dismiss reminder</button>
          </div>
        </div>`).join('')}
      </section>`;
    },
    dispose: () => lifetime.abort(),
  };
}
