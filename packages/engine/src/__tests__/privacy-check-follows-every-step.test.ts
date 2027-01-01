/** The privacy check reads a recipe before it runs and follows each name, address and number a step reads, on to the AI
 *  steps; what it finds is hidden there. So it has to know what every step type does with a value, and a rule that is a
 *  little off looks right: the name goes out and nothing is said. Reading the rules did not find those. Running did.
 *
 *  Here a run is the judge. Every step type is given a name in each of its settings, and wherever the name comes out, the
 *  check has to have said so. Then an AI step reads the result, with the hiding put in as a run puts it in: the AI may not
 *  read the name unless the hiding says that it left one, and the answer has to come back with the name in it.
 *
 *  A new step type, or a new setting of one, needs an example below. */
import { describe, expect, it } from 'vitest';
import {
  PII_FLOW_RULES, resolveDeep, resolveValue, tracePiiFlow,
  type NamespaceStores, type PiiPathProfile, type PiiSourceClassifier, type PiiTaintKind, type RecipeDefinition,
} from '@recued/contracts';
import { executeRecipe, type ExecutionContext } from '@recued/engine';
import { prepareLLMInput } from '@recued/llm';
import { applyAutoPiiProtection } from '@recued/recipes';
import { TRANSFORM_SCHEMAS } from '@recued/transforms';

type Step = Record<string, unknown>;

/* ── What a step is given ── */

const NOW = Date.parse('2026-12-20T10:00:00Z');
/** One thing with a value in it at each place a step reads from: a field, a list in a field, a field in a field. */
const row = (value: string) => ({
  from: value, display_name: value, tags: [value], deep: { who: value }, email: value.includes('@') ? value : `${value.length > 1 ? 'someone' : value}@example.com`,
  size: 5, state: 'on', at: '2026-12-20T10:00:00Z', ms: NOW - value.length, modified_at: NOW, created_at: NOW, start_at: NOW, path: 'a/b.pdf', latitude: 1, longitude: 2,
});
const ROW = row('x'), ROWS = [ROW, row('y')];
/** The value itself. An example with it is run as it stands; one without gets it in each of its places in turn. */
const IT = '{{step.found.it}}';

/** Each way a map or a project writes what it makes of an entry. */
const EXPRESSIONS: readonly unknown[] = [
  '{{item.from}}', '{{ item.from }}', '{{item}}', 'From {{item.from}}, today', '{{item.from}}_{{item.size}}', '{{item.from | local_part}}', '{{item.from:date}}',
  '{{item.size}} * 2', 'round({{item.size}})', '{{item.from}} - {{item.size}}', ['{{item.from}}'], { who: '{{item.from}}', all: '{{item}}', note: 'From {{item.from}}' },
  { $ternary: { if: '{{item.size}} greater 1', then: '{{item.from}}', else: 'x' } }, { who: { $ternary: { if: '{{item.size}} less 1', then: 'x', else: '{{item.from}}' } } },
  { $concat: { parts: ['{{item.from}}', 'x'], separator: ' ', fallback: 'x' } }, { who: { $concat: { parts: ['{{item.none}}'], fallback: '{{item.from}}' } } },
];
const EACH_FORM = { a: 'x', b: ['x'], c: { $ternary: { if: true, then: 'x', else: 'y' } }, d: { $ternary: { if: false, then: 'x', else: 'y' } }, e: { $concat: { parts: ['x', 'y'], separator: ' ' } },
  f: { $concat: { parts: ['{{item.none}}'], fallback: 'x' } } };
const DATE = { date: '2026-12-20T10:00:00Z' }, NUMBERS = { left: 5, right: 1 }, SOME = '{{item.size}} greater 1';
const SERIES = { rows: [...ROWS, { ...ROW, ms: NOW - 1000 }], time_field: 'ms', now: NOW + 1000 };
const CHECK = { label: 'Mail', detail_ok: 'x', detail_issue: 'y', detail_null: 'z', action: { label: 'x', to: 'y' }, actions: [{ label: 'x', to: 'y' }] };

