/** Phase 3: Contract validation (inner shapes + AI function inputs).
 *
 *  Walks every step and validates the INNER SHAPE of complex params
 *  that phase 1's TRANSFORM_SCHEMAS can't express:
 *   - `to_checklist.items[]`: label required, detail_* hints
 *   - `to_summary.fields[]`: label + value required
 *   - `to_table.columns[]`: field required, label recommended
 *   - `switch.cases`: non-empty object, default recommended
 *   - `any`/`all`: at least one of values|conditions
 *   - `merge`: at least one of source|sources
 *
 *  Also validates that AI function ingredients have all the `llm.*`
 *  inputs their contract requires (ai-classify needs llm.categories,
 *  etc.), and that every read of a contracted AI step's result names a
 *  field its function returns.
 */

import {
  AI_RESULT_FIELDS,
  isBatchCapableAISlug,
  isEntityFieldPrivacy,
  recipeOutputSections,
  stripCorePrefix,
  typedKernelArguments,
} from '@recued/contracts';
import { stepDispatch } from '../step-dispatch.js';
import { AI_FUNCTION_REQUIRED_INPUTS, KERNEL_REQUIRED_INPUTS } from './constants.js';
import { REF_PATTERN, validateConditionField, type AddFn } from './helpers.js';

const ACTION_VARIANTS = new Set(['primary', 'secondary', 'danger']);
// D-320 phase 3 — `connections` too: the server sets it, and deletes a caller's. So it does with `import` (D-437).
const ACTION_CONTEXT_RESERVED_KEYS = new Set(['event', 'server', 'recipe', 'tabs', 'caller', 'connections', 'import']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const validateContracts = (r: Record<string, unknown>, add: AddFn): void => {
  // ⛔ Input contracts hold for EVERY step list. They ran on `steps` only, so a trigger
  // or prefetch step missing a required input was never checked: four shipped smoke
  // recipes listed enrichments with no `topic`, refused on every run, and nothing said so.
  for (const list of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    const listed = Array.isArray(r[list]) ? (r[list] as Array<Record<string, unknown>>) : [];
    listed.forEach((s, i) => {
      if (s !== null && typeof s === 'object') validateInputContracts(s, list, `${list}[${i}]`, add);
    });
  }

  const steps = Array.isArray(r.steps)
    ? (r.steps as Array<Record<string, unknown>>)
    : [];

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const path = `steps[${i}]`;

    // Transform-step inner shapes
    if (typeof s.transform === 'string') {
      switch (s.transform) {
        case 'to_checklist':
          validateChecklistItems(s.items, `${path}.items`, add);
          break;
        case 'to_summary':
          validateSummaryFields(s.fields, `${path}.fields`, add);
          break;
        case 'to_table':
          validateTableColumns(s.columns, `${path}.columns`, add);
          break;
        case 'switch':
          validateSwitchShape(s, path, add);
          break;
        case 'any':
        case 'all':
          validateAnyAllShape(s, path, add);
          break;
        case 'merge':
          validateMergeShape(s, path, add);
          break;
      }
    }

    // § 234.4p.16c — the `connection` direct-adapter hatch is a HOST
    // primitive (run-less, kind-pinned, tool-pinned — three D-234
    // peer-exchange call sites) and recipes may not bind it. The
    // ENFORCEMENT is at dispatch (`packages/ingredients/src/connection.ts`,
    // keyed on `stepMeta` presence); this rule exists so the honest
    // literal case fails at AUTHORING with a message naming the
    // alternative, rather than at run.
    //
    // ⛔ IT IS DELIBERATELY NOT THE ONLY FENCE, and cannot be: a
    // templated `ingredient: '{{config.slug}}'` is not knowable here,
    // and inline `recipe.run` payloads never pass through this
    // validator at all. Anything that reads this rule as the control
    // will under-fence — the manifest already shipped that mistake as
    // "Kitchen blocks recipes from binding this", which was never true.
    if (typeof s.ingredient === 'string'
      && stripCorePrefix(s.ingredient) === 'connection') {
      add('error', 'connection_direct_not_recipe_bindable', `${path}.ingredient`,
        `'${s.ingredient}' is a host dispatch primitive, not a recipe ingredient. `
        + 'Use the operation the pack declares for this connection — enrolling an MCP '
        + 'connection generates one op per tool, each with its own risk tier and approval.');
    }
  }

  validateAiResultReads(r, add);
};

/** The fields a contracted AI function's result carries, by bare slug. The
 *  parser builds each result from exactly these (`packages/llm/src/parse.ts`)
 *  and drops anything else the model wrote. `ai-extract` (its fields are the
 *  call's own `llm.fields`) and `ai-compare` have no entry, so reads of them are
 *  not checked; nor has `ai-prompt`, whose answer is text unless it asks for JSON. */
const aiResultFields = (slug: string): readonly string[] | undefined =>
  (AI_RESULT_FIELDS as Readonly<Record<string, readonly string[] | undefined>>)[slug];

