/** D-145 PA6 — composite work-entity page renderer.
 *
 *  Composes the three PA6 sub-renderers (Source dropdown + list view +
 *  dialog) into one page-level surface. Pure HTML — every state input
 *  arrives via `props`. The host wires `data-action` clicks to rpcs
 *  (`workEntity.list / create / update / delete` etc.) and patches the
 *  page state back through.
 *
 *  (R18 — the kind nav strip was DROPPED: this page is embedded only in the
 *  webclient Data route, whose own grouped tabs already switch kind, so the
 *  nested nav was redundant. The host owns kind selection.)
 *
 *  Spec wireframe:
 *    Tasks                                       ← work-entity-page-header
 *      Source: [All Sources ▾]   [+ New Task]    ← source dropdown + create button
 *
 *    [Search…]                                   ← search input
 *      ▸ Buy groceries — Due 2026-05-10           ← list rows
 *      ▸ Email Bob — Done
 *      ▸ …
 *
 *  Spec: D-145 § Phase PA6.
 */

import {
  workEntityNavSpec,
  type BookingLifecycleState,
  type TaskViewFilters,
  type CommitmentViewFilters,
  type FormDefinition,
  type SourceDropdownOption,
  type WorkEntityListRow,
  type WorkEntityPageState,
} from '@recued/contracts';
import { e } from '../template.js';
import {
  renderSourceAffordanceChips,
  renderSourceDropdown,
} from './source-dropdown.js';
import { renderScopedWorkEntityListTools, renderWorkEntityListSearch, renderWorkEntityListView, type WorkEntityListScopeLayout, type NoteListLayout, type TaskListLayout, type TaskListSelection } from './list-view.js';
import { renderWorkEntityDialog, type WorkEntityDialogProps } from './dialog.js';

export type { TaskListLayout } from './list-view.js';

const renderCreateControl = (kind: WorkEntityPageState['kind'], canCreate: boolean): string => {
  const spec = workEntityNavSpec(kind);
  return canCreate
    ? `
        <button
          type="button"
          class="work-entity-page-create"
          data-action="open-create-work-entity-dialog"
          data-kind="${e(kind)}"
        >+ New ${e(spec.singular_label)}</button>
      `
    : `
        <p class="work-entity-page-create-disabled" role="status">
          No write-capable Source — add one in Settings to create ${e(kind)}s.
        </p>
      `;
};

/** The host may place this header beside its persistent collection navigation. */
export const renderWorkEntityPageHeader = (
  kind: WorkEntityPageState['kind'], canCreate: boolean, navigationHtml = '', hostClass = '', secondaryActionHtml = '',
): string => {
  const spec = workEntityNavSpec(kind);
  const create = renderCreateControl(kind, canCreate);
  return `<header class="work-entity-page-header${hostClass ? ` ${e(hostClass)}` : ''}">
    <h2 class="work-entity-page-title" id="work-entity-page-${e(kind)}-heading">${e(spec.plural_label)}</h2>
    ${navigationHtml}${secondaryActionHtml ? `<div class="work-entity-header-actions">${secondaryActionHtml}${create}</div>` : create}
  </header>`;
};

