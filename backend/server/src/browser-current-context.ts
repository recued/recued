import { BROWSER_DATA_REF, BROWSER_COLLECT_MAX_PAGES, BROWSER_COLLECT_MAX_ITEMS, BROWSER_COLLECT_MAX_SECONDS, browserAddressesMatch,
  isBridgeFormControls, isBridgeFormData, isBrowserControlEvidence, isBrowserExtractionTargets, isBrowserFieldEvidence,
  isBrowserReadState, isBrowserInteractionTargets,
  isBrowserPostActionState, isBrowserFailureObservation, isBrowserActValuePath, parseBrowserActSteps, type BrowserControlItem, type BrowserInteractionTargets, type BrowserLinkedTableFields, type BrowserLinkedRow,
  type BrowserActStep, type BrowserPlaybackObservation, type ChatPriorToolCall } from '@recued/contracts';
import { observedRowChange } from './browser-row-change.js';
import { finalBrowserViewPosition } from './browser-read-context.js';
import { browserPageOwner, browserTabKey } from './bridges/browser-routing.js';
import { browserBlankRequestedOutput, browserManualActivationPattern } from './bridges/browser-field-evidence.js';
import { isJsonTextArea, observedJsonRowInput } from './browser-json-rows.js';
import { namedPageAddresses } from './chat-named-pages.js';
import { isBrowserSitemap, sitemapAddress, sitemapTraversalCoverage, type BrowserSitemapRead } from './bridges/browser-sitemap.js';
import { browserSearchProgress, observedSearchForms, rankedSearchDetailProgress, requestedSearches, searchReceipt,
  type BrowserSearchReceipt, type ObservedSearchForm } from './browser-search-progress.js';

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const handle = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/^https?:/i.test(v);
const trusted = (call: ChatPriorToolCall): call is ChatPriorToolCall & { result: Record<string, unknown> } => call.tier === 2
  && /^(recued-core|kitchen)\/(act-on-web-page|inspect-web-page|read-web-text|read-web-element)$/.test(call.tool_name)
  && object(call.result) && call.result.recipe_id === call.tool_name.replace(/^(recued-core|kitchen)\//, '');
// Observation ordering adds prompt-only context. Validate the original read
// contract separately; no context supplied by captured page text qualifies.
const orderedRead = (v: unknown) => {
  if (!object(v) || !object(v.read_state)) return;
  const { context, ...state } = v.read_state;
  if (!isBrowserReadState(state) || !object(context) || typeof context.observation_id !== 'string'
    || !/^c[1-9]\d*:r[1-9]\d*$/.test(context.observation_id)) return;
  return { state, context };
};

/** Offer a common disclosure only when every member of the retained read group
 * has one current, captured control with that exact label. */
function groupedControlReads(root: Record<string, unknown>, steps: readonly BrowserActStep[], tool: string) {
  if (!Array.isArray(root.read_groups) || !Array.isArray(root.tabs)) return;
  const [group] = root.read_groups.slice(-1);
  if (!object(group) || group.source_complete !== true || group.kind !== 'array'
    || typeof group.step !== 'number' || !Number.isSafeInteger(group.step) || group.step < 1
    || typeof group.row_count !== 'number' || !Number.isSafeInteger(group.row_count) || group.row_count < 2) return;
  const source = steps[group.step - 1];
  if (source?.do !== 'read' || !source.urls && !source.urls_from || steps.slice(group.step).some(step => step.do !== 'data')) return;
  const documents = root.tabs.flatMap(tab => {
    if (!object(tab) || !handle(tab.page) || typeof tab.url !== 'string' || !Array.isArray(tab.reads)) return [];
    const page = tab.page, url = tab.url;
    return tab.reads.flatMap(read => {
      if (!object(read) || read.step !== group.step || typeof read.address_index !== 'number'
        || !Number.isSafeInteger(read.address_index) || (read.page !== undefined && read.page !== page)
        || (read.url !== undefined && read.url !== url)) return [];
      const observation = orderedRead(read), targets = read.interaction_targets;
      if (!observation || observation.context.current_for_controls !== true) return [];
      const { state } = observation;
      if (state.source !== 'bridge_read'
        || !['page', 'page_text'].includes(state.scope.kind) || !state.complete || state.loading || state.truncated
        || state.settled !== true || (state.document_response_status ?? 200) >= 400
        || !isBrowserInteractionTargets(targets) || targets.scope !== 'page' || !targets.source_complete || !targets.items_complete) return [];
      return [{ page, position: read.address_index,
        controls: targets.items.filter(item => item.controls_region && item.label.trim() && !item.label_truncated) }];
    });
  }).sort((a, b) => a.position - b.position);
  if (documents.length !== group.row_count || !documents.every((doc, index) => doc.position === index + 1)
    || new Set(documents.map(doc => browserTabKey(doc.page))).size !== documents.length) return;
  const offers = [...new Set(documents[0]!.controls.map(item => item.label))].flatMap(label => {
    const batch = documents.flatMap(doc => {
      const [item, another] = doc.controls.filter(control => control.label === label);
      return item && !another ? [{ do: 'click', page: doc.page, ref: item.ref, then_read_controlled: true, then_read_form: 'text' }] : [];
    });
    return batch.length === documents.length && parseBrowserActSteps(batch).ok
      ? [{ label, call: { tool, args: { steps: batch } } }] : [];
  }).slice(0, 2);
  if (offers.length) return { offers,
    note: 'These controls were observed on the documents in the grouped read. Copy the call for the requested label to read its declared region on each owning page.' };
}
const passive = (v: unknown): v is Record<string, unknown> => {
  if (!object(v) || !object(v.view)) return false;
  const read = orderedRead(v.view);
  if (!read) return false;
  const original = { ...v, view: { ...v.view, read_state: read.state } };
  return isBrowserPostActionState(original) || isBrowserFailureObservation(original);
};
type Passive = { value: Record<string, unknown>; path: Array<string | number> };
const passiveViews = (run: Record<string, unknown>): Passive[] => {
  const views: Passive[] = [];
  const add = (v: unknown, path: Array<string | number>) => { if (passive(v)) views.push({ value: v, path }); };
  add(run.browser_state, ['browser_state']); add(run.browser_observation, ['browser_observation']);
  if (Array.isArray(run.errors)) run.errors.forEach((error, i) => {
    if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act' || !object(error.details)) return;
    add(error.details.post_action, ['errors', i, 'details', 'post_action']);
    add(error.details.failure_observation, ['errors', i, 'details', 'failure_observation']);
  });
  if (object(run.output) && Array.isArray(run.output.render)) run.output.render.forEach((row, i) => {
    if (!object(row) || row.type !== 'json' || !object(row.data)) return;
    add(row.data.post_action, ['output', 'render', i, 'data', 'post_action']);
    if (Array.isArray(row.data.tabs)) row.data.tabs.forEach((tab, j) => {
      if (object(tab)) add(tab.post_action, ['output', 'render', i, 'data', 'tabs', j, 'post_action']);
    });
  });
  return views;
};

const browserComputationResults = (output: Record<string, unknown>) => {
  const results: Array<{ step: number; value: Record<string, unknown> }> = [];
  if (!Array.isArray(output.render)) return results;
  for (const row of output.render) {
    if (!object(row) || row.type !== 'json' || !object(row.data)) continue;
    const root = row.data;
    if (Array.isArray(root.data)) for (const value of root.data) if (object(value) && Number.isSafeInteger(value.step))
      results.push({ step: Number(value.step), value });
    if (Array.isArray(root.tabs)) for (const tab of root.tabs) if (object(tab) && Array.isArray(tab.reads))
      for (const read of tab.reads) if (object(read) && Number.isSafeInteger(read.step))
        results.push({ step: Number(read.step), value: object(read.data) ? read.data : read });
  }
  return results;
};

/** Surface the source of a single terminal computation while its document
 * still has current controls. An earlier rank need not govern later calls. */
const terminalDataDocument = (calls: readonly ChatPriorToolCall[]) => {
  const call = calls.at(-1);
  if (!call || !trusted(call) || call.status !== 'ok' || call.result.success !== true || call.result.recipe_id !== 'act-on-web-page'
    || !object(call.args) || !object(call.result.output)) return;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok || parsed.steps.at(-1)?.do !== 'data') return;
  const [receipt, other] = browserComputationResults(call.result.output).filter(row => row.step === parsed.steps.length);
  const result = receipt?.value;
  if (!result || other || result.kind !== 'object' || result.source_complete !== true || !object(result.source_document)
    || typeof result.data_ref !== 'string' || !BROWSER_DATA_REF.test(result.data_ref)) return;
  const doc = result.source_document, click = doc.click_args;
  if (!handle(doc.page) || typeof doc.url !== 'string' || doc.url.length > 2_048 || !object(click)
    || click.do !== 'click' || click.page_from !== result.data_ref || !isBrowserActValuePath(click.page_path)) return;
  return { page: doc.page, url: doc.url, source_call: calls.length, step: parsed.steps.length,
    title: typeof doc.title === 'string' ? doc.title.slice(0, 160) : '',
    click_args: { do: 'click', page_from: result.data_ref, page_path: click.page_path } };
};

/** An empty computation is positive evidence of no selected items, not an item
 * fact or an action result. Only authored data steps may supply this receipt. */