const STEP_FIELD_REF = /\{\{\s*step\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]+)[^}]*\}\}/g;
const STEP_FIELD_SOURCE = /^\s*step\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]+)/;

/** Every string in the recipe, with the validator's path to it
 *  (`steps[3].fields[1].value`, `steps[0].args['llm.data']`). */
const walkStrings = (
  value: unknown,
  path: string,
  visit: (path: string, text: string) => void,
): void => {
  if (typeof value === 'string') {
    visit(path, value);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => walkStrings(item, `${path}[${i}]`, visit));
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      const childPath = !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${path}['${key}']`
        : path === '' ? key : `${path}.${key}`;
      walkStrings(child, childPath, visit);
    }
  }
};

/** Flag a read of a field a contracted AI step never returns.
 *
 *  The step's stored result IS the parsed contract object: `executeLLM` returns
 *  it and the dispatcher passes it through unchanged. So `{{step.scoring.confidence}}`
 *  on an `ai-score` step, or an output section sourcing `step.summary.result` as
 *  though the result were wrapped the way a catalog op's is, resolves to nothing
 *  on every run. 32 shipped recipes did one or the other: two stored a constant
 *  0.6 fallback as each deal's confidence, and thirty briefs showed an empty block
 *  or row where the AI's summary belonged.
 *
 *  Both read forms are checked: a `{{step.<id>.<field>…}}` template anywhere but
 *  `metadata.readme` (prose, see `validateReferences`), and an output section's
 *  `source`, which the engine resolves as the same template. Only the segment
 *  after the step id is checked — deeper segments walk the field's own value
 *  (`breakdown.0.criterion`).
 *
 *  `ai-prompt` answers in plain text unless `llm.output_format` is `"json"`, so any
 *  part read from it is empty as well. ⛔ The format is one of two words: "JSON",
 *  "JSON array of findings" or "plain text" was read as neither, silently. Six shipped
 *  compliance checks asked that way, and each reported that nothing was found.
 *
 *  Skipped where the stored result is not the contract object: batch mode
 *  (`llm.id_field` is the switch, and `llm.data` is usually a ref here, so the
 *  runtime's array check can't be made), `foreach` (per-iteration envelopes), and
 *  a step-level `output` mapping (the author reshaped it).
 *
 *  ⛔ 'warn', NOT 'error', for the reason on `validateKernelRequiredInputs`: an
 *  error would stop installed recipes that run today. `recipe-corpus-validity.test.ts`
 *  holds shipped recipes at zero. */
const validateAiResultReads = (r: Record<string, unknown>, add: AddFn): void => {
  const aiSteps = new Map<string, { slug: string; fields: readonly string[] }>();
  for (const list of ['prefetch_steps', 'steps'] as const) {
    const listed = Array.isArray(r[list]) ? (r[list] as unknown[]) : [];
    for (const [i, s] of listed.entries()) {
      if (!isRecord(s) || typeof s.id !== 'string') continue;
      const slug = stepSlug(s);
      const bag = isRecord(s.args) ? s.args : isRecord(s.input) ? s.input : {};
      const format = slug === 'ai-prompt' ? bag['llm.output_format'] : undefined;
      // One given by a reference is known only when it runs.
      const given = typeof format === 'string' && format.includes('{{');
      if (format !== undefined && !given && format !== 'json' && format !== 'text') {
        add('warn', 'ai_output_format_unknown', `${list}[${i}].${isRecord(s.args) ? 'args' : 'input'}['llm.output_format']`,
          `"llm.output_format" is "json" or "text". ${JSON.stringify(format)} is neither, so the step answers in plain text and its AI `
          + 'is not told of it. For parts to read, write "json" and describe them in the prompt, a list inside an object '
          + '({"items": [...]}). For a text, leave it out and say in the prompt how it should look.');
      }
      const fields = slug === 'ai-prompt' && !given && format !== 'json' ? [] : slug === undefined ? undefined : aiResultFields(slug);
      if (slug === undefined || fields === undefined) continue;
      const batch = typeof bag['llm.id_field'] === 'string' && bag['llm.id_field'] !== '';
      if (batch || s.foreach !== undefined || s.output !== undefined) continue;
      aiSteps.set(s.id, { slug, fields });
    }
  }
  if (aiSteps.size === 0) return;

  const check = (path: string, read: string, stepId: string, field: string): void => {
    const step = aiSteps.get(stepId);
    if (step === undefined || step.fields.includes(field)) return;
    if (step.fields.length === 0) {
      if (field === 'length') return;
      add('warn', 'ai_result_field_unknown', path,
        `${read} reads "${field}" from a step that answers in plain text, so it is empty on every run. `
        + 'Give the step "llm.output_format": "json" and describe the parts in its prompt.');
      return;
    }
    add('warn', 'ai_result_field_unknown', path,
      `${read} reads "${field}", which ${step.slug} never returns, so it is empty on every run. `
      + `The step's result has only: ${step.fields.join(', ')}`
      + (field === 'result' ? ' — it is not wrapped in "result" the way a catalog operation\'s result is.' : '.'));
  };

  walkStrings(r, '', (path, text) => {
    if (path === 'metadata.readme') return;
    for (const m of text.matchAll(STEP_FIELD_REF)) check(path, m[0], String(m[1]), String(m[2]));
  });

  const output = isRecord(r.output) ? r.output : {};
  const sectionsKey = Array.isArray(output.render) ? 'render' : 'sidebar';
  recipeOutputSections(r as Parameters<typeof recipeOutputSections>[0]).forEach((section, i) => {
    const source = isRecord(section) ? section.source : undefined;
    const m = typeof source === 'string' ? STEP_FIELD_SOURCE.exec(source) : null;
    if (m !== null) check(`output.${sectionsKey}[${i}].source`, String(source), String(m[1]), String(m[2]));
  });
};

