/** Parse + validate a contracted AI function's raw text response into a typed object.
 *  Returns null on any failure so the executor can retry once. The executor is responsible
 *  for mapping persistent failures to AI_OUTPUT_INVALID.
 */

import { stripCorePrefix } from '@recued/contracts';

/** A text without the ```json / ``` fence around it. */
const unfenced = (raw: string): string => {
  const trimmed = raw.trim();
  const fencePattern = /^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/i;
  const fenced = trimmed.match(fencePattern);
  return fenced ? fenced[1].trim() : trimmed;
};

/** The marks a model ends its thinking with. A provider can let that thinking through with the answer: a draft, "Wait — I must
 *  include …", the mark, and only then the answer (2026-12-23, 7 of 1,847 saved answers of deepseek-flash). */
const THINKING_ENDS = ['<｜end▁of▁thinking｜>', '</think>'] as const;

/** Strip ```json / ``` code fences, surrounding whitespace and thinking that came with the answer, returning
 *  the inner candidate text. Shared by `extractJSON` + `extractJSONArray`.
 *
 *  ⛔ What stands before the mark is a draft the model has left: read as the answer, it ran without the calls added since. The
 *  mark counts only where an answer follows it, and never in a text that is whole, which may be speaking of it. */
const stripFences = (raw: string): string => {
  const text = unfenced(raw);
  const end = Math.max(...THINKING_ENDS.map((mark) => (text.includes(mark) ? text.lastIndexOf(mark) + mark.length : -1)));
  if (end === -1 || parsedOf(text) !== undefined) return text;
  const answer = unfenced(text.slice(end));
  return /^[{[]/.test(answer) ? answer : text;
};

/** Scan `candidate` for the first balanced `open`…`close` block, with
 *  string/escape awareness. The shared scanner behind `extractJSON`
 *  (objects) and `extractJSONArray` (arrays — D-162).
 *
 *  ⛔ Text that opens and closes with the brackets is not always ONE block: a
 *  model can write two whole answers one after the other. A shortcut that
 *  returned such text as it stood made the parse fail, and with it the turn,
 *  while the same two answers with a word after them gave the first (2026-12-22). */
const scanBalanced = (
  candidate: string,
  open: string,
  close: string,
): string | null => {
  const start = candidate.indexOf(open);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\') {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return candidate.slice(start, i + 1);
    }
  }
  return null;
};

/** The first `open` block of a text that is not JSON as it stands, with two slips of a model's put right (2026-12-22):
 *   - a line break or a tab written as it is inside a string;
 *   - closing braces one short at the end of a list's item: `[{"tool":…,"args":{"body":{…}},{"tool":…`. After a comma an
 *     object goes on with a key, so the `{` or `]` that comes there belongs to the list, and the item ended before it.
 *
 *  ⛔ Null for anything else, and above all for a text that ends with a block open: an answer cut short is no answer, and
 *  closing it for the model would run a call with half of what it meant. */
const mendBlock = (candidate: string, open: '{' | '['): string | null => {
  const start = candidate.indexOf(open);
  if (start === -1) return null;
  const holds: string[] = [];
  let out = '';
  let inString = false;
  let escape = false;
  // The last mark that was not space, and a comma with the space after it, which waits for what it stands before.
  let last = '';
  let comma = '';
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i]!;
    if (inString) {
      out += ch < ' ' ? JSON.stringify(ch).slice(escape ? 2 : 1, -1) : ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch.trim() === '') { if (comma === '') out += ch; else comma += ch; continue; }
    if (ch === ',' && comma === '') { comma = ch; continue; }
    if (holds.at(-1) === '{' && (ch === ']' || (ch === '{' && comma !== ''))) {
      if (last !== '}' || holds.at(-2) !== '[') return null;
      holds.pop();
      out += '}';
    }
    out += comma + ch;
    comma = '';
    last = ch;
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') holds.push(ch);
    else if (ch === '}' || ch === ']') {
      if (holds.pop() !== (ch === '}' ? '{' : '[')) return null;
      if (holds.length === 0) return out;
    }
  }
  return null;
};

/** Strip common model decorations and extract the JSON object substring. */
export const extractJSON = (raw: string): string | null => {
  if (!raw) return null;
  return scanBalanced(stripFences(raw), '{', '}');
};

/** The text to read an array from, or null when it holds none of its own.
 *  Unlike the object scanner, this rejects an object-*wrapped* array
 *  (`{"results":[…]}`) — a batch response must be a JSON array, not an
 *  object (N.6). A `{` that opens before the first `[` means the array is
 *  nested inside an object; leading prose + code fences are still
 *  tolerated, since neither opens with `{`. */
