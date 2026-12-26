import { createHash } from 'node:crypto';
import { BROWSER_ACT_MAX_STEPS, BROWSER_DATA_REF, isBrowserDataLatest, isBridgeFormControls, isBridgeFormData, isBrowserComparisonIssues, isBrowserControlEvidence, isBrowserFilterBranch, isBrowserGroupMembers, parseBrowserActSteps, isBrowserReadState,
  isBrowserPostActionState, isBrowserFailureObservation, isBrowserInteractionTargets, isBrowserExtractionTargets,
  browserActStepWrites, browserAddressesMatch, browserDestinationKey, browserReturnedTextFilterBranch, readBrowserFailure } from '@recued/contracts';
import type { BrowserActStep, BrowserFailureDetails, BrowserFilterBranch, BrowserInteractionTarget, BrowserPostActionState, ChatPriorToolCall } from '@recued/contracts';
import { activeBrowserRecovery, isLinkedTableReadContinuation } from './browser-agent-guidance.js';
import { preparedNamedArrayIssues } from './browser-json-rows.js';
import { collectionSourceCounts } from './bridges/browser-data-store.js';
import { browserPageOwner, browserTabKey } from './bridges/browser-routing.js';

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => record(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const READ_TOOLS = new Set(['recued-core/inspect-web-page', 'kitchen/inspect-web-page']);
const BATCH_TOOLS = new Set(['recued-core/act-on-web-page', 'kitchen/act-on-web-page']);
/** A text's lines as two reads of one page are compared: element refs left out, since a page read again numbers its
 *  elements afresh, blank lines skipped. A cut text's last line was cut too, so it is left out. */
const comparableLines = (text: string, cut = false): string[] => {
  const lines = text.split('\n').map((line) => line.replace(/\(e[1-9]\d*\)/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return cut ? lines.slice(0, -1) : lines;
};
/** What a partial preview says in place of its text once the complete read of the same page shows every line of it. */
export const browserPartialPreviewNote = (fullRead: string): string =>
  `(A partial preview of this page was here. Every line it showed is in the complete read ${fullRead} of the same page in this result: read that one.)`;
export interface BrowserReadContextStats {
  reads_considered: number;
  reads_elided: number;
  snapshot_copies_elided: number;
  field_copies_elided?: number;
  failed_batch_copies_elided?: number;
  data_batch_copies_elided?: number;
  chars_saved: number;
}

/** A refused projection with a whole, current, uniquely matching table. */
function repeatableBrowserSourceFailure(call: ChatPriorToolCall) {
  const run = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !BATCH_TOOLS.has(call.tool_name) || !record(run)
    || run.recipe_id !== 'act-on-web-page' || run.success !== false || !record(call.args)
    || !Array.isArray(run.errors) || run.errors.length !== 1) return undefined;
  const [error] = run.errors;
  if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return undefined;
  const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
  const details = failure?.details, progress = details?.batch_progress, repair = details?.data_failure?.source_repair;
  if (!repair || !progress || progress.effects.length || details?.completed_files?.length
    || details?.post_action || details?.failure_observation || run.browser_state || run.browser_observation) return undefined;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok || parsed.steps.length !== progress.total_steps || parsed.steps[progress.failed_step - 1]?.do !== 'data'
    || parsed.steps.some(step => step.do !== 'data' && (step.do !== 'table' || !step.page || /^https?:/i.test(step.page) || step.url !== undefined))
    || progress.completed_steps.some(step => parsed.steps[step - 1]?.do !== 'table')) return undefined;
  const guide = run.browser_guidance;
  const option = record(guide) && Array.isArray(guide.options)
    ? guide.options.find(item => record(item) && item.kind === 'repair_data_source' && canonical(item.step) === canonical(repair.step))
    : undefined;
  if (!record(option)) return undefined;
  const key = canonical([call.tool_name, call.args, run.recipe_hash, error.code, error.message, details, run.output]);
  return { key, run, progress, repair, option };
}

/** An identical refusal carries one actionable copy in the prompt. The
 * dispatch history and the current retained snapshot still keep their facts. */
export function compactBrowserSourceRetries(calls: readonly ChatPriorToolCall[]) {
  const output = [...calls];
  let copies = 0, chars = 0;
  for (let last = calls.length - 1; last > 0; last--) {
    const match = repeatableBrowserSourceFailure(calls[last]!);
    if (!match) continue;
    let first = last;
    while (first > 0 && repeatableBrowserSourceFailure(calls[first - 1]!)?.key === match.key) first--;
    if (first === last) continue;

    const { run, progress, repair, option } = match;
    const count = last - first + 1;
    const retries = { kind: 'repeated_source_refusal', attempts: count, failed_step: progress.failed_step,
      completed_steps: progress.completed_steps, capture_step: repair.capture_step, missing_fields: repair.missing_fields,
      note: 'The same projection stopped each time. The retained tables are available. Run the data-only repair below using its exact source, then continue from its result.' };
    for (let i = first; i <= last; i++) {
      const call = calls[i]!;
      const result = i === last
        ? { ...run, browser_attention: retries, browser_guidance: { tool: call.tool_name, options: [option] } }
        : { recipe_id: run.recipe_id, success: false, browser_attention: {
          kind: 'duplicate_source_refusal', same_failure_as_call: last + 1,
        } };
      output[i] = { ...call, args: {}, result };
      chars += JSON.stringify(call).length - JSON.stringify(output[i]).length;
    }
    copies += count - 1;
    last = first;
  }
  return { calls: copies ? output : calls, copies, chars };
}

function browserBatchCall(call: ChatPriorToolCall) {
  const run = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !BATCH_TOOLS.has(call.tool_name) || !record(run)
    || run.recipe_id !== 'act-on-web-page' || !record(call.args)) return;
  const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (parsed.ok) return { run, steps: parsed.steps };
}

function completedBrowserBatch(run: Record<string, unknown>, count: number) {
  if (run.success !== true || !record(run.output) || !Array.isArray(run.output.render)) return;
  const [section, other] = run.output.render.filter(item => record(item) && item.type === 'json');
  const root = section?.data;
  if (!other && record(root) && root.done === count && root.of === count) return root;
}

function browserDataOutcome(call: ChatPriorToolCall) {
  const batch = browserBatchCall(call);
  if (!batch || batch.steps.some(step => step.do !== 'data')) return;
  const { run, steps } = batch;
  const root = completedBrowserBatch(run, steps.length);
  if (!root || !Array.isArray(root.data) || root.data.length !== steps.length || !root.data.every((item, i) => record(item)
    && item.step === i + 1 && typeof item.data_ref === 'string' && BROWSER_DATA_REF.test(item.data_ref))) return;
  return { run, steps, rows: root.data as Record<string, unknown>[] };
}

function uniqueBrowserFilterBranch(rows: readonly unknown[], steps: readonly BrowserActStep[]) {
  const [branch, other] = rows.flatMap(row => {
    if (!record(row) || typeof row.step !== 'number' || !Number.isSafeInteger(row.step)
      || typeof row.data_ref !== 'string' || !BROWSER_DATA_REF.test(row.data_ref)
      || !isBrowserFilterBranch(row.filter_branch)) return [];
    const producing = steps[row.step - 1];
    const branch = row.filter_branch;
    const operation = branch.operation;
    if (producing?.do !== 'data' || producing.pipeline?.[operation - 1]?.transform !== 'filter'
      || !branch.input_field_absent && producing.pipeline[operation - 2]?.transform !== 'filter') return [];
    if (branch.previous_filter_input) {
      const expected = browserReturnedTextFilterBranch(producing, operation);
      if (!expected || canonical(expected) !== canonical(branch.step.pipeline)
        || typeof producing.source === 'string' && BROWSER_DATA_REF.test(producing.source) && producing.source !== branch.step.source) return [];
    }
    return [{ ...branch, result_step: row.step }];
  });
  return other ? undefined : branch;
}

function filterBranchNote(branch: BrowserFilterBranch): string {
  if (branch.previous_filter_input) {
    return 'The second returned group searched only the first group and returned no rows. '
      + 'The checked data-only call uses the same input as the first filter and preserves its preceding operations. '
      + 'Use that call if the two returned groups are independent.';
  }
  const reason = branch.input_field_absent
    ? 'The filter field was absent from every preceding row.'
    : 'The filter searched the preceding rows and returned none.';
  return reason + ' The same predicate found matches in the original input. For independent groups, run the checked data-only call or set array to "$input" on that filter in its original pipeline. Recompute dependent values before reusing the draft.';
}

/** Carry a checked data branch through a mixed or interrupted batch. The
 * alternative is a read-only operation on the retained snapshot. */
export function currentBatchFilterBranch(call: ChatPriorToolCall | undefined) {
  if (!call) return;
  const batch = browserBatchCall(call);
  if (!batch) return;
  const { run, steps } = batch;
  let rows: unknown[] = [];
  let stopped: { step: number; operation: number } | undefined;
  if (run.success === false && Array.isArray(run.errors) && run.errors.length === 1) {
    const [error] = run.errors;
    if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return;
    const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
    if (!details || details.batch_progress && details.batch_progress.total_steps !== steps.length) return;
    rows = details.completed_data?.filter(row => row.from === 'data') ?? [];
    const failure = details.data_failure;
    const failedStep = details.batch_progress?.failed_step ?? 1;
    if (failure?.filter_branch && (details.batch_progress || steps.every(step => step.do === 'data'))) {
      rows.push({ step: failedStep, data_ref: failure.source_ref, filter_branch: failure.filter_branch });
      stopped = { step: failedStep, operation: failure.operation };
    }
  } else if (steps.some(step => step.do !== 'data')) {
    const root = completedBrowserBatch(run, steps.length);
    if (!root) return;
    rows = [...(Array.isArray(root.data) ? root.data : []), ...(Array.isArray(root.tabs) ? root.tabs.flatMap(tab =>
      record(tab) && Array.isArray(tab.reads) ? tab.reads.flatMap(item =>
        record(item) && record(item.data) ? [{ ...item.data, step: item.step }] : []) : []) : [])];
  }
  const filter_branch = uniqueBrowserFilterBranch(rows, steps);
  if (!filter_branch) return;
  return { state: 'filter_branch_available' as const, filter_branch,
    ...(stopped ? { stopped_step: stopped.step, stopped_operation: stopped.operation } : {}),
    next_call: { tool: call.tool_name, args: { steps: [filter_branch.step] } },
    note: filterBranchNote(filter_branch) };
}

