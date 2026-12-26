/** A list's limits belong to the run and to the step that made it. Two tables can contain
 *  identical rows but come from different totals. No information is stored on those rows or
 *  in the step cache. On a hit, follow the step's references against this run's actual inputs. */
import {
  HAS_MORE, isPlainRecord, listPage, resolveValue, type Checkpoint, type NamespaceStores,
  type OutputSection, type RecipeDefinition, type RecipeStep, type ResolvedOutputSection,
} from '@recued/contracts';

/** `least`: what was counted had itself been cut and then filtered, so there can be more than `total`. */
type Cut = { setting?: string; total: number; kept: number; least?: true };
type Coverage = { cut?: Cut; more?: 'yes' | 'maybe'; read?: number };
const byRun = new WeakMap<NamespaceStores['step'], Map<string, Coverage>>();
const structured = (value: unknown): value is object => value !== null && typeof value === 'object';

const remember = (stores: NamespaceStores, key: string, fact: Coverage): void => {
  let lists = byRun.get(stores.step);
  if (!lists) byRun.set(stores.step, lists = new Map());
  lists.set(key, fact);
};

// Catalog reads bypass the server's L2 cache. A bare list can lose even its last page's
// headers, so the gateway passes the records path and certainty to the step that received it.
type Stop = { path: readonly string[]; sure: boolean };
const stops = new WeakMap<object, Stop>();
export const stoppedReading = (answer: unknown, path: readonly string[], sure: boolean): void => {
  let here = answer;
  for (let i = 0; structured(here); i++) {
    stops.set(here, { path: path.slice(i), sure });
    if (i === path.length || !isPlainRecord(here)) break;
    here = here[path[i]!];
  }
};

/** A checkpoint keeps only the gateway facts that cannot be read back from the step values. */
export const listReads = (stores: NamespaceStores): Pick<Checkpoint, 'list_reads'> => {
  const reads = Object.entries(stores.step).flatMap(([id, value]) => {
    const stop = structured(value) ? stops.get(value) : undefined;
    return stop ? [{ id, ...stop }] : [];
  });
  return reads.length ? { list_reads: reads } : {};
};

const refPath = (ref: unknown): string | undefined =>
  typeof ref === 'string' ? /^\{\{(step\.[\w.-]+)\}\}$/u.exec(ref)?.[1] : undefined;

/** Page marks usually sit beside the array. Pipedrive and Intercom wrap the rows in data,
 *  Help Scout and Mollie in _embedded. Stop at that one wrapper. A parallel GraphQL
 *  connection (e.g. projects beside issues) says nothing about the selected list. */
const pageOf = (ref: unknown, rows: unknown[], stores: NamespaceStores): Coverage | undefined => {
  const path = refPath(ref);
  if (!path) return;
  const known = byRun.get(stores.step)?.get(path);
  if (known) return known;
  const parent = path.slice(0, path.lastIndexOf('.'));
  if (parent === 'step') return;
  const record = resolveValue(`{{${parent}}}`, stores);
  if (!isPlainRecord(record)) return;
  let { note } = listPage(record, 'local');
  // Intercom sends an empty list of highlights beside the articles.
  if (note === undefined && /\.(?:data|_embedded)$/u.test(parent) && Object.values(record).filter((one) => Array.isArray(one) && one.length > 0).length <= 1) {
    const outer = resolveValue(`{{${parent.slice(0, parent.lastIndexOf('.'))}}}`, stores);
    if (isPlainRecord(outer)) note = listPage(outer, 'local').note;
  }
  return note ? { more: note === HAS_MORE ? 'yes' : 'maybe', read: rows.length } : undefined;
};

const ROW_STEPS = new Set(['map', 'enrich_by', 'sort', 'filter', 'unique', 'pluck', 'slice', 'to_table']);

// A selector can choose between identical rows from two different pages. Follow the
// reference it selected, even when the returned array came back through SQLite.
const defaultRef = (field: Record<string, unknown>, stores: NamespaceStores): unknown => {
  const value = resolveValue(field.value, stores);
  return value == null || value === '' ? field.fallback : field.value;
};

const inputList = (step: Record<string, unknown>, stores: NamespaceStores): unknown => {
  if (step.foreach) return step.foreach;
  switch (step.transform) {
    case 'default': return defaultRef(step, stores);
    case 'ternary': return resolveValue(step.if, stores) ? step.then : step.else;
    case 'coalesce': return Array.isArray(step.values) ? step.values.find((ref) => resolveValue(ref, stores) != null) : undefined;
    default: return ROW_STEPS.has(String(step.transform)) ? step.array : undefined;
  }
};

