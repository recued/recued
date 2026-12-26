/** The `record_ref` picker's inventory read.
 *
 *  ⛔⛔ EXTRACTED BECAUSE IT WAS A CLOSURE INSIDE `webclient-bootstrap`, AND THAT
 *  IS WHERE THE BUG LIVED. It read the 50 lowest ids once per keystroke and
 *  filtered them in the browser, so a record at row 51 was unreachable — and
 *  indistinguishable from one that does not exist, because the dropdown said
 *  "No matches" and stopped there. A user reads that as a fact about their data.
 *  Nothing could test it: the picker's own tests see a stubbed caller, and the
 *  real one was unreachable from anywhere.
 *
 *  ⚠ TWO READS, AND THE SERVER ONE ONLY ADDS REACH — IT CANNOT REPLACE THE
 *  LOCAL FILTER. The cached page answers the common case exactly: substring,
 *  case-insensitive, one fetch. The server can reach PAST that page, but only
 *  through `prefix`, which is the sole text predicate and is compiled to a
 *  `COLLATE BINARY` range — so it is byte-exact and CASE-SENSITIVE. "business"
 *  does not find "Business bank" on the server, and "bank" never will.
 *
 *  ⇒ so the two are unioned, never swapped: dropping the local filter in favour
 *  of the server would LOSE matches inside the page that the user can see today.
 *  And `truncated` stays keyed on the page being capped even after a successful
 *  server read, because a case-variant or mid-string match beyond the page is
 *  still missable. Over-disclosing is safe here; under-disclosing was the bug.
 *
 *  ⚠ Not every entity can be asked by name: `records.search` admits only the
 *  fields a pack declared in `filter_fields`, and 21 of 37 search bindings have
 *  no label-ish field to declare. The server read is attempted once and, if the
 *  binding refuses it, is not attempted again for that picker.
 */
import { DAY_MS, RECORDS_MAX_IN_ITEMS, RECORDS_MAX_PAGE_SIZE, recordNameFields, recordRefTarget } from '@recued/contracts';
import type { RefPicker } from '@recued/ui-shared';

export interface RecordRefSearchDeps {
  /** `records.search` — narrowed to what this module actually calls. */
  search: (args: {
    owner: { publisher: string; pack_slug: string };
    entity: string;
    limit: number;
    filters?: Record<string, { op: 'eq' | 'prefix'; value: string } | { op: 'in'; value: string[] }>;
    cursor?: string;
  }) => Promise<{ records?: Array<Record<string, unknown>>; next_cursor?: string | null }>;
}

/** Optional equality scope from a `record_ref` variable or editable column.
 * Presentation-only: the operation still validates the selected reference. */
export type RecordRefEqualityScope = Readonly<Record<string, string>>;

/** The app-level builder before it is bound to one pack owner. */
export type RecordRefSearchBuilder = (
  owner: { publisher: string; pack_slug: string },
  entity: string,
  scope?: RecordRefEqualityScope,
) => RefPicker.RefPickerSearchCaller;

/** Bind the global Records reader to the pack that owns a recipe, or for a
 * setting that names another pack's records, to that one (`recordRefTarget`).
 *
 * Standalone recipes have no Records namespace, so they deliberately keep the
 * raw-id fallback. Centralizing this parse keeps Recipes, Packs, Chat, and any
 * future Run-modal host from inventing subtly different bundle rules. */
export const bindRecordRefSearchToRecipe = (
  build: RecordRefSearchBuilder | undefined,
  recipe: { metadata?: { recipe_bundle?: unknown } } | undefined,
): ((
  entity: string,
  scope?: RecordRefEqualityScope,
) => RefPicker.RefPickerSearchCaller) | undefined => {
  if (build === undefined) return undefined;
  const bundle = recipe?.metadata?.recipe_bundle;
  if (typeof bundle !== 'string') return undefined;
  const parts = bundle.split('/');
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '') return undefined;
  const owner = { publisher: parts[0]!, pack_slug: parts[1]! };
  return (entity, scope = {}) => {
    const target = recordRefTarget(entity);
    return build(target?.owner ?? owner, target?.entity ?? entity, scope);
  };
};

