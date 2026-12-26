import { expect, it, vi } from 'vitest';
import { parseBrowserActSteps, readBrowserFailure, type InternalToolRegistry, type ChatDispatchResult, type AIOutput, type BrowserFailureDetails } from '@recued/contracts';
import { buildTier2ToolEntry, parseRecipe } from '@recued/recipes';
import { projectBrowserAgentEvidence } from '../browser-agent-evidence.js';
import { browserActArgumentError, resolveBrowserActInput } from '../browser-tool-arguments.js';
import { runChatTurn } from '../chat-turn-executor.js';

// A made-up recipe with this id. Chat takes it for a direct browser action because that one step is all it has.
const recipe = parseRecipe({
  recipe_id: 'act-on-web-page', version: 1, ttl: 0, chat_exposed: true,
  metadata: { name: 'Act on a made-up page', description: 'Runs the browser steps it is given.', author: 'recued-core', supported_platforms: [] },
  variables: { page: { label: 'Page', type: 'string', default: '' }, steps: { label: 'Steps', type: 'array' } },
  steps: [{ id: 'act', op: 'core.dom.act', args: { target: '*://*/*', page: '{{config.page}}', steps: '{{config.steps}}' } }],
  output: { render: [{ type: 'json', source: 'step.act' }] },
});
if (!recipe.ok) throw Error(JSON.stringify(recipe.issues));
const tool = buildTier2ToolEntry({ recipe_id: 'act-on-web-page', publisher_id: 'recued-core', recipe: recipe.recipe }, () => 'dom')!;
const page = 'bridge:device:7:doc';
const click = { do: 'click', ref: 'e24' };
const read = { do: 'read', form: 'outline' };
const batch = (...steps: unknown[]) => ({ page, steps });

it('rejects unresolved outline markers before dispatch, even on normalized waits', () => {
  const wait = { do: 'wait', success_when: { shows: '[dialog]' }, seconds: 2 };
  const args = batch(click, wait, read);
  const before = structuredClone(args);
  const error = browserActArgumentError(tool, args);
  expect(error).toMatch(/step 2.*dialog.*no step ran/i);
  expect(error).toContain('{"do":"read"}');
  expect(args).toEqual(before);
  expect(parseBrowserActSteps(args.steps, { page }).ok).toBe(true);
  expect(browserActArgumentError({ ...tool, name: 'other/act-on-web-page' }, args)).toBeUndefined();
  for (const step of [
    { do: 'wait', selector: '[dialog, read(from: 27)]', until: 'gone' },
    { do: 'wait', success_when: { gone: '[dialog]' } },
    { ...click, success_when: { gone: '[dialog]' } },
    { ...click, fail_when: { shows: '[dialog]' } },
    { ...click, then_read: '[dialog, read(ref: "e3")]' },
  ]) expect(browserActArgumentError(tool, batch(step, read))).toMatch(/step 1.*dialog/i);
});

it('keeps literal CSS, text and a click followed by a read available', () => {
  for (const selector of ['*[dialog]', '[role="dialog"]', 'dialog[open]', '[data-label="[dialog]"]', '#after-open']) {
    expect(browserActArgumentError(tool, batch(click, { do: 'wait', success_when: { shows: selector } }, read))).toBeUndefined();
  }
  expect(browserActArgumentError(tool, batch(click, read))).toBeUndefined();
  expect(browserActArgumentError(tool, batch({ do: 'wait', text: '[dialog]' }, read))).toBeUndefined();
});

const dialogs = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
const gone = { do: 'wait', success_when: { gone: '[dialog]' }, seconds: 2 };
const edit = { do: 'type', ref: 'e22', value: 'Updated' };

it('checks visibility after an action and preserves the other checks, timing, targets and input', () => {
  const fail_when = { shows: '.error' };
  for (const [authored, checked] of [
    [batch(edit, click, { ...gone, fail_when }, read),
      batch(edit, click, { do: 'wait', selector: dialogs, until: 'gone', seconds: 2, fail_when }, read)],
    [batch(click, { do: 'wait', selector: '[dialog]', until: 'gone' }, read),
      batch(click, { do: 'wait', selector: dialogs, until: 'gone' }, read)],
    [batch({ ...click, success_when: { gone: '[dialog]', seconds: 3 }, fail_when }, read),
      batch({ ...click, success_when: { gone: dialogs, seconds: 3 }, fail_when }, read)],
  ] as const) {
    const before = structuredClone(authored);
    const resolved = resolveBrowserActInput(tool, authored, '{}');
    expect(resolved).toEqual(checked);
    expect(authored).toEqual(before);
    expect(resolveBrowserActInput(tool, resolved, '{}')).toBe(resolved);
    expect(browserActArgumentError(tool, resolved)).toBeUndefined();
    expect(resolveBrowserActInput({ ...tool, name: 'other/act-on-web-page' }, authored, '{}')).toBe(authored);
  }
});

