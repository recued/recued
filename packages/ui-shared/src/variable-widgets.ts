/** Recipe-variable form widgets — shared across install dialog,
 *  schedule editor, and Kitchen editor.
 *
 *  A recipe's `variables` map carries two shapes per entry:
 *    - A primitive default (`number | boolean | string | string[]`),
 *      in which case the widget type is inferred from the JS type.
 *    - A `ValueHint` object (`{ label, type, options?, help?, ... }`),
 *      which lets the author control labelling / options / help text.
 *
 *  `renderVariableWidget` normalises both shapes into a single typed
 *  render path. The output reuses the `typedField` primitive for
 *  string/number/boolean/enum, and adds two widget types the primitive
 *  doesn't cover directly:
 *    - `secret` — password input + "Store in Settings > Connections"
 *      hint when the variable is sourced from a vault-style hint.
 *    - `multi` — grid of checkboxes when the default is a `string[]`
 *      of allowable values.
 *
 *  Callers own the surrounding section styling. Each row is a
 *  `<div class="var-row">` wrapper with label/help/input inside; the
 *  caller prepends/appends any extra chrome (remove button, rename
 *  input, etc.).
 *
 *  The change-event binding is standardised: every input carries
 *  `data-var-key="{name}"` + `data-var-type="{type}"`, so a single
 *  delegated listener on the surface root can read `el.dataset.varKey`
 *  + `el.dataset.varType` and dispatch through `readWidgetValue`.
 *
 *  See `__tests__/variable-widgets.test.ts` for every widget shape
 *  + change-event path.
 */

import { isListOfNumbers, listFromTypedText, listSettingChoices, recordRefWords, splitSpacedItems } from '@recued/contracts';
import type {
  ListChoices, MailboxCollection, MailboxSetting, ProjectSetting, VariableDefault, ValueHint,
} from '@recued/contracts';
import { initialRefPickerState } from './ref-picker/model.js';
import { localToIsoWithOffset } from './form-renderer/read.js';
import { renderRefPicker } from './ref-picker/render.js';
import { hasRows, isTableSetting } from './table-setting.js';
import { e } from './template.js';
import { settingChoices } from './setting-choices.js';

export type WidgetType =
  /** D-215 slice 5 — an INSTANT picker. Distinct from `text` because a
   *  bare string is how every time-valued arg in the corpus is declared
   *  today, and a zone-less wall clock parsed server-side resolves in the
   *  SERVER's zone (§ 4.6). `readWidgetValue` therefore sends it WITH the
   *  browser's offset — the owner's zone is only known here. */
  | 'datetime'
  /** A calendar DAY (`YYYY-MM-DD`), not an instant: no time, no zone, so it
   *  reads the same wherever it is read. What a due or target date is. */
  | 'date'
  /** D-215 slice 5 — an ORDERED list of file refs. Selection order is part
   *  of the value (a carousel), so it is not a set. */
  | 'file_ref_array'
  | 'text'
  /** A multi-LINE string. Every other string-ish widget is a one-line
   *  `<input>`, and a browser strips the newlines out of a multi-line paste on
   *  its way into one — so the value still arrives, as a single run-on
   *  paragraph with every list and heading flattened, and nothing reports that
   *  the structure was lost. Recipes ask for it with `type: 'long_text'`.
   *
   *  ⛔ NOT a widening of `'text'`. The 26 shipped `type: 'text'` variables are
   *  short values (a search window like `pw`, an address), and turning those
   *  into text areas would be a UI change to two dozen recipes nobody asked
   *  for. New name, new widget, existing rows untouched.
   *
   *  ⚠ `readWidgetValue` needs NO branch for this: it falls through to `.value`,
   *  and `HTMLTextAreaElement.value` is the same property. `validateWidgetValue`
   *  likewise treats it as the string it is. */
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'multi'
  | 'secret'
  | 'file_ref'
  /** A reference to one of the owner's stored Records rows, chosen from a
   *  search. Carries the entity its picker searches. */
  | 'record_ref'
  /** D-315 §5.2 — one of the owner's mail templates, chosen from a list of
   *  them (`mail-template-variable.ts`). A recipe setting, never a per-run
   *  input: the recipe's trigger is narrowed to the one it holds. */
  | 'mail_template'
  /** One of the owner's mailboxes or calendars, chosen from a list of them
   *  (`mailbox-variable.ts`). Never declared: a text setting becomes one when
   *  the server says its steps read or send mail through it
   *  (`ServerRecipeListEntry.mailbox_settings`, `asMailboxWidget`). */
  | 'mailbox'
  /** D-402 slice H2b — one of the owner's paired browsers, chosen from a list of them by name
   *  (`browser-variable.ts`), holding its lasting id. Never declared: a text setting becomes one when the
   *  server says a browser step takes it as its browser (`ServerRecipeListEntry.browser_settings`,
   *  `asBrowserWidget`). */
  | 'browser'
  /** One of the owner's projects, chosen from a list of them by title, or, for a list setting (`list`),
   *  several of them, ticked (`project-variable.ts`). It holds their ids. Never declared: a setting becomes
   *  one when the server says its steps use it as a project (`ServerRecipeListEntry.project_settings`,
   *  `asProjectWidget`). */
  | 'project'
  /** Named rows, or a list of records (`table-setting.ts`): the setting is declared `object`, or `json` or `array` with
   *  a table in it. */
  | 'table';

export interface WidgetShape {
  key: string;
  label: string;
  type: WidgetType;
  help?: string;
  link?: string;
  options?: readonly string[];
  epochUnit?: 'ms' | 's';
  /** For a `record_ref` — the entity its picker searches. Carried through so
   *  the renderer need not re-read the hint. */
  entity?: string;
  /** Optional equality scope for that entity's picker. This is presentation
   *  narrowing only; the operation remains the authority for the value. */
  entityFilter?: Readonly<Record<string, string>>;
  /** For a `mail_template` — the kind of email its starter reads, when the
   *  recipe brings one: the picker offers the owner's templates of that kind. */
  templateType?: string;
  /** For a `boolean` or `select` — the recipe brings no answer of its own, so none may be chosen. */
  noPreset?: true;
  /** For a `mailbox` — what it names, and whether a step sends from it (then
   *  only a mailbox that can send is offered). */
  mailbox?: { readonly collection: MailboxCollection; readonly sends: boolean };
  value: unknown;
  optional?: boolean;
  /** A list setting (`type: 'array'`): still a one-line box, which shows the
   *  list as `a, b` and reads back the list it spells, of numbers when the
   *  default is. Without it the box handed a recipe the text.
   *
   *  D-314: on a list setting with choices, what its ticked boxes read as. */
  list?: 'numbers' | 'text';
  /** D-314 — a list setting with `options`: its checkboxes in order, each
   *  `value` as the box carries it. A saved item that is none of the choices
   *  comes last and ticked, so the owner sees it rather than losing it on the
   *  next save. `value` above is then the ticked values, in this order. */
  choices?: ReadonlyArray<{ value: string; label: string }>;
  /** For a `table` — the recipe's own rows, which say what a new row holds. */
  table?: { readonly declared: unknown };
}

/** On a list setting's box: `numbers` or `text`, what its items read as.
 *  D-314: also on the checkbox grid of a list setting with choices. */
export const LIST_VARIABLE_ATTR = 'data-var-list';
/** D-314 — on the checkbox grid of an optional list setting: nothing ticked is
 *  no value, as a blank box is, so its consumer's "none" applies (channels:
 *  every channel set up). Without it, nothing ticked reads as the empty list
 *  the form refuses. */
