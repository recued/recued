import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { isBrowserElementRef, isBrowserExtractionTargets, isBrowserPostActionState, isBrowserReadState, parseBrowserActSteps, readBrowserFailure,
  type BrowserActStep, type BrowserExtractionTargets, type BrowserPostActionState, type ChatPriorToolCall, type ToolCall } from '@recued/contracts';
import { projectBrowserObservationOrder } from './browser-read-context.js';
import { browserPageOwner } from './bridges/browser-routing.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const items = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(record) : [];
const act = /^(recued-core|kitchen)\/act-on-web-page$/u;
const pageRead = /^(recued-core|kitchen)\/(inspect-web-page|act-on-web-page)$/u;
const generate = /\b(?:build|create|generate|export|produce|prepare|render|compile)\b/iu;
const attach = /\b(?:and\s+(?:then\s+)?|then\s+)attach\s+(?:the|a|an|one|it)\b/iu;
const attachNamed = /\b(?:and\s+(?:then\s+)?|then\s+)attach\s+(both\s+)?(.+)$/iu;
const attachmentConstraint = /\b(?:do not|don['’]t|never|only|without)\s+(?:\w+\s+){0,3}attach\b|\b(?:ask|approval|sign[- ]off|review)\b[^.!?\n]{0,100}\bbefore\b[^.!?\n]{0,100}\battach|\battach\b[^.!?\n]{0,100}\b(?:only\s+after|unless|until)\b/iu;
const formatNames = 'xlsx?|csv|pdf|docx?|pptx?|zip|json|txt';
const formats = new RegExp('(?<![\\w.])(?:' + formatNames + ')\\b', 'giu');
const namedFormat = new RegExp('^([\\p{L}\\p{N}][\\p{L}\\p{N} _.-]{0,100}?)([.]|\\s+)(' + formatNames + ')$', 'iu');
const clauses = (request: string) => request.split(/[.!?](?!\S)|[\r\n]/u);
type RequestedFile = { format: string; name?: string; filename?: string };
const generatedFileObservation = new AsyncLocalStorage<boolean>();

export const withGeneratedFileObservation = <T>(enabled: boolean, execute: () => T): T =>
  enabled ? generatedFileObservation.run(true, execute) : execute();
export const observingGeneratedFiles = () => generatedFileObservation.getStore() === true;
export const observesFileGeneration = (label: string | undefined, tag: string | undefined): boolean =>
  observingGeneratedFiles() && !!label && generate.test(label)
  && tag !== undefined && ['button', 'input', 'a'].includes(tag);

/** Keep a singular generated deliverable only when its attachment and type are explicit. */
export const requestedGeneratedFileFormat = (request: string): string | undefined => {
  if (attachmentConstraint.test(request)) return;
  const [clause, other] = clauses(request).filter(clause => attach.test(clause) && generate.test(clause.split(attach)[0]!));
  if (!clause || other) return;
  const types = new Set(Array.from(clause.matchAll(formats), match => match[0].toLowerCase()));
  if (types.size === 1 && !/\.\w{1,8}\b|\b(?:both|each|all|separate)\b/iu.test(clause)) return types.values().next().value;
};

export const requestedGeneratedFiles = (request: string): RequestedFile[] | undefined => {
  if (attachmentConstraint.test(request)) return;
  const format = requestedGeneratedFileFormat(request);
  const singular = format ? [{ format }] : undefined;
  const matched = clauses(request).flatMap(clause => {
    const match = attachNamed.exec(clause.trim());
    if (!match) return [];
    const source = clause.trim().slice(0, match.index);
    return generate.test(source) || /\bbuilder\b/iu.test(source) ? [match] : [];
  });
  if (matched.length === 0) return singular;
  if (matched.length !== 1) return;
  const [, both, list] = matched[0]!;
  const parts = list!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu);
  if (!both && parts.length === 1) return singular;
  if (parts.length < 2 || parts.length > 3 || both && parts.length !== 2) return;
  const files: Array<RequestedFile | undefined> = [];
  for (const part of parts) {
    const description = part.trim().replace(/^(?:an?|the)\s+/iu, '');
    const match = namedFormat.exec(description);
    if (!match) { files.push(undefined); continue; }
    const [, name, separator, format] = match;
    files.push({ format: format!.toLowerCase(), ...(separator === '.' ? { filename: description } : { name: name!.trim() }) });
  }
  if (files.every(file => file !== undefined)) return files;
  if (!both && files.filter(Boolean).length <= 1) return singular;
};

const nameWords = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/gu, ' ').trim();
const sameName = (expected: string, observed: string): boolean => {
  const left = nameWords(expected), right = nameWords(observed);
  return left === right || left + 's' === right || right + 's' === left;
};
type FileTarget = NonNullable<BrowserExtractionTargets['files']>[number];