/** The ingredient a step dispatches to, with any `core-` alias stripped:
 *  `ingredient: 'core-ai-summarize'` and `op: 'core.ai.summarize'` both give
 *  `ai-summarize`. ⛔ The op branch used to skip the strip, so every op backed by a
 *  `core-*` slug (`core.notification.send` → `core-notification-send`) missed both
 *  tables, and the AI rule never looked at op steps at all: 16 shipped summaries
 *  passed `input` for `llm.data` and failed on every run. */
const stepSlug = (s: Record<string, unknown>): string | undefined => stepDispatch(s)?.slug;

/** Required inputs, for an `ingredient` step and an `op` step alike (an op step's
 *  `args` ARE the backing ingredient's `input`).
 *
 *  ⛔ WHAT THIS COVERAGE NEWLY REACHES WARNS; IT DOES NOT ERROR. Every server run
 *  parses its recipe strictly (`execute-handler.ts`, `strict: true`), so an error
 *  here would stop an installed recipe that runs today, even one whose broken
 *  step is never reached: the kernel rule's reason, below. Only the AI check on
 *  an `ingredient` step in `steps` was an error before, and it stays one. What
 *  keeps SHIPPED recipes at zero findings of either severity is
 *  `recipe-corpus-validity.test.ts`, not the severity. */
const validateInputContracts = (
  s: Record<string, unknown>,
  list: 'trigger_steps' | 'prefetch_steps' | 'steps',
  path: string,
  add: AddFn,
): void => {
  const slug = stepSlug(s);
  if (slug === undefined) return;
  if (AI_FUNCTION_REQUIRED_INPUTS[slug]) {
    const checkedBefore = list === 'steps' && typeof s.ingredient === 'string';
    validateAiFunctionInputs(s, slug, path, checkedBefore ? 'error' : 'warn', add);
  }
  validateKernelRequiredInputs(s, slug, path, add);
};

/** Validate to_checklist.items[] — each item is a user-visible row in the
 *  sidebar, so malformed items render broken UI. */
/** Every key a checklist row is read by (`to_checklist`, and the engine that hands
 *  it the row). Any other key does nothing, and nothing said so: `warn` /
 *  `detail_warn` (a fourth state an R&D fixer invented, 2026-04-12), output-shaped
 *  `status` / `detail`, and a per-row `skip_when` all shipped and were ignored. A
 *  warning, not an error: an error would refuse a user's own recipe with a stray
 *  key on the next server update. */
export const CHECKLIST_ITEM_KEYS: ReadonlySet<string> = new Set([
  'label', 'issue', 'detail_ok', 'detail_issue', 'detail_null', 'action', 'actions',
]);

/** What an author who wrote the key most likely meant. */
const CHECKLIST_KEY_HINTS: Readonly<Record<string, string>> = {
  detail: 'the row\'s text is detail_ok, detail_issue or detail_null',
  status: 'a row\'s status comes from its `issue` condition',
  warn: 'a row is ok, an issue, or unknown (detail_null); there is no warn state',
  detail_warn: 'a row is ok, an issue, or unknown (detail_null); there is no warn state',
  skip_when: 'a row cannot skip itself; gate the whole step, or split it',
};