export const OPTIONAL_LIST_ATTR = 'data-var-optional';
/** Where a table is drawn (value = the setting's key): `wireTableSettings` fills it. */
export const TABLE_VARIABLE_ATTR = 'data-recued-table-variable';

/** Marker on a `file_ref` variable row (value = recipe variable key). Hosts
 *  with a file-inventory search caller attach the shared RefPicker here; hosts
 *  without one render a pasteable ref input instead. */
export const FILE_REF_VARIABLE_ATTR = 'data-recued-file-ref-variable';

/** D-215 slice 5 residual — the same marker for a `file_ref[]` row. Separate
 *  from the singular attribute so a host's mount loop can never cross-match:
 *  the two widgets differ in their VALUE SHAPE (a string vs an ordered list),
 *  and a picker attached to the wrong one would write the wrong type. */
export const FILE_REF_ARRAY_VARIABLE_ATTR = 'data-recued-file-refs-variable';
/** The ordered `<ol>` inside a `file_ref[]` row. Carries the row's
 *  `data-var-key` / `data-var-type` (mirroring how `multi` puts them on the
 *  checkbox grid) — it IS the value, so it is what `readWidgetValue` walks. */
export const FILE_REF_ARRAY_LIST_ATTR = 'data-recued-file-refs-list';
/** One selected file, value = the stored `file_ref` id. DOM order is the
 *  value's order. */
export const FILE_REF_ARRAY_ITEM_ATTR = 'data-recued-file-refs-item';
/** `up` | `down` | `remove` on a row control. */
export const FILE_REF_ARRAY_ACTION_ATTR = 'data-recued-file-refs-action';
/** The 0-based position the control acts on — read together with the action. */
export const FILE_REF_ARRAY_INDEX_ATTR = 'data-recued-file-refs-index';

export interface VariableWidgetRenderOptions {
  /** Render a name→file_ref combobox shell instead of the fallback text box.
   *  Covers both the singular `file_ref` row and the ordered `file_ref[]` one
   *  — the same owner-file inventory backs both. */
  fileRefPicker?: boolean;
  /** Render a name→record combobox shell for a `record_ref` variable instead
   *  of the fallback text box. Same reason as `fileRefPicker`: the shell is
   *  pure string output, and the host wires the inventory afterwards. */
  recordRefPicker?: boolean;
  /** D-315 — render the list of the owner's templates for a `mail_template`
   *  instead of the fallback text box; the host fills it
   *  (`wireMailTemplateVariables`). */
  mailTemplatePicker?: boolean;
  /** Render a list of the owner's mailboxes (or calendars) for a `mailbox`
   *  setting instead of the fallback text box; the host fills it
   *  (`wireMailboxVariables`). */
  mailboxPicker?: boolean;
  /** D-402 slice H2b — render a list of the owner's paired browsers for a `browser` setting instead of
   *  the fallback text box; the host fills it (`wireBrowserVariables`). */
  browserPicker?: boolean;
  /** Render the owner's projects for a `project` setting (a list, or check boxes for several) instead of
   *  the fallback text box; the host fills them (`wireProjectVariables`). */
  projectPicker?: boolean;
  /** Leave a place for a `table` setting's rows; the host fills it (`wireTableSettings`). */
  tableEditor?: boolean;
  /** Unique scope when the same variable widgets coexist in nested overlays. */
  idPrefix?: string;
}

/** D-315 — marker on a `mail_template` variable row (value = the variable's
 *  key), and the kind of email its starter reads (empty when it brings none). */
export const MAIL_TEMPLATE_VARIABLE_ATTR = 'data-recued-mail-template-variable';
export const MAIL_TEMPLATE_TYPE_ATTR = 'data-recued-mail-template-type';
/** `open` | `duplicate` on a row's buttons. */
export const MAIL_TEMPLATE_ACTION_ATTR = 'data-recued-mail-template-action';

/** Marker on a `mailbox` setting's row (value = the setting's key), what it
 *  names (`mail` | `calendar`), and, present or absent, whether a step sends
 *  from it and whether it may be left empty. */
export const MAILBOX_VARIABLE_ATTR = 'data-recued-mailbox-variable';
/** D-402 slice H2b — marker on a `browser` row (value = the setting's key). */
export const BROWSER_VARIABLE_ATTR = 'data-recued-browser-variable';
/** What a `browser` row's list says with nothing chosen. */
export const BROWSER_PLACEHOLDER = 'Choose a browser';

/** D-402 slice H2b — a text setting the server says names one of the owner's browsers
 *  (`ServerRecipeListEntry.browser_settings`), as a `browser` widget; any other shape as it is. */
export const asBrowserWidget = (
  shape: WidgetShape,
  settings: ReadonlyArray<{ readonly key: string }> | undefined,
): WidgetShape => (shape.type === 'text' && shape.list === undefined && settings?.some((setting) => setting.key === shape.key) === true
  ? { ...shape, type: 'browser' }
  : shape);
export const MAILBOX_COLLECTION_ATTR = 'data-recued-mailbox-collection';
export const MAILBOX_SENDS_ATTR = 'data-recued-mailbox-sends';
export const MAILBOX_OPTIONAL_ATTR = 'data-recued-mailbox-optional';

/** A text setting the server says names a mailbox or a calendar
 *  (`ServerRecipeListEntry.mailbox_settings`), as a `mailbox` widget; any
 *  other shape as it is. Only a text box becomes a list: a setting the recipe
 *  gave a control of its own (a choice, a switch) keeps it. */
export const asMailboxWidget = (
  shape: WidgetShape,
  settings: ReadonlyArray<MailboxSetting> | undefined,
): WidgetShape => {
  if (shape.type !== 'text' || shape.list !== undefined) return shape;
  const setting = settings?.find((candidate) => candidate.key === shape.key);
  return setting === undefined
    ? shape
    : { ...shape, type: 'mailbox', mailbox: { collection: setting.collection, sends: setting.sends } };
};

/** What a `mailbox` row's list says before the owner's mailboxes load, or
 *  with nothing chosen: `Choose a mailbox`, `Choose a calendar`, or, where it
 *  may be left empty, `Not set`. */
export const mailboxPlaceholder = (collection: MailboxCollection, optional: boolean): string =>
  optional ? 'Not set' : collection === 'calendar' ? 'Choose a calendar' : 'Choose a mailbox';

/** Marker on a `project` row (value = the setting's key); present when it may be left empty; and, on a row
 *  that takes several, the ids it holds, as a JSON list. */
export const PROJECT_VARIABLE_ATTR = 'data-recued-project-variable';
export const PROJECT_OPTIONAL_ATTR = 'data-recued-project-optional';
export const PROJECTS_HELD_ATTR = 'data-recued-projects-held';
/** What a `project` row says until the owner's projects load, when it holds one. */
export const PROJECTS_LOADING = 'Loading your projects…';

/** What a `project` row's list says with nothing chosen. */
export const projectPlaceholder = (optional: boolean): string => (optional ? 'Not set' : 'Choose a project');

/** A setting the server says holds one of the owner's projects, or several
 *  (`ServerRecipeListEntry.project_settings`), as a `project` widget; any other shape as it is: only a text
 *  box becomes a list of projects, and only a box for a list becomes check boxes. */
export const asProjectWidget = (
  shape: WidgetShape,
  settings: ReadonlyArray<ProjectSetting> | undefined,
): WidgetShape => {
  const setting = shape.type === 'text' ? settings?.find((candidate) => candidate.key === shape.key) : undefined;
  return setting !== undefined && shape.list === (setting.many ? 'text' : undefined)
    ? { ...shape, type: 'project' }
    : shape;
};

