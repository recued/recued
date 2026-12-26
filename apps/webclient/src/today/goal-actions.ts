/** D-419 §5.10. Today holds just the next actions on these records. It never reads a goal
 * or gives progress or client information to the agenda. */
import { DOCUMENT_INTAKE_ITEM, DOCUMENT_INTAKE_OWNER, type GoalAction, type GoalOpportunities } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { recordsRecordAddress } from '../data/records-navigation.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface TodayGoalCallers {
  list(): Promise<GoalOpportunities>;
  prepare(row: Extract<GoalAction, { kind: 'remind' }>, current: () => boolean, closed: () => void): Promise<{
    destroy(): void;
    hasInFlightWork(): boolean;
  } | undefined>;
}

const href = (row: GoalAction) => recordsRecordAddress({
  owner: row.kind === 'quote' ? { publisher: 'recued-core', pack_slug: 'quote-pipeline' } : DOCUMENT_INTAKE_OWNER,
  entity: row.kind === 'quote' ? 'quote' : row.kind === 'review' ? DOCUMENT_INTAKE_ITEM : 'request',
  id: row.id, expected_incarnation: row.incarnation,
});
const groups = [
  { kind: 'review', one: 'document awaits your review', many: 'documents await your review', link: 'Review file' },
  { kind: 'quote', one: 'quote expires within two days', many: 'quotes expire within two days', link: 'Review quote' },
  { kind: 'remind', one: 'request needs a reminder', many: 'requests need reminders', link: 'View request' },
] as const;

export const TODAY_GOAL_STYLES = `
.today-client-work details { overflow-wrap:anywhere; border-top:1px solid var(--border); }
.today-client-work summary { cursor:pointer; padding:12px 0; line-height:1.5; font-weight:550; }
.today-client-work summary::marker { color:var(--accent); }
.today-client-work ul { list-style:none; margin:0; padding:0; }
.today-client-work li { padding:6px 0; }
.today-client-work li + li { border-top:1px solid var(--border); }
.today-client-work li > span { display:block; font-size:var(--wc-font-small, 12px); margin-top:3px; color:var(--muted); }
.today-client-work .today-task-actions { margin-top:2px; }
`;

export const createTodayGoalActions = (callers: TodayGoalCallers | undefined, changed: () => void) => {
  let rows: readonly GoalAction[] = [], stopped = false, generation = 0, ready = !callers;
  let readingError = '', prepareError = '', opening = '';
  let modal: Awaited<ReturnType<TodayGoalCallers['prepare']>>;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const load = async () => {
    if (!callers || stopped) return;
    const token = ++generation;
    let next: readonly GoalAction[] = [], error = '';
    try {
      next = (await callers.list()).actions;
    } catch (err) {
      const { code, suppressible } = classifyRpcError(err);
      if (!suppressible && code !== 'unknown_method' && code !== 'not_configured') error = humanizeRpcError(err);
    }
    if (stopped || token !== generation) return;
    const repaint = !ready || readingError !== error || JSON.stringify(next) !== JSON.stringify(rows);
    rows = next; readingError = error; ready = true;
    if (repaint) changed();
  };
  const prepare = async (address: string) => {
    const row = rows.find(one => one.kind === 'remind' && href(one) === address);
    if (!callers || row?.kind !== 'remind' || opening || modal || stopped) return;
    opening = address; prepareError = ''; changed();
    try {
      modal = await callers.prepare(row, () => !stopped, () => {
        modal = undefined; opening = '';
        if (!stopped) { changed(); void load(); }
      });
    } catch (err) {
      prepareError = humanizeRpcError(err);
      await load();
    } finally {
      // Leave the opener in place while the dialog owns focus.
      if (!modal) { opening = ''; if (!stopped) changed(); }
    }
  };
  return {
    load, prepare,
    retry() { prepareError = ''; changed(); void load(); },
    refreshSoon() {
      if (stopped || soon !== undefined) return;
      soon = setTimeout(() => { soon = undefined; void load(); }, 250);
    },
    ready: () => ready,
    busy: () => modal?.hasInFlightWork() === true,
    canClaimEmpty: () => !readingError && !prepareError && !rows.length,
    render(attr: string, expanded: ReadonlySet<string>, returning?: string): string {
      const error = readingError || prepareError;
      if (!rows.length && !error) return '';
      return `<section class="today-reminders today-client-work" aria-label="Client work">
        <header class="today-reminders-header"><h2>Client work</h2></header>
        ${error ? `<p role="alert">${e(error)} <button type="button" ${attr}="today-client-refresh">Refresh</button></p>` : ''}
        ${groups.map(group => {
          const items = rows.filter(one => one.kind === group.kind);
          if (!items.length) return '';
          const open = expanded.has(group.kind) || (returning && items.some(one => href(one) === returning));
          return `<details data-today-goal-group="${group.kind}"${open ? ' open' : ''}>
            <summary>${items.length} ${items.length === 1 ? group.one : group.many}</summary>
            <ul>${items.map(row => {
              const address = href(row);
              return `<li><strong>${e(row.label)}</strong><span>${e(row.detail)}</span>
                <div class="today-task-actions">
                  <a data-today-client-link href="${e(address)}" aria-label="${group.link} for ${e(row.label)} · ${e(row.detail)}">${group.link}</a>
                  ${row.kind === 'remind' ? `<button type="button" ${attr}="today-client-prepare" data-today-request="${e(address)}"
                    aria-label="Prepare reminder for ${e(row.label)} · ${e(row.detail)}" aria-disabled="${!!opening}">${opening === address ? 'Checking…' : 'Prepare reminder'}</button>` : ''}
                </div></li>`;
            }).join('')}</ul></details>`;
        }).join('')}
      </section>`;
    },
    dispose() { stopped = true; generation++; clearTimeout(soon); modal?.destroy(); },
  };
};