/** Mirrors `canonicalRef` in the records store: exactly one slash, a
 *  lowercase-snake kind before it, a non-empty id after. */
const REF_VALUE = /^[a-z][a-z0-9_]*\/[^/]+$/;

/** ⛔⛔ A REF IS NOT A LABEL, AND THE FALLBACK USED TO PICK ONE. It took the
 *  first non-id string field, and in most warehouse schemas the refs are
 *  declared first — so 13 of 21 label-less entities would have shown the user
 *  `contract/abc` as the NAME of the row. `expense-ledger.expense` is the
 *  sharpest: `merchant` is right there and filterable, and the picker displayed
 *  `source_ref`.
 *
 *  ⚠ Detected two ways because neither alone is enough: the `_ref` suffix is a
 *  naming convention (misses `ancestor` / `descendant`), and the value shape is
 *  the store's own canonical form (catches those). A projected record carries no
 *  type information, so there is nothing more authoritative to read.
 *
 *  ⚠ A genuine label containing exactly one slash and starting lowercase
 *  ("acme/co") is skipped by this. That costs a better label; it never shows a
 *  wrong one, and the id remains under it either way. */
const isRefLike = (key: string, value: string): boolean =>
  key.endsWith('_ref') || REF_VALUE.test(value);

type RecordRow = Record<string, unknown>;
/** The names of the rows that others point at: `customer/ana` → "Ana Ruiz". */
type RefNames = ReadonlyMap<string, string>;

/** The first of these fields that holds something a person can read. */
const firstSaid = (record: RecordRow, keys: readonly string[]): { key: string; text: string } | null => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '' && !isRefLike(key, value)) return { key, text: value };
  }
  return null;
};
const textKeys = (record: RecordRow): string[] => Object.keys(record)
  .filter((key) => key !== 'id' && !key.startsWith('_') && typeof record[key] === 'string');
const ownName = (record: RecordRow) => firstSaid(record, recordNameFields(textKeys(record)).naming);
const refsOf = (record: RecordRow): string[] => Object.entries(record).flatMap(([key, value]) =>
  key !== 'id' && !key.startsWith('_') && typeof value === 'string' && REF_VALUE.test(value) ? [value] : []);

/** How a row is called, and the field that says it (none when it is called after the rows it points at).
 *
 *  ⛔ A ROW CAN HAVE NO NAME OF ITS OWN (2026-12-25). A rental contract holds a tenant, a unit and dates, so it was
 *  called "2026-01-01", and three workflows asked for its id instead. It is called after those rows now: "Ana Ruiz ·
 *  Flat 2B". Only then a text that merely describes it, a day or a number last of all.
 *
 *  ⛔⛔ SEARCH THE FIELD YOU DISPLAY. Asking the server about `name` while the list shows `memo` would answer a question
 *  the owner did not ask, and would make every table whose handle is not literally called "name" un-searchable, which is
 *  most of them: `ledger-book.leg` is found by its memo, an invoice by its client, a photo by its filename. */
const labelOf = (record: RecordRow, names: RefNames): { key: string; text: string } | { key: null; text: string } | null => {
  const own = ownName(record);
  if (own !== null) return own;
  const behind = refsOf(record).flatMap((ref) => names.get(ref) ?? []);
  if (behind.length > 0) return { key: null, text: [...new Set(behind)].slice(0, 2).join(' · ') };
  const { rest } = recordNameFields(textKeys(record));
  return firstSaid(record, rest.filter((key) => !DAY_OR_NUMBER.test(String(record[key]).trim()))) ?? firstSaid(record, rest);
};

/** ⛔ AN ID THAT A MACHINE MADE SAYS NOTHING TO A PERSON (2026-12-25): a line of 36 letters and numbers stood under every
 *  name. One that a person gave does, `bank` or `INV-2026-07`. Under two rows still called the same, any id is better than none. */
const madeByMachine = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-/iu.test(id)
  || (id.length >= 20 && /\d/u.test(id) && /^[A-Za-z0-9_-]+$/u.test(id));