/** Marker on a `record_ref` variable row (value = recipe variable key). */
export const RECORD_REF_VARIABLE_ATTR = 'data-recued-record-ref-variable';
/** The entity a `record_ref` row's picker searches, carried onto the row so a
 *  host wiring the inventory does not have to re-read the recipe. */
export const RECORD_REF_ENTITY_ATTR = 'data-recued-record-ref-entity';
/** Optional equality scope for a `record_ref` variable, serialized as JSON.
 *  The shared wire helper reads the typed shape directly; the marker keeps the
 *  rendered shell inspectable and gives non-standard hosts the same contract. */
export const RECORD_REF_FILTER_ATTR = 'data-recued-record-ref-filter';

/** Marker on an editable GRID CELL whose column is a ref (value = the cell
 *  address, the same one the grid's own change handler reads).
 *
 *  ⛔ A SEPARATE ATTRIBUTE FROM THE VARIABLE ONE, on purpose. A host attaching
 *  pickers walks these to find cells; reusing the variable marker would make a
 *  cell answer to the variable wiring, which reads the recipe's `variables` and
 *  would find nothing under a cell address. Same picker, different anchor. */
export const RECORD_REF_CELL_ATTR = 'data-recued-record-ref-cell';
/** The entity a cell's picker searches — from the column's `references`, which
 *  the schema already knows. Carried onto the cell so the host does not
 *  re-derive it from the table descriptor. */
export const RECORD_REF_CELL_ENTITY_ATTR = 'data-recued-record-ref-cell-entity';
/** Equality scope the cell's picker applies on top of the entity, as JSON.
 *  Absent when unscoped. See `ValueHint.entity_filter` for why an entity that
 *  holds several independent trees needs one. */
export const RECORD_REF_CELL_FILTER_ATTR = 'data-recued-record-ref-cell-filter';

export const recordRefVariablePickerId = (
  key: string,
  idPrefix = 'variable',
): string => `${idPrefix}-record-ref-${key}`;

export const fileRefVariablePickerId = (
  key: string,
  idPrefix = 'variable',
): string => `${idPrefix}-file-ref-${key}`;

/** The APPEND box of a `file_ref[]` row. Provably disjoint from
 *  `fileRefVariablePickerId`: variable keys match `[a-zA-Z_][a-zA-Z0-9_]*`
 *  (no `-`), so after the shared `…-file-ref` stem this id always reads `s-`
 *  where the singular reads `-`. */
export const fileRefArrayVariablePickerId = (
  key: string,
  idPrefix = 'variable',
): string => `${idPrefix}-file-refs-${key}`;

/** One row of a `file_ref[]` value: the stored id plus how it should read. */
export interface FileRefArrayItem {
  /** The committed `file_ref` — what actually travels to the recipe. */
  id: string;
  /** Display text. The owner's inventory supplies it; until it answers, the
   *  id stands in. */
  label: string;
  /** The id no longer resolves in the owner's inventory (D-215 § 9e). Carried
   *  as a FLAG rather than inferred from the label text, so the rendering and
   *  the judgement can't drift apart. */
  missing?: boolean;
}

/** D-215 § 9e — the label prefix a `file_ref` gets when its `data.file` no
 *  longer resolves. Exported so a surface can assert on it rather than on
 *  prose, and so the wording lives in exactly one place.
 *
 *  ⚠ Lives HERE, not in `config-editor-overlay.ts`, because the rule now has
 *  two consumers (the singular row's overlay wiring and `file-ref-array.ts`)
 *  and the overlay imports the array wire — a home in the overlay would make
 *  that a cycle. `config-editor-overlay.ts` re-exports both names unchanged. */
export const MISSING_FILE_PREFIX = 'Missing file — ';

/** D-215 § 9e — resolve a stored `file_ref` against the owner's inventory.
 *
 *  Pure so the rule is testable without a DOM: a host only needs a Document
 *  to paint it. Three cases, and the middle one is the point — before this,
 *  an id with no inventory hit rendered as its own label, i.e. as an ordinary
 *  value, and a dish holding a deleted file looked fine right up until the
 *  run failed. A same-id hit with an EMPTY label counts as missing, because a
 *  blank field is the very blankness § 9e forbids.
 *
 *  ⚠ Returns a LABEL (and a verdict) only. The stored id is never rewritten:
 *  a broken ref stays exactly as the owner saved it and is merely SHOWN as
 *  broken. */
export const fileRefArrayItem = (
  storedId: string,
  options: ReadonlyArray<{ id: string; label: string }>,
): FileRefArrayItem => {
  const hit = options.find((o) => o.id === storedId);
  if (hit !== undefined && hit.label.length > 0) {
    return { id: storedId, label: hit.label };
  }
  return { id: storedId, label: `${MISSING_FILE_PREFIX}${storedId}`, missing: true };
};

/** The § 9e label alone — the singular `file_ref` row's shape, which feeds a
 *  RefPicker `setValue` and has nowhere to put a flag. Delegates so the
 *  resolve rule lives at exactly ONE site: a second copy would let the
 *  singular row and the array row disagree about what "missing" means. */
export const fileRefDisplayLabel = (
  storedId: string,
  options: ReadonlyArray<{ id: string; label: string }>,
): string => fileRefArrayItem(storedId, options).label;

/** Whether a setting holds nothing at all. */
const isBlank = (value: unknown): boolean => value === undefined || value === null || value === '';

/** Normalise a `VariableDefault` entry to a renderable widget shape. */
export const toWidgetShape = (
  key: string,
  def: VariableDefault,
  override?: unknown,
): WidgetShape => {
  if (isValidValueHint(def)) {
    const type = mapHintType(def);
    const value = override !== undefined ? override : def.default;
    const listChoices = listSettingChoices(def);
    if (listChoices !== undefined) {
      const numbers = listChoices.choices.every((choice) => typeof choice.value === 'number');
      return {
        key,
        label: def.label,
        type: 'multi',
        help: def.help,
        link: def.link,
        optional: def.optional,
        list: numbers ? 'numbers' : 'text',
        ...choiceListState(value, listChoices, numbers),
      };
    }
    if (isTableSetting(def.type, def.default, value)) {
      return {
        key, label: def.label, type: 'table', help: def.help, link: def.link, optional: def.optional, value,
        table: { declared: def.default },
      };
    }
    return {
      key,
      label: def.label,
      type,
      help: def.help,
      link: def.link,
      options: def.options,
      ...((def.format === 'epoch_ms' || def.format === 'epoch_s') && (def.type === 'number' || String(def.type) === 'string')
        ? { epochUnit: def.format === 'epoch_s' ? 's' as const : 'ms' as const } : {}),
      ...(typeof def.entity === 'string' ? { entity: def.entity } : {}),
      ...(isStringRecord(def.entity_filter)
        ? { entityFilter: def.entity_filter }
        : {}),
      ...(def.type === 'mail_template' && typeof def.starter?.type === 'string'
        ? { templateType: def.starter.type }
        : {}),
      value,
      optional: def.optional,
      ...((type === 'boolean' || type === 'select') && isBlank(def.default) ? { noPreset: true as const } : {}),
      // Compared as a string, like `long_text`: `'array'` is authored but not a
      // `ValueHintType` member (see `value-hint.ts`).
      ...((def.type as string) === 'array'
        ? { list: isListOfNumbers(def.default) ? 'numbers' as const : 'text' as const }
        : {}),
    };
  }

  // Primitive default — infer widget type from JS type.
  const value = override !== undefined ? override : def;
  if (typeof def === 'boolean') {
    return { key, label: formatKey(key), type: 'boolean', value };
  }
  if (typeof def === 'number') {
    return { key, label: formatKey(key), type: 'number', value };
  }
  if (Array.isArray(def)) {
    return {
      key,
      label: formatKey(key),
      type: 'multi',
      options: def.map(String),
      value: Array.isArray(value) ? value : def,
    };
  }
  return { key, label: formatKey(key), type: 'text', value };
};