/** Select checked member reads from their producing steps in the current data result. */
function checkedGroupMembers(result: NonNullable<ReturnType<typeof browserDataOutcome>>) {
  return result.rows.flatMap((row, index) => {
    const offer = row.group_members, producer = result.steps[index];
    if (!isBrowserGroupMembers(offer) || producer?.do !== 'data'
      || producer.pipeline?.[offer.operation - 1]?.transform !== 'group_by') return [];
    return [{ result_step: index + 1, ...offer }];
  }).slice(0, 2);
}

const returnedBrowserData = (row: Record<string, unknown>): boolean =>
  row.value_omitted !== true && Object.hasOwn(row, 'value');

function repeatableBrowserDataResult(call: ChatPriorToolCall) {
  const result = browserDataOutcome(call);
  if (!result || !result.rows.every(returnedBrowserData)) return;
  const { run } = result;
  return { run, key: canonical([call.tool_name, call.args, run.recipe_hash, run.output]) };
}

const comparableDataSteps = (steps: readonly BrowserActStep[]): string => canonical(steps.map(step => {
  if (step.do !== 'data' || !step.pipeline) return step;
  return { ...step, pipeline: step.pipeline.map((op, i) => {
    const previous = i === 0 ? 'input' : step.pipeline?.[i - 1]?.id;
    // A map's immediately preceding result is already its default input.
    if (op.transform !== 'map' || !previous || op.array !== '$' + previous) return op;
    const { array: _array, ...rest } = op;
    return rest;
  }) };
}));

/** Advance from a checked repair or a repeated computation while its
 * retained output is still the current tool result. */
export function currentBrowserDataProgress(calls: readonly ChatPriorToolCall[], originalCalls?: readonly ChatPriorToolCall[]) {
  const latest = calls.at(-1);
  if (!latest) return;
  const completed = browserDataOutcome(latest);
  if (!completed) return;
  const last = calls.length - 1;
  let first = last;
  const repeat = repeatableBrowserDataResult(latest);
  if (repeat) while (first > 0 && repeatableBrowserDataResult(calls[first - 1]!)?.key === repeat.key) first--;
  let prior = activeBrowserRecovery(calls[first - 1]);
  // A compacted post-action view cannot serve as an execution receipt.
  // Use the corresponding original proof only to match the returned append.
  if (!prior && originalCalls?.length === calls.length && first > 0) {
    const original = activeBrowserRecovery(originalCalls[first - 1]);
    if (original?.state === 'implicit_append_source_repeated') prior = original;
  }
  const preview = prior?.state === 'ordered_rows_ready' && 'preview_call' in prior ? prior.preview_call : undefined;
  const shown = preview?.tool === latest.tool_name ? parseBrowserActSteps(preview.args.steps) : undefined;
  if (prior && shown?.ok && comparableDataSteps(shown.steps) === comparableDataSteps(completed.steps)) {
    const valuesReturned = completed.rows.every(returnedBrowserData);
    return { ...prior, result_call: last + 1,
      note: 'comparison_issues' in prior && prior.comparison_issues
        ? 'Check the comparison issues against the source rows before using this draft. The preview uses the same computed values.'
        : valuesReturned
        ? 'The last result previewed the retained ordered draft. Check its values against the request, then fill the same field from the retained draft and verify the fill before submitting.'
        : 'The preview exceeded its display limit. Check the retained rows, then fill the same field from the retained draft and verify the fill before submitting.' };
  }
  const offer = prior && 'next_call' in prior ? prior.next_call : undefined;
  const expected = offer?.tool === latest.tool_name ? parseBrowserActSteps(offer.args.steps) : undefined;
  const repaired = expected?.ok && comparableDataSteps(expected.steps) === comparableDataSteps(completed.steps);
  if (repaired && prior?.state === 'prepared_json_fragments_available' && 'field' in prior
    && record(prior.field) && typeof prior.field.page === 'string' && typeof prior.field.ref === 'string'
    && completed.rows.length === 1) {
    const [row] = completed.rows;
    if (row?.kind === 'string' && row.source_complete === true) {
      const { page, ref } = prior.field;
      return {
        state: 'prepared_json_fragments_ready', field: prior.field, result_call: last + 1,
        fill_call: { tool: latest.tool_name, args: { page, steps: [{ do: 'type', ref, value_from: row.data_ref }] } },
        note: 'The retained JSON text contains all the field’s required groups in column order. Check the rows against the request, then use this text to fill the observed field.',
      };
    }
  }
  const filter = uniqueBrowserFilterBranch(completed.rows, completed.steps);
  const members = checkedGroupMembers(completed);
  const previousCall = calls[first - 1];
  const previous = previousCall?.tool_name === latest.tool_name ? browserDataOutcome(previousCall) : undefined;
  const filterRead = completed.steps.length === 1 && completed.steps[0]?.do === 'data'
    && completed.steps[0].pipeline?.at(-1)?.transform === 'filter';
  const previousFilter = filterRead && previousCall?.tool_name === latest.tool_name
    ? previous ? uniqueBrowserFilterBranch(previous.rows, previous.steps) : currentBatchFilterBranch(previousCall)?.filter_branch
    : undefined;
  const filterReady = (previousFilter?.input_field_absent || previousFilter?.previous_filter_input) && completed.rows[0]?.source_complete === true
    && completed.rows[0].row_count === previousFilter.matching_input_rows
    && comparableDataSteps([previousFilter.step]) === comparableDataSteps(completed.steps);
  const previousMembers = previous ? checkedGroupMembers(previous) : [];
  const membersReady = previousMembers.length > 0
    && comparableDataSteps(previousMembers.map(offer => offer.step)) === comparableDataSteps(completed.steps);
  if (!repaired && first === last && !filter && !filterReady && !members.length && !membersReady) return;
  const compared = membersReady ? previous!.rows : completed.rows;
  const joinInputs = [...new Map(compared.flatMap(row => isBrowserComparisonIssues(row.comparison_issues)
    ? row.comparison_issues.flatMap(issue => issue.kind === 'enrichment_source_on_right'
      ? [[canonical(issue), issue] as const] : []) : [])).values()].slice(0, 2);
  const pending = repaired && prior && 'stopped_step' in prior
    && 'stopped_operation' in prior && prior.stopped_operation
    ? { stopped_step: prior.stopped_step, stopped_operation: prior.stopped_operation,
      ...('map_join' in prior && prior.map_join ? { map_join: prior.map_join } : {}) } : undefined;
  let numericInput: { data_ref: string; fields: string[] } | undefined;
  if (repaired && prior?.state === 'enriched_numeric_inputs_available') {
    const result = completed.rows.at(-1);
    const step = completed.steps.at(-1);
    if (typeof result?.data_ref === 'string' && result.kind === 'array' && result.source_complete === true
      && Array.isArray(result.value) && result.value.length > 0 && result.value.length === result.row_count
      && step?.do === 'data') {
      const rows: unknown[] = result.value;
      const fields = (step.pipeline ?? []).flatMap(operation => {
        const field = operation.output_field;
        return operation.transform === 'map' && operation.apply === 'to_number' && typeof field === 'string'
          && rows.every(row => {
            const value = record(row) ? row[field] : undefined;
            return typeof value === 'number' && Number.isFinite(value);
          }) ? [field] : [];
      });
      if (fields.length) numericInput = { data_ref: result.data_ref, fields: [...new Set(fields)] };
    }
  }
  return {
    state: filter ? 'filter_branch_available' : filterReady ? 'filter_branch_ready'
      : members.length ? 'group_members_available' : membersReady ? 'group_members_ready'
      : repaired ? 'data_repair_completed' : 'browser_data_complete',
    result_call: last + 1,
    attempts: last - first + 1,
    ...pending,
    ...(numericInput ? { numeric_input: numericInput } : {}),
    ...(filter ? { filter_branch: filter, next_call: { tool: latest.tool_name, args: { steps: [filter.step] } } }
      : members.length ? {
        group_members: members.map(({ step: { source }, ...evidence }) => ({ ...evidence, source })),
        next_call: { tool: latest.tool_name, args: { steps: members.map(item => item.step) } },
      } : filterReady ? { filter_branch: previousFilter } : {}),
    ...(membersReady ? { group_members: previousMembers.map(({ step: _plan, result_step: from_step, ...evidence }, index) =>
      ({ ...evidence, from_step, result_step: index + 1 })) } : {}),
    ...((members.length || membersReady) && joinInputs.length ? { join_inputs: joinInputs } : {}),
    results: completed.rows.map(row => ({
      step: row.step, data_ref: row.data_ref, value_returned: returnedBrowserData(row),
      ...(typeof row.kind === 'string' ? { kind: row.kind } : {}),
      ...(Number.isSafeInteger(row.row_count) ? { row_count: row.row_count } : {}),
      ...(typeof row.source_complete === 'boolean' ? { source_complete: row.source_complete } : {}),
    })),
    note: filter
      ? filterBranchNote(filter) + (pending ? ' The refused operation still needs preparation.' : '')
      : filterReady
        ? 'The separate filter branch is ready. Use its data_ref for the matching rows and recompute the dependent results before using the draft.'
        : members.length
        ? 'A representative aggregate selected one of several values. For a comparison that needs all members, run the checked data-only call to see the exact rows in each group. Follow the actual left and right inputs when interpreting any existing enrichment.'
        : membersReady
          ? 'The group member rows are ready in the indicated field and retain their source order. Use them to compute the remaining values before filling or submitting.'
          : numericInput
            ? 'Use numeric_input.data_ref as data.source for the next data call. The rows contain the parsed numeric fields and the retained matches.'
          : repaired && prior?.state === 'enriched_numeric_inputs_available'
            ? 'The enriched rows include parsed numeric fields alongside the displayed text. Use those fields and the retained matches for the remaining calculation.'
          : pending
            ? 'The valid prefix ran. Use retained_data for the named outputs and prepare the pending operation.'
            : 'The data computation succeeded. Use these retained results for the remaining actions in the request.',
  };
}