it('never lets an outline marker authorize another action or cross a page boundary', () => {
  for (const args of [
    batch(gone, read), batch(edit, gone, read), batch(click, read, gone),
    batch(click, { ...gone, page: 'bridge:device:8:other' }, read),
    batch(click, { ...gone, success_when: { gone: '[dialog, read(from: 27)]' } }, read),
    batch(click, { ...gone, fail_when: { shows: '[dialog]' } }, read),
    batch(click, gone, click), batch(click, gone, click, { do: 'wait', success_when: { shows: '[dialog]' } }, read),
    batch(click, { do: 'wait', selector: '[dialog]', until: 'gone', text: 'Draft' }, read),
  ]) {
    const resolved = resolveBrowserActInput(tool, args, '{}');
    expect(resolved).toBe(args);
    expect(browserActArgumentError(tool, resolved)).toBeDefined();
  }
  const literal = batch(click, { ...gone, success_when: { gone: '*[dialog]' } }, read);
  expect(resolveBrowserActInput(tool, literal, '{}')).toBe(literal);
  expect(browserActArgumentError(tool, literal)).toBeUndefined();
});

async function chat(...calls: ReturnType<typeof batch>[]) {
  const registry: InternalToolRegistry = { list: () => [tool], listByTier: () => [tool], getByName: () => tool,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const dispatchTool = vi.fn(async (): Promise<ChatDispatchResult> => ({ ok: true, result: {} }));
  const packets: string[] = [];
  await runChatTurn({ session_id: 's', turn_id: 'dialog', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: tool.name, args_schema: tool.arg_schema }],
    content: { chat_tail: [], user_message: 'Open the editor and read the displayed fields.' }, correction_context: [], model_layer: 'byok' }, {
    registry, dispatchTool, executeAiCall: async (_manifest, input) => {
      packets.push(String(input['llm.prompt']));
      const args = calls[packets.length - 1];
      return { body: { response: args ? '' : 'Done.', events: [], tool_calls: args ? [{ tool: tool.name, args }] : [] } as AIOutput };
    }, emit() {}, now: () => 0,
  });
  return { dispatchTool, packets };
}

it('checks for a clear page before opening a dialog, then waits for appearance and reads once', async () => {
  const opening = batch(click, { do: 'wait', seconds: 2, success_when: { shows: '[dialog]' } }, read);
  const before = structuredClone(opening);
  const clear = { do: 'wait', selector: dialogs, until: 'gone', seconds: 0.001 };
  const expected = batch(clear, click, { do: 'wait', selector: dialogs, until: 'shown', seconds: 2 }, read);
  const { dispatchTool } = await chat(opening);
  expect(dispatchTool).toHaveBeenCalledTimes(1);
  expect(dispatchTool).toHaveBeenCalledWith(expect.objectContaining({ arg_values: expected, round_index: 0 }));
  expect(opening).toEqual(before);
  expect(resolveBrowserActInput(tool, expected, '{}')).toBe(expected);
  const fail_when = { shows: '.error' };
  const direct = batch(click, { do: 'wait', selector: '[dialog]', seconds: 3, fail_when }, { do: 'read' });
  expect(resolveBrowserActInput(tool, direct, '{}')).toEqual(batch(clear, click,
    { do: 'wait', selector: dialogs, until: 'shown', seconds: 3, fail_when }, { do: 'read' }));
});

