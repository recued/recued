import { isBrowserInteractionTargets, isBrowserPageObservation, isBrowserPostActionState, isBrowserReadState,
  parseBrowserActSteps, type BrowserInteractionTargets, type ChatPriorToolCall } from '@recued/contracts';
import { browserTabKey } from './bridges/browser-routing.js';

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Work from the original receipts, before the prompt builder folds, deduplicates
// or aliases them. Only the executor knows which dispatches actually finished.
export function browserReceipt(call: ChatPriorToolCall, name: string) {
  const run = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !object(call.args)
    || !['recued-core/' + name, 'kitchen/' + name].includes(call.tool_name)
    || !object(run) || run.recipe_id !== name || run.success !== true || !Array.isArray(run.errors) || run.errors.length
    || !object(run.output) || !Array.isArray(run.output.render)) return;
  const [render, other] = run.output.render.filter(r => r?.type === 'json');
  if (!other && object(render?.data)) return { args: call.args, data: render.data };
}

export function wholeBrowserOutline(view: Record<string, unknown>) {
  const state = view.read_state;
  if (typeof view.page !== 'string' || !view.page.startsWith('bridge:') || typeof view.url !== 'string'
    || !/^https?:\/\//i.test(view.url) || !URL.canParse(view.url)
    || typeof view.outline !== 'string' || !isBrowserReadState(state) || state.source !== 'bridge_read'
    || state.scope.kind !== 'page' || state.scope.form !== 'outline' || state.complete !== true || state.truncated !== false
    || state.loading !== false || state.settled !== true || state.document_response_status !== 200) return;
  const targets = view.interaction_targets;
  return { page: view.page, url: view.url, outline: view.outline,
    controls: isBrowserInteractionTargets(targets) && targets.scope === 'page' && targets.source_complete && targets.items_complete
      ? targets : undefined };
}

function act(call: ChatPriorToolCall, page: string) {
  const result = browserReceipt(call, 'act-on-web-page');
  if (!result || result.args.page !== page) return;
  const { args, data } = result, post = data.post_action;
  const plan = parseBrowserActSteps(args.steps, { page });
  if (!plan.ok || data.done !== plan.steps.length || data.of !== data.done || data.new_tabs || data.destination_tabs || data.files
    || !isBrowserPostActionState(post) || post.before_page !== page || post.action_status !== 'acknowledged'
    || !post.target || !post.view || post.current_page !== data.page || post.view.url !== data.url
    || browserTabKey(page) !== browserTabKey(post.view.page) || !['not_requested', 'passed'].includes(post.check_status)) return;
  const click = plan.steps[post.after_step - 1];
  if (click?.do !== 'click' || click.ref !== post.target.ref || click.count || click.button || click.modifiers || click.point
    || plan.steps.some((s, i) => s.url || s.page && s.page !== page
      || i < post.after_step - 1 && (s.do !== 'type' || s.submit || s.pick || s.secret || !s.ref || typeof s.value !== 'string')
      || i >= post.after_step && (s.do !== 'read' || s.urls_from || s.verify_saved))) return;
  return { target: post.target, submission: post.submission, fields: plan.steps.slice(0, post.after_step - 1),
    view: wholeBrowserOutline({ ...post.view }) };
}