const downloadSteps = (requested: readonly RequestedFile[], files: readonly FileTarget[]) => {
  if (requested.length !== files.length) return;
  const selected: FileTarget['step'][] = [];
  for (const file of requested) {
    const matches = files.filter(target => {
      if (target.format !== file.format) return false;
      if (file.filename !== undefined) return target.filename === file.filename;
      if (file.name === undefined) return true;
      const suffix = '.' + file.format;
      const stem = target.filename?.toLowerCase().endsWith(suffix) ? target.filename.slice(0, -suffix.length) : undefined;
      const label = target.label_truncated ? undefined : target.label?.replace(/^(?:download|save)\s+(?:the\s+)?/iu, '');
      return stem !== undefined && sameName(file.name, stem) || label !== undefined && sameName(file.name, label);
    });
    if (matches.length !== 1 || selected.some(step => step.ref === matches[0]!.step.ref)) return;
    selected.push(matches[0]!.step);
  }
  return selected;
};

const stableOutline = (value: unknown): boolean => isBrowserReadState(value)
  && value.source === 'bridge_read' && value.scope.kind === 'page' && value.scope.form === 'outline'
  && value.complete === true && value.truncated === false && value.settled === true && value.loading === false
  && (value.document_response_status === undefined || value.document_response_status < 400);

const wholeExtraction = (value: unknown) => isBrowserExtractionTargets(value) && value.scope === 'page'
  && value.source_complete && !value.files_truncated && !value.file_addresses_truncated
  && !value.file_addresses?.length ? value : undefined;

export const observedEmptyFileView = (view: Record<string, unknown>, page: string, url: string | undefined): boolean => {
  if (view.page !== page || url === undefined || view.url !== url || !stableOutline(view.read_state)) return false;
  const extraction = wholeExtraction(view.extraction_targets);
  return !!extraction && !extraction.files?.length;
};

const completedRun = (call: ChatPriorToolCall | undefined, slug: string) =>
  call?.tier === 2 && call.status === 'ok' && record(call.result) && call.result.recipe_id === slug
  && call.result.success === true ? call.result : undefined;

function* browserViews(run: Record<string, unknown>): Iterable<Record<string, unknown>> {
  if (!record(run.output)) return;
  for (const section of items(run.output.render)) {
    if (section.type !== 'json' || !record(section.data)) continue;
    yield section.data;
    yield* items(section.data.tabs);
  }
}

export const generatedFileView = (post: BrowserPostActionState | undefined) => {
  if (!post || post.action_status !== 'acknowledged' || post.transition !== 'same_document'
    || post.view_status !== 'fresh' || !post.view || !stableOutline(post.view.read_state)
    || !post.target?.label || !generate.test(post.target.label) || !['button', 'input', 'a'].includes(post.target.tag)
    || !['passed', 'not_requested'].includes(post.check_status)) return;
  const { page, url, extraction_targets } = post.view;
  const files = wholeExtraction(extraction_targets)?.files;
  if (files?.length) return { page, url, files, target: post.target };
};

const malformedClickRef = (step: BrowserActStep | undefined): boolean =>
  step?.do === 'click' && step.ref !== undefined && !isBrowserElementRef(step.ref);

/** The actual link must have appeared in a settled view of the same document
 * following generation. An earlier complete view has to establish absence. */