/** Every step type. */
const EXAMPLES: Readonly<Record<string, readonly Step[]>> = {
  filter: [{ array: ROWS, field: 'size', operator: 'greater', value: 1 }, { array: ROWS, conditions: [SOME], mode: 'any' }],
  sort: [{ array: ROWS, field: 'size', direction: 'desc' }, { array: ROWS, fields: [{ field: 'size', direction: 'asc' }] }],
  map: [{ array: ROWS }, { array: ROWS, expression: 'x', output_field: 'made' }, { array: ROWS, expression: EACH_FORM }, { array: ROWS, expression: { [IT]: 'x' } },
    ...EXPRESSIONS.flatMap((expression) => [{ array: IT, expression }, { array: IT, expression, output_field: 'made' }]),
    ...[{ apply: 'lowercase', field: 'from' }, { apply: 'truncate', field: 'from', max_length: 4 }, { apply: 'join', field: 'tags', separator: ', ' }, { apply: 'date_diff', field: 'at', to: DATE.date, unit: 'days' },
      { apply: 'amount_text', amount_field: 'size' }, { apply: 'default', field: 'none', fallback: 'x' }, { apply: 'template', field: 'from', template: 'x' }].map((step) => ({ array: ROWS, output_field: 'made', ...step }))],
  project: [{ object: ROW, expression: 'x' }, { object: ROW, expression: EACH_FORM }, { object: { [IT]: 'x' }, expression: '{{item}}' }, ...EXPRESSIONS.map((expression) => ({ object: IT, expression }))],
  reduce: ['sum', 'count', 'avg', 'min', 'max', 'first', 'last'].map((operator) => ({ array: ROWS, operator, field: operator === 'first' || operator === 'last' ? 'from' : 'size', initial: 1 })),
  unique: [{ array: ROWS, field: 'from' }, { array: ROWS, keys: ['from', 'size'] }, { array: ROWS }],
  flatten: [{ array: [ROWS] }, { array: [[ROWS]], depth: 2 }, { array: [[ROWS]], depth: '{{step.found.n}}' }, { array: [{ a: ROWS }, 'x'], depth: 1 }],
  slice: [{ array: ROWS, start: 0, end: 1 }],
  chunk: [{ array: ROWS, size: 1 }],
  group_by: [{ array: ROWS, field: 'from' },
    { array: ROWS, field: 'from', group_as: 'who', aggregate: { first: { operator: 'first', field: 'from' }, total: { operator: 'sum', field: 'size' }, n: { operator: 'count' } } }],
  to_list: [{ input: ROW }],
  partition: [{ array: ROWS, field: 'size', operator: 'greater', value: 1 }, { array: ROWS, conditions: [SOME], mode: 'all' }],
  merge: [{ sources: [ROW, { more: 'x' }] }, { source: ROW, sources: [] }],
  enrich_by: [{ array: ROWS, with: ROWS, key: 'size', with_key: 'size', fields: { who: 'from', deep_who: 'deep.who' } }, { array: ROWS, with: [ROW], key: 'size', fields: { who: 'from' }, match: 'unique' }],
  reconcile_rows: [{ array: [{ id: 'a', where: 'Shop', size: 5, from: '', notes: 'x' }, { id: 'b', where: 'Elsewhere', size: 5, from: 'x', notes: 'x' }], with: [{ id: 'c', where: 'Shop', size: 5, from: 'x', notes: 'x' }],
    keys: ['where'], value_field: 'size', decisions_field: 'notes', fill: ['from'] }],
  prefix_keys: [{ source: ROW, prefix: 'a_' }, { source: ROW, prefix: 'of ' }],
  pick: [{ source: ROW, fields: ['from', 'size'] }, { source: ROW }],
  omit: [{ source: ROW, fields: ['size'] }],
  rename: [{ source: ROW, mapping: { from: 'who' } }],
  set: [{ source: ROW, field: 'more', value: 'x' }],
  json_byte_length: [{ input: ROW }],
  json_stringify: [{ input: ROW }],
  json_parse: [{ input: '{"a":"x"}' }, { input: `{"a":"${IT}","b":"To ${IT}"}` }, { input: `{"${IT}":1}` }],
  csv_parse: [{ input: 'who;"size"\nx;5\ny', delimiter: ';', quote: '"', has_header: true, ragged: 'pad' }, { input: `who,size\n${IT},5` }, { input: `${IT},size\nx,5` }, { input: `${IT},x`, has_header: false }],
  utf8_byte_length: [{ input: 'x' }],
  sha256: [{ input: 'x' }],
  lowercase: [{ input: 'x' }],
  uppercase: [{ input: 'x' }],
  trim: [{ input: ' x ' }],
  string_length: [{ input: 'x' }],
  encode_base64: [{ input: 'x' }],
  decode_base64: [{ input: 'eA==' }],
  url_encode: [{ input: 'x', form: true }, { input: 'x' }],
  split: [{ input: 'x y', delimiter: ' ' }, { input: `x, ${IT}, y`, delimiter: ', ' }, { input: `To ${IT} x`, delimiter: ' ' }, { input: `To ${IT}\nx`, delimiter: '\n' }],
  contains_any: [{ input: 'x', terms: ['x'], case_sensitive: true }, { input: `${IT} opens a plant`, terms: [IT], company_names: true }],
  concat: [{ values: ['x', 'y'] }, { values: ['Dear ', IT, ',\nyes'] }],
  replace: [{ input: 'x y', pattern: 'y', replacement: 'z', all: true }, { input: `for ${IT} y`, pattern: 'y', replacement: '' }, { input: `for ${IT}|y`, pattern: '|', replacement: '' }],
  template: [{ template: 'x' }, { template: `Dear ${IT},\nyes\n${IT}` }],
  truncate: [{ input: 'x', max_length: 40, suffix: '…' }, { input: 'A text that goes on for longer than it may here', max_length: 40, suffix: '…' }, { input: `To ${IT} soon`, max_length: 9 }, { input: `To ${IT} soon`, max_length: 30, suffix: '' }],
  strip_html: [{ input: '<b>x</b>' }, { input: `<p>To <b>${IT}</b></p>` }],
  round: [{ input: 5, precision: 1 }],
  clamp: [{ input: 5, min: 1, max: 99_999_999_999 }],
  to_number: [{ input: '5' }],
  math: [{ expression: '5 * 2' }, { ...NUMBERS, operator: 'add' }, { left: 5, right: 0, operator: 'add' }],
  decimal_math: [{ left: '5', operator: 'add', right: '0', decimal_places: 2 }],
  weighted_score: [{ scores: [{ value: 5, weight: 1 }], clamp: [0, 9], precision: 1 }, { scores: [{ value: 5, weight: 1 }] }],
  date_diff: [{ from: DATE.date, to: DATE.date, unit: 'days' }],
  to_recent_date: [{ input: NOW }],
  date_format: [{ ...DATE, format: 'YYYY-MM-DD', time_zone: 'UTC' }, { ...DATE, format: 'YYYY-MM-DD', days: 2 }],
  date_add: [{ ...DATE, amount: 1, unit: 'days' }],
  date_align: [{ date: '2026-12-20', min: '2026-12-01', max: '2026-12-31', interval_days: 7 }],
  date_parse: [{ input: '2026-12-20T10:00:00Z', require_offset: true, time_zone: 'UTC', deadline: false }],
  is_past: [DATE],
  is_future: [DATE],
  date_period: [{ period: 'today', time_zone: 'UTC', ...DATE }],
  event_when: ['start', 'text'].map((part) => ({ event: { title: 'x', start_at: NOW, end_at: NOW + 1000, all_day: false }, time_zone: 'UTC', part })),
  date_from_text: [{ input: 'x tomorrow at 10', reference_date: '2026-12-20T10:00:00Z', time_zone: 'UTC', default_time: '09:00' }, { input: `Call ${IT} tomorrow`, reference_date: '2026-12-20T10:00:00Z' }],
  compare: [{ left: 'x', operator: 'equal', right: 'x' }, { left: 'x', operator: 'equal', value: 'x' }],
  coalesce: [{ values: [null, 'x'] }],
  switch: [{ input: 'a', cases: { a: 'x', b: { c: 'x' } }, default: 'y' }, { input: 'none', cases: { a: 'x' }, default: 'y' }],
  all: [{ values: [true] }, { conditions: ['{{step.found.n}} greater 1'] }],
  any: [{ values: [true] }, { conditions: ['{{step.found.n}} greater 1'] }],
  count: [{ input: ROWS }],
  default: [{ value: 'x', fallback: 'y' }, { value: null, fallback: 'y' }],
  defaults: [{ fields: { who: { value: 'x', fallback: 'y' }, other: { value: null, fallback: 'y' }, plain: 'x' } }],
  not: [{ input: 'x' }],
  ternary: [{ if: true, then: 'x', else: 'y' }, { if: false, then: 'x', else: 'y' }],
  pluralize: [0, 1, 2, 9].map((count) => ({ count, zero: 'x', one: 'x', many: 'x', other: 'x' })),
  hash_replace: [{ data: ROW, fields: ['size'] }, { data: ROW, fields: ['from', 'deep'] }],
  hash_restore: [{ data: { a: 'HASH_1' }, mapping: { HASH_1: 'x' } }],
  redact: [{ data: ROW, fields: ['size'] }, { data: ROWS, fields: ['from', 'deep'] }],
  'pii-protect': [{ data: ROW, fields: [{ path: 'from', kind: 'org' }], known: { data: ROW, fields: [{ path: 'from', kind: 'org' }] } }],
  'pii-restore': [{ data: ROW, ledger_handle: 'none' }],
  to_checklist: ['{{step.found.n}} greater 1', '{{step.found.n}} less 1', '{{step.found.none}} greater 1', undefined].map((issue) => ({ title: 'x', items: [{ ...CHECK, ...(issue ? { issue } : {}) }] })),
  to_table: [{ array: ROWS, columns: [{ field: 'from', label: 'From' }] }],
  to_summary: [{ fields: [{ label: 'x', value: 'y' }] }],
  amount_text: [{ amount: 5, currency: 'USD', unit: 'major', decimals: { USD: 2 } }, { row: ROW, amount_field: 'size', currency_field: 'from' }, { array: ROWS, amount_field: 'size', currency_field: 'state' }],
  to_csv: [{ array: ROWS, columns: [{ field: 'from', label: 'From' }, 'size'], delimiter: ';', header: true }, { array: ROWS }, { array: ['x', 'y'] }],
  to_slack_blocks: [{ blocks: [{ type: 'text', data: 'x', label: 'y' }, { type: 'summary', data: { fields: [{ label: 'x', value: 'y' }] } }, { type: 'table', data: { columns: [{ field: 'from', label: 'x' }], rows: ROWS } },
    { type: 'checklist', data: { title: 'x', items: [{ label: 'x', status: 'ok', detail: 'y' }] } }, { type: 'ai_analysis', data: ROW }] }],
  starts_with: [{ input: 'x', prefix: 'x' }],
  ends_with: [{ input: 'x', suffix: 'x' }],
  find: [{ array: ROWS, field: 'size', operator: 'equal', value: 5 }],
  pluck: ['from', 'deep.who', 'tags', 'deep'].map((field) => ({ array: ROWS, field })),
  sum: [{ array: ROWS, field: 'size' }, { array: [5, 7] }],
  min_by: [{ array: ROWS, field: 'size' }],
  max_by: [{ array: ROWS, field: 'size' }],
  percent: [{ value: 5, total: 1, precision: 1 }],
  join: [{ array: ['x', 'y'], separator: ' ' }, { array: ['x', IT, 'y'], separator: ', ' }, { array: ['x', IT], separator: '' }],
  mail_received: [{ mails: ROWS, from: 'x', subject: 'x', label: 'x' }],
  file_changed: [{ files: ROWS, since_ms: 1, path_prefix: 'a/', extension: 'pdf' }],
  calendar_starting_soon: [{ events: ROWS, minutes_ahead: 9, now: NOW - 1000 }],
  recipe_succeeded_since: [{ entries: [{ ...ROW, recipe_id: 'a', commit_status: 'succeeded', finished_at: NOW }], since_ms: 1, recipe_id: 'a' }],
  time_within_window: [{ now: NOW, weekdays: [1], start_hour: 1, end_hour: 9 }],
  time_elapsed_since: [{ now: NOW, window_ms: 1, since_ms: 1 }],
  http_changed: [{ current_etag: 'x', previous_etag: 'y', current_hash: 'x', previous_hash: 'y' }],
  held: [{ ...SERIES, state_field: 'state', hold_ms: 1 }],
  transitions: [{ ...SERIES, state_field: 'state', window_ms: 9000, min_count: 1 }],
  window_change: [{ ...SERIES, value_field: 'size', window_ms: 9000 }],
  baseline: [{ ...SERIES, value_field: 'size', window_ms: 9000, min_count: 1, max_age_ms: 9000, series_fields: ['from'] }],
  trend: [{ ...SERIES, value_field: 'size', window_ms: 9000, min_count: 1, max_age_ms: 9000, series_fields: ['from'] }],
  within_distance: [{ place: { latitude: 1, longitude: 2 }, rows: ROWS, latitude_field: 'latitude', longitude_field: 'longitude', radius_km: 9 }],
  calendar_changed_since: [{ events: ROWS, since_ms: 1 }],
  calendar_new_since: [{ events: ROWS, since_ms: 1 }],
  attendee_diff: [{ prior: [], current: ROWS }, { prior_attendees: ROWS, current_attendees: [] }, { prior_attendees: [], current_attendees: ROWS }, { prior: { attendees: ROWS }, current: { attendees: [{ ...ROW, response_status: 'x' }] }, attendees: [] }],
  wait: [{ ms: 1 }],
  'enrichment-or-fetch': [{ ref: 'data.mail.1.subject', trust_min: 0, max_age_ms: 1, fallback_step: 'found' }],
};