/** D-314 — a list setting's boxes, and which are ticked, from what is saved:
 *  a list, or the text an older box saved (`"1, 3"`). Items are matched the
 *  way the list's consumer reads them, so `in-app` ticks In-app and a saved `0`
 *  ticks Sunday. */
const choiceListState = (
  saved: unknown,
  listChoices: ListChoices,
  numbers: boolean,
): Pick<WidgetShape, 'choices' | 'value'> => {
  // Names saved with spaces for commas (`slack email`) tick each box they name.
  const items = Array.isArray(saved)
    ? splitSpacedItems(saved, { numbers, choices: listChoices })
    : typeof saved === 'string' ? listFromTypedText(saved, { numbers, choices: listChoices }) ?? [] : [];
  const picked = new Set<string>();
  const extras: Array<{ value: string; label: string }> = [];
  for (const item of items) {
    const known = listChoices.normalize(item);
    if (known !== undefined) {
      picked.add(String(known));
      continue;
    }
    const written = typeof item === 'string' || typeof item === 'number' ? String(item).trim() : '';
    if (written.length > 0 && !extras.some((extra) => extra.value === written)) {
      extras.push({ value: written, label: written });
    }
  }
  return {
    choices: [
      ...listChoices.choices.map((choice) => ({ value: String(choice.value), label: choice.label })),
      ...extras,
    ],
    value: [
      ...listChoices.choices.filter((choice) => picked.has(String(choice.value))).map((choice) => choice.value),
      ...extras.map((extra) => extra.value),
    ],
  };
};

/** Coerce whatever a config holds for a `file_ref[]` variable into the
 *  ordered id list the widget renders.
 *
 *  Accepts BOTH shapes on purpose: an array (what the picker writes) and a
 *  comma-separated string (what the pasteable fallback writes when a host has
 *  no file inventory). A config edited on a picker-less surface and reopened
 *  on a picker-ful one must not read as empty. */
export const toFileRefIds = (value: unknown): string[] => {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const ids: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (id.length > 0) ids.push(id);
  }
  return ids;
};

/** The `<li>` rows INSIDE a `file_ref[]` list — the surgical-repaint unit,
 *  mirroring `renderRefPickerResultRows`. `file-ref-array.ts` sets the list's
 *  `innerHTML` to this on every reorder/add/remove, so the append combobox
 *  (a sibling, outside the list) keeps its focus and its wiring.
 *
 *  The position is rendered EXPLICITLY rather than left to `<ol>` numbering:
 *  ordering is the part of this value a user can get wrong, so it has to be
 *  legible under any CSS reset — and assertable. */
export const renderFileRefArrayItems = (
  items: readonly FileRefArrayItem[],
): string => {
  if (items.length === 0) {
    return '<li class="var-file-refs-empty">No files chosen yet.</li>';
  }
  const last = items.length - 1;
  return items
    .map((item, index) => {
      const missing = item.missing === true;
      const control = (
        action: 'up' | 'down' | 'remove',
        glyph: string,
        title: string,
        disabled: boolean,
      ): string =>
        `<button type="button" class="var-file-refs-btn"`
        + ` ${FILE_REF_ARRAY_ACTION_ATTR}="${action}"`
        + ` ${FILE_REF_ARRAY_INDEX_ATTR}="${index}"`
        + ` title="${e(title)}" aria-label="${e(`${title}: ${item.label}`)}"`
        + `${disabled ? ' disabled' : ''}>${glyph}</button>`;
      return `<li class="var-file-refs-item${missing ? ' var-file-refs-item--missing' : ''}"`
        + ` ${FILE_REF_ARRAY_ITEM_ATTR}="${e(item.id)}">`
        + `<span class="var-file-refs-pos">${index + 1}</span>`
        + `<span class="var-file-refs-label">${e(item.label)}</span>`
        + control('up', '↑', 'Move earlier', index === 0)
        + control('down', '↓', 'Move later', index === last)
        + control('remove', '×', 'Remove', false)
        + `</li>`;
    })
    .join('');
};

/** A setting's label, with "optional" beside it when the box may stay blank and the label doesn't say so itself. */
export const labelHtml = ({ label, optional }: Pick<WidgetShape, 'label' | 'optional'>): string =>
  `${e(label)}${optional === true && !/\boptional\b/i.test(label) ? ' <span class="var-optional">optional</span>' : ''}`;

/** The check boxes of a grid: each reads back as its `value` (`readWidgetValue`). */
export const renderChoiceBoxes = (
  key: string,
  id: string,
  boxes: ReadonlyArray<{ readonly value: string; readonly label: string; readonly selected: boolean }>,
): string => boxes
  .map((box) => {
    const optId = `${id}-${box.value}`;
    return `
                <label for="${e(optId)}" class="var-multi-opt">
                  <input
                    id="${e(optId)}"
                    type="checkbox"
                    data-var-key="${e(key)}"
                    data-var-type="multi"
                    data-option="${e(box.value)}"
                    ${box.selected ? 'checked' : ''}
                  />
                  <span>${e(box.label)}</span>
                </label>
              `;
  })
  .join('');

/** What a choice's list offers: the setting's options, or Yes and No.
 *  ⛔ With none chosen it says so: the first option used to look chosen while nothing was sent. An optional one can go
 *  back to that. A saved value the setting no longer offers stays in view, as it is what runs. */
const choicesOf = (
  { type, options, value, optional, noPreset }: WidgetShape,
): ReadonlyArray<{ readonly value: string; readonly label: string; readonly selected: boolean }> => {
  const offered = type === 'boolean'
    ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
    : settingChoices(options ?? []);
  const chosen = isBlank(value) ? '' : String(value);
  return [
    ...(chosen === '' || (optional === true && noPreset === true)
      ? [{ value: '', label: optional === true ? 'Not set' : 'Choose…' }]
      : []),
    ...(chosen === '' || offered.some((one) => one.value === chosen) ? [] : [{ value: chosen, label: chosen }]),
    ...offered,
  ].map((one) => ({ ...one, selected: one.value === chosen }));
};

/** Render a single variable widget. Returns a `<div class="var-row">`
 *  block with label + optional help + the type-specific input. */
