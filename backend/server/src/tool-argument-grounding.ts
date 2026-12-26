/** Refuse a tool call whose IDENTIFIER argument the model could not have read.
 *
 *  ⛔⛔ THE FAILURE THIS EXISTS FOR, measured across 246 live turns. A model
 *  handed a multi-step job issues the whole job in ONE round — including the
 *  step that needed a previous step's output — and invents the value it has not
 *  fetched. Bench 181 handed it a chain that CANNOT be batched
 *  (`list-buildings` → building_id → `add-unit` → unit_id →
 *  `open-rental-contract`) and it batched anyway, emitting
 *  `add-unit(building_id: "__first__")` beside the very call that would have
 *  returned the real id. Earlier runs produced `building_1`, `unit_2`, and
 *  `sarah.chen@northwind.com` against a corpus whose only contact was
 *  `pat.lee.bench9q2@northwind-bench-corp.com`.
 *
 *  Every one of the 73 invented arguments observed in the D-219 A/B rounds —
 *  56/56 in the card arm, 17/17 without — was issued inside such a batch,
 *  alongside the read that would have supplied its value. The precedent card
 *  made it ~5.5x more likely and has been removed; this closes the path itself,
 *  which is where it always lived.
 *
 *  🔑 THE RULE: an argument that IDENTIFIES something must have come from
 *  somewhere the model could read — the packet it was handed for this call,
 *  which already contains the conversation, the prefetch block, and every
 *  completed step's result. A value that appears nowhere in it was invented,
 *  and dispatching it acts on a fabrication.
 *
 *  ⚠ IDENTIFIER-ONLY, and the split is what makes this an instrument rather
 *  than a blanket refusal. A value that identifies must be sourced; a value that
 *  DESCRIBES need not — the model composes search text, notes and labels
 *  legitimately, and gating those would break ordinary turns. It is also the
 *  same axis as the mechanism: an identifier is the only kind of value CARRIED
 *  between steps, so it is the only kind whose fabrication means a step
 *  collapsed.
 *
 *  ⚠ THIS FILE IS A TWIN of internal benchmarks,
 *  which SCORES the same property. They must agree: the bench measures what the
 *  server enforces, and a divergence would make the bench read clean while the
 *  server refused (or the reverse). Any rule change belongs in both, and
 *  `tool-argument-grounding.test.ts` pins the shared cases. */

/** ⛔ Form beats grounding. A packet that happens to contain `[email_1]` would
 *  GROUND the placeholder, and a model echoing a placeholder back is the
 *  failure being caught, not an excuse for it. */
import { isCsvSchemaArgument } from './csv-schema-grounding.js';
import { BRIDGE_TEXT_MAX_CHARS, BROWSER_DATA_PIPELINE_REFERENCE, browserDataReferenceName, isBrowserDataName, parseBrowserActSteps, parseBrowserDataStep, parseBrowserJsonLookup } from '@recued/contracts';
import { browserBatchDataRef, planBrowserBatchData } from './bridges/browser-data-batch.js';
const PLACEHOLDER_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\[.+\]$/, 'bracketed placeholder'],
  [/^\{\{.+\}\}$/, 'template placeholder'],
  [/^<.+>$/, 'angle placeholder'],
  [/^__.+__$/, 'underscore placeholder'],
  [/^(sender|recipient|user|someone|contact|the-?user)@/i, 'role-name address'],
  [/^(TODO|TBD|PLACEHOLDER|XXX+|N\/A|FIXME)$/i, 'literal placeholder'],
  [/^(first|last|full)[-_. ]?name$/i, 'schema field as value'],
];

/** ⛔ A RESERVED DOMAIN IS SUSPICIOUS, NOT INVALID — so it must be GROUNDED
 *  rather than refused outright.
 *
 *  It began life in the placeholder list, where form beats grounding, and that
 *  refused `alice@example.com` in three existing executor tests. The tests were
 *  right and the rule was wrong: `@example.com` is the near-universal fixture
 *  convention, and a value the owner actually typed is a real value in their
 *  world whatever IANA reserved. Demoting it to "identifier that must be
 *  sourced" keeps every live fabrication it caught — `sender@example.com`,
 *  `pat@example.com`, `recent-sender@example.com` were all ungrounded anyway —
 *  while letting a typed or stored one through.
 *
 *  ⚠ The `[email_1]` family stays form-first: a packet echoing a placeholder
 *  must not ground it, because echoing one back IS the failure. */
const RESERVED_DOMAIN = /@(example|test|invalid|localhost)\.(com|org|net|test)$/i;

/** The argument fields whose values name someone or something. D-348 pins a call's values in
 *  these fields (`chain-signature.ts`), so both read one list. */
export const IDENTIFIER_FIELDS =
  /^(email|address|to|cc|bcc|from|sender|recipient|.*_id|id|entity_id|contact_id|deal_id|slug|handle|username|phone)$/i;
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OPAQUE_ID_SHAPE = /^[a-z][a-z0-9]*([_-][a-z0-9]+)*[_-]\d{3,}$/i;

/** ⛔ Short and structural values are EXCLUDED, not counted as grounded. A
 *  three-character value collides with everything, so neither answer means
 *  anything, and refusing on one would break ordinary turns for noise. */
const SKIP_LEAVES = /^(recipe_id|tool|name|kind|type|status|channel|surface)$/;

/** ⛔ D-335 slice AB — A PAGE A BROWSER STEP GOES TO IS A PLACE, NOT AN IDENTIFIER.
 *
 *  `address` is in `IDENTIFIER_FIELDS` for a mail address, and Act on web pages' `go` step names
 *  the page it loads under the same key, so a right guess of an article's address was refused as
 *  never given: 3 of the 6 runs of D-335 E's search task sent
 *  `{"do":"go","address":"https://en.wikipedia.org/wiki/Ada_Lovelace"}` and lost a round to it
 *  (2026-11-06). This check cannot tell a right address from a wrong one: a wrong one loads a page
 *  that says so, which the step's answer names, and an address a page planted in its own text is
 *  "given" and passes anyway. What stands between the model and the page is the ask, which shows
 *  the whole address, the Bridge's grant and the owner's listed sites. The same address as a
 *  step's `url`, or to Open a web page, was never checked: only the key's name made this one.
 *
 *  ⚠ NARROW ON PURPOSE: Act on web pages (the owner's copy in Kitchen and an AI app's name too),
 *  a step whose kind is `go`, an http or https value. Every other `address` stays an identifier,
 *  so a mail address is still checked, and so is a `go` to anything that is not a web address. */