/** Use the checked row draft receipt before passive views in tool history
 * are replaced by references. An exact preview may carry that fill forward. */
export function currentOrderedRowsRecovery(calls: readonly ChatPriorToolCall[]) {
  const latest = calls.at(-1);
  if (!latest || !BATCH_TOOLS.has(latest.tool_name)) return;
  const ready = activeBrowserRecovery(latest);
  if (ready?.state === 'ordered_rows_ready' && 'preview_call' in ready) return ready;
  const previewed = currentBrowserDataProgress(calls);
  if (previewed?.state === 'ordered_rows_ready' && 'preview_call' in previewed) return previewed;
}

/** Preserve one visible copy of an identical computation in the model packet. */
export function compactRepeatedBrowserData(calls: readonly ChatPriorToolCall[]) {
  const output = [...calls];
  let copies = 0, chars = 0;
  for (let last = calls.length - 1; last > 0; last--) {
    const match = repeatableBrowserDataResult(calls[last]!);
    if (!match) continue;
    let first = last;
    while (first > 0 && repeatableBrowserDataResult(calls[first - 1]!)?.key === match.key) first--;
    if (first === last) continue;

    const { run } = match;
    const guide = record(run.browser_guidance) ? run.browser_guidance : {};
    const newest = calls[last]!;
    output[last] = { ...newest, result: { ...run, browser_guidance: { ...guide,
      repeated_data: { attempts: last - first + 1,
        note: 'These steps returned the same values and data references each time. Use the returned values for the remaining work. Further data steps should supply a calculation or result that is still needed.' },
    } } };
    chars += JSON.stringify(newest).length - JSON.stringify(output[last]).length;
    for (let i = first; i < last; i++) {
      const earlier = calls[i]!;
      output[i] = { ...earlier, args: {}, result: { recipe_id: run.recipe_id, success: true, browser_attention: {
        kind: 'duplicate_data_result', same_result_as_call: last + 1,
      } } };
      chars += JSON.stringify(earlier).length - JSON.stringify(output[i]).length;
    }
    copies += last - first;
    last = first;
  }
  return { calls: copies ? output : calls, copies, chars };
}

const collectionActionKey = (step: BrowserActStep | undefined, inheritedPage?: unknown): string | undefined => {
  const page = step?.page ?? inheritedPage;
  if (typeof page !== 'string' || !page || page.length > 512 || /^https?:/i.test(page)) return;
  if (step?.do === 'click' && step.ref) return JSON.stringify(['click', page, step.ref]);
  if (step?.do === 'go') return JSON.stringify(['go', page, step.address]);
};

type HistoricalCollection = { resolved_by_call: number; state: 'continued' | 'dispatched' };

const formReadKey = (page: unknown, step: BrowserActStep | undefined): string | undefined => {
  if (typeof page !== 'string' || !page || page.length > 512 || /^https?:/i.test(page)
    || step?.do !== 'read' || step.data_format !== 'form_data') return;
  return JSON.stringify([page, step.ref, step.selector]);
};

/** Keep the most recent refusal and its receipts. The rejected program can
 * repeat the wrong operand and unexecuted actions in the next model round. */
const checkedTableRetry = (run: Record<string, unknown>, steps: readonly BrowserActStep[], current: boolean): boolean => {
  if (run.success !== false || !Array.isArray(run.errors) || run.errors.length !== 1) return false;
  const [error] = run.errors;
  if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return false;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const data = details?.data_failure;
  const currency = data?.transform === 'currency_convert' && (data.rate_selection !== undefined
    || data.repair_step?.pipeline?.length === 1 && data.repair_step.pipeline[0]?.transform === 'currency_convert');
  const append = data?.map_input?.append_step;
  const repair = currency ? data.repair_step : append ?? (current && data?.source_repair?.same_document ? data.source_repair.step : undefined);
  if (!repair || details?.post_action || details?.failure_observation || details?.completed_files?.length) return false;
  const guidance = run.browser_guidance;
  if (!record(guidance) || !Array.isArray(guidance.options) || !guidance.options.some(option =>
    record(option) && option.kind === (currency ? 'data_repair' : append ? 'project_appended_rows' : 'repair_data_source')
    && canonical(option.step) === canonical(repair))) return false;
  const progress = details?.batch_progress;
  return progress ? progress.total_steps === steps.length && !progress.effects.length
    && steps[progress.failed_step - 1]?.do === 'data' && progress.completed_steps.every(position => steps[position - 1]?.do === 'data')
    : steps.every(step => step.do === 'data');
};

/** Retire executable advice once a later receipt fulfills it. Keep the
 * original observations and audit, including incomplete entry coverage. */
export const projectBrowserActionHistory = (calls: readonly ChatPriorToolCall[]): readonly ChatPriorToolCall[] => {
  const dispatched = new Map<string, number>();
  const continued = new Map<string, number>();
  const retiredActions = new Map<string, number>();
  const formReads = new Map<string, number>();
  const output = [...calls];
  for (let i = calls.length - 1; i >= 0; i--) {
    const call = calls[i]!, args = call.args;
    let run = call.result as Record<string, unknown>;
    if (call.tier !== 2 || !record(run)) continue;
    const isBatch = BATCH_TOOLS.has(call.tool_name) && run.recipe_id === 'act-on-web-page';
    const guidance = run.browser_guidance;
    if (call.status === 'ok' && run.success === true && (isBatch
      || READ_TOOLS.has(call.tool_name) && run.recipe_id === 'inspect-web-page')
      && record(guidance) && Array.isArray(guidance.options) && formReads.size) {
      const priorReads = new Set<number>();
      const options = guidance.options.filter(option => {
        if (!record(option) || option.kind !== 'form_data' || !record(option.step)) return true;
        const parsed = parseBrowserActSteps([option.step]);
        const key = parsed.ok ? formReadKey(option.step.page, parsed.steps[0]) : undefined;
        const fulfilled = key === undefined ? undefined : formReads.get(key);
        if (fulfilled === undefined) return true;
        priorReads.add(fulfilled);
        return false;
      });
      if (priorReads.size) {
        run = { ...run, browser_guidance: { ...guidance, options, form_reads_returned_by: [...priorReads] } };
        output[i] = { ...call, result: run };
      }
    }
    if (!isBatch || !record(args)) continue;
    const parsed = parseBrowserActSteps(args.steps);
    if (!parsed.ok) continue;
    if (call.status === 'ok' && checkedTableRetry(run, parsed.steps, i === calls.length - 1)) {
      output[i] = { ...call, args: {}, result: run };
    }
    const rendered = record(run.output) ? run.output : undefined;
    const render = run.success === true && Array.isArray(rendered?.render) ? rendered.render : [];
    const roots = render.flatMap(row => record(row) && row.type === 'json' && record(row.data) ? [row.data] : []);
    const tabReads = roots.flatMap(root => Array.isArray(root.tabs) ? root.tabs.flatMap(tab => record(tab) && Array.isArray(tab.reads)
      ? tab.reads.filter(record).map(read => ({ page: tab.page, read })) : []) : []);
    const reads = tabReads.map(({ read }) => read);
    const resolved = new Map<string, HistoricalCollection>();
    for (const read of reads) {
      const collection = read.collection;
      if (!Number.isSafeInteger(read.step) || parsed.steps[Number(read.step) - 1]?.do !== 'collect' || !record(collection)
        || typeof collection.data_ref !== 'string' || !BROWSER_DATA_REF.test(collection.data_ref)
        || collection.complete !== false || !record(collection.continuation)) continue;
      const plan = collection.continuation;
      if (plan.kind !== 'after_recovery' && plan.kind !== 'next_window') continue;
      const later = continued.get(collection.data_ref);
      const next = parseBrowserActSteps(plan.kind === 'after_recovery' ? plan.retry_steps : plan.steps);
      const first = next.ok && next.steps.length === 3
        && next.steps[1]?.do === 'collect' && next.steps[2]?.do === 'data' ? next.steps[0] : undefined;
      const offered = plan.kind === 'after_recovery'
        ? first?.do === 'click' && record(plan.stopped_view) && first.page === plan.stopped_view.page
        : first?.do === 'go' && first.address === collection.next_url;
      const key = offered ? collectionActionKey(first) : undefined;
      const attempted = key === undefined ? undefined : dispatched.get(key);
      const history = later !== undefined ? { state: 'continued' as const, resolved_by_call: later }
        : attempted !== undefined ? { state: 'dispatched' as const, resolved_by_call: attempted } : undefined;
      if (!history) continue;
      resolved.set(collection.data_ref, history);
      if (key !== undefined) {
        const from = Math.min(history.resolved_by_call, attempted ?? Infinity);
        retiredActions.set(key, Math.min(retiredActions.get(key) ?? Infinity, from));
      }
    }
    if (resolved.size > 0) {
      const changed = render.map(section => {
        if (!record(section) || section.type !== 'json' || !record(section.data) || !Array.isArray(section.data.tabs)) return section;
        const tabs = section.data.tabs.map(tab => {
          if (!record(tab) || !Array.isArray(tab.reads)) return tab;
          return { ...tab, reads: tab.reads.map(read => {
            if (!record(read) || !Number.isSafeInteger(read.step) || parsed.steps[Number(read.step) - 1]?.do !== 'collect'
              || !record(read.collection) || !record(read.collection.continuation) || typeof read.collection.data_ref !== 'string') return read;
            const history = resolved.get(read.collection.data_ref);
            if (!history) return read;
            const { steps: _steps, retry_steps: _retry, ...evidence } = read.collection.continuation;
            return { ...read, collection: { ...read.collection, continuation: { ...evidence, historical: true, ...history } } };
          }) };
        });
        return { ...section, data: { ...section.data, tabs } };
      });
      const copy: Record<string, unknown> = { ...run, output: { ...rendered, render: changed } };
      const attention = copy.browser_attention;
      const history = record(attention) && typeof attention.data_ref === 'string' ? resolved.get(attention.data_ref) : undefined;
      if (history && record(attention) && ['partial_collection', 'collection_continuation'].includes(String(attention.kind))) {
        const { retry_call: _retry, next_call: _next, after_recovery_steps: _recovery, ...evidence } = attention;
        copy.browser_attention = { ...evidence, historical: true, ...history, note: history.state === 'continued'
          ? `Call ${history.resolved_by_call} continued this retained capture. The earlier coverage and stop evidence remain available.`
          : `Call ${history.resolved_by_call} already dispatched the proposed action. Use its receipt to determine the outcome.` };
      }
      output[i] = { ...call, result: copy };
    }
    // Record evidence only after projecting this call, so its own capture
    // cannot retire a plan it just produced.
    if (call.status === 'ok') for (const { page, read } of tabReads) {
      if (!Number.isSafeInteger(read.step) || read.data_format !== 'form_data'
        || !isBridgeFormData({ entries: read.entries, complete: read.complete })
        || !isBridgeFormControls(read.form_controls) || !read.form_controls.complete) continue;
      const key = formReadKey(page, parsed.steps[Number(read.step) - 1]);
      if (key !== undefined) formReads.set(key, i + 1);
    }
    const runFinished = roots.some(root => root.done === parsed.steps.length && root.of === parsed.steps.length);
    const effects = run.success === false && Array.isArray(run.errors) ? run.errors.flatMap(error => {
      if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return [];
      return readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details.batch_progress?.effects ?? [];
    }) : [];
    for (const [j, step] of parsed.steps.entries()) {
      if (!runFinished && !effects.some(effect => effect.step === j + 1)) continue;
      const key = collectionActionKey(step, j === 0 ? args.page : undefined);
      if (key !== undefined) dispatched.set(key, i + 1);
    }
    const computations: Record<string, unknown>[] = [...roots.flatMap(root => Array.isArray(root.data) ? root.data.filter(record) : []),
      ...reads.flatMap(read => record(read.data) ? [{ ...read.data, step: read.step }] : [])];
    for (const data of computations) {
      if (!Number.isSafeInteger(data.step) || parsed.steps[Number(data.step) - 1]?.do !== 'data'
        || typeof data.data_ref !== 'string' || !BROWSER_DATA_REF.test(data.data_ref)
        || !Array.isArray(data.derived_from) || !Array.isArray(data.sources) || data.sources.length < 2
        || !collectionSourceCounts(data.sources)) continue;
      for (const parent of data.derived_from) if (typeof parent === 'string' && BROWSER_DATA_REF.test(parent)) continued.set(parent, i + 1);
    }
  }
  if (!retiredActions.size) return output;
  // The completed batch's original arguments can otherwise reproduce the same
  // stale action. Keep the step number and other inputs in the model's history.
  return output.map((call, index) => {
    const args = call.args;
    if (!BATCH_TOOLS.has(call.tool_name) || call.tier !== 2 || !record(call.result) || call.result.recipe_id !== 'act-on-web-page'
      || !record(args) || !Array.isArray(args.steps)) return call;
    const parsed = parseBrowserActSteps(args.steps);
    if (!parsed.ok) return call;
    const steps = [...args.steps];
    let changed = false;
    for (const [position, step] of parsed.steps.entries()) {
      const key = collectionActionKey(step, position === 0 ? args.page : undefined);
      const resolvedBy = key === undefined ? undefined : retiredActions.get(key);
      if (resolvedBy === undefined || resolvedBy > index + 1) continue;
      steps[position] = { historical_collection_action: { action: step.do, resolved_by_call: resolvedBy } };
      changed = true;
    }
    return changed ? { ...call, args: { ...args, steps } } : call;
  });
};

