/** D-145 PA6 — list-view renderer.
 *
 *  Pure HTML. Walks the host-supplied `WorkEntityListRow[]` and emits
 *  one row per entity with a primary-text + secondary-text + metadata
 *  triple per kind. In All-Sources mode (`show_source_label: true`),
 *  each row carries the Source's display label so the user knows
 *  which Source each entity came from.
 *
 *  The host wires:
 *    - `data-action="search-work-entities"` on the search input
 *      (`change` / `input` event)
 *    - `data-action="open-edit-work-entity"` on each row
 *      (`click` event); `data-entity-id` carries the row id;
 *      `data-source-id` carries the row's Source id.
 *
 *  Spec: D-145 § Phase PA6 (List/search view per Source).
 */

import {
  BOOKING_LIFECYCLE_STATES,
  dueDayIso,
  type WorkEntity,
  type WorkEntityKind,
  type WorkEntityListRow,
  type WorkEntityListViewProps,
} from '@recued/contracts';
import { e, timeAgo } from '../template.js';
import { renderActionIcon } from '../icon-render.js';
import { commitmentCounterpartyLabel, commitmentDeadlineLabel, commitmentDirectionLabel, commitmentStatusLabel } from './commitment-reader.js';
import { renderTaskBlockers } from './task-blockers.js';

/** YYYY-MM-DD — locale-stable for list rendering.
 *
 *  ⛔ A due at UTC midnight names a DAY (`due-day.ts`) and prints as that date.
 *  Any other due is an instant, and prints as the date it falls on HERE — the
 *  UTC date put a Sunday-evening deadline in Pacific time on Monday, and the
 *  filter hint below promises local dates. */
