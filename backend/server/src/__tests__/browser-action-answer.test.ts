import { expect, it, vi } from 'vitest';
import type { AIOutput, ChatPriorToolCall, InternalToolRegistry } from '@recued/contracts';
import { browserActionAnswer } from '../browser-action-answer.js';
import { browserListAnswer } from '../browser-list-answer.js';
import type { OrchestratorDispatch } from '../chat-orchestrator.js';
import { runChatTurn } from '../chat-turn-executor.js';

const url = 'https://example.org/work', page = 'bridge:owner:1:START';
const read_state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
  complete: true, truncated: false, loading: false, document_response_status: 200, settled: true };
const controls = { source: 'captured_dom', scope: 'page', source_complete: true, items_complete: true };
const click = (ref: string) => ({ do: 'click', ref });
function tool(recipe_id: string, args: Record<string, unknown>, data: unknown) {
  return { tier: 2, tool_name: 'recued-core/' + recipe_id, args, status: 'ok', started_at: 0, completed_at: 1,
    result: { recipe_id, success: true, errors: [], output: { render: [{ type: 'json', data }] } } } satisfies ChatPriorToolCall;
}
const inspect = (outline: string, interaction_targets: unknown) =>
  tool('inspect-web-page', { page: url }, { page, url, outline, interaction_targets, read_state });
const action = (steps: unknown[], target: object, view: { page: string; url: string; outline: string }, rest = {}) =>
  tool('act-on-web-page', { page, steps }, { done: steps.length, of: steps.length, page: view.page, url: view.url,
    post_action: { after_step: steps.length, before_page: page, current_page: view.page,
      transition: page === view.page ? 'same_document' : 'new_document', action_status: 'acknowledged', check_status: 'not_requested',
      application_outcome: 'unverified', target: { source: 'kept_read', ...target }, view_status: 'fresh', view: { read_state, ...view }, ...rest } });

const mail = 'In my inbox (' + url + ') in my browser, delete the email from Mei about order 120.';
const row = (ref: string, subject: string) => '- Mei — ' + subject + ' [button type="button": Delete](' + ref + ')';
const inbox = (other = 'Order 1200') => inspect('# Inbox\n' + row('e1', 'Order 120 shipped') + '\n' + row('e2', other),
  { ...controls, captured_clickable_controls: 2, captured_editable_fields: 0,
    items: ['1', '2'].map(n => ({ ref: 'e' + n, context: 'g' + n, label: 'Delete', tag: 'button', actions: ['click'] })),
    contexts: ['1', '2'].map(n => ({ id: 'g' + n, position: Number(n), kind: 'item', label: 'Mei' })) });
const deleted = (ref = 'e1', subject = 'Order 1200', rest = {}) => action([click(ref)], { ref, tag: 'button', label: 'Delete' },
  { page, url, outline: '# Inbox\n' + row('e1', subject) + ' [keyboard focus for press] [focus-visible=false]' }, rest);

it('checks the exact row and its siblings even if the next message inherits its button', () => {
  expect(browserActionAnswer(mail, [inbox(), deleted()])).toContain('Mei about order 120');
  expect(browserActionAnswer(mail, [inbox(), deleted('e2')])).toBeUndefined();
  expect(browserActionAnswer(mail, [inbox(), deleted('e1', 'Order 120 shipped')])).toBeUndefined();
  expect(browserActionAnswer(mail, [inbox('Order 120 cancelled'), deleted('e1', 'Order 120 cancelled')])).toBeUndefined();
  expect(browserActionAnswer(mail + ' Then empty the trash.', [inbox(), deleted()])).toBeUndefined();
  expect(browserActionAnswer(mail, [inbox(), deleted('e1', 'Order 1200', { check_status: 'failed' })])).toBeUndefined();
  const remaining = { page, url, outline: '# Inbox\n' + row('e1', 'Order 1200'), read_state };
  for (const view of [{ ...remaining, url: url + '?filter=unread' },
    { ...remaining, read_state: { ...read_state, complete: false, truncated: true } },
    { ...remaining, read_state: { ...read_state, source: 'kept_snapshot' } }]) {
    expect(browserActionAnswer(mail, [inbox(), deleted('e1', 'Order 1200', { view })])).toBeUndefined();
  }
});

const request = 'Open ' + url + '. Set the size of the Desk to Large and the finish to Oak. Save once. '
  + 'Reopen the record to check both fields. Give me just the confirmation number.';
