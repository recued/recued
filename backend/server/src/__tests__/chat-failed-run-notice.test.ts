/** The owner, 2026-11-20: "go ahead" (the notice fix). The "did not confirm completion" notice (`9fbd4deb4`) went in
 *  front of a correct answer in all four runs of browser task P that failed on it alone. Each was raised by a failed
 *  run whose actions were all accounted for: a refusal before any step ran (the release candidate,
 *  `recued-bridge-vs-browser-use/results/analysis/2026-11-20-P-release-candidate-8913dedde`), or a wait that failed
 *  after every action was acknowledged (`…-P-navigation-rules-pj86u2m8`). The first cut missed two more kinds, and two
 *  runs on `6eb71cdae` failed on them: a refusal before any action while the page's state was unknown, and a step sent
 *  once that the page answered "not found" (`…-P-release-candidate-6eb71cdae`). It stays for an outcome that is
 *  unknown. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatDispatchResult, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { ACTED_ON_WORDS_INSTRUCTION } from '../chat-acted-on-words.js';
import { emailNotSent, errorWordsIn, failedActionWhy, failedRunEffectsKnown, refusedCallEffectsKnown, unconfirmedActionNotice } from '../chat-failed-run-outcome.js';
import { BRIEF_INSTRUCTION, __clearSessionBriefs, __clearUnfoldedUserMessages } from '../chat-rolling-brief.js';
import { heldResultCall } from '../chat-held-results.js';
import { runChatTurn } from '../chat-turn-executor.js';
import { calledActionTitle } from '../recipe-tool-name.js';

beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

/** A failed browser-batch run as the dispatch projects it (the shape the P runs recorded). */
const run = (error: Record<string, unknown>) => ({ recipe_id: 'act-on-web-page', success: false,
  output: { render: [{ type: 'json', data: null, label: 'Done' }] },
  steps: [{ id: 'act', type: 'ingredient', skipped: false, duration_ms: 24, error: { error_id: 'act-on-web-page:act:1',
    severity: 'warn', source: { recipe_id: 'act-on-web-page', step_id: 'act', ingredient_slug: 'dom-act' }, ...error } }] });
const nothingRan = { code: 'DOM_SELECTOR_MISSING',
  message: 'Document binding mismatch: this URL continues on https://notes.example/app/, page bridge:a:1:B. The request used a document ref with a URL instead of that page handle. No batch steps ran.',
  details: { batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [], page_state: 'ready', current_page: 'bridge:a:1:B' },
    binding_mismatch: { kind: 'document_binding_mismatch', source: 'host_navigation_lineage', executed: false, page: 'bridge:a:1:B' } } };
const checkFailed = { code: 'DOM_CHECK_FAILED',
  message: 'Stopped at step 2 of 3: within 3 seconds “input[placeholder*=\'Email\']” did not show. Done: 1. clicked e12.',
  details: { batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1], effects: [{ step: 1, attempted: 1, acknowledged: 1 }],
    page_state: 'loading', current_page: 'bridge:a:1:B' },
  check_failure: { step: 2, status: 'failed', kind: 'condition_not_met', selector: 'input[placeholder*=\'Email\']' } } };
// The three refusals the first cut missed (`…-P-release-candidate-6eb71cdae`, r2 and r3).
const pageChanged = { code: 'DOM_SELECTOR_NOT_FOUND',
  message: 'Stopped at step 1 of 5: The page changed since it was inspected: inspect it again. No step was confirmed complete.',
  details: { batch_progress: { total_steps: 5, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'loading' } } };
const notEditable = { code: 'DOM_WRITE_FAILED',
  message: 'Stopped at step 1 of 4: The request targets e24 for typing. The current observation identifies a link named "Login", not an editable field. No typing was attempted.',
  details: { batch_progress: { total_steps: 4, failed_step: 1, completed_steps: [], effects: [], page_state: 'unknown' } } };
const noSuchControl = { code: 'DOM_SELECTOR_NOT_FOUND',
  message: 'Stopped at step 1 of 3: nothing a person can act on is called “Home” on the page as far as it was read.',
  details: { batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [], page_state: 'unknown' } } };
// 2026-11-20, later — a click the Bridge refused because a dialog covered its element (`…-P-plain-wait-a5c8a9dcf`, r3).
const covered = { code: 'DOM_WRITE_FAILED',
  message: 'Stopped at step 1 of 3: Something else on the page covers it (“Edit note Category: Home Work Personal Completed Title: Description: Save Cancel”), so it was not clicked. Close or answer that first. No step was confirmed complete.',
  details: { batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'ready', current_page: 'bridge:a:1:B' },
  click_obstruction: { operation: 'click', executed: false, reason: 'target_occluded', source: 'hit_test', target: { tag: 'button', ref: 'e35' },
    blocker: { tag: 'div', label: 'Edit note', role: 'dialog' }, waited_ms: 0 } } };