/** Project one warehouse row to a picker option. */
const toOption = (record: RecordRow, names: RefNames): RefPicker.RefPickerOption | null => {
  const id = typeof record.id === 'string' ? record.id : '';
  if (id === '') return null;
  // ⛔ Falls back to the row's OWN id, never to a ref pointing at some other
  // row: `contract/abc` reads as this row's identity and is not.
  const label = labelOf(record, names)?.text ?? id;
  // No point printing the id twice when it is already the label.
  return label === id || madeByMachine(id) ? { id, label } : { id, label, sublabel: id };
};

const DAY_OR_NUMBER = /^\d{4}-\d{2}-\d{2}|^[-+]?[\d.,]*$/u;
/** A text as a second fact beside a label. A ref is the name of the row it points at, or says nothing; a day and a
 *  number say nothing without the name of their field. */
const textFact = (names: RefNames) => (key: string, value: unknown): string => {
  if (typeof value !== 'string') return '';
  const text = (names.get(value) ?? value).trim().replace(/\s+/gu, ' ');
  if (DAY_OR_NUMBER.test(text) || (!names.has(value) && isRefLike(key, text))) return '';
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
};
/** A day with the name of its field: "opened 24 Dec 2026". A plain date is kept as midnight UTC and is told as that day. */
const dayFact = (key: string, value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/u.test(value)) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  return `${key.replace(/_(?:at|on)$/u, '').replaceAll('_', ' ')} ${new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', ...(at.getTime() % DAY_MS === 0 ? { timeZone: 'UTC' } : {}) }).format(at)}`;
};
/** How many facts a label can take on beside the row's own name. */
const FACT_MAX = 3;

type RecordOption = { record: Record<string, unknown>; option: RefPicker.RefPickerOption };
type Fact = readonly [key: string, say: (key: string, value: unknown) => string];

/** ⛔ TWO ROWS CAN SHARE A LABEL, AND THE PICKED FIELD SHOWS THE LABEL ALONE (2026-12-25). One client with two requests
 *  stood in the list twice as "Ana Ruiz", with two long ids under it. So the label takes on the first field in which
 *  such rows differ, "Ana Ruiz · Mortgage", and the next where some are still alike. */
const tellApart = (rows: readonly RecordOption[], facts: readonly Fact[], most = FACT_MAX): void => {
  if (rows.length < 2 || most === 0) return;
  for (const [at, [key, say]] of facts.entries()) {
    const alike = new Map<string, RecordOption[]>();
    for (const row of rows) {
      const said = say(key, row.record[key]);
      alike.set(said, [...alike.get(said) ?? [], row]);
    }
    if (alike.size < 2) continue;
    for (const [said, group] of alike) {
      if (said !== '') for (const { option } of group) option.label += ` · ${said}`;
      tellApart(group, facts.slice(at + 1), most - 1);
    }
    return;
  }
};

/** Every row as an option, no two of them called the same while the rows differ in anything a person can read. */
const toOptions = (records: readonly RecordRow[], names: RefNames): RefPicker.RefPickerOption[] => {
  const rows = records.flatMap((record): RecordOption[] => {
    const option = toOption(record, names);
    return option === null ? [] : [{ record, option }];
  });
  const named = new Map<string, RecordOption[]>();
  for (const row of rows) named.set(row.option.label, [...named.get(row.option.label) ?? [], row]);
  for (const alike of named.values()) {
    if (alike.length < 2) continue;
    const keys = [...new Set(alike.flatMap(({ record }) => Object.keys(record)))].filter((key) => key !== 'id' && !key.startsWith('_'));
    const text = textFact(names);
    tellApart(alike, [...keys.map((key): Fact => [key, text]), ...keys.map((key): Fact => [key, dayFact])]);
  }
  const twice = new Map<string, number>();
  for (const { option } of rows) twice.set(option.label, (twice.get(option.label) ?? 0) + 1);
  return rows.map(({ option }) => twice.get(option.label)! > 1 && option.label !== option.id ? { ...option, sublabel: option.id } : option);
};

/** What the server is asked for. It compares letter by letter, so a name typed in small letters is asked for as names are
 *  written too: "ana ruiz", "Ana ruiz", "Ana Ruiz"; "maeve o'connor" also as "Maeve O'Connor". */