it('keeps ambiguous appearance checks out of dispatch and preserves literal attributes', () => {
  const wait = { do: 'wait', selector: '[dialog]', until: 'shown' };
  for (const args of [
    batch(wait, read), batch(edit, click, wait, read), batch(click, gone, click, wait, read),
    batch(click, wait, click), batch(click, wait), batch({ ...click, count: 2 }, wait, read),
    batch({ do: 'click', selector: '#open' }, wait, read), batch({ ...click, page }, wait, read),
    batch(click, { ...wait, text: 'Done' }, read), batch(click, { ...wait, fail_when: { shows: '[dialog]' } }, read),
    batch(click, { ...wait, selector: '[dialog, read(from: 27)]' }, read),
    batch(click, { ...wait, page }, read), batch(click, wait, { ...read, page: 'bridge:device:8:next' }),
    { page: 'bridge:invalid', steps: [click, wait, read] },
  ]) {
    expect(resolveBrowserActInput(tool, args, '{}')).toBe(args);
    expect(browserActArgumentError(tool, args)).toBeDefined();
  }
  const literal = batch(click, { ...wait, selector: '*[dialog]' }, read);
  expect(resolveBrowserActInput(tool, literal, '{}')).toBe(literal);
  expect(browserActArgumentError(tool, literal)).toBeUndefined();
});

it('sends no click for an annotated marker, then dispatches just the corrected click and read', async () => {
  const bad = batch(click, { do: 'wait', seconds: 2, success_when: { shows: '[dialog, read(from: 27)]' } }, read);
  const corrected = batch(click, read);
  const { dispatchTool, packets } = await chat(bad, corrected);
  expect(packets[1]).toContain('No step ran');
  expect(dispatchTool).toHaveBeenCalledTimes(1);
  expect(dispatchTool).toHaveBeenCalledWith(expect.objectContaining({ tool_name: tool.name, arg_values: corrected, round_index: 1 }));
});

it('sends the edit and save once with a real disappearance check on the first round', async () => {
  const { dispatchTool, packets } = await chat(batch(edit, click, gone, read));
  expect(dispatchTool).toHaveBeenCalledTimes(1);
  expect(dispatchTool).toHaveBeenCalledWith(expect.objectContaining({
    arg_values: batch(edit, click, { do: 'wait', selector: dialogs, until: 'gone', seconds: 2 }, read), round_index: 0,
  }));
  expect(packets[1]).not.toContain('No step ran');
});

const source = { recipe_id: 'act-on-web-page', ingredient_slug: 'dom-act', step_id: 'act' };
function failure(blocked = false) {
  const step = blocked ? 1 : 2;
  const details: BrowserFailureDetails = {
    batch_progress: { total_steps: 3, failed_step: step, current_page: page, page_state: 'ready',
      completed_steps: blocked ? [] : [1], effects: [{ step: 1, attempted: 1, acknowledged: blocked ? 0 : 1 }] },
    post_action: { after_step: 1, before_page: page, current_page: page, transition: 'same_document',
      application_outcome: 'unverified', action_status: blocked ? 'refused' : 'acknowledged',
      check_status: blocked ? 'not_requested' : 'failed', view_status: 'fresh',
      target: { source: 'kept_read', ref: 'e24', tag: 'button', label: 'Edit' },
      view: { page, outline: '(A dialog is open: “Edit note”. [dialog, read(from: 27)])',
        read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, settled: true, complete: true, truncated: false },
        control_evidence: { scope: 'dialog', complete: true, note: 'Displayed state',
          items: [{ ref: 'e28', kind: 'checkbox', native: true, disabled: false, label: 'Completed', checked: false, value_kind: 'true_or_false', action: { do: 'type' } }] } } },
    ...(blocked ? { click_obstruction: { operation: 'click', reason: 'target_occluded', source: 'hit_test', executed: false,
      target: { tag: 'button', ref: 'e24' }, blocker: { tag: 'div', role: 'dialog', label: 'Edit note Save Cancel' }, waited_ms: 1 } }
      : { check_failure: { step, status: 'failed', kind: 'condition_not_met', selector: '#note-title-input', until: 'shown', timeout_ms: 2000,
        match_state: 'absent', match_counts: { matched: 0, visible: 0, text_matched: 0 } } }),
  };
  const message = blocked
    ? 'Stopped at step 1 of 3: Something else on the page covers it (“Edit note Save Cancel”), so it was not clicked. Close or answer that first. No step was confirmed complete.'
      + ` The attempted or last observed page handle was ${page}; its current document is unverified. Do not repeat an unavailable handle.`
    : 'Stopped at step 2 of 3: within 2 seconds “#note-title-input” did not show. Done: 1. clicked e24.';
  return { error_id: 'batch:1', code: blocked ? 'DOM_WRITE_FAILED' : 'DOM_CHECK_FAILED', source, message, details };
}

