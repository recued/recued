/** Capabilities observed in one cleaned DOM capture. No field values, inferred
 * selectors, application outcome or permission grants. */
export interface BrowserInteractionTarget {
  ref: string;
  tag: string;
  label: string;
  /** The captured HTML id, distinct from the document-scoped ref. */
  dom_id?: string;
  /** Observed column of a native table field. Index starts at one. The header is not a control name. */
  table_column?: { index: number; header: string };
  /** Exact HTTP(S) destination of a captured anchor. The ref still belongs to this document. */
  href?: string;
  /** Resolved address of an anchor's fragment in its current document. */
  fragment_href?: string;
  /** A captured anchor with a declared same-origin next-page relationship. */
  next_page?: true;
  /** The capture binds an enabled control to one declared region in its document. */
  controls_region?: true;
  label_truncated?: true;
  type?: string;
  role?: string;
  /** A native disclosure's open state: on its `summary`, or on a `details` with none, whose toggle Chrome draws
   * itself ("Details"). The only two tags that carry it, and with it a click. */
  expanded?: boolean;
  contenteditable?: string;
  draggable?: true;
  /** The capture binds a live text selection that a click can extend or a drag can move. */
  drag_selection?: true;
  /** The element selects its rendered text as a unit when pressed. */
  select_all_text?: true;
  /** A visible text surface with a CSS pointer cursor. The page decides what a click does. */
  pointer_hint?: true;
  multiple?: true;
  disabled?: true;
  readonly?: true;
  /** Named row formats declared beside this JSON entry field. */
  json_named_arrays?: BrowserJsonRowGroup[];
  /** The field explicitly asks for positional rows in the named column order. */
  json_rows_in_column_order?: true;
  json_row_groups?: BrowserJsonRowGroup[];
  json_row_groups_required?: true;
  context?: string;
  /** Named inline frame ancestors, outermost first, from the same capture as this ref. */
  frame_path?: string[];
  actions: Array<'type' | 'click' | 'upload' | 'drag'>;
}
export interface BrowserInteractionContext {
  id: string;
  kind: 'item' | 'row';
  label: string;
  label_truncated?: true;
  /** Order among captured sibling containers; not a global rank. */
  position: number;
  /** An ordinal literally displayed in a leading table cell. */
  ordinal?: string;
}
export interface BrowserSearchForm {
  input_ref: string;
  submit_ref: string;
  parameter: string;
  /** Same-origin GET destination declared by the native submitter. */
  action: string;
}
export interface BrowserInteractionTargets {
  source: 'captured_dom';
  scope: 'page' | 'region' | 'dialog';
  source_complete: boolean;
  items_complete: boolean;
  captured_editable_fields: number;
  captured_clickable_controls: number;
  captured_upload_fields?: number;
  captured_drag_sources?: number;
  /** Visible, named containers on a page with drag sources. The app decides whether a drop is accepted. */
  drag_destinations?: Array<{ label: string; selector: string }>;
  contexts?: BrowserInteractionContext[];
  headings?: string[];
  frame_documents?: Array<{ frame_path: string[]; page: string }>;
  search_forms?: BrowserSearchForm[];
  items: BrowserInteractionTarget[];
}
export const BROWSER_INTERACTION_TARGETS_CHARS = 1_800;
export interface BrowserJsonRowGroup {
  key: string;
  columns: string[];
  source_coverage?: { listed: string; empty: string; blocked: string; include_all_rows?: true };
  decision_values?: string[];
  reason_values?: string[];
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(key => allowed.includes(key));
const text = (v: unknown, n: number): v is string => typeof v === 'string' && v.length <= n;
export const isBrowserJsonRowKey = (v: unknown): v is string => text(v, 80) && v.length > 0
  && !/[{}\[\]<>\u0000-\u001f]/u.test(v) && !['constructor', '__proto__', 'prototype'].includes(v);
export const isBrowserJsonColumnOrder = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 2 && v.length <= 12
  && v.every(isBrowserJsonRowKey) && new Set(v).size === v.length;
const sourceCoverage = (v: unknown): boolean => object(v) && keys(v, ['listed', 'empty', 'blocked', 'include_all_rows'])
  && (v.include_all_rows === undefined || v.include_all_rows === true)
  && [v.listed, v.empty, v.blocked].every(label => typeof label === 'string' && /^[a-z][a-z0-9_-]{0,31}$/iu.test(label))
  && new Set([v.listed, v.empty, v.blocked]).size === 3;
const rowEnum = (v: unknown, max: number): boolean => Array.isArray(v) && v.length >= 2 && v.length <= max
  && v.every(label => typeof label === 'string' && /^[a-z][a-z0-9_-]{0,31}$/u.test(label))
  && new Set(v).size === v.length;
export const isBrowserJsonRowGroups = (v: unknown): v is BrowserJsonRowGroup[] =>
  Array.isArray(v) && v.length > 0 && v.length <= 4
  && v.every(group => object(group) && keys(group, ['key', 'columns', 'source_coverage', 'decision_values', 'reason_values'])
    && isBrowserJsonRowKey(group.key) && isBrowserJsonColumnOrder(group.columns)
    && (group.decision_values === undefined || group.columns.some(column => /^decision$/iu.test(column)) && rowEnum(group.decision_values, 4))
    && (group.reason_values === undefined || group.columns.some(column => /^reason$/iu.test(column)) && rowEnum(group.reason_values, 8))
    && (group.source_coverage === undefined || sourceCoverage(group.source_coverage)))
  && new Set(v.map(group => group.key)).size === v.length;
const webAddress = (v: unknown): boolean => {
  if (!text(v, 512) || !/^https?:\/\//u.test(v) || /[\s\u0000-\u001f\u007f]/u.test(v)) return false;
  try { const url = new URL(v); return !url.username && !url.password; } catch { return false; }
};
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 15_000;
const framePath = (path: unknown): path is string[] =>
  Array.isArray(path) && path.length <= 8 && path.every(name => text(name, 80) && name.trim() !== '');
/** 2026-11-27 — a `details` with no `summary` is its own disclosure (`browserInteractionTargets`, `6af5b315fc`). Until
 * this said so, every capture holding one was refused here, and with it the page's targets. */
const disclosure = (item: Record<string, unknown>): boolean =>
  (item.tag === 'summary' || item.tag === 'details') && typeof item.expanded === 'boolean';
const pointerTarget = (item: Record<string, unknown>): boolean =>
  item.pointer_hint === true && ['div', 'span', 'li'].includes(String(item.tag));
const supports = (item: Record<string, unknown>, action: unknown): boolean => {
  const type = typeof item.type === 'string' ? item.type.toLowerCase() : 'text';
  return action === 'upload' ? item.tag === 'input' && type === 'file'
    : action === 'drag' ? item.draggable === true || item.drag_selection === true || item.select_all_text === true
    : action === 'type' ? !(item.tag === 'input' && type === 'file') && (['textarea', 'select'].includes(String(item.tag))
    || item.tag === 'input' && !['hidden', 'button', 'submit', 'reset', 'image', 'file'].includes(type)
    || typeof item.contenteditable === 'string' && ['true', '', 'plaintext-only'].includes(item.contenteditable.toLowerCase()))
    : action === 'click' && (item.drag_selection === true || ['button', 'a', 'area'].includes(String(item.tag))
      || disclosure(item) || pointerTarget(item)
      || item.tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(type)
      || ['button', 'link', 'checkbox', 'radio', 'combobox', 'switch', 'option'].includes(String(item.role)));
};
export const isBrowserInteractionTargets = (v: unknown): v is BrowserInteractionTargets => object(v)
  && keys(v, ['source', 'scope', 'source_complete', 'items_complete', 'captured_editable_fields', 'captured_clickable_controls', 'captured_upload_fields',
    'captured_drag_sources', 'drag_destinations', 'items', 'contexts', 'headings', 'frame_documents', 'search_forms'])
  && v.source === 'captured_dom' && ['page', 'region', 'dialog'].includes(String(v.scope))
  && typeof v.source_complete === 'boolean' && typeof v.items_complete === 'boolean'
  && count(v.captured_editable_fields) && count(v.captured_clickable_controls)
  && (v.captured_upload_fields === undefined || count(v.captured_upload_fields))
  && (v.captured_drag_sources === undefined || count(v.captured_drag_sources))
  && (v.drag_destinations === undefined || Number(v.captured_drag_sources) > 0
    && Array.isArray(v.drag_destinations) && v.drag_destinations.length <= 6 && v.drag_destinations.every(target =>
      object(target) && keys(target, ['label', 'selector']) && text(target.label, 100) && target.label.length > 0
      && text(target.selector, 81) && /^#[A-Za-z_][A-Za-z0-9_-]*$/.test(target.selector)))
  && (v.headings === undefined || Array.isArray(v.headings) && v.headings.length <= 3 && v.headings.every(value => text(value, 120)))
  && (v.contexts === undefined || Array.isArray(v.contexts) && v.contexts.length <= 12 && v.contexts.every(value => object(value)
    && keys(value, ['id', 'kind', 'label', 'label_truncated', 'position', 'ordinal'])
    && text(value.id, 12) && /^g[1-9]\d{0,4}$/.test(value.id) && ['item', 'row'].includes(String(value.kind))
    && text(value.label, 120) && value.label.length > 0 && count(value.position) && Number(value.position) > 0
    && (value.label_truncated === undefined || value.label_truncated === true)
    && (value.ordinal === undefined || text(value.ordinal, 8) && /^\d{1,6}[.)]?$/.test(value.ordinal)))
    && new Set(v.contexts.map(value => (value as BrowserInteractionContext).id)).size === v.contexts.length)
  && (v.frame_documents === undefined || Array.isArray(v.frame_documents) && v.frame_documents.length <= 6
    && v.frame_documents.every(frame => object(frame) && keys(frame, ['frame_path', 'page'])
      && framePath(frame.frame_path) && frame.frame_path.length > 0 && text(frame.page, 256)
      && /^(?:bridge:[^:]+:)?\d{1,10}:[\w-]{1,128}$/.test(frame.page)))
  && Array.isArray(v.items) && v.items.length <= 12 && v.items.every(item => object(item)
    && keys(item, ['ref', 'tag', 'label', 'dom_id', 'href', 'fragment_href', 'next_page', 'label_truncated', 'type', 'role', 'contenteditable', 'disabled', 'readonly', 'actions', 'context',
      'draggable', 'drag_selection', 'select_all_text', 'pointer_hint', 'multiple', 'expanded', 'frame_path', 'controls_region', 'table_column',
      'json_named_arrays', 'json_rows_in_column_order', 'json_row_groups', 'json_row_groups_required'])
    && text(item.ref, 32) && /^e[1-9]\d{0,8}$/.test(item.ref) && text(item.tag, 64) && /^[a-z][\w.:-]*$/.test(item.tag)
    && text(item.label, 160) && (item.label_truncated === undefined || item.label_truncated === true)
    && (item.dom_id === undefined || text(item.dom_id, 80) && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(item.dom_id))
    && (item.type === undefined || ['input', 'button'].includes(item.tag) && text(item.type, 64))
    && (item.role === undefined || text(item.role, 64)) && (item.contenteditable === undefined || text(item.contenteditable, 64))
    && (item.expanded === undefined || disclosure(item))
    && (item.frame_path === undefined || framePath(item.frame_path))
    && (item.draggable === undefined || item.draggable === true)
    && (item.drag_selection === undefined || item.drag_selection === true)
    && (item.select_all_text === undefined || item.select_all_text === true)
    && (item.pointer_hint === undefined || pointerTarget(item))
    && (item.multiple === undefined || item.multiple === true && supports(item, 'upload'))
    && (item.disabled === undefined || item.disabled === true) && (item.readonly === undefined || item.readonly === true)
    && (item.json_named_arrays === undefined || item.tag === 'textarea' && !item.disabled && !item.readonly
      && item.json_row_groups === undefined && isBrowserJsonRowGroups(item.json_named_arrays))
    && (item.json_rows_in_column_order === undefined || item.json_rows_in_column_order === true && item.json_named_arrays !== undefined)
    && (item.json_row_groups === undefined || item.tag === 'textarea' && !item.disabled && !item.readonly
      && isBrowserJsonRowGroups(item.json_row_groups))
    && (item.json_row_groups_required === undefined || item.json_row_groups_required === true && item.json_row_groups !== undefined)
    && (item.context === undefined || typeof item.context === 'string' && Array.isArray(v.contexts)
      && v.contexts.some(value => object(value) && value.id === item.context))
    && Array.isArray(item.actions) && item.actions.length <= 3
    && item.actions.every((action, index, all) => all.indexOf(action) === index && supports(item, action))
    && (item.table_column === undefined || (v.scope === 'page' || v.scope === 'region') && v.source_complete && item.frame_path === undefined
      && ['input', 'select', 'textarea'].includes(item.tag) && item.actions.includes('type')
      && object(item.table_column) && keys(item.table_column, ['index', 'header'])
      && Number.isInteger(item.table_column.index) && Number(item.table_column.index) >= 1 && Number(item.table_column.index) <= 32
      && text(item.table_column.header, 80) && item.table_column.header.trim().length > 0)
    && (item.href === undefined || item.tag === 'a' && item.actions.includes('click') && webAddress(item.href))
    && (item.fragment_href === undefined || item.href === undefined && item.tag === 'a' && item.actions.includes('click')
      && typeof item.fragment_href === 'string' && webAddress(item.fragment_href) && /#.+/u.test(item.fragment_href))
    && (item.controls_region === undefined || item.controls_region === true && item.actions.includes('click')
      && !item.href && item.frame_path === undefined && v.scope === 'page' && v.source_complete && v.items_complete)
    && (item.next_page === undefined || item.next_page === true && item.href !== undefined && item.frame_path === undefined
      && v.scope === 'page' && v.source_complete)
    && (!(item.disabled || item.readonly) || !item.actions.some(action => action === 'type' || action === 'upload'))
    && (!item.disabled || item.actions.length === 0))
  && new Set(v.items.map(item => (item as BrowserInteractionTarget).ref)).size === v.items.length
  && (v.search_forms === undefined || v.scope === 'page' && v.source_complete && Array.isArray(v.search_forms)
    && v.search_forms.length <= 2 && v.search_forms.every(form => object(form)
      && keys(form, ['input_ref', 'submit_ref', 'parameter', 'action'])
      && text(form.parameter, 80) && form.parameter.length > 0 && !/[\u0000-\u001f\u007f]/u.test(form.parameter)
      && text(form.action, 256) && /^\/(?!\/)[^\\\s\u0000-\u001f\u007f]*$/u.test(form.action)
      && (v.items as BrowserInteractionTarget[]).some(item => item.ref === form.input_ref && item.tag === 'input'
        && item.type?.toLowerCase() === 'search' && item.actions.includes('type') && !item.frame_path)
      && (v.items as BrowserInteractionTarget[]).some(item => item.ref === form.submit_ref && ['input', 'button'].includes(item.tag)
        && (item.type?.toLowerCase() === 'submit' || item.tag === 'button' && item.type === undefined)
        && item.actions.includes('click') && !item.frame_path)))
  && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('type')).length <= Number(v.captured_editable_fields)
  && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('click')).length <= Number(v.captured_clickable_controls)
  && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('upload')).length <= Number(v.captured_upload_fields ?? 0)
  && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('drag')).length <= Number(v.captured_drag_sources ?? 0)
  && (!v.items_complete || v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('type')).length === v.captured_editable_fields
    && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('click')).length === v.captured_clickable_controls
    && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('upload')).length === (v.captured_upload_fields ?? 0)
    && v.items.filter(item => (item as BrowserInteractionTarget).actions.includes('drag')).length === (v.captured_drag_sources ?? 0))
  && JSON.stringify(v).length <= BROWSER_INTERACTION_TARGETS_CHARS;
