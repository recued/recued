import type { DeletedWorkEntry, DeletedWorkKind } from '@recued/contracts';
import { escapeHtml as e, formatClientDateTime, renderActionIcon } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';

export const CONTROL = 'data-deleted-work-control';
export const restoreControl = (item: DeletedWorkEntry): string =>
  `restore:${JSON.stringify([item.kind, item.id, item.deletion_id])}`;
export const workTitle = (item: DeletedWorkEntry): string => item.title?.trim() || `Untitled ${item.kind}`;
export type WorkFilter = 'all' | DeletedWorkKind;
export type RestoreOutcome = { item: DeletedWorkEntry; state: 'restored' }
  | { item: DeletedWorkEntry; state: 'failed'; message: string; refreshRequired: boolean };

interface DeletedWorkView {
  available: boolean;
  rows: DeletedWorkEntry[];
  checked: number;
  outcomes: Map<string, RestoreOutcome>;
  query: string;
  filter: WorkFilter;
  targeted?: DeletedWorkKind;
  newer: boolean;
  reading: boolean;
  restoring?: string;
  loaded: boolean;
  more: boolean;
  error?: string;
  notice: string;
  changedKey?: string;
}

const kindName = { task: 'Task', note: 'Note' } as const;
const filters = { all: 'All', note: 'Notes', task: 'Tasks' } as const;
const glyph = { task: renderActionIcon('task'), note: renderActionIcon('note') };
const undo = renderActionIcon('undo');

const renderRows = (view: DeletedWorkView, disabled: string) => {
  // Only show record references when the title, type and time still tie.
  // Never use the position in a filtered list as an item's identity.
  const groups = new Map<string, number>();
  const entries = view.rows.map(item => {
    const label = workTitle(item);
    const when = formatClientDateTime(item.deleted_at);
    const group = JSON.stringify([item.kind, label, when]);
    groups.set(group, (groups.get(group) ?? 0) + 1);
    return { item, label, when, group };
  });
  return entries.map(({ item, label, when, group }) => {
    const key = restoreControl(item);
    const outcome = view.outcomes.get(key);
    const restored = outcome?.state === 'restored';
    const failed = outcome?.state === 'failed';
    const command = failed ? outcome.refreshRequired ? 'Refresh list' : 'Retry restore' : 'Restore';
    const reference = groups.get(group)! > 1 ? ` · ID ${item.id}` : '';
    const name = `${command} ${label}, ${item.kind}, deleted ${when}${reference}`;
    const highlighted = view.targeted || key === view.changedKey;
    return `<li class="data-deleted-work-row${highlighted ? ' is-review' : ''}${restored ? ' is-restored' : ''}"
        tabindex="-1" ${CONTROL}="row:${e(key)}">
      <div class="data-deleted-work-title">
        <span class="data-deleted-kind" data-kind="${item.kind}">${glyph[item.kind]}${kindName[item.kind]}</span>
        <strong>${e(label)}</strong>
        ${restored ? `<span class="data-deleted-work-restored" role="status">${renderActionIcon('check')}Restored</span>` : ''}
      </div>
      <div class="data-deleted-work-meta">Deleted ${e(when)}${e(reference)}</div>
      ${restored
        ? `<a class="data-button data-deleted-work-action" ${CONTROL}="${e(key)}"${disabled}
            href="${e(serializeShellRoute('data', item.kind, item.id))}">Open ${item.kind}${renderActionIcon('chevron-right')}</a>`
        : `<button type="button" class="data-button data-deleted-work-action" ${CONTROL}="${e(key)}" aria-label="${e(name)}"${disabled}>
            ${failed ? renderActionIcon('refresh') : undo}${view.restoring === key ? 'Restoring…' : command}</button>`}
      ${key === view.changedKey && view.notice ? `<p class="data-deleted-message" role="status">${e(view.notice)}</p>` : ''}
      ${failed ? `<p role="alert" class="data-error data-deleted-work-feedback">${e(outcome.message)}</p>` : ''}
    </li>`;
  }).join('');
};