function projected(error: ReturnType<typeof failure>) {
  const input = { recipe_id: 'act-on-web-page', success: false, errors: [error], steps: [{ error: structuredClone(error) }] };
  const original = structuredClone(input);
  expect(readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })).toBeDefined();
  const answer = projectBrowserAgentEvidence(input);
  const message = answer.errors[0]!.message;
  expect(answer.steps[0]!.error.message).toBe(message);
  expect(answer.errors[0]).toEqual({ ...error, message });
  expect(input).toEqual(original);
  return message;
}

it('reports the absent CSS match separately from the action and points to the fresh dialog for readback', () => {
  const message = projected(failure());
  expect(message).toContain('#note-title-input');
  expect(message).toMatch(/matched no element/i);
  expect(message).toContain('Done: 1. clicked e24.');
  expect(message).toMatch(/dialog is open/i);
  expect(message).toMatch(/click ran.*if verifying.*answer.*if complete/i);
  expect(message).toMatch(/send only the remaining steps.*without the click/i);
  expect(message.match(/e24/g)).toHaveLength(1);
  expect(message).toContain('browser_state.view');
  expect(message).not.toContain('did not show');
});

it('does not assign a click to another target or a different document', () => {
  const other = failure();
  other.details.post_action!.target!.ref = 'e29';
  expect(projected(other)).not.toMatch(/send only the remaining steps/i);
  const changed = failure();
  changed.details.post_action!.transition = 'new_document';
  changed.details.post_action!.before_page = 'bridge:device:7:older';
  expect(projected(changed)).not.toMatch(/send only the remaining steps/i);
});

it('preserves the action receipt and distinguishes a wait that ran alone on a fresh page', () => {
  const missed = failure();
  const view = missed.details.post_action!.view!;
  view.outline = 'Completed (e28)';
  view.control_evidence!.scope = 'page';
  const message = projected(missed);
  expect(message).toContain('browser_state.view');
  expect(message).toContain('Done: 1. clicked e24.');
  expect(message).not.toContain('{"do":"read"}');

  const wait = structuredClone(missed);
  delete wait.details.post_action;
  wait.details.batch_progress = { total_steps: 2, failed_step: 1, completed_steps: [], effects: [], current_page: page, page_state: 'ready' };
  wait.details.check_failure!.step = 1;
  wait.details.failure_observation = { step: 1, diagnostic_only: true, current_page: page, view_status: 'fresh', view };
  wait.message = 'Stopped at step 1 of 2: within 2 seconds “#note-title-input” did not show. No step was confirmed complete.';
  expect(projected(wait)).toMatch(/browser_observation\.view.*No step was confirmed complete/);
});

it('does not infer a readable dialog from page text or zero matches from hidden elements', () => {
  const pageOnly = failure();
  pageOnly.details.post_action!.view!.control_evidence!.scope = 'page';
  expect(projected(pageOnly)).toMatch(/matched no element/i);
  expect(projected(pageOnly)).not.toMatch(/dialog/i);
  const hidden = failure();
  hidden.details.check_failure!.match_state = 'hidden';
  hidden.details.check_failure!.match_counts!.matched = 1;
  expect(projected(hidden)).toBe(hidden.message);
  const gone = failure();
  Object.assign(gone.details.check_failure!, { until: 'gone', match_state: 'present',
    match_counts: { matched: 1, visible: 1, text_matched: 1 } });
  gone.message = gone.message.replace('did not show', 'did not go');
  expect(projected(gone)).toBe(gone.message);
  const legacy = failure();
  legacy.details.check_failure!.match_state = 'unknown';
  delete legacy.details.check_failure!.match_counts;
  expect(projected(legacy)).toBe(legacy.message);
});