export const renderVariableWidget = (
  w: WidgetShape,
  options: VariableWidgetRenderOptions = {},
): string => {
  const id = `${options.idPrefix ?? 'var'}-${w.key}`;
  const help = w.help
    ? `<p class="var-help">${e(w.help)}${
        w.link
          ? ` <a href="${e(w.link)}" target="_blank" rel="noopener">Learn more</a>`
          : ''
      }</p>`
    : '';

  if (w.type === 'boolean' && w.noPreset !== true) {
    const checked = w.value === true || w.value === 'true';
    return `
      <div class="var-row var-row-inline">
        <label for="${e(id)}">
          <input
            id="${e(id)}"
            type="checkbox"
            data-var-key="${e(w.key)}"
            data-var-type="boolean"
            ${checked ? 'checked' : ''}
          />
          ${labelHtml(w)}
        </label>
        ${help}
      </div>
    `;
  }

  if (w.type === 'select' || w.type === 'boolean') {
    return `
      <div class="var-row">
        <label for="${e(id)}">${labelHtml(w)}</label>
        ${help}
        <select
          id="${e(id)}"
          data-var-key="${e(w.key)}"
          data-var-type="${w.type}"
        >
          ${choicesOf(w)
            .map(
              ({ value, label, selected }) =>
                `<option value="${e(value)}" ${selected ? 'selected' : ''}>${e(label)}</option>`,
            )
            .join('')}
        </select>
      </div>
    `;
  }

  if (w.type === 'table') {
    const place = options.tableEditor === true
      ? `<div class="var-table" role="group" aria-labelledby="${e(id)}-label" ${TABLE_VARIABLE_ATTR}="${e(w.key)}"></div>`
      : '<p class="var-help">This setting holds a table. Change it in the settings of the recipe.</p>';
    return `
      <div class="var-row">
        <span class="var-multi-label" id="${e(id)}-label">${labelHtml(w)}</span>
        ${help}
        ${place}
      </div>
    `;
  }

  if (w.type === 'multi') {
    // A list setting's choices carry labels (Mon for 1); a bare list default's
    // options are their own labels.
    const boxes = w.choices ?? (w.options ?? []).map((opt) => ({ value: opt, label: opt }));
    const current = new Set(
      (Array.isArray(w.value) ? w.value : []).map(String),
    );
    const listAttrs = w.list !== undefined && w.choices !== undefined
      ? ` ${LIST_VARIABLE_ATTR}="${w.list}"${w.optional ? ` ${OPTIONAL_LIST_ATTR}=""` : ''}`
      : '';
    // Short labels (Mon, Tue) share a row; the hosts style the modifier.
    const compact = w.choices !== undefined && w.choices.every((box) => box.label.length <= 5)
      ? ' var-multi-grid--compact'
      : '';
    return `
      <div class="var-row var-row-multi">
        <div class="var-multi-label">${labelHtml(w)}</div>
        ${help}
        <div class="var-multi-grid${compact}" data-var-key="${e(w.key)}" data-var-type="multi"${listAttrs}>
          ${renderChoiceBoxes(w.key, id, boxes.map((box) => ({ ...box, selected: current.has(box.value) })))}
        </div>
      </div>
    `;
  }

  if (w.type === 'secret') {
    const display = w.value === undefined || w.value === null ? '' : String(w.value);
    return `
      <div class="var-row">
        <label for="${e(id)}">${labelHtml(w)}</label>
        ${help}
        <input
          id="${e(id)}"
          type="password"
          data-var-key="${e(w.key)}"
          data-var-type="secret"
          value="${e(display)}"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
    `;
  }

  if (w.type === 'record_ref' && options.recordRefPicker === true) {
    // The id is seeded as its own label: this is a PURE string renderer, so the
    // inventory has not been consulted. The host resolves the real label when
    // it wires the picker — the same two-step `file_ref` uses, and the same
    // reason a stale id shows as an id rather than silently as a name.
    const selected = typeof w.value === 'string' && w.value.length > 0
      ? { id: w.value, label: w.value }
      : null;
    const pickerId = recordRefVariablePickerId(w.key, options.idPrefix);
    const entity = typeof w.entity === 'string' ? w.entity : '';
    const filterAttr = w.entityFilter !== undefined
      ? ` ${RECORD_REF_FILTER_ATTR}="${e(JSON.stringify(w.entityFilter))}"`
      : '';
    return `
      <div class="var-row" ${RECORD_REF_VARIABLE_ATTR}="${e(w.key)}" ${RECORD_REF_ENTITY_ATTR}="${e(entity)}"${filterAttr}>
        <div class="var-multi-label">${labelHtml(w)}</div>
        ${help}
        ${renderRefPicker(initialRefPickerState(selected), {
          pickerId,
          placeholder: entity === '' ? 'Search records' : `Search ${recordRefWords(entity)}`,
          ariaLabel: `Choose ${w.label}`,
          emptyText: 'No matching records.',
        })}
        <input type="hidden" data-var-key="${e(w.key)}" data-var-type="record_ref"
          value="${e(selected?.id ?? '')}" />
      </div>
    `;
  }

  if (w.type === 'mail_template' && options.mailTemplatePicker === true) {
    // The stored id is its own option until the host lists the owner's
    // templates: this is a pure string renderer, and a value must never be lost
    // because the list has not loaded — the same two-step `record_ref` uses.
    const held = typeof w.value === 'string' && w.value.length > 0 ? w.value : '';
    return `
      <div class="var-row" ${MAIL_TEMPLATE_VARIABLE_ATTR}="${e(w.key)}" ${MAIL_TEMPLATE_TYPE_ATTR}="${e(w.templateType ?? '')}">
        <label for="${e(id)}">${labelHtml(w)}</label>
        ${help}
        <select id="${e(id)}" data-var-key="${e(w.key)}" data-var-type="mail_template">
          ${held === ''
            ? '<option value="" selected>Choose a template</option>'
            : `<option value="${e(held)}" selected>${e(held)}</option>`}
        </select>
        <div class="var-actions">
          <button type="button" class="config-editor-button" ${MAIL_TEMPLATE_ACTION_ATTR}="open" disabled>Open it</button>
          <button type="button" class="config-editor-button" ${MAIL_TEMPLATE_ACTION_ATTR}="duplicate" hidden>Duplicate to edit</button>
        </div>
      </div>
    `;
  }

  if (w.type === 'browser' && options.browserPicker === true) {
    // D-402 slice H2b — the held browser is its own option until the host lists the owner's browsers:
    // a pure string renderer, and a value is never lost to a list that has not loaded. It holds a
    // lasting id, which says nothing to the owner, so it waits under a line that says so.
    const held = typeof w.value === 'string' ? w.value.trim() : '';
    return `
      <div class="var-row" ${BROWSER_VARIABLE_ATTR}="${e(w.key)}">
        <label for="${e(id)}">${e(w.label)}</label>
        ${help}
        <select id="${e(id)}" data-var-key="${e(w.key)}" data-var-type="browser">
          ${held === ''
            ? `<option value="" selected>${e(BROWSER_PLACEHOLDER)}</option>`
            : `<option value="${e(held)}" selected>Loading your browsers…</option>`}
        </select>
      </div>
    `;
  }

  if (w.type === 'project' && options.projectPicker === true) {
    // What it holds waits here until the host lists the owner's projects: a pure string renderer, and a
    // value is never lost to a list that has not loaded. An id says nothing to its owner, so the row says
    // that the projects are loading.
    const marks = `${PROJECT_VARIABLE_ATTR}="${e(w.key)}"${w.optional ? ` ${PROJECT_OPTIONAL_ATTR}=""` : ''}`;
    if (w.list !== undefined) {
      // Nothing ticked reads as an empty list, also where it may stay empty: read as no value at all, the
      // projects a dish keeps would come back into a run that took each of them away.
      return `
      <div class="var-row var-row-multi" ${marks} ${PROJECTS_HELD_ATTR}="${e(JSON.stringify(toFileRefIds(w.value)))}">
        <div class="var-multi-label" id="${e(id)}-label">${labelHtml(w)}</div>
        ${help}
        <div id="${e(id)}" class="var-multi-grid var-multi-grid--titles" role="group" aria-labelledby="${e(id)}-label"
          data-var-key="${e(w.key)}" data-var-type="multi" ${LIST_VARIABLE_ATTR}="${w.list}">
          <p class="var-help">${e(PROJECTS_LOADING)}</p>
        </div>
      </div>
    `;
    }
    const held = typeof w.value === 'string' ? w.value.trim() : '';
    return `
      <div class="var-row" ${marks}>
        <label for="${e(id)}">${labelHtml(w)}</label>
        ${help}
        <select id="${e(id)}" data-var-key="${e(w.key)}" data-var-type="project">
          <option value="${e(held)}" selected>${e(held === '' ? projectPlaceholder(w.optional === true) : PROJECTS_LOADING)}</option>
        </select>
      </div>
    `;
  }

  if (w.type === 'mailbox' && w.mailbox !== undefined && options.mailboxPicker === true) {
    // The saved name is its own option until the host lists the owner's
    // mailboxes: a pure string renderer, and a value is never lost to a list
    // that has not loaded (the two-step `mail_template` uses).
    const held = typeof w.value === 'string' ? w.value.trim() : '';
    const { collection, sends } = w.mailbox;
    return `
      <div class="var-row" ${MAILBOX_VARIABLE_ATTR}="${e(w.key)}" ${MAILBOX_COLLECTION_ATTR}="${collection}"${
        sends ? ` ${MAILBOX_SENDS_ATTR}=""` : ''}${w.optional ? ` ${MAILBOX_OPTIONAL_ATTR}=""` : ''}>
        <label for="${e(id)}">${labelHtml(w)}</label>
        ${help}
        <select id="${e(id)}" data-var-key="${e(w.key)}" data-var-type="mailbox">
          ${held === ''
            ? `<option value="" selected>${e(mailboxPlaceholder(collection, w.optional === true))}</option>`
            : `<option value="${e(held)}" selected>${e(held)}</option>`}
        </select>
      </div>
    `;
  }

  if (w.type === 'file_ref' && options.fileRefPicker === true) {
    const selected = typeof w.value === 'string' && w.value.length > 0
      ? { id: w.value, label: w.value }
      : null;
    const pickerId = fileRefVariablePickerId(w.key, options.idPrefix);
    return `
      <div class="var-row" ${FILE_REF_VARIABLE_ATTR}="${e(w.key)}">
        <div class="var-multi-label">${labelHtml(w)}</div>
        ${help}
        ${renderRefPicker(initialRefPickerState(selected), {
          pickerId,
          placeholder: 'Search files',
          ariaLabel: `Choose ${w.label}`,
          emptyText: 'No matching files.',
        })}
        <input type="hidden" data-var-key="${e(w.key)}" data-var-type="file_ref"
          value="${e(selected?.id ?? '')}" />
      </div>
    `;
  }

  if (w.type === 'file_ref_array' && options.fileRefPicker === true) {
    // Seeded labels are the raw ids: this is a PURE string renderer, so the
    // inventory has not been consulted yet. `wireFileRefArray` resolves them
    // and repaints — which is also where a deleted file becomes
    // `Missing file — …` (§ 9e).
    const items: FileRefArrayItem[] = toFileRefIds(w.value)
      .map((fileId) => ({ id: fileId, label: fileId }));
    const pickerId = fileRefArrayVariablePickerId(w.key, options.idPrefix);
    return `
      <div class="var-row" ${FILE_REF_ARRAY_VARIABLE_ATTR}="${e(w.key)}">
        <div class="var-multi-label">${labelHtml(w)}</div>
        ${help}
        <ol class="var-file-refs" ${FILE_REF_ARRAY_LIST_ATTR}="${e(w.key)}"
          data-var-key="${e(w.key)}" data-var-type="file_ref_array"
          aria-label="${e(`${w.label} — chosen files, in order`)}"
        >${renderFileRefArrayItems(items)}</ol>
        ${renderRefPicker(initialRefPickerState(null), {
          pickerId,
          placeholder: 'Search files to add',
          ariaLabel: `Add a file to ${w.label}`,
          emptyText: 'No matching files.',
        })}
      </div>
    `;
  }

  if (w.type === 'textarea') {
    return `
    <div class="var-row">
      <label for="${e(id)}">${labelHtml(w)}</label>
      ${help}
      <textarea
        id="${e(id)}"
        rows="10"
        data-var-key="${e(w.key)}"
        data-var-type="textarea"
      >${e(w.value === null || w.value === undefined ? '' : String(w.value))}</textarea>
    </div>
  `;
  }

  // text | number | file_ref | file_ref_array fallback (paste durable refs
  // when the host has no inventory-search caller), and a `mailbox` or a
  // `project` with no list to offer: the box the owner typed into before.
  // Unrecognised saved text stays editable as text. An empty time is distinct from midnight at the epoch.
  const epochMs = w.epochUnit && !isBlank(w.value) ? Number(w.value) * (w.epochUnit === 's' ? 1000 : 1) : NaN;
  const epoch = w.epochUnit && (isBlank(w.value) || (/^-?\d+$/u.test(String(w.value)) && Number.isFinite(new Date(epochMs).getTime())));
  const inputType = epoch ? 'datetime-local' : w.type === 'number'
    ? 'number'
    // D-215 slice 5 — the browser's own instant picker. The control holds a
    // zone-less wall clock; `readWidgetValue` adds the owner's offset before
    // the value leaves, and `datetimeInputValue` turns a stored instant back
    // into the wall clock the control can show.
    : w.type === 'datetime' ? 'datetime-local'
      : w.type === 'date' ? 'date' : 'text';
  // The `file_ref[]` fallback is an explicit comma-separated list that
  // `readWidgetValue` splits back. `String([…])` would round-trip through
  // this box only by coincidence, and not at all once a value arrives as a
  // string from a previous pass through the same box.
  const display = epoch ? (isBlank(w.value) ? '' : datetimeInputValue(epochMs)) : w.type === 'file_ref_array'
    ? toFileRefIds(w.value).join(', ')
    : w.type === 'datetime'
      ? datetimeInputValue(w.value)
      : w.type === 'date'
        ? dateInputValue(w.value)
        : w.list !== undefined && Array.isArray(w.value)
          ? w.value.map(String).join(', ')
          : w.value === undefined || w.value === null ? '' : String(w.value);
  return `
    <div class="var-row">
      <label for="${e(id)}">${labelHtml(w)}</label>
      ${help}
      <input
        id="${e(id)}"
        type="${inputType}"
        data-var-key="${e(w.key)}"
        data-var-type="${w.type}"
        ${w.list !== undefined ? `${LIST_VARIABLE_ATTR}="${w.list}"` : ''}
        ${epoch ? `data-epoch-${w.epochUnit}="${e(isBlank(w.value) ? '' : String(w.value))}"` : ''}
        value="${e(display)}"
        ${w.type === 'file_ref' ? 'placeholder="file:…" spellcheck="false"' : ''}
        ${w.type === 'file_ref_array' ? 'placeholder="file:…, file:…" spellcheck="false"' : ''}
      />
    </div>
  `;
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** What a `datetime-local` control shows for a stored value: the wall clock in
 *  the browser's zone. An instant (epoch ms, or an ISO string with its offset)
 *  is converted; a zone-less wall clock saved before instants were sent is
 *  shown as it was typed; anything else shows empty rather than a value the
 *  control would refuse. */
export const datetimeInputValue = (value: unknown): string => {
  if (typeof value === 'string') {
    const wall = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
    if (wall) return wall[1]!;
  }
  const ms = typeof value === 'number' ? value
    : typeof value === 'string' && value.trim() !== '' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    + `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** What a `date` control shows: the `YYYY-MM-DD` day. A stored instant shows
 *  its UTC day — epoch ms at UTC midnight is how a day is stored. */
export const dateInputValue = (value: unknown): string => {
  if (typeof value === 'string') {
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
    return day ? day[1]! : '';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString().slice(0, 10);
  }
  return '';
};

/** Read a widget's current value back from the DOM. Accepts any
 *  element carrying `data-var-key` + `data-var-type` — callers
 *  typically receive it via a delegated `input`/`change` listener.
 *
 *  For `multi`, pass the container element (`.var-multi-grid`) or
 *  any of its inner checkboxes — the reader walks up/down to find
 *  all option checkboxes and returns the selected subset.
 */
export const readWidgetValue = (el: Element): unknown => {
  const type = (el as HTMLElement).dataset.varType;
  const key = (el as HTMLElement).dataset.varKey;
  if (!type || !key) return undefined;

  const { epochS, epochMs } = (el as HTMLElement).dataset;
  const original = epochS ?? epochMs;
  if (original !== undefined) {
    const wall = (el as HTMLInputElement).value;
    const empty = type === 'number' ? null : '';
    if (!wall) return empty;
    // Preserve seconds, milliseconds and which occurrence of a repeated hour was saved.
    const scale = epochS !== undefined ? 1000 : 1;
    if (original !== '' && datetimeInputValue(Number(original) * scale) === wall) return type === 'number' ? Number(original) : original;
    const instant = new Date(wall).getTime();
    if (!Number.isFinite(instant) || datetimeInputValue(instant) !== wall.slice(0, 16)) return empty;
    const stored = instant / scale;
    return type === 'number' ? stored : String(stored);
  }
  if (type === 'boolean' && (el as HTMLElement).tagName !== 'SELECT') {
    return (el as HTMLInputElement).checked;
  }
  if (type === 'boolean' || type === 'select') {
    // ⛔ Nothing chosen is `null`, never No and never the first option.
    const chosen = (el as HTMLSelectElement).value;
    return chosen === '' ? null : type === 'boolean' ? chosen === 'true' : chosen;
  }
  if (type === 'number') {
    // ⛔ An empty box is `null`, never 0: read as 0, a price cleared to type another was saved as 0.00.
    const raw = (el as HTMLInputElement).value;
    return showsNumber(raw) ? Number(raw) : null;
  }
  if (type === 'multi') {
    // Find the container, then every option checkbox inside.
    const container =
      (el as HTMLElement).matches('.var-multi-grid')
        ? (el as HTMLElement)
        : (el as HTMLElement).closest('.var-multi-grid');
    if (!container) return [];
    const boxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-option]'),
    );
    const ticked = boxes.filter((b) => b.checked).map((b) => b.dataset.option!);
    // D-314 — a list setting's grid reads as its consumer does: numbers for
    // weekdays, and nothing ticked on an optional one is no value at all (the
    // adapter refuses an empty channel list; it reads "none" as every channel).
    const list = (container as HTMLElement).dataset.varList;
    if (list === undefined) return ticked;
    if (ticked.length === 0) {
      return (container as HTMLElement).dataset.varOptional !== undefined ? undefined : [];
    }
    return list === 'numbers'
      ? ticked.map((item) => {
        const n = Number(item);
        return item.trim() !== '' && Number.isFinite(n) ? n : item;
      })
      : ticked;
  }
  if (type === 'file_ref_array') {
    // Two renderings, one reader. With a file inventory the ORDERED `<li>`
    // rows are the value — DOM order IS the order, exactly as the `multi`
    // grid's checkboxes are its value. Without one, the row is a pasteable
    // comma-separated box. Either way this returns an ARRAY: a `file_ref[]`
    // variable that read back as a string would hand the recipe the wrong
    // type without any surface complaining.
    const listSelector = `[${FILE_REF_ARRAY_LIST_ATTR}]`;
    const list =
      (el as HTMLElement).matches(listSelector)
        ? (el as HTMLElement)
        : (el as HTMLElement).closest(listSelector);
    if (!list) return toFileRefIds((el as HTMLInputElement).value);
    return Array.from(list.querySelectorAll(`[${FILE_REF_ARRAY_ITEM_ATTR}]`))
      .map((item) => item.getAttribute(FILE_REF_ARRAY_ITEM_ATTR) ?? '')
      .filter((fileId) => fileId.length > 0);
  }
  // ⛔ A `datetime` control holds a ZONE-LESS wall clock, and the server
  // cannot know whose wall clock it was: `date_parse` would read it in the
  // SERVER's zone. The owner's zone is only known here, so the value leaves
  // with the browser's offset — what the `datetime` hint has always required.
  if (type === 'datetime') {
    const raw = (el as HTMLInputElement).value;
    return raw === '' ? raw : localToIsoWithOffset(raw);
  }
  // A list setting's box reads back the list it spells; a blank box is no
  // value, so the key drops out of the saved config and the default applies.
  const list = (el as HTMLElement).dataset.varList;
  if (list !== undefined) {
    return listFromTypedText((el as HTMLInputElement).value, { numbers: list === 'numbers' });
  }
  // text | secret
  return (el as HTMLInputElement | HTMLSelectElement).value;
};

const CHOOSE_ONE = 'Choose one';

/** Pure validator — returns an error message if the current value
 *  violates the widget's constraints, or null when it's acceptable.
 *  Only flags structural mismatches (required-but-empty, enum
 *  not-in-options). Install-dialog callers already soften
 *  "required" into a non-blocker; they just display the message. */
export const validateWidgetValue = (
  w: WidgetShape,
  value: unknown,
): string | null => {
  if (w.optional) return null;

  // D-314 — a required list with choices needs a box ticked. Checked before the
  // box rule below, which would call an untouched list (its default) Required.
  if (w.choices !== undefined) {
    if (!Array.isArray(value) || value.length === 0) return 'Tick at least one';
    return null;
  }

  // A list setting's box reads back a list (or, from a config saved before it
  // did, the text), so the text rule below would call a good list "Required".
  if (w.list !== undefined) {
    if (typeof value === 'string') return value.trim() === '' ? 'Required' : null;
    if (!Array.isArray(value) || value.length === 0) return 'Required';
    return null;
  }

  // A table the recipe brings, also an empty one, is an answer, as it is where a dish runs on its own
  // (`missingUnattendedSettings`).
  if (w.type === 'table') {
    return w.table?.declared !== undefined || hasRows(value) ? null : 'Add at least one row';
  }

  // `datetime` rides the string branch: its control emits a string, and a
  // required-but-empty one was silently valid before this — the same gap the
  // `file_ref_array` clause below closes, in the widget slice 5 shipped
  // alongside it.
  // ⛔ `textarea` BELONGS IN THIS LIST, AND ITS ABSENCE FAILS OPEN. A widget type
  // that is not named here falls past every branch and returns null — "no
  // complaint" — so a REQUIRED long-text variable left empty would submit
  // silently. The list is what advertises; adding a member to `WidgetType`
  // without adding it here is exactly how a closed vocabulary matches its own
  // union and still lies.
  if (
    w.type === 'text' || w.type === 'textarea' || w.type === 'secret'
    || w.type === 'file_ref' || w.type === 'datetime' || w.type === 'date'
    || w.type === 'mailbox' || w.type === 'browser' || w.type === 'project'
  ) {
    if (typeof value !== 'string' || value.trim() === '') return 'Required';
    return null;
  }
  if (w.type === 'mail_template') {
    if (typeof value !== 'string' || value.trim() === '') return 'Choose a template';
    return null;
  }
  if (w.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'Type a number';
    return null;
  }
  if (w.type === 'boolean') {
    // A check box always has an answer.
    return w.noPreset === true && isBlank(value) ? CHOOSE_ONE : null;
  }
  if (w.type === 'select') {
    const options = w.options ?? [];
    if (options.length === 0) return null;
    if (isBlank(value)) return CHOOSE_ONE;
    if (typeof value !== 'string' || !options.includes(value)) {
      return `Must be one of ${options.join(', ')}`;
    }
    return null;
  }
  if (w.type === 'multi') {
    if (!Array.isArray(value) || value.length === 0) return 'Choose at least one';
    return null;
  }
  if (w.type === 'file_ref_array') {
    // Accepts only the ARRAY shape — a leftover string from the pasteable
    // fallback is exactly the mismatch worth flagging here, and
    // `readWidgetValue` never produces one.
    if (!Array.isArray(value) || value.length === 0) return 'Choose at least one file';
    return null;
  }
  return null;
};

/** Whether a number box shows a number for this value. Text that reads as one does (`"30"`, as a script
 *  may have saved it); a browser shows an empty box for any other. */
const showsNumber = (value: unknown): boolean =>
  value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value));

/** Whether a number box holds text the browser reads as no number (`12 kg`, `1e`): its value is then
 *  empty, as if nothing was typed. */
const holdsUnreadText = (form: ParentNode | undefined, key: string): boolean =>
  form?.querySelector?.<HTMLInputElement>(`[data-var-type="number"][data-var-key="${key}"]`)?.validity?.badInput === true;

/** The first setting a form has no answer for, and what to do about it, or null. The run form and the settings
 *  editor check it before they run or save, since nothing on screen would show it later:
 *  - a list setting with nothing ticked (D-314, `Weekdays: tick at least one.`): an empty weekday list reaches
 *    the time watcher as no days, so the recipe never runs;
 *  - a number box that is empty (`Price: type a number.`), unless the setting is optional. One with text in
 *    it that is no number is asked about either way: left out, what was typed would be lost unsaid;
 *  - a choice nobody made (`Outcome: choose one.`), unless the setting is optional. */
export const unansweredSetting = (
  variables: Readonly<Record<string, VariableDefault | undefined>>,
  config: Readonly<Record<string, unknown>>,
  form?: ParentNode,
): { readonly key: string; readonly text: string } | null => {
  for (const [key, def] of Object.entries(variables)) {
    if (def === undefined) continue;
    const shape = toWidgetShape(key, def, config[key]);
    if (shape.type === 'number') {
      if (holdsUnreadText(form, key) || (shape.optional !== true && !showsNumber(shape.value))) {
        return { key, text: `${shape.label}: type a number.` };
      }
      continue;
    }
    const choice = shape.type === 'select' || shape.type === 'boolean';
    if (shape.choices === undefined && !choice) continue;
    const problem = validateWidgetValue(shape, shape.value);
    if (problem !== null && (!choice || problem === CHOOSE_ONE)) {
      return { key, text: `${shape.label}: ${problem.toLowerCase()}.` };
    }
  }
  return null;
};

/** A form's settings as they leave it. An optional number box left empty, and an optional choice set back to
 *  "Not set", stand for what the recipe has without them: its default, or nothing (`null`). It is always said:
 *  a key left out would bring back the value saved underneath, a dish's in a run or a group's in a dish. */
export const settingsToSend = (
  variables: Readonly<Record<string, VariableDefault | undefined>>,
  config: Readonly<Record<string, unknown>>,
): Record<string, unknown> => Object.fromEntries(Object.entries(config).map(([key, value]) => {
  const def = variables[key];
  const emptied = value === null && def !== undefined && isValidValueHint(def)
    && ['number', 'boolean', 'enum'].includes(def.type) && def.optional === true;
  return [key, emptied ? def.default ?? null : value];
}));

// ────────────────────────────────────────────────────────────────
// helpers
// ────────────────────────────────────────────────────────────────

/** D-222 — runtime discriminator matching the install validator. The old
 *  `'label' in v` check accepted empty labels and objects without a type; the
 *  invoke visibility rule must be total over values a renderer receives. */
export const isValidValueHint = (v: VariableDefault): v is ValueHint =>
  v !== null
  && typeof v === 'object'
  && !Array.isArray(v)
  && typeof (v as { label?: unknown }).label === 'string'
  && (v as { label: string }).label.trim().length > 0
  && typeof (v as { type?: unknown }).type === 'string'
  && (v as { type: string }).type.trim().length > 0;

/** D-222 Slice 0 — first-class one-shot inputs. Labeled ValueHints are the
 *  authored "ask me" signal; `null` remains the compatibility required-text
 *  input so a valid recipe cannot be offered a run path that withholds its
 *  required value. Configure surfaces intentionally do not use this filter. */
export const isInvocationVariable = (v: VariableDefault): boolean =>
  v === null || (isValidValueHint(v) && !isRecipeSetting(v));

/** D-315 — a setting, never a question a run asks: a `mail_template`.
 *  D-319 — it is each DISH's (not the recipe's alone): a dish's triggers are
 *  narrowed to the template its own setting holds, so two dishes can read two
 *  templates. Shown where a dish's settings are edited; a run changes it only
 *  through the raw config. */
export const isRecipeSetting = (v: VariableDefault): boolean =>
  isValidValueHint(v) && v.type === 'mail_template';

const mapHintType = (hint: ValueHint): WidgetType => {
  // ⛔⛔ COMPARED AS A STRING, DELIBERATELY, AND NOT BY ADDING A UNION MEMBER.
  // `long_text` is one of the authored types that runs ahead of `ValueHintType`
  // — the same set as `string`, `connection`, `array`, `object`, `json`, and the
  // contract's own header comment RULES on it: an unknown type is admitted and
  // falls back to text (D-222 § 7), and adding one member to close a typecheck
  // lane leaves the other five open while asserting support the union does not
  // have. `chat-catalog.ts` branches on `'array'` the same way. The measured
  // table in `value-hint.ts` names this type, and a test machine-checks that the
  // table and the corpus agree in both directions.
  if ((hint.type as string) === 'long_text') return 'textarea';
  switch (hint.type) {
    case 'secret':
      return 'secret';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'enum':
      return 'select';
    case 'file_ref':
      return 'file_ref';
    case 'record_ref':
      return 'record_ref';
    case 'mail_template':
      return 'mail_template';
    case 'file_ref[]':
      return 'file_ref_array';
    case 'datetime':
      return 'datetime';
    case 'date':
      return 'date';
    case 'url':
    case 'text':
    default:
      // ⚠ FAIL-SAFE ON AN UNKNOWN TYPE, WHICH IS WHAT A VERSION SKEW LOOKS LIKE.
      // A self-hosted server can be newer than the webclient paired to it, so a
      // recipe declaring a type this build has never heard of lands here — and a
      // one-line input is a degraded control, not a broken one.
      return 'text';
  }
};

const formatKey = (k: string): string =>
  k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const isStringRecord = (
  value: unknown,
): value is Readonly<Record<string, string>> =>
  value !== null
  && typeof value === 'object'
  && !Array.isArray(value)
  && Object.entries(value as Record<string, unknown>)
    .every(([key, entry]) => key.length > 0 && typeof entry === 'string');