export const generatedBrowserFileDownload = (
  requested: readonly RequestedFile[], history: readonly ChatPriorToolCall[],
): ToolCall | undefined => {
  const call = history.at(-1);
  if (!call || call.tier !== 2 || call.status !== 'ok' || !act.test(call.tool_name) || !record(call.args)
    || !record(call.result) || call.result.recipe_id !== 'act-on-web-page') return;
  const run = call.result, [error, ...errors] = items(run.errors);
  const failure = run.success === false && !errors.length && error?.code === 'DOM_CHECK_FAILED'
    && record(error.source) && error.source.ingredient_slug === 'dom-act'
    ? readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details : undefined;
  if (run.success !== true && !failure) return;
  const [post, ...other] = failure ? [failure.post_action]
    : Array.from(browserViews(run), root => root.post_action).filter(isBrowserPostActionState);
  // The same action can appear in the batch result and in its tab summary.
  if (!post || other.some(state => !isDeepStrictEqual(state, post))) return;
  const view = generatedFileView(post);
  if (!view) return;
  const { page, url, files, target } = view;
  const steps = downloadSteps(requested, files);
  if (!steps?.length) return;
  const plan = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!plan.ok) return;
  const click = plan.steps[post.after_step - 1];
  if (click?.do !== 'click' || click.ref && click.ref !== target.ref) return;
  const binding = click.page ?? click.url ?? call.args.page;
  // Earlier steps can select the active document. Use the Bridge's confirmed
  // binding when the click inherits it and the links were absent before it.
  const inheritsConfirmedPage = (binding === undefined || binding === '') && post.file_links_absent_before === true
    && post.before_page === page && post.current_page === page;
  if (!inheritsConfirmedPage && binding !== page && (url === undefined || binding !== url)) return;
  const pending = plan.steps.slice(post.after_step);
  const observedStep = (step: BrowserActStep) => (step.do === 'read' || step.do === 'wait') && (!step.page || step.page === page);
  if (failure) {
    // Keep the generation receipt only when every earlier effect was
    // acknowledged and the failed target never reached the browser.
    const progress = failure.batch_progress;
    if (post.file_links_absent_before !== true || !progress || progress.total_steps !== plan.steps.length
      || progress.failed_step <= post.after_step || progress.current_page !== page
      || progress.completed_steps.length !== progress.failed_step - 1 || failure.completed_files?.length || failure.completed_files_truncated
      || progress.effects.some(effect => effect.step > post.after_step || effect.attempted !== effect.acknowledged)
      || pending.some(step => step.url !== undefined || step.page && step.page !== page)) return;
    const refusedAt = progress.failed_step - post.after_step - 1;
    const refused = pending[refusedAt];
    if (!pending.slice(0, refusedAt).every(observedStep)) return;
    if (malformedClickRef(refused)) {
      if (!pending.slice(refusedAt).every(step => malformedClickRef(step) || observedStep(step))) return;
    } else if (refused?.do !== 'download' || !refused.ref || refusedAt !== pending.length - 1
      || files.some(file => file.step.ref === refused.ref)) return;
  } else if (!pending.every(observedStep)) return;
  if (plan.steps.slice(0, post.after_step).some(step => step.do === 'download')) return;
  try { if (!browserPageOwner(page)) return; } catch { return; }
  if ((failure || requested.length > 1) && post.file_links_absent_before === true) return { tool: call.tool_name, args: { page, steps } };

  const prior = projectBrowserObservationOrder(history.slice(0, -1));
  for (const before of prior.toReversed()) {
    const match = pageRead.exec(before.tool_name);
    const source = match && completedRun(before, match[2]!);
    if (!source) continue;
    for (const root of browserViews(source)) {
      const views = [root, ...items(root.reads)];
      if (record(root.post_action) && record(root.post_action.view)) views.push(root.post_action.view);
      for (const view of views) {
        if ((view.page ?? root.page) !== page || (view.url ?? root.url) !== url || !record(view.read_state)) continue;
        const { context, ...state } = view.read_state;
        if (!record(context) || typeof context.observation_id !== 'string' || !/^c[1-9]\d*:r[1-9]\d*$/u.test(context.observation_id)
          || context.latest_for_same_scope !== true || context.current_for_controls !== true
          || !stableOutline(state)) continue;
        const previous = wholeExtraction(view.extraction_targets);
        return previous && !previous.files?.length
          ? { tool: call.tool_name, args: { page, steps } } : undefined;
      }
    }
  }
};
