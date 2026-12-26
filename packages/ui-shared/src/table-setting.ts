/** A setting that holds a table, as the owner edits it: a range for each deal stage, a text for each kind of contact.
 *
 *  Its value is an object of named rows, or a list of records. No box could hold that: a one-line text box showed
 *  `[object Object]`, the settings form called it empty, and 25 shipped recipes could not save any setting (2026-12-24).
 *
 *  The draft is what the owner sees and changes. `tableValue` is what it says, `tableProblem` what is wrong with it, and
 *  `table-setting-view.ts` draws it.
 *
 *  What a row holds comes from the rows the recipe brings, its default: a new row gets the same boxes, empty. Where they do
 *  not say (there are none, or no two are alike), each row says what it holds itself.
 *
 *  ⛔ A box nobody touched gives back exactly what it held. A table can hold what no box shows well (a null, a list of
 *  lists), and saving another setting must not change it. */
import { humanizeAskField } from '@recued/contracts';

export type TableKind = 'text' | 'number' | 'boolean' | 'list' | 'group' | 'json';

/** The boxes a value is drawn with, without the value. */
export interface TableShape {
  readonly kind: TableKind;
  /** Text that needs more than one line. */
  readonly long?: true;
  /** A list whose items are numbers. */
  readonly numbers?: true;
  /** A group's fields. */
  readonly fields?: ReadonlyMap<string, TableShape>;
}

export interface TableCell {
  readonly shape: TableShape;
  /** What is typed: for a list one item a line, for anything no other box can show its JSON. */
  text: string;
  ticked: boolean;
  /** A group's rows: the owner's, to add and to name, when it is `open`; else the fields the recipe gave it. */
  rows: TableRow[];
  readonly open: boolean;
  /** What a new row of an open group holds; `null` when each row says it itself. */
  readonly rowShape: TableShape | null;
  /** What it held before any change. */
  readonly held: unknown;
  changed: boolean;
}

export interface TableRow {
  readonly id: number;
  name: string;
  cell: TableCell;
  /** Added since the form opened: left blank, it is not a row. */
  readonly added: boolean;
}