// 2026-11-20, later still — text the Bridge refused for a link, as recorded (`…-P-brief-windows-2c22c26b9`, D64-r3).
const typedIntoLink = { code: 'DOM_WRITE_FAILED',
  message: 'Stopped at step 1 of 5: The element is not a field or an editor. No step was confirmed complete.',
  details: { batch_progress: { total_steps: 5, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'ready', current_page: 'bridge:a:1:B' },
  post_action: { after_step: 1, action_status: 'refused', target: { source: 'kept_read', ref: 'e1', tag: 'a' },
    check_status: 'not_requested', application_outcome: 'unverified', before_page: 'bridge:a:1:B', current_page: 'bridge:a:1:B',
    transition: 'same_document', view_status: 'fresh' },
  control_correction: { ref: 'e1', kind: 'link', name: 'PMP Practice', requested_action: 'type', supported_actions: ['click'],
    source: 'fresh_kept_read' } } };
// 2026-11-21 (the owner: "c yes") — text the Bridge refused for a button behind the open "Edit note" dialog, as recorded
// (`…-P-calibration-F-ec66850f1`, T64-r3), with the host's record a fresh, whole read now adds (`control_blocked`).
const typedBehindDialog = { code: 'DOM_WRITE_FAILED',
  message: 'Stopped at step 1 of 7: An open dialog blocks this field. Use the control inside the active dialog. No step was confirmed complete.',
  details: { batch_progress: { total_steps: 7, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'ready', current_page: 'bridge:a:1:B' },
  post_action: { after_step: 1, action_status: 'refused', target: { source: 'kept_read', ref: 'e58', tag: 'button' },
    check_status: 'not_requested', application_outcome: 'unverified', before_page: 'bridge:a:1:B', current_page: 'bridge:a:1:B',
    transition: 'same_document', view_status: 'fresh' },
  control_blocked: { ref: 'e58', kind: 'button', name: 'Edit', requested_action: 'type', blocked_by: 'dialog', source: 'fresh_kept_read' } } };
// 2026-11-21 — a step whose page had gone since it was read, as recorded (`…-P-brief-windows-2c22c26b9`, A128-r2): the
// page's state is unknown, the step's is not.
const pageGone = { code: 'DOM_SELECTOR_NOT_FOUND',
  message: 'Stopped at step 1 of 6: The page has reloaded, gone to another address or closed since it was read: list the tabs for its current page handle, then inspect it. No step was confirmed complete.',
  details: { batch_progress: { total_steps: 6, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'unknown' } } };
const unacknowledged = { code: 'DOM_CHECK_FAILED', message: 'Stopped at step 2 of 2: the page did not answer after the click.',
  details: { batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
    page_state: 'unknown' } } };