type Observation = { key: string; id: string; page: string; url: string; call: number; position: number; fresh: boolean; whole: boolean;
  view: Record<string, unknown>; superseded?: string; invalidated?: number; lines?: ReadonlySet<string> };
type Navigation = { call: number; position: number; before: string; after: string };

const lastNavigationInTab = (page: string, navigations: Navigation[]) => {
  const tab = browserTabKey(page);
  for (let i = navigations.length - 1; i >= 0; i--) {
    const event = navigations[i]!;
    if (browserTabKey(event.after) === tab) return event;
  }
};

/** Find the original retirement in the latest confirmed chain for this tab. */
const retiredNavigation = (page: string, navigations: Navigation[]) => {
  const current = lastNavigationInTab(page, navigations);
  if (!current || current.after === page) return;
  const tab = browserTabKey(page);
  let next = current.after;
  for (let index = navigations.length - 1; index >= 0; index--) {
    const move = navigations[index]!;
    if (move.after !== next || browserTabKey(move.before) !== tab) continue;
    if (move.before === page) return { departure: move, current };
    next = move.before;
  }
};

// Suggest one read only. Earlier failed or ambiguous attempts suppress this
// path even when a live list keeps giving the intended link a different ref.
function refusedRecordRead(calls: readonly ChatPriorToolCall[], observations: Observation[]) {
  const call = calls.at(-1);
  if (call?.tier !== 2 || call.status !== 'ok' || !BATCH_TOOLS.has(call.tool_name) || !record(call.args)
    || !record(call.result) || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false
    || !Array.isArray(call.result.errors) || call.result.errors.length !== 1) return;
  const error = call.result.errors[0];
  if (!record(error) || error.code !== 'DOM_SELECTOR_NOT_FOUND' || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const state = unacknowledgedAction(failure), progress = failure?.batch_progress;
  const target = state?.target, view = state?.view, block = view?.record_block;
  if (!state || state.after_step !== 1 || state.transition !== 'same_document' || state.view_status !== 'fresh'
    || state.current_page !== state.before_page || state.check_status !== 'not_requested' || progress?.page_state !== 'ready'
    || progress.completed_steps.length || failure?.completed_files?.length || target?.tag !== 'a' || !target.label || !block
    || view?.read_state.settled !== true || (view.read_state.document_response_status ?? 200) >= 400
    || block.total !== block.titles.length || block.titles.some(item => item.ref === target.ref)
    || block.titles.filter(item => item.title === target.label).length !== 1) return;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok || parsed.steps.length !== progress.total_steps) return;
  const step = parsed.steps[0];
  if (step?.do !== 'click' || step.url || step.ref !== target.ref || (step.page ?? call.args.page) !== state.current_page) return;
  const fresh = observations.find(item => item.call === calls.length - 1 && item.page === state.current_page
    && item.fresh && item.whole && !item.invalidated && !item.superseded && item.view.outline === view.outline);
  if (!fresh || calls.slice(0, -1).some(prior => BATCH_TOOLS.has(prior.tool_name)
    && (prior.status !== 'ok' || !record(prior.result) || prior.result.success !== true))) return;
  return { observation_id: fresh.id, block: block.block,
    note: 'The click was refused. Inspect this block on the current page to check the record before deciding on a new action.' };
}

/** Match the refusal to the only attempted effect in the batch. */
const unacknowledgedAction = (details: BrowserFailureDetails | undefined) => {
  const post = details?.post_action, progress = details?.batch_progress;
  if (post?.action_status !== 'refused' || !progress
    || progress.failed_step !== post.after_step || progress.effects.length !== 1) return;
  const [effect] = progress.effects;
  if (effect?.step === post.after_step && effect.attempted === 1 && effect.acknowledged === 0) return post;
};

/** A command refused by the Bridge because its document was unavailable. */
const unavailableDocumentRefusal = (details: BrowserFailureDetails | undefined) => {
  const post = unacknowledgedAction(details);
  return post?.reason === 'document_unavailable' ? post : undefined;
};

const refusedBrowserFill = (call: ChatPriorToolCall | undefined) => {
  if (call?.tier !== 2 || call.status !== 'ok' || !BATCH_TOOLS.has(call.tool_name) || !record(call.args) || !record(call.result)
    || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false || !Array.isArray(call.result.errors)
    || call.result.errors.length !== 1) return;
  const [error] = call.result.errors;
  if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act'
    || error.code !== 'DOM_SELECTOR_NOT_FOUND' && error.code !== 'DOM_SELECTOR_MISSING') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const progress = details?.batch_progress;
  const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!progress || !parsed.ok || progress.total_steps !== parsed.steps.length) return;
  const binding = details?.binding_mismatch;
  if (binding) {
    const fill = parsed.steps[binding.ref_step - 1];
    if (binding.requested_page !== call.args.page || browserAddressesMatch(binding.requested_page, binding.url)
      || progress.failed_step !== 1 || parsed.steps.slice(0, binding.ref_step - 1).some(step => step.do !== 'data')
      || fill?.do !== 'type' || !fill.ref || fill.page !== undefined || fill.url !== undefined
      || fill.delivery === 'paste' || fill.pick !== undefined) return;
    // A host binding refusal occurs before the data prefix or the fill runs.
    return { page: binding.page, ref: fill.ref, binding, earlier: undefined, missingOnCurrent: false,
      failedStep: binding.ref_step, retained: undefined, literalChoice: undefined };
  }
  const post = unacknowledgedAction(details);
  if (!post || error.code !== 'DOM_SELECTOR_NOT_FOUND') return;
  const earlier = post.reason === 'document_unavailable' && post.target?.source === 'kept_read' ? post.target : undefined;
  const missingOnCurrent = post.reason === undefined && post.target === undefined && post.view_status === 'fresh'
    && post.transition === 'same_document' && post.before_page === post.current_page && post.before_page === progress.current_page;
  if (!earlier && !missingOnCurrent) return;
  if (progress.completed_steps.length !== post.after_step - 1
    || parsed.steps.slice(0, post.after_step - 1).some(step => step.do !== 'data')) return;
  const fill = parsed.steps[post.after_step - 1];
  if (fill?.do !== 'type' || !fill.ref || fill.url !== undefined || fill.delivery === 'paste'
    || fill.pick !== undefined || earlier && fill.ref !== earlier.ref || (fill.page ?? call.args.page) !== post.before_page) return;
  const literalChoice = earlier?.tag === 'select' && fill.submit !== true && typeof fill.value === 'string' ? fill.value : undefined;
  if (!fill.value_from && literalChoice === undefined) return;
  const [retained, ambiguous] = (isBrowserDataLatest(fill.value_from) && !details?.completed_data_truncated
    ? details?.completed_data?.filter(row => row.step === post.after_step - 1 && row.from === 'data'
      && row.kind === 'string' && row.source_complete && typeof row.value === 'string') : undefined) ?? [];
  return { page: post.before_page, ref: fill.ref, binding: undefined, earlier, missingOnCurrent, failedStep: post.after_step,
    retained: ambiguous ? undefined : retained, literalChoice };
};

