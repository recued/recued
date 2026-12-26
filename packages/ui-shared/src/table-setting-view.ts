/** Draws a setting that holds a table (`table-setting.ts`), and keeps its draft in step with what the owner types.
 *
 *  A row is drawn by what it holds:
 *  - one or two short boxes: a line, under a line of headings, with at most two boxes of words in it;
 *  - a record with more: a card, closed, that opens under its name;
 *  - one long box, or a row that says itself what it holds: its name on a line, the box below.
 *
 *  Adding or removing a row changes that row alone, so a caret elsewhere stays where it is and an open card stays open. */
import { humanizeAskField, type VariableDefault } from '@recued/contracts';

import {
  addRow,
  asTable,
  fillRow,
  nameRow,
  removeRow,
  setRowKind,
  tableDraft,
  tableProblem,
  tableValue,
  type TableCell,
  type TableDraft,
  type TableKind,
  type TableRow,
  type TableShape,
} from './table-setting.js';
import { e } from './template.js';
import { TABLE_VARIABLE_ATTR, toWidgetShape } from './variable-widgets.js';

const NAME = 'data-table-name';
const BOX = 'data-table-box';
const KIND = 'data-table-kind';
const ROW = 'data-table-row';
const VALUE = 'data-table-value';
/** The rows of a group, its Add button: the id of the row that holds it, or `0` for the table itself. */
const ROWS = 'data-table-rows';
const ADD = 'data-table-add';
const REMOVE = 'data-table-remove';
const COUNT = 'data-table-count';

/** More rows than this start folded away, so that Save stays in reach. */
const MANY_ROWS = 10;

const KINDS: ReadonlyArray<readonly [TableKind, string]> = [
  ['text', 'Text'], ['number', 'Number'], ['boolean', 'Yes or no'], ['list', 'List'], ['group', 'Group'], ['json', 'JSON'],
];

/** CSS for the table. Unscoped `var-table-*` classes that each host injects, as `FILE_REF_ARRAY_STYLES` are. */
export const TABLE_SETTING_STYLES = `
.var-table, .var-table-rows, .var-table-body, .var-table-group { display: grid; gap: 6px; min-width: 0; }
.var-table-rows:empty::before { content: "No rows yet."; font-size: 12px; color: var(--muted); }
.var-table-head, .var-table-line { display: grid; gap: 6px; align-items: center; }
.var-table-cols-1 :is(.var-table-head, .var-table-line) { grid-template-columns: minmax(0, 1fr) 36px; }
.var-table-cols-2 :is(.var-table-head, .var-table-line) { grid-template-columns: repeat(2, minmax(0, 1fr)) 36px; }
.var-table-cols-3 :is(.var-table-head, .var-table-line) { grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)) 36px; }
.var-table-head { margin-bottom: 4px; }
.var-table-head, .var-table-label { font-size: 11px; font-weight: 500; line-height: 1.4; color: var(--muted); }
.var-table-field { display: grid; gap: 2px; min-width: 0; }
.var-table-tick { display: flex; align-items: center; gap: 7px; min-height: 28px; min-width: 0; }
.var-table-tick .var-table-label { font-size: 12px; color: var(--fg); }
.var-table-line .var-table-label {
  position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
.var-table-open { display: grid; gap: 6px; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
.var-table-open-head { display: flex; gap: 6px; align-items: end; }
.var-table-open-head .var-table-name { flex: 1 1 0; }
.var-table-open-head .var-table-kind { flex: 0 0 104px; }
.var-table .var-table-kind select { height: 36px; padding-block: 0; }
.var-table-card, .var-table-all { min-width: 0; border: 1px solid var(--border); border-radius: 6px; }
.var-table-card > summary, .var-table-all > summary {
  padding: 8px 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; font-size: 12px; color: var(--muted);
}
.var-table-card > summary b { margin-right: 6px; font-weight: 600; color: var(--fg); }
.var-table-body { padding: 2px 10px 10px; }
.var-table-group { margin: 0; padding: 0 0 0 10px; border: 0; border-left: 2px solid var(--border); }
.var-table-group > legend { padding: 0; font-size: 12px; font-weight: 600; color: var(--fg); }
.var-table textarea {
  box-sizing: border-box; width: 100%; min-height: 36px; border: 1px solid var(--border); border-radius: 6px;
  padding: 7px 9px; background: var(--surface); color: var(--fg); font: inherit; resize: vertical;
}
.var-table textarea:focus { outline: none; border-color: var(--accent); }
.var-row .var-table input[aria-invalid="true"], .var-row .var-table textarea[aria-invalid="true"] { border-color: var(--danger, #b42318); }
.var-table-add, .var-table-remove {
  box-sizing: border-box; min-height: 36px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--surface); color: var(--fg); font: inherit; cursor: pointer;
}
.var-table-add { justify-self: start; margin-top: 6px; padding: 6px 12px; font-size: 13px; }
.var-table-remove { width: 36px; padding: 0; }
@media (max-width: 480px) {
  .var-table-cols-3 .var-table-head { display: none; }
  .var-table-cols-3 .var-table-line {
    grid-template-columns: repeat(2, minmax(0, 1fr)) 36px; align-items: end; padding-bottom: 8px; border-bottom: 1px solid var(--border);
  }
  .var-table-cols-3 .var-table-label { position: static; width: auto; height: auto; clip-path: none; }
  .var-table-cols-3 .var-table-name { grid-column: 1 / 3; grid-row: 1; }
  .var-table-cols-3 .var-table-remove { grid-column: 3; grid-row: 1; }
}
`;