/** Runs for a new step, a cache hit or a saved step. Never invoke a transform or action again. */
export const trackList = (step: RecipeStep, result: unknown, stores: NamespaceStores): void => {
  if (!structured(result)) return;
  const written = step as Record<string, unknown>;
  const { transform, foreach } = written;
  const name = `step.${step.id}`;
  const stop = stops.get(result);
  if (stop) {
    const keys = [name];
    let here = result;
    for (const part of stop.path) {
      if (!isPlainRecord(here)) return;
      const child = here[part];
      if (!structured(child)) return;
      here = child;
      keys.push(`${keys.at(-1)}.${part}`);
    }
    const fact: Coverage = { more: stop.sure ? 'yes' : 'maybe', read: Array.isArray(here) ? here.length : undefined };
    for (const key of keys) remember(stores, key, fact);
    return;
  }
  if (transform === 'defaults' && isPlainRecord(written.fields) && isPlainRecord(result)) {
    for (const [key, field] of Object.entries(written.fields)) {
      const rows = result[key];
      if (!Array.isArray(rows)) continue;
      const ref = isPlainRecord(field) ? defaultRef(field, stores) : field;
      const fact = pageOf(ref, rows, stores);
      if (fact) {
        remember(stores, `step.${key}`, fact);
        remember(stores, `${name}.${key}`, fact);
      }
    }
    return;
  }
  const ref = inputList(written, stores);
  if (ref === undefined) return;
  const rows = resolveValue(ref, stores);
  if (!Array.isArray(rows)) return;
  const source = pageOf(ref, rows, stores);
  if (transform === 'slice' && !foreach && Array.isArray(result)) {
    const end = Number(resolveValue(written.end, stores));
    const setting = typeof written.end === 'string' && /^\{\{config\.([\w-]+)\}\}$/u.exec(written.end)?.[1];
    // Selecting one record for a later action isn't a list preview. A person can still set a row limit to one.
    if (Number(resolveValue(written.start ?? 0, stores)) === 0 && end >= 0 && (setting || end !== 1) && result.length < rows.length) {
      // Cut a second time, the list is still as long as it was before the first cut, unless something was filtered in between.
      const before = source?.cut, same = before?.kept === rows.length;
      remember(stores, name, { ...source, cut: { ...(setting ? { setting } : {}), total: before && same ? before.total : rows.length, kept: result.length, ...(before && (!same || before.least) ? { least: true } : {}) } });
    } else if (source?.cut && result.length === rows.length) remember(stores, name, source);
    else if (source?.more) remember(stores, name, { more: source.more, read: source.read });
  } else if (source) {
    remember(stores, name, source);
    if (transform === 'to_table') remember(stores, `${name}.rows`, source);
  }
};

export const restoreLists = (recipe: RecipeDefinition, stores: NamespaceStores, reads: Checkpoint['list_reads']): void => {
  for (const { id, path, sure } of reads ?? []) stoppedReading(stores.step[id], path, sure);
  for (const step of [...recipe.trigger_steps ?? [], ...recipe.prefetch_steps ?? [], ...recipe.steps]) {
    if (step.id) trackList(step, stores.step[step.id], stores);
  }
};

const count = (n: number): string => n.toLocaleString('en-US');
const rows = (n: number): string => `${count(n)} ${n === 1 ? 'row' : 'rows'}`;

/** A limit already explained beside a single table should not be announced a second time. */
const alreadySaid = (sections: readonly ResolvedOutputSection[], cut: Cut, single: boolean, label?: string): boolean => {
  const numbers = new RegExp(`\\b${count(cut.kept)} of ${count(cut.total)}\\b`, 'iu');
  const limit = new RegExp(`\\b(?:showing (?:up to |the first )?|capped at )${count(cut.kept)}\\b`, 'iu');
  const explains = (text: string): boolean => single && (limit.test(text)
    || numbers.test(text) && /\b(?:table|shown|displayed|rendered|listed|capped)\b/iu.test(text));
  return sections.some(({ type, data }) => {
    if (type === 'text' && typeof data === 'string') return explains(data);
    if (type !== 'summary' || !isPlainRecord(data) || !Array.isArray(data.fields)) return false;
    return data.fields.some((field) => isPlainRecord(field) && (
      typeof field.value === 'string' && explains(`${field.label} ${field.value}`)
      || (single || label?.toLowerCase() === 'rows') && /^(?:rows shown|displayed|listed below)$/iu.test(String(field.label))
        && String(field.value).split(' ')[0] === count(cut.kept)
    ));
  });
};

export const listNotes = (
  sections: ResolvedOutputSection[], written: readonly OutputSection[], stores: NamespaceStores, variables: RecipeDefinition['variables'],
): ResolvedOutputSection[] => {
  const facts = byRun.get(stores.step);
  if (!facts) return sections;
  // A breakdown by category can sit beside the one table the recipe limits.
  const single = written.filter((part) => part.type === 'table' && facts.get(part.source)?.cut).length === 1;
  return sections.map((section, index) => {
    const { type, data, label } = section;
    const fact = facts.get(written[index]!.source);
    if (!fact || !['table', 'text', 'json'].includes(type) || !structured(data)) return section;
    const list = type === 'table' && isPlainRecord(data) ? data.rows : data;
    const { cut, more, read } = fact;
    let note = '';
    let setting: string | undefined;
    // ⛔ One number, and it says whether it is the end. "Showing 12 of the 48 rows read. There is more." was read as 48 in all, by a live
    // model in 11 of 14 answers; "of more than 48" and "of at least 48" in none of 28 (2026-12-25).
    if (cut && Array.isArray(list) && !/^top\s+\d+\b/iu.test(label?.trim() ?? '') && !alreadySaid(sections, cut, single, label)) {
      const whole = !cut.least && more === 'yes' && read === cut.total ? 'more than ' : cut.least || more ? 'at least ' : '';
      note = list.length !== cut.kept ? `The list was limited to ${rows(cut.kept)} before filtering.` : `Showing ${count(list.length)} of ${whole}${count(cut.total)}.`;
      const box = cut.setting ? variables?.[cut.setting] : undefined;
      if (cut.setting && box !== undefined) setting = isPlainRecord(box) && typeof box.label === 'string'
        ? box.label : cut.setting.replace(/_/gu, ' ').replace(/^./u, (c) => c.toUpperCase());
    }
    if (!note && more) note = `${read === undefined ? 'This is part of the list.' : `Recued read ${rows(read)}.`} There ${more === 'yes' ? 'is' : 'may be'} more.`;
    if (!note) return section;
    // The model can lose the end of a large result. Put the sentence before the rows.
    return { list_note: note, ...(setting ? { list_setting: setting } : {}), ...section };
  });
};