describe('failedRunEffectsKnown — whether a failed run leaves an action\'s outcome unknown', () => {
  it('is known when nothing ran, or every attempted action was acknowledged and a check failed', () => {
    expect(failedRunEffectsKnown(run(nothingRan))).toBe(true);
    expect(failedRunEffectsKnown(run(checkFailed))).toBe(true);
  });

  it('is known when nothing was attempted, whatever the page last showed', () => {
    expect(failedRunEffectsKnown(run(notEditable))).toBe(true);
    expect(failedRunEffectsKnown(run(noSuchControl))).toBe(true);
  });

  it('is known when the failed step, sent once, was answered "not there"', () => {
    expect(failedRunEffectsKnown(run(pageChanged))).toBe(true);
  });

  it('is known when the failed click, sent once, was covered and not clicked', () => {
    expect(failedRunEffectsKnown(run(covered))).toBe(true);
  });

  it('is known when the failed text, sent once, was refused by a control that only clicks', () => {
    expect(failedRunEffectsKnown(run(typedIntoLink))).toBe(true);
  });

  it('is unknown for refused text without the correction, or for another action, code, step or attempt, or an unknown page', () => {
    const { control_correction: correction, post_action: post, batch_progress: progress } = typedIntoLink.details;
    // An editor that did not take the text: refused, but it was typed into, and the host attaches no correction.
    const untaken = { ...typedIntoLink, message: 'Stopped at step 1 of 5: The editor did not take the text.',
      details: { batch_progress: progress, post_action: post } };
    const typable = { ...typedIntoLink, details: { ...typedIntoLink.details,
      control_correction: { ...correction, supported_actions: ['click', 'type'] } } };
    const otherAction = { ...typedIntoLink, details: { ...typedIntoLink.details,
      control_correction: { ...correction, requested_action: 'press', supported_actions: ['click'] } } };
    const otherCode = { ...typedIntoLink, code: 'DOM_CHECK_FAILED' };
    const uncertain = { ...typedIntoLink, details: { ...typedIntoLink.details, post_action: { ...post, action_status: 'uncertain' } } };
    const unobserved = { ...typedIntoLink, details: { batch_progress: progress, control_correction: correction } };
    const twice = { ...typedIntoLink, details: { ...typedIntoLink.details,
      batch_progress: { ...progress, effects: [{ step: 1, attempted: 2, acknowledged: 0 }] } } };
    const otherStep = { ...typedIntoLink, details: { ...typedIntoLink.details, batch_progress: { ...progress, failed_step: 2 } } };
    for (const error of [untaken, typable, otherAction, otherCode, uncertain, unobserved, twice, otherStep]) {
      expect(failedRunEffectsKnown(run(error))).toBe(false);
    }
  });

  // 2026-11-21 — this was a negative too, kept from the page-state check rather than from a failure: the step's own
  //   answer says nothing was done, so the page's later state cannot make its outcome unknown. Every other action still
  //   has to be acknowledged.
  it('is known for a step the page said it did not carry out, whatever state the page was left in', () => {
    for (const error of [typedIntoLink, covered, pageChanged]) {
      expect(failedRunEffectsKnown(run({ ...error, details: { ...error.details,
        batch_progress: { ...error.details.batch_progress, page_state: 'unknown' } } }))).toBe(true);
    }
    expect(failedRunEffectsKnown(run(pageGone))).toBe(true);
  });

  it('is known when the failed text, sent once, was refused for a field behind an open dialog', () => {
    expect(failedRunEffectsKnown(run(typedBehindDialog))).toBe(true);
  });

  it('is unknown for text refused behind a dialog without the host\'s record of it, or sent twice, or not refused', () => {
    const { control_blocked: blocked, post_action: post, batch_progress: progress } = typedBehindDialog.details;
    const unrecorded = { ...typedBehindDialog, details: { batch_progress: progress, post_action: post } };
    const otherBlock = { ...typedBehindDialog, details: { ...typedBehindDialog.details, control_blocked: { ...blocked, blocked_by: 'overlay' } } };
    const otherAction = { ...typedBehindDialog, details: { ...typedBehindDialog.details, control_blocked: { ...blocked, requested_action: 'press' } } };
    const uncertain = { ...typedBehindDialog, details: { ...typedBehindDialog.details, post_action: { ...post, action_status: 'uncertain' } } };
    const twice = { ...typedBehindDialog, details: { ...typedBehindDialog.details,
      batch_progress: { ...progress, effects: [{ step: 1, attempted: 2, acknowledged: 0 }] } } };
    const otherCode = { ...typedBehindDialog, code: 'DOM_CHECK_FAILED' };
    for (const error of [unrecorded, otherBlock, otherAction, uncertain, twice, otherCode]) {
      expect(failedRunEffectsKnown(run(error))).toBe(false);
    }
  });

  it('is unknown for a page gone since it was read when the step was sent twice, an earlier action went unanswered, or delivery was uncertain', () => {
    const progress = pageGone.details.batch_progress;
    const twice = { ...pageGone, details: { batch_progress: { ...progress, effects: [{ step: 1, attempted: 2, acknowledged: 0 }] } } };
    const earlier = { ...pageGone, details: { batch_progress: { ...progress, failed_step: 2, completed_steps: [],
      effects: [{ step: 1, attempted: 1, acknowledged: 0 }, { step: 2, attempted: 1, acknowledged: 0 }] } } };
    for (const error of [twice, earlier, { ...pageGone, code: 'ACTION_DELIVERY_UNCERTAIN' }]) {
      expect(failedRunEffectsKnown(run(error))).toBe(false);
    }
  });

  it('is unknown for a covered click the Bridge does not say it left undone, sent twice, or on another step', () => {
    const progress = covered.details.batch_progress;
    const clicked = { ...covered, details: { ...covered.details, click_obstruction: { ...covered.details.click_obstruction, executed: true } } };
    const unsaid = { ...covered, details: { batch_progress: progress } };
    const twice = { ...covered, details: { ...covered.details, batch_progress: { ...progress, effects: [{ step: 1, attempted: 2, acknowledged: 0 }] } } };
    const otherStep = { ...covered, details: { ...covered.details, batch_progress: { ...progress, failed_step: 2 } } };
    for (const error of [clicked, unsaid, twice, otherStep]) expect(failedRunEffectsKnown(run(error))).toBe(false);
  });

  it('is unknown when a "not there" could follow a lost answer, belongs to another step, or a write was attempted', () => {
    const progress = pageChanged.details.batch_progress;
    const twice = { ...pageChanged, details: { batch_progress: { ...progress, effects: [{ step: 1, attempted: 2, acknowledged: 0 }] } } };
    expect(failedRunEffectsKnown(run(twice))).toBe(false);
    const otherStep = { ...pageChanged, details: { batch_progress: { ...progress, failed_step: 2 } } };
    expect(failedRunEffectsKnown(run(otherStep))).toBe(false);
    const typed = { ...notEditable, details: { batch_progress: { ...notEditable.details.batch_progress,
      effects: [{ step: 1, attempted: 1, acknowledged: 0 }], page_state: 'ready' } } };
    expect(failedRunEffectsKnown(run(typed))).toBe(false);
  });

  it('is unknown when an attempted action went unacknowledged, even on a page that answered', () => {
    expect(failedRunEffectsKnown(run(unacknowledged))).toBe(false);
    const answered = { ...unacknowledged, details: { batch_progress: { ...unacknowledged.details.batch_progress, page_state: 'ready' } } };
    expect(failedRunEffectsKnown(run(answered))).toBe(false);
  });

  it('is unknown for the codes and page state the batch itself calls unconfirmed', () => {
    for (const code of ['ACTION_DELIVERY_UNCERTAIN', 'DOM_PAGE_NOT_MATCHING']) {
      expect(failedRunEffectsKnown(run({ ...checkFailed, code }))).toBe(false);
    }
    const unknownPage = { ...checkFailed, details: { batch_progress: { ...checkFailed.details.batch_progress, page_state: 'unknown' } } };
    expect(failedRunEffectsKnown(run(unknownPage))).toBe(false);
  });

  it('is unknown without the batch\'s own record, and for any step error that leaves one unknown', () => {
    expect(failedRunEffectsKnown(run({ code: 'MAIL_SEND_FAILED', message: 'The server closed the connection after DATA.' }))).toBe(false);
    expect(failedRunEffectsKnown({ success: false })).toBe(false);
    expect(failedRunEffectsKnown('failed')).toBe(false);
    expect(failedRunEffectsKnown(undefined)).toBe(false);
    const both = run(checkFailed);
    both.steps.push({ ...both.steps[0]!, id: 'second', error: { ...both.steps[0]!.error, ...unacknowledged } });
    expect(failedRunEffectsKnown(both)).toBe(false);
  });
});