const fillIdentity = (field: BrowserInteractionTarget) => field.label.trim() && !field.label_truncated
  && !field.context && !field.frame_path && !field.disabled && !field.readonly && field.actions.includes('type')
  ? canonical([field.tag, field.type, field.role, field.label, field.contenteditable,
    field.json_named_arrays, field.json_rows_in_column_order, field.json_row_groups, field.json_row_groups_required]) : undefined;

const completePageTargets = (observation: Observation | undefined) => {
  const inventory = observation?.view.interaction_targets, read = observation?.view.read_state;
  if (observation?.whole && isBrowserReadState(read) && read.loading === false && read.settled === true
    && isBrowserInteractionTargets(inventory) && inventory.scope === 'page' && inventory.source_complete && inventory.items_complete) {
    return inventory.items;
  }
};

function observedSelectOption(observation: Observation, target: BrowserInteractionTarget, value: string) {
  const { control_evidence, read_state } = observation.view;
  if (target.tag !== 'select' || target.multiple || !isBrowserReadState(read_state)
    || (read_state.document_response_status ?? 200) >= 400 || !isBrowserControlEvidence(control_evidence)
    || control_evidence.scope !== 'page' || !control_evidence.complete) return;
  const [control, other] = control_evidence.items.filter(item => item.ref === target.ref);
  if (!control || other || control.kind !== 'select' || !control.native || control.disabled || !control.options_complete
    || control.value_kind !== 'option_value_or_label' || !control.options) return;
  const values = control.options.filter(option => option.value === value);
  const [option, ambiguous] = values.length ? values : control.options.filter(option => option.label === value.trim());
  if (option && !ambiguous && !option.disabled) return option;
}

function retiredFillRecovery(call: ChatPriorToolCall, navigations: Navigation[], observations: Observation[], callIndex: number) {
  const refused = refusedBrowserFill(call);
  if (!refused) return;
  const current = lastNavigationInTab(refused.page, navigations);
  if (!current) return;
  const tab = browserTabKey(refused.page);
  const [latest, ...history] = observations.filter(view => view.fresh && browserTabKey(view.page) === tab)
    .sort((left, right) => right.call - left.call || right.position - left.position);
  if (latest?.page !== current.after || latest.call < current.call) return;
  const binding = refused.binding;
  const requested = binding && browserDestinationKey(binding.requested_page);
  if (binding && (!requested || latest.page !== binding.page
    || browserDestinationKey(latest.url) !== browserDestinationKey(binding.url))) return;
  if (refused.missingOnCurrent) {
    const targets = completePageTargets(latest);
    if (latest.page !== refused.page || latest.call !== callIndex || !targets || targets.some(target => target.ref === refused.ref)) return;
  }
  const matching = (page: string) => {
    const departure = retiredNavigation(page, navigations)?.departure;
    if (!departure) return;
    const original = history.find(view => view.page === page && view.view.interaction_targets !== undefined && (view.call < departure.call
      || view.call === departure.call && view.position < departure.position));
    const targets = completePageTargets(original);
    if (!original || !targets || requested && browserDestinationKey(original.url) !== requested) return;
    const [target, other] = targets.filter(item => item.ref === refused.ref);
    if (!target || other || refused.earlier && target.tag !== refused.earlier.tag || target.frame_path || !target.actions.includes('type')) return;
    const identity = fillIdentity(target);
    const uniqueField = identity && targets.filter(item => fillIdentity(item) === identity).length === 1 ? identity : undefined;
    if (refused.literalChoice !== undefined && (!uniqueField || !observedSelectOption(original, target, refused.literalChoice))) return;
    return { original, uniqueField };
  };
  const candidates = requested || refused.missingOnCurrent ? new Set(history.map(view => view.page)) : [refused.page];
  const [match, ambiguous] = [...candidates].flatMap(page => matching(page) ?? []);
  if (!match || ambiguous || refused.missingOnCurrent && !match.uniqueField) return;
  const { original, uniqueField } = match;
  let bridgeId: string | undefined;
  try {
    bridgeId = browserPageOwner(original.page)?.bridge_id;
    const address = new URL(original.url);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) return;
  } catch { return; }
  const steps = [{ do: 'read', url: original.url, form: 'outline' }];
  if (!bridgeId || !parseBrowserActSteps(steps).ok) return;
  return { uniqueField, refused, offer: { kind: 'retired_fill', failed_step: refused.failedStep, earlier_url: original.url, current_page: current.after,
    next_call: { tool: call.tool_name, args: { steps, bridge_id: bridgeId } },
    note: binding
      ? 'The browser refused the batch before it ran. Read the previously observed form address for current page and field references.'
      : refused.literalChoice !== undefined
        ? 'The choice was refused on an earlier document. Read the previously observed address for the current controls.'
        : refused.missingOnCurrent
        ? 'This field was observed on an earlier document in the same tab. Read that address for fresh field and page references. The retained calculation remains available.'
        : 'The fill was refused on an earlier document. Read the original address to obtain the current field and page references. The retained calculation remains available.' } };
}

function retainedTextFitsField(text: unknown, field: BrowserInteractionTarget) {
  if (typeof text !== 'string') return false;
  const groups = field.json_named_arrays ?? field.json_row_groups;
  if (!groups) return true;
  try {
    const value: unknown = JSON.parse(text);
    return record(value) && Object.keys(value).length === groups.length
      && !preparedNamedArrayIssues(text, groups, field.json_rows_in_column_order === true || field.json_row_groups_required === true);
  } catch { return false; }
}

/** Pair a successful address read with the immediately preceding refused fill. */
function reopenedRetiredFill(call: ChatPriorToolCall, previous: ChatPriorToolCall | undefined,
  navigations: Navigation[], views: Observation[], index: number) {
  if (!previous || call.tier !== 2 || call.tool_name !== previous.tool_name || call.status !== 'ok' || !record(call.args) || !record(call.result)
    || call.result.success !== true || call.result.recipe_id !== 'act-on-web-page') return;
  const plan = parseBrowserActSteps(call.args.steps);
  if (!plan.ok || plan.steps.length !== 1 || plan.steps[0]?.do !== 'read') return;
  const proof = retiredFillRecovery(previous, navigations.filter(move => move.call < index), views.filter(view => view.call < index), index - 1);
  if (!proof) return;
  const { earlier_url, next_call, failed_step } = proof.offer;
  if (canonical(plan.steps) !== canonical(next_call.args.steps) || call.args.bridge_id !== next_call.args.bridge_id) return;
  const [fresh, other] = views.filter(view => view.call === index && view.fresh && view.whole && view.url === earlier_url);
  if (!fresh || other || fresh.page === proof.refused.page || !isBrowserReadState(fresh.view.read_state)
    || fresh.view.read_state.loading !== false || fresh.view.read_state.settled !== true) return;
  try { if (browserPageOwner(fresh.page)?.bridge_id !== next_call.args.bridge_id) return; } catch { return; }
  const inventory = fresh.view.interaction_targets;
  const matches = proof.uniqueField && isBrowserInteractionTargets(inventory) && inventory.scope === 'page'
    && inventory.source_complete && inventory.items_complete ? inventory.items.filter(item => fillIdentity(item) === proof.uniqueField) : [];
  const [field, ambiguous] = matches;
  const draft = proof.refused.retained;
  const literal = proof.refused.literalChoice;
  const option = literal !== undefined && field && !ambiguous ? observedSelectOption(fresh, field, literal) : undefined;
  const choiceNote = literal === undefined ? undefined : option?.selected
    ? 'The original address is open and the requested option is already selected. Continue using the current page.'
    : 'The original address is open. Check the current options before changing the selection.';
  const fill = field && !ambiguous && draft && retainedTextFitsField(draft.value, field)
    ? { tool: call.tool_name, args: { page: fresh.page, steps: [{ do: 'type', ref: field.ref, value_from: draft.data_ref }] } } : undefined;
  return { kind: 'retired_fill_reopened', failed_step, page: fresh.page, ...(fill ? { fill_call: fill } : {}),
    note: fill ? 'The original address is open and the field is freshly observed. Use the retained text on this current field and continue the remaining actions.'
      : choiceNote ?? (proof.refused.binding
        ? 'The original address is open. The rejected batch did not run. Use the current page handle and fresh field references to continue.'
        : 'The original address is open. Use the fresh observation to choose the current field and verify the retained data before filling.') };
}

const controlName = (name: string) => name.trim().replace(/\s+/gu, ' ').toLowerCase();

/** A plain link click with only a destination read pending can also collect
 * the evidence by address. A read never stands in for a click or its checks. */
const pendingDestinationRead = (steps: readonly BrowserActStep[]) => {
  const [click, ...pending] = steps;
  if (click?.do !== 'click' || click.point || click.modifiers || click.button || click.count || click.download_wait
    || click.success_when || click.fail_when || click.then_read || click.then_read_controlled || click.within) return;
  const read = pending.pop();
  if (!read || read.do !== 'read' && (read.do !== 'table' || read.choices !== undefined)
    || read.page !== undefined || read.url !== undefined || read.ref !== undefined
    || pending.some(step => step.do !== 'wait' || Object.keys(step).some(key => key !== 'do' && key !== 'seconds'))) return;
  return read;
};