export const renderDeletedWork = (view: DeletedWorkView): string => {
  const section = '<section class="data-deleted-work" aria-label="Recently deleted work">';
  if (!view.available) return `${section}<p>Recently deleted work is unavailable here.</p></section>`;
  const { rows, checked, filter, query, newer, more, reading, targeted, error } = view;
  const busy = reading || !!view.restoring;
  const disabled = busy ? ' aria-disabled="true"' : '';
  const filtered = filter !== 'all' || !!query.trim();
  const count = filtered ? `${rows.length} of ${checked} shown` : `${checked} loaded`;
  const summary = !view.loaded ? reading ? 'Loading…' : error ? 'Couldn’t load items' : ''
    : reading ? 'Checking…' : targeted ? `Linked ${targeted}` : count;
  const empty = rows.length || !view.loaded || reading || error ? ''
    : targeted ? more ? `The linked ${targeted} isn’t in the first ${checked} items. Keep looking in older items.`
      : `The linked ${targeted} is no longer in the list of items you can restore.`
    : filtered ? more ? `No matches in the first ${checked} items. Older items are still available.` : 'No deleted items match these filters.'
    : 'There are no deleted notes or one-off tasks to restore.';
  const footer = error || more && (!targeted || !rows.length) || reading && view.loaded;
  const partial = more && !targeted && !reading && !error;
  return `${section}
    <p class="data-deleted-scope">Restore local notes and one-off tasks.</p>
    ${targeted ? '' : `<div class="data-deleted-tools">
      <label class="data-deleted-find">${renderActionIcon('search')}
        <input id="data-deleted-search" type="search" aria-label="Search deleted titles" placeholder="Search deleted titles" autocomplete="off"
          ${CONTROL}="search" value="${e(query)}"${view.restoring ? ' readonly' : ''}>
      </label>
      <div class="data-deleted-filters" role="group" aria-label="Item type">
        ${Object.entries(filters).map(([kind, label]) => `<button type="button" ${CONTROL}="${kind}" aria-pressed="${kind === filter}"${view.restoring ? ' aria-disabled="true"' : ''}>${label}</button>`).join('')}
      </div>
    </div>`}
    <div class="data-deleted-summary" tabindex="-1" ${CONTROL}="summary">
      <span aria-live="polite" aria-atomic="true">${e(summary)}${partial ? '<span class="data-deleted-older">More available</span>' : ''}</span>
      ${filtered || targeted ? `<button type="button" ${CONTROL}="clear"${view.restoring ? ' aria-disabled="true"' : ''}>${targeted ? 'Show all' : 'Clear filters'}</button>` : ''}
      <button type="button" class="data-deleted-refresh${newer ? ' has-new' : ''}" ${CONTROL}="refresh"${disabled}>
        ${renderActionIcon('refresh')}<span aria-live="polite">${newer ? 'Show new items' : 'Refresh'}</span>
      </button>
    </div>
    ${view.notice && !rows.some(item => restoreControl(item) === view.changedKey) ? `<p class="data-deleted-message" tabindex="-1" ${CONTROL}="message" role="status">${e(view.notice)}</p>` : ''}
    ${empty ? `<p class="data-deleted-empty" role="status">${e(empty)}</p>` : ''}
    ${rows.length ? `<ul role="list" aria-label="Recently deleted items">${renderRows(view, disabled)}</ul>` : ''}
    ${footer ? `<div class="data-deleted-page">
      ${error ? `<p class="data-error" role="alert">${e(error)}${checked ? ` ${checked} items still loaded.` : ''}</p>` : ''}
      <button type="button" class="data-button" ${CONTROL}="${error ? 'retry' : 'more'}"${disabled}>
        ${reading ? 'Loading…' : error ? 'Retry' : targeted || filtered ? 'Check older items' : 'Load more'}
      </button>
    </div>` : ''}
  </section>`;
};