/* ── The values, and what is left of them ── */

const VALUES = { name: 'Ada Lindqvist', email: 'ada@lindqvist.com', phone: '+14155550199', external_id: 'cus_ADAxLindqvist9' } as const;
type Kind = keyof typeof VALUES;
const HOLDS: Readonly<Record<Kind, RegExp>> = { name: /ada.lind|lindqvist/i, email: /ada(@|%40)|lindqvist/i, phone: /415.?555.?0199/, external_id: /adaxlind/i };
/** What a step can be handed: the value, a text with it, a thing with it, a list of any; a thing whose field is called by it. */
const shapes = (value: string): Readonly<Record<string, unknown>> => ({
  'the value': value, 'a text': `Write to ${value} today`, 'a list': [value, 'x'], 'a thing': row(value), things: [row(value), row('x')], 'lists of things': [[row(value)], [row('x')]],
  'lists of values': [[value], ['x']], 'a thing with a field of that name': { [value]: 5, k: row(value) },
});
const PLAINEST: ReadonlySet<string> = new Set(['the value', 'a text', 'a thing with a field of that name']);
/** The value in the middle of a text, and with a sign right beside it that makes one word of the two. */
const IN_A_TEXT = `Hi ${IT}, ok`, IN_A_WORD = `${IT}_ok`;
/** Where the value stands in what the first step gave, as the server describes a step's result to the check. */
const placesOf = (given: unknown, kind: Kind, value: string): PiiPathProfile => {
  const out: Record<string, PiiTaintKind[]> = {};
  const walk = (node: unknown, at: readonly string[]): void => {
    if (typeof node === 'string' && node.includes(value)) out[at.join('.')] = node === value ? [kind] : [kind, 'content'];
    else if (Array.isArray(node)) node.forEach((entry) => walk(entry, [...at, '[]']));
    else if (node !== null && typeof node === 'object') for (const [key, under] of Object.entries(node)) {
      if (key === value) out[[...at, '{key}'].join('.')] = [kind];
      walk(under, [...at, key === value ? '{}' : key]);
    }
  };
  walk(given, []);
  return out;
};