/** Keep completed detail reads and recover the requested evidence by its observed link. */
function groupedReadOriginRecovery(call: ChatPriorToolCall | undefined, observations: Observation[], callIndex: number) {
  if (call?.tier !== 2 || call.status !== 'ok' || !BATCH_TOOLS.has(call.tool_name)
    || !record(call.args) || typeof call.args.page !== 'string' || !record(call.result)
    || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false
    || !Array.isArray(call.result.errors) || call.result.errors.length !== 1) return;
  const [error] = call.result.errors;
  if (!record(error) || error.code !== 'DOM_SELECTOR_NOT_FOUND' || !record(error.source)
    || error.source.ingredient_slug !== 'dom-act') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const progress = details?.batch_progress, lookup = details?.control_lookup;
  const page = call.args.page, currentPage = progress?.current_page;
  if (!progress || !currentPage || browserTabKey(currentPage) === browserTabKey(page)
    || details?.post_action || details?.binding_mismatch || details?.check_failure
    || lookup?.page !== currentPage || !lookup.complete) return;
  const plan = parseBrowserActSteps(call.args.steps, { page });
  if (!plan.ok || progress.total_steps !== plan.steps.length) return;
  const group = plan.steps[progress.failed_step - 2];
  const tail = plan.steps.slice(progress.failed_step - 1);
  const [click, ...pending] = tail;
  const follow = pending.length >= 2 && isLinkedTableReadContinuation(pending.slice(-2)) ? pending.at(-1) : undefined;
  const check = click?.do === 'click' ? click.success_when : undefined;
  const pageChange = follow !== undefined && check?.page_changes === true
    && Object.keys(check).every(key => key === 'page_changes' || key === 'seconds');
  const read = pendingDestinationRead([
    ...(pageChange && click?.do === 'click' ? [{ ...click, success_when: undefined }] : click ? [click] : []),
    ...pending.slice(0, follow === undefined ? pending.length : -1),
  ]);
  if (group?.do !== 'read' || !group.urls && group.urls_from === undefined || group.page || group.url || !read
    || click?.do !== 'click' || click.page || click.url || click.page_from || !click.text || (click.role && click.role !== 'link')) return;
  const [effect] = progress.effects;
  if (progress.effects.length !== 1 || effect?.step !== progress.failed_step - 1
    || effect.attempted < 2 || effect.attempted !== effect.acknowledged
    || !progress.completed_steps.includes(effect.step)
    || !details?.completed_reads?.some(saved => saved.step === effect.step && saved.observation?.page === currentPage)) return;

  const name = controlName(click.text), tab = browserTabKey(page);
  if (lookup.controls.some(control => controlName(control.name) === name)) return;
  const source = observations.findLast(view => view.fresh && view.call < callIndex && browserTabKey(view.page) === tab
    && (view.page !== page || view.view.interaction_targets !== undefined));
  if (source?.page !== page || source.invalidated !== undefined || source.superseded !== undefined) return;
  const [link, other] = completePageTargets(source)?.filter(item => item.actions.includes('click')
    && !item.label_truncated && controlName(item.label) === name && (!click.role || item.tag === 'a' || item.role === 'link')) ?? [];
  if (!link?.href || other || link.tag !== 'a' || link.frame_path || link.disabled || pageChange && !link.next_page) return;
  let bridgeId: string | undefined;
  try {
    bridgeId = browserPageOwner(page)?.bridge_id;
    const address = new URL(source.url), destination = new URL(link.href);
    if (!bridgeId || browserPageOwner(currentPage)?.bridge_id !== bridgeId || address.origin !== destination.origin
      || !['http:', 'https:'].includes(address.protocol) || address.username || address.password
      || destination.username || destination.password || browserAddressesMatch(source.url, link.href)) return;
  } catch { return; }
  const next = [{ ...read, url: link.href }, ...(follow ? [follow] : [])];
  if (!parseBrowserActSteps(next).ok) return;
  return { kind: 'linked_destination', failed_step: progress.failed_step, current_page: currentPage,
    next_call: { tool: call.tool_name, args: { steps: next, bridge_id: bridgeId } },
    note: 'The grouped read finished on a different tab. The starting page showed one matching link. Read its observed destination and reuse the completed detail reads.' };
}

/** Recover source evidence after a confirmed same-tab transition. The offer
 * is limited to reading the observed address, so an earlier control can never
 * be replayed on the new document. */
function documentRecovery(call: ChatPriorToolCall | undefined, navigations: Navigation[], observations: Observation[]) {
  if (call?.tier !== 2 || !BATCH_TOOLS.has(call.tool_name) || !record(call.args) || !record(call.result)
    || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false || !Array.isArray(call.result.errors)) return;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok) return;
  const step = parsed.steps[0];
  if (!step || step.url !== undefined || step.do !== 'click' && step.do !== 'table') return;
  const page = step.page ?? call.args.page;
  if (typeof page !== 'string') return;
  const failure = call.result.errors.flatMap(error => {
    if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act'
      || !['DOM_SELECTOR_NOT_FOUND', 'DOM_SELECTOR_MISSING'].includes(String(error.code))) return [];
    const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
    return details && (error.code === 'DOM_SELECTOR_NOT_FOUND' || details.binding_mismatch) ? [details] : [];
  })[0];
  const progress = failure?.batch_progress;
  if (!progress || progress.failed_step !== 1 || progress.completed_steps.length || progress.effects.some(effect => effect.acknowledged)) return;
  const state = failure?.post_action;
  const controls = state?.view?.interaction_targets;
  const name = step.do === 'click' && step.text && step.within === undefined && (step.role === undefined || step.role === 'link')
    ? controlName(step.text) : undefined;
  const lookup = failure?.control_lookup;
  const earlierName = name !== undefined && !state && progress.current_page === page && progress.effects.length === 0
    && lookup?.page === page && lookup.complete && lookup.total === lookup.controls.length
    && lookup.controls.every(item => controlName(item.name) !== name);
  const earlierControl = earlierName || step.do === 'click' && step.ref && state?.action_status === 'refused'
    && state.view_status === 'fresh' && state.current_page === page && state.transition === 'same_document'
    && state.view?.read_state.settled === true && isBrowserInteractionTargets(controls) && controls.scope === 'page'
    && controls.source_complete && controls.items_complete && !controls.items.some(item => item.ref === step.ref);
  const refusedDocument = unavailableDocumentRefusal(failure);
  const retiredControl = step.do === 'click' && step.ref && refusedDocument?.before_page === page
    && refusedDocument.target?.source === 'kept_read' && refusedDocument.target.ref === step.ref && refusedDocument.target.tag === 'a';
  const retiredTable = step.do === 'table' && step.ref === undefined && step.selector === undefined
    && !state && progress.page_state === 'unknown' && progress.effects.length === 0;
  const binding = failure?.binding_mismatch;
  const boundLinkRead = binding?.requested_page === page && binding.ref_step === 1
    && progress.total_steps === parsed.steps.length && !progress.effects.length && step.do === 'click' && step.ref
    ? pendingDestinationRead(parsed.steps) : undefined;
  if (!earlierControl && !retiredControl && !retiredTable && !boundLinkRead) return;

  const observedPage = boundLinkRead && binding ? binding.page : page;
  const tab = browserTabKey(observedPage);
  const retiredLink = retiredControl ? retiredNavigation(observedPage, navigations) : undefined;
  const transition = retiredLink?.departure ?? lastNavigationInTab(observedPage, navigations);
  if (!transition || (earlierControl || boundLinkRead ? transition.after : transition.before) !== observedPage) return;
  const currentPage = retiredLink?.current.after ?? transition.after;
  const ordered = observations.filter(item => item.fresh && browserTabKey(item.page) === tab)
    .sort((a, b) => b.call - a.call || b.position - a.position);
  if (ordered[0]?.page !== currentPage) return;
  // A slim read with no control inventory leaves the earlier link address
  // available for a read. A newer inventory, even partial, takes precedence.
  const source = ordered.find(item => item.page === transition.before
    && (boundLinkRead ? item.view.interaction_targets !== undefined : item.whole)
    && (item.call < transition.call || item.call === transition.call && item.position < transition.position));
  if (!source?.whole || !isBrowserReadState(source.view.read_state) || source.view.read_state.loading !== false
    || source.view.read_state.settled !== true) return;
  if (boundLinkRead && (!binding || !browserAddressesMatch(page, source.url)
    || !browserAddressesMatch(binding.url, ordered[0].url))) return;
  const original = source.view.interaction_targets;
  const extraction = source.view.extraction_targets;
  let linked: string | undefined;
  if ((earlierControl || retiredControl || boundLinkRead) && step.do === 'click') {
    if (!isBrowserInteractionTargets(original)
      || ((earlierName || boundLinkRead) && (!original.source_complete || !original.items_complete))) return;
    const [link, other] = original.items.filter(item => item.actions.includes('click') &&
      (earlierName ? !item.label_truncated && controlName(item.label) === name && (!step.role || item.tag === 'a' || item.role === 'link')
        : item.ref === step.ref));
    if (!link || other || link.tag !== 'a' || link.frame_path) return;
    if (earlierName && lookup?.url !== ordered[0]?.url) return;
    linked = link.href;
    if (linked && retiredControl && refusedDocument?.target?.href) {
      const target = new URL(linked);
      if (target.origin + target.pathname !== refusedDocument.target.href) linked = undefined;
    }
  }
  if (retiredTable && (!isBrowserExtractionTargets(extraction) || !extraction.tables_complete
    || extraction.tables.length !== 1 || !extraction.tables[0]?.step)) return;
  let address: URL;
  try { address = new URL(source.url); } catch { return; }
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) return;
  const pendingRead = linked ? boundLinkRead ?? pendingDestinationRead(parsed.steps) : undefined;
  if (linked && pendingRead) {
    const next = { ...pendingRead, url: linked };
    let bridgeId: string | undefined;
    if (boundLinkRead) {
      try { bridgeId = browserPageOwner(observedPage)?.bridge_id; } catch { return; }
    }
    if (parseBrowserActSteps([next]).ok) return { kind: 'linked_destination',
      earlier_url: source.url, current_page: currentPage,
      next_call: { tool: call.tool_name, args: { steps: [next], ...(bridgeId ? { bridge_id: bridgeId } : {}) } },
      note: 'The earlier document showed this link. To read its destination, use the observed address directly. The current tab stays available.' };
  }
  if (boundLinkRead) return;
  const next = retiredTable ? { do: 'table', url: source.url } : { do: 'read', url: source.url, form: 'outline' };
  if (!parseBrowserActSteps([next]).ok) return;
  return { kind: retiredTable ? 'retired_table' : retiredControl ? 'retired_control' : 'earlier_control',
    earlier_url: source.url, current_page: currentPage,
    next_call: { tool: call.tool_name, args: { steps: [next] } },
    note: retiredTable
      ? 'The requested table belonged to a document this tab has left. Read the table at its observed URL to keep the current document available.'
      : 'The refused control was observed on the earlier document in this tab. Read that document at its observed URL, then use its fresh page and control references.' };
}