const validateChecklistItems = (
  items: unknown,
  path: string,
  add: AddFn,
): void => {
  if (items === undefined) return; // missing items → phase 1 `transform_missing_param`
  if (!Array.isArray(items)) {
    add('error', 'checklist_items_shape', path,
      'to_checklist.items must be an array');
    return;
  }
  if (items.length === 0) {
    add('warn', 'checklist_items_empty', path,
      'to_checklist.items is empty — no rows will render');
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemPath = `${path}[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      add('error', 'checklist_item_shape', itemPath,
        'checklist item must be an object');
      continue;
    }
    const it = item as Record<string, unknown>;
    for (const key of Object.keys(it)) {
      if (CHECKLIST_ITEM_KEYS.has(key)) continue;
      const hint = Object.prototype.hasOwnProperty.call(CHECKLIST_KEY_HINTS, key) ? CHECKLIST_KEY_HINTS[key] : undefined;
      add('warn', 'checklist_item_unknown_key', `${itemPath}.${key}`,
        `checklist item key \`${key}\` is not read and does nothing${hint === undefined ? '' : ` (${hint})`}. `
          + `A row reads ${[...CHECKLIST_ITEM_KEYS].join(', ')}.`);
    }
    if (typeof it.label !== 'string' || !it.label) {
      add('error', 'checklist_item_label_required', `${itemPath}.label`,
        'checklist item requires a label string');
    }
    // `issue` is the condition that flips the row to ❌. Missing = the row is
    // information: ✅ with detail_ok, or unknown with detail_null when a value
    // detail_ok shows is missing.
    if (it.issue === undefined) {
      add('info', 'checklist_item_no_issue', `${itemPath}.issue`,
        'checklist item has no `issue` condition — the row shows detail_ok, or detail_null when a value it shows is missing');
    } else {
      validateConditionField(it.issue, `${itemPath}.issue`, add);
    }
    // Display text fields — all optional but missing all three is a usability smell.
    const hasAnyDetail = [it.detail_ok, it.detail_issue, it.detail_null]
      .some((d) => typeof d === 'string' && d.length > 0);
    if (!hasAnyDetail) {
      add('info', 'checklist_item_no_detail', itemPath,
        'checklist item has no detail_ok / detail_issue / detail_null — row will have no explanatory text');
    }
    // Type-check the detail fields if present
    for (const key of ['detail_ok', 'detail_issue', 'detail_null'] as const) {
      if (it[key] !== undefined && typeof it[key] !== 'string') {
        add('error', `checklist_item_${key}_shape`, `${itemPath}.${key}`,
          `${key} must be a string if present`);
      }
    }
    if (it.action !== undefined) {
      validateRecipeOutputAction(it.action, `${itemPath}.action`, add);
    }
    if (it.actions !== undefined) {
      if (!Array.isArray(it.actions)) {
        add('error', 'checklist_item_actions_shape', `${itemPath}.actions`,
          'checklist item actions must be an array of recipe output actions');
      } else {
        for (let a = 0; a < it.actions.length; a++) {
          validateRecipeOutputAction(it.actions[a], `${itemPath}.actions[${a}]`, add);
        }
      }
    }
  }
  // Duplicate labels → user confusion
  const labelCounts = new Map<string, number>();
  for (const item of items) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const label = (item as Record<string, unknown>).label;
      if (typeof label === 'string' && label) {
        labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
      }
    }
  }
  for (const [label, count] of labelCounts) {
    if (count > 1) {
      add('warn', 'checklist_item_duplicate_label', path,
        `checklist has ${count} items with label "${label}" — labels should be unique`);
    }
  }
};

/** Validate to_summary.fields[] — each field renders one row of the summary. */
const validateSummaryFields = (
  fields: unknown,
  path: string,
  add: AddFn,
): void => {
  if (fields === undefined) return;
  if (!Array.isArray(fields)) {
    add('error', 'summary_fields_shape', path, 'to_summary.fields must be an array');
    return;
  }
  if (fields.length === 0) {
    add('warn', 'summary_fields_empty', path,
      'to_summary.fields is empty — no rows will render');
    return;
  }
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const fPath = `${path}[${i}]`;
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      add('error', 'summary_field_shape', fPath, 'summary field must be an object');
      continue;
    }
    const fr = f as Record<string, unknown>;
    if (typeof fr.label !== 'string' || !fr.label) {
      add('error', 'summary_field_label_required', `${fPath}.label`,
        'summary field requires a label string');
    }
    if (fr.value === undefined) {
      add('error', 'summary_field_value_required', `${fPath}.value`,
        'summary field requires a value (reference or literal)');
    }
  }
};