const act: ToolEntry = { name: 'fixture.act', tier: 1, classification: 'write', description: 'Act in a page.',
  arg_schema: { type: 'object', properties: { page: { type: 'string' } }, required: ['page'], additionalProperties: false },
  topic_tags: [], concurrency_safe: false };
const look: ToolEntry = { ...act, name: 'fixture.look', classification: 'read', concurrency_safe: true };
const ANSWER = '{"title":"Bench stock review verified","completed":false}';

/** A turn as P runs it: one action that fails, a read of the result, then the answer as one JSON object. */
const turnAfter = async (failed: ChatDispatchResult): Promise<string> => {
  const registry: InternalToolRegistry = { list: () => [act, look], listByTier: () => [act, look],
    getByName: name => [act, look].find(tool => tool.name === name) ?? null,
    dispatch: async () => { throw Error('Use the native dispatch seam'); }, subscribeRefresh: () => () => {} };
  let calls = 0;
  const result = await runChatTurn({ session_id: 'notice', turn_id: 'owner', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [act, look].map(tool => ({ recipe_slug: tool.name, args_schema: tool.arg_schema })),
    content: { chat_tail: [], user_message: 'Save the note on page P1, then answer with one JSON object.' }, correction_context: [],
    model_layer: 'byok' }, {
    registry, rollingBriefEnabled: () => true, now: () => 1000, emit() {},
    dispatchTool: async ({ tool_name }): Promise<ChatDispatchResult> => tool_name === act.name ? failed
      : { ok: true, result: { title: 'Bench stock review verified', completed: false } },
    executeAiCall: async (_manifest, input) => {
      if (String(input['llm.system_prompt']).startsWith(BRIEF_INSTRUCTION)) {
        return { body: { intent: 'Save the note.', constraints: [], pending: [], findings: ['The note reads as saved.'] } };
      }
      // D-347 §19 — beside the note, what else the request it acted on says is read in a call of its own.
      if (input['llm.system_prompt'] === ACTED_ON_WORDS_INSTRUCTION) return { body: { keep: [], open: [] } };
      const body = { response: calls < 2 ? '' : ANSWER, events: [], tool_calls: calls++ < 2
        ? [{ tool: calls === 1 ? act.name : look.name, args: { page: 'P1' } }] : [] };
      return { body };
    },
  });
  expect(calls).toBe(3);
  return result.assistant_content;
};