const latestEmptyComputation = (calls: readonly ChatPriorToolCall[]): Record<string, unknown> | undefined => {
  let latest: Record<string, unknown> | undefined;
  for (const [index, call] of calls.entries()) {
    if (!trusted(call) || call.result.success !== true || !object(call.result.output) || !Array.isArray(call.result.output.render)) continue;
    if (call.result.recipe_id !== 'act-on-web-page') { latest = undefined; continue; }
    const parsed = object(call.args) ? parseBrowserActSteps(call.args.steps) : undefined;
    if (!parsed?.ok) continue;
    const results = browserComputationResults(call.result.output);
    for (const { step, value } of results.sort((a, b) => a.step - b.step)) {
      const authored = parsed.steps[step - 1];
      if (authored && ['read', 'table', 'collect'].includes(authored.do)) { latest = undefined; continue; }
      if (authored?.do !== 'data' || typeof value.data_ref !== 'string' || !BROWSER_DATA_REF.test(value.data_ref)
        || typeof value.source_complete !== 'boolean' || !object(value.input_source)
        || typeof value.input_source.data_ref !== 'string' || !BROWSER_DATA_REF.test(value.input_source.data_ref)) continue;
      latest = value.kind === 'array' && value.row_count === 0 && Array.isArray(value.value) && value.value.length === 0 ? {
        source_call: index + 1, step, data_ref: value.data_ref, input_ref: value.input_source.data_ref,
        result_kind: 'empty_array', item_facts_returned: false, source_complete: value.source_complete,
        note: 'This computation selected no items. Empty can answer a matching absence question; it supplies no item title/value/order fact. When the request needs an item fact, obtain supporting records using the retained input and exact captured section labels. Capture completeness does not validate the predicate.' } : undefined;
    }
  }
  return latest;
};

const normalizeMention = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

type FrameDocument = NonNullable<import('@recued/contracts').BrowserInteractionTargets['frame_documents']>[number];

/** Ground an explicitly named browsing context in one observed child document. */
const namedFrameForRequest = (frames: readonly FrameDocument[], request: string, parent: string): FrameDocument | undefined => {
  const named = frames.filter(frame => {
    if (frame.page === parent || browserTabKey(frame.page) !== browserTabKey(parent)) return false;
    const title = normalizeMention(frame.frame_path.at(-1) ?? '');
    if (!title) return false;
    const label = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const explicit = '(?:inside|within) (?:the )?(?:(?:embedded|iframe|frame) )?|(?:in|into) (?:the )?(?:embedded|iframe|frame) ';
    return new RegExp('(?<![\\p{L}\\p{N}])(?:' + explicit + ')' + label + '(?![\\p{L}\\p{N}])', 'u').test(request);
  });
  return named.length === 1 ? named[0] : undefined;
};

const exactVisibleOutput = (source: unknown, request: string) => {
  if (!/\b(?:exact(?:ly)?|verbatim|as (?:it appears|shown|displayed))\b/u.test(request)
    || !isBrowserFieldEvidence(source) || !source.complete) return;
  const values = source.items.filter(item => item.tag === 'output' && item.fields.text?.source === 'textContent');
  const text = values.length === 1 ? values[0]?.fields.text : undefined;
  if (text?.value && !text.truncated && text.value.length <= 240) return {
    tag: 'output', value: text.value, source: text.source,
    note: 'For an exact-text answer, return the requested displayed value alone.',
  };
};

/** Project literal title matches in mention order from one current capture. */
const titlesInRequestOrder = (source: unknown, request: string) => {
  if (!request || !isBrowserFieldEvidence(source) || !source.complete) return;
  type Title = { label: string; title_attribute: string };
  const titles = new Map<string, Title | undefined>();
  for (const { fields } of source.items) {
    const label = fields.nearby_text;
    const title = fields.title_attribute;
    if (label?.source !== 'containing-entry.textContent' || label.truncated || title?.source !== 'title' || title.truncated) continue;
    const key = normalizeMention(label.value);
    if (key) titles.set(key, titles.has(key) ? undefined : { label: label.value, title_attribute: title.value });
  }
  if (titles.size < 2) return;
  const mentions: Array<{ title: Title; start: number; end: number }> = [];
  for (const [label, title] of titles) {
    if (!title) continue;
    const escaped = label.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    const [match, repeated] = request.matchAll(new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'gu'));
    if (match && !repeated) mentions.push({ title, start: match.index, end: match.index + match[0].length });
  }
  mentions.sort((a, b) => a.start - b.start);
  if (mentions.length < 2 || mentions.some((item, index) => index > 0 && mentions[index - 1]!.end > item.start)) return;
  return mentions.map(({ title }) => title);
};

/** Complete examples only when the capture supplies every argument. Unknown
 * text stays with the author; examples never choose a value or execute. */
const addControlCallExamples = (context: { pages: Record<string, unknown>[]; [key: string]: unknown }, tool: string,
  attachments: readonly { file_ref: string }[]) => {
  const note = 'Call examples are authoring alternatives, not recommendations or an execution sequence. Choose only requested actions. Combine chosen steps in the same document into one call, copying its page/ref together. Existing approval and document checks still apply.';
  const candidate = { ...context, call_examples_note: note };
  if (JSON.stringify(candidate).length > 6_000) return context;
  let count = 0, chars = 0;
  const file = attachments.length === 1 && /^file:[0-9a-f]{32}$/.test(attachments[0]!.file_ref) ? attachments[0]!.file_ref : undefined;
  for (const page of context.pages) {
    if (!handle(page.page) || !object(page.interaction_targets) || !Array.isArray(page.interaction_targets.items)) continue;
    const items = page.interaction_targets.items.filter(object);
    // Protected input first; the submit example must not crowd it out.
    const navigation = page.interaction_targets.captured_editable_fields === 0 && object(page.read_state) && page.read_state.loading === true
      ? items.filter(item => item.tag === 'a') : [];
    for (const item of [...items.filter(item => item.tag === 'input' && String(item.type).toLowerCase() === 'password'),
      ...items.filter(item => item.tag === 'input' && String(item.type).toLowerCase() === 'file'),
      ...items.filter(item => ['input', 'button'].includes(String(item.tag)) && String(item.type).toLowerCase() === 'submit'), ...navigation]) {
      if (count === 3 || item.disabled === true || item.readonly === true || !Array.isArray(item.actions)) continue;
      const type = String(item.type).toLowerCase();
      const step = type === 'password' && item.actions.includes('type')
        ? { do: 'type', ref: item.ref, secret: 'password' }
        : type === 'file' && item.actions.includes('upload') && file ? { do: 'upload', ref: item.ref, file }
        : (type === 'submit' || navigation.includes(item)) && item.actions.includes('click') ? { do: 'click', ref: item.ref } : undefined;
      if (!step || !parseBrowserActSteps([step], { page: page.page }).ok) continue;
      const example = { tool, args: { page: page.page, steps: step.do === 'click' ? [step, { do: 'read', form: 'outline' }] : [step] } };
      const size = JSON.stringify(example).length;
      if (chars + size > 900) continue;
      item.call_example = example;
      if (JSON.stringify(candidate).length > 6_000) { delete item.call_example; continue; }
      count++; chars += size;
    }
  }
  return count ? candidate : context;
};

const currentChoiceState = (target: Record<string, unknown>, evidence: BrowserControlItem[]) => {
  if (!Array.isArray(target.actions) || !target.actions.includes('type')) return;
  const [control, duplicate] = evidence.filter(item => item.ref === target.ref);
  if (!control?.native || control.disabled || duplicate) return;
  const step = (value: string) => ({ do: 'type', ref: target.ref, value });
  if (target.tag === 'select' && control.kind === 'select' && control.options) {
    const enabled_options = control.options.flatMap(({ label, value, selected, disabled }) => disabled || value === undefined ? []
      : [{ value, ...(label !== value ? { label } : {}), ...(selected ? { selected: true } : {}) }]);
    const disabled_selected_labels = control.options.filter(option => option.disabled && option.selected).map(option => option.label);
    const options = control.options;
    const alternatives = control.options_complete && control.value_kind !== 'option_lines'
      ? enabled_options.filter(option => !option.selected && options.filter(item => item.value === option.value).length === 1)
        .slice(0, 3).map(option => step(option.value)) : [];
    return { enabled_options, options_complete: control.options_complete === true,
      ...(control.value_kind === 'option_lines' ? { multiple: true } : {}),
      ...(alternatives.length ? { alternative_steps: alternatives } : {}),
      ...(disabled_selected_labels.length ? { disabled_selected_labels } : {}) };
  }
  if (target.tag === 'input' && target.type === control.kind && (control.kind === 'checkbox' || control.kind === 'radio')
    && control.checked !== undefined) return { checked: control.checked,
      ...(typeof control.checked === 'boolean' && (control.kind === 'checkbox' || !control.checked)
        ? { alternative_steps: [step(String(!control.checked))] } : {}) };
};

/** A terminal form-data read has observed these selectors after the batch's
 * edits. It is independent of the page-outline observation it may supersede. */