/** Validate to_table.columns[] — each column is a header + data accessor. */
const validateTableColumns = (
  columns: unknown,
  path: string,
  add: AddFn,
): void => {
  if (columns === undefined) return;
  if (!Array.isArray(columns)) {
    add('error', 'table_columns_shape', path, 'to_table.columns must be an array');
    return;
  }
  if (columns.length === 0) {
    add('warn', 'table_columns_empty', path,
      'to_table.columns is empty — table will render with no columns');
    return;
  }
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const cPath = `${path}[${i}]`;
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      add('error', 'table_column_shape', cPath, 'table column must be an object');
      continue;
    }
    const col = c as Record<string, unknown>;
    if (typeof col.field !== 'string' || !col.field) {
      add('error', 'table_column_field_required', `${cPath}.field`,
        'table column requires a field string');
    }
    if (col.label !== undefined && typeof col.label !== 'string') {
      add('error', 'table_column_label_shape', `${cPath}.label`,
        'table column label must be a string if present');
    } else if (col.label === undefined) {
      add('info', 'table_column_no_label', `${cPath}.label`,
        `column "${col.field}" has no label — header will fall back to the raw field name`);
    }
    if (
      col.type !== undefined
      && col.type !== 'text'
      && col.type !== 'action'
    ) {
      add('error', 'table_column_type_invalid', `${cPath}.type`,
        'table column type must be "text" or "action" if present');
    }
    if (col.currency_field !== undefined && (typeof col.currency_field !== 'string' || !col.currency_field || col.format !== 'currency')) {
      add('error', 'table_column_currency_field', `${cPath}.currency_field`,
        'currency_field names the field of a row that holds its currency, on a column with format "currency"');
    }
    if (col.type === 'action' && col.format !== undefined) {
      add('error', 'table_column_action_format', `${cPath}.format`,
        'action table columns may not declare a format');
    }
  }
};

const validateRecipeOutputAction = (
  value: unknown,
  path: string,
  add: AddFn,
): void => {
  if (!isRecord(value)) {
    add('error', 'recipe_output_action_shape', path,
      'recipe output action must be an object');
    return;
  }
  if (value.kind !== 'recipe.run') {
    add('error', 'recipe_output_action_kind', `${path}.kind`,
      'recipe output action kind must be "recipe.run"');
  }
  if (typeof value.label !== 'string' || value.label.trim().length === 0) {
    add('error', 'recipe_output_action_label_required', `${path}.label`,
      'recipe output action requires a non-empty label');
  }
  if (typeof value.recipe_id !== 'string' || value.recipe_id.trim().length === 0) {
    add('error', 'recipe_output_action_recipe_id_required', `${path}.recipe_id`,
      'recipe.run action requires a non-empty recipe_id');
  }
  if (value.variant !== undefined && !ACTION_VARIANTS.has(value.variant as string)) {
    add('error', 'recipe_output_action_variant', `${path}.variant`,
      'recipe output action variant must be "primary", "secondary", or "danger" if present');
  }
  if (value.confirm !== undefined && typeof value.confirm !== 'string') {
    add('error', 'recipe_output_action_confirm_shape', `${path}.confirm`,
      'recipe output action confirm must be a string if present');
  }
  if (value.submit_label !== undefined && (typeof value.submit_label !== 'string' || !value.submit_label.trim())) {
    add('error', 'recipe_output_action_submit_label', `${path}.submit_label`,
      'recipe output action submit_label must be non-empty text if present');
  }
  validateActionRecordValue(value.config, `${path}.config`, 'config', add);
  validateActionRecordValue(value.context, `${path}.context`, 'context', add);
  if (isRecord(value.context)) {
    for (const key of ACTION_CONTEXT_RESERVED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value.context, key)) {
        add('error', 'recipe_output_action_context_reserved', `${path}.context.${key}`,
          `recipe output action context may not set reserved key "${key}"`);
      }
    }
  }
};

const validateActionRecordValue = (
  value: unknown,
  path: string,
  field: 'config' | 'context',
  add: AddFn,
): void => {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add('error', `recipe_output_action_${field}_shape`, path,
      `recipe output action ${field} must be an object if present`);
    return;
  }
  validateJsonCompatible(value, path, add);
};

const validateJsonCompatible = (
  value: unknown,
  path: string,
  add: AddFn,
): void => {
  if (value === null) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      validateJsonCompatible(value[i], `${path}[${i}]`, add);
    }
    return;
  }
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return;
    case 'number':
      if (!Number.isFinite(value)) {
        add('error', 'recipe_output_action_json_value', path,
          'recipe output action config/context must be JSON-compatible');
      }
      return;
    case 'object':
      if (!isRecord(value)) {
        add('error', 'recipe_output_action_json_value', path,
          'recipe output action config/context must be JSON-compatible');
        return;
      }
      for (const [key, child] of Object.entries(value)) {
        validateJsonCompatible(child, `${path}.${key}`, add);
      }
      return;
    default:
      add('error', 'recipe_output_action_json_value', path,
        'recipe output action config/context must be JSON-compatible');
  }
};

/** Validate switch.cases — must be a non-empty object. Phase 1 already
 *  checks that the top-level `cases` is an object (via TRANSFORM_SCHEMAS).
 *  Phase 3 checks emptiness and the `default` case. */
const validateSwitchShape = (
  step: Record<string, unknown>,
  path: string,
  add: AddFn,
): void => {
  const cases = step.cases;
  if (cases === undefined) return; // phase 1 catches missing required
  if (cases === null || typeof cases !== 'object' || Array.isArray(cases)) return; // phase 1 catches wrong type
  const caseKeys = Object.keys(cases as Record<string, unknown>);
  if (caseKeys.length === 0) {
    add('error', 'switch_cases_empty', `${path}.cases`,
      'switch.cases must define at least one case');
    return;
  }
  if (step.default === undefined) {
    add('info', 'switch_no_default', `${path}.default`,
      `switch has ${caseKeys.length} case(s) but no default — values outside the case set will yield null`);
  }
};