/** The example with the value put into each of its places in turn: whole wherever anything stands, and into a text where a text stands. */
const filledIn = (example: Step): readonly Step[] => {
  if (JSON.stringify(example).includes(IT)) return [example];
  const out: Step[] = [];
  const walk = (node: unknown, put: (value: unknown) => Step): void => {
    out.push(put(IT));
    if (node === ROW || node === ROWS) return;
    if (typeof node === 'string') out.push(put(IN_A_TEXT), put(IN_A_WORD));
    if (Array.isArray(node)) node.forEach((entry, i) => walk(entry, (value) => put(node.map((other, j) => (i === j ? value : other)))));
    else if (node !== null && typeof node === 'object') for (const [key, under] of Object.entries(node)) walk(under, (value) => put({ ...node, [key]: value }));
  };
  for (const [setting, node] of Object.entries(example)) walk(node, (value) => ({ ...example, [setting]: value }));
  return out;
};

/** A step as a message shows it: the plain rows by their name. */
const shown = (step: Step): string => JSON.stringify(step).replaceAll(JSON.stringify(ROWS), 'ROWS').replaceAll(JSON.stringify(ROW), 'ROW');

/* ── A run ── */

const recipeOf = (steps: readonly Step[]): RecipeDefinition => ({
  recipe_id: 'look-at-rows', version: 1, ttl: 60, metadata: { name: 'Look', description: 'Looks at rows.', author: 'local', supported_platforms: [], tags: ['a', 'b', 'c'] },
  variables: {}, prefetch_steps: [], steps, output: { render: [] },
} as unknown as RecipeDefinition);