export const DELETED_WORK_STYLES = `
.data-delete-work-menu summary { cursor:pointer; }
.data-delete-work-menu button { display:block; margin-block-start:.25rem; }
.data-deleted-work {
  max-inline-size:65rem; min-width:0; container:deleted / inline-size; overflow-wrap:anywhere;
  --deleted-muted:color-mix(in srgb, var(--fg) 14%, var(--fg-muted));
  --deleted-control:36px;
}
.data-deleted-scope { color:var(--deleted-muted); font-size:14px; margin:0 0 12px; }
.data-deleted-tools { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:12px; }
.data-deleted-find { position:relative; display:flex; min-width:0; align-items:center; }
.data-deleted-find svg { position:absolute; left:14px; color:var(--fg-muted); pointer-events:none; }
#data-deleted-search {
  min-width:0; width:100%; min-height:46px; box-sizing:border-box; padding:8px 12px 8px 40px;
  border:1px solid var(--border-strong); border-radius:9px; background:var(--surface); color:var(--fg); font:inherit; font-size:16px;
}
.data-deleted-filters { display:flex; min-width:15rem; gap:2px; padding:3px; background:var(--surface-sunk); border:1px solid var(--border); border-radius:10px; }
.data-deleted-filters button, .data-deleted-summary button {
  background:transparent; border:1px solid transparent; border-radius:7px; color:var(--deleted-muted); cursor:pointer;
  min-height:var(--deleted-control); font:inherit; font-size:14px; font-weight:550; padding:5px 12px;
}
.data-deleted-filters button { flex:1; white-space:nowrap; }
.data-deleted-filters [aria-pressed="true"] {
  background:var(--surface); border-color:var(--border); color:var(--accent);
  box-shadow:0 1px 2px #0001;
}
.data-deleted-summary {
  display:flex; gap:6px; align-items:center; padding:6px 0; color:var(--deleted-muted); font-size:13px;
  border-bottom:1px solid var(--border-strong); background:var(--surface);
}
.data-deleted-summary > span { flex:1; }
.data-deleted-older::before { content:" · "; }
.data-deleted-summary button { display:inline-flex; gap:6px; align-items:center; justify-content:center; padding-inline:8px; font-size:13px; color:var(--accent); }
/* Reserve the same slot for both labels so new arrivals cannot move a Restore button. */
.data-deleted-summary .data-deleted-refresh { justify-content:flex-end; min-inline-size:10.8em; }
.data-deleted-summary .has-new { background:var(--accent-weak); }
.data-deleted-summary svg, .data-deleted-work-row svg { flex:none; width:16px; height:16px; }
.data-deleted-work ul { list-style:none; margin:0; padding:0; }
.data-deleted-work-row {
  display:grid; grid-template-columns:minmax(0,1fr) 17rem minmax(7rem,max-content); gap:6px 18px; align-items:center; padding:12px 8px;
  border-bottom:1px solid var(--border); scroll-margin-block:68px 10px;
}
.data-deleted-work-row.is-review { background:var(--accent-weak); box-shadow:inset 3px 0 var(--accent); }
.data-deleted-work-title { display:grid; grid-template-columns:5rem minmax(0,1fr); gap:4px 14px; align-items:center; font-size:15px; }
.data-deleted-work-title strong { font-weight:600; line-height:1.35; }
.data-deleted-kind, .data-deleted-work-restored {
  display:inline-flex; align-items:center; gap:6px; font-size:13px; font-weight:550; color:var(--accent);
}
.data-deleted-kind[data-kind="task"] { color:var(--fg); }
.data-deleted-work-restored { grid-column:2; }
.data-deleted-work-meta { justify-self:end; color:var(--deleted-muted); font-size:13px; line-height:1.45; font-variant-numeric:tabular-nums; max-inline-size:20rem; }
.data-deleted-work .data-deleted-work-row .data-deleted-work-action {
  justify-self:end; display:inline-flex; align-items:center; gap:6px; min-block-size:var(--deleted-control); box-sizing:border-box;
  max-inline-size:100%; text-decoration:none; font-weight:550; color:var(--accent); border-color:color-mix(in srgb,var(--accent) 32%,var(--border));
  border-radius:8px; scroll-margin-block:68px 8px;
}
.data-deleted-work-row .data-deleted-work-feedback { grid-column:1 / -1; margin:0; font-size:14px; }
.data-deleted-message, .data-deleted-empty { font-size:14px; line-height:1.5; margin:12px 0; scroll-margin-top:68px; }
.data-deleted-work-row .data-deleted-message { grid-column:1 / -1; margin:2px 0; }
.data-deleted-empty { text-align:center; padding:28px 12px; color:var(--deleted-muted); }
.data-deleted-page { display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:center; padding:14px 0; scroll-margin-block:70px 12px; }
.data-deleted-page .data-error { margin:0; font-size:14px; }
.data-deleted-work .data-deleted-page button { min-height:var(--deleted-control); padding-inline:20px; font-weight:550; }
.data-deleted-work :is(button,input,a):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.data-deleted-work [tabindex="-1"]:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
@media (hover:hover) {
  .data-deleted-work-row:hover, .data-deleted-work .data-deleted-work-action:hover, .data-deleted-summary button:hover { background:var(--accent-weak); }
  .data-deleted-filters button:hover { color:var(--accent); }
}
@media (pointer:coarse) { .data-deleted-work { --deleted-control:44px; } }
@media (min-height:520px) {
  .data-deleted-summary { position:sticky; inset-block-start:0; z-index:2; }
}
@container deleted (max-width:820px) {
  .data-deleted-work-row { grid-template-columns:minmax(0,1fr) auto; gap:4px 12px; padding:12px 4px; }
  .data-deleted-work-title { display:flex; flex-wrap:wrap; gap:4px 10px; }
  .data-deleted-work-meta { grid-column:1; justify-self:start; max-inline-size:none; }
  .data-deleted-work-action { grid-column:2; grid-row:1 / 3; }
}
@container deleted (max-width:560px) {
  .data-deleted-tools { grid-template-columns:minmax(0,1fr); gap:8px; }
  .data-deleted-filters { min-width:0; }
  .data-deleted-kind { font-size:12px; gap:4px; }
  .data-deleted-work-title strong { flex-basis:100%; order:-1; }
  .data-deleted-work-meta { font-size:12px; }
  .data-deleted-summary:has([${CONTROL}="clear"]) .data-deleted-older { display:block; }
  .data-deleted-summary:has([${CONTROL}="clear"]) .data-deleted-older::before { content:none; }
  .data-deleted-older { font-size:12px; }
  .data-deleted-summary button { padding-inline:5px; }
  .data-deleted-summary .data-deleted-refresh { min-inline-size:10.6em; }
  .data-deleted-work-row { padding-inline:4px; }
  .data-deleted-work-row.is-review { padding-inline-start:10px; }
}
@media(max-width:320px) {
  [data-compact-navigation="true"]:has(.data-deleted-work) .rq-navigation { flex-direction:column; align-items:stretch; }
  [data-compact-navigation="true"]:has(.data-deleted-work) .data-collection-header { width:100%; }
}
@container deleted (max-width:340px) {
  .data-deleted-work-row { grid-template-columns:minmax(0,1fr); gap:6px; }
  .data-deleted-work .data-deleted-work-row .data-deleted-work-action { grid-column:1; grid-row:auto; justify-self:start; }
  .data-deleted-summary { flex-wrap:wrap; gap:2px; position:static; }
  .data-deleted-summary > span { flex:1 1 88px; }
  .data-deleted-older { display:block; }
  .data-deleted-older::before { content:none; }
  .data-deleted-filters button { padding-inline:4px; }
}
`;