const form = inspect('# Desk', { ...controls, headings: ['Desk'], captured_clickable_controls: 1, captured_editable_fields: 2,
  items: [{ ref: 'e1', tag: 'input', label: 'Size', actions: ['type'] }, { ref: 'e2', tag: 'select', label: 'Finish', actions: ['type'] },
    { ref: 'e3', tag: 'button', label: 'Save', actions: ['click'] }] });
const confirm = 'bridge:owner:1:CONFIRM', record = 'bridge:owner:1:RECORD', href = 'https://example.org/desk';
const save = (size = 'Large', extra = {}) => {
  const view = { page: confirm, url: url + '/post', outline: 'Saved\n[link: View saved item](e1)',
    interaction_targets: { ...controls, captured_clickable_controls: 1, captured_editable_fields: 0,
      items: [{ ref: 'e1', tag: 'a', label: 'View saved item', href, actions: ['click'] }] } };
  return action([{ do: 'type', ref: 'e1', value: size }, { do: 'type', ref: 'e2', value: 'Oak' }, click('e3')],
    { ref: 'e3', tag: 'button', label: 'Save' }, view,
    { submission: { status: 'unverified', automatic_retry: false, reason: 'check_incomplete', ...extra } });
};
const saved = '# Desk\nSize Large\nFinish Oak\nConfirmation number D-091';
const reopen = (outline = saved, extra = {}) => tool('click-web-element', { page: confirm, ref: 'e1' }, {
  page: record, url: href, clicked: 1, changes: 'Snapshot\n' + outline + '\n(End of the page.)', page_observation: {
    state: 'snapshot', page: record, url: href, range: { from: 1, to: outline.split('\n').length, total: outline.split('\n').length },
    loading: false, source_truncated: false, settled: true, document_response_status: 200, ...extra } });

it('requires the named record, observed link, typed and reopened values, and exactly one requested code', () => {
  expect(browserActionAnswer(request, [form, save(), reopen()])).toBe('D-091');
  expect(browserActionAnswer(request, [form, save()])).toBeUndefined();
  for (const wrong of [saved.replace('Desk', 'Chair'), saved.replace('Large', 'Larger'), saved.replace('Oak', 'Maple'),
    saved + '\nConfirmation number D-092', saved + '\nSave failed', saved.replace('number', 'status')]) {
    expect(browserActionAnswer(request, [form, save(), reopen(wrong)])).toBeUndefined();
  }
  for (const bad of [{ page: confirm }, { url: url + '/other' }, { source_truncated: true }, { settled: false }, { settled: undefined },
    { document_response_status: 500 }, { range: { from: 1, to: 4, total: 5 } }]) {
    expect(browserActionAnswer(request, [form, save(), reopen(saved, bad)])).toBeUndefined();
  }
  expect(browserActionAnswer(request, [form, save('Small'), reopen()])).toBeUndefined();
  expect(browserActionAnswer(request, [form, save(), { ...reopen(), status: 'error', reason: 'awaiting_approval' }])).toBeUndefined();
  expect(browserActionAnswer(request, [form, save('Large', { observation: { submit_events: 1, script_error: true } }), reopen()])).toBeUndefined();
  expect(browserActionAnswer(request, [form, save(), save(), reopen()])).toBeUndefined();
  expect(browserActionAnswer(request.replace('Desk', 'Lamp'), [form, save(), reopen()])).toBeUndefined();
  expect(browserActionAnswer(request + ' Email it to me.', [form, save(), reopen()])).toBeUndefined();
});

