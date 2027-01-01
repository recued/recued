import { BROWSER_DATA_REF, BRIDGE_PAGE_CHANGED_MESSAGE, BRIDGE_PAGE_GONE_MESSAGE, bridgeElementChangedMessage, isBrowserReadState, isBrowserSourceIssues, isBrowserPostActionState, isBrowserExtractionTargets, parseBrowserActSteps, readBrowserFailure,
  type BrowserPostActionState, type BrowserConditionFailure, type BrowserReadinessFailure, type BrowserFailureObservation, type BrowserControlCorrection, type BrowserFailureDetails, BROWSER_TOOLKIT_RECIPE_SLUGS } from '@recued/contracts';
import { browserAgentGuidance } from './browser-agent-guidance.js';
import { beforeChangeStop, submissionStop } from './bridges/browser-submission.js';
import { collectionSourceCounts } from './bridges/browser-data-store.js';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

const declaredCellsNote = 'Match all requested declared header labels within one declared_cells record to get its value. columns and rows give the displayed grid positions.';

/** The native prompt presents the declared associations and displayed grid as
 *  distinct evidence. The recipe result still carries its positional schema. */
export const projectBrowserTableViews = (result: unknown): unknown => {
  if (!object(result) || result.success !== true || !['act-on-web-page', 'read-web-table'].includes(String(result.recipe_id))
    || !object(result.output) || !Array.isArray(result.output.render)) return result;
  let changed = false;
  const tableView = (table: unknown): unknown => {
    if (!object(table) || !Array.isArray(table.declared_cells) || !table.declared_cells.length
      || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return table;
    const { declared_cells, columns, rows, cell_headers: _headers, data_columns: _dataColumns, ...metadata } = table;
    changed = true;
    return { declared_cells, declared_cells_note: declaredCellsNote, visual_grid: { columns, rows }, ...metadata };
  };
  const render = result.output.render.map(section => {
    if (!object(section) || section.type !== 'json' || !object(section.data)) return section;
    const data = section.data;
    if (result.recipe_id === 'read-web-table') return { ...section, data: tableView(data) };
    if (!Array.isArray(data.tabs)) return section;
    const tabs = data.tabs.map(tab => object(tab) && Array.isArray(tab.reads) ? {
      ...tab, reads: tab.reads.map(read => object(read) && object(read.table) ? { ...read, table: tableView(read.table) } : read),
    } : tab);
    return { ...section, data: { ...data, tabs } };
  });
  if (!changed) return result;
  const guidance = result.browser_guidance;
  const tableGuidance = object(guidance) && object(guidance.result_use) && guidance.result_use.table_rows_returned === true
    ? { ...guidance, result_use: { ...guidance.result_use, note: declaredCellsNote } } : undefined;
  return { ...result, output: { ...result.output, render },
    ...(tableGuidance ? { browser_guidance: tableGuidance } : {}) };
};

const readCursor = (value: unknown): Record<string, unknown> | undefined => {
  if (!object(value) || value.do !== 'read' || typeof value.page !== 'string' || /^https?:/i.test(value.page)) return undefined;
  const parsed = parseBrowserActSteps([value]);
  if (!parsed.ok) return undefined;
  const { do: _operation, ...cursor } = parsed.steps[0]!;
  return cursor;
};

// Legacy Bridge messages still drive host ref/delivery checks. Only their
// agent projection loses the follow-up instruction; the stored error is intact.
const factualFailureMessage = (message: string): string => {
  const prefix = /^(Stopped at step \d+ of \d+: )?/.exec(message)![0];
  let body = message.slice(prefix.length);
  if (body.startsWith(BRIDGE_PAGE_CHANGED_MESSAGE)) body = 'The referenced element changed since the recorded observation.' + body.slice(BRIDGE_PAGE_CHANGED_MESSAGE.length);
  else if (body.startsWith(BRIDGE_PAGE_GONE_MESSAGE)) body = 'The referenced page document is no longer available.' + body.slice(BRIDGE_PAGE_GONE_MESSAGE.length);
  else if (/^e\d+ now shows /.test(body)) body = body.replace(/^(e\d+ now shows .*: the page changed it since it was inspected)\. Inspect it again\./s, '$1.');
  else if (body.startsWith('The page is still loading and did not establish one stable visible field;')) body = body.replace(
    'The page is still loading and did not establish one stable visible field; inspect it again and use its current ref.',
    'The loading page did not establish one stable visible field.');
  else if (body.startsWith('This URL now continues on ')) body = body.replace(' Read that page and use its current refs.', '');
  else if (body.startsWith('The tab opened, but its page ')) body = body.replace(
    /^The tab opened, but its page (had not finished loading|could not be read yet)\. List the tabs, or inspect it, before opening it again\./,
    'The tab opened, but its page $1.');
  return prefix + body;
};

// Only Bridge's unquoted destination descriptions establish an address change.
// Two identical quoted labels can also mean that a different attribute changed.
const linkRefusalMessage = (error: Record<string, unknown>): string | undefined => {
  if (error.code !== 'DOM_SELECTOR_NOT_FOUND' || typeof error.message !== 'string' || !object(error.source)
    || !['dom-act', 'dom-click'].includes(String(error.source.ingredient_slug))) return;
  const match = /^(Stopped at step \d+ of \d+: )?(e\d+) now shows /.exec(error.message);
  if (!match) return;
  const [, prefix = '', ref] = match;
  const raw = prefix + bridgeElementChangedMessage(ref!, 'a different link destination', 'the original one');
  if (!error.message.startsWith(raw)) return;
  return prefix + `The destination of link ${ref} changed. Nothing was clicked in this step.` + error.message.slice(raw.length);
};

// Chat's appearance rewrite (`dialogAppearance` in browser-tool-arguments.ts)
// puts this probe before a plain opening click. browser-dialog-recovery.test.ts
// builds the stop from the probe the rewrite inserts, so the two cannot drift.
const clearPageProbe = { selector: 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]', timeout_ms: 1 } as const;

// Explain the check separately from the operation. Only the validated host
// observation for this result can establish a readable dialog. A page cover
// can also restrict control scope, but has a different outline header.
function browserCheckMessage(message: string, details: BrowserFailureDetails): string | undefined {
  const { batch_progress: batch, check_failure: check, click_obstruction: obstruction, post_action: post } = details;
  if (!batch) return;
  if (post?.submission && (post.after_step === batch.failed_step
    || post.submission.reason === 'saved_state_unverified' && post.after_step + 1 === batch.failed_step)) return;
  const prefix = `Stopped at step ${batch.failed_step} of ${batch.total_steps}: `;
  if (!message.startsWith(prefix)) return;
  const effect = batch.effects.find(item => item.step === post?.after_step);
  const observation = post ?? details.failure_observation;
  const view = observation?.view_status === 'fresh' && observation.current_page === batch.current_page
    && batch.page_state === 'ready' && observation.view?.read_state.loading === false ? observation.view : undefined;
  const dialog = view && (view.control_evidence?.scope === 'dialog' || view.interaction_targets?.scope === 'dialog')
    && view.outline.startsWith('(A dialog is open');
  const location = post ? 'browser_state.view' : 'browser_observation.view';
  const readback = `A dialog is open. Read its displayed values in ${location} before acting again`;
  const verify = `If verifying, compare the displayed values in ${location} with the request and answer if complete`;
  // A dialog already on screen stops the rewritten batch at its probe, before
  // the click. The probe's own visible count is the evidence; a non-modal
  // dialog has no dialog header in the outline. Report it as the covered
  // click it replaces, not as a wait the model did not write.
  if (check?.until === 'gone' && check.selector === clearPageProbe.selector && check.timeout_ms === clearPageProbe.timeout_ms
    && check.step === 1 && batch.failed_step === 1 && batch.total_steps === 4 && batch.completed_steps.length === 0
    && batch.effects.length === 0 && !post && !obstruction && check.match_state === 'present' && (check.match_counts?.visible ?? 0) > 0) {
    const original = prefix + `within ${check.timeout_ms / 1000} seconds “${check.selector}” did not go`;
    if (!message.startsWith(original)) return;
    const observed = details.failure_observation;
    const fresh = observed?.view_status === 'fresh' && observed.current_page === batch.current_page;
    return prefix + 'A dialog is already open, so the click did not run. ' + (fresh ? `${verify}. ` : '')
      + 'If it blocks the task, close or answer it first as authorized' + message.slice(original.length);
  }
  // Chat's disappearance rewrite (`dialogDisappearance`) puts the same
  // candidates in place of the `[dialog]` the model wrote after its action.
  // Report the dialog that stayed, not a selector the model did not write.
  if (check?.until === 'gone' && check.selector === clearPageProbe.selector && check.timeout_ms > clearPageProbe.timeout_ms) {
    const seconds = check.timeout_ms / 1000;
    const original = prefix + `within ${seconds} seconds “${check.selector}” did not go`;
    if (!message.startsWith(original)) return;
    return prefix + `The dialog was still open at the end of the ${seconds}-second wait`
      + (view ? `. Read it in ${location} before acting again` : '') + message.slice(original.length);
  }
  if (check?.until === 'shown' && check.match_state === 'absent' && !check.selector_truncated && !check.text_truncated) {
    const seconds = check.timeout_ms / 1000;
    const predicate = `“${check.selector}”${check.text === undefined ? '' : ` holding “${check.text}”`}`;
    const original = prefix + `within ${seconds} seconds ${predicate} did not show`;
    if (!message.startsWith(original)) return;
    const ran = post?.action_status === 'acknowledged' && post.check_status === 'failed'
      && effect && effect.attempted > 0 && effect.attempted === effect.acknowledged;
    // Only tie the advice to a click when the completed step and the
    // observed target agree. The dialog may have been open before the click.
    const ref = ran && post.transition === 'same_document' && post.after_step === batch.failed_step - 1
      && batch.completed_steps.includes(post.after_step) ? post.target?.ref : undefined;
    const clicked = dialog && ref && message.slice(original.length).startsWith(`. Done: ${batch.failed_step - 1}. clicked ${ref}.`);
    const next = clicked ? `. The click ran. A dialog is open. ${verify}. Otherwise send only the remaining steps inside the dialog, without the click`
      : dialog ? `. ${ran ? 'The action ran. ' : ''}${readback}` : view ? `. Check ${location} before retrying` : '';
    return prefix + `CSS selector “${check.selector}” matched no element at the end of the ${seconds}-second wait`
      + next + message.slice(original.length);
  }
  if (!obstruction || !dialog || post?.action_status !== 'refused' || post.after_step !== batch.failed_step
    || post.transition !== 'same_document' || effect?.acknowledged !== 0
    || post.target && obstruction.target.ref !== post.target.ref) return;
  const { tag, role } = obstruction.blocker;
  if (tag !== 'dialog' && role !== 'dialog' && role !== 'alertdialog') return;
  const old = /^Something else on the page covers it(?: \(“.{1,80}”\))?(?:, and still did after \d+ s)?, so it was not clicked\. Close or answer that first\./u
    .exec(message.slice(prefix.length));
  if (!old) return;
  // The adapter wrote this warning before it obtained the fresh same-document
  // read. Keep the progress receipt and drop only that superseded warning.
  const warning = ` The attempted or last observed page handle was ${post.current_page}; its current document is unverified. `;
  const receipt = message.slice(prefix.length + old[0].length).split(warning, 1)[0];
  return prefix + `The covered control was not clicked. A dialog is open. ${verify}. `
    + 'If it blocks the task, close or answer it first as authorized.' + receipt;
}

const factualFailures = <T extends Record<string, unknown>>(result: T): T => {
  if (result.success !== false || !Array.isArray(result.errors)) return result;
  const messages = new Map<string, string>();
  const batchMessages = new Map<string, string>();
  let changed = false;
  const errors = result.errors.map(error => {
    if (!object(error) || !object(error.source) || !['dom-act', 'dom-click', 'dom-write', 'dom-wait', 'dom-scroll', 'dom-inspect',
      'dom-table', 'dom-open', 'dom-tabs', 'dom-download', 'dom-screenshot'].includes(String(error.source.ingredient_slug))) return error;
    const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: error.source.ingredient_slug, details: error.details } });
    let message = linkRefusalMessage(error) ?? (typeof error.message === 'string' ? factualFailureMessage(error.message) : error.message);
    if (failure && typeof message === 'string') {
      const explained = browserCheckMessage(message, failure.details);
      if (explained) {
        message = explained;
        if (typeof error.error_id === 'string') batchMessages.set(error.error_id, explained);
      }
    }
    const correction = failure?.details.control_correction;
    if (correction && typeof message === 'string' && /^(Stopped at step \d+ of \d+: )?In the fresh read, /.test(message)) {
      message = `The refusal's observation identified ${correction.ref} as a ${correction.kind}${correction.name ? ` named ${JSON.stringify(correction.name)}` : ''}, not an editable field. Typing was not sent. Supported action: click.`;
    }
    const progress = failure?.details.batch_progress;
    const omit = progress && (progress.next_step !== undefined || progress.recovery !== undefined);
    if (message === error.message && !omit) return error;
    changed = true;
    if (typeof error.message === 'string' && typeof message === 'string') messages.set(error.message, message);
    const { next_step: _next, recovery: _recovery, ...facts } = progress ?? {};
    return { ...error, ...(message !== undefined ? { message } : {}),
      ...(omit ? { details: { ...failure!.details, batch_progress: facts } } : {}) };
  });
  if (!changed) return result;
  return { ...result, errors, ...(Array.isArray(result.steps) ? { steps: result.steps.map(step => {
    if (!object(step)) return step;
    if (typeof step.error === 'string' && messages.has(step.error)) return { ...step, error: messages.get(step.error) };
    if (object(step.error) && typeof step.error.message === 'string' && messages.has(step.error.message)) {
      const message = linkRefusalMessage(step.error)
        ?? (typeof step.error.error_id === 'string' ? batchMessages.get(step.error.error_id) : undefined);
      if (message) return { ...step, error: { ...step.error, message } };
    }
    return step;
  }) } : {}) };
};