/** What each step gives when `sheet-read` gives `found`, and what each AI step reads, by the name it is told. It answers with what it read. */
const run = async (recipe: RecipeDefinition, found: unknown): Promise<{ gave: Readonly<Record<string, unknown>>; read: Readonly<Record<string, string>>; stores: NamespaceStores }> => {
  const stores = { vault: {}, config: {}, context: { server: { available: true, time_zone: 'UTC' } }, meta: {}, step: {} } as NamespaceStores, read: Record<string, string> = {};
  await executeRecipe({
    recipe, stores,
    ingredientExecutor: async (slug: string, input: Record<string, unknown>) => {
      if (slug === 'sheet-read') return structuredClone(found);
      const sent = resolveDeep(input, stores) as Record<string, unknown>;
      const ready = slug === 'ai-prompt' ? { input: sent, finishPii: (answer: unknown) => answer } : prepareLLMInput({ slug } as never, sent);
      const { 'llm.context': name, 'llm.pii_fields': _tags, ...seen } = ready.input as Record<string, unknown>;
      read[name as string] = (read[name as string] ?? '') + JSON.stringify(seen);
      return ready.finishPii({ result: JSON.stringify(seen) } as never);
    },
  } as never as ExecutionContext);
  return { gave: stores.step as Record<string, unknown>, read, stores };
};