export interface TableDraft {
  readonly root: TableCell;
  /** Rows with a name (an object), or without one (a list of records). */
  readonly named: boolean;
  /** Whether the recipe brings a table of its own, also an empty one. */
  readonly declared: boolean;
  nextId: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isRecordList = (value: unknown): value is Array<Record<string, unknown>> =>
  Array.isArray(value) && value.length > 0 && value.every(isRecord);

/** Whether a setting is edited as a table: it is declared as one, or what it holds is one. `value` is the saved one, else
 *  the default. A list of plain items keeps its one-line box, and `json` that is no table its text. */
export const isTableSetting = (type: string, declared: unknown, value: unknown): boolean => {
  if (type === 'object') return true;
  const emptied = Array.isArray(value) && value.length === 0 && isRecordList(declared);
  if (type === 'array') return isRecordList(value) || emptied;
  if (type !== 'json') return false;
  return isRecord(value) || isRecordList(value) || emptied || (typeof value === 'string' && isRecord(declared));
};

/** `value` as a table. The one-line box saved text, so a table written there as JSON is read as the table it spells. */
export const asTable = (value: unknown): Record<string, unknown> | unknown[] | undefined => {
  if (isRecord(value) || Array.isArray(value)) return value;
  if (typeof value !== 'string') return undefined;
  const parsed = jsonIn(value);
  return isRecord(parsed) || isRecordList(parsed) ? parsed : undefined;
};

const jsonIn = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

// ────────────────────────────────────────────────────────────────
// What a row holds
// ────────────────────────────────────────────────────────────────

const LONG_TEXT = 60;

const shapeOf = (value: unknown): TableShape => {
  if (typeof value === 'number' || typeof value === 'boolean') return { kind: typeof value as 'number' | 'boolean' };
  if (Array.isArray(value)) return shapeOfList(value);
  if (isRecord(value)) {
    return { kind: 'group', fields: new Map(Object.entries(value).map(([name, held]) => [name, shapeOf(held)])) };
  }
  return typeof value === 'string' && (value.length > LONG_TEXT || value.includes('\n'))
    ? { kind: 'text', long: true } : { kind: 'text' };
};

const shapeOfList = (items: readonly unknown[]): TableShape => {
  if (items.length > 0 && items.every((item) => typeof item === 'number')) return { kind: 'list', numbers: true };
  const lines = items.every((item) => typeof item === 'string' && item.trim() !== '' && !item.includes('\n'));
  return { kind: lines ? 'list' : 'json' };
};

/** One shape for two values: the first's, with every field either has. */
const merged = (first: TableShape, second: TableShape): TableShape => {
  if (first.kind !== second.kind) return first;
  if (first.kind !== 'group') return first.long || !second.long ? first : second;
  const fields = new Map(first.fields);
  for (const [name, shape] of second.fields ?? []) {
    const held = fields.get(name);
    fields.set(name, held === undefined ? shape : merged(held, shape));
  }
  return { kind: 'group', fields };
};

/** What every row holds, as the recipe's own rows say it. One row of text says it. One named record does not:
 *  `{"format": {…}}` may be one row of many, or the only place for a format. */
const rowShapeOf = (rows: readonly unknown[], named: boolean): TableShape | null => {
  const shapes = rows.map(shapeOf);
  const first = shapes[0];
  if (first === undefined || first.kind === 'json' || shapes.some((shape) => shape.kind !== first.kind)) return null;
  if (named && first.kind !== 'text' && shapes.length < 2) return null;
  const alike = !named || first.kind !== 'group'
    || [...first.fields!.keys()].some((name) => shapes.every((shape) => shape.fields!.has(name)));
  return alike ? shapes.reduce(merged) : null;
};

// ────────────────────────────────────────────────────────────────
// The draft
// ────────────────────────────────────────────────────────────────

const textOf = (value: unknown, kind: TableKind): string => {
  if (value === undefined || value === null) return '';
  if (kind === 'json') return JSON.stringify(value, null, 2);
  return kind === 'list' ? (value as unknown[]).join('\n') : String(value);
};

type Ids = Pick<TableDraft, 'nextId'>;

/** The boxes of a value the recipe or the owner has, or, with `added`, of a new row: `like` says which boxes it gets. */
const cellOf = (value: unknown, like: TableShape | null, ids: Ids, added = false): TableCell => {
  const own = value === undefined || value === null ? like ?? { kind: 'text' as const } : shapeOf(value);
  const shape = like === null ? own : like.kind === own.kind ? merged(like, own) : own;
  const open = shape.kind === 'group' && (like === null || shape.fields!.size === 0);
  const rows = shape.kind !== 'group' ? [] : [...shape.fields!].map(([name, field]) => ({
    id: ids.nextId++,
    name,
    cell: cellOf(isRecord(value) && Object.hasOwn(value, name) ? value[name] : undefined, open ? null : field, ids, added),
    added,
  }));
  return {
    shape, rows, open, rowShape: null,
    text: shape.kind === 'group' || shape.kind === 'boolean' ? '' : textOf(value, shape.kind),
    ticked: value === true,
    // An unticked box of a new row is a "no" the owner sees; one of a row that never had the field is not.
    held: added && shape.kind === 'boolean' ? false : value,
    changed: added && shape.kind === 'group',
  };
};

/** `declared` is the recipe's default; `value` what the setting holds, the default included. */
export const tableDraft = (declared: unknown, value: unknown): TableDraft => {
  const brought = asTable(declared);
  const held = asTable(value) ?? brought;
  const named = !Array.isArray(held);
  const ids: Ids = { nextId: 1 };
  const rows = Object.entries(held ?? {});
  const own = rowShapeOf(Object.values(brought ?? {}), named) ?? (named ? null : rowShapeOf(Object.values(held ?? {}), false));
  // A field only a saved row has is still a box of every row.
  const rowShape = own === null ? null : rows.map(([, row]) => shapeOf(row)).filter((shape) => shape.kind === own.kind).reduce(merged, own);
  const root: TableCell = {
    shape: { kind: 'group' }, text: '', ticked: false, open: true, rowShape, held, changed: false,
    rows: rows.map(([name, row]) => ({ id: ids.nextId++, name: named ? name : '', cell: cellOf(row, rowShape, ids), added: false })),
  };
  return { root, named, declared: brought !== undefined, nextId: ids.nextId };
};

/** Runs `change` on the row with this id, and marks each group around it as changed. */
const inRow = (group: TableCell, id: number, change: (row: TableRow, group: TableCell) => void): boolean => {
  for (const row of group.rows) {
    if (row.id === id) change(row, group);
    else if (!inRow(row.cell, id, change)) continue;
    group.changed = true;
    return true;
  }
  return false;
};

export const nameRow = (draft: TableDraft, id: number, name: string): void => {
  inRow(draft.root, id, (row) => { row.name = name.trim(); });
};

export const fillRow = (draft: TableDraft, id: number, typed: { readonly text: string } | { readonly ticked: boolean }): void => {
  inRow(draft.root, id, ({ cell }) => { Object.assign(cell, typed, { changed: true }); });
};

export const removeRow = (draft: TableDraft, id: number): void => {
  inRow(draft.root, id, (row, group) => { group.rows = group.rows.filter((other) => other !== row); });
};

const newRow = (group: TableCell, ids: Ids): TableRow =>
  ({ id: ids.nextId++, name: '', cell: cellOf(undefined, group.rowShape, ids, true), added: true });

/** A blank row at the end of the table, or of the open group that the row `within` holds. */
export const addRow = (draft: TableDraft, within?: number): TableRow => {
  let group = draft.root;
  if (within !== undefined) inRow(draft.root, within, (row) => { group = row.cell; });
  const row = newRow(group, draft);
  group.rows = [...group.rows, row];
  group.changed = true;
  return row;
};

/** What a row holds, said by the owner. What is typed stays where it can. */
export const setRowKind = (draft: TableDraft, id: number, kind: TableKind): TableRow | undefined => {
  let changed: TableRow | undefined;
  inRow(draft.root, id, (row) => {
    const { shape, text, ticked } = row.cell;
    const value = cellValue(row.cell);
    if (kind === 'group') {
      row.cell = { ...cellOf(isRecord(value) ? value : {}, null, draft), changed: true };
      if (row.cell.rows.length === 0) row.cell.rows = [newRow(row.cell, draft)];
    } else {
      const typed = shape.kind === 'group' ? textOf(value ?? {}, 'json') : shape.kind === 'boolean' ? String(ticked) : text;
      row.cell = { ...cellOf(undefined, { kind }, draft), text: kind === 'boolean' ? '' : typed, ticked: typed.trim() === 'true', changed: true };
    }
    changed = row;
  });
  return changed;
};

// ────────────────────────────────────────────────────────────────
// What it says
// ────────────────────────────────────────────────────────────────

const hasContent = ({ shape, rows, open, ticked, text }: TableCell): boolean => {
  if (shape.kind === 'group') return rows.some((row) => (open && row.name !== '') || hasContent(row.cell));
  return shape.kind === 'boolean' ? ticked : text.trim() !== '';
};

/** A row with nothing in it is not a row, unless that is how it was. */
const isBlank = (row: TableRow): boolean =>
  row.name === '' && !hasContent(row.cell) && (row.added || row.cell.changed);

const linesOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
const numberIn = (text: string): number | undefined =>
  text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : undefined;

/** What a box says; `undefined` when it says nothing. */
const cellValue = (cell: TableCell): unknown => {
  if (!cell.changed) return cell.held;
  switch (cell.shape.kind) {
    case 'group': {
      const value = groupValue(cell);
      return cell.held === undefined && Object.keys(value).length === 0 ? undefined : value;
    }
    case 'boolean': return cell.ticked;
    case 'number': return numberIn(cell.text);
    case 'json': return jsonIn(cell.text);
    case 'list': return cell.shape.numbers ? linesOf(cell.text).map(numberIn).filter((item) => item !== undefined) : linesOf(cell.text);
    default: return cell.text === '' ? undefined : cell.text;
  }
};

/** A row's own value: one whose box was left empty is still a row. */
const rowValue = ({ cell }: TableRow): unknown => {
  const value = cellValue(cell);
  const empty: Partial<Record<TableKind, unknown>> = { text: '', list: [], group: {} };
  return value === undefined ? empty[cell.shape.kind] : value;
};

/** An empty field of a record is left out, so that a recipe which says what to show without one (`coalesce`) says it. */
const groupValue = ({ rows, open }: TableCell): Record<string, unknown> => Object.fromEntries(
  (open ? rows.filter((row) => row.name !== '') : rows)
    .map((row) => [row.name, open ? rowValue(row) : cellValue(row.cell)] as const)
    .filter(([, value]) => value !== undefined),
);

/** The setting's value. A table emptied of its rows is an empty table, or no value where the recipe brings none. */
export const tableValue = ({ root, named, declared }: TableDraft): unknown => {
  if (!root.changed) return root.held;
  const value = named ? groupValue(root) : root.rows.filter((row) => !isBlank(row)).map(rowValue).filter((row) => row !== undefined);
  return Object.keys(value).length === 0 && !declared ? undefined : value;
};

/** Whether a table holds anything. */
export const hasRows = (value: unknown): boolean => Object.keys(asTable(value) ?? {}).length > 0;

export interface TableProblem {
  /** The row whose box, or whose name, is wrong. */
  readonly id: number;
  readonly part: 'name' | 'box';
  readonly text: string;
}

/** What a box should hold instead of what is typed. `own`: it is the row's only box, so it cannot be left empty either. */
const wrongIn = ({ shape, text, changed, held }: TableCell, own: boolean): string | null => {
  if (!changed && held !== undefined) return null;
  if (text.trim() === '' && !own) return null;
  if (shape.kind === 'number') return numberIn(text) === undefined ? 'a number' : null;
  if (shape.kind === 'json') return jsonIn(text) === undefined ? 'valid JSON' : null;
  return shape.numbers && linesOf(text).some((line) => numberIn(line) === undefined) ? 'a number on each line' : null;
};

const problemIn = (group: TableCell, named: boolean, at?: string): TableProblem | null => {
  const names = new Set<string>();
  for (const [index, row] of group.rows.entries()) {
    if (group.open && isBlank(row)) continue;
    const { name } = row;
    if (group.open && named && name === '') return { id: row.id, part: 'name', text: 'give every row a name.' };
    if (group.open && named && names.has(name)) return { id: row.id, part: 'name', text: `two rows are named “${name}”.` };
    names.add(name);
    const whose = at ?? (named ? `“${name}”` : `row ${index + 1}`);
    const wrong = wrongIn(row.cell, group.open);
    if (wrong !== null) {
      const where = at === undefined ? '' : ` in ${group.open ? `“${name}”` : humanizeAskField(name)}`;
      return { id: row.id, part: 'box', text: `${whose} needs ${wrong}${where}.` };
    }
    const inside = problemIn(row.cell, true, whose);
    if (inside !== null) return inside;
  }
  return null;
};

/** The first thing to put right before the table can be saved. */
export const tableProblem = ({ root, named }: TableDraft): TableProblem | null => (root.changed ? problemIn(root, named) : null);