const formatDate = (ts: number | undefined): string => {
  if (ts === undefined || ts === 0) return '';
  const day = dueDayIso(ts);
  if (day !== null) return day;
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

/** D-210 A.2 — a booking's slot, for a human reading their own list.
 *
 *  ⚠ LOCAL zone, unlike `formatDate` above, and deliberately. That helper
 *  chose UTC for locale-stable list rendering, which is right for a due
 *  DATE. A booking is an APPOINTMENT: showing 14:00 to an owner whose
 *  appointment is at 16:00 does not make the list stable, it makes it
 *  wrong, and wrong in the direction where somebody misses a customer.
 *
 *  ⏭ The row carries no timezone of its own — only the endpoint's
 *  `available_window_definition.tz` does, and it is never copied onto the
 *  booking. So this renders the VIEWER's wall clock, which is correct for
 *  the single-owner case and is the open question for any other.
 *
 *  The end is rendered time-only when it lands on the same local day —
 *  "14:00–15:00" is how an appointment reads; repeating the date is noise. */
const formatSlot = (start: number, end: number): string => {
  const s = new Date(start);
  const eD = new Date(end);
  const day = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate(),
    ).padStart(2, '0')}`;
  const clock = (d: Date): string =>
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = day(s) === day(eD);
  return sameDay
    ? `${day(s)} ${clock(s)}–${clock(eD)}`
    : `${day(s)} ${clock(s)} – ${day(eD)} ${clock(eD)}`;
};

const truncate = (s: string, max: number): string => {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
};

interface RowText {
  primary: string;
  secondary?: string;
  meta?: string;
}

const rowTextForTask = (entity: WorkEntity & { _kind: 'task' }): RowText => ({
  primary: entity.title,
  secondary: entity.body !== undefined ? truncate(entity.body, 80) : undefined,
  meta: [
    entity.done ? 'Done' : '',
    entity.due_at !== undefined ? `Due ${formatDate(entity.due_at)}` : '',
    entity.priority !== undefined ? `Priority ${entity.priority}` : '',
  ]
    .filter((s) => s !== '')
    .join(' · '),
});

const rowTextForNote = (entity: WorkEntity & { _kind: 'note' }): RowText => ({
  primary: entity.title?.trim() || truncate(entity.body, 60),
  secondary:
    Boolean(entity.title?.trim()) && entity.body !== ''
      ? truncate(entity.body, 80)
      : undefined,
  meta: `Updated ${timeAgo(entity.last_user_action_at)}`,
});

const rowTextForCommitment = (
  entity: WorkEntity & { _kind: 'commitment' },
  counterpartyLabel?: string,
): RowText => ({
  primary: entity.statement,
  secondary: entity.counterparty_contact_id ? counterpartyLabel ?? 'Contact unavailable' : undefined,
  meta: [
    commitmentDirectionLabel(entity.direction),
    commitmentStatusLabel(entity),
    entity.promised_for_at === undefined ? 'No deadline' : `Due ${commitmentDeadlineLabel(entity)}`,
    entity.monetary_value !== undefined
      ? `${entity.monetary_value.amount} ${entity.monetary_value.currency}`
      : '',
  ]
    .filter((s) => s !== '')
    .join(' · '),
});

const rowTextForProject = (
  entity: WorkEntity & { _kind: 'project' },
): RowText => ({
  primary: entity.title,
  secondary:
    entity.description !== undefined
      ? truncate(entity.description, 100)
      : undefined,
  meta: [
    entity.state,
    entity.last_activity_at > 0
      ? `Active ${timeAgo(entity.last_activity_at)}`
      : '',
  ]
    .filter((s) => s !== '')
    .join(' · '),
});

const rowTextForBooking = (
  entity: WorkEntity & { _kind: 'booking' },
): RowText => ({
  primary: entity.title,
  secondary: undefined,
  // The slot leads (D-210 A.2). It is this row's own fact now, so
  // rendering it is a claim the row can stand behind — which is exactly
  // what the previous "no time here" rule was protecting against when the
  // calendar owned it. An absent pair says "no time agreed", a real state,
  // never a lookup that failed.
  meta: [
    entity.slot_start_at !== undefined && entity.slot_end_at !== undefined
      ? formatSlot(entity.slot_start_at, entity.slot_end_at)
      : 'no time agreed',
    entity.lifecycle_state,
    entity.monetary_value !== undefined
      ? `${entity.monetary_value.amount} ${entity.monetary_value.currency}`
      : '',
    // ⛔ A `'no calendar event'` note used to sit here. D-210 A.2 made booking ⟂
    // calendar, so the line rendered on EVERY booking — telling the owner a
    // reservation was missing a link that no longer exists. A row's meta is a
    // CLAIM about the record. The column it read is gone as of slice 3c.
  ]
    .filter((s) => s !== '')
    .join(' · '),
});

/** Per-kind row-text projection. */
export const projectRowText = (entity: WorkEntity, counterpartyLabel?: string): RowText => {
  switch (entity._kind) {
    case 'asset': return { primary: entity.name, secondary: entity.class_id ?? '', meta: entity.status };
    case 'task':
      return rowTextForTask(entity);
    case 'note':
      return rowTextForNote(entity);
    case 'commitment':
      return rowTextForCommitment(entity, counterpartyLabel);
    case 'project':
      return rowTextForProject(entity);
    case 'booking':
      return rowTextForBooking(entity);
  }
};

/** Render the list view (search input + entity rows or empty state). */
export interface TaskListSelection {
  selected_ids: ReadonlySet<string>;
  unavailable: ReadonlyMap<string, string>;
  busy: boolean;
}

export interface TaskListTools {
  filters_open: boolean;
  scope_filter_html: string;
  scope_label: string;
  active_scope_filters: number;
  source_html: string;
}

export const renderWorkEntityListView = (
  props: WorkEntityListViewProps & { opening_entity_id?: string; current_entity_id?: string; task_selection?: TaskListSelection; note_selection?: TaskListSelection; toolbar_html?: string; task_tools?: TaskListTools; task_repeat_available?: boolean; search_external?: boolean },
): string => {
  const search = props.search_external ? '' : renderWorkEntityListSearch(
    props.search_query,
    props.kind,
    props.booking_lifecycle_filter ?? 'all',
  );
  const filters = props.kind === 'task' && props.task_filters !== undefined
    ? renderTaskFilters(props.task_filters, props.task_repeat_available) : props.kind === 'commitment' && props.commitment_filters
      ? renderCommitmentFilters(props.commitment_filters) : '';
  const body =
    props.rows.length === 0
      ? renderEmptyState(props.kind,
          props.task_filters?.completion === 'paused_repeats' ? 'No paused repeats match these filters.'
            : props.task_filters !== undefined && (props.task_filters.completion !== 'all' || props.task_filters.due !== 'all')
            ? 'No tasks match these filters.' : props.commitment_filters && (props.commitment_filters.direction !== 'all' || props.commitment_filters.status !== 'all')
              ? 'No commitments match these filters.' : props.empty_state_copy, props.search_query)
      : renderRows(
          props.rows,
          props.show_source_label,
          props.opening_entity_id,
          props.current_entity_id,
          props.kind === 'note' ? props.note_selection : props.task_selection,
          props.counterparty_labels,
        );
  return `
    <div class="work-entity-list-view" data-kind="${e(props.kind)}">
      ${props.kind === 'task' && props.task_filters && props.task_tools
        ? renderTaskTools(search, props.task_filters, props.task_tools, props.toolbar_html ?? '', props.task_repeat_available)
        : `${search}${filters}${props.toolbar_html ?? ''}`}
      ${body}
    </div>
  `;
};

const taskStatusOptions = (taskRepeatAvailable?: boolean): readonly (readonly [string, string])[] => [
  ['all', 'All tasks'], ['open', 'Open'], ['completed', 'Completed'],
  ...(taskRepeatAvailable ? [['paused_repeats', 'Paused repeats']] as const : []),
];

const renderTaskTools = (search: string, filters: NonNullable<WorkEntityListViewProps['task_filters']>, tools: TaskListTools, selection: string, taskRepeatAvailable?: boolean): string => {
  const status = taskStatusOptions(taskRepeatAvailable);
  const due = filters.completion === 'paused_repeats' ? 'all' : filters.due;
  // The summary beside Filters names the tasks it keeps ("Open tasks"), as it did before paused
  // repeats had a status of their own; only the status list says "Open".
  const active = [
    filters.completion === 'all' ? '' : filters.completion === 'open' ? 'Open tasks'
      : filters.completion === 'completed' ? 'Completed tasks' : status.find(([value]) => value === filters.completion)?.[1],
    due === 'all' ? '' : { overdue: 'Overdue', today: 'Due today', next_7_days: 'Next seven days' }[due],
    tools.scope_label,
  ].filter(Boolean);
  const count = Number(filters.completion !== 'all') + Number(due !== 'all') + tools.active_scope_filters;
  return `<div class="work-entity-task-tools" role="group" aria-label="Task filters">
    <div class="work-entity-task-search-row">
      ${search}
      <button type="button" class="work-entity-task-filter-toggle" data-action="toggle-task-filters"
        aria-label="Task filters" aria-expanded="${tools.filters_open}" aria-controls="work-entity-task-filter-panel">
        ${renderActionIcon('settings')}<span>Filters${count ? ` (${count})` : ''}</span>
      </button>
      <label class="work-entity-task-sort"><span>Sort tasks</span><select class="work-entity-list-filter" data-action="filter-task-sort" aria-label="Sort tasks">
        <option value="default"${filters.sort === 'default' ? ' selected' : ''}>Open first</option>
        <option value="due_asc"${filters.sort === 'due_asc' ? ' selected' : ''}>Due date</option>
      </select></label>
    </div>
    <div class="work-entity-task-filter-panel" id="work-entity-task-filter-panel"${tools.filters_open ? '' : ' hidden'}>
      ${tools.scope_filter_html}
      <label class="work-entity-list-filter-label">Task status<select class="work-entity-list-filter" data-action="filter-task-completion" aria-label="Task status">
        ${status.map(([value, label]) => `<option value="${value}"${filters.completion === value ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label class="work-entity-list-filter-label">Due date<select class="work-entity-list-filter" data-action="filter-task-due" aria-label="Due date"${filters.completion === 'paused_repeats' ? ' disabled' : ''}>
        ${[['all', 'Any time'], ['overdue', 'Overdue'], ['today', 'Today'], ['next_7_days', 'Next seven days']].map(([value, label]) => `<option value="${value}"${due === value ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      ${due === 'all' ? '' : '<p class="work-entity-list-date-hint">Dates use your local time. Next seven days includes today. Overdue shows unfinished tasks.</p>'}
    </div>
    ${active.length ? `<p class="work-entity-task-active-filters">${e(active.join(' · '))}</p>` : ''}
  </div>
  <div class="work-entity-task-context">${tools.source_html}${selection}</div>`;
};

export const renderWorkEntityListSearch = (
  search_query: string,
  kind: WorkEntityKind,
  booking_lifecycle_filter: WorkEntityListViewProps['booking_lifecycle_filter'],
): string => `
    <div class="work-entity-list-search">
      <input
        type="search"
        class="work-entity-list-search-input"
        data-action="search-work-entities"
        data-kind="${e(kind)}"
        placeholder="Search ${e(kind)}s"
        value="${e(search_query)}"
        aria-label="Search ${e(kind)}s"
        ${kind === 'task' || kind === 'commitment' ? 'maxlength="2000"' : ''}
      />
      ${kind === 'booking' ? `
        <label class="work-entity-list-filter-label">
          Status
          <select
            class="work-entity-list-filter"
            data-action="filter-booking-lifecycle"
            aria-label="Filter bookings by status"
          >
            ${['all', ...BOOKING_LIFECYCLE_STATES]
              .map((state) => `<option value="${state}"${state === booking_lifecycle_filter ? ' selected' : ''}>${
                state === 'all' ? 'All statuses' : e(state.replace('_', ' '))
              }</option>`)
              .join('')}
          </select>
        </label>
      ` : ''}
    </div>
  `;

const renderTaskFilters = (filters: NonNullable<WorkEntityListViewProps['task_filters']>, taskRepeatAvailable?: boolean): string => {
  const select = (field: 'completion' | 'due' | 'sort', label: string, options: readonly (readonly [string, string])[]): string => `
    <label class="work-entity-list-filter-label">${label}
      <select class="work-entity-list-filter" data-action="filter-task-${field}" aria-label="${label}">
        ${options.map(([value, text]) => `<option value="${value}"${filters[field] === value ? ' selected' : ''}>${text}</option>`).join('')}
      </select>
    </label>`;
  return `<div class="work-entity-list-search work-entity-task-filters" role="group" aria-label="Task filters">
    ${select('completion', 'Task status', taskStatusOptions(taskRepeatAvailable))}
    ${filters.completion === 'paused_repeats' ? '' : select('due', 'Due date', [['all', 'Any time'], ['overdue', 'Overdue'], ['today', 'Today'], ['next_7_days', 'Next seven days']])}
    ${select('sort', 'Sort tasks', [['default', 'Open first'], ['due_asc', 'Due date — earliest first']])}
  </div>${filters.due === 'all' || filters.completion === 'paused_repeats' ? '' : '<p class="work-entity-list-date-hint">Dates use your local time. Next seven days includes today. Overdue shows unfinished tasks.</p>'}`;
};

const renderCommitmentFilters = (filters: NonNullable<WorkEntityListViewProps['commitment_filters']>): string => {
  const select = (field: 'direction' | 'status', label: string, options: readonly (readonly [string, string])[]) => `<label class="work-entity-list-filter-label">${label}
    <select class="work-entity-list-filter" data-action="filter-commitment-${field}" aria-label="${label}">${options.map(([value, text]) => `<option value="${value}"${filters[field] === value ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
  return `<div class="work-entity-list-search work-entity-commitment-filters" role="group" aria-label="Commitment filters">
    ${select('direction', 'Who owes', [['all', 'All commitments'], ['outbound', 'I owe'], ['inbound', 'Waiting for others'], ['internal', 'For myself']])}
    ${select('status', 'Commitment status', [['all', 'All statuses'], ['open', 'Open'], ['overdue', 'Overdue'], ['closed', 'Closed']])}</div>`;
};

const renderRows = (
  rows: readonly WorkEntityListRow[],
  show_source_label: boolean,
  opening_entity_id: string | undefined,
  current_entity_id: string | undefined,
  selection?: TaskListSelection,
  counterpartyLabels?: Readonly<Record<string, string>>,
): string => {
  const items = rows
    .map((row) => renderRow(
      row,
      show_source_label,
      row.entity.id === opening_entity_id,
      row.entity.id === current_entity_id,
      selection,
      row.entity._kind === 'commitment' ? commitmentCounterpartyLabel(row.entity, counterpartyLabels) : undefined,
    ))
    .join('');
  return `<ul class="work-entity-list" role="list">${items}</ul>`;
};

/** D-267 follow-on — what the row knows that a task app's row cannot.
 *
 *  ⛔ EXCEPTION BADGES, NOT A STATUS COLUMN. Every work entity already stores
 *  `sync_state`, `pending_write` and `deleted_at` (they are on
 *  `SourceRowIdentity`, which every kind extends) and `commitment` additionally
 *  stores `derivation` — and NONE of it reached the screen. A row you typed and
 *  a row a recipe emitted rendered identically, which is precisely what makes
 *  these surfaces read as "another task list".
 *
 *  ⚠ A CLEAN, HAND-MADE ROW RENDERS NOTHING, deliberately. `user_declared` is
 *  the default origin, so badging it would put "you declared this" on every row
 *  of a fresh install — noise that says nothing, on the one screen where there
 *  is nothing else to read. These badge the NOTEWORTHY: an origin that is not
 *  you, a source that cannot be reached, an edit that has not landed.
 *
 *  ⚠ Copy is shared with Today by hand, not by import: `Recued cannot reach this source`
 *  and "may be out of date" are that view's exact words for the same state, and
 *  two surfaces describing one fact differently is worse than either wording. */
const ORIGIN_LABEL: Record<string, string> = {
  mail_extracted: 'From mail',
  meeting_extracted: 'From a meeting',
  recipe_emitted: 'From a recipe',
  peer_received: 'From a peer',
};

const SYNC_LABEL: Record<string, string> = {
  stale_unreachable: 'Recued cannot reach this source',
  tombstoned: 'Deleted at source',
  orphaned: 'Source removed',
};

interface RowBadge { readonly text: string; readonly title: string; readonly warning: boolean }

export const boundaryBadges = (entity: WorkEntity): readonly RowBadge[] => {
  const badges: RowBadge[] = [];
  // Origin, where the kind records one. Only `commitment` does today; the other
  // four store no origin at all, so their provenance lives in the audit trail
  // rather than on the row.
  if (entity._kind === 'commitment') {
    const origin = ORIGIN_LABEL[entity.derivation];
    if (origin !== undefined) {
      badges.push({ text: origin, title: 'Recued recorded where this came from.', warning: false });
    }
  }
  const sync = SYNC_LABEL[entity.sync_state];
  if (sync !== undefined) {
    badges.push({ text: sync, title: 'This may be out of date.', warning: true });
  }
  // A local edit staged against an external Source and not yet acknowledged.
  if (entity.pending_write !== undefined) {
    badges.push({
      text: 'Change not sent yet',
      title: 'Your change is saved here. It has not reached where it came from.',
      warning: true,
    });
  }
  return badges;
};

const renderBadges = (entity: WorkEntity): string =>
  boundaryBadges(entity).map((badge) =>
    `<span class="work-entity-list-row-badge"${badge.warning ? ' data-warning' : ''}`
    + ` title="${e(badge.title)}">${e(badge.text)}</span>`).join('');

const renderRow = (
  row: WorkEntityListRow,
  show_source_label: boolean,
  opening: boolean,
  current: boolean,
  selection?: TaskListSelection,
  counterpartyLabel?: string,
): string => {
  const text = projectRowText(row.entity, counterpartyLabel);
  const sourceLabel = show_source_label
    ? `<span class="work-entity-list-row-source" data-source-id="${e(row.source.id)}">${e(row.source.label)}</span>`
    : '';
  const secondary =
    text.secondary !== undefined && text.secondary !== ''
      ? `<div class="work-entity-list-row-secondary">${e(text.secondary)}</div>`
      : '';
  const meta =
    text.meta !== undefined && text.meta !== ''
      ? `<div class="work-entity-list-row-meta">${e(text.meta)}</div>`
      : '';
  const openingStatus = opening
    ? '<span class="work-entity-list-row-opening" role="status">Opening…</span>'
    : '';
  return `
    <li class="work-entity-list-row">
      ${selection && (row.entity._kind === 'task' || row.entity._kind === 'note') ? `<label class="work-entity-${row.entity._kind}-select"${selection.unavailable.has(row.entity.id) ? ` title="${e(selection.unavailable.get(row.entity.id)!)}"` : ''}>
        <input type="checkbox" data-action="${row.entity._kind}-bulk-toggle" data-${row.entity._kind}-id="${e(row.entity.id)}" data-${row.entity._kind}-bulk-focus="select:${e(row.entity.id)}"
          ${selection.selected_ids.has(row.entity.id) ? 'checked' : ''} ${selection.busy || selection.unavailable.has(row.entity.id) ? 'disabled' : ''}>
        <span>Select ${e(text.primary)}${selection.unavailable.has(row.entity.id) ? ` — ${e(selection.unavailable.get(row.entity.id)!)}` : ''}</span>
      </label>` : ''}
      <button
        type="button"
        class="work-entity-list-row-button"
        data-action="${row.entity._kind === 'booking' ? 'open-work-entity-detail' : 'open-edit-work-entity'}"
        data-entity-id="${e(row.entity.id)}"
        data-source-id="${e(row.entity.source_id)}"
        data-kind="${e(row.entity._kind)}"
        ${current ? 'aria-current="true"' : ''}
        ${opening ? 'aria-disabled="true" aria-busy="true"' : ''}
      >
        <div class="work-entity-list-row-primary">${e(text.primary)}</div>
        ${secondary}
        <div class="work-entity-list-row-footer">
          ${sourceLabel}
          ${meta}
          ${renderBadges(row.entity)}
          ${openingStatus}
        </div>
      </button>
      ${row.entity._kind === 'task' ? renderTaskBlockers(row.entity.id, row.entity.blocks_task_ids, row.entity.sync_state !== 'live' || row.entity.pending_write !== undefined) : ''}
    </li>
  `;
};

const renderEmptyState = (
  kind: WorkEntityKind,
  empty_state_copy: string | undefined,
  search_query: string,
): string => {
  // Distinguish "no rows at all" from "no rows match the query"; the
  // user gets concrete guidance either way.
  if (search_query.trim() !== '') {
    return `
      <div class="work-entity-list-empty work-entity-list-empty-no-match" role="status">
        <p>No ${e(kind)}s match <strong>${e(search_query)}</strong>.</p>
      </div>
    `;
  }
  return `
    <div class="work-entity-list-empty work-entity-list-empty-default" role="status">
      <p>${e(empty_state_copy ?? `No ${kind}s yet.`)}</p>
    </div>
  `;
};