export interface WorkEntityPageProps {
  state: WorkEntityPageState;
  /** Source dropdown options for the active kind, including the
   *  All-Sources sentinel. */
  source_options: readonly SourceDropdownOption[];
  /** Already filtered + sorted entity rows for the list view, with
   *  per-row Source attached so All-Sources mode can label rows. */
  rows: readonly WorkEntityListRow[];
  /** PA5 form definition for the active kind, used by the dialog.
   *  Caller passes whichever generator output applies (canonical-only
   *  or canonical+extension when an extension Source is selected). */
  form_definition: FormDefinition;
  /** When true, the user has at least one write-capable Source for
   *  the active kind — the [+ New <Kind>] button is rendered.
   *  When false, the create button collapses to a hint pointing
   *  at Settings. */
  can_create: boolean;
  /** Forwarded to the dialog: render `data.contact` ref fields as live
   *  name→id pickers the host wires after render. Default false. */
  ref_picker?: boolean;
  /** Optional HTML rendered directly under the list body — the host's
   *  load-more footer ("Showing N of M" + Load more). The host owns the
   *  pagination state + action wiring; the page just gives it a slot. */
  footer_html?: string;
  /** Booking-only server-side lifecycle filter echoed into the list control. */
  booking_lifecycle_filter?: BookingLifecycleState | 'all';
  /** The booking reader has its own address and can coexist with its editor. */
  booking_reader?: { id: string; html: string };
  task_filters?: TaskViewFilters;
  task_repeat_available?: boolean;
  commitment_filters?: CommitmentViewFilters;
  counterparty_labels?: Readonly<Record<string, string>>;
  commitment_view?: WorkEntityDialogProps['commitment_view'];
  task_selection?: TaskListSelection;
  note_selection?: TaskListSelection;
  list_toolbar_html?: string;
  /** The host renders the heading and create action beside collection navigation.
   * Source selection and capability notices remain in this page. */
  header_external?: boolean;
  /** Trusted project context placed with the search and source controls. */
  project_link_context_html?: string;
  /** Compact task tools; the host renders renderWorkEntityPageHeader separately. */
  task_list_layout?: TaskListLayout;
  note_list_layout?: NoteListLayout;
  scoped_list_layout?: WorkEntityListScopeLayout;
  /** Exact row whose edit detail is loading. It remains focusable while busy. */
  opening_entity_id?: string;
  /** Forwarded to an open dialog when user dismissal needs confirmation. */
  discard_guard?: boolean;
  /** D-267 — pre-rendered provenance feed for the open EDIT dialog. Passed
   *  straight through; the page knows nothing about its contents. */
  history_html?: string;
  task_completion?: WorkEntityDialogProps['task_completion'];
  task_details_open?: boolean;
  task_view?: WorkEntityDialogProps['task_view'];
  work_reader_inline?: boolean;
  note_details_open?: boolean;
  note_view?: WorkEntityDialogProps['note_view'];
  duplicate?: WorkEntityDialogProps['duplicate'];
  close_label?: string;
  commitment_lifecycle?: WorkEntityDialogProps['commitment_lifecycle'];
}