const currentNativeForm = (calls: readonly ChatPriorToolCall[]) => {
  const call = calls.at(-1);
  if (!call || !trusted(call) || call.status !== 'ok' || call.result.success !== true
    || call.result.recipe_id !== 'act-on-web-page' || !object(call.args)
    || !object(call.result.output) || !Array.isArray(call.result.output.render)) return;
  const parsed = parseBrowserActSteps(call.args.steps);
  const terminal = parsed.ok ? parsed.steps.at(-1) : undefined;
  if (terminal?.do !== 'read' || terminal.data_format !== 'form_data' || !parsed.ok) return;
  const step = parsed.steps.length;
  const forms = call.result.output.render.flatMap(section => {
    const root = object(section) && section.type === 'json' ? section.data : undefined;
    if (!object(root) || root.done !== step || root.of !== step || !Array.isArray(root.tabs)) return [];
    return root.tabs.flatMap(tab => {
      if (!object(tab) || !handle(tab.page) || typeof tab.url !== 'string' || tab.url.length > 2_048
        || !Array.isArray(tab.reads)) return [];
      return tab.reads.flatMap(read => {
        if (!object(read) || read.step !== step || read.data_format !== 'form_data'
          || !isBridgeFormData({ entries: read.entries, complete: read.complete })
          || !isBridgeFormControls(read.form_controls)) return [];
        const fields = read.form_controls.items.slice(0, 12);
        return [{ page: tab.page, url: tab.url, source_call: calls.length, native_form: { step, fields,
          visible_controls_complete: read.form_controls.complete && fields.length === read.form_controls.items.length,
          preview_complete: read.complete,
          note: 'These fields were observed in the resulting form. Use their selectors for remaining requested changes, then read that state before reporting its entries or disabled fields.' } }];
      });
    });
  });
  if (forms.length === 1) return forms[0];
};

/** A successful click receipt and its read describe one configuration.
 * Retain its observed values when later actions change the same page. */
function configuredView(post: Record<string, unknown>, parsed: ReturnType<typeof parseBrowserActSteps> | undefined,
  sourceCall: number) {
  const view = post.view;
  const read = orderedRead(view);
  if (!read || !object(view) || !object(post.target) || post.target.tag !== 'button' || post.target.type !== 'button'
    || typeof post.target.label !== 'string' || post.target.label.length > 120 || post.action_status !== 'acknowledged'
    || !Number.isSafeInteger(post.after_step) || post.transition !== 'same_document' || post.view_status !== 'fresh'
    || !parsed?.ok || parsed.steps[Number(post.after_step) - 1]?.do !== 'click'
    || !handle(view.page) || view.page !== post.current_page || post.current_page !== post.before_page
    || read.state.source !== 'bridge_read' || read.state.loading !== false || read.state.complete !== true
    || !['page', 'page_text'].includes(read.state.scope.kind)) return;
  const controls = view.control_evidence;
  if (!isBrowserControlEvidence(controls) || !controls.complete) return;
  const choices = controls.items.flatMap(control => {
    if (!control.native || control.disabled || control.kind !== 'select' || !control.options_complete || !control.options) return [];
    const selected = control.options.filter(option => option.selected && !option.disabled);
    return selected.length === 1 ? [{ field: control.label, selected: selected[0]!.label }] : [];
  });
  if (choices.length < 2 || choices.length > 5 || new Set(choices.map(item => item.field)).size !== choices.length) return;
  const extraction = view.extraction_targets;
  return { page: view.page, action_label: post.target.label, choices, source_call: sourceCall, observation_id: read.context.observation_id,
    ...(isBrowserExtractionTargets(extraction) && extraction.tables_complete ? { tables_in_view: extraction.tables.length } : {}) };
}