/** Validate any/all — at least one of `values` or `conditions` must be present. */
const validateAnyAllShape = (
  step: Record<string, unknown>,
  path: string,
  add: AddFn,
): void => {
  const hasValues = Array.isArray(step.values);
  const hasConditions = Array.isArray(step.conditions);
  if (!hasValues && !hasConditions) {
    add('error', 'any_all_missing_operands', path,
      `${step.transform} requires at least one of 'values' (array of boolean refs) or 'conditions' (array of condition strings)`);
    return;
  }
  if (hasValues && (step.values as unknown[]).length === 0) {
    add('warn', 'any_all_empty_values', `${path}.values`,
      `${step.transform}.values is an empty array — result is deterministic`);
  }
  if (hasConditions && (step.conditions as unknown[]).length === 0) {
    add('warn', 'any_all_empty_conditions', `${path}.conditions`,
      `${step.transform}.conditions is an empty array — result is deterministic`);
  }
  // ⛔ `values` are tested for truth, after they are resolved. Text — a condition
  // written there, such as "{{x}} equal true" — resolves to a non-empty string and is
  // always true: 11 steps in 5 shipped recipes did it until 2026-10-11, and a Title X
  // check flagged every deal.
  if (hasValues) {
    (step.values as unknown[]).forEach((value, i) => {
      if (typeof value === 'string' && isText(value)) {
        add('warn', 'any_all_text_in_values', `${path}.values[${i}]`,
          `${step.transform}.values[${i}] is text, and text is always true here: values are only tested for truth. `
            + 'To evaluate a condition, put it under `conditions`.');
      }
    });
  }
  // A condition that cannot be evaluated reads false, silently (one shipped recipe
  // had `less_equal`). Warned, not refused: an error would refuse a user's own recipe
  // on the next server update.
  if (hasConditions) {
    const warn: AddFn = (_severity, code, at, message) => add('warn', code, at, message);
    (step.conditions as unknown[]).forEach((cond, i) => validateConditionField(cond, `${path}.conditions[${i}]`, warn));
  }
};

/** Anything but references alone. */
const isText = (value: string): boolean => value.replace(/\{\{[^{}]*\}\}/g, '').trim() !== '';

/** Validate merge — at least one of `source` or `sources` must be present. */
const validateMergeShape = (
  step: Record<string, unknown>,
  path: string,
  add: AddFn,
): void => {
  const hasSource = step.source !== undefined;
  const hasSources = step.sources !== undefined;
  if (!hasSource && !hasSources) {
    add('error', 'merge_missing_operands', path,
      "merge requires at least one of 'source' (single object) or 'sources' (array of objects)");
    return;
  }
  if (hasSources && !Array.isArray(step.sources)) {
    add('error', 'merge_sources_shape', `${path}.sources`,
      'merge.sources must be an array of objects');
  }
};

/** Validate AI function input contracts — each built-in AI slug has a fixed
 *  set of required llm.* inputs. Recipes using ai-classify without
 *  llm.categories won't work, and the validator should catch it statically. */
const validateAiFunctionInputs = (
  step: Record<string, unknown>,
  bareSlug: string,
  path: string,
  severity: 'error' | 'warn',
  add: AddFn,
): void => {
  const slug = String(step.ingredient ?? step.op); // raw, for author-facing messages
  const required = AI_FUNCTION_REQUIRED_INPUTS[bareSlug];
  if (!required) return;
  // An op step's `args` ARE the backing ingredient's `input` (identity map).
  const field = typeof step.op === 'string' && typeof step.ingredient !== 'string' ? 'args' : 'input';
  const bag = step[field];

  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) {
    add(severity, 'ai_function_input_missing', `${path}.${field}`,
      `${slug} requires ${field} with keys: ${required.join(', ')}`);
    return;
  }
  const input = bag as Record<string, unknown>;
  for (const key of required) {
    if (!(key in input)) {
      // D-116 — an uncontracted prompt is whole in either shape the runtime takes (`buildUncontractedPrompt`):
      // the instruction and the data apart, which it prefers (the data kept behind the engine's own boundary),
      // or the legacy `llm.prompt`. ⛔ Requiring `llm.prompt` refused the preferred shape at every run, where an
      // op step is lowered and checked strictly: D-402 slice E1b's compiled reply failed before its model was
      // called (found by its first live run, 2026-11-18). A shipped recipe got by only by carrying both.
      const d116 = bareSlug === 'ai-prompt' && key === 'llm.prompt';
      if (d116 && 'llm.instruction_block' in input && 'llm.data_block' in input) continue;
      add(severity, 'ai_function_input_missing_key', `${path}.${field}['${key}']`, d116
        ? `${slug} requires ${field}.llm.prompt, or both ${field}.llm.instruction_block and ${field}.llm.data_block`
        : `${slug} requires ${field}.${key}`);
      continue;
    }
    // Optional type checks for the array-valued ones
    if (key === 'llm.categories' || key === 'llm.criteria' || key === 'llm.fields') {
      const val = input[key];
      // Skip references — they resolve at runtime
      if (typeof val === 'string' && REF_PATTERN.test(val)) continue;
      if (!Array.isArray(val)) {
        add(severity, 'ai_function_input_wrong_type', `${path}.${field}['${key}']`,
          `${slug} expects ${field}.${key} to be an array`);
      } else if (val.length === 0) {
        add('warn', 'ai_function_input_empty_array', `${path}.${field}['${key}']`,
          `${slug} ${field}.${key} is an empty array — the AI has nothing to work with`);
      }
    }
  }

  // D-167 P6.2 — soft-warn on an implausible single-step `llm.pii_fields` tag.
  validatePiiFields(input, slug, bareSlug, path, add);
};