const withArray = (raw: string): string | null => {
  if (!raw) return null;
  const candidate = stripFences(raw);
  const firstArray = candidate.indexOf('[');
  if (firstArray === -1) return null;
  const firstObject = candidate.indexOf('{');
  return firstObject !== -1 && firstObject < firstArray ? null : candidate;
};

/** D-162 — `extractJSON`'s array sibling: extract the JSON array substring. */
export const extractJSONArray = (raw: string): string | null => {
  const candidate = withArray(raw);
  return candidate === null ? null : scanBalanced(candidate, '[', ']');
};

/** What a JSON text says, or undefined when it is none. */
const parsedOf = (text: string | null): unknown => {
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** Parse raw text into an object. Returns null if not valid JSON or not an object. */
export const parseJSONObject = (raw: string): Record<string, unknown> | null => {
  if (!raw) return null;
  const parsed = parsedOf(extractJSON(raw)) ?? parsedOf(mendBlock(stripFences(raw), '{'));
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
};

const isPlainObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);
const isCall = (v: unknown): boolean => isPlainObject(v) && typeof v.tool === 'string';
/** How many brackets after the first part are looked at: a text with more is no answer in parts. */
const LATER_PARTS_MAX = 40;

/** A Chat answer written in parts, joined. Asked for one object, a model can close it early and go on in the next:
 *  `{"reasoning":…}` and then `{"response":…,"tool_calls":[…]}`, or only its calls, as a list or one by one. By its first part
 *  alone the answer says or calls nothing: the model is asked again, or its turn is over with nothing done (2026-12-22, 8 of
 *  855 saved answers of deepseek-flash).
 *
 *  ⛔ A later part only adds what the answer does not say yet, and only to one that is not whole: of two whole answers the
 *  first still counts, and nothing is added to one with calls of its own, or that says nothing is outstanding. */