async function chat(user_message: string, calls: ReturnType<typeof tool>[], refused = false, tool_round_cap?: number) {
  const entries = calls.map(c => ({ name: c.tool_name, tier: 2, description: '', topic_tags: [], classification: 'unknown',
    concurrency_safe: false, arg_schema: { properties: { steps: { 'x-recued-browser-act-direct': true } } } } as const));
  const registry: InternalToolRegistry = { list: () => entries, listByTier: () => entries,
    getByName: name => entries.find(entry => entry.name === name) ?? null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  let next = 0, reply = 1;
  const dispatchTool = vi.fn(async (_request: Parameters<OrchestratorDispatch['dispatchTool']>[0]) => {
    const call = calls[next++]!;
    return refused && next === 2 ? { ok: false as const, reason: 'execution_error' as const } : { ok: true as const, result: call.result };
  });
  const executeAiCall = vi.fn(async () => {
    const call = calls[reply++];
    return { body: { response: call ? '' : 'No verified answer.', events: [],
      tool_calls: call ? [{ tool: call.tool_name, args: call.args }] : [] } as AIOutput };
  });
  let termination: string | undefined;
  const run = await runChatTurn({ session_id: 's', turn_id: 't', picker_target: 'self', dispatch_peer_name: null, tool_round_cap,
    available_tools: entries.map(e => ({ recipe_slug: e.name, args_schema: e.arg_schema })), correction_context: [], model_layer: 'byok',
    named_pages: [{ tool_name: entries[0]!.name, page: url }], content: { user_message, chat_tail: [] } },
  { registry, dispatchTool, executeAiCall, emit(e) {
    if (e.kind !== 'chat.transparency') return;
    const event = e.event;
    if (event && typeof event === 'object' && 'kind' in event && event.kind === 'recued.multi_turn.loop_terminated'
      && 'termination_reason' in event && typeof event.termination_reason === 'string') termination = event.termination_reason;
  }, now: () => 1 });
  return { answer: run.assistant_content, calls: executeAiCall.mock.calls.length, actions: dispatchTool.mock.calls.length,
    termination, dispatched: dispatchTool.mock.calls.map(([request]) => [request.tool_name, request.arg_values]) };
}

it('finishes Chat before another model round, preserving the real calls and never replaying a write', async () => {
  expect(await chat(mail, [inbox(), deleted()])).toMatchObject({ calls: 1, actions: 2, answer: expect.stringContaining('no longer listed') });
  expect(await chat(request, [form, save(), reopen()])).toMatchObject({ calls: 2, actions: 3, answer: 'D-091' });
  expect(await chat(mail, [inbox(), deleted(), deleted()], true)).toMatchObject({ calls: 3, answer: 'No verified answer.' });
});

const orders = 'Open ' + url + '. Check all pages of the order list and list unique pending order IDs in first seen order, comma-separated.';
const second = url + '?cursor=8', third = url + '?cursor=9';
const firstRows = 'A91 Pending\nP1 Paid\nA7 Pending';
function orderPage(rows: string, href?: string, extra = {}) {
  const items = href ? [{ ref: 'e1', tag: 'a', label: 'Next page', actions: ['click'], href }] : [];
  return { read_state, outline: '# Orders\n' + rows + (href ? '\n[link: Next page](e1)' : '\nEnd of results') + '\n(End of the page.)',
    interaction_targets: { ...controls, headings: ['Orders'], captured_editable_fields: 0, captured_clickable_controls: items.length, items }, ...extra };
}
const orderStart = (href?: string, extra = {}) =>
  tool('inspect-web-page', { page: url }, { url, page, ...orderPage(firstRows, href, extra) });
const tab2 = 'bridge:owner:2:MIDDLE', tab3 = 'bridge:owner:3:LAST';
function orderRead(from: string, target: string, tab: string, view: object, landed = target) {
  return tool('act-on-web-page', { page: from, bridge_id: '', steps: [{ do: 'read', url: target, form: 'outline' }] },
    { done: 1, of: 1, page: tab, url: landed, tabs: [{ page: tab, url: landed, reads: [{ step: 1, ...view }] }] });
}
const start = orderStart(second);
const middle = orderRead(page, second, tab2, orderPage('A7 PENDING\nC9 Pending', third));

it('dispatches just the observed reads, counting overlaps once in first-seen order without a model', async () => {
  const end = orderRead(tab2, third, tab3, orderPage('C9 Pending\nA91 Pending\nB-2 Pending'));
  const calls = [start, middle, end];
  const result = await chat(orders, calls, false, 2);
  expect(result).toMatchObject({ answer: 'A91,A7,C9,B-2', calls: 0, actions: 3, termination: 'completed' });
  expect(result.dispatched).toEqual(calls.map(c => [c.tool_name, c.args]));
  expect(await chat(orders.replace('pending', 'refunded'), [orderStart()])).toMatchObject({
    answer: expect.stringContaining('No matching IDs'), calls: 0, actions: 1, termination: 'completed' });
});

it('stops before a loop, conflicting status, refused read or excess page, without disclosing partial IDs', async () => {
  for (const [rows, next, reason] of [
    ['B4 Pending', url, 'repeats'], [firstRows, third, 'repeats'], ['P1 Cancelled', third, 'conflicting'],
  ] as const) {
    const result = await chat(orders, [start, orderRead(page, second, tab2, orderPage(rows, next))]);
    expect(result).toMatchObject({ calls: 0, actions: 2, termination: 'aborted', answer: expect.stringContaining(reason) });
    expect(result.answer).not.toContain('A91');
  }
  expect(await chat(orders, [start, middle], true)).toMatchObject({ calls: 0, actions: 2, termination: 'aborted' });
  expect(await chat(orders, [start, middle], false, 1)).toMatchObject({ calls: 0, actions: 2, termination: 'max_rounds_exhausted' });
});

it('requires a same-origin captured link, complete rows, the same browser, destination and an explicit end', () => {
  for (const href of [url, second + '#more', 'https://outside.example/2', 'https://user@example.org/2'])
    expect(browserListAnswer(orders, orderStart(href), 2), href).toMatchObject({ outcome: 'aborted' });
  expect(browserListAnswer(orders, orderStart(undefined, { outline: '# Orders\n' + 'A1 Pending\n'.repeat(501) + 'End of list' }), 2))
    .toMatchObject({ outcome: 'aborted' });
  for (const read of [
    orderRead(page, second, tab2, orderPage('B4 Pending'), third),
    orderRead(page, second, 'bridge:other:2:MIDDLE', orderPage('B4 Pending')),
    orderRead(page, second, tab2, orderPage('B4 Pending', undefined, { outline: '# Orders\nB4 Pending\n(End of the page.)' })),
    orderRead(page, second, tab2, orderPage('B4 Pending', undefined, { outline: '# Returns\nB4 Pending\nEnd of list' })),
    orderRead(page, second, tab2, orderPage('B4 Pending\nincomplete row')),
    ...[{ truncated: true }, { settled: false }, { document_response_status: 403 }].map(state =>
      orderRead(page, second, tab2, orderPage('B4 Pending', undefined, { read_state: { ...read_state, ...state } }))),
  ]) {
    const next = browserListAnswer(orders, start, 2);
    expect(next && 'call' in next && next.after(read)).toMatchObject({ outcome: 'aborted' });
  }
  expect(browserListAnswer(orders + ' Then send them.', start, 2)).toBeUndefined();
  expect(browserListAnswer(orders.replace('order IDs', 'invoice IDs'), start, 2)).toBeUndefined();
});

const changeView = 'Visit ' + url + '. Change the invoices view to Past Due. Once the results update, list only the past due invoice IDs in display order, comma-separated.';
const pastDue = url + '?status=late';
function invoices(href = pastDue, duplicate = false) {
  const items = (duplicate ? ['e1', 'e2'] : ['e1']).map(ref => ({ ref, tag: 'a', label: 'Past Due', actions: ['click'], href }));
  return inspect('# Invoices\n' + items.map(item => '[link: Past Due](' + item.ref + ')').join('\n') + '\nPaid\nPA-42', {
    ...controls, headings: ['Invoices'], captured_editable_fields: 0, captured_clickable_controls: items.length, items });
}
function linkedPage(address: string, text: string, headings: string[], rows: string, { landed = address, tab = 'bridge:owner:1:FRESH',
  check = 'passed', state = {}, observedRows = rows } = {}) {
  const steps = [{ do: 'go', address }, { do: 'wait', selector: headings.length === 1 ? 'h1' : 'h2,h3,h4,h5,h6', text, seconds: 5 },
    { do: 'read', form: 'outline' }];
  const outline = headings.map((heading, i) => '#'.repeat(i+1) + ' ' + heading + '\n').join('');
  const view = { page: tab, url: landed, read_state: { ...read_state, ...state }, outline: outline + rows, interaction_targets: {
    ...controls, headings, captured_editable_fields: 0, captured_clickable_controls: 0, items: [] } };
  return tool('act-on-web-page', { page, bridge_id: '', steps }, { page: tab, url: landed, done: 3, of: 3,
    tabs: [{ page: tab, url: landed, reads: [{ step: 3, ...view }] }],
    post_action: { after_step: 1, before_page: page, current_page: tab, transition: 'new_document', action_status: 'acknowledged',
      check_status: check, application_outcome: 'unverified', view_status: 'fresh', view: { ...view, outline: outline + observedRows } } });
}

function filtered(rows: string, { heading = 'Past Due', ...options }: { heading?: string } & Parameters<typeof linkedPage>[4] = {}) {
  return linkedPage(pastDue, 'Past Due', ['Invoices', heading], rows, options);
}

it('switches views once, waits for the requested heading and answers in displayed order without a model', async () => {
  const calls = [invoices(), filtered('IV-85\nIV-4')];
  const result = await chat(changeView, calls);
  expect(result).toMatchObject({ calls: 0, actions: 2, termination: 'completed', answer: 'IV-85,IV-4' });
  expect(result.dispatched).toEqual(calls.map(call => [call.tool_name, call.args]));
  expect(await chat(changeView, calls, true)).toMatchObject({ calls: 0, actions: 2, termination: 'aborted' });
});

it('withholds every ID on old, ambiguous or unconfirmed filter results without reopening the original view', async () => {
  for (const read of [
    filtered('IV-85\npa-42'), filtered('Updating… Previous view: Paid — No matching invoices'), filtered('IV-85\nLoading…'),
    filtered('IV-85', { heading: 'Paid' }), filtered('IV-85', { check: 'failed' }), filtered('IV-85', { state: { settled: false } }),
    filtered('IV-85', { landed: url }), filtered('IV-85', { tab: tab2 }), filtered('IV-85', { observedRows: 'IV-88' }),
  ]) {
    const result = await chat(changeView, [invoices(), read]);
    expect(result).toMatchObject({ calls: 0, actions: 2, termination: 'aborted', answer: expect.stringContaining('updated rows') });
    expect(result.answer).not.toContain('IV-85');
  }
});

it('requires one observed same-site view link and an unambiguous request for that view’s IDs', () => {
  for (const opening of [invoices(url), invoices('https://other.example/bills'), invoices(pastDue, true)])
    expect(browserListAnswer(changeView, opening, 1)).toMatchObject({ outcome: 'aborted' });
  expect(browserListAnswer(changeView.replace('past due invoice', 'paid invoice'), invoices(), 1)).toBeUndefined();
  expect(browserListAnswer(changeView + ' Send reminders.', invoices(), 1)).toBeUndefined();
});

const promo = 'On the promotions page (' + url + ') in my browser, open the City pass promotion from the rotating banner and return only its promo code.';
const destination = url + '/r/86', fullLabel = 'City pass: weekday rides';
function offers({ href = destination, label = fullLabel, other = 'City passport', anchor = label, shown = label, separator = ' ' }:
  { href?: string; label?: string; other?: string; anchor?: string; shown?: string; separator?: string } = {}) {
  const items = [{ ref: 'e1', label: other, href: url + '/other' }, { ref: 'e7', label, href }]
    .map(item => ({ ...item, tag: 'a', actions: ['click'] }));
  return tool('inspect-web-page', { page: url }, { page, url, read_state,
    outline: '# New promotions\n[link: ' + other + '](e1)' + separator + '[link: ' + shown + '](e7)',
    interaction_targets: { ...controls, headings: ['New promotions'], captured_editable_fields: 0, captured_clickable_controls: 2, items },
    field_evidence: { scope: 'page', complete: true, note: 'Observed text', items: items.map(item => ({
      tag: 'a', ref: item.ref, fields: { text: { source: 'textContent', value: item.ref === 'e7' ? anchor : item.label } } })) } });
}

it('opens a unique named banner destination once using its full captured label and returns the displayed code', async () => {
  const calls = [offers({ shown: 'City pa…day rides' }), linkedPage(destination, fullLabel, [fullLabel], 'Promo code: Metro-27')];
  const result = await chat(promo, calls);
  expect(result).toMatchObject({ calls: 0, actions: 2, termination: 'completed', answer: 'Metro-27' });
  expect(result.dispatched).toEqual(calls.map(call => [call.tool_name, call.args]));
  expect(await chat(promo, calls, true)).toMatchObject({ calls: 0, actions: 2, termination: 'aborted' });
});

it('declines ambiguous, mismatched, ungrouped or off-site banner targets before navigating', async () => {
  for (const opening of [offers({ other: 'City pass, weekends' }), offers({ label: 'City pass deluxe' }),
    offers({ shown: 'Air pass' }), offers({ anchor: 'Other destination' }), offers({ separator: '\n' }),
    offers({ href: 'https://another.example/r/86' })]) {
    expect(await chat(promo, [opening])).toMatchObject({ calls: 0, actions: 1, termination: 'aborted' });
  }
  expect(browserListAnswer(promo + ' Redeem the code.', offers(), 1)).toBeUndefined();
});

it('does not release codes on a redirect, changed heading, partial read or more than one code', async () => {
  const code = 'Your code is CP-98.';
  for (const result of [linkedPage(destination, fullLabel, [fullLabel], code, { landed: url + '/elsewhere' }),
    linkedPage(destination, fullLabel, ['City pass: other rides'], code),
    linkedPage(destination, fullLabel, [fullLabel], code, { state: { truncated: true } }),
    linkedPage(destination, fullLabel, [fullLabel], code + ' Code: CP-99'),
    linkedPage(destination, fullLabel, [fullLabel], code + '\nThis promotion has expired.')]) {
    const turn = await chat(promo, [offers(), result]);
    expect(turn).toMatchObject({ calls: 0, actions: 2, termination: 'aborted' });
    expect(turn.answer).not.toContain('CP-98');
  }
});