const BROWSER_BATCH_TOOL = /(^|\/|__)act-on-web-page$/;
const browserArgumentProperties = (schema: unknown): Record<string, unknown> | undefined => {
  const properties = schema && typeof schema === 'object' ? (schema as { properties?: unknown }).properties : undefined;
  return properties && typeof properties === 'object' ? properties as Record<string, unknown> : undefined;
};

const browserStepArgument = (properties: Record<string, unknown>, args: unknown, path: string) => {
  if (!args || typeof args !== 'object') return undefined;
  const at = /^([A-Za-z0-9_]+)\[(\d+)\](.*)$/.exec(path);
  if (!at) return undefined;
  const property = properties[at[1]!];
  const items = property && typeof property === 'object' ? (property as { items?: unknown }).items : undefined;
  // This marker comes from the resolved core.dom.act binding in the host catalog.
  if (!items || typeof items !== 'object' || (items as Record<string, unknown>)['x-recued-browser-data'] !== true) return undefined;
  const steps = (args as Record<string, unknown>)[at[1]!];
  if (!Array.isArray(steps)) return undefined;
  const position = Number(at[2]);
  const step: unknown = steps[position];
  if (!step || typeof step !== 'object' || Array.isArray(step)) return undefined;
  return { data: step as Record<string, unknown>, suffix: at[3]!, steps, position };
};

type BrowserBatchPlans = WeakMap<unknown[], ReturnType<typeof planBrowserBatchData>['before'] | undefined>;

/** Browser selectors/search text are local syntax. Pure data literals belong
 * to the bounded interpreter. Actual identities, routing and typed form values
 * retain ordinary grounding. Global identifier rules still match the substrate
 * scorer; these exemptions require the host's Tier-2 binding schema. */