// ────────────────────────────────────────────────────────────────
// Drawing
// ────────────────────────────────────────────────────────────────

const renderBox = ({ id, cell: { shape, text, ticked } }: TableRow, base: string): string => {
  const at = `id="${e(base)}-${id}" ${BOX}="${id}"`;
  if (shape.kind === 'boolean') return `<input type="checkbox" ${at}${ticked ? ' checked' : ''}>`;
  if (shape.long || shape.kind === 'list' || shape.kind === 'json') {
    // A browser drops the first line break in a text area: this one, not the owner's.
    return `<textarea rows="3" ${at}${shape.kind === 'json' ? ' spellcheck="false"' : ''}>\n${e(text)}</textarea>`;
  }
  return `<input type="text" ${at} value="${e(text)}" autocomplete="off"${shape.kind === 'number' ? ' inputmode="decimal"' : ''}>`;
};

const renderAdd = (group: number): string =>
  `<button type="button" class="var-table-add" ${ADD}="${group}">Add a row</button>`;

/** A box with its label, or a group's boxes under theirs. */
const renderField = (row: TableRow, base: string, label = humanizeAskField(row.name)): string => {
  const { shape, rows, open } = row.cell;
  if (shape.kind === 'group') {
    const inside = open ? renderOpenRows(row.cell, base, row.id) : rows.map((field) => renderField(field, base)).join('');
    return `<fieldset class="var-table-group"><legend>${e(label)}</legend>${inside}</fieldset>`;
  }
  const name = `<span class="var-table-label">${e(label)}${shape.kind === 'list' ? ', one per line' : ''}</span>`;
  return shape.kind === 'boolean'
    ? `<label class="var-table-tick">${renderBox(row, base)}${name}</label>`
    : `<label class="var-table-field">${name}${renderBox(row, base)}</label>`;
};

/** What is in a row that is one box of its own. An unticked "Yes" is a no. */
const renderValue = (row: TableRow, base: string): string =>
  renderField(row, base, { boolean: 'Yes', group: 'Rows inside' }[row.cell.shape.kind as 'boolean' | 'group'] ?? 'Value');

const renderName = (row: TableRow, base: string): string =>
  `<label class="var-table-field var-table-name"><span class="var-table-label">Name</span><input type="text" id="${e(base)}-${row.id}-name"
    ${NAME}="${row.id}" value="${e(row.name)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`;

const renderRemove = (row: TableRow): string =>
  `<button type="button" class="var-table-remove" ${REMOVE}="${row.id}" aria-label="Remove this row" title="Remove this row">×</button>`;