const asWritten = (query: string): string[] => [...new Set([query, ...[/^\p{L}/u, /(?<![\p{L}\p{M}'’])\p{L}/gu, /(?<![\p{L}\p{M}])\p{L}/gu]
  .map((letters) => query.replace(letters, (letter) => letter.toUpperCase()))])];

/** How many pages of a table are read for the names of its rows. */
const NAME_PAGES = 10;

/** One picker's reader. The page is fetched ONCE and filtered per keystroke —
 *  the request never depended on the query, so re-issuing it per keystroke only
 *  got more wasteful as the page grew. A failed load is not cached, so the next
 *  keystroke retries rather than latching the error for the picker's life. */
export const createRecordRefSearchCaller = (deps: RecordRefSearchDeps) => (
  owner: { publisher: string; pack_slug: string },
  entity: string,
  scope: RecordRefEqualityScope = {},
): ((query: string) => Promise<RefPicker.RefPickerSearchPage>) => {
  const scopeFilters = Object.fromEntries(Object.entries(scope).map(([field, value]) => [
    field, { op: 'eq' as const, value },
  ]));
  const scoped = Object.keys(scopeFilters).length > 0 ? { filters: scopeFilters } : {};
  interface Page { records: RecordRow[]; truncated: boolean; labelField: string | null }

  /** The names of the rows that others point at, as `customer/ana` → "Ana Ruiz". A table is read a page at a time, no page
   *  twice, and only as far as a name is `wanted`. One that cannot be read (another pack's) has none. */
  const names = new Map<string, string>();
  const tables = new Map<string, { cursor?: string | undefined; pages: number; done: boolean }>();
  let naming: Promise<void> = Promise.resolve();
  const readNames = (kinds: Iterable<string>, wanted: (kind: string) => boolean): Promise<void> => {
    const asked = [...kinds];
    return naming = naming.then(async () => {
      await Promise.all(asked.map(async (kind) => {
        const table = tables.get(kind) ?? { pages: 0, done: false };
        tables.set(kind, table);
        while (!table.done && wanted(kind)) {
          const result = await deps.search({ owner, entity: kind, limit: RECORDS_MAX_PAGE_SIZE,
            ...(table.cursor === undefined ? {} : { cursor: table.cursor }) }).catch(() => null);
          for (const record of result?.records ?? []) {
            const name = ownName(record);
            if (name !== null) names.set(`${kind}/${String(record.id)}`, name.text);
          }
          table.cursor = result?.next_cursor ?? undefined;
          table.pages += 1;
          table.done = table.cursor === undefined || table.pages >= NAME_PAGES;
        }
      }));
    });
  };
  /** Those behind the refs of the rows that have no name of their own, or the same as another ("Passport", asked of five clients). */
  const nameRows = (records: readonly RecordRow[]): Promise<void> => {
    const own = records.map((record) => ownName(record)?.text);
    const refs = new Set(records.filter((_record, at) => own[at] === undefined || own.indexOf(own[at]) !== own.lastIndexOf(own[at])).flatMap(refsOf));
    return readNames(new Set([...refs].map((ref) => ref.split('/')[0]!)), (kind) => [...refs].some((ref) => ref.startsWith(`${kind}/`) && !names.has(ref)));
  };

  let page: Promise<Page> | null = null;
  const load = (): Promise<Page> => {
    page ??= deps.search({ owner, entity, limit: RECORDS_MAX_PAGE_SIZE, ...scoped })
      .then(async (result) => {
        const records = result.records ?? [];
        await nameRows(records);
        return {
          records,
          // ⛔ A FULL page means "there may be more", not "there are more" — the
          // read cannot tell the difference and the wording must not either.
          truncated: records.length >= RECORDS_MAX_PAGE_SIZE,
          // Read off the data rather than assumed, and it is the SAME choice
          // `toOption` displays — an entity with no usable handle (every string
          // is a ref) simply gets no server reach.
          labelField: records.map((record) => labelOf(record, names)?.key ?? null).find((k) => k !== null) ?? null,
        };
      })
      .catch((err: unknown) => { page = null; throw err; });
    return page;
  };
  // Set once the binding has refused a label filter — asking again every
  // keystroke would spend a failed round trip to learn the same thing.
  let serverSearchUnavailable = false;

  /** Reach past the cached page without losing usable local matches. */
  const beyondPage = async (
    query: string, { records, truncated, labelField }: Page,
  ): Promise<{ records: Array<Record<string, unknown>>; retryableError?: string }> => {
    // ⛔ ONLY when the page was capped. If the whole inventory fitted, the local
    // answer is already complete and a round trip per keystroke buys nothing —
    // which is the cost the cached page exists to avoid. This gate is why the
    // common case is still exactly one read for the picker's life.
    if (!truncated || query === '') return { records: [] };
    const asks: Array<Parameters<RecordRefSearchDeps['search']>[0]['filters']> = [];
    if (labelField !== null && !Object.prototype.hasOwnProperty.call(scopeFilters, labelField) && !serverSearchUnavailable) {
      asks.push(...asWritten(query).map((value) => ({ [labelField]: { op: 'prefix' as const, value } })));
    }
    // 2026-12-25 — a row that is called after the rows it points at is asked for by them: "ana" is the customer Ana Ruiz,
    // and hers are the contracts whose `customer_ref` says so.
    const needle = query.toLowerCase();
    const columns = new Map(records.filter((record) => ownName(record) === null).flatMap((record) => Object.entries(record).flatMap(([key, value]) =>
      key !== 'id' && !key.startsWith('_') && typeof value === 'string' && REF_VALUE.test(value) && !Object.prototype.hasOwnProperty.call(scopeFilters, key)
        ? [[key, value.split('/')[0]!] as const] : [])));
    await readNames(new Set(columns.values()), () => true);
    for (const [key, kind] of columns) {
      const refs = [...names].flatMap(([ref, name]) => ref.startsWith(`${kind}/`) && name.toLowerCase().includes(needle) ? [ref] : []);
      if (refs.length > 0) asks.push({ [key]: { op: 'in', value: refs.slice(0, RECORDS_MAX_IN_ITEMS) } });
    }
    const answers = await Promise.all(asks.map(async (filters): Promise<{ records: RecordRow[]; retryableError?: string }> => {
      try {
        const result = await deps.search({ owner, entity, limit: RECORDS_MAX_PAGE_SIZE, filters: { ...scopeFilters, ...filters } });
        return { records: result.records ?? [] };
      } catch (error) {
        // Only a confirmed refusal of this label query is permanent. Timeouts,
        // disconnects and other failures must not disable search for this form.
        if (error !== null && typeof error === 'object'
          && 'code' in error && error.code === 'records_invalid'
          && 'message' in error
          && (error.message === `filter field '${labelField}' is not admitted`
            || error.message === "predicate 'prefix' is not admitted")) {
          serverSearchUnavailable = true;
          return { records: [] };
        }
        return { records: [], retryableError: 'Couldn’t search beyond the first page.' };
      }
    }));
    const failed = answers.find(({ retryableError }) => retryableError !== undefined)?.retryableError;
    return { records: answers.flatMap((answer) => answer.records), ...(failed === undefined ? {} : { retryableError: failed }) };
  };

  return async (query: string) => {
    const loaded = await load();
    const { records, truncated } = loaded;
    const raw = query.trim();
    if (raw === '') return { options: toOptions(records, names), truncated };
    const needle = raw.toLowerCase();
    const remote = await beyondPage(raw, loaded);
    // Union, the page first — it is what the user has already been shown, so its order is the one they are reading.
    // Dedupe on id, not label: two records may legitimately share a name.
    const all = [...new Map([...records, ...remote.records].map((record) => [record.id, record])).values()];
    if (all.length > records.length) await nameRows(all);
    const found = new Set(remote.records.map((record) => record.id));
    return {
      options: toOptions(all, names)
        .filter((option) => found.has(option.id) || option.label.toLowerCase().includes(needle)
          || option.id.toLowerCase().includes(needle)),
      truncated,
      ...(remote.retryableError !== undefined ? { retryableError: remote.retryableError } : {}),
    };
  };
};