/** Use one complete page-text capture per destination. A recurring table
 * schema is a comparison of captured structure, independent of page readiness
 * and of whether the user's facts are available in another representation. */
const detailTableCoverage = (tabs: Record<string, unknown>[]) => {
  if (tabs.length < 3) return;
  const documents = new Set<string>(), addresses = new Set<string>(), steps = new Set<number>();
  const groups = new Map<string, { columns: string[]; count: number }>();
  const captures: Array<{ step: number; page: string; title?: string; columns: string[] }> = [];
  for (const tab of tabs) {
    if (!Array.isArray(tab.reads) || tab.reads.length !== 1) return;
    const [read] = tab.reads;
    if (!object(read) || typeof read.page !== 'string' || !read.page || read.page.length > 512
      || read.page !== tab.page || documents.has(read.page)
      || typeof read.url !== 'string' || !read.url || addresses.has(read.url)
      || typeof read.step !== 'number' || !integer(read.step) || read.step === 0 || steps.has(read.step)
      || typeof read.text !== 'string' || read.complete !== true) return;
    if (!object(read.read_state)) return;
    const { context, ...state } = read.read_state;
    const targets = read.extraction_targets;
    if (!isBrowserReadState(state) || state.source !== 'bridge_read' || state.scope.kind !== 'page_text'
      || state.loading !== false || state.complete !== true || state.truncated !== false || state.settled === false
      || (object(context) && context.latest_for_same_scope === false)
      || !isBrowserExtractionTargets(targets) || targets.scope !== 'page' || !targets.source_complete || !targets.tables_complete
      || targets.tables.length > 1) return;
    const table = targets.tables[0];
    const columns = table?.columns ?? [];
    if (table && (table.columns_complete !== true || columns.some(column => !column) || new Set(columns).size !== columns.length)) return;
    if (columns.length) {
      const signature = JSON.stringify([...columns].sort());
      const group = groups.get(signature) ?? { columns, count: 0 };
      group.count++;
      groups.set(signature, group);
    }
    documents.add(read.page);
    addresses.add(read.url);
    steps.add(read.step);
    captures.push({ step: read.step, page: read.page, columns,
      ...(typeof read.title === 'string' && read.title.length <= 120 && read.title ? { title: read.title } : {}) });
  }
  const shared = [...groups.values()].find(group => group.count > tabs.length / 2);
  if (!shared) return;
  const missing = captures.flatMap<{ step: number; page: string; title?: string; table: 'absent' | 'different'; missing_columns?: string[] }>(({ columns, ...destination }) => {
    if (!columns.length) return [{ ...destination, table: 'absent' }];
    const missing_columns = shared.columns.filter(column => !columns.includes(column));
    return missing_columns.length ? [{ ...destination, table: 'different', missing_columns }] : [];
  }).sort((left, right) => left.step - right.step);
  if (!missing.length) return;
  return { kind: 'detail_table_coverage', text_reads: tabs.length, shared_columns: shared.columns,
    reads_missing_table_evidence: missing,
    note: 'The listed destinations lack captured table evidence for these shared columns. Review their returned content for the required facts before reporting absence across the full set.' };
};