export const renderWorkEntityPage = (props: WorkEntityPageProps): string => {
  const { state } = props;
  const spec = workEntityNavSpec(state.kind);
  const showSourceLabel = state.selected_source_id === null;
  const headingId = `work-entity-page-${state.kind}-heading`;

  const dropdownHtml = renderSourceDropdown({
    options: props.source_options,
    selected_source_id: state.selected_source_id,
  });

  const activeOption =
    state.selected_source_id === null
      ? props.source_options[0] // sentinel
      : props.source_options.find((opt) => opt.id === state.selected_source_id);
  const chipsHtml = renderSourceAffordanceChips(activeOption);

  const createButtonHtml = renderCreateControl(state.kind, props.can_create);
  const view = state.kind === 'task' ? props.task_view : state.kind === 'note' ? props.note_view
    : state.kind === 'commitment' ? props.commitment_view : undefined;
  const inlineDialog = props.work_reader_inline && state.dialog?.mode === 'edit' && view?.mode === 'read'
    && state.dialog.entity_id === view.entity.id ? view.entity : undefined;
  const readerId = props.booking_reader?.id ?? inlineDialog?.id;
  const linkHeader = props.project_link_context_html ? `<header class="work-entity-project-link-header" aria-label="Link existing ${e(spec.plural_label.toLowerCase())}">
    ${props.project_link_context_html}
    ${renderWorkEntityListSearch(state.search_query, state.kind, props.booking_lifecycle_filter ?? 'all')}
    ${dropdownHtml}
  </header>` : '';
  const scopedKind = !linkHeader && (state.kind === 'booking' || state.kind === 'project' || state.kind === 'commitment' && props.commitment_filters)
    ? state.kind : undefined;
  const scopedTools = scopedKind && props.scoped_list_layout
    ? renderScopedWorkEntityListTools(scopedKind, state.search_query, props.scoped_list_layout, {
        picker: dropdownHtml, label: state.selected_source_id === null ? '' : activeOption?.label ?? 'Source unavailable', status: chipsHtml,
      }, { commitment: props.commitment_filters, booking: scopedKind === 'booking' ? props.booking_lifecycle_filter ?? 'all' : undefined })
    : '';
  const listSource = `${linkHeader ? '' : dropdownHtml}${chipsHtml}`;
  const sourceRow = props.header_external && !props.task_list_layout && !props.note_list_layout && !scopedTools && listSource ? `<div class="work-entity-page-source-row">
    ${listSource}
  </div>` : '';

  const listHtml = renderWorkEntityListView({
    kind: state.kind,
    rows: props.rows,
    show_source_label: showSourceLabel,
    empty_state_copy: spec.empty_state_copy,
    search_query: state.search_query,
    search_external: Boolean(linkHeader || scopedTools),
    compact_rows: scopedTools ? scopedKind : undefined,
    current_entity_id: readerId,
    ...(props.task_filters !== undefined ? { task_filters: props.task_filters } : {}),
    task_repeat_available: props.task_repeat_available,
    ...(props.commitment_filters ? { commitment_filters: props.commitment_filters } : {}),
    ...(props.counterparty_labels ? { counterparty_labels: props.counterparty_labels } : {}),
    ...(props.task_selection ? { task_selection: props.task_selection } : {}),
    ...(props.note_selection ? { note_selection: props.note_selection } : {}),
    ...(props.list_toolbar_html ? { toolbar_html: props.list_toolbar_html } : {}),
    ...(props.task_list_layout ? { task_tools: {
      ...props.task_list_layout,
      source_html: linkHeader ? '' : dropdownHtml,
      source_label: state.selected_source_id === null ? '' : activeOption?.label ?? 'Source unavailable',
      source_status_html: chipsHtml,
    } } : {}),
    ...(props.note_list_layout ? { note_tools: {
      ...props.note_list_layout,
      source_html: listSource,
      source_label: state.selected_source_id === null ? '' : activeOption?.label ?? 'Source unavailable',
    } } : {}),
    ...(state.kind === 'booking'
      ? { booking_lifecycle_filter: props.booking_lifecycle_filter ?? 'all' }
      : {}),
    ...(props.opening_entity_id !== undefined
      ? { opening_entity_id: props.opening_entity_id }
      : {}),
  });

  const dialogHtml =
    state.dialog === null
      ? ''
      : renderWorkEntityDialog({
          kind: state.kind,
          definition: props.form_definition,
          state: state.dialog,
          sources: props.source_options,
          ref_picker: props.ref_picker === true,
          discard_guard: props.discard_guard === true,
          task_details_open: props.task_details_open === true,
          note_details_open: props.note_details_open === true,
          ...(props.note_view ? { note_view: props.note_view } : {}),
          ...(props.task_view ? { task_view: props.task_view } : {}),
          work_reader_inline: inlineDialog !== undefined,
          ...(props.duplicate ? { duplicate: props.duplicate } : {}),
          ...(props.commitment_view ? { commitment_view: props.commitment_view } : {}),
          ...(props.close_label ? { close_label: props.close_label } : {}),
          ...(props.task_completion !== undefined
            ? { task_completion: props.task_completion } : {}),
          ...(props.commitment_lifecycle !== undefined
            ? { commitment_lifecycle: props.commitment_lifecycle } : {}),
          ...(props.history_html !== undefined
            ? { history_html: props.history_html }
            : {}),
        });

  const listBody = `<div class="work-entity-page-body">
    ${readerId !== undefined ? sourceRow : ''}
    ${listHtml}
    ${props.footer_html ?? ''}
  </div>`;
  return `
    <section class="work-entity-page${props.header_external ? ' work-entity-page--external-header' : ''}${props.task_list_layout ? ' work-entity-page--compact-task' : ''}${props.note_list_layout ? ' work-entity-page--compact-note' : ''}${scopedTools ? ` work-entity-page--compact-${e(state.kind)}` : ''}" data-kind="${e(state.kind)}"
             aria-labelledby="${e(headingId)}">
      ${props.header_external || props.task_list_layout ? '' : `<header class="work-entity-page-header">
        <h2 class="work-entity-page-title" id="${e(headingId)}">${e(spec.plural_label)}</h2>
        <div class="work-entity-page-source-row">
          ${scopedTools ? '' : dropdownHtml + chipsHtml}
          ${createButtonHtml}
        </div>
      </header>`}
    ${linkHeader}${scopedTools}
      ${readerId !== undefined ? `<div class="work-entity-list-workspace work-entity-${e(state.kind)}-workspace">${listBody}${props.booking_reader?.html ?? dialogHtml}</div>${props.booking_reader ? dialogHtml : ''}` : `${sourceRow}${listBody}${dialogHtml}`}
    </section>
  `;
};