describe('the answer after a failed run', () => {
  it.each([['nothing ran', nothingRan], ['a check failed after the click was acknowledged', checkFailed],
    ['the target was not an editable field', notEditable], ['no control had that name', noSuchControl],
    ['the page answered that its target was gone', pageChanged], ['a dialog covered the click, which was not made', covered],
    ['text for a link, which takes none, was refused', typedIntoLink],
    ['text for a field behind an open dialog was refused', typedBehindDialog], ['the page had gone since it was read', pageGone]])(
    'is the model\'s answer alone when %s', async (_case, error) => {
      expect(await turnAfter({ ok: true, result: run(error), run_failed: { detail: 'The run failed.' } })).toBe(ANSWER);
    });

  it('still carries the notice when an attempted action went unacknowledged', async () => {
    const answer = await turnAfter({ ok: true, result: run(unacknowledged), run_failed: { detail: 'The run failed.' } });
    expect(answer).toBe(`An action ended with an error, so it may not have gone through. Check before you ask for it again.\n\n${ANSWER}`);
  });

  it('still carries the notice when the dispatch itself failed, with no record of what ran', async () => {
    expect(await turnAfter({ ok: false, reason: 'execution_error', detail: 'Transport failed after dispatch; outcome unknown.' }))
      .toBe(`An action ended with an error, so it may not have gone through: Transport failed after dispatch; outcome unknown. Check before you ask for it again.\n\n${ANSWER}`);
  });

  // 2026-12-22 — a web search refused for one wrong field put the notice before what a goal's look-up had found, on the goal's page.
  it('is the model\'s answer alone when what failed was a pack\'s action that only reads', async () => {
    expect(await turnAfter({ ok: false, reason: 'execution_error', detail: 'HTTP 404', only_read: true })).toBe(ANSWER);
  });

  // 2026-12-24 — nor before a scheduled request's answer, sent to its owner's phone, when a web search by a recipe had timed out.
  it('is the model\'s answer alone when what failed was a recipe that only reads, and not when Recued cannot say so', async () => {
    const failed: ChatDispatchResult = { ok: true, result: run({ code: 'HTTP_TIMEOUT', message: 'The search did not answer in time.' }), run_failed: { detail: 'The run failed.' } };
    expect(await turnAfter({ ...failed, only_read: true })).toBe(ANSWER);
    expect(await turnAfter(failed)).toContain('ended with an error, so it may not have gone through');
  });
});

// D-410 slice 1c — a charge the gate refused because its invoice is another customer's, as the slice's live drive
// recorded it. The gate refuses before it dispatches anything, so nothing was attempted; the drive's answer carried
// "did not confirm completion" above the refusal's own words.
const REFUSAL = { cause: 'not_its_counterparty', term: 'take_payment',
  record: { kind: 'invoice', id: 'inv_1', read_op: 'invoice.get', in_records: { publisher: 'recued-core', pack_slug: 'd410-invoices', entity: 'invoice' } },
  words: 'The customer is not the invoice\'s.', fix: 'Correct the invoice\'s customer, or approve a new invoice that names them, then try again.' };
const refusedAtRecord = { code: 'REFUSED_BY_RECORD', message: `${REFUSAL.words} ${REFUSAL.fix}`, details: { refusal: REFUSAL } };
const refusedDirectly: ChatDispatchResult = { ok: false, reason: 'execution_error', detail: refusedAtRecord.message,
  fixes: [{ kind: 'run_need', need: { kind: 'record', step_id: 'recued-core.d410-invoices.charge.create', refusal: REFUSAL as never } }] };

describe('D-410 slice 1c — a call refused at its record did nothing', () => {
  it('a run the gate refused at its record is accounted for; a refusal without its carrier, or beside an unknown action, is not', () => {
    expect(failedRunEffectsKnown(run(refusedAtRecord))).toBe(true);
    expect(failedRunEffectsKnown(run({ code: 'REFUSED_BY_RECORD', message: refusedAtRecord.message }))).toBe(false);
    expect(failedRunEffectsKnown(run({ ...refusedAtRecord, details: { refusal: { cause: 'not_its_counterparty' } } }))).toBe(false);
    const both = run(refusedAtRecord);
    both.steps.push({ ...both.steps[0]!, id: 'second', error: { ...both.steps[0]!.error, ...unacknowledged } });
    expect(failedRunEffectsKnown(both)).toBe(false);
  });

  it('a direct call is accounted for only by the record its refusal carries', () => {
    expect(refusedCallEffectsKnown(refusedDirectly)).toBe(true);
    expect(refusedCallEffectsKnown({ ok: false, reason: 'execution_error', detail: 'Transport failed after dispatch; outcome unknown.' })).toBe(false);
    const switched: ChatDispatchResult = { ok: false, reason: 'execution_error',
      fixes: [{ kind: 'run_need', need: { kind: 'switch', step_id: 'find', ingredient_id: 'rg', operation_id: 'search' } }] };
    expect(refusedCallEffectsKnown(switched)).toBe(false);
    expect(refusedCallEffectsKnown({ ...refusedDirectly, ok: true } as never)).toBe(false);
  });

  it('the answer after a refused run, or a refused direct call, is the model\'s alone', async () => {
    expect(await turnAfter({ ok: true, result: run(refusedAtRecord), run_failed: { detail: 'The run failed.' } })).toBe(ANSWER);
    expect(await turnAfter(refusedDirectly)).toBe(ANSWER);
  });
});