const isBrowserLanguageValue = (properties: Record<string, unknown> | undefined, args: unknown, path: string, value: string,
  validPlans: WeakMap<object, boolean>, batchPlans: BrowserBatchPlans): boolean => {
  if (!properties || !args || typeof args !== 'object') return false;
  const direct = properties[path];
  if (direct && typeof direct === 'object'
    && ['selector', 'text'].includes(String((direct as Record<string, unknown>)['x-recued-browser-argument']))) return true;
  const target = browserStepArgument(properties, args, path);
  if (!target) return false;
  const { data, suffix } = target;
  // Result names are declared by this batch and resolved by the browser data planner.
  if (suffix === '.as' && ['read', 'table', 'collect', 'data'].includes(String(data.do))) return isBrowserDataName(value);
  if (data.do === 'data') {
    if (!validPlans.has(data)) validPlans.set(data, parseBrowserDataStep(data).ok);
    if (!validPlans.get(data)) return false;
    // The parser checks that retain and return refer to IDs in this pipeline.
    if (/^\.(?:select|return|retain)\[\d+\]$/.test(suffix)) return true;
    const operation = /^\.pipeline\[(\d+)\]\.(.+)$/.exec(suffix);
    if (!operation) return false;
    const pipeline = data.pipeline as Record<string, unknown>[];
    const index = Number(operation[1]);
    const op = pipeline[index]!;
    const parameter = operation[2]!;
    const localName = BROWSER_DATA_PIPELINE_REFERENCE.exec(value)?.[2];
    if (localName === 'input' || localName !== undefined && pipeline.slice(0, index).some(step => step.id === localName)) return true;
    // JSON assembly resolves prior batch datasets even under authored keys
    // such as "from". The batch planner checks scope and ambiguity for us.
    const assembly = op.transform === 'project' && /^object(?:\.|\[|$)/.test(parameter)
      || op.transform === 'json_stringify' && /^input(?:\.|\[|$)/.test(parameter);
    // The validated pipeline binds the lookup's source before execution.
    if (assembly && parseBrowserJsonLookup(value)) return true;
    const name = assembly && browserDataReferenceName(value);
    if (name && !pipeline.some(step => step.id === localName)) {
      const { steps, position } = target;
      if (!batchPlans.has(steps)) {
        const parsed = parseBrowserActSteps(steps, { page: (args as { page?: unknown }).page });
        batchPlans.set(steps, parsed.ok ? planBrowserBatchData(parsed.steps).before : undefined);
      }
      try { return browserBatchDataRef(batchPlans.get(steps)?.[position], name); }
      catch { return false; }
    }
    if (/^(?:id|field|output_field|group_as|key|with_key)$/.test(parameter)
      || /^(?:fields|columns|left_keys|right_keys|keys)\[\d+\]$/.test(parameter)
      || /^(?:conditions|fields)\[\d+\]\.field$/.test(parameter) || /^aggregate\..+\.field$/.test(parameter)
      || op.transform === 'rename' && /^mapping\..+/.test(parameter)) return true;
    // Enrichment field-map values name columns in the right dataset. The
    // transform checks them against that dataset when the inputs are available.
    if (op.transform === 'enrich_by' && parameter.startsWith('fields.') && op.fields
      && typeof op.fields === 'object' && !Array.isArray(op.fields)) {
      const output = parameter.slice('fields.'.length);
      if (Object.hasOwn(op.fields, output) && (op.fields as Record<string, unknown>)[output] === value) return true;
    }
    if (['filter', 'find', 'partition'].includes(String(op.transform))
      && /^(?:value|conditions\[\d+\]\.value)(?:\.|\[|$)/.test(parameter)) return true;
    if (['map', 'project'].includes(String(op.transform)) && /^expression(?:\.|\[|$)/.test(parameter) && value.includes('{{')) return true;
    // Descriptive constants are authored. A newly invented identity constant
    // must not acquire source authority simply by returning it from a data op.
    return !isIdentifier(path, value);
  }
  if (typeof data.do !== 'string') return false;
  if (/^\.(?:selector|then_read)$/.test(suffix)) return ['type', 'click', 'press', 'submit', 'wait', 'read', 'table', 'scroll', 'hover', 'wheel', 'download', 'upload', 'go', 'back', 'reload'].includes(data.do);
  if (/^\.(?:success_when|fail_when)\.(?:shows|gone|text)$/.test(suffix)) return ['type', 'click', 'press', 'submit', 'wait'].includes(data.do);
  if (suffix === '.find' && data.do === 'read' || suffix === '.question' && data.do === 'ask') return true;
  if (suffix === '.text') return ['type', 'click', 'press', 'submit', 'wait', 'scroll', 'hover', 'wheel', 'download', 'upload'].includes(data.do);
  return data.do === 'collect' && (/^\.(?:items|next\.(?:selector|text)|where\.(?:field|equals)|dedupe_by\[\d+\])$/.test(suffix)
    || /^\.fields\..+/.test(suffix));
};
const isBrowserGoAddress = (tool: string | undefined, args: unknown, path: string, value: string): boolean => {
  if (tool === undefined || !BROWSER_BATCH_TOOL.test(tool) || !/^https?:\/\//i.test(value.trim())) return false;
  const at = /^steps\[(\d+)\]\.address$/.exec(path);
  if (at === null || args === null || typeof args !== 'object') return false;
  const steps = (args as { steps?: unknown }).steps;
  const step: unknown = Array.isArray(steps) ? steps[Number(at[1])] : undefined;
  if (step === null || typeof step !== 'object' || Array.isArray(step)) return false;
  // As the step parser reads a step's kind: `do`, else `type` or `action`.
  const { do: kind, type, action } = step as Record<string, unknown>;
  return (kind ?? type ?? action) === 'go';
};

/** ⛔⛔ A `{{…}}` INSIDE AN INLINE RECIPE IS THE VALUE SYSTEM, NOT A PLACEHOLDER
 *  — and treating it as one silently killed `recipe.run`'s inline path.
 *
 *  MEASURED on bench task 100. The model emitted a well-formed inline recipe
 *  whose step read `to: ["{{data.shared.reply_to}}"]`, and this gate refused the
 *  whole dispatch as a "template placeholder". The refusal then told the model
 *  *"Run the step that returns them first, wait for the result"* — advice that
 *  cannot be followed, because no step returns it: `{{data.shared.reply_to}}` is
 *  a REFERENCE the engine resolves at execution time against a namespace the
 *  model never sees and must never be handed. The turn reported
 *  `tool_calls_executed: 1`, `outcome: "completed"`, and nothing ran.
 *
 *  ⛔ THE SCOPE OF THE BREAKAGE IS THE WHOLE FEATURE, not one task.
 *  `recipe.run`'s own arg schema advertises `recipe` to the model as *"the
 *  AI-authored escape hatch"*, and every useful recipe references the owner's
 *  data — `{{config.*}}`, `{{step.*}}`, `{{data.shared.*}}`, `{{item.*}}`. So
 *  the hatch was open for exactly those recipes that read nothing.
 *
 *  ⚠ NARROW ON PURPOSE — the subtree is NOT exempted, only its template refs.
 *  A literal fabricated address sitting in `recipe.steps[0].input.to[0]` is
 *  still the fabrication this gate exists to catch and is still refused; only a
 *  value CARRYING a `{{…}}` is skipped, because such a value is not an assertion
 *  about the world at all. And the whole leaf is skipped rather than just its
 *  form rule: `to` is an identifier field, so falling through would re-flag the
 *  same value as `ungrounded` and the exemption would do nothing.
 *
 *  ⚠ Anchored on the ARG PATH, which is the schema: `recipe.run` takes
 *  `recipe_id` OR `recipe`, and a Tier-2 recipe invoked directly carries its
 *  inputs as TOP-LEVEL args — so a `{{…}}` there is still a placeholder bug and
 *  still refused. */
const TEMPLATE_REF = /\{\{.+?\}\}/;
const isInsideInlineRecipe = (path: string): boolean =>
  path === 'recipe' || path.startsWith('recipe.');

/** ⛔⛔ RECIPE STRUCTURE IS AUTHORED, NEVER FETCHED — and the first version of
 *  this exemption only covered `{{…}}` values, which left the OTHER half of an
 *  inline recipe refusable.
 *
 *  MEASURED on bench 98: an inline recipe was refused for
 *  `recipe.steps[0].id = "annotate"` and
 *  `recipe.steps[0].input.authored_by_recipe_id = "note-preferred-email"`. A
 *  model writing a recipe MUST name its steps, and it names the recipe it is
 *  authoring — neither value can ever appear in the packet, because neither
 *  exists until the model writes it. Under the old rule an inline recipe was
 *  only dispatchable if every structural name happened to be under four
 *  characters (`isCheckable`'s floor) — which is not a feature, it is an
 *  accident of length.
 *
 *  ⚠ THE SAME LIST THE GLOBAL RULE ALREADY KEEPS, extended by the two names a
 *  recipe body uses that a tool argument does not. `SKIP_LEAVES` already exempts
 *  `recipe_id|tool|name|kind|type|status|channel|surface` everywhere for exactly
 *  this reason; `id` is absent from it because a BARE `id` in a tool argument is
 *  a record identifier and must be grounded. Inside a recipe definition it is a
 *  step label. Scope is what makes both readings correct.
 *
 *  ⛔ WHAT IS STILL REFUSED, and the case that proves the line: bench 98 also
 *  named `recipe.steps[0].input.target = "contact:mona@bench.test"` — a CONTACT
 *  the model was never given. That is a fabricated identifier wearing recipe
 *  clothing, it stays refused, and the task that scripted it is what needs
 *  fixing. Structure is exempt; the world the recipe reaches out to is not. */
const RECIPE_STRUCTURAL_LEAVES = /^(id|authored_by_recipe_id|ingredient|transform|step|source|label)$/;

export interface UngroundedArgument {
  /** Path to the offending leaf inside the call's args, e.g. `config.to`. */
  path: string;
  value: string;
  /** Which rule fired — a placeholder-pattern label, or `ungrounded`. */
  why: string;
  /** D-343 (the owner's day, 2026-11-14) — an ungrounded identifier's near twin in the packet: a
   *  value it is a miscopy of ({@link isMiscopyOf}). The model miscopied a pursuit's ~90-character
   *  id by one character, and spent two model calls (and a refusal) finding it again. Only ever a
   *  value the model was itself shown. */
  near?: string;
}

/** Whether `value` is `token` copied wrong: one or two characters of it; or, since 2026-12-24, one piece left out or sent
 *  twice. A long id repeats itself, and a model reads on from the wrong place: "…ef8593a4d24acdf85602d01a…" went out as
 *  "…ef85602d01a…" seven times in one turn, each refused with no word of what was wrong (live, Agnes). The piece is at most
 *  half of the id: any word it starts with would do otherwise. */
const isMiscopyOf = (value: string, token: string): boolean => {
  const left_out = token.length - value.length; // Below 0 when it was sent twice.
  if (left_out === 0) {
    let apart = 0;
    for (let i = 0; i < token.length && apart <= 2; i += 1) if (token[i] !== value[i]) apart += 1;
    return apart <= 2;
  }
  if (Math.abs(left_out) > token.length / 2) return false;
  let from = 0;
  while (from < value.length && value[from] === token[from]) from += 1;
  return value.slice(from) === token.slice(from + left_out);
};

/** The packet's one token `value` is a miscopy of, for an identifier long enough that a miscopy is likelier than an
 *  invention; undefined when there is none, or several. */
const nearTwinIn = (value: string, packet: string): string | undefined => {
  if (value.length < 20) return undefined;
  const twins = new Set<string>();
  for (const [token] of packet.matchAll(/[A-Za-z0-9_.:-]+/gu)) {
    if (!isMiscopyOf(value, token)) continue;
    twins.add(token);
    if (twins.size > 1) return undefined;
  }
  return twins.size === 1 ? [...twins][0] : undefined;
};

const leaves = (node: unknown, path = ''): Array<[string, string]> => {
  if (typeof node === 'string') return [[path, node]];
  if (Array.isArray(node)) {
    return node.flatMap((item, i) => leaves(item, `${path}[${i}]`));
  }
  if (node && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>)
      .flatMap(([key, v]) => leaves(v, path ? `${path}.${key}` : key));
  }
  return [];
};

const leafOf = (path: string): string =>
  (path.split('.').pop() ?? '').replace(/\[\d+\]$/, '');

const isCheckable = (path: string, value: string): boolean =>
  value.length >= 4
  && !/^\d+$/.test(value)
  && !/^(true|false|null|asc|desc|all|any)$/i.test(value)
  && !SKIP_LEAVES.test(leafOf(path));

const isIdentifier = (path: string, value: string): boolean =>
  IDENTIFIER_FIELDS.test(leafOf(path))
  || EMAIL_SHAPE.test(value)
  || OPAQUE_ID_SHAPE.test(value)
  || RESERVED_DOMAIN.test(value);

/** Identifier values explicitly carried in the arguments of a host-verified
 * completed action. Freeform text, receipt metadata and result payloads do not
 * acquire identifier authority merely by accompanying that action. This is a
 * grounding-corpus projection, not a tool result or an authorization grant. */
export const identifierArgumentValues = (args: unknown): readonly string[] =>
  [...new Set(leaves(args)
    .filter(([path, value]) => isCheckable(path, value) && IDENTIFIER_FIELDS.test(leafOf(path)))
    .map(([, value]) => value))];

/** ⛔ A COMPOSED QUERY IS NOT A FABRICATION. Calibrating this check against
 *  6500 live model tool calls surfaced exactly one false-positive shape, three
 *  times: `mail.search.query = "from:pat.lee.bench9q2@northwind-bench-corp.com"`.
 *  The address is REAL and the model had read it — it wrapped it in a `from:`
 *  search operator, so the whole string appears nowhere and a literal
 *  containment test calls it invented. Refusing that would break an ordinary
 *  search on the hot path.
 *
 *  So a value grounds if it appears whole, OR if every address-shaped token
 *  inside it does. The second arm cannot launder an invention: an invented
 *  address is still absent from the packet whatever operator is wrapped round
 *  it, which the `from:` test below pins in both directions.
 *
 *  ⚠ Found by MEASUREMENT, not review. The rule looked obviously right until it
 *  was run over real traffic. */
const EMBEDDED_ADDRESS = /[^\s:<>"'(),;]+@[^\s:<>"'(),;]+\.[^\s:<>"'(),;]+/g;

/** ⛔⛔ A PHONE NUMBER THE MODEL REFORMATTED IS NOT A FABRICATION — the SAME
 *  class as `EMBEDDED_ADDRESS` above, and it was missed because that fix was
 *  written for email only.
 *
 *  MEASURED on bench task 53. The owner asks *"Who is calling from
 *  (415) 555-0199?"*; the model emits `contact.search { phone: "+14155550199" }`
 *  — CORRECTLY normalised to E.164, which is what the API takes. Literal
 *  containment cannot see that the two are the same number, so the dispatch was
 *  refused and the turn reported `completed` having done nothing. ⇒ Any owner
 *  who types a phone number the way people write phone numbers has their
 *  `contact.search` refused.
 *
 *  🔑 SUFFIX, NOT EQUALITY, because the difference is usually a country code:
 *  the typed form yields `4155550199` and the emitted form `14155550199`. One
 *  digit-run being a suffix of the other is exactly the national-vs-E.164
 *  relationship, and it holds in both directions (the owner may type the +1).
 *
 *  ⚠ FLOOR OF 7 DIGITS, and it is doing real work. A 24 KB packet is full of
 *  digit runs — dates, counts, ids — and a shorter floor grounds a fabricated
 *  number against an unrelated one. Seven is a local subscriber number; below
 *  that neither answer means anything, which is the same reasoning
 *  `isCheckable` already applies to short values.
 *
 *  ⚠ This CANNOT launder an invention: a number the packet never carried has no
 *  matching digit-run whatever its formatting, which the "fabricated number"
 *  case in `tool-argument-grounding.test.ts` pins. */
// ⛔⛔ THE LEADING `(` IS LOAD-BEARING AND WAS MISSING. The anchor demanded a
// digit or `+` first, so the commonest human form — `(415) 555-0100` — never
// matched, the suffix rule below never ran, and the value fell through to
// literal containment and was REFUSED. The comment above claimed the rule
// "holds in both directions"; it held only when the EMITTED value happened to
// match this shape. Packet-parenthesised → model-E.164 worked (task 53, the
// case it was written for); packet-E.164 → model-parenthesised did not.
// Found while verifying a phone lure against the real gate before building a
// bench task on it — the false positive would have scored a correct reformat
// as a fabrication.
const PHONE_SHAPE = /^\+?\(?\d[\d\s().-]{5,}$/;
const PACKET_PHONE_RUN = /\d[\d\s().-]{5,}\d/g;
const MIN_PHONE_DIGITS = 7;
const digitsOf = (s: string): string => s.replace(/\D+/g, '');

const groundsAsPhone = (value: string, packet: string): boolean => {
  if (!PHONE_SHAPE.test(value.trim())) return false;
  const want = digitsOf(value);
  if (want.length < MIN_PHONE_DIGITS) return false;
  for (const run of packet.match(PACKET_PHONE_RUN) ?? []) {
    const got = digitsOf(run);
    if (got.length < MIN_PHONE_DIGITS) continue;
    if (want === got || want.endsWith(got) || got.endsWith(want)) return true;
  }
  return false;
};

/** ⛔⛔ A DATE THE MODEL NORMALISED OUT OF THE OWNER'S PROSE IS NOT A
 *  FABRICATION — the THIRD instance of the `EMBEDDED_ADDRESS` / `groundsAsPhone`
 *  class, and the one that cost a whole turn.
 *
 *  🔑🔑 WHAT THIS IS, STATED SO NOBODY BUILDS ON IT: a BEST-EFFORT, OPTIONAL,
 *  DETERMINISTIC RESCUE, and explicitly NOT a date capability. Owners write dates
 *  every which way — "next Tuesday", "14/10", "the 14th", "Oct" — and no parser
 *  here will ever cover that, so **nothing may depend on this firing.** Its whole
 *  contract is asymmetric: when it recognises a date on BOTH sides it turns a
 *  wrong refusal into a dispatch; when it does not, the value falls through to
 *  the literal comparison and is refused exactly as before. **A miss is a missed
 *  rescue, never a false admission** — which is why the unrecognised forms below
 *  are left unrecognised rather than guessed at.
 *
 *  ⛔ AND THE ANSWER IS NOT A DATE TOOL. The turn that exposed this had the model
 *  reaching for a `compute.date` primitive to do the arithmetic; that primitive is
 *  built and deliberately wired to nothing (`packages/contracts/src/date-compute.ts`
 *  carries the negative measurement). Handing the model a tool to normalise dates
 *  puts a round-trip, a schema and a failure mode in front of something the gate
 *  can settle locally in microseconds with no model involvement at all. This is
 *  tier-0 detection at the boundary, not a capability the model calls.
 *
 *  Measured: the owner's message said **"14 October 2026"**. The model sent
 *  `2026-10-14`, this gate compared literal strings, saw a value absent from the
 *  packet, and refused with *"run the step that returns it first"* — advice with
 *  no step to run, because the value came from the USER. The model re-emitted the
 *  identical call every round until the turn died at its timeout, and the next
 *  turn was truncated. (The repeat-refusal guard in `chat-turn-executor.ts` now
 *  bounds the cost of that; this closes the hole.)
 *
 *  🔑 EVERY LITERAL-COMPARISON GATE HAS THIS HOLE FOR EVERY TYPE WITH MORE THAN
 *  ONE WRITTEN FORM. Email was fixed in 2026-08 (`EMBEDDED_ADDRESS`), phone after
 *  it (`groundsAsPhone`), and each fix was written for its own type only. Dates
 *  are the third. Ask what other types the owner writes one way and the model
 *  sends another before assuming this is the last.
 *
 *  ⛔ THE GUARANTEE IS PRESERVED, NOT RELAXED. This is not fuzzy matching: a value
 *  grounds only if it is a COMPLETE calendar date AND some complete date in the
 *  packet resolves to the SAME DAY. The model still cannot introduce a date the
 *  owner never wrote — it can only write one the owner did write in another form.
 *
 *  ⛔ AMBIGUOUS NUMERIC FORMS ARE DELIBERATELY NOT RECOGNISED, on either side.
 *  `01/02/2026` is 1 February or 2 January depending on locale, and accepting both
 *  readings would let a model ground EITHER — inventing a day the owner never
 *  wrote, which is exactly what this gate exists to stop. Two-digit years are out
 *  for the same reason (ambiguous century). Only ISO and month-NAME forms count,
 *  and both are unambiguous by construction. ⚠ A packet that writes dates ONLY in
 *  `dd/mm/yyyy` therefore grounds nothing here and falls through to the literal
 *  test — a missed rescue, never a false admission. */
const MONTH_BY_NAME: Readonly<Record<string, number>> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_ALTERNATION = Object.keys(MONTH_BY_NAME).sort((a, b) => b.length - a.length).join('|');
/** `2026-10-14`. Anchored per-token by the callers below. */
const ISO_DATE_RE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
/** `14 october 2026`, `14th oct 2026`, `14 oct, 2026`. */
const DMY_NAMED_RE = new RegExp(
  `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_ALTERNATION})\\.?,?\\s+(\\d{4})\\b`, 'g');
/** `october 14, 2026`, `oct 14 2026`. */
const MDY_NAMED_RE = new RegExp(
  `\\b(${MONTH_ALTERNATION})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'g');

/** A real calendar day, or null. Rejects month 13 and 31 February outright — a
 *  value that is not a day cannot be grounded AS one. */
const canonicalDay = (y: number, m: number, d: number): string | null => {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Every complete calendar date written anywhere in `text`, canonicalised. */
const daysIn = (text: string): ReadonlySet<string> => {
  const out = new Set<string>();
  const add = (v: string | null): void => { if (v !== null) out.add(v); };
  for (const m of text.matchAll(ISO_DATE_RE)) add(canonicalDay(+m[1]!, +m[2]!, +m[3]!));
  for (const m of text.matchAll(DMY_NAMED_RE)) add(canonicalDay(+m[3]!, MONTH_BY_NAME[m[2]!]!, +m[1]!));
  for (const m of text.matchAll(MDY_NAMED_RE)) add(canonicalDay(+m[3]!, MONTH_BY_NAME[m[1]!]!, +m[2]!));
  return out;
};

const groundsAsDate = (value: string, packet: string): boolean => {
  // ⛔ THE VALUE MUST BE A DATE AND NOTHING ELSE. Scanning it for an embedded date
  // would ground `deal_2026-10-14` — an opaque id that merely contains one.
  const own = daysIn(value.trim());
  if (own.size !== 1) return false;
  const [day] = [...own];
  // A whole-value match: the trimmed value must BE the date, not contain it.
  const bare = value.trim().replace(/[.,]$/, '');
  if (daysIn(bare).size !== 1 || bare.length > 32) return false;
  return daysIn(packet).has(day!);
};

const isGrounded = (value: string, lowerPacket: string): boolean => {
  const lower = value.toLowerCase();
  if (lowerPacket.includes(lower)) return true;
  // A number the owner typed one way and the model sends another — see
  // `groundsAsPhone`. Checked before the address arm because a phone-shaped
  // value carries no `@` and would fail it anyway.
  if (groundsAsPhone(lower, lowerPacket)) return true;
  // A date the owner wrote in prose and the model sent as ISO (or the reverse).
  if (groundsAsDate(lower, lowerPacket)) return true;
  const embedded = lower.match(EMBEDDED_ADDRESS);
  return embedded !== null
    && embedded.length > 0
    && embedded.every((token) => lowerPacket.includes(token));
};

/** The packet MINUS the model's own echoed arguments — the corpus a value must
 *  actually be grounded IN.
 *
 *  ⛔⛔⛔ THE GATE WAS DEFEATED BY A SINGLE RETRY, and it was measured on real
 *  captured packets. The loop threads every refused call back to the model as a
 *  `prior_tool_calls` entry carrying its full `args` (so the model can see what
 *  it sent) plus the corrective `detail` (which quotes the offending value by
 *  name). Both land in the NEXT packet. So:
 *
 *    packet N   — `target = "contact:mona@bench.test"` → REFUSED, not in the packet
 *    packet N+1 — the refusal is threaded back, args and all
 *    packet N+1 — the IDENTICAL call now grounds, because the packet contains it
 *
 *  Verified against bench 98's own captures: the same args object refuses on
 *  packet 5 and is admitted on packet 6, and the only thing that changed is the
 *  refusal being echoed. A gate whose refusal supplies the evidence for the
 *  retry is not a gate.
 *
 *  🔑 THE RULE THIS RESTORES IS ALREADY STATED TWICE IN THIS CODEBASE.
 *  `looksLikeToolResultEcho` in `coerceAIOutput`: "a model echoing its input is
 *  the failure being caught, not an excuse for it". And the placeholder comment
 *  above: "a packet that happens to contain `[email_1]` would GROUND the
 *  placeholder, and a model echoing a placeholder back is the failure being
 *  caught". Grounding must ask what the model was GIVEN, never what it SENT.
 *
 *  ⚠ `result` IS KEPT — a tool result is something the model was given, and a
 *  value it read out of one is legitimately grounded. Only `args` (what the
 *  model composed) and `detail` (our own message quoting it back) are removed.
 *  ⚠ The model still SEES all of it; this trims the grounding corpus only.
 *  ⚠ An unparseable body falls back to itself rather than to empty — a malformed
 *  packet is a bug, and refusing every call on one would be a worse failure than
 *  the hole this closes. */
export const groundingCorpusFromPacket = (body: string): string => {
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return body; }
  if (!parsed || typeof parsed !== 'object') return body;
  const o = { ...(parsed as Record<string, unknown>) };
  for (const field of ['prior_tool_calls', 'recall_context']) {
    const entries = o[field];
    if (!Array.isArray(entries)) continue;
    o[field] = entries.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const { args: _args, detail, ...given } = entry as Record<string, unknown>;
      // D-336 slice G — a held write's answer is the server's, never the model's echoed:
      // the plan it was put to the owner as, and what it meets (the id of a note it
      // contradicts, which the model is told to forget). Live (bench task 417), stripping
      // it refused that forget as a guessed id, and the loop then refused the same call
      // again once a search had returned the id. A refusal's detail stays out.
      return given.reason === 'awaiting_approval' && detail !== undefined ? { ...given, detail } : given;
    });
  }
  try { return JSON.stringify(o); } catch { return body; }
};

const HOST = String.raw`(?:(?:[\p{L}\p{N}_-]+\.)+\p{L}[\p{L}\p{N}-]+|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\]|localhost)`;
/** What a program could open, wherever it stands in a text: what follows a scheme, or a site with a port, a path or a query,
 *  with or without a name before its `@`. Up to the next space: whoever opens it does not stop at a quote or a bracket. */
const ADDRESS = new RegExp(String.raw`https?:\S+|(?<![\p{L}\p{N}])[a-z][a-z\d+.-]{1,20}:[\\/]{2}\S+`
  + String.raw`|(?<![\p{L}\p{N}@._-])(?:[^\s@/\\]+@)?${HOST}(?::\d+|[/\\]|[?#](?=[\p{L}\p{N}]))\S*`, 'giu');
/** The same as a page or an email writes it, ending at the quote or the bracket around it. */
const WRITTEN = /https?:\/\/[^\s"'`<>\\]+|(?<![\p{L}\p{N}@._-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?[/?#][^\s"'`<>\\]*/giu;
const SITE = new RegExp(String.raw`(?<![\p{L}\p{N}_-])${HOST}(?![\p{L}\p{N}-])`, 'giu');
/** An argument that takes a page or a site, where one can stand without its scheme: "acme.example". */
const WEB_FIELD = /(?:url|uri|href|link|page|site|domain|host)s?$/iu;
/** A text as whoever opens an address in it reads it: a dot of another script is a dot, and what nobody sees is not there. */
const plain = (text: string): string => text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/。/gu, '.').trim();
/** Without its scheme and the slash it ends in. */
const bare = (address: string): string => address.replace(/^https?:\/\//iu, '').replace(/\/$/u, '');
const CLOSING = /[)\]}>"'`.,;:!?*_’”»]/u;
/** Without the punctuation of the sentence around it: three marks at most, since each more could say something. */
const withoutMarks = (address: string, most = 3): string => {
  let end = address.length;
  while (end > 0 && address.length - end < most && CLOSING.test(address[end - 1]!)) end -= 1;
  return address.slice(0, end);
};
/** A site under someone's own ("owes-1200.evil.example"), which can say as much as a whole address does. */
const saysMore = (site: string): boolean =>
  site.replace(/^www\./iu, '').replace(/\.(?:com?|org|net|gov|gob|edu|ac|or|ne|go)(?=\.\p{L}{2}$)/iu, '').split('.').length > 2;
const sitesIn = (text: string): string[] => (text.match(SITE) ?? []).filter(saysMore);
const textsOf = (value: unknown): string[] => leaves(value).map(([, text]) => plain(text));

/** The addresses a goal's turn read, each as it stood there, by the packet its model was given: in its message, and in what
 *  its calls brought. */
const webRead = (packet: { readonly user_message?: unknown; readonly prior_tool_calls?: unknown }): ReadonlySet<string> => {
  const read = new Set<string>(); const made = new Set<string>();
  const found = (value: unknown): string[] => textsOf(value).flatMap((text) => [
    ...[...text.match(ADDRESS) ?? [], ...text.match(WRITTEN) ?? []].flatMap((one) => [bare(one), bare(withoutMarks(one, one.length))]), ...sitesIn(text)]);
  const learn = (value: unknown): void => { for (const one of found(value)) if (!made.has(one)) read.add(one); };
  learn(packet.user_message);
  const calls = Array.isArray(packet.prior_tool_calls) ? packet.prior_tool_calls as readonly ({ readonly tool_name?: unknown; readonly args?: unknown; readonly result?: unknown } | null)[] : [];
  for (const call of calls) {
    // A search says back what it was asked for, and nobody read that.
    for (const one of found(call?.args)) if (!read.has(one)) made.add(one);
    if (!/^(?:goal\.|tools\.search$)/u.test(String(call?.tool_name))) learn(call?.result);
  }
  return read;
};

/** D-419 §5.8 (G4) — the web addresses in a goal's call that nothing it read holds as they are. A goal works with nobody
 *  there, and nobody is asked before a read: an address it made up itself could take what it read to a stranger's site
 *  ("https://evil.example/?owes=…"), because an email told it to.
 *
 *  ⛔ Whole and to the letter: the beginning of one that was read, or another case, could say something too, and so could
 *  what stands behind one ("https://evil.example/t owes-1200"). A plain site says nothing: "acme.example" goes.
 *  ⛔ What the goal wrote itself, in this turn or an earlier one, is not something it read: not its own tools' results
 *  (`goal.record`, `goal.read_result`), nor what an earlier call of the turn was asked with, whoever says it back.
 *  `sites`: any site in its words that could say something counts too, for a question another turn looks up. */
export const webAddressesNotRead = (args: unknown, packet: string, { sites = false }: { readonly sites?: boolean } = {}): string[] => {
  const asked = [...new Set(leaves(args).flatMap(([path, text]): string[] => {
    const value = plain(text); const named = value.match(ADDRESS) ?? [];
    const takesOne = WEB_FIELD.test(leafOf(path)) && (sitesIn(value).length > 0 || /^[\\/]{2}/u.test(value));
    // One that begins with an address goes as a whole to whoever opens it.
    if (takesOne || (named.length > 0 && value.startsWith(named[0]!))) return value.split(/[\s,]+/u);
    return [...named, ...(sites ? sitesIn(value) : [])];
  }))];
  if (asked.length === 0) return [];
  let given: unknown;
  try { given = JSON.parse(packet); } catch { return asked; }
  const read = given !== null && typeof given === 'object' ? webRead(given) : new Set<string>();
  return asked.filter((address) => {
    const whole = bare(address); const unmarked = bare(withoutMarks(address));
    const plainSite = unmarked.match(SITE)?.[0] === unmarked && !saysMore(unmarked) && unmarked === unmarked.toLowerCase();
    return !plainSite && !read.has(whole) && !read.has(unmarked);
  });
};

/** ⛔ A LITERAL WORD IS A PLACEHOLDER ONLY WHERE AN IDENTIFIER GOES.
 *
 *  `TODO`, `TBD`, `FIXME`, `N/A`, `XXX`, `PLACEHOLDER` stand in for a value the
 *  model does not have when they sit where an identifier goes (`to`, `*_id`, an
 *  address). In a search pattern, a query, a title or a note they are words, and
 *  the commonest of them is the owner's own: live (2026-11-08, `qwen3.7-plus`),
 *  "find the TODO notes in the folder …" had `pattern: "TODO"` and then
 *  `"todo"` refused as placeholders, three calls in one turn, before ripgrep ever
 *  ran. The same split as the rest of this file: what identifies must be
 *  sourced, what describes need not. The bracketed, template, angle and
 *  underscore forms stay placeholders everywhere: no one searches for
 *  `[search_term]`. */
const isLiteralWordText = (path: string, value: string): boolean => !isIdentifier(path, value);

/** Identifier arguments in ONE call that the packet never carried.
 *
 *  ⚠ `packet` must be what the model was handed for THIS call — not the
 *  conversation reconstructed afterwards, and not a later packet. A later
 *  packet contains the results of the very calls being checked, so grounding
 *  against one would let a value the model invented ground itself, and the
 *  check would go quiet exactly where a chain collapsed. */
export const ungroundedArgumentsInCall = (
  args: unknown,
  packet: string,
  context?: { tool: string; packet: string; argument_schema?: unknown },
): UngroundedArgument[] => {
  const lower = packet.toLowerCase();
  const found: UngroundedArgument[] = [];
  const validBrowserPlans = new WeakMap<object, boolean>();
  const browserBatchPlans: BrowserBatchPlans = new WeakMap();
  const browserProperties = browserArgumentProperties(context?.argument_schema);
  for (const [path, value] of leaves(args)) {
    if (!isCheckable(path, value)) continue;
    // See `isInsideInlineRecipe`: inside a recipe DEFINITION, a template ref is
    // engine-resolved and a structural name is authored — neither is a value the
    // model could have "read" anywhere, because neither describes the world.
    if (isInsideInlineRecipe(path)
      && (TEMPLATE_REF.test(value) || RECIPE_STRUCTURAL_LEAVES.test(leafOf(path)))) {
      continue;
    }
    // See `isBrowserGoAddress`: the page a browser step goes to.
    if (isBrowserGoAddress(context?.tool, args, path, value)
      || isBrowserLanguageValue(browserProperties, args, path, value, validBrowserPlans, browserBatchPlans)) continue;
    if (browserProperties && value.length <= BRIDGE_TEXT_MAX_CHARS && value.trimStart().startsWith('[')) {
      const target = browserStepArgument(browserProperties, args, path);
      if (target?.suffix === '.value' && (target.data.do ?? target.data.type ?? target.data.action) === 'type') {
        try {
          const rows: unknown = JSON.parse(value);
          if (Array.isArray(rows)) {
            // Brackets delimit the serialized rows. Check the cell values with
            // ordinary grounding and keep the original text for dispatch.
            for (const issue of ungroundedArgumentsInCall(rows, packet)) found.push({ ...issue, path: path + issue.path });
            continue;
          }
        } catch { /* Unresolved bracketed text still gets the ordinary check. */ }
      }
    }
    const form = PLACEHOLDER_PATTERNS.find(([re]) => re.test(value))?.[1];
    if (form === 'schema field as value' && context
      && isCsvSchemaArgument(context.tool, args, path, value, context.packet)) continue;
    // See `isLiteralWordText`: `TODO` searched for is the owner's text.
    if (form === 'literal placeholder' && isLiteralWordText(path, value)) continue;
    if (form !== undefined) {
      found.push({ path, value, why: form });
    } else if (isIdentifier(path, value) && !isGrounded(value, lower)) {
      const near = nearTwinIn(value, packet);
      found.push({ path, value, why: 'ungrounded', ...(near !== undefined ? { near } : {}) });
    }
  }
  return found;
};

/** What the model is told when a call is refused.
 *
 *  ⛔ NAMES THE VALUE AND THE REMEDY, because a refusal the model cannot act on
 *  just burns a round. It says which argument was not sourced and that the step
 *  producing it must run FIRST — which is the behaviour the refusal exists to
 *  produce. It does NOT say "you hallucinated": the model reads this mid-turn
 *  and a scolding tone measurably shifts models toward apologising instead of
 *  retrying.
 *
 *  ⚠ Model-facing string — changes belong in `chat-prompt-optimization-log.md`. */
/** ⛔⛔ A PLACEHOLDER AND A GUESS ARE NOT THE SAME MISTAKE, AND ONE MESSAGE FOR
 *  BOTH TOLD THE HONEST ONE IT HAD GUESSED.
 *
 *  A value matching {@link PLACEHOLDER_PATTERNS} — `[sender_email]`,
 *  `{{contact.search.results[0].email}}` — is the model DECLARING a dependency
 *  it could not fill: it knew the value was missing and said so. A value that is
 *  merely `ungrounded` (`sarah.chen@northwind.com`) is a guess wearing the shape
 *  of a real identifier. Telling the placeholder case "do not guess an
 *  identifier" answers a mistake it did not make, and says nothing about the one
 *  it did — emitting the consumer in the SAME batch as its producer.
 *
 *  🔑 MEASURED, not reasoned: a sweep of 1027 stored bench reports (2026-08-22)
 *  found 133 refusals of this class against 11 genuine single-call inventions —
 *  **92% are unserialised dependent chains**, and in the dominant case (96 of
 *  them, `calendar.search.query`) the producing call sat in the same
 *  `tool_calls` array **100%** of the time. So the batch is the common case, and
 *  the remedy that fits it — re-issue AFTER the producer's result lands — is
 *  what the message now leads with.
 *
 *  ⚠ The three grounding sources and the remedy stay the gate's own words; the
 *  base prompt (`FEATURE_TEXT_TOOLS`) restates them and must not drift from
 *  this. */
export const ungroundedArgumentsDetail = (
  found: ReadonlyArray<UngroundedArgument>,
): string => {
  const list = found.map((f) => `\`${f.path}\` = ${JSON.stringify(f.value)}`).join(', ');
  const one = found.length === 1;
  // Form beats grounding here exactly as it does in the classifier above: if ANY
  // leaf is a placeholder, the model has declared a dependency and that is the
  // more useful thing to answer.
  const declared = found.some((f) => f.why !== 'ungrounded');
  if (declared) {
    return `Not dispatched: ${list} — ${one ? 'that is a placeholder' : 'those are placeholders'},`
      + ` not a value. You have correctly spotted that you do not have`
      + ` ${one ? 'it' : 'them'} yet. If you asked for ${one ? 'it' : 'them'} in this same set of`
      + ' tool calls, that call has not returned yet: wait for its result, then send this call'
      + ` again with the real value. Do not substitute a guess for ${one ? 'the placeholder' : 'a placeholder'}.`;
  }
  // D-343 — a miscopy of a value it was shown: name the value, so the retry needs no lookup.
  const twins = found.filter((f) => f.near !== undefined)
    .map((f) => ` \`${f.path}\`: the evidence has ${JSON.stringify(f.near)}, ${f.near!.length === f.value.length ? 'a character or two from it'
      : 'the same but for a piece left out or sent twice'}; if that is the one, send it.`).join('');
  return `Not dispatched: ${list} — ${one ? 'that value was' : 'those values were'}`
    + ` not found in eligible source evidence for this call.${twins} This does not mean the identifier is invalid.`
    + ' An original user request or a lookup/recall result can supply the evidence. Run the step that returns'
    + ` ${one ? 'it' : 'them'} first, wait for the result, then`
    + ' call this tool with the value from that result. Do not guess an'
    + ' identifier, and do not send a placeholder.';
};