/** A pure whole-value template ref (`"{{x}}"`) resolves type-preserving at
 *  runtime (Value System: a bare ref keeps its resolved type), so the resolved
 *  value can't be inspected statically and the check is skipped. A string with
 *  literal text outside the braces (`"a {{x}}"`) INTERPOLATES to a string at
 *  runtime, so it is checkable and must NOT be skipped. Anchored — mirrors the
 *  `^\{\{…\}\}$` test in `@recued/contracts` values.ts. */
const isWholeRef = (v: unknown): v is string =>
  typeof v === 'string' && /^\{\{[^}]+\}\}$/.test(v);

/** D-167 P6.2 — Kitchen design-time soft warnings for a single-step
 *  `llm.pii_fields` tag on a contracted `ai-*` step (D-167 §"Single-step `ai-*`
 *  PII"). The runtime is the hard gate: `normalizePiiFields` fails closed on a
 *  malformed declaration and `executeLLM` throws on a slug with no `llm.data`
 *  payload. This is the friendly heads-up so an author catches a typo in the
 *  Kitchen BEFORE running, so every finding here is `warn` / `info`, NEVER
 *  `error` — it can warn but must not block a valid recipe: the runtime is
 *  best-effort pass-through (undeclared-but-present data fields are legal, e.g.
 *  HubSpot's ~300), so a tag is never forced to match a known field. Mirrors the
 *  tag logic of the across-step transform's `pii_protect_bad_field_tag`
 *  (validate/quality.ts) at a softer altitude. */