it('keeps a refused click distinct from a failed wait and leaves unrelated obstructions alone', () => {
  const blocked = failure(true);
  const message = projected(blocked);
  expect(message).toMatch(/not clicked/i);
  expect(message).toMatch(/dialog is open/i);
  expect(message).toContain('browser_state.view');
  expect(message).toMatch(/if verifying.*answer/i);
  expect(message).toMatch(/if it blocks.*close or answer/i);
  expect(message).not.toMatch(/Edit note Save Cancel|matched no element|document is unverified/i);
  const changed = failure(true);
  changed.details.post_action!.transition = 'new_document';
  changed.details.post_action!.before_page = 'bridge:device:7:older';
  expect(projected(changed)).toBe(changed.message);
  blocked.details.click_obstruction!.blocker.role = 'banner';
  expect(projected(blocked)).toBe(blocked.message);
});

it('reports a stop at the clear-page probe as the open dialog it found, before the click', () => {
  // The facts mirror a real Chrome Bridge stop (browser-followups-browser.test.ts):
  // no action, no post-action state, page readiness unknown, a fresh failure observation.
  const opening = batch(click, { do: 'wait', seconds: 2, success_when: { shows: '[dialog]' } }, read);
  const probe = (resolveBrowserActInput(tool, opening, '{}') as { steps: { do: string; selector: string; until: string; seconds: number }[] }).steps[0]!;
  expect(probe).toMatchObject({ do: 'wait', until: 'gone' });
  const view = failure().details.post_action!.view!;
  const stop = failure();
  delete stop.details.post_action;
  stop.details.batch_progress = { total_steps: 4, failed_step: 1, completed_steps: [], effects: [], current_page: page, page_state: 'unknown' };
  stop.details.check_failure = { step: 1, status: 'failed', kind: 'condition_not_met', selector: probe.selector, until: 'gone',
    timeout_ms: probe.seconds * 1000, match_state: 'present', match_counts: { matched: 1, text_matched: 1, visible: 1 }, waited_ms: 50 };
  stop.details.failure_observation = { step: 1, diagnostic_only: true, current_page: page, view_status: 'fresh', view };
  stop.message = `Stopped at step 1 of 4: within ${probe.seconds} seconds “${probe.selector}” did not go. No step was confirmed complete.`;
  expect(projected(stop)).toBe('Stopped at step 1 of 4: A dialog is already open, so the click did not run. If verifying, compare the displayed '
    + 'values in browser_observation.view with the request and answer if complete. If it blocks the task, close or answer it first as authorized. '
    + 'No step was confirmed complete.');

  const unobserved = structuredClone(stop);
  delete unobserved.details.failure_observation;
  expect(projected(unobserved)).toBe('Stopped at step 1 of 4: A dialog is already open, so the click did not run. '
    + 'If it blocks the task, close or answer it first as authorized. No step was confirmed complete.');

});

it('reports a dialog that stayed open after the action as that dialog, not the selector the rewrite put in', () => {
  // The model wrote `[dialog]` after its Save; the disappearance rewrite sends the dialog candidates.
  const saved = resolveBrowserActInput(tool, batch(click, { do: 'wait', selector: '[dialog]', until: 'gone', seconds: 2 }, read), '{}') as
    { steps: { do: string; selector?: string; until?: string; seconds?: number }[] };
  const wait = saved.steps[1]!;
  expect(wait).toMatchObject({ do: 'wait', until: 'gone', seconds: 2 });
  const stayed = () => {
    const save = failure();
    Object.assign(save.details.check_failure!, { selector: wait.selector, until: 'gone', match_state: 'present',
      match_counts: { matched: 1, visible: 1, text_matched: 1 } });
    save.message = `Stopped at step 2 of 3: within 2 seconds “${wait.selector}” did not go. Done: 1. clicked e24.`;
    return save;
  };
  expect(projected(stayed())).toBe('Stopped at step 2 of 3: The dialog was still open at the end of the 2-second wait. '
    + 'Read it in browser_state.view before acting again. Done: 1. clicked e24.');

  const unobserved = stayed();
  Object.assign(unobserved.details.post_action!, { view_status: 'unavailable', reason: 'not_fresh' });
  delete unobserved.details.post_action!.view;
  expect(projected(unobserved)).toBe('Stopped at step 2 of 3: The dialog was still open at the end of the 2-second wait. Done: 1. clicked e24.');

  // A selector the model wrote itself keeps the adapter's wording.
  const own = stayed();
  own.details.check_failure!.selector = '.modal';
  own.message = 'Stopped at step 2 of 3: within 2 seconds “.modal” did not go. Done: 1. clicked e24.';
  expect(projected(own)).toBe(own.message);
});