/** An AI step called `id`, of the kind that is told what to do or of the kind with a job of its own. */
const prompt = (id: string, text: string, more: Step = {}): Step => ({ id, ingredient: 'ai-prompt', input: { 'llm.context': id, 'llm.prompt': text }, ...more });
const summary = (id: string, data: unknown, more: Step = {}): Step => ({ id, ingredient: 'ai-summarize', input: { 'llm.context': id, 'llm.data': data }, ...more });

/** What is wrong when AI steps read these: a value that one reads though nothing says so, and one that does not come back in its answer. */
interface Verdict { readonly unsaid: string[]; readonly notBack: string[]; readonly withheld: string[]; hidden: number }
/** Two answers alike but for what a run makes anew, and what hiding is known to change: an address comes back in lower case, a number as a text, and a phone number
 *  that stands right behind a letter keeps its `+` beside the one of the number. */
const plainly = (answer: unknown): string => JSON.stringify(answer).replace(/\\*"/g, '').replace(/HASH_\w+|pii-ledger:[\w.]+/g, 'made anew').replace(/\+\+/g, '+').toLowerCase();
const judge = async (steps: readonly Step[], found: unknown, classify: PiiSourceClassifier, has: (node: unknown) => boolean, what: string, verdict: Verdict): Promise<void> => {
  const recipe = recipeOf(steps), applied = applyAutoPiiProtection(recipe, classify), plain = await run(recipe, found), after = await run(applied.recipe, found);
  for (const [id, read] of Object.entries(after.read)) {
    if (!has(plain.read[id])) continue;
    if (has(read)) {
      const said = applied.residual.some((left) => left.step_id === id) || applied.brackets.some((bracket) => bracket.step_id === id && bracket.left.length > 0);
      if (!said) verdict.unsaid.push(`${what}, ${id}: ${read}`);
      continue;
    }
    verdict.hidden += 1;
    if (read.includes('[pii.unaliasable]')) { verdict.withheld.push(what); continue; }
    const answer = plainly((after.gave[`${id}_pii_restore`] as { restored?: unknown } | undefined)?.restored ?? after.gave[id]);
    if (answer !== plainly(plain.gave[id])) verdict.notBack.push(`${what}, ${id}: ${answer} for ${plainly(plain.gave[id])}`);
  }
};

const FOUND: Step = { id: 'found', ingredient: 'sheet-read', input: {} };
/** Each way an AI step reads what a step gave: as its data, in a prompt, and in a prompt as a text of it. */
const ASKS: readonly Step[] = [summary('data', '{{step.made}}'), prompt('look', 'Look: {{step.made}}'), { id: 'text', transform: 'json_stringify', input: '{{step.made}}' }, prompt('look_at_text', 'Look: {{step.text}}')];
/** The places of a result a recipe can name, down to the value. */
const within = (node: unknown, has: (value: unknown) => boolean, at: readonly string[] = []): readonly string[] => {
  if (!has(node)) return [];
  const under = node === null || typeof node !== 'object' ? [] : Object.entries(node).filter(([key]) => /^[\w-]+$/.test(key));
  return [at.join('.'), ...under.flatMap(([key, value]) => within(value, has, [...at, key]))];
};
const holds = (kind: Kind) => (node: unknown): boolean => HOLDS[kind].test(JSON.stringify(node) ?? '');
const KINDS = Object.keys(VALUES) as Kind[];
/** They give a number, and a phone number is one. */
const FIGURES: readonly string[] = ['clamp', 'decimal_math', 'event_when', 'math', 'percent', 'round', 'to_number', 'wait', 'weighted_score'];

describe('the privacy check follows every step type', () => {
  it('there is an example of each, with each of its settings, and it runs', async () => {
    const missing = Object.entries(TRANSFORM_SCHEMAS).flatMap(([type, settings]) =>
      Object.keys(settings).filter((setting) => !EXAMPLES[type]?.some((example) => Object.hasOwn(example, setting))).map((setting) => `${type}.${setting}`));
    expect(missing).toEqual([]);
    expect(Object.keys(EXAMPLES).filter((type) => TRANSFORM_SCHEMAS[type] === undefined)).toEqual([]);
    for (const [transform, examples] of Object.entries(EXAMPLES)) for (const example of examples) {
      await expect(run(recipeOf([FOUND, { id: 'made', transform, ...example }]), { it: 'x', n: 5 }), shown({ transform, ...example })).resolves.toBeDefined();
    }
  });

  it.each(KINDS)('%s: hidden from an AI, or said', async (kind) => {
    const has = holds(kind), unseen: string[] = [], verdict: Verdict = { unsaid: [], notBack: [], withheld: [], hidden: 0 };
    const steps = Object.entries(EXAMPLES).flatMap(([transform, examples]) => [...new Map(examples.flatMap(filledIn).map((step) => [shown(step), { id: 'made', transform, ...step }])).values()]);
    let came = 0;
    const from = new Set<string>();
    for (const made of steps) for (const [shape, it_] of Object.entries(shapes(VALUES[kind]))) {
      // Every shape with a name, the plainest ones with the rest.
      if (kind !== 'name' && !PLAINEST.has(shape)) continue;
      const written = JSON.stringify(made);
      if (written.includes(IN_A_TEXT) ? shape !== 'the value' && (kind !== 'name' || shape !== 'a thing') : written.includes(IN_A_WORD) && (kind !== 'name' || shape !== 'the value')) continue;
      const found = { it: it_, n: 5 }, classify: PiiSourceClassifier = (step) => (step.ingredient === 'sheet-read' ? placesOf(found, kind, VALUES[kind]) : undefined);
      const alone = await run(recipeOf([FOUND, made]), found).catch(() => undefined);
      if (!alone || !has(alone.gave.made)) continue;
      const what = `${shown(made)} of ${shape}`;
      for (const place of within(alone.gave.made, has)) {
        const name = place === '' ? '{{step.made}}' : `{{step.made.${place}}}`;
        if (!has(resolveValue(name, alone.stores))) continue;
        came += 1;
        from.add(made.transform as string);
        const said = tracePiiFlow({ steps: [FOUND, made, summary('ask', name)] }, classify).findings[0]!.verdict;
        if (said !== 'pii_reaches_llm' && said !== 'pii_untraced') unseen.push(`${what} at '${place}'`);
      }
      await judge([FOUND, made, ...ASKS], found, classify, has, what, verdict);
    }
    expect(unseen).toEqual([]);
    expect(verdict.unsaid).toEqual([]);
    expect(verdict.notBack).toEqual([]);
    // A list that has texts and things in it, or a thing with the letters of a text for its fields. Where a text of such a list is a name, a thing in it is held back
    // whole: the AI reads that something is missing there, and so does the owner.
    expect([...new Set(verdict.withheld.map((of) => /"transform":"([^"]+)"/.exec(of)![1]))].sort()).toEqual(kind === 'name' ? ['flatten', 'map', 'to_checklist', 'to_list'] : ['flatten', 'to_checklist']);
    // An example that gives nothing shows nothing: each type lets the name out in one of its own, but for what only gives figures or packs a text.
    const silent = Object.entries(PII_FLOW_RULES).filter(([type, { rule }]) => rule !== 'destroy' && !from.has(type)).map(([type]) => type).sort();
    if (kind === 'name') expect(silent).toEqual([...FIGURES, 'amount_text', 'decode_base64', 'encode_base64', 'sum', 'to_recent_date'].sort());
    if (kind === 'phone') expect(silent.filter((type) => FIGURES.includes(type))).toEqual([]);
    const enough = kind === 'name' ? { came: 10_000, hidden: 4000 } : { came: 2500, hidden: 1000 };
    expect(came).toBeGreaterThan(enough.came);
    expect(verdict.hidden).toBeGreaterThan(enough.hidden);
  }, 60_000);

  /** A loop reads each email in full, say, and what it gives goes on; or the AI step itself goes through a list. */
  const EACH: Step = { id: 'each', ingredient: 'sheet-read', input: { of: '{{item}}' }, foreach: ['m1', 'm2'] };
  it.each<[string, readonly Step[]]>([
    ['all a loop gave', [EACH, summary('ask', '{{step.each}}'), prompt('look', 'Look: {{step.each}}')]],
    ['one result of it', [EACH, summary('ask', '{{step.each.0.result}}'), prompt('look', 'Look: {{step.each.0.result.it.from}}')]],
    ['a row made of each', [EACH, { id: 'made', transform: 'map', array: '{{step.each}}', expression: { from: '{{item.result.it.from}}', at: '{{item.index}}' } }, summary('ask', '{{step.made}}'), prompt('look', 'Look: {{step.made}}')]],
    ['one field of each', [EACH, { id: 'made', transform: 'pluck', array: '{{step.each}}', field: 'result.it.from' }, summary('ask', '{{step.made}}'), prompt('look', 'Look: {{step.made}}')]],
    ['a line made of those that worked', [EACH, { id: 'ok', transform: 'filter', array: '{{step.each}}', field: 'ok', operator: 'equal', value: true },
      { id: 'made', transform: 'map', array: '{{step.ok}}', expression: 'From {{item.result.it.from}}, today' }, summary('ask', '{{step.made}}'), prompt('look', 'Look: {{step.made}}')]],
    ['only what the loop went through', [FOUND, { id: 'each', transform: 'default', value: 'x', foreach: '{{step.found.its}}' }, summary('ask', '{{step.each}}'), prompt('look', 'Look: {{step.each}}')]],
    ['a loop over what a loop gave', [EACH, { id: 'made', transform: 'pick', source: '{{item.result.it}}', fields: ['from'], foreach: '{{step.each}}' }, summary('ask', '{{step.made}}'), prompt('look', 'Look: {{step.made}}')]],
    ['an AI step that goes through a list', [FOUND, summary('ask', '{{item}}', { foreach: '{{step.found.its}}' }), prompt('look', 'Look: {{item.from}}, {{item.size}}', { foreach: '{{step.found.its}}' })]],
    ['an AI step that goes through what a loop gave', [EACH, summary('ask', '{{item.result.it.from}}', { foreach: '{{step.each}}' }), prompt('look', 'Look: {{item.result.it}}', { foreach: '{{step.each}}' })]],
    ['a text packed, and unpacked again', [FOUND, { id: 'packed', transform: 'encode_base64', input: '{{step.found.it.from}}' }, { id: 'made', transform: 'decode_base64', input: '{{step.packed}}' }, summary('ask', '{{step.made}}'), prompt('look', 'Look: {{step.made}}')]],
    ['a second AI step that reads what the first one said', [FOUND, prompt('look', 'Look: {{step.found.it.from}}'), summary('ask', { said: '{{step.look.result}}' })]],
  ])('%s', async (what, steps) => {
    for (const kind of KINDS) {
      const found = { it: row(VALUES[kind]), its: [row(VALUES[kind]), row('x')] }, verdict: Verdict = { unsaid: [], notBack: [], withheld: [], hidden: 0 };
      await judge(steps, found, (step) => (step.ingredient === 'sheet-read' ? placesOf(found, kind, VALUES[kind]) : undefined), holds(kind), what, verdict);
      expect(verdict, kind).toEqual({ unsaid: [], notBack: [], withheld: [], hidden: 2 });
    }
  });

  // The look through a text takes a name and what stands right beside it for one longer word. Which signs do that is written down in the check once more.
  it.each(KINDS)('%s: whatever stands right beside it in a text', async (kind) => {
    const found = { it: VALUES[kind] }, classify: PiiSourceClassifier = (step) => (step.ingredient === 'sheet-read' ? { it: [kind] } : undefined);
    const unsaid: string[] = [], hiddenYetSaid: string[] = [];
    for (const sign of [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), ...'\n\t\u00a0éßñ你ー’“—…·٣🙂', 'e\u0301']) for (const text of [`x ${sign}${IT} x`, `x ${IT}${sign} x`, `x ${IT}${sign}x`]) {
      const applied = applyAutoPiiProtection(recipeOf([FOUND, { id: 'made', transform: 'template', template: text }, prompt('look', '{{step.made}}')]), classify);
      const leaks = holds(kind)((await run(applied.recipe, found)).read), said = applied.residual.length > 0 || applied.brackets.some((bracket) => bracket.left.length > 0);
      if (leaks && !said) unsaid.push(text);
      if (!leaks && said) hiddenYetSaid.push(text);
    }
    expect(unsaid).toEqual([]);
    // An id is always said: one in digits alone is not looked for in a text.
    if (kind !== 'external_id') expect(hiddenYetSaid).toEqual([]);
  });
});