const validatePiiFields = (
  input: Record<string, unknown>,
  slug: string,
  bareSlug: string,
  path: string,
  add: AddFn,
): void => {
  const raw = input['llm.pii_fields'];
  // Absent / explicit-null → valid empty no-op (normalizePiiFields returns []).
  if (raw === undefined || raw === null) return;
  const fieldPath = `${path}.input['llm.pii_fields']`;

  // A pure whole-value `{{ref}}` map resolves type-preserving at runtime, so it
  // could become a valid map — nothing to check statically. An INTERPOLATED
  // string ("x {{ref}}") resolves to a string, never a map, so it falls through
  // to the shape warning below — matching normalizePiiFields' runtime fail-closed.
  if (isWholeRef(raw)) return;

  // Shape: the substrate needs a plain `{ "<path>": "<kind>" }` map and fails
  // closed on anything else (`normalizePiiFields` throws). Recipe JSON can only
  // yield plain objects / arrays / primitives, so an object that isn't an array
  // is plain enough — no prototype check needed.
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    add('warn', 'ai_pii_fields_shape', fieldPath,
      `${slug} llm.pii_fields must be a { "<path>": "<kind>" } map; the alias substrate rejects any other shape at run time (fail closed)`);
    return;
  }

  // Unsupported slug: only the 8 batch-capable contracted functions take an
  // `llm.data` payload — the only payload the single-step aliaser protects. On
  // `ai-compare` (llm.data_a/_b) / `ai-prompt` (freeform llm.prompt) the real
  // payload would ship raw, so `executeLLM` fails closed rather than feign
  // protection — steer the author to alias upstream with the `pii-protect`
  // transform. (Reaches here because `ai-compare` / `ai-prompt` are themselves
  // in AI_FUNCTION_REQUIRED_INPUTS.)
  //
  // ⛔ THE BARE SLUG, as the executor reads its manifest's (`core-ai-classify` →
  // `ai-classify`). This tested the raw `slug`, and an op step's is `core.ai.classify`,
  // which no prefix rule strips: all 23 shipped op steps with `llm.pii_fields` were
  // warned that they fail at run time, and none did (2026-10-11).
  if (!isBatchCapableAISlug(bareSlug)) {
    add('warn', 'ai_pii_fields_unsupported_slug', fieldPath,
      `${slug} has no llm.data payload, so llm.pii_fields cannot protect it and fails closed at run time — alias upstream with the pii-protect transform instead`);
    return;
  }

  // The only "declared contract" visible at author time is an inline-literal
  // `llm.data` OBJECT (single mode). When `llm.data` is a `{{ref}}` (the common
  // case) or an array (D-162 batch, paths apply per-element) the shape is
  // unknown, so the path-existence check is skipped — never forcing a field to
  // exist (undeclared-but-present fields are valid).
  const data = input['llm.data'];
  const literalDataKeys =
    data !== null && typeof data === 'object' && !Array.isArray(data)
      ? new Set(Object.keys(data as Record<string, unknown>))
      : null;

  for (const [tagPath, kind] of Object.entries(raw as Record<string, unknown>)) {
    if (tagPath.length === 0) {
      add('warn', 'ai_pii_fields_empty_path', fieldPath,
        `${slug} llm.pii_fields has an empty field-path key — the alias substrate rejects it at run time (fail closed)`);
      continue;
    }
    const entryPath = `${fieldPath}['${tagPath}']`;
    // A pure whole-value `{{ref}}` kind resolves type-preserving and could be a
    // valid kind — skip it (and never echo it: it could carry real data, the
    // caution normalizePiiFields takes). An interpolated string falls through to
    // the unknown-kind warning, since it resolves to a non-kind string at runtime.
    if (isWholeRef(kind)) continue;
    if (!isEntityFieldPrivacy(kind)) {
      add('warn', 'ai_pii_fields_unknown_kind', entryPath,
        `llm.pii_fields["${tagPath}"] kind ${JSON.stringify(kind)} is not one of the 9 privacy kinds (email/name/org/phone/address/url/external_id/account_id/content) — that field would NOT be aliased; the alias substrate rejects it at run time (fail closed)`);
      continue;
    }
    // Unmatched source path (best-effort): only checkable when `llm.data` is an
    // inline-literal object. Compare the path's root segment against its keys —
    // a literal can't carry an undeclared-but-present field, so a missing root
    // is a real typo worth a warning.
    if (literalDataKeys) {
      const root = tagPath.split('.')[0];
      if (!literalDataKeys.has(root)) {
        add('warn', 'ai_pii_fields_unmatched_path', entryPath,
          `llm.pii_fields path "${tagPath}" matches no field in the inline llm.data object — verify the path (a path absent at run time simply aliases nothing)`);
      }
    }
  }
};

/** Flag a kernel step that omits an input its adapter requires at dispatch.
 *
 *  Static and deliberately conservative — it only fires when the step names a
 *  literal kernel slug (or an op that lowers to one) AND the required key is
 *  absent from the step's own `input` / `args`. A templated slug, an absent
 *  args object on a step that supplies nothing, or any key present with ANY
 *  value (a `{{ref}}` included — its emptiness is a runtime question) all pass.
 *  Under-flagging is the correct direction: the adapter guard is still the
 *  enforcement, this is only the early warning.
 *
 *  ⛔ 'warn', NOT 'error', AND THAT IS LOAD-BEARING. `parseRecipe` returns
 *  `ok: false` for any ERROR-severity issue, so erroring here would newly
 *  INVALIDATE recipes that parse today — including deliberately skeletal test
 *  fixtures (`{ id: 'reply', op: 'core.mail.send' }` in the D-207 door-binding
 *  suite, which is asserting bind behaviour, not mail validity) and any
 *  installed recipe whose never-reached step omits a field. It surfaces the
 *  mistake at authoring time, which is the whole ask; the dispatch guard still
 *  refuses the call.
 *
 *  ⚠ "Measured: ZERO violations across all 2,272 shipped recipes" (2026-08-21)
 *  was a zero from a rule that could not see: it read `steps` only, and an op
 *  backed by a `core-*` slug missed the table. Seeing both, it found 10 (and the
 *  AI rule 16 more), all repaired by D-307. What holds shipped recipes at zero is
 *  `recipe-corpus-validity.test.ts`, which refuses this finding at any severity. */
const validateKernelRequiredInputs = (
  s: Record<string, unknown>,
  slug: string,
  path: string,
  add: AddFn,
): void => {
  const required = KERNEL_REQUIRED_INPUTS[slug];
  if (!required) return;
  // A typed op already reports missing arguments as errors. Its lowered ingredient
  // still needs this check because it carries input instead of the original args.
  if (typeof s.op === 'string' && typedKernelArguments(s.op)) return;
  const bag = (s.args ?? s.input);
  const supplied = bag && typeof bag === 'object' && !Array.isArray(bag)
    ? (bag as Record<string, unknown>)
    : {};
  const field = s.args !== undefined ? 'args' : 'input';
  for (const key of required) {
    if (!(key in supplied)) {
      add('warn', 'kernel_input_missing_key', `${path}.${field}['${key}']`,
        `${slug} requires ${field}.${key}`);
    }
  }
};