// Step reads occupy 1..max. Unnumbered results follow them, then a new
// observation sampled at the end of the batch. The action keeps its own step.
const unnumberedRead = BROWSER_ACT_MAX_STEPS + 1;
export const finalBrowserViewPosition = unnumberedRead + 0.5;

/** Label the ordering of actually retained observations, without replacing
 * their content or implying that a later action left the page unchanged.
 * IDs refer only to this packet's one-based prior_tool_calls sequence. */
export const projectBrowserObservationOrder = (calls: readonly ChatPriorToolCall[]): readonly ChatPriorToolCall[] => {
  const latest = new Map<string, Observation>();
  const observations = new Map<string, Observation>();
  const recordLatest = (item: Observation) => {
    const previous = latest.get(item.key);
    if (previous) previous.superseded = item.id;
    latest.set(item.key, item);
  };
  const navigations: Navigation[] = [];
  const signatures = new Map<number, Map<string, string>>();
  const mutations: Array<{ tab: string; call: number; position: number }> = [];
  let visited = 0, unsafe = false;
  const visit = (value: unknown, parent: { page?: string; url?: string; position?: number },
    found: (v: Record<string, unknown>, page: string, url: string, position: number) => void, depth = 0): void => {
    if (++visited > 20_000 || depth > 32) { unsafe = true; return; }
    if (Array.isArray(value)) { for (const item of value) visit(item, parent, found, depth + 1); return; }
    if (!record(value)) return;
    const page = typeof value.page === 'string' ? value.page : parent.page;
    const url = typeof value.url === 'string' ? value.url : parent.url;
    const position = isBrowserPostActionState(value) ? (value.view_after_reads ? finalBrowserViewPosition : value.after_step + 0.5)
      : isBrowserFailureObservation(value) ? value.step + 0.5
      : Number.isSafeInteger(value.step) ? Number(value.step) : parent.position ?? unnumberedRead;
    if (page && page.length <= 512 && url !== undefined && url.length <= 2_048 && isBrowserReadState(value.read_state)
      && ['outline', 'text', 'lines'].some(key => typeof value[key] === 'string')) found(value, page, url, position);
    for (const [key, child] of Object.entries(value)) if (key !== 'read_state') visit(child, { page, url, position }, found, depth + 1);
  };
  const signature = (value: Record<string, unknown>, page: string, url: string) => canonical([page, url, value.step,
    value.read_state, value.outline ?? value.text ?? value.lines]);
  const roots = (run: Record<string, unknown>): unknown[] => {
    if (run.success === true && record(run.output) && Array.isArray(run.output.render)) return [run.output.render,
      ...(isBrowserPostActionState(run.browser_state) ? [run.browser_state] : [])];
    if (run.success !== false || !Array.isArray(run.errors)) return [];
    return run.errors.flatMap(error => {
      if (!record(error) || !record(error.source) || error.source.ingredient_slug !== 'dom-act') return [];
      const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
      return [...(failure?.details.post_action ? [failure.details.post_action] : []), ...(failure?.details.failure_observation ? [failure.details.failure_observation] : [])];
    }).concat(isBrowserPostActionState(run.browser_state) ? [run.browser_state] : [],
      isBrowserFailureObservation(run.browser_observation) ? [run.browser_observation] : []);
  };
  for (const [index, call] of calls.entries()) {
    const slug = call.tool_name.replace(/^(recued-core|kitchen)\//, '');
    if (call.tier !== 2 || !/^(recued-core|kitchen)\//.test(call.tool_name)
      || !['inspect-web-page', 'read-web-text', 'read-web-element', 'act-on-web-page'].includes(slug)
      || !record(call.result) || call.result.recipe_id !== slug) continue;
    const run = call.result, values = roots(run);
    if (slug === 'act-on-web-page') {
      const failures = run.success === false && Array.isArray(run.errors) ? run.errors.flatMap(error =>
        record(error) && record(error.source) && error.source.ingredient_slug === 'dom-act'
          ? readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details ?? []
          : []) : [];
      const retired = failures.map(unavailableDocumentRefusal).find(post => post && retiredNavigation(post.before_page, navigations));
      for (const details of failures) {
        const page = details?.batch_progress?.current_page;
        if (details?.check_failure && !details.post_action && page) mutations.push({ tab: browserTabKey(page), call: index, position: details.check_failure.step });
      }
      // Only an actual host result can invalidate a view. Never infer a write
      // from arbitrary captured data, a URL alone, or an unexecuted proposal.
      const posts: BrowserPostActionState[] = [];
      const scan = (v: unknown, depth = 0): void => {
        if (depth > 12) return;
        if (isBrowserPostActionState(v)) { posts.push(v); return; }
        if (Array.isArray(v)) { for (const item of v) scan(item, depth + 1); }
        else if (record(v)) for (const [key, item] of Object.entries(v)) if (['data', 'tabs', 'post_action'].includes(key)) scan(item, depth + 1);
      };
      for (const value of values) scan(value);
      for (const post of posts) {
        if (retired && post.before_page === retired.before_page && post.after_step === retired.after_step) continue;
        const tab = browserTabKey(post.before_page);
        mutations.push({ tab, call: index, position: post.after_step });
        if (post.action_status === 'acknowledged' && post.transition === 'new_document' && post.view_status === 'fresh'
          && post.current_page && browserTabKey(post.current_page) === tab) {
          navigations.push({ call: index, position: post.after_step, before: post.before_page, after: post.current_page });
        }
      }
      const args = call.args;
      const parsed = record(args) ? parseBrowserActSteps(args.steps) : undefined;
      const collectStep = parsed?.ok ? parsed.steps.findIndex(step => step.do === 'collect') + 1 : 0;
      if (collectStep && run.success === true && record(run.output) && Array.isArray(run.output.render)) {
        // Collect is read-only for approval, but its observed navigation retires
        // the earlier document. Only data can follow it in the browser batch.
        for (const row of run.output.render) {
          if (!record(row) || row.type !== 'json' || !record(row.data) || !Array.isArray(row.data.tabs)) continue;
          for (const tab of row.data.tabs) {
            if (!record(tab) || !Array.isArray(tab.reads)) continue;
            const collection = tab.reads.find(read => record(read) && read.step === collectStep)?.collection;
            if (!record(collection) || !Array.isArray(collection.pages)) continue;
            const before = collection.pages[0]?.page;
            const after = tab.page ?? collection.pages.at(-1)?.page;
            if (typeof before !== 'string' || typeof after !== 'string' || before === after
              || /^https?:/i.test(before) || /^https?:/i.test(after)) continue;
            const route = browserTabKey(before);
            if (route === browserTabKey(after)) mutations.push({ tab: route, call: index, position: collectStep });
          }
        }
      }
      if (parsed?.ok && record(args) && typeof args.page === 'string' && !/^https?:/i.test(args.page)) {
        const progress = failures.flatMap(details => details.batch_progress?.effects ?? []);
        let page: string | undefined = args.page;
        parsed.steps.forEach((step, i) => {
          if (step.url) page = undefined;
          if (step.page) page = step.page;
          if (retired && page === retired.before_page && i + 1 === retired.after_step) return;
          if (page && browserActStepWrites(step) && (run.success === true || progress.some(effect => effect.step === i + 1))) {
            mutations.push({ tab: browserTabKey(page), call: index, position: i + 1 });
          }
        });
      }
    }
    const perCall = new Map<string, string>();
    const finalViews: Observation[] = [];
    for (const value of values) visit(value, {}, (v, page, url, position) => {
      if (!isBrowserReadState(v.read_state) || v.read_state.scope.kind === 'unknown') return;
      const hash = signature(v, page, url);
      if (perCall.has(hash)) return;
      const id = `c${index + 1}:r${perCall.size + 1}`;
      const key = canonical([page, url, v.read_state.scope]);
      const whole = v.read_state.scope.kind === 'page' && v.read_state.complete === true;
      const text = typeof v.outline === 'string' ? v.outline : typeof v.text === 'string' ? v.text : typeof v.lines === 'string' ? v.lines : '';
      const item = { key, id, page, url, call: index, position, view: v, fresh: v.read_state.source === 'bridge_read', whole,
        ...(whole ? { lines: new Set(comparableLines(text)) } : {}) };
      observations.set(id, item); perCall.set(hash, id);
      // Assign IDs in packet order but apply final captures after the tab reads.
      if (position === finalBrowserViewPosition) finalViews.push(item);
      else recordLatest(item);
    });
    for (const view of finalViews) recordLatest(view);
    if (perCall.size) signatures.set(index, perCall);
  }
  if (unsafe || !observations.size) return calls;
  const after = (call: number, position: number, item: Observation) => call > item.call || call === item.call && position > item.position;
  for (const item of observations.values()) {
    const mutation = mutations.find(event => event.tab === browserTabKey(item.page) && after(event.call, event.position, item));
    const route = [...observations.values()].find(view => view.fresh && browserTabKey(view.page) === browserTabKey(item.page)
      // A clipped final view may have no targets. Borrowing controls from
      // this batch's earlier full read would restore the pre-refresh list.
      && (view.page !== item.page || view.url !== item.url || view.whole
        || view.call === item.call && view.position === finalBrowserViewPosition)
      && after(view.call, view.position, item));
    const priorMutation = !item.fresh && mutations.find(event => event.tab === browserTabKey(item.page)
      && (event.call < item.call || event.call === item.call && event.position < item.position));
    item.invalidated = mutation ? mutation.call + 1 : route ? route.call + 1 : priorMutation ? priorMutation.call + 1 : undefined;
  }
  visited = 0;
  const result = calls.map((call, index) => {
    const perCall = signatures.get(index);
    if (!perCall) return call;
    let clone: unknown;
    try { clone = structuredClone(call.result); } catch { unsafe = true; return call; }
    if (!record(clone)) return call;
    for (const root of roots(clone)) visit(root, {}, (value, page, url) => {
      const id = perCall.get(signature(value, page, url)), item = id ? observations.get(id) : undefined;
      if (!item || !isBrowserReadState(value.read_state)) return;
      value.read_state = { ...value.read_state, context: { observation_id: item.id, latest_for_same_scope: latest.get(item.key)?.id === item.id,
        current_for_controls: item.invalidated === undefined && item.superseded === undefined,
        ...(item.invalidated ? { invalidated_by_call: item.invalidated, note: 'Historical view: an action, failed condition or newer page observation followed it. Its controls are not current. Retained data remains usable.' } : {}),
        ...(item.superseded ? { superseded_by: item.superseded } : {}) } };
      if (item.invalidated !== undefined || item.superseded !== undefined) {
        const obsolete = ['loading_recovery', 'next_read', 'next_step', 'section_read_links'].filter(key => value[key] !== undefined);
        for (const key of obsolete) delete value[key];
        // 2026-11-20 — a partial preview (the view after an action, cut at 3,000 characters) whose every line a complete
        //   read of the same page later in this same result shows adds only a partial list, and it comes first. On task I
        //   (the cheapest of 11 books) the model answered the cheapest of the preview's 7 books, though the preview said
        //   it was partial and historical. A preview holding a line the complete read lacks, such as a message gone by
        //   then, keeps its text.
        const full = item.superseded !== undefined ? observations.get(item.superseded) : undefined;
        const field = typeof value.outline === 'string' ? 'outline' : typeof value.text === 'string' ? 'text' : undefined;
        const state = value.read_state as { complete?: unknown; truncated?: unknown };
        if (full?.lines && full.call === item.call && field !== undefined && (state.complete !== true || state.truncated === true)
          && comparableLines(value[field] as string, state.truncated === true).every((line) => full.lines!.has(line))) {
          value[field] = browserPartialPreviewNote(full.id);
        }
        if (obsolete.length) value.historical_dom_advice = { omitted: obsolete, note: 'Earlier recovery/continuation advice is historical. The current observation is recorded separately. Retained data remains usable.' };
      }
    });
    const items = [...new Set(perCall.values())].map(id => observations.get(id)!);
    if (items.length && items.every(item => item.invalidated !== undefined || item.superseded !== undefined)
      && record(clone.browser_attention) && ['partial_read', 'element_selection', 'batch_stopped'].includes(String(clone.browser_attention.kind))) {
      const { next_step: _next, continuation: _cursor, ...attention } = clone.browser_attention;
      clone.browser_attention = { ...attention, historical: true,
        note: 'Historical browser evidence. The associated observation is superseded. Original coverage and completed-action receipts remain valid.' };
    }
    return { ...call, result: clone };
  });
  if (unsafe) return calls;
  const last = result.at(-1);
  if (last && record(last.result)) {
    const views = [...observations.values()];
    const recovery = reopenedRetiredFill(calls.at(-1)!, calls.at(-2), navigations, views, calls.length - 1)
      ?? retiredFillRecovery(calls.at(-1)!, navigations, views, calls.length - 1)?.offer
      ?? groupedReadOriginRecovery(calls.at(-1), views, calls.length - 1) ?? documentRecovery(calls.at(-1), navigations, views);
    const read = recovery ? undefined : refusedRecordRead(calls, views);
    if (recovery || read) result[result.length - 1] = { ...last, result: { ...last.result,
      browser_attention: { ...(record(last.result.browser_attention) ? last.result.browser_attention : {}),
        ...(recovery ? { document_recovery: recovery } : { record_read: read }) } } };
  }
  return result;
};

export function checkedRetiredBrowserFillRead(calls: readonly ChatPriorToolCall[]) {
  if (!refusedBrowserFill(calls.at(-1))) return;
  const recovery = activeBrowserRecovery(projectBrowserObservationOrder(calls).at(-1));
  if (recovery?.state === 'retired_fill_read_available' && 'next_call' in recovery) return recovery.next_call;
}

/** Prompt projection only. Start with calls that survived fitting, so a receipt
 * never refers to an evicted or abbreviated snapshot. Changed/partial/loading
 * reads and other operations break the sequence. Reads still execute normally;
 * stored results and their provenance are untouched. */
export const projectBrowserReadContext = (calls: readonly ChatPriorToolCall[]) => {
  const stats: BrowserReadContextStats = { reads_considered: 0, reads_elided: 0, snapshot_copies_elided: 0, chars_saved: 0 };
  const projected = [...calls];
  const latest = new Map<string, { fingerprint: string; index: number }>();
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index]!;
    const args = call.args;
    const run = call.result;
    if (call.status !== 'ok' || !record(args) || !record(run)
      || run.success !== true || !Array.isArray(run.errors) || run.errors.length) { latest.clear(); continue; }
    const isBatch = BATCH_TOOLS.has(call.tool_name) && call.tier === 2 && run.recipe_id === 'act-on-web-page';
    const fullRead = (input: { find?: unknown; block?: unknown; ref?: unknown; selector?: unknown; from?: unknown }) => !(['find', 'block', 'ref', 'selector'] as const).some(key => input[key] !== undefined && input[key] !== '')
      && (input.from === undefined || input.from === 0);
    const parsed = isBatch ? parseBrowserActSteps(args.steps) : undefined;
    if (isBatch) {
      // Only the host's single act step, containing pure read/data operations.
      // Unknown recipe steps, navigation and even hover/wait break the chain.
      const executed = Array.isArray(run.steps) && run.steps.length === 1 ? run.steps[0] : undefined;
      if (!parsed?.ok || parsed.steps.some(step => step.do !== 'data' && (step.do !== 'read' || !fullRead(step)))
        || !record(executed) || (executed.id ?? executed.step_id) !== 'act'
        || executed.type !== 'ingredient' || executed.skipped === true || executed.error != null) { latest.clear(); continue; }
      if (parsed.steps.every(step => step.do === 'data')) continue;
    } else if (!READ_TOOLS.has(call.tool_name) || run.recipe_id !== 'inspect-web-page' || !fullRead(args)) { latest.clear(); continue; }
    const snapshots = new Map<string, Record<string, unknown>>();
    let visited = 0;
    let unsafe = false;
    const walk = (value: unknown, replace?: (snapshot: Record<string, unknown>) => unknown, depth = 0): unknown => {
      if (++visited > 8_000 || depth > 32) { unsafe = true; return value; }
      if (Array.isArray(value)) return value.map(item => walk(item, replace, depth + 1));
      if (!record(value)) return value;
      if (isBatch && Array.isArray(value.tabs)) {
        if (!parsed?.ok || value.done !== parsed.steps.length || value.of !== parsed.steps.length) { unsafe = true; return value; }
        const seen = new Set<number>();
        const tabs = value.tabs.map(tab => {
          if (!record(tab) || typeof tab.page !== 'string' || typeof tab.url !== 'string' || typeof tab.title !== 'string'
            || ['opened', 'closed', 'files', 'pdf', 'pdfs', 'changes', 'page_observation', 'page_observation_omitted'].some(key => tab[key] !== undefined)
            || !Array.isArray(tab.reads)) { unsafe = true; return tab; }
          return { ...tab, reads: tab.reads.map(read => {
            if (!record(read) || !Number.isInteger(read.step) || seen.has(read.step as number)) { unsafe = true; return read; }
            const step = parsed.steps[(read.step as number) - 1];
            seen.add(read.step as number);
            // Computations remain verbatim, including differing values and their
            // source/coverage descriptors. Never visit data as page content.
            if (step?.do === 'data' && record(read.data)) return read;
            if (step?.do !== 'read' || (typeof read.outline !== 'string' && typeof read.text !== 'string')
              || read.truncated !== false || read.complete === false || read.loading === true || read.next !== undefined) { unsafe = true; return read; }
            const snapshot = { ...read, page: tab.page, url: tab.url, title: tab.title };
            if (replace) return replace(snapshot);
            snapshots.set(canonical(snapshot), snapshot);
            return read;
          }) };
        });
        if (seen.size !== parsed.steps.length) unsafe = true;
        return { ...value, tabs };
      }
      if (!isBatch && typeof value.page === 'string' && typeof value.url === 'string' && typeof value.title === 'string'
        && (typeof value.outline === 'string' || typeof value.text === 'string')) {
        if (value.truncated !== false || value.complete === false || value.loading === true || value.next !== undefined) { unsafe = true; return value; }
        if (replace) return replace(value);
        snapshots.set(canonical(value), value);
        return value;
      }
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, replace, depth + 1)]));
    };
    walk(run);
    if (unsafe || !snapshots.size) { latest.clear(); continue; }
    const multiple = snapshots.size > 1;
    const pages = [...new Set([...snapshots.values()].map(snapshot => snapshot.page as string))];
    // Multi-tab batches must match as a group. A newer view of even one
    // member can invalidate the match with another complete group.
    if (multiple && (!isBatch || pages.length !== snapshots.size
      || [...snapshots.values()].some(snapshot => snapshot.complete !== true || snapshot.loading !== false
        || !isBrowserReadState(snapshot.read_state) || snapshot.read_state.source !== 'bridge_read'
        || snapshot.read_state.complete !== true || snapshot.read_state.loading !== false || snapshot.read_state.truncated !== false))) {
      latest.clear();
      continue;
    }
    stats.reads_considered += snapshots.size;
    const signature = multiple ? JSON.stringify([...snapshots.keys()].sort()) : snapshots.keys().next().value!;
    const fingerprint = createHash('sha256').update(signature).digest('hex');
    const retained = latest.get(pages[0]!);
    if (!retained || retained.fingerprint !== fingerprint || pages.some(page => latest.get(page) !== retained)) {
      const next = { fingerprint, index };
      for (const page of pages) latest.set(page, next);
      continue;
    }
    let copies = 0;
    visited = 0;
    const result = walk(run, value => {
      copies += 1;
      const snapshotSha256 = multiple ? createHash('sha256').update(canonical(value)).digest('hex') : fingerprint;
      return { ...(isBatch ? { step: value.step } : {}), page: value.page, url: value.url, title: value.title,
        duplicate_read: { prior_tool_call: retained.index + 1, snapshot_sha256: snapshotSha256,
          note: multiple ? 'This batch returned the same complete views. Use the retained views for the facts they cover.'
            : 'Full identical observation is retained in that prior_tool_calls entry (one-based). This earlier read executed normally.' } };
    });
    const saved = JSON.stringify(run).length - JSON.stringify(result).length;
    if (unsafe || saved <= 0) continue;
    projected[index] = { ...call, result };
    stats.reads_elided += snapshots.size;
    stats.snapshot_copies_elided += copies;
    stats.chars_saved += saved;
    // Always point to the full retained call, never to another receipt.
  }
  return { calls: projected, stats };
};