// 2026-12-24 — asked "Whom should we contact today?", the AI of a repair shop's owner also tried the staff's own list, which refuses
// everybody else at its first step, and in "Should we cancel Noa Prat's booking?" a recipe whose pack is not installed. Both answers
// were right and opened with "An action attempt returned an error and did not confirm completion".
const FOR_THE_STAFF = 'This is for people in the shop app, each with a key of their own. In Recued, use “Whom to contact”.';
const step = (id: string, type: string, more: Record<string, unknown> = {}) => ({ id, type, skipped: false, duration_ms: 0, ...more });
const stopped = step('staff_only', 'transform', { error: { error_id: 'see-who-to-contact:staff_only:1', code: 'RECIPE_FAIL_ON_TRIGGERED', message: FOR_THE_STAFF,
  severity: 'error', source: { recipe_id: 'see-who-to-contact', step_id: 'staff_only', ingredient_slug: null }, details: {}, retryable: false } });
const stoppedAfter = (...before: Array<ReturnType<typeof step>>) => ({ recipe_id: 'see-who-to-contact', success: false, steps: [...before, stopped] });
const NEEDS = "Recipe 'list-todays-bookings' needs a pack that is not installed: recued-core.calcom. Install it and run again.";
const refusedForPack: ChatDispatchResult = { ok: false, reason: 'execution_error', detail: NEEDS, missing_packs: ['recued-core.calcom'] };
const offered: ChatDispatchResult = { ok: true, result: { status: 'needs_pack', message: NEEDS, hint: 'The pack is in the Recued marketplace.' },
  run_failed: { detail: NEEDS }, missing_packs: ['recued-core.calcom'], install_offers: [{ kind: 'pack', slug: 'calcom', name: 'Scheduling - Cal.com', publisher: 'recued-core', recipes: [] }] };

describe('a run that reached nothing did nothing', () => {
  it('stopped at a check of its own, with only steps that compute, or none, before it', () => {
    expect(failedRunEffectsKnown(stoppedAfter())).toBe(true);
    expect(failedRunEffectsKnown(stoppedAfter(step('now', 'transform'), step('open', 'guard'), step('save', 'ingredient', { skipped: true })))).toBe(true);
  });

  it('⛔ is unknown once anything else ran, whatever became of it', () => {
    for (const ran of [step('save', 'ingredient'), step('ahead', 'prefetch'), step('new', 'some-later-kind'), step('odd', 'transform', { type: undefined })])
      expect(failedRunEffectsKnown(stoppedAfter(ran)), ran.type).toBe(false);
    // A run that names no failed step says nothing about what ran.
    expect(failedRunEffectsKnown({ success: false, steps: [step('now', 'transform')] })).toBe(false);
    expect(failedRunEffectsKnown({ success: false, steps: [] })).toBe(false);
  });

  it('refused for a pack that is not installed, as the refusal or as the offer made of it', () => {
    expect(refusedCallEffectsKnown(refusedForPack)).toBe(true);
    expect(refusedCallEffectsKnown(offered)).toBe(true);
    expect(refusedCallEffectsKnown({ ok: false, reason: 'execution_error', detail: NEEDS, missing_packs: [] })).toBe(false);
  });

  it('so the answer is the model\'s alone', async () => {
    expect(await turnAfter({ ok: true, result: stoppedAfter(), run_failed: { detail: FOR_THE_STAFF } })).toBe(ANSWER);
    expect(await turnAfter(refusedForPack)).toBe(ANSWER);
    expect(await turnAfter(offered)).toBe(ANSWER);
    expect(await turnAfter({ ok: true, result: stoppedAfter(step('save', 'ingredient')), run_failed: { detail: FOR_THE_STAFF } }))
      .toContain(`ended with an error, so it may not have gone through: ${FOR_THE_STAFF} Check`);
  });
});