/** A table gap corroborates an unavailable detail named by the report. */
export function missingBrowserTableTitles(tabs: unknown, stepCount: number): string[] {
  if (!Array.isArray(tabs) || tabs.length !== stepCount || !tabs.every(object)) return [];
  const coverage = detailTableCoverage(tabs);
  if (!coverage) return [];
  const reads = tabs.flatMap(tab => Array.isArray(tab.reads) ? tab.reads.filter(object) : []);
  if (reads.some(read => Number(read.step) > stepCount)) return [];
  return coverage.reads_missing_table_evidence.flatMap(({ table, title }) =>
    table === 'absent' && title && reads.filter(read => read.title === title).length === 1 ? [title] : []);
}

/** A bounded agent-facing header from host browser evidence. Dialog scope
 * also requires the host's outline header. Never infer a result from page
 * text or captured values. The original run and its audit are not mutated. */
export const projectBrowserAgentEvidence = <T>(input: T): T => {
  if (!object(input) || typeof input.recipe_id !== 'string'
    || !BROWSER_TOOLKIT_RECIPE_SLUGS.has(input.recipe_id)) return input;
  const result = factualFailures(input);
  let guidance = browserAgentGuidance(result);
  let attention: Record<string, unknown> | undefined;
  let state: BrowserPostActionState | undefined;
  let check: BrowserConditionFailure | undefined;
  let readyCheck: BrowserReadinessFailure | undefined;
  let observation: BrowserFailureObservation | undefined;
  let control: BrowserControlCorrection | undefined;
  let binding: Record<string, unknown> | undefined;
  let navigation: Record<string, unknown> | undefined;
  if (result.success === false && Array.isArray(result.errors)) {
    for (const error of result.errors) {
      if (!object(error) || !object(error.source)) continue;
      const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: error.source.ingredient_slug, details: error.details } });
      const progress = failure?.details.batch_progress;
      state = failure?.details.post_action;
      check = failure?.details.check_failure;
      readyCheck = failure?.details.ready_failure;
      observation = failure?.details.failure_observation;
      control = failure?.details.control_correction;
      binding = failure?.details.binding_mismatch ? { ...failure.details.binding_mismatch } : undefined;
      navigation = failure?.details.navigation_boundary ? { ...failure.details.navigation_boundary } : undefined;
      if (!progress) continue;
      attention = { kind: 'batch_stopped', failed_step: progress.failed_step, total_steps: progress.total_steps,
        completed_steps: progress.completed_steps, effects: progress.effects,
        ...(progress.page_state ? { page_state: progress.page_state } : {}),
        ...(progress.current_page ? { current_page: progress.current_page } : {}),
        note: 'The batch stopped at the recorded failed step. Completed steps and command effect counts are recorded separately; the overall request did not complete.' };
      const mismatch = failure?.details.json_row_mismatch;
      if (mismatch) {
        attention.json_row_mismatch = mismatch;
        attention.note = 'The batch stopped before the fill. The observed field requires the listed groups as arrays of rows containing text cells.';
      }
      if (state?.view_status === 'fresh') {
        attention.note = state.action_status === 'acknowledged' && state.check_status === 'failed'
          ? 'The action ran and the check failed. Use browser_state.view as current evidence and browser_state.current_page for remaining calls. Retry only a check still needed after reading that view. Application acceptance is unverified.'
          : 'browser_state contains a fresh observation after the attempted action. The action and result check retain their recorded statuses. Application acceptance is unverified.';
        const dates = state.view?.control_evidence?.items.filter(item => item.kind === 'date'
          && item.form_owned && !item.disabled && item.date_range);
        const date = dates?.length === 1 ? dates[0] : undefined;
        if (date && state.after_step === progress.failed_step && state.action_status === 'acknowledged') {
          attention.native_date_constraint = { field: date.ref, ...date.date_range };
          guidance = { tool: 'recued-core/act-on-web-page', options: [{
            kind: 'align_date',
            when: 'For an authorized recurring date substitute, date_align uses date, min, max and interval_days. It returns the closest ISO calendar date in the inclusive bounds on that schedule, or null if none. Calculate first, then fill with the result. Use interval_days:7 to preserve the weekday.',
            step: { do: 'data', describe: ['date_align'] },
          }] };
        }
      }
      if (observation?.view_status === 'fresh' && !binding) {
        attention.note = 'The batch stopped at the failed step. browser_observation shows a fresh diagnostic read performed outside the planned steps.';
      }
      const lookupView = state?.view_status === 'fresh' && state.action_status === 'acknowledged' && state.after_step < progress.failed_step
        ? state.view : observation?.view_status === 'fresh' && !binding ? observation.view : undefined;
      const status = lookupView?.read_state.document_response_status;
      if (error.code === 'DOM_SELECTOR_NOT_FOUND' && progress.page_state === 'ready'
        && lookupView?.read_state.settled === true && lookupView.read_state.loading === false
        && lookupView.read_state.scope.kind === 'page' && lookupView.page === progress.current_page
        && status !== undefined && status >= 400) {
        attention.document_response = { status, page: lookupView.page, ...(lookupView.url ? { url: lookupView.url } : {}), source_complete: false };
        attention.note = `The reached document returned HTTP ${status}. Coverage for this failed lookup is incomplete. Keep successful earlier captures and continue with any remaining work.`;
      }
      if (binding) attention.note = 'Document refs are scoped to browser_binding.page. The requested URL is recorded separately. No planned step ran; browser_observation is diagnostic evidence.';
      if (navigation) attention.note = 'The batch entered a new document before the pending form steps were observed. Those steps did not run. browser_state records the new view without claiming application acceptance.';
      if (failure?.details.before_change) {
        attention.before_change = failure.details.before_change;
        attention.note = beforeChangeStop(failure.details.before_change);
        guidance = undefined;
      }
      if (state?.submission && (state.after_step === progress.failed_step
        || state.submission.reason === 'saved_state_unverified' && state.after_step + 1 === progress.failed_step)
        && state.submission.status !== 'confirmed'
        && state.submission.reason !== 'check_incomplete') {
        attention.note = submissionStop(state.submission);
        // Do not follow a terminal submit receipt with generic check retries.
        // Input validation can still carry specific field correction guidance.
        if (state.submission.status === 'unverified') guidance = undefined;
      }
      const issues = failure?.details.data_failure?.source_issues ?? failure?.details.completed_data?.flatMap(data => data.source_issues ?? []);
      if (issues?.length) attention.source_issues = issues.slice(0, 1).map(({ read_step: _read, restart_url: _url, ...issue }) => issue);
      break;
    }
  }
  if (!attention && result.success === true && object(result.output) && Array.isArray(result.output.render)) {
    const roots = result.output.render.filter(object).filter(item => item.type === 'json').map(item => item.data).filter(object);
    for (const root of roots) {
      const candidate = root.post_action;
      if (isBrowserPostActionState(candidate)) state = candidate;
    }
    const tabs = roots.flatMap(root => Array.isArray(root.tabs) ? root.tabs.filter(object) : []);
    const reads = result.recipe_id === 'act-on-web-page'
      ? tabs.flatMap(tab => Array.isArray(tab.reads) ? tab.reads.filter(object) : []) : roots;
    const linkedRows = state?.view?.extraction_targets?.collection?.linked_rows;
    if (linkedRows && !reads.length) attention = { kind: 'current_linked_rows', current_page: state?.current_page, row_count: linkedRows.length,
      note: 'browser_state.view contains the captured linked rows for this document. Keep its row values and use each selected row url for a detail read.' };
    // Most recent actual read wins within this result. This is evidence about
    // one returned view, not a global task-completion judgement.
    for (const read of [...reads].reverse()) {
      const collection = read.collection;
      if (object(collection) && collection.complete === false && object(collection.coverage)
        && integer(collection.count) && integer(collection.scanned) && typeof collection.stop_reason === 'string' && collection.stop_reason.length <= 128) {
        const continuation = object(collection.continuation) ? collection.continuation : undefined;
        const parsed = continuation && parseBrowserActSteps(continuation.steps);
        const steps = parsed?.ok ? parsed.steps : [];
        const captured = typeof collection.data_ref === 'string' && BROWSER_DATA_REF.test(collection.data_ref)
          ? { data_ref: collection.data_ref } : {};
        const items = integer(collection.coverage.items_processed) ? { items_processed: collection.coverage.items_processed } : {};
        if (continuation?.kind === 'next_window' && steps.length === 3 && steps[0]?.do === 'go'
          && steps[0].address === collection.next_url && steps[1]?.do === 'collect' && steps[2]?.do === 'data') {
          attention = { kind: 'collection_continuation', complete: false, window_complete: collection.coverage.complete,
            retained_records: collection.count, ...items, ...captured, stop_reason: collection.stop_reason,
            next_call: { tool: 'recued-core/act-on-web-page', args: { steps: continuation.steps } },
            note: 'For more requested pages, run next_call as one batch. It combines the windows in listing order using the collection keys. Use items_processed for the raw row count before filtering and deduplication.' };
          break;
        }
        if (collection.coverage.complete === false) {
          const field = collection.field_failure;
          attention = { kind: 'partial_collection', complete: false, returned_records: collection.count, scanned: collection.scanned,
            ...items, ...captured, stop_reason: collection.stop_reason,
            note: 'These are partial records. Whole-set counts and absence require complete source coverage.' };
          const pagination = object(collection.pagination_recovery) ? collection.pagination_recovery : undefined;
          const advance = pagination && parseBrowserActSteps(pagination.steps);
          if (pagination && object(pagination.control) && pagination.control.submission_possible === false
            && advance?.ok && advance.steps.length === 2 && advance.steps[0]?.do === 'click'
            && typeof advance.steps[0].page === 'string' && advance.steps[0].page === pagination.page && advance.steps[1]?.do === 'read') {
            attention.next_call = { tool: 'recued-core/act-on-web-page', args: { steps: pagination.steps } };
            attention.note = 'The latest capture shows an enabled pagination control. When more rows are requested, keep the rows already captured, '
              + 'use next_call to advance once, and collect the new rows. For the entire list, continue until the control is disabled or absent in a complete read.';
          }
          const view = continuation?.stopped_view;
          if (continuation?.kind === 'after_recovery' && object(view) && typeof view.page === 'string' && typeof view.outline === 'string'
            && steps.length === 2 && steps[0]?.do === 'collect' && steps[1]?.do === 'data') {
            attention.status = 'partial';
            attention.stopped_page = view.page;
            attention.after_recovery_steps = continuation.steps;
            attention.note = 'The collection stopped on the page shown in stopped_view. Use that view to decide whether recovery is allowed. Once the listing is observed again, after_recovery_steps captures and combines the windows using the collection keys.';
            const retry = Array.isArray(continuation.retry_steps) ? parseBrowserActSteps(continuation.retry_steps) : undefined;
            const first = retry?.ok ? retry.steps[0] : undefined;
            if (retry?.ok && retry.steps.length === 3 && first?.do === 'click' && first.page === view.page
              && retry.steps[1]?.do === 'collect' && retry.steps[2]?.do === 'data') {
              attention.retry_call = { tool: 'recued-core/act-on-web-page', args: { steps: continuation.retry_steps } };
              delete attention.after_recovery_steps;
              attention.note = 'The stopped view shows a single link to the reached address. If it offers the requested retry, use retry_call once. It checks that the rows returned and combines the windows using the collection keys.';
            }
          }
          if (object(field) && typeof field.field === 'string' && field.field.length <= 40 && integer(field.matches)
            && typeof field.required === 'boolean' && typeof field.many === 'boolean') {
            attention.field = field.field; attention.required = field.required; attention.many = field.many; attention.matches = field.matches;
            const next = readCursor(field.read_step); if (next) attention.continuation = next;
            if (typeof field.restart_url === 'string' && field.restart_url.length <= 2_048) attention.restart_url = field.restart_url;
            attention.note = 'A declared field stopped collection. Its required/many settings and match count are recorded. Returned records and coverage are partial; the source page and initial collection URL are recorded separately.';
          }
          break;
        }
      }
      if (!isBrowserReadState(read.read_state) || read.read_state.complete !== false
        || !['outline', 'text', 'lines'].some(key => typeof read[key] === 'string')) continue;
      attention = { kind: 'partial_read', scope: read.read_state.scope, complete: false,
        note: 'This displayed view is incomplete. It does not establish exhaustive counts or absence beyond the excerpt. Retained data has its own recorded source coverage.' };
      const next = readCursor(read.next_step); if (next) attention.continuation = next;
      const entries = read.data_format === 'entries' ? read : read.entry_data;
      if (object(entries) && typeof entries.data_ref === 'string' && BROWSER_DATA_REF.test(entries.data_ref) && typeof entries.data_source_complete === 'boolean') {
        attention.entry_data = { data_ref: entries.data_ref, source_complete: entries.data_source_complete };
        const hint = entries.data_hint;
        if (object(hint) && object(hint.step) && hint.step.do === 'data' && hint.step.source === entries.data_ref
          && parseBrowserActSteps([hint.step]).ok) {
          attention.entry_data = { data_ref: entries.data_ref, source_complete: entries.data_source_complete,
            ...(typeof hint.requested_section === 'string' ? { requested_section: hint.requested_section } : {}) };
        }
      }
      break;
    }
    if (!attention) for (const read of [...reads].reverse()) {
      if (!isBrowserReadState(read.read_state) || read.read_state.scope.kind !== 'element'
        || !read.read_state.scope.matched_count || read.read_state.scope.matched_count < 2) continue;
      const page = typeof read.page === 'string' ? read.page
        : tabs.find(tab => Array.isArray(tab.reads) && tab.reads.includes(read))?.page;
      const index = read.read_state.scope.selected_index;
      const ordinal = index === 1 ? 'the first matching element' : index === 2 ? 'the second matching element' : `matching element ${index}`;
      attention = { kind: 'element_selection', scope: read.read_state.scope,
        selection: { index_base: 1, order: 'dom', selected_roots: 1 },
        note: `The CSS selector matched ${read.read_state.scope.matched_count} elements. This read selected ${ordinal} as its root (selected_index ${index}; 1-based DOM order: 1=first, 2=second). Complete covers that root's subtree, not the full match list.`,
        ...(typeof page === 'string' && !/^https?:/i.test(page) ? { page } : {}) };
      break;
    }
    if (!attention && result.recipe_id === 'act-on-web-page') {
      const computations = roots.flatMap(root => [
        ...(Array.isArray(root.data) ? root.data.filter(object) : []),
        ...(Array.isArray(root.tabs) ? root.tabs.filter(object).flatMap(tab => [
          ...(Array.isArray(tab.data) ? tab.data.filter(object) : []),
          ...(Array.isArray(tab.reads) ? tab.reads.filter(object).map(read => read.data).filter(object) : []),
        ]) : []),
      ]);
      for (const data of computations.reverse()) {
        const input = data.input_source;
        const selection = object(input) && input.selection === 'explicit' && typeof input.data_ref === 'string' && BROWSER_DATA_REF.test(input.data_ref)
          && typeof input.latest_in_batch === 'string' && BROWSER_DATA_REF.test(input.latest_in_batch) && input.data_ref !== input.latest_in_batch
          ? { selected_ref: input.data_ref, newer_ref: input.latest_in_batch } : undefined;
        const windowCounts = Array.isArray(data.sources) && data.sources.length > 1 ? collectionSourceCounts(data.sources) : undefined;
        if (windowCounts) {
          attention = { kind: 'collection_window_counts', ...windowCounts, ...(selection ? { source_selection: selection } : {}),
            note: 'Use rows_processed_by_window and observed_rows for counts before filtering and deduplication. A computed count covers the rows passed to that pipeline operation.' };
          break;
        }
        if (data.source_complete === false && isBrowserSourceIssues(data.source_issues)) {
          attention = { kind: 'partial_data', complete: false, source_issues: data.source_issues.slice(0, 1),
            ...(selection ? { source_selection: selection } : {}),
            note: 'This derived value uses an incomplete collection. Its exact requested-set count/minimum is not established.' };
          break;
        }
        if (selection) {
          attention = { kind: 'source_selection', ...selection,
            note: 'The explicit source selected an older snapshot despite a new capture in this batch. Both source references are recorded. Existing pinned comparisons remain valid.' };
          break;
        }
      }
      attention ??= detailTableCoverage(tabs);
    }
  }
  if (attention && JSON.stringify(attention).length > 1_800) attention = undefined;
  if (!attention && !guidance && !state && !check && !readyCheck && !observation && !control && !binding && !navigation) return result;
  // The first field survives bounded previews; any existing lookalike is
  // overwritten with the freshly validated host projection.
  const header = { ...(state?.submission ? { browser_submission: { step: state.after_step, ...state.submission } } : {}),
    ...(binding ? { browser_binding: binding } : {}), ...(navigation ? { browser_navigation: navigation } : {}),
    ...(control ? { control_correction: control } : {}), ...(check ? { browser_check: check } : {}), ...(observation ? { browser_observation: observation } : {}),
    ...(readyCheck ? { browser_ready_check: readyCheck } : {}),
    ...(state ? { browser_state: state } : {}), ...(attention ? { browser_attention: attention } : {}), ...(guidance ? { browser_guidance: guidance } : {}) };
  return { ...header, ...result, ...header };
};