export const joinAnswerParts = (raw: string, first: Record<string, unknown>): Record<string, unknown> => {
  const said = Object.fromEntries(Object.entries(first).filter(([, value]) => value != null));
  if (!('reasoning' in said || 'response' in said) || 'tool_calls' in said || said.nothing_outstanding === true) return first;
  const text = stripFences(raw);
  const block = scanBalanced(text, '{', '}');
  if (block === null) return first;
  const calls: unknown[] = [];
  let at = text.indexOf('{') + block.length;
  for (let tried = 0; tried < LATER_PARTS_MAX; tried++) {
    const next = text.slice(at).search(/[{[]/);
    if (next === -1) break;
    at += next;
    const rest = text.slice(at);
    const whole = rest.startsWith('[') ? scanBalanced(rest, '[', ']') : scanBalanced(rest, '{', '}');
    const part = parsedOf(whole) ?? (rest.startsWith('{') ? parsedOf(mendBlock(rest, '{')) : undefined);
    if (Array.isArray(part) && part.length > 0 && part.every(isCall)) return { ...said, tool_calls: part };
    if (isCall(part)) calls.push(part);
    else if (isPlainObject(part) && ((Array.isArray(part.tool_calls) && part.tool_calls.length > 0)
      || (!('response' in said) && typeof part.response === 'string'))) return { ...part, ...said };
    at += part === undefined || whole === null ? 1 : whole.length;
  }
  return calls.length > 0 ? { ...said, tool_calls: calls } : first;
};

/** D-162 — `parseJSONObject`'s array sibling. Returns the parsed array, or
 *  null if the text is not valid JSON, not an array, or any element is not
 *  a plain (non-null, non-array) object. */
export const parseJSONArray = (raw: string): Record<string, unknown>[] | null => {
  const candidate = withArray(raw);
  if (candidate === null) return null;
  const parsed = parsedOf(scanBalanced(candidate, '[', ']')) ?? parsedOf(mendBlock(candidate, '['));
  if (!Array.isArray(parsed)) return null;
  for (const element of parsed as unknown[]) {
    if (element == null || typeof element !== 'object' || Array.isArray(element)) {
      return null;
    }
  }
  return parsed as Record<string, unknown>[];
};

/** Type guards for field validation. */
const isString = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');
const isObjectArray = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.every((x) => x != null && typeof x === 'object' && !Array.isArray(x));

/** Apply a slug's per-function validator to an already-parsed object.
 *  Extracted so single-mode `parseContractedOutput` and D-162 batch-mode
 *  `parseContractedBatch` validate result fields identically (I-5 / TR-3).
 *  `ai-extract` has no fixed shape — its keys come from `llm.fields` — so
 *  it passes through unvalidated. */
const validateContractedObject = (
  slug: string,
  obj: Record<string, unknown>,
): Record<string, unknown> | null => {
  // §5 — a `core-<bare>` kernel alias validates identically to its bare slug.
  switch (stripCorePrefix(slug)) {
    case 'ai-classify':
      return validateClassify(obj);
    case 'ai-score':
      return validateScore(obj);
    case 'ai-extract':
      return obj; // any shape — fields come from input, not fixed
    case 'ai-summarize':
      return validateSummarize(obj);
    case 'ai-sentiment':
      return validateSentiment(obj);
    case 'ai-compare':
      return validateCompare(obj);
    case 'ai-generate':
      return validateGenerate(obj);
    case 'ai-translate':
      return validateTranslate(obj);
    case 'ai-rewrite':
      return validateRewrite(obj);
    default:
      return null;
  }
};

/** Top-level parser. Returns a validated object or null on any shape mismatch. */
export const parseContractedOutput = (
  slug: string,
  raw: string,
): Record<string, unknown> | null => {
  const obj = parseJSONObject(raw);
  if (!obj) return null;
  return validateContractedObject(slug, obj);
};

/** D-162 A.3 — parse a batch-mode model response into a Map keyed by each
 *  entry's `id_field` value. Each entry's remaining fields (the entry minus
 *  `id_field`) are validated by the slug's single-mode validator, reused
 *  verbatim (I-5 / TR-3).
 *
 *  Returns null on any model-response-internal failure — the parser-side
 *  half of N.6: the response is not a JSON array of objects; an entry has a
 *  missing or empty `id_field` value; an id is duplicated across the
 *  response; an entry's result fields fail the slug's validator. The other
 *  half of N.6 — a model id missing from / extra to `llm.data` — is the
 *  executor's cross-check against the input array (see `mergeBatchResult`). */
export const parseContractedBatch = (
  slug: string,
  raw: string,
  idField: string,
): Map<unknown, Record<string, unknown>> | null => {
  const entries = parseJSONArray(raw);
  if (!entries) return null;
  const byId = new Map<unknown, Record<string, unknown>>();
  for (const entry of entries) {
    const id = entry[idField];
    if (id == null || id === '') return null;
    if (byId.has(id)) return null; // duplicate id within the model response
    const { [idField]: _id, ...resultFields } = entry;
    const validated = validateContractedObject(slug, resultFields);
    if (!validated) return null;
    byId.set(id, validated);
  }
  return byId;
};

// ─── Per-function validators ─────────────────────────────────────────────────

const validateClassify = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isString(o.category)) return null;
  if (!isNumber(o.confidence)) return null;
  if (!isString(o.reasoning)) return null;
  return {
    category: o.category,
    confidence: Math.max(0, Math.min(1, o.confidence)),
    reasoning: o.reasoning,
  };
};

const validateScore = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isNumber(o.score)) return null;
  if (!isObjectArray(o.breakdown)) return null;
  if (!isString(o.reasoning)) return null;
  // Each breakdown item needs at least { criterion, score }
  for (const item of o.breakdown) {
    if (!isString(item.criterion)) return null;
    if (!isNumber(item.score)) return null;
  }
  return { score: o.score, breakdown: o.breakdown, reasoning: o.reasoning };
};

const validateSummarize = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isString(o.summary)) return null;
  if (!isStringArray(o.key_points)) return null;
  return { summary: o.summary, key_points: o.key_points };
};

const validateSentiment = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (o.sentiment !== 'positive' && o.sentiment !== 'neutral' && o.sentiment !== 'negative') {
    return null;
  }
  if (!isNumber(o.score)) return null;
  if (!isStringArray(o.signals)) return null;
  return {
    sentiment: o.sentiment,
    score: Math.max(-1, Math.min(1, o.score)),
    signals: o.signals,
  };
};

const validateCompare = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isStringArray(o.differences)) return null;
  if (!isStringArray(o.similarities)) return null;
  if (!isString(o.recommendation)) return null;
  return {
    differences: o.differences,
    similarities: o.similarities,
    recommendation: o.recommendation,
  };
};

const validateGenerate = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isString(o.content)) return null;
  return { content: o.content };
};

const validateTranslate = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isString(o.translated)) return null;
  if (!isString(o.source_language)) return null;
  if (!isNumber(o.confidence)) return null;
  return {
    translated: o.translated,
    source_language: o.source_language,
    confidence: Math.max(0, Math.min(1, o.confidence)),
  };
};

const validateRewrite = (o: Record<string, unknown>): Record<string, unknown> | null => {
  if (!isString(o.rewritten)) return null;
  return { rewritten: o.rewritten };
};