// 2026-12-25 — the notice said "An action attempt returned an error and did not confirm completion": neither what was tried nor why
// it failed, on the page and in a scheduled request's answer on the phone.
describe('the notice says which action failed, and why', () => {
  it('one action, with its reason or without one', () => {
    expect(unconfirmedActionNotice([{ title: 'Send an email', why: 'The mail server refused the password.' }]))
      .toBe('“Send an email” ended with an error, so it may not have gone through: The mail server refused the password. Check before you ask for it again.');
    expect(unconfirmedActionNotice([{ title: 'Send an email' }]))
      .toBe('“Send an email” ended with an error, so it may not have gone through. Check before you ask for it again.');
  });

  it('one that was tried again and ran: what to check is whether it was done twice', () => {
    expect(unconfirmedActionNotice([{ title: 'Send an email', why: 'The server closed the connection.', ran_too: true }]))
      .toBe('One try of “Send an email” ended with an error: The server closed the connection. Check that it was not done twice.');
  });

  it('several, a line each, and the same failure once', () => {
    const mail = { title: 'Send an email', why: 'The mail server refused the password.' };
    expect(unconfirmedActionNotice([mail, { title: 'Add a calendar event' }, mail])).toBe([
      'These ended with an error, so they may not have gone through. Check before you ask for them again:',
      '- “Send an email”: The mail server refused the password.', '- “Add a calendar event”'].join('\n'));
  });

  it('the reason is one closed line, and none when the error says nothing', () => {
    expect(failedActionWhy('The calendar is not connected\n  (code 401)')).toBe('The calendar is not connected (code 401).');
    expect(failedActionWhy('Is it switched on?')).toBe('Is it switched on?');
    expect(failedActionWhy('x'.repeat(500))).toHaveLength(200);
    for (const nothing of [undefined, '', '  ', 'The run failed.', 'the run did not complete']) expect(failedActionWhy(nothing)).toBeUndefined();
  });

  // A run the owner approved comes back to the conversation as its whole result in JSON. On a real server the line read
  // "“Send a composed email” ended with an error, so it may not have gone through: {"recipe_id":"send-composed-mail",…".
  const mailRefused = { recipe_id: 'send-composed-mail', recipe_hash: 'fe10e497', success: false, output: { render: [{ type: 'summary', data: null }], sidebar: [] },
    steps: [{ id: 'send', type: 'ingredient', skipped: false, duration_ms: 22, error: { error_id: 'send-composed-mail:send:1', severity: 'error',
      source: { recipe_id: 'send-composed-mail', step_id: 'send', ingredient_slug: 'mail-send' }, code: 'ACTION_DELIVERY_UNCERTAIN',
      message: 'SMTP submission failed. Check the account and "provider" response.' } }] };
  it('a run that ended after its approval: the error\'s words, never the run\'s data', async () => {
    const held = heldResultCall({ session_id: 'notice', run_id: 'run-1', tool_name: 'recued-core/send-composed-mail', tier: 2, args: {}, outcome: 'failed',
      result: mailRefused, called_at: 1, settled_at: 2 });
    expect(held.detail).toMatch(/^\{/u);
    const result = await runChatTurn({ session_id: 'notice', turn_id: 'after', picker_target: 'self', dispatch_peer_name: null, available_tools: [],
      held_results: [held], content: { chat_tail: [], user_message: 'The held action settled.' }, correction_context: [], model_layer: 'byok' }, {
      registry: { list: () => [], listByTier: () => [], getByName: () => null, dispatch: async () => { throw Error('none'); }, subscribeRefresh: () => () => {} },
      rollingBriefEnabled: () => true, now: () => 1000, emit() {}, recipeTitle: () => 'Send a composed email',
      dispatchTool: async (): Promise<ChatDispatchResult> => ({ ok: true, result: {} }),
      executeAiCall: async (_manifest, input) => ({ body: String(input['llm.system_prompt']).startsWith(BRIEF_INSTRUCTION)
        ? { intent: 'Send the email.', constraints: [], pending: [], findings: [] }
        : input['llm.system_prompt'] === ACTED_ON_WORDS_INSTRUCTION ? { keep: [], open: [] }
          : { response: 'The email did not go out.', events: [], tool_calls: [] } }),
    });
    expect(result.assistant_content).toBe('“Send a composed email” ended with an error, so it may not have gone through: SMTP submission failed. '
      + 'Check the account and "provider" response. Check before you ask for it again.\n\nThe email did not go out.');
  });

  // 2026-12-25 — the mail server switched off on a real server: "… may not have gone through: … so nothing was sent. Check before …".
  const step = (id: string, type: string, code?: string) => ({ id, type, skipped: false, duration_ms: 1,
    error: code === undefined ? null : { code, message: 'The outgoing mail server could not be reached, so this email was not sent.' } });
  it('an email that certainly did not go out is said so, and nobody is sent to check', () => {
    const why = 'The outgoing mail server could not be reached, so this email was not sent.';
    const title = 'Send a composed email';
    for (const code of ['MAIL_SEND_NETWORK_FAILED', 'MAIL_SEND_AUTH_FAILED', 'MAIL_SEND_RECIPIENT_INVALID', 'MAIL_SEND_MESSAGE_REFUSED'] as const) {
      const run = { success: false, steps: [step('words', 'transform'), step('send', 'ingredient', code)] };
      // The run's own result, and its text as an approved run hands it back.
      expect([emailNotSent(run), emailNotSent(JSON.stringify(run))]).toEqual(['alone', 'alone']);
    }
    expect(unconfirmedActionNotice([{ title, why, not_sent: 'alone' }])).toBe(`“${title}” ended with an error: ${why}`);
    expect(unconfirmedActionNotice([{ title, why, not_sent: 'alone', ran_too: true }])).toBe(`One try of “${title}” ended with an error: ${why}`);
    expect(unconfirmedActionNotice([{ title, why, not_sent: 'alone' }, { title: 'Weekly note', why, not_sent: 'alone' }]))
      .toBe(`These ended with an error:\n- “${title}”: ${why}\n- “Weekly note”: ${why}`);
  });

  it('⛔ what ran before that email may have acted, and any other error leaves it open', () => {
    const why = 'The outgoing mail server could not be reached, so this email was not sent.';
    const wrote = { success: false, steps: [step('save', 'ingredient'), step('send', 'ingredient', 'MAIL_SEND_NETWORK_FAILED')] };
    expect(emailNotSent(wrote)).toBe('after_other_steps');
    expect(unconfirmedActionNotice([{ title: 'Weekly note', why, not_sent: 'after_other_steps' }]))
      .toBe(`“Weekly note” ended with an error: ${why} Check what it had done before that, before you ask for it again.`);
    // Not a proof: no answer from the mail server, a copy that failed after the email went, another step's error beside it.
    for (const code of ['ACTION_DELIVERY_UNCERTAIN', 'MAIL_SEND_APPEND_FAILED', 'MAIL_SEND_CLAIM_UNRESOLVED', 'NETWORK_ERROR']) {
      expect(emailNotSent({ steps: [step('send', 'ingredient', code)] })).toBeUndefined();
    }
    expect(emailNotSent({ steps: [step('post', 'ingredient', 'NETWORK_ERROR'), step('send', 'ingredient', 'MAIL_SEND_NETWORK_FAILED')] })).toBeUndefined();
    for (const nothing of [undefined, null, {}, { steps: [] }, { steps: 'send' }, 'The mail server refused it.', JSON.stringify(wrote).slice(0, 90)]) {
      expect(emailNotSent(nothing)).toBeUndefined();
    }
    // One certain and one not: the careful line, for both.
    expect(unconfirmedActionNotice([{ title: 'A', why, not_sent: 'alone' }, { title: 'B' }])).toContain('so they may not have gone through. Check before');
  });

  it('a result cut before its error, or with none, gives no reason; an error\'s own words stay as they are', () => {
    const text = JSON.stringify(mailRefused);
    for (const cut of [text.slice(0, 60), text.slice(0, text.indexOf('SMTP') + 9), '{"success":false}', '{']) expect(failedActionWhy(errorWordsIn(cut))).toBeUndefined();
    expect(errorWordsIn('The calendar is read only.')).toBe('The calendar is read only.');
    // A message that stands before the error (what the run was asked) is not the error's.
    expect(errorWordsIn('{"message":"Hello","errors":[{"code":"X","message":"The door is closed."}]}')).toBe('The door is closed.');
  });

  it('names the recipe that ran by its name, a tool by what it does, and nothing by an address', () => {
    const name = (ref: string) => ref === 'recued-core/move-a-visit' || ref === 'move-a-visit' ? 'Move a visit' : undefined;
    expect(calledActionTitle(name, { tool_name: 'recipe.run', tier: 1, args: { recipe_id: 'move-a-visit' } })).toBe('Move a visit');
    expect(calledActionTitle(name, { tool_name: 'recued-core/move-a-visit', tier: 2, args: {} })).toBe('Move a visit');
    expect(calledActionTitle(name, { tool_name: 'recipe.schedule', tier: 1, args: { recipe_id: 'move-a-visit' } })).toBe('Schedule a recipe');
    expect(calledActionTitle(name, { tool_name: 'calendar.update', tier: 1, args: {} })).toBe('Change a calendar event');
    expect(calledActionTitle(name, { tool_name: 'acme.orders.refund.create', tier: 1, args: {} })).toBeUndefined();
  });
});