const mentions = (text: string, value: string) => {
  const label = normalizeMention(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return label !== '' && new RegExp('(?<![\\p{L}\\p{N}])' + label + '(?![\\p{L}\\p{N}])', 'u').test(text);
};

const requestedPlayerScreenshot = (request: string) => {
  if (!/\b(?:screenshot|screen capture) of\b[^.!?;\n]{1,120}\b(?:video|player)\b/iu.test(request)
    || /\b(?:whole|entire|full) (?:page|viewport)\b/iu.test(request)) return;
  const names = [...request.matchAll(/\b(?:named|as|filename)\s+["'“\x60]?([\p{L}\p{N}][\p{L}\p{N}._-]{0,110}\.(?:png|jpe?g))(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}])/giu)];
  const filename = names.length === 1 ? names[0]?.[1] : undefined;
  if (!filename) return;
  const threshold = /\bat least\s+(\d+(?:\.\d+)?)\s+(?:continuous|uninterrupted)\s+seconds\b/iu.exec(request);
  return { filename, minimum: threshold ? Number(threshold[1]) : undefined,
    paused: /\b(?:pause|paused)\b/iu.test(request) };
};

/** A blank output and a named control alone do not establish a manual requirement. */
const namedManualControl = (view: Record<string, unknown>, targets: unknown, request: string): string | undefined => {
  if (!isBrowserInteractionTargets(targets) || !targets.items_complete) return;
  const text = typeof view.text === 'string' ? view.text : typeof view.outline === 'string' ? view.outline : '';
  const folded = (value: string) => normalizeMention(value).replace(/[“”‘’„"'`]/gu, '');
  const sentences = text.split(/\n+|(?<=[.!?])\s+/u).map(folded);
  const matches = targets.items.filter(item => {
    if (item.tag !== 'button' || item.disabled || !item.actions.includes('click') || !item.label
      || item.label.length > 120 || !mentions(request, item.label)) return false;
    const instruction = new RegExp('^(?:please |you (?:must|need to|have to) )?'
      + browserManualActivationPattern(folded(item.label)).source, 'u');
    return sentences.some(sentence => instruction.test(sentence));
  });
  return matches.length === 1 ? matches[0]?.label : undefined;
};

const literalPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
const excludesRows = (sentence: string) => /\b(?:exclude|except|omit|skip|without|not|ignore)\b/iu.test(sentence);

/** Link the captured listing rows to their own observed controls. All links
 * must be exact and unique so the row order and the action scope agree. */
const linkedRowChoices = (rows: readonly BrowserLinkedRow[], targets: BrowserInteractionTargets | undefined,
  display?: BrowserLinkedTableFields['display']) => {
  if (targets?.scope !== 'page' || !targets.source_complete || !targets.items_complete) return;
  const contexts = new Set(targets.contexts?.filter(context => context.kind === 'row').map(context => context.id));
  const choices = rows.flatMap((row, index) => {
    const url = sitemapAddress(row.url);
    if (!url) return [];
    const [item, duplicate] = targets.items.filter(item => item.href === url && item.tag === 'a'
      && item.actions.includes('click') && !item.disabled && !item.frame_path && item.context && contexts.has(item.context));
    if (!item || duplicate) return [];
    const values = display?.rows[index];
    const text = values && display && row.text.startsWith(values.join(' ') + ' ')
      ? values.map((value, i) => i ? display.columns[i] + ' ' + value : value).join(' | ') + ' | ' + row.text.slice(values.join(' ').length + 1)
      : row.text;
    return [{ text, ref: item.ref, url }];
  });
  if (choices.length === rows.length && new Set(choices.map(choice => choice.ref)).size === rows.length) return choices;
};

/** Offer detail reads for an explicitly requested year or displayed status.
 * The original row observations remain available for other selection criteria. */
const linkedTableSelection = (request: string, fields: BrowserLinkedTableFields, rows: readonly BrowserLinkedRow[]) => {
  if (request.length > 2_400) return;
  const sentences = request.split(/(?<=[.!?])\s+|\n+/u);
  const dateMatches = (fields.date_columns ?? []).flatMap(({ column, dates }) => {
    const name = literalPattern(column);
    const condition = new RegExp(
      `\\b(?:with|whose)\\s+(?:(?:a|an|the)\\s+)?["“]?${name}["”]?\\s+(?:is\\s+)?in\\s+(?:calendar year\\s+)?([1-9]\\d{3})(?![\\d-])`, 'giu');
    return sentences.flatMap(sentence => [...sentence.matchAll(condition)].map(match => ({
      scope: { column, year: match[1]! },
      include: (index: number) => dates[index]?.startsWith(match[1]! + '-'),
      ambiguous: excludesRows(sentence)
        || /^\s*(?:onwards?\b|(?:,\s*|(?:or|and|to|through)\s+)(?:[1-9]\d{3}|later|earlier|after|before)\b)/iu
          .test(sentence.slice(match.index + match[0].length)),
    })));
  });
  const status = fields.status_column;
  const statusMatches = status ? [...new Set(status.values)].flatMap(value => {
    const label = literalPattern(status.link_column);
    const condition = new RegExp(`\\b(?:all|each|every)\\s+(?:(?:its|the|these|those)\\s+)?${literalPattern(value)}\\s+${label}(?:es|s)?\\b`, 'iu');
    return sentences.filter(sentence => /^\s*(?:please\s+)?(?:open|visit|read|inspect)\b/iu.test(sentence)
      && condition.test(sentence)).map(sentence => ({
      scope: { column: status.column, status: value },
      include: (index: number) => status.values[index] === value,
      ambiguous: excludesRows(sentence) || /\bor\b/iu.test(sentence),
    }));
  }) : [];
  const matches = [...dateMatches, ...statusMatches];
  const [selection] = matches;
  if (matches.length !== 1 || !selection || selection.ambiguous) return;
  const selected = rows.filter((_, index) => selection.include(index));
  return { rows: selected, evidence: { ...selection.scope, observed_rows: rows.length, matched_rows: selected.length } };
};

/** Bind an explicitly named, ordered comparison to current native options
 * and a current result button. A previously captured result remains usable. */
function requestedConfigurations(page: Record<string, unknown>, controls: BrowserControlItem[], request: string,
  history: NonNullable<ReturnType<typeof configuredView>>[], tool: string) {
  if (!handle(page.page) || !object(page.interaction_targets) || !Array.isArray(page.interaction_targets.items)
    || request.length > 2_400) return;
  const selects = controls.filter(control => control.native && !control.disabled && control.kind === 'select'
    && control.options_complete === true && control.value_kind === 'option_value_or_label' && control.options?.length);
  if (selects.length < 2 || selects.length > 5 || new Set(selects.map(control => control.label)).size !== selects.length) return;
  const sentences = request.split(/(?<=[.!?])\s+/u);
  const ordered = sentences.filter(sentence => /^(?:please )?(?:use|click|press|run|activate)\s/u.test(sentence)
    && /\bthen\b/u.test(sentence) && !/\b(?:never|avoid|without|do not|don't)\b/u.test(sentence));
  if (ordered.length !== 1) return;
  const clauses = ordered[0]!.split(/\bthen\b/u);
  if (clauses.length < 2 || clauses.length > 4) return;
  const buttons = page.interaction_targets.items.filter(item => object(item) && item.tag === 'button' && item.type === 'button'
    && typeof item.label === 'string' && typeof item.ref === 'string' && Array.isArray(item.actions) && item.actions.includes('click')
    && mentions(clauses[0]!, item.label));
  if (buttons.length !== 1) return;
  const button = buttons[0]!;
  if (sentences.some(sentence => /\b(?:never|avoid|without|do not|don't)\b/u.test(sentence) && mentions(sentence, button.label))) return;
  type Choice = { control: BrowserControlItem; option: NonNullable<BrowserControlItem['options']>[number] };
  const configurations = [];
  for (const clause of clauses) {
    const choices: Choice[] = [];
    for (const control of selects) {
      const options = control.options!.filter(option => mentions(clause, option.label));
      if (options.length > 1) return;
      const option = options[0];
      if (option) choices.push({ control, option });
    }
    if (choices.length < 2 || new Set(choices.map(choice => normalizeMention(choice.option.label))).size !== choices.length) return;
    const observed = [...history].reverse().find(view => view.page === page.page && view.action_label === button.label
      && choices.every(({ control, option }) => view.choices.some(seen => seen.field === control.label && seen.selected === option.label)));
    configurations.push({ choices, observed });
  }
  const firstControls = configurations[0]!.choices.map(choice => choice.control.ref).join(',');
  if (configurations.some(config => config.choices.map(choice => choice.control.ref).join(',') !== firstControls)
    || new Set(configurations.map(config => JSON.stringify(config.choices.map(choice => choice.option.label)))).size !== configurations.length) return;
  const pending = configurations.find(config => !config.observed);
  const change = pending?.choices.find(({ option }) => !option.selected || option.disabled);
  const step = change ? !change.option.disabled && change.option.value !== undefined
    ? { do: 'type', ref: change.control.ref, value: change.option.value } : undefined
    : pending ? { do: 'click', ref: button.ref } : undefined;
  const steps = step ? [step, { do: 'read', form: 'outline' }] : undefined;
  const next = steps && parseBrowserActSteps(steps, { page: page.page }).ok
    ? { tool, args: { page: page.page, steps } } : undefined;
  return { action: button.label,
    configurations: configurations.map(({ choices, observed }) => ({
      choices: choices.map(({ control, option }) => ({ field: control.label, label: option.label })),
      ...(observed ? { observed_by_call: observed.source_call, observation_id: observed.observation_id } : {}),
    })),
    ...(next ? { next } : {}),
    note: pending ? 'Use the next unobserved configuration. After a change, check the current selections before using the named action.'
      : 'The named action was observed for each requested configuration. Use the corresponding views for the results.' };
}

type FormRead = { page: string; observation: string; dialog: boolean; action: 'read' | 'open' | 'dismiss' | 'submit' };

/** Reference the explicit dialog read, including immediately after dismissal.
 * Reading an editor is evidence of its contents, never proof of persistence. */
function dialogReadback(reads: Map<number, FormRead>, submitted: Map<number, string>, last: number) {
  const current = reads.get(last);
  const source = current?.action === 'dismiss' ? last - 1 : last;
  const editor = reads.get(source), list = reads.get(source - 1);
  if (!editor?.dialog || editor.action !== 'open' || editor.page !== current?.page
    || !list || list.dialog || list.page !== editor.page) return;
  const submit = list.action === 'submit' ? source - 1 : list.action === 'read' ? source - 2 : undefined;
  if (!submit || submitted.get(submit) !== editor.page || !reads.get(submit - 1)?.dialog) return;
  return { submit_call: submit, page_read_call: source - 1, source_call: source, observation_id: editor.observation,
    note: 'A full page read after submission was followed by a complete dialog read. Check the requested record and fields against that observation, including selected and unchecked states. '
      + 'If it verifies everything requested and no action remains, answer now with tool_calls:[] without opening or submitting again. A click alone cannot confirm a save.' };
}

/** Facts from the latest retained usable observation in each owning tab. */
export const browserCurrentContext = (calls: readonly ChatPriorToolCall[], actTool?: string,
  attachments: readonly { file_ref: string }[] = [], request = '', screenshotTool?: string): Record<string, unknown> | undefined => {
  const review = /\b(?:re-?open(?:ed|ing)?|read[ -]?back|open\b[^.!?\n]{0,80}\bagain)\b/iu.test(request)
    ? { reads: new Map<number, FormRead>(), submitted: new Map<number, string>() } : undefined;
  const comparisons: Parameters<typeof observedRowChange>[0] = [];
  const emptyComputation = latestEmptyComputation(calls);
  const normalizedRequest = normalizeMention(request);
  const act = actTool && /^(recued-core|kitchen)\/act-on-web-page$/.test(actTool) ? actTool : undefined;
  const searchRequest = act ? requestedSearches(request) : undefined;
  const screenshotRequest = screenshotTool ? requestedPlayerScreenshot(request) : undefined;
  const playbackRequest = screenshotRequest !== undefined || /\b(?:playback|played|playing|buffering|seek(?:ing)?|paused)\b/iu.test(request);
  type CurrentObservation = { position: number; value: Record<string, unknown>;
    fields?: unknown; choices?: BrowserControlItem[]; fullDocument: boolean; editable: boolean;
    linkedReads?: Array<{ do: 'read'; url: string; form: 'text' }>;
    rowChoices?: ReturnType<typeof linkedRowChoices>;
    linkedScope?: NonNullable<ReturnType<typeof linkedTableSelection>>['evidence'] };
  type LinkedCollection = { position: number; origin: string; url: string; source_call: number;
    observation_id: string; headings?: string[]; rows: BrowserLinkedRow[] };
  const latest = new Map<string, CurrentObservation>();
  const latestDocumentControls = new Map<string, CurrentObservation>();
  type PlaybackRead = { step: number; observation_id: string; fullDocument: boolean; players: BrowserPlaybackObservation[] };
  const playbackReads = new Map<string, { source_call: number; url: string; reads: PlaybackRead[] }>();
  const linkedCollections = new Map<string, Map<string, LinkedCollection>>();
  const searchForms = new Map<string, ObservedSearchForm[]>();
  const searchReceipts: BrowserSearchReceipt[] = [];
  const sitemapReads: BrowserSitemapRead[] = [];
  const configurations = new Map<string, NonNullable<ReturnType<typeof configuredView>>>();
  let detailBatch: { page: string; destinations: Set<string>; documents: Map<string, string> } | undefined;
  let groupedControls: ReturnType<typeof groupedControlReads>;
  for (const [index, call] of calls.entries()) {
    if (!trusted(call)) continue;
    const run = call.result;
    const parsed = object(call.args) && run.recipe_id === 'act-on-web-page' ? parseBrowserActSteps(call.args.steps) : undefined;
    if (!parsed?.ok || parsed.steps.some(step => step.do !== 'data')) groupedControls = undefined;
    const postActions = passiveViews(run);
    const steps = review && parsed?.ok && call.status === 'ok' && run.success === true ? parsed.steps : undefined;
    const action = steps && postActions.find(({ value }) => value.action_status === 'acknowledged' && value.view_status === 'fresh'
      && (value.check_status === 'passed' || value.check_status === 'not_requested') && object(value.target)
      && value.target.source === 'kept_read' && steps[Number(value.after_step) - 1]?.do === 'click')?.value;
    const target = action && object(action.target) ? action.target : undefined;
    if (review && steps && action && target?.type === 'submit' && handle(action.current_page)
      && review.reads.get(index)?.page === action.before_page && browserTabKey(action.current_page) === browserTabKey(String(action.before_page))
      && steps.slice(0, Number(action.after_step) - 1).some(step => step.do === 'type')
      && steps.slice(Number(action.after_step)).every(step => step.do === 'wait' || step.do === 'read')) {
      review.submitted.set(index + 1, action.current_page);
    }
    const add = (v: unknown, page: unknown, url: unknown, position: number, observedUrl?: unknown, playbackTail = false) => {
      const read = orderedRead(v);
      if (!object(v) || !read || read.state.source !== 'bridge_read' || !handle(page)) return;
      const order = index * 100 + position;
      const tab = browserTabKey(page);
      const fullDocument = read.state.scope.kind === 'page' || read.state.scope.kind === 'page_text';
      const targets = isBrowserInteractionTargets(v.interaction_targets)
        && (read.state.loading !== true || v.interaction_targets.source_complete === false) ? v.interaction_targets : undefined;
      if (searchRequest && fullDocument && read.state.complete && read.state.loading === false && targets
        && call.status === 'ok' && run.success === true && typeof url === 'string' && v.url === url
        && (v.page === undefined || v.page === page)) searchForms.set(page, observedSearchForms(targets, url));
      if (call.status === 'ok' && run.success === true && read.state.loading === false
        && fullDocument) {
        const sitemap = isBrowserSitemap(v.sitemap) ? v.sitemap : undefined;
        const destination = sitemapAddress(sitemap ? sitemap.document_url : observedUrl);
        const browser = browserPageOwner(page)?.bridge_id;
        if (destination && browser) sitemapReads.push({ url: destination, browser, at: order,
          observation_id: String(read.context.observation_id), sitemap });
      }
      const extraction = v.extraction_targets;
      const linked = act && fullDocument && read.state.complete && read.state.loading === false
        && call.status === 'ok' && run.success === true && isBrowserExtractionTargets(extraction)
        ? extraction.collection : undefined;
      const rows = linked?.linked_rows;
      // Retain list facts from their own documents after navigation retires the controls.
      const address = rows && v.url === url && (v.page === undefined || v.page === page) ? sitemapAddress(url) : undefined;
      if (rows && address && typeof url === 'string') {
        const headings = isBrowserFieldEvidence(v.field_evidence) ? v.field_evidence.items.flatMap(item => {
          const heading = item.fields.text;
          return /^h[1-6]$/.test(item.tag) && heading?.source === 'textContent' && !heading.truncated
            && heading.value.length <= 120 ? [heading.value] : [];
        }).slice(0, 4) : [];
        const collections = linkedCollections.get(tab) ?? new Map<string, LinkedCollection>();
        const key = JSON.stringify([url, headings, rows]);
        const previous = collections.get(key);
        if (!previous || order < previous.position) {
          collections.set(key, { position: order, origin: new URL(address).origin, url, rows, source_call: index + 1,
            observation_id: String(read.context.observation_id), ...(headings.length ? { headings } : {}) });
        }
        linkedCollections.set(tab, collections);
      }
      if (typeof url !== 'string' || url.length > 2_048) return;
      const frame = targets?.frame_documents && namedFrameForRequest(targets.frame_documents, normalizedRequest, page);
      const ownedListing = (v.page === undefined || v.page === page) && (v.url === undefined || v.url === url);
      if (act && calls.length >= 3 && index >= calls.length - 3 && Number.isInteger(position)
        && call.status === 'ok' && run.success === true && !frame && ownedListing && !v.page_range
        && read.state.scope.kind === 'page' && read.state.scope.form === 'outline' && read.state.complete
        && !read.state.truncated && read.state.loading === false && read.state.settled === true
        && (read.state.document_response_status ?? 200) < 400 && typeof v.outline === 'string'
        && index === calls.length - 3 + comparisons.length
        && (position === 21 || parsed?.ok && position === parsed.steps.length)) {
        const receipt = postActions[0]?.value;
        comparisons.push({ page, url, observation: String(read.context.observation_id), outline: v.outline, targets, extraction,
          ...(parsed?.ok ? { steps: parsed.steps } : {}), ...(receipt ? { action: receipt } : {}) });
      }
      const editable = !frame && targets?.items.some(item => !item.disabled && !item.readonly && item.actions.includes('type')) === true;
      // Earlier reads can establish a sequence, but never supply live controls.
      if (review && steps && position === steps.length && steps.at(-1)?.do === 'read' && !frame && ownedListing
        && read.state.scope.kind === 'page' && read.state.scope.form === 'outline' && read.state.complete
        && !read.state.truncated && read.state.loading === false && read.state.settled === true
        && (read.state.document_response_status ?? 200) < 400 && targets?.source_complete && typeof v.outline === 'string') {
        const dialog = targets.scope === 'dialog' && targets.items_complete && editable;
        const click = action && action.current_page === page && action.before_page === page && target?.type === 'button'
          && action.after_step === 1 && steps.slice(1).every(step => step.do === 'wait' || step.do === 'read');
        const kind = dialog && click ? 'open' : targets.scope !== 'page' ? undefined
          : review.submitted.get(index + 1) === page ? 'submit'
          : steps.every(step => step.do === 'wait' || step.do === 'read') ? 'read'
          : click && target?.label === 'Close' ? 'dismiss' : undefined;
        if (kind) review.reads.set(index + 1, { page, observation: String(read.context.observation_id), dialog, action: kind });
      }
      if (read.context.current_for_controls !== true) return;
      const choices = targets && !frame && read.state.loading === false && isBrowserControlEvidence(v.control_evidence)
        ? v.control_evidence.items : undefined;
      const fields = read.state.loading === false && read.context.latest_for_same_scope === true ? v.field_evidence : undefined;
      if (playbackTail && !frame && read.state.complete && (v.page === undefined || v.page === page)
        && (v.url === undefined || v.url === url)) {
        const source_call = index + 1;
        const prior = playbackReads.get(page);
        const group = prior?.source_call === source_call && prior.url === url ? prior : { source_call, url, reads: [] };
        group.reads.push({ step: position, observation_id: String(read.context.observation_id), fullDocument,
          players: isBrowserFieldEvidence(fields) ? fields.playback ?? [] : [] });
        playbackReads.set(page, group);
      }
      const visibleOutput = !frame ? exactVisibleOutput(fields, normalizedRequest) : undefined;
      const requestedOutput = !frame && call.status === 'ok' && run.success === true
        ? browserBlankRequestedOutput(fields, normalizedRequest) : undefined;
      let unconfirmedOutput: Record<string, unknown> | undefined;
      if (requestedOutput) {
        const actionDelivered = parsed?.ok && postActions.some(({ value }) => {
          const step = parsed.steps[Number(value.after_step) - 1];
          return value.action_status === 'acknowledged' && value.view_status === 'fresh'
            && value.current_page === page && Number(value.after_step) < position
            && (step?.do === 'click' || step?.do === 'press');
        });
        const manual = namedManualControl(v, targets, normalizedRequest);
        if (actionDelivered || manual) {
          unconfirmedOutput = { label: requestedOutput.label, state: 'unconfirmed', source: requestedOutput.value.source,
            report: `No new ${requestedOutput.name} was confirmed.`, ...(manual ? { manual_control: manual } : {}) };
        }
      }
      const focus = frame ? { frame_to_inspect: { frame_path: frame.frame_path, inspect: { page: frame.page },
        note: 'Inspect this document for its own refs before selecting a control inside the requested frame.' } } : {};
      const jsonRows = targets?.items_complete && !frame && fullDocument && read.state.complete && !read.state.truncated
        && read.state.loading === false && read.state.settled === true
        ? observedJsonRowInput(v.outline, targets.items) : undefined;
      const value = { ...focus, ...(visibleOutput ? { visible_output: visibleOutput } : {}),
        ...(unconfirmedOutput ? { unconfirmed_output: unconfirmedOutput } : {}),
        ...(jsonRows ? { json_row_input: jsonRows } : {}),
        source_call: index + 1, observation_id: read.context.observation_id, page, url, read_state: read.state,
        ...(targets && !frame ? { interaction_targets: { ...targets, items: targets.items.map(item => ({ ...item, target: { page, ref: item.ref } })) } } : {}) };
      const selection = !frame && rows && address && linked?.table_fields
        ? linkedTableSelection(request, linked.table_fields, rows) : undefined;
      const linkedReads = !frame ? (selection?.rows ?? rows)?.map(({ url }) => ({ do: 'read' as const, url, form: 'text' as const })) : undefined;
      const rowChoices = !frame && ownedListing && read.state.settled === true
        && (read.state.document_response_status ?? 200) < 400 && rows ? linkedRowChoices(rows, targets, linked?.table_fields?.display) : undefined;
      const observation = { position: order, value, fields, choices, fullDocument, editable, linkedReads, rowChoices,
        ...(selection ? { linkedScope: selection.evidence } : {}) };
      if (!latest.has(tab) || latest.get(tab)!.position <= order) latest.set(tab, observation);
      if (fullDocument && targets?.items.length && !frame && read.state.loading === false
        && (latestDocumentControls.get(tab)?.position ?? -1) <= order) latestDocumentControls.set(tab, observation);
    };
    for (const { value } of postActions) {
      if (!object(value.view)) continue;
      const view = value.view;
      if (searchRequest && parsed?.ok && value.action_status === 'acknowledged' && value.view_status === 'fresh'
        && value.transition === 'new_document' && handle(value.before_page) && handle(value.current_page)
        && view.page === value.current_page && browserTabKey(value.before_page) === browserTabKey(value.current_page)
        && typeof view.url === 'string' && Number.isSafeInteger(value.after_step)) {
        const read = orderedRead(view);
        const forms = searchForms.get(value.before_page);
        if (forms?.length && read?.state.source === 'bridge_read' && read.state.complete && read.state.loading === false
          && ['page', 'page_text'].includes(read.state.scope.kind)) {
          const receipt = searchReceipt(forms, parsed.steps, { step: Number(value.after_step), page: value.current_page, url: view.url,
            source_call: index + 1, observation_id: String(read.context.observation_id) });
          if (receipt && !searchReceipts.some(observed => observed.source_call === receipt.source_call
            && observed.step === receipt.step && observed.page === receipt.page)) searchReceipts.push(receipt);
        }
      }
      add(value.view, value.view.page, value.view.url,
        value.view_after_reads === true ? finalBrowserViewPosition : Number(value.after_step ?? value.step) + 0.5);
      if (call.status !== 'ok' || run.success !== true) continue;
      const observation = configuredView(value, parsed, index + 1);
      if (!observation) continue;
      const key = JSON.stringify([observation.page, observation.action_label, observation.choices]);
      configurations.delete(key);
      configurations.set(key, observation);
    }
    if (run.success !== true || !object(run.output) || !Array.isArray(run.output.render)) continue;
    const previousDetails = detailBatch;
    if (!parsed?.ok || parsed.steps.some(step => step.do !== 'data')) detailBatch = undefined;
    const readsOnly = parsed?.ok && parsed.steps.every(step => step.do === 'read');
    const playbackTailStart = playbackRequest && call.status === 'ok' && parsed?.ok
      ? parsed.steps.findLastIndex(step => step.do !== 'read') + 2 : Infinity;
    const passiveDetails = call.status === 'ok' && parsed?.ok && parsed.steps.every(step => step.do === 'data'
      || step.do === 'read' || step.do === 'table' && step.choices === undefined);
    for (const row of run.output.render) {
      if (!object(row) || row.type !== 'json' || !object(row.data)) continue;
      const root = row.data;
      if (run.recipe_id !== 'act-on-web-page') add(root, root.page, root.url, 21, root.url);
      else if (parsed?.ok && Array.isArray(root.tabs)) {
        if (act && call.status === 'ok') groupedControls = groupedControlReads(root, parsed.steps, act) ?? groupedControls;
        const origin = object(call.args) && handle(call.args.page) ? call.args.page : undefined;
        const addressReads = passiveDetails && origin && parsed.steps.every(step => step.do === 'data' || step.url !== undefined);
        const destinations = new Map<string, string>();
        const documents = new Map<string, string>();
        const revisited = new Set<number>();
        for (const tab of root.tabs) {
          if (!object(tab) || !Array.isArray(tab.reads)) continue;
          const observedPage = handle(tab.page) ? tab.page : undefined;
          const observedAddress = passiveDetails && observedPage ? sitemapAddress(tab.url) : undefined;
          for (const read of tab.reads) {
            if (!object(read) || !Number.isSafeInteger(read.step)) continue;
            const ordinal = Number(read.step);
            const step = parsed.steps[ordinal - 1];
            if (observedPage && observedAddress && step && step.do !== 'data') {
              if (addressReads && sitemapAddress(step.url) === observedAddress) {
                destinations.set(browserTabKey(observedPage), observedAddress);
                documents.set(observedPage, observedAddress);
              }
              if (step.page === observedPage && previousDetails?.documents.get(observedPage) === observedAddress) {
                revisited.add(ordinal);
              }
            }
            if (step?.do !== 'read') continue;
            // Only a single, address-bound read in a read-only batch can borrow
            // the tab's final URL for a receipt without its own sitemap identity.
            const requested = readsOnly && tab.reads.length === 1 ? sitemapAddress(step.url) : undefined;
            const observed = requested !== undefined && requested === sitemapAddress(tab.url) ? tab.url : undefined;
            add(read, tab.page, tab.url, ordinal, observed, ordinal >= playbackTailStart);
          }
        }
        if (origin && destinations.size >= 2 && !destinations.has(browserTabKey(origin))) {
          detailBatch = { page: origin, destinations: new Set(destinations.values()), documents };
        } else if (previousDetails && revisited.size && parsed.steps.every((step, index) => step.do === 'data' || revisited.has(index + 1))) {
          // A follow-up addressed by the live detail documents still belongs to the earlier fanout.
          detailBatch = previousDetails;
        }
      }
    }
  }
  const sitemapTraversal = sitemapTraversalCoverage(sitemapReads);
  const nativeForm = currentNativeForm(calls);
  if (!latest.size && !emptyComputation && !sitemapTraversal && !nativeForm) return;
  const pages: Record<string, unknown>[] = [];
  const result: { pages: Record<string, unknown>[]; [key: string]: unknown; omitted_tabs: number } = { pages, omitted_tabs: latest.size,
    ...(sitemapTraversal ? { sitemap_traversal: sitemapTraversal } : {}),
    note: 'Latest retained observations, not guaranteed live state. Copy each control\'s full target.page and target.ref together; never shorten a document handle or substitute its URL. Actions describe this capture, not permission. Counts are scoped; incomplete sources do not prove absence. Control contexts name containing records; position is captured sibling order and ordinal is literal displayed rank, not score order. Containment alone proves neither task identity nor persistence. view_ref and field_refs reference identical retained content in this packet. Existing guards apply.' };
  if (groupedControls && JSON.stringify({ ...result, grouped_control_reads: groupedControls }).length <= 5_400) {
    result.grouped_control_reads = groupedControls;
  }
  // Preserve the current listing for pending edits and exact row choices when
  // detail tabs would fill the available observation slots.
  const originObservation = detailBatch ? latest.get(browserTabKey(detailBatch.page)) : undefined;
  const listingChoices = new Set(originObservation?.rowChoices?.map(row => row.url));
  const linkedFanout = detailBatch && [...detailBatch.destinations].every(url => listingChoices.has(url));
  const retainedOrigin = originObservation?.value.page === detailBatch?.page
    && originObservation?.fullDocument && (originObservation.editable || originObservation.linkedScope || linkedFanout)
    ? originObservation : undefined;
  const recent = [...latest.values()].sort((a, b) => b.position - a.position);
  const namedAddresses = new Set((act ? namedPageAddresses(request) : []).flatMap(address => sitemapAddress(address) ?? []));
  const named = recent.filter(({ value }) => {
    const address = sitemapAddress(value.url);
    return address !== undefined && namedAddresses.has(address);
  });
  const [jsonDestination, otherJsonDestination] = named.filter(({ value, fullDocument }) => {
    const state = value.read_state, targets = value.interaction_targets;
    return fullDocument && isBrowserReadState(state) && state.complete && state.settled === true && !state.loading && !state.truncated
      && (state.document_response_status ?? 200) < 400
      && object(targets) && targets.source_complete === true && targets.items_complete === true
      && Array.isArray(targets.items) && targets.items.filter(isJsonTextArea).length === 1;
  });
  const requestedDestination = jsonDestination && !otherJsonDestination && !named.some(observation =>
    observation !== jsonDestination && sitemapAddress(observation.value.url) === sitemapAddress(jsonDestination.value.url)) ? jsonDestination : undefined;
  const selection = act ? terminalDataDocument(calls) : undefined;
  const observedSelection = selection ? latest.get(browserTabKey(selection.page)) : undefined;
  const selected = observedSelection && selection && observedSelection.value.page === selection.page
    && typeof observedSelection.value.url === 'string' && browserAddressesMatch(observedSelection.value.url, selection.url)
    ? observedSelection : undefined;
  // The chosen document and a user-named entry form stay available when
  // independent detail tabs would otherwise occupy every observation slot.
  const ordered = new Set([requestedDestination, selected, retainedOrigin, ...recent]);
  for (const observation of ordered) {
    if (!observation) continue;
    const { value: observed, fullDocument, rowChoices } = observation;
    const base = observation === requestedDestination ? { ...observed, requested_json_destination: true } : observed;
    if (pages.length === 3) break;
    const listing: Record<string, unknown> | undefined = rowChoices && !observation.linkedScope ? { ...base, linked_row_choices: { rows: rowChoices,
      note: 'For one selected action, use the displayed rows to choose and click its ref on this listing. Read details only for missing facts. When the site shares a selection across tabs, select the chosen row here before continuing.' } } : undefined;
    const shown = listing && JSON.stringify({ ...result, pages: [...pages, listing] }).length <= 6_000 ? listing : base;
    const withSelection = observation === selected && selection ? { ...shown, selected_by_data: {
      title: selection.title, source_call: selection.source_call, step: selection.step, click_args: selection.click_args,
      note: 'This is the observed document for the computed record. For a click on the selected result, use click_args with an exact control label or observed selector.',
    } } : undefined;
    const value: Record<string, unknown> = withSelection && JSON.stringify({ ...result, pages: [...pages, withSelection] }).length <= 6_000
      ? withSelection : shown;
    if (JSON.stringify({ ...result, pages: [...pages, value] }).length > 6_000) continue;
    const targets = value.interaction_targets;
    const controls = latestDocumentControls.get(browserTabKey(String(value.page)))?.value;
    // A scoped read may supply a fresh fact without observing the document's controls.
    // These controls keep their own observation identity and must have survived invalidation.
    const withControls = !fullDocument && !value.frame_to_inspect && object(value.read_state)
      && value.read_state.loading === false && (!object(targets) || Array.isArray(targets.items) && targets.items.length === 0)
      && controls && controls.page === value.page && controls.url === value.url
      ? { ...value, interaction_targets: controls.interaction_targets,
        controls_observation: { source_call: controls.source_call, observation_id: controls.observation_id } } : undefined;
    pages.push(withControls && JSON.stringify({ ...result, pages: [...pages, withControls] }).length <= 6_000
      ? withControls : value);
    result.omitted_tabs--;
  }
  if (review && pages.some(page => page.page === review.reads.get(calls.length)?.page && page.source_call === calls.length)) {
    const evidence = dialogReadback(review.reads, review.submitted, calls.length);
    if (evidence && JSON.stringify({ ...result, dialog_readback: evidence }).length <= 6_000) result.dialog_readback = evidence;
  }
  if (nativeForm) {
    const existing = pages.find(page => page.page === nativeForm.page && page.url === nativeForm.url);
    if (existing) {
      const proposal = { ...existing, native_form: nativeForm.native_form, native_form_source_call: nativeForm.source_call };
      if (JSON.stringify({ ...result, pages: pages.map(page => page === existing ? proposal : page) }).length <= 5_400) {
        Object.assign(existing, proposal);
      }
    } else if (pages.length < 3 && JSON.stringify({ ...result, pages: [...pages, nativeForm] }).length <= 5_400) pages.push(nativeForm);
  }
  const priorConfigurations = [...configurations.values()].filter(observation => pages.some(page => page.page === observation.page))
    .slice(-4).map(({ page: _page, ...observation }) => observation);
  if (priorConfigurations.length) {
    result.configuration_views = { observations: priorConfigurations,
      note: 'Use the capture that follows the requested result-producing action for each set of choices. An earlier result remains available after later settings changes.' };
    if (JSON.stringify(result).length > 5_400) delete result.configuration_views;
  }
  for (const page of pages) {
    const targets = page.interaction_targets;
    if (!object(targets) || !Array.isArray(targets.items)) continue;
    if (targets.captured_editable_fields === 0) {
      const multiple = targets.items.some(item => item.multiple === true);
      page.typing_context = { observed_editable_fields: 0, type_step_supported_by_capture: false, capture_only: true,
        note: multiple ? 'Select all requested files together with one upload step and files containing their exact canonical file_refs. Separate uploads replace the selection.'
          : Number(targets.captured_upload_fields) > 0
            ? 'This capture supports upload, not type, for its file input. Use an exact current-turn attachment file_ref with do:upload and the owning page/ref. Incomplete coverage does not prove other fields absent.'
            : 'This capture supports no type step. Obtain an observed editable target before authoring type; never invent a field ref or selector from the task or tool examples. If navigation is needed, choose an observed link; otherwise obtain the missing field evidence. Incomplete coverage does not prove fields are absent from the live page.' };
      if (JSON.stringify(result).length > 6_000) delete page.typing_context;
    }
    const editor = targets.items.find(item => item.actions.includes('type') && ['', 'true'].includes(String(item.contenteditable).toLowerCase()));
    if (editor !== undefined) {
      page.editor_context = {
        read: { tool: 'recued-core/read-web-element', args: { page: page.page, ref: editor.ref, form: 'html' } },
        note: 'For a partial edit that preserves formatting or links, read the editor as HTML first. Use a matching editor_editing target with plain replacement text. Typing into the whole editor replaces its contents with literal text.',
      };
      if (JSON.stringify(result).length > 6_000) delete page.editor_context;
    }
    const dragSources = targets.items.filter(item => item.actions.includes('drag'));
    const selectedText = dragSources.some(item => item.drag_selection === true);
    if (selectedText) {
      page.selection_context = 'On a drag_selection target, extend the highlight with do:click, modifiers:["Shift"], and point. A Shift-drag in prose uses two points on the same element. To move the selection, use do:drag with its ref and a separate drop target on this page.';
      if (JSON.stringify(result).length > 6_000) delete page.selection_context;
    }
    if (Number(targets.captured_drag_sources) > 0 && (!selectedText || dragSources.some(item => item.draggable === true))) {
      page.drag_context = 'Use do:drag with the draggable ref and drop:{ref} or drop:{selector} on the same page. Choose the destination by its label in drag_destinations. For further selector evidence use read-web-element with form:html.';
      if (JSON.stringify(result).length > 6_000) delete page.drag_context;
    }
  }
  if (emptyComputation) {
    result.latest_computation = emptyComputation;
    if (JSON.stringify(result).length > 6_000) delete result.latest_computation;
  }
  result.collection_limits = { max_pages: BROWSER_COLLECT_MAX_PAGES, max_items: BROWSER_COLLECT_MAX_ITEMS, max_seconds: BROWSER_COLLECT_MAX_SECONDS };
  if (JSON.stringify(result).length > 6_000) delete result.collection_limits;
  for (const page of pages) {
    const tab = browserTabKey(String(page.page));
    const observation = latest.get(tab);
    const forms = handle(page.page) ? searchForms.get(page.page) : undefined;
    let searchProgress: ReturnType<typeof browserSearchProgress>;
    if (act && searchRequest && forms?.length && handle(page.page) && object(page.interaction_targets)
      && Array.isArray(page.interaction_targets.search_forms)) {
      const receipts = searchReceipts.filter(receipt => browserTabKey(receipt.page) === tab);
      searchProgress = browserSearchProgress(searchRequest, forms, receipts, page.page, act);
      if (searchProgress) {
        page.search_progress = searchProgress;
        if (JSON.stringify(result).length > 6_000) {
          delete page.search_progress;
          searchProgress = undefined;
        }
      }
    }
    const matches = titlesInRequestOrder(observation?.fields, normalizedRequest);
    if (matches) {
      page.titles_in_request_order = matches;
      if (JSON.stringify(result).length > 6_000) delete page.titles_in_request_order;
    }
    const address = !page.frame_to_inspect ? sitemapAddress(page.url) : undefined;
    const collections = address ? linkedCollections.get(tab) : undefined;
    if (address && collections && collections.size > 1 && !observation?.linkedScope) {
      const origin = new URL(address).origin;
      const observations = [...collections.values()].filter(collection => collection.origin === origin)
        .sort((first, second) => first.position - second.position).slice(-3)
        .map(({ position: _position, origin: _origin, ...capture }) => capture);
      if (observations.length > 1) {
        page.linked_collections = { observations,
          note: 'Each capture has its own displayed rows and order. Apply the requested selection within each relevant capture. Batch only the selected URLs as read steps on this page and match each detail by its URL.' };
        if (JSON.stringify(result).length <= 6_000) {
          const browser = browserPageOwner(page.page)?.bridge_id;
          if (searchProgress && act && browser && handle(page.page)) {
            const observed = new Set(sitemapReads.filter(read => read.browser === browser).map(read => read.url));
            const detail = rankedSearchDetailProgress(request, searchProgress, observations, observed, page.page, act);
            if (detail) {
              page.search_progress = detail;
              if (JSON.stringify(result).length > 6_000) page.search_progress = searchProgress;
            }
          }
          continue;
        }
        delete page.linked_collections;
      }
    }
    const steps = observation?.linkedReads?.filter(step => !detailBatch || page.page !== detailBatch.page
      || !detailBatch.destinations.has(sitemapAddress(step.url) ?? ''));
    if (observation?.linkedScope && steps) {
      page.linked_detail_scope = { ...observation.linkedScope, unread_matches: steps.length };
      if (JSON.stringify(result).length > 6_000) delete page.linked_detail_scope;
    }
    if (act && steps?.length && !page.linked_row_choices && parseBrowserActSteps(steps, { page: page.page }).ok) {
      page.linked_read = { tool: act, args: { page: page.page, steps },
        note: observation?.linkedScope
          ? 'Read these observed matches together in listing order. Apply any other requested criteria before dispatch.'
          : 'For linked-page contents, read the requested destinations as URL steps in one batch. Keep only requested destinations in the required order.' };
      if (JSON.stringify(result).length > 6_000) delete page.linked_read;
    }
  }
  if (!pages.length && !result.latest_computation && !sitemapTraversal) return;
  const context = act ? addControlCallExamples(result, act, attachments) : result;
  for (const page of pages) {
    const tab = browserTabKey(String(page.page));
    const choices = (page.controls_observation ? latestDocumentControls : latest).get(tab)?.choices;
    const targets = page.interaction_targets;
    if (!choices?.length || !object(targets) || !Array.isArray(targets.items)) continue;
    let kept = false;
    const grouped = choices.filter(item => item.native && !item.disabled && item.kind === 'select').length > 1;
    page.choice_note = grouped
      ? 'Set all requested choices for one configuration before running its preview or other confirming action. A change may update dependent choices. Use the updated selections and retain the observed result for each completed configuration.'
      : 'Use the enabled options from the control observation. If an action changes dependent choices, observe the updated options before selecting one. alternative_steps shows each listed change separately.';
    for (const item of targets.items.filter(object)) {
      const choice = currentChoiceState(item, choices);
      if (!choice) continue;
      if (grouped && item.tag === 'select') delete choice.alternative_steps;
      item.choice_state = choice;
      // Leave room for native document handles and their guidance.
      if (JSON.stringify(context).length > 5_400) delete item.choice_state;
      else kept = true;
    }
    if (!kept) delete page.choice_note;
    if (grouped && act) {
      const progress = requestedConfigurations(page, choices, normalizedRequest, [...configurations.values()], act);
      if (progress) {
        page.configuration_progress = progress;
        if (JSON.stringify(context).length > 5_400) delete page.configuration_progress;
      }
    }
  }
  if (playbackRequest) {
    const screenshotTargets: Array<{ page: Record<string, unknown>; player: BrowserPlaybackObservation }> = [];
    for (const page of pages) {
      const observation = latest.get(browserTabKey(String(page.page)));
      if (!observation || observation.value.page !== page.page) continue;
      const group = playbackReads.get(String(page.page));
      const byRef = new Map<string, BrowserPlaybackObservation & { observation_id: string; step: number }>();
      if (group && group.source_call === page.source_call && group.url === page.url && group.reads.length > 1) {
        for (const read of group.reads.sort((a, b) => a.step - b.step)) {
          if (read.fullDocument) byRef.clear();
          for (const player of read.players) byRef.set(player.ref, { ...player, observation_id: read.observation_id, step: read.step });
        }
      }
      const batch = byRef.size > 0 && byRef.size <= 6 ? [...byRef.values()] : undefined;
      const captured = batch ?? (isBrowserFieldEvidence(observation.fields) ? observation.fields.playback : undefined);
      if (!captured?.length) continue;
      const players = captured.map(player => ({
        ...player,
        ...(player.observed_continuous_playback_seconds === undefined && player.played_media_ranges?.length ? {
          longest_played_range_seconds: Math.round(Math.max(...player.played_media_ranges.map(([start, end]) => end - start)) * 1000) / 1000,
        } : {}),
      }));
      if (screenshotRequest) for (const player of players) {
        if (player.kind === 'video' && player.label && mentions(normalizedRequest, player.label)) screenshotTargets.push({ page, player });
      }
      page.media_playback = { players,
        note: 'Identify the clip by its player label and loaded source. Observed continuous playback is the longest uninterrupted span at normal speed seen for that source. '
          + 'The playhead position is a timestamp. Played ranges can join across pauses.'
          + (actTool ? ' For players running together, use one wait with playback_players:[{ref}, ...], playback_seconds and a shared seconds timeout. Compare the duration with the requested material on each player.' : '')
          + (batch ? ' Each player was observed at its listed read step.' : '') };
      if (JSON.stringify(context).length > 5_400) delete page.media_playback;
    }
    const target = screenshotTargets.length === 1 ? screenshotTargets[0] : undefined;
    if (target && screenshotTool && screenshotRequest && object(target.page.media_playback)) {
      const { player, page } = target;
      const observation = latest.get(browserTabKey(String(page.page)));
      const { filename, minimum, paused } = screenshotRequest;
      const ready = isBrowserFieldEvidence(observation?.fields) && observation.fields.complete
        && (!paused || player.state === 'paused')
        && (minimum === undefined || (player.observed_continuous_playback_seconds ?? -1) >= minimum);
      const saved = calls.some(call => call.tool_name === screenshotTool && call.status === 'ok'
        && call.tier === 2 && object(call.result) && call.result.recipe_id === 'save-web-screenshot' && call.result.success === true
        && object(call.args) && call.args.page === page.page && call.args.ref === player.ref && call.args.filename === filename
        && (call.args.capture === undefined || call.args.capture === '' || call.args.capture === 'page' || call.args.capture === 'element'));
      if (ready && !saved) {
        const media = target.page.media_playback;
        media.screenshot = { tool: screenshotTool, args: { page: page.page, ref: player.ref, capture: 'element', filename } };
        if (JSON.stringify(context).length > 5_400) delete media.screenshot;
      }
    }
  }
  const change = observedRowChange(comparisons);
  if (change) {
    const page = pages.find(item => item.observation_id === change.after_observation && item.source_call === calls.length);
    if (page && JSON.stringify(change).length <= 600) {
      page.observed_row_change = change;
      if (JSON.stringify(context).length > 6_000) delete page.observed_row_change;
    }
  }
  return context;
};

/** Elide only byte-identical passive view copies within one retained host
 * result, after ordering. The full canonical view stays in the same packet;
 * every action/check/progress receipt and the stored audit remain unchanged. */
export const compactBrowserPassiveViews = (calls: readonly ChatPriorToolCall[]) => {
  let copies = 0, chars = 0;
  const projected = calls.map((call, index) => {
    if (!trusted(call)) return call;
    const seen = new Map<string, { observation_id: string; path: string }>();
    const duplicates: Array<{ path: Array<string | number>; ref: { observation_id: string; path: string } }> = [];
    for (const { value, path } of passiveViews(call.result)) {
      const view = value.view, read = orderedRead(view);
      if (!read) continue;
      const signature = JSON.stringify(view), reference = seen.get(signature);
      if (reference) duplicates.push({ path, ref: reference });
      else seen.set(signature, { observation_id: String(read.context.observation_id),
        path: `/prior_tool_calls/${index}/result/${[...path, 'view'].join('/')}` });
    }
    if (!duplicates.length) return call;
    let result: Record<string, unknown>;
    // The engine and promoted header can share the same wrapper by reference.
    // Break those aliases as the outgoing JSON does before replacing a copy;
    // structuredClone would preserve them and could remove the canonical view.
    try { result = JSON.parse(JSON.stringify(call.result)) as Record<string, unknown>; } catch { return call; }
    for (const duplicate of duplicates) {
      let at: unknown = result;
      for (const key of duplicate.path) at = object(at) || Array.isArray(at) ? (at as Record<string | number, unknown>)[key] : undefined;
      if (!object(at) || !object(at.view)) continue;
      const originalSize = JSON.stringify(at.view).length;
      if (JSON.stringify(duplicate.ref).length + 16 >= originalSize) continue;
      delete at.view; at.view_ref = duplicate.ref;
      copies++; chars += originalSize - JSON.stringify(duplicate.ref).length - 4;
    }
    return { ...call, result };
  });
  return { calls: projected, copies, chars };
};

/** Reuse identical fields of an explicit read in this same successful batch.
 * Keep the passive view's own coverage/order and every action/check receipt.
 * These references assert byte equality, not readiness or application success. */
export const compactBrowserReadFields = (calls: readonly ChatPriorToolCall[]) => {
  let copies = 0, chars = 0;
  const fields = ['outline', 'control_evidence', 'field_evidence', 'extraction_targets', 'interaction_targets'] as const;
  const projected = calls.map((call, index) => {
    if (!trusted(call) || call.result.success !== true || call.result.recipe_id !== 'act-on-web-page'
      || !object(call.args) || !object(call.result.output) || !Array.isArray(call.result.output.render)) return call;
    const parsed = parseBrowserActSteps(call.args.steps);
    if (!parsed.ok) return call;
    const reads: Array<{ value: Record<string, unknown>; page: string; url: string; step: number; path: string }> = [];
    call.result.output.render.forEach((row, i) => {
      if (!object(row) || row.type !== 'json' || !object(row.data) || !Array.isArray(row.data.tabs)) return;
      row.data.tabs.forEach((tab, j) => {
        if (!object(tab) || !handle(tab.page) || typeof tab.url !== 'string' || !Array.isArray(tab.reads)) return;
        for (const [k, read] of tab.reads.entries()) {
          const state = orderedRead(read);
          if (!object(read) || !state || state.state.source !== 'bridge_read' || state.state.loading !== false
            || state.state.scope.kind === 'unknown' || !Number.isSafeInteger(read.step)
            || read.page !== undefined && read.page !== tab.page || read.url !== undefined && read.url !== tab.url
            || parsed.steps[Number(read.step) - 1]?.do !== 'read') continue;
          reads.push({ value: read, page: tab.page, url: tab.url, step: Number(read.step),
            path: `/prior_tool_calls/${index}/result/output/render/${i}/data/tabs/${j}/reads/${k}` });
        }
      });
    });
    const edits: Array<{ path: Array<string | number>; refs: Record<string, { observation_id: string; path: string }> }> = [];
    for (const { value, path } of passiveViews(call.result)) {
      const view = value.view, state = orderedRead(view);
      if (!object(view) || !state || state.state.source !== 'bridge_read' || state.state.loading !== false) continue;
      const source = [...reads].reverse().find(read => read.page === view.page && read.url === view.url
        && read.step > Number(value.after_step ?? value.step)
        && JSON.stringify(orderedRead(read.value)!.state.scope) === JSON.stringify(state.state.scope));
      if (!source) continue;
      const refs: Record<string, { observation_id: string; path: string }> = {};
      for (const key of fields) {
        if (view[key] === undefined || JSON.stringify(view[key]) !== JSON.stringify(source.value[key])) continue;
        const ref = { observation_id: String(orderedRead(source.value)!.context.observation_id), path: `${source.path}/${key}` };
        if (JSON.stringify(view[key]).length > JSON.stringify(ref).length + key.length + 32) refs[key] = ref;
      }
      if (Object.keys(refs).length) edits.push({ path, refs });
    }
    if (!edits.length) return call;
    let result: Record<string, unknown>;
    try { result = JSON.parse(JSON.stringify(call.result)) as Record<string, unknown>; } catch { return call; }
    let count = 0;
    for (const edit of edits) {
      let at: unknown = result;
      for (const key of edit.path) at = object(at) || Array.isArray(at) ? (at as Record<string | number, unknown>)[key] : undefined;
      if (!object(at) || !object(at.view)) continue;
      for (const key of Object.keys(edit.refs)) { delete at.view[key]; count++; }
      at.view.field_refs = edit.refs;
    }
    const saved = JSON.stringify(call.result).length - JSON.stringify(result).length;
    if (saved <= 0) return call;
    copies += count; chars += saved;
    return { ...call, result };
  });
  return { calls: projected, copies, chars };
};
