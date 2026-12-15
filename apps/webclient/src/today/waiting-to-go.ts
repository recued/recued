/** D-410 slice 10 — "Waiting to go" in Today (§4.1, §17, §17.1): every call an AI automation holds for its time, which
 *  goes unless the owner stops it. Each says what it does, in which case (linked to its Chat, where its card can stop or
 *  change it), and when it goes. Stop answers its notice; Stop all, beside its automation's name, answers one of them
 *  with Stop all, which stops every call of that automation's still waiting, as the notice's own buttons do in
 *  Approvals: every answer still goes through its ask. One whose notice is not out yet (quiet hours) is not counting
 *  down: Stop all stops it too, and its case can.
 *
 *  ⚠ The answer is accepted whether or not its notice is still open (`notification.submitAnswer` answers `ok` and does
 *  nothing for a closed ask), so a Stop that arrives after its call went changes nothing, as the notice's own Stop
 *  does. Today therefore claims nothing after a Stop: it reads the list again, where a call too late to stop shows as
 *  going, and its case's log says which happened.
 *
 *  Read with Today, after each Stop, and whenever the server says what waits moved (`ai_automation.waiting_changed`).
 *  A server without the list (an older one answers `unknown_method`) has nothing to show: the section stays away. */
import {
  AI_AUTOMATION_NOTIFY_FIRST_OPTIONS, type AiAutomationWaitingItem, type AiAutomationWaitingList,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { notifyFirstGoesLine } from '@recued/ui-shared/approval-card';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface TodayWaitingCallers {
  /** `ai_automation.waiting.list`. */
  readonly list: () => Promise<AiAutomationWaitingList>;
  /** `notification.submitAnswer`: Stop or Stop all, the answer to a notice. */
  readonly answer: (args: { ask_id: string; option_id: string }) => Promise<unknown>;
}

export const TODAY_WAITING_STOP = 'today-waiting-stop';
export const TODAY_WAITING_STOP_ALL = 'today-waiting-stop-all';
export const TODAY_WAITING_REFRESH = 'today-waiting-refresh';
/** The section's heading, where focus goes once what a Stop stopped has left the list. */
export const TODAY_WAITING_HEADING_ATTR = 'data-today-waiting-heading';
/** Each item, by its held call. */
export const TODAY_WAITING_ITEM_ATTR = 'data-today-waiting-item';

const [STOP, STOP_ALL] = AI_AUTOMATION_NOTIFY_FIRST_OPTIONS;

export const TODAY_WAITING_STYLES = `
  .today-waiting-group + .today-waiting-group { margin-block-start:var(--wc-space-md, 16px); }
  .today-waiting-group > header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 8px; }
  .today-waiting-group > header > h3 { margin:12px 0 0; font-size:14px; font-weight:600; }
  .today-waiting-group > header > .today-task-actions { margin-block-start:6px; }
  .today-waiting-item { padding-block:8px; border-bottom:1px solid var(--border); overflow-wrap:anywhere; }
  .today-waiting-item:last-child { border-bottom:0; padding-block-end:0; }
  /* One run of text: in a phone's wrapping .today-meta flex box, the case's link and its line wrapped apart. */
  .today-waiting-item > p { display:block; margin:4px 0 0; line-height:1.35; }
`;

/** Where it stands: going now, when it goes, or that its notice is not out yet, so it is not counting down. */
export const todayWaitingLine = (item: AiAutomationWaitingItem, now: number): string => {
  if (item.state === 'going') return 'Going now';
  if (item.notice_ask_id === undefined) return 'Not counting down yet: you are told first, then it goes unless you stop it';
  return notifyFirstGoesLine(item.goes_at, now);
};

export const createTodayWaitingToGo = (opts: {
  callers?: TodayWaitingCallers; now: () => number; changed: () => void;
}) => {
  let items: AiAutomationWaitingItem[] = [], more = false, busy = false, disposed = false, generation = 0;
  let error: string | undefined;
  const load = async (): Promise<void> => {
    if (!opts.callers || disposed) return;
    const token = ++generation;
    try {
      const listed = await opts.callers.list();
      if (disposed || token !== generation) return;
      const next = [...listed.items];
      const nextMore = listed.more === true;
      if (error !== undefined || nextMore !== more || JSON.stringify(next) !== JSON.stringify(items)) {
        items = next; more = nextMore; error = undefined; opts.changed();
      }
    } catch (cause) {
      if (disposed || token !== generation) return;
      const code = classifyRpcError(cause).code;
      if (code === 'unknown_method' || code === 'not_configured') {
        if (items.length > 0 || error !== undefined) { items = []; more = false; error = undefined; opts.changed(); }
        return;
      }
      const message = humanizeRpcError(cause);
      if (message !== error) { error = message; opts.changed(); }
    }
  };
  /** Stop one through its notice, or with `all` every call of its automation's still waiting. A read already running
   *  is retired, so it cannot paint what the Stop changed; once the answer is in, the list is read again. */
  const stop = async (ask_id: string, all: boolean): Promise<void> => {
    if (!opts.callers || disposed || busy) return;
    generation += 1; busy = true; error = undefined; opts.changed();
    let answered = false;
    try {
      await opts.callers.answer({ ask_id, option_id: all ? STOP_ALL.id : STOP.id });
      answered = true;
    } catch (cause) {
      // Not "not stopped": the answer may have reached Recued before the reply was lost. The list, read again, says.
      error = `Recued did not confirm the Stop. ${humanizeRpcError(cause)}`;
    } finally {
      busy = false;
    }
    if (disposed) return;
    opts.changed();
    if (answered) await load();
  };
  const renderItem = (item: AiAutomationWaitingItem, actionAttr: string, now: number): string => {
    const where = item.chat_session_id === null ? ''
      : `<a href="#chat/session/${e(encodeURIComponent(item.chat_session_id))}">${e(item.case_name ?? 'Open the case')}</a>&nbsp;· `;
    const stop = item.notice_ask_id === undefined ? '' : `<div class="today-task-actions"><button type="button"
      ${actionAttr}="${TODAY_WAITING_STOP}" data-ask-id="${e(item.notice_ask_id)}"
      aria-label="${e(`Stop: ${item.what}${item.case_name !== undefined ? `, ${item.case_name}` : ''}`)}"${busy ? ' aria-disabled="true"' : ''}>${STOP.label}</button></div>`;
    return `<li class="today-waiting-item" ${TODAY_WAITING_ITEM_ATTR}="${e(item.hold_run_id)}">
      <strong>${e(item.what)}</strong>
      <p class="today-meta">${where}${e(todayWaitingLine(item, now))}</p>${stop}</li>`;
  };
  return {
    load,
    stop,
    busy: () => busy,
    canClaimEmpty: () => error === undefined && items.length === 0,
    render(actionAttr: string): string {
      if (items.length === 0 && error === undefined) return '';
      const now = opts.now();
      const groups = new Map<string, AiAutomationWaitingItem[]>();
      for (const item of items) groups.set(item.automation_id, [...(groups.get(item.automation_id) ?? []), item]);
      const grouped = [...groups.values()].map((group) => {
        const name = group[0]!.automation_name ?? 'AI automation';
        // Stop all stops every call of the automation's still waiting, a notice out or not; it answers one notice.
        const waiting = group.filter((item) => item.state === 'waiting');
        const through = waiting.find((item) => item.notice_ask_id !== undefined)?.notice_ask_id;
        const stopAll = waiting.length < 2 || through === undefined ? '' : `<div class="today-task-actions"><button type="button"
          ${actionAttr}="${TODAY_WAITING_STOP_ALL}" data-ask-id="${e(through)}" aria-label="${e(`Stop all: ${name}`)}"${busy ? ' aria-disabled="true"' : ''}>${STOP_ALL.label}</button></div>`;
        return `<div class="today-waiting-group"><header><h3>${e(name)}</h3>${stopAll}</header>
          <ul class="today-list">${group.map((item) => renderItem(item, actionAttr, now)).join('')}</ul></div>`;
      }).join('');
      return `<section class="today-reminders" aria-label="Waiting to go" data-today-waiting>
        <header class="today-reminders-header"><div><h2 tabindex="-1" ${TODAY_WAITING_HEADING_ATTR}>Waiting to go</h2>
          <p>Each goes at its time unless you stop it.</p></div></header>
        ${error !== undefined ? `<p role="alert">${e(error)} <button type="button" ${actionAttr}="${TODAY_WAITING_REFRESH}">Refresh</button></p>` : ''}
        ${grouped}
        ${more ? '<p class="today-meta">More are waiting than are shown here. Each is in its case.</p>' : ''}
      </section>`;
    },
    dispose(): void { disposed = true; generation += 1; },
  };
};