// Compare row identities, never positional refs. A redraw may reuse the
// deleted item's button for a different message. Reject gaps and extra text.
function inbox(outline: string) {
  const lines = browserOutlineLines(outline);
  if (!/^# Inbox$/i.test(lines.shift() ?? '')) return;
  const rows = [];
  for (const line of lines) {
    const row = /^- ([^[]+?) [—–-] ([^[]+) \[button(?: type="button")?: Delete\]\((e\d+)\)(?: \[keyboard focus for press\](?: \[focus-visible=(?:true|false)\])?)?$/iu.exec(line);
    if (!row || line.includes('…')) return;
    rows.push({ sender: row[1]!, subject: row[2]!, ref: row[3]! });
  }
  return rows;
}

export function browserOutlineLines(outline: string) {
  const lines = outline.split('\n');
  if (lines[0]?.startsWith('[document content type ')) lines.shift();
  if (lines.at(-1) === '(End of the page.)') lines.pop();
  return lines;
}

type Opening = NonNullable<ReturnType<typeof wholeBrowserOutline>> & { controls: BrowserInteractionTargets };
type Action = NonNullable<ReturnType<typeof act>>;

function removed(request: string, before: Opening, action: Action) {
  const ask = /^(?:delete|remove) (?:the )?(?:email|message) from ([\p{L}\p{N} '-]{1,60}) about ([\p{L}\p{N} #_-]{1,90})\.?$/iu.exec(request);
  const { target, view } = action;
  if (!ask || target.tag !== 'button' || target.label !== 'Delete' || action.fields.length || action.submission) return;
  const rows = inbox(before.outline);
  if (!rows?.length || rows.length !== before.controls.items.length || new Set(rows.map(row => row.ref)).size !== rows.length) return;
  const [row, second] = rows.filter(r => same(r.sender, ask[1]!) && (same(r.subject, ask[2]!)
    || r.subject.toLowerCase().startsWith(ask[2]!.toLowerCase() + ' ')));
  const button = before.controls.items.find(i => i.ref === target.ref);
  const group = before.controls.contexts?.find(c => c.id === button?.context);
  if (!row || second || row.ref !== target.ref || !button || button.label !== target.label || button.tag !== 'button'
    || button.label_truncated || !button.actions.includes('click')
    || group?.kind !== 'item' || group.label_truncated || group.label !== row.sender || group.position !== rows.indexOf(row) + 1) return;
  const now = view && view.page === before.page && view.url === before.url ? inbox(view.outline) : undefined;
  const others = rows.filter(r => r !== row);
  if (!now?.length || now.length !== others.length || !now.every((r, i) =>
    r.sender === others[i]!.sender && r.subject === others[i]!.subject)) return;
  return 'I clicked Delete for the email from ' + ask[1] + ' about ' + ask[2] + '. It’s no longer listed in the inbox.';
}

// Both Act and the standalone Click recipe already read the destination.
// Require the link shown after saving, the actual URL and a new document in
// the same tab. Never open a guessed address to fill in missing evidence.
function reopened(call: ChatPriorToolCall, saved: Opening) {
  const [link, other] = saved.controls.items;
  if (!link || other || link.tag !== 'a' || !link.href || link.label_truncated || !link.actions.includes('click')
    || !/^(?:open|view) saved (?:record|item)$/i.test(link.label)
    || URL.parse(link.href)?.origin !== URL.parse(saved.url)?.origin) return;
  const batch = act(call, saved.page);
  if (batch) {
    if (!batch.fields.length && !batch.submission && batch.target.tag === 'a' && batch.target.ref === link.ref
      && batch.target.label === link.label && batch.view?.url === link.href && batch.view.page !== saved.page) return batch.view.outline;
    return;
  }
  const click = browserReceipt(call, 'click-web-element');
  if (!click || click.args.page !== saved.page || click.args.ref !== link.ref || click.args.text || click.args.role) return;
  const { page_observation: observation, changes, page, url, clicked } = click.data;
  if (clicked !== 1 || typeof changes !== 'string' || typeof page !== 'string' || page === saved.page
    || browserTabKey(page) !== browserTabKey(saved.page) || url !== link.href || !isBrowserPageObservation(observation)
    || observation.state !== 'snapshot' || observation.page !== page || observation.url !== url
    || observation.loading !== false || observation.source_truncated !== false || observation.truncated
    || observation.settled !== true || observation.document_response_status !== 200) return;
  const range = observation.range;
  const lines = changes.split('\n');
  // Click wraps the outline with a range notice and an end/continuation notice.
  if (range?.from === 1 && range.to === range.total && !range.next && lines.length === range.total + 2
    && lines.at(-1) === '(End of the page.)') return lines.slice(1, -1).join('\n');
}

function savedCode(request: string, before: Opening, action: Action, last: ChatPriorToolCall) {
  const { target, fields, submission, view } = action;
  if (!view?.controls || view.page === before.page || URL.parse(view.url)?.origin !== URL.parse(before.url)?.origin
    || target.tag !== 'button' || !/^save$/i.test(target.label ?? '') || !submission
    || !['check_incomplete', 'confirmation_observed'].includes(submission.reason)
    || submission.observation && (submission.observation.submit_events !== 1 || submission.observation.script_error)
    || fields.length < 1 || fields.length > 4 || before.controls.items.length !== fields.length + 1) return;
  const [saved, anchor, extra] = browserOutlineLines(view.outline);
  const link = view.controls.items[0];
  if (!/^saved[.!]?$/i.test(saved ?? '') || !link || anchor !== '[link: ' + link.label + '](' + link.ref + ')' || extra !== undefined) return;

  // Every clause must be accounted for, including the requested output.
  const [edit, save, verify, answer, more] = request.replace(/\.$/, '').split(/[.;] +/u);
  const wanted = /^(?:return|give me|report) (?:only|just) (?:its|the) ((?:verification|confirmation|reference) (?:code|number))$/iu.exec(answer ?? '');
  if (more !== undefined || !wanted || !/^save(?: (?:it|the (?:record|changes)))?(?: once)?$/i.test(save ?? '')
    || !/^reopen the (?:saved )?(?:record|item)(?: to (?:verify|check) (?:both|the|all) (?:changes|values|fields))?$/i.test(verify ?? '')
    || /\bboth\b/i.test(verify!) && fields.length !== 2 || !/^(?:change|set|update) /i.test(edit ?? '')) return;
  const clauses = edit!.replace(/^\w+ /u, '').split(/, (?:and )?| and /iu);
  const [title, other] = before.controls.headings ?? [];
  if (!title || other || browserOutlineLines(before.outline)[0] !== '# ' + title || clauses.length !== fields.length
    || !before.controls.items.some(item => item.ref === target.ref && item.tag === 'button' && item.label === target.label
      && !item.label_truncated && item.actions.includes('click'))) return;
  const expected = new Set<string>();
  for (const [index, clause] of clauses.entries()) {
    if (clause.length > 320) return;
    const part = /^(?:the )?([\p{L} -]+?)(?: (?:of|for|on) (?:the )?(.+?))? to ([\p{L}\p{N} -]+)$/iu.exec(clause);
    if (!part || (index === 0 || part[2]) && !same(part[2] ?? '', title)) return;
    const [control, duplicate] = before.controls.items.filter(item => same(item.label, part[1]!));
    if (!control || duplicate || control.label_truncated || same(control.label, wanted[1]!)
      || !control.actions.includes('type') || control.type === 'password'
      || !fields.some(f => f.do === 'type' && f.ref === control.ref && f.value === part[3])) return;
    expected.add(control.label + ' ' + part[3]);
  }
  if (expected.size !== fields.length) return;
  const record = reopened(last, { ...view, controls: view.controls });
  if (!record) return;
  const lines = browserOutlineLines(record);
  if (lines.shift() !== '# ' + title) return;
  const code = lines.pop()?.match(/^(.+?)[: ]+([A-Za-z0-9][A-Za-z0-9-]{1,63})$/u);
  if (code && same(code[1]!, wanted[1]!) && /\d/u.test(code[2]!) && lines.length === expected.size
    && lines.every(line => expected.delete(line))) return code[2];
}

/** Deliberately small, single-purpose requests. No extra work, no site logs,
 * no model-authored success assertion and no earlier turn's observations. */
export function browserActionAnswer(message: string, calls: readonly ChatPriorToolCall[]): string | undefined {
  if (message.length > 2_400 || calls.length < 2 || calls.length > 3) return;
  const opening = browserReceipt(calls[0]!, 'inspect-web-page');
  const view = opening && wholeBrowserOutline(opening.data);
  if (!view?.controls || opening?.args.page !== view.url) return;
  const at = message.indexOf(view.url);
  if (at < 0) return;
  const task = (message.slice(0, at) + '<address>' + message.slice(at + view.url.length)).trim();
  const lead = /^(?:(?:in (?:my|the) browser,? )?open <address>[.,]|in (?:my|the) inbox \(<address>\)(?: in (?:my|the) browser)?,|(?:on|at) <address>,?) /iu;
  if (!lead.test(task)) return;
  const action = act(calls[1]!, view.page);
  if (!action) return;
  const before = { ...view, controls: view.controls };
  const request = task.replace(lead, '');
  return calls[2] ? savedCode(request, before, action, calls[2]) : removed(request, before, action);
}