const renderKind = (row: TableRow, base: string): string =>
  `<label class="var-table-field var-table-kind"><span class="var-table-label">Kind</span><select id="${e(base)}-${row.id}-kind"
    ${KIND}="${row.id}">${KINDS.map(([kind, label]) =>
      `<option value="${kind}"${kind === row.cell.shape.kind ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`;

const renderLine = (row: TableRow, base: string, named: boolean): string =>
  `<div class="var-table-line" ${ROW}="${row.id}">${named ? renderName(row, base) : ''}${
    row.cell.shape.kind === 'group' ? row.cell.rows.map((field) => renderField(field, base)).join('') : renderValue(row, base)
  }${renderRemove(row)}</div>`;

const renderOpenRow = (row: TableRow, base: string, named: boolean, says: boolean): string =>
  `<div class="var-table-open" ${ROW}="${row.id}"><div class="var-table-open-head">${named ? renderName(row, base) : ''}${
    says ? renderKind(row, base) : ''}${renderRemove(row)}</div><div ${VALUE}="${row.id}">${renderValue(row, base)}</div></div>`;

/** The rows of a group that the owner adds to and names; each says what it holds. */
const renderOpenRows = (group: TableCell, base: string, holder: number): string =>
  `<div class="var-table-rows" ${ROWS}="${holder}">${
    group.rows.map((row) => renderOpenRow(row, base, true, true)).join('')}</div>${renderAdd(holder)}`;

const firstText = ({ shape, rows, text }: TableCell): string =>
  (shape.kind === 'group' ? rows.map((row) => firstText(row.cell)).find((found) => found !== '') ?? '' : text);

const renderCardTitle = (row: TableRow, named: boolean): string =>
  `<b>${e(row.name || (named ? 'New row' : 'Row'))}</b>${e(firstText(row.cell))}`;

const renderCard = (row: TableRow, base: string, named: boolean): string =>
  `<details class="var-table-card" ${ROW}="${row.id}"${row.added ? ' open' : ''}><summary>${renderCardTitle(row, named)}</summary>
    <div class="var-table-body"><div class="var-table-open-head">${named ? renderName(row, base) : ''}${renderRemove(row)}</div>${
      row.cell.shape.kind === 'group' ? row.cell.rows.map((field) => renderField(field, base)).join('') : renderValue(row, base)
    }</div></details>`;

const isShort = ({ kind, long }: TableShape): boolean => !long && (kind === 'text' || kind === 'number' || kind === 'boolean');

/** The headings of a table whose rows fit on a line each, else `null`. */
const columnsOf = ({ root: { rowShape, rows }, named }: TableDraft): string[] | null => {
  if (rowShape === null || rows.some((row) => row.cell.shape.kind !== rowShape.kind)) return null;
  const fields: Array<readonly [string, TableShape]> = rowShape.kind === 'group' ? [...rowShape.fields!] : [['value', rowShape]];
  if (fields.length === 0 || fields.length > 2 || !fields.every(([, shape]) => isShort(shape))) return null;
  if (named && fields.length === 2 && fields.every(([, shape]) => shape.kind === 'text')) return null;
  return [...(named ? ['Name'] : []), ...fields.map(([name]) => humanizeAskField(name))];
};

type RenderRow = (row: TableRow) => string;

const rowRenderer = (draft: TableDraft, columns: string[] | null, base: string): RenderRow => {
  const { named, root: { rowShape } } = draft;
  if (columns !== null) return (row) => renderLine(row, base, named);
  if (rowShape?.kind === 'group') return (row) => renderCard(row, base, named);
  return (row) => renderOpenRow(row, base, named, rowShape === null);
};

const countOf = (draft: TableDraft): string => `${draft.root.rows.length} rows`;

/** The whole table, as `wireTableSettings` puts it in its place. */
export const renderTable = (draft: TableDraft, base: string): string => {
  const columns = columnsOf(draft);
  const { rows } = draft.root;
  const heading = columns === null ? '' : `<div class="var-table-head" aria-hidden="true">${
    columns.map((column) => `<span>${e(column)}</span>`).join('')}</div>`;
  const table = `<div${columns === null ? '' : ` class="var-table-cols-${columns.length}"`}>${heading}<div class="var-table-rows" ${ROWS}="0">${
    rows.map(rowRenderer(draft, columns, base)).join('')}</div>${renderAdd(0)}</div>`;
  return rows.length <= MANY_ROWS ? table
    : `<details class="var-table-all"><summary ${COUNT}>${countOf(draft)}</summary><div class="var-table-body">${table}</div></details>`;
};

// ────────────────────────────────────────────────────────────────
// Typing
// ────────────────────────────────────────────────────────────────

export interface WireTableSettingsOptions {
  /** The recipe's settings, and the values the form shows. */
  readonly variables: Readonly<Record<string, VariableDefault>>;
  readonly values: Readonly<Record<string, unknown>>;
  readonly idPrefix: string;
  /** Called with a setting's whole value on every change. */
  readonly onChange: (key: string, value: unknown) => void;
  /** Kept by a host that draws its form again while it is open: a row without a name yet is in no value, only here. */
  readonly drafts?: Map<string, TableDraft>;
}

export interface TableSettingsHandle {
  /** The first thing to put right in any of the tables, as a sentence. Its box is marked, and its card opened. */
  problem(): string | null;
}

/** Draws each table the form left a place for (`renderVariableWidget`), and reports what the owner changes in it. */
export const wireTableSettings = (root: ParentNode, opts: WireTableSettingsOptions): TableSettingsHandle => {
  const places = typeof root.querySelectorAll === 'function'
    ? Array.from(root.querySelectorAll<HTMLElement>(`[${TABLE_VARIABLE_ATTR}]`)) : [];
  const problems = places.map((place) => wireTable(place, opts));
  return {
    problem: () => {
      for (const problem of problems) {
        const found = problem();
        if (found !== null) return found;
      }
      return null;
    },
  };
};

const wireTable = (place: HTMLElement, opts: WireTableSettingsOptions): (() => string | null) => {
  const key = place.getAttribute(TABLE_VARIABLE_ATTR)!;
  const { label, value, table } = toWidgetShape(key, opts.variables[key]!, opts.values[key]);
  const base = `${opts.idPrefix}-${key}`;
  const kept = opts.drafts?.get(key);
  const draft = kept !== undefined && JSON.stringify(tableValue(kept)) === JSON.stringify(value)
    ? kept : tableDraft(table?.declared, value);
  opts.drafts?.set(key, draft);
  // Text the one-line box saved: what the table shows is what is saved.
  if (typeof opts.values[key] === 'string') opts.onChange(key, asTable(opts.values[key]));
  const renderRow = rowRenderer(draft, columnsOf(draft), base);
  place.innerHTML = renderTable(draft, base);

  const report = (): void => {
    const count = place.querySelector(`[${COUNT}]`);
    if (count !== null) count.textContent = countOf(draft);
    opts.onChange(key, tableValue(draft));
  };
  place.addEventListener('input', (event) => {
    if (!takeTyping(draft, event.target as HTMLInputElement, place, base)) return;
    report();
  });
  place.addEventListener('click', (event) => {
    const button = (event.target as Element).closest(`[${ADD}], [${REMOVE}]`);
    if (button === null) return;
    if (button.hasAttribute(ADD)) showNewRow(draft, button, renderRow, base);
    else dropRow(draft, button);
    report();
  });
  return () => {
    const problem = tableProblem(draft);
    if (problem === null) return null;
    markBox(place.querySelector(`[${problem.part === 'name' ? NAME : BOX}="${problem.id}"]`));
    return `${label}: ${problem.text}`;
  };
};

/** Puts what was typed or chosen in the draft. False for a box that is none of the table's. */
const takeTyping = (draft: TableDraft, box: HTMLInputElement, place: HTMLElement, base: string): boolean => {
  const idIn = (attr: string): number | undefined => (box.hasAttribute(attr) ? Number(box.getAttribute(attr)) : undefined);
  const named = idIn(NAME), filled = idIn(BOX), chosen = idIn(KIND);
  if (named !== undefined) nameRow(draft, named, box.value);
  else if (filled !== undefined) fillRow(draft, filled, box.type === 'checkbox' ? { ticked: box.checked } : { text: box.value });
  else if (chosen !== undefined) {
    const row = setRowKind(draft, chosen, box.value as TableKind);
    const shown = place.querySelector(`[${VALUE}="${chosen}"]`);
    if (row !== undefined && shown !== null) shown.innerHTML = renderValue(row, base);
  } else return false;
  box.removeAttribute('aria-invalid');
  const card = box.closest(`.var-table-card[${ROW}]`);
  const row = draft.root.rows.find((one) => String(one.id) === card?.getAttribute(ROW));
  const title = card?.querySelector('summary');
  if (row !== undefined && title) title.innerHTML = renderCardTitle(row, draft.named);
  return true;
};

const showNewRow = (draft: TableDraft, button: Element, renderRow: RenderRow, base: string): void => {
  const holder = Number(button.getAttribute(ADD));
  const row = holder === 0 ? addRow(draft) : addRow(draft, holder);
  const rows = button.previousElementSibling!;
  rows.insertAdjacentHTML('beforeend', holder === 0 ? renderRow(row) : renderOpenRow(row, base, true, true));
  rows.lastElementChild!.querySelector<HTMLElement>('input, textarea, select')?.focus();
};

/** The keyboard goes on to the next row, or, without one, to Add. */
const dropRow = (draft: TableDraft, button: Element): void => {
  const row = button.closest(`[${ROW}]`)!;
  const add = row.parentElement!.nextElementSibling as HTMLElement;
  const next = row.nextElementSibling ?? row.previousElementSibling;
  removeRow(draft, Number(button.getAttribute(REMOVE)));
  row.remove();
  (next?.querySelector<HTMLElement>(`summary, [${REMOVE}]`) ?? add).focus();
};

const markBox = (box: Element | null): void => {
  box?.setAttribute('aria-invalid', 'true');
  for (let card = box?.closest('details') ?? null; card !== null; card = card.parentElement?.closest('details') ?? null) card.open = true;
};
