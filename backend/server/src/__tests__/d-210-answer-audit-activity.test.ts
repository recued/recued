/** D-210 — the answered-ask activity row (the server half).
 *
 *  `buildAnswerActivity` is the projection that makes pruning terminal asks
 *  safe. Its action mapping is a CLAIM about what someone agreed to, so it
 *  is tested directly rather than through the composer. */

import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS, AI_AUTOMATION_ERRAND_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_OPTIONS,
  AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_OPTIONS, AI_AUTOMATION_ORDER_ASK_KIND, AI_AUTOMATION_ORDER_ASK_OPTIONS,
  AI_AUTOMATION_RENT_ASK_KIND, AI_AUTOMATION_RENT_ASK_OPTIONS, AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS,
  BROWSER_SECRET_ALWAYS_OPTION, BROWSER_SECRET_ASK_KIND, BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_STOP_OPTION, BROWSER_TRIAL_ASK_KIND,
  BROWSER_TRIAL_DO_OPTION, BROWSER_TRIAL_STOP_OPTION, LASTING_ANSWER_IDS, RUN_QUESTION_ASK_KIND, UPDATE_APPROVALS_ASK_AGAIN,
  UPDATE_APPROVALS_ASK_KIND, UPDATE_APPROVALS_KEEP, runQuestionOptions,
} from '@recued/contracts';
import { RESERVE_ACTIONS } from '@recued/storage';
import type { AnswerAuditRecord } from '@recued/notification';

import { AI_AUTOMATION_LEAD_ASK_KIND, AI_AUTOMATION_LEAD_OPTIONS } from '../ai-automation/lead.js';
import { buildAnswerActivity } from '../composition/bin/wire-notification-block.js';
import { MISSED_RUNS_ASK_KIND } from '../missed-run-ask.js';
import { PEER_ADMISSION_ACCEPT_OPTION, PEER_ADMISSION_DECLINE_OPTION, PEER_ADMISSION_HANDLER_KIND } from '../peer-admission-ask.js';
import { PEER_ASK_HANDLER_KIND } from '../peer-ask-receiver.js';
import { GOAL_QUESTION_ASK_KIND, GOAL_QUOTA_ASK_KIND } from '../serve/compose-goals.js';
import { CONTAINER_PICK_HANDLER_KIND } from '../work-entity-container-pick.js';
import { CREATE_PLAN_APPROVE_OPTION, CREATE_PLAN_CANCEL_OPTION, CREATE_PLAN_HANDLER_KIND } from '../work-entity-create-plan.js';

const NOW = 1_700_000_000_000;

const record = (over: Partial<AnswerAuditRecord> = {}): AnswerAuditRecord => ({
  ask_id: 'ask-1',
  handler_kind: 'gateway.preflight',
  option: 'approve',
  option_label: 'Approve',
  title: 'Approve scheduling.materialize',
  answered_at: NOW,
  answered_via: 'slack',
  ...over,
});

describe('D-210 — buildAnswerActivity', () => {
  it('carries the decision facts a pruned ask row would otherwise take with it', () => {
    const entry = buildAnswerActivity(record());
    expect(entry.action).toBe('approval_allow');
    expect(entry.target).toBe('ask-1');
    expect(entry.timestamp).toBe(NOW);
    // The channel is the fact nothing downstream can recover — `dispatchAnswer`
    // strips it before the handler runs (I-10).
    expect(entry.detail).toContain('via slack');
    // And STRUCTURED beside the prose (2026-08-20): channel-per-person
    // attribution must be queryable, not parseable out of `detail`.
    expect(entry.answered_via).toBe('slack');
    expect(entry.detail).toContain('Approve scheduling.materialize');
    // Both the label the user read and the raw id they submitted.
    expect(entry.detail).toContain("'Approve'");
    expect(entry.detail).toContain('(approve)');
  });

  it('maps approve and allow_session to allow, deny to deny', () => {
    expect(buildAnswerActivity(record({ option: 'approve' })).action).toBe('approval_allow');
    expect(buildAnswerActivity(record({ option: 'allow_session' })).action).toBe(
      'approval_allow',
    );
    expect(buildAnswerActivity(record({ option: 'deny' })).action).toBe('approval_deny');
  });

  it('D-335 slice F — "Allow on <site> for this session" and "Always allow on <site>" are consent', () => {
    // D-341 slice A — and the switch an ask from the owner's chat turns on.
    for (const option of ['allow_site_session', 'allow_site_always', 'allow_request']) {
      const entry = buildAnswerActivity(record({ option, option_label: 'Always allow on github.com' }));
      expect(entry.action, option).toBe('approval_allow');
      expect(entry.detail).toContain(`(${option})`);
    }
  });

  it('D-341 slice B2 — "Always allow for this webhook / schedule / trigger" is consent', () => {
    const entry = buildAnswerActivity(record({ option: 'allow_trigger', option_label: 'Always allow for this webhook' }));
    expect(entry.action).toBe('approval_allow');
    expect(entry.detail).toContain('(allow_trigger)');
  });

  it('D-409 ruling 16 — "Always allow (30 days / 100 uses)", a learned rule, is consent', () => {
    // It was missing from the map, so the owner's yes was kept as a denial (found 2026-12-08).
    const entry = buildAnswerActivity(record({ option: 'allow_learned', option_label: 'Always allow (30 days / 100 uses)' }));
    expect(entry.action).toBe('approval_allow');
    expect(entry.detail).toContain('(allow_learned)');
  });

  it('D-430 — the three answers that let more uploads go are consent', () => {
    for (const option of ['allow_upload_job', 'allow_upload_folder', 'allow_upload_any']) {
      expect(buildAnswerActivity(record({ option })).action, option).toBe('approval_allow');
    }
  });

  it('D-410 slice 10, part 3 — a held batch\'s Release is consent and its Hold a hold; on any other ask they are a '
    + 'pack\'s strings', () => {
    const held = { handler_kind: 'gateway.preflight.gathered', handler_payload: { held_batch: true, members: [] } };
    expect(buildAnswerActivity(record({ ...held, option: 'release', option_label: 'Release' })).action).toBe('approval_allow');
    expect(buildAnswerActivity(record({ ...held, option: 'hold', option_label: 'Hold' })).action).toBe('approval_hold');
    // A round's own gathered approval, a call's own and a pack's ask: an answer they never offer, kept as any unknown.
    const others = [
      { handler_kind: 'gateway.preflight.gathered', handler_payload: { members: [] } },
      { handler_kind: 'gateway.preflight', handler_payload: { held_batch: true } },
      { handler_kind: 'schedule.missed_runs' },
    ];
    for (const ask of others) {
      for (const option of ['release', 'hold']) {
        expect(buildAnswerActivity(record({ ...ask, option })).action, `${ask.handler_kind} ${option}`).toBe('approval_deny');
      }
    }
  });

  it('every answer that allows more than once is consent, a new one too: from the list every surface asks a second time by', () => {
    for (const option of LASTING_ANSWER_IDS) expect(buildAnswerActivity(record({ option })).action, option).toBe('approval_allow');
  });

  // Until 2026-12-26 "Send it" and "Yes, this time" were kept as "Approval denied".
  it.each<[string, string, ReadonlyArray<{ id: string }>, readonly string[]]>([
    ['a run', RUN_QUESTION_ASK_KIND, runQuestionOptions(true), ['run_once', 'run_always', 'run_each_step']],
    ['a code from an email', BROWSER_SECRET_ASK_KIND, [{ id: BROWSER_SECRET_OFFER_OPTION }, { id: BROWSER_SECRET_ALWAYS_OPTION },
      { id: BROWSER_SECRET_STOP_OPTION }], [BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_ALWAYS_OPTION]],
    ['a step on a page', BROWSER_TRIAL_ASK_KIND, [{ id: BROWSER_TRIAL_DO_OPTION }, { id: BROWSER_TRIAL_STOP_OPTION }], [BROWSER_TRIAL_DO_OPTION]],
    ['what may go on after an update', UPDATE_APPROVALS_ASK_KIND, [{ id: UPDATE_APPROVALS_KEEP }, { id: UPDATE_APPROVALS_ASK_AGAIN }], ['keep']],
    ['a rent reminder', AI_AUTOMATION_RENT_ASK_KIND, AI_AUTOMATION_RENT_ASK_OPTIONS, ['yes']],
    ['an invoice reminder', AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_OPTIONS, ['yes']],
    ['an order\'s document', AI_AUTOMATION_ORDER_ASK_KIND, Object.values(AI_AUTOMATION_ORDER_ASK_OPTIONS).flat(), ['yes']],
    ['a contractor', AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, [...AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS, ...AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS], ['yes']],
    ['a lead', AI_AUTOMATION_LEAD_ASK_KIND, AI_AUTOMATION_LEAD_OPTIONS, ['create_lead']],
    ['a message about to go', AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, AI_AUTOMATION_NOTIFY_FIRST_OPTIONS, []],
    ['missed runs', MISSED_RUNS_ASK_KIND, [{ id: 'run' }, { id: 'skip' }], ['run']],
    ['somebody new', PEER_ADMISSION_HANDLER_KIND, [PEER_ADMISSION_ACCEPT_OPTION, PEER_ADMISSION_DECLINE_OPTION], ['accept']],
    ['a plan to create', CREATE_PLAN_HANDLER_KIND, [CREATE_PLAN_APPROVE_OPTION, CREATE_PLAN_CANCEL_OPTION], ['approve']],
    ['a goal\'s turns for today', GOAL_QUOTA_ASK_KIND, [{ id: 'yes' }, { id: 'no' }], ['yes']],
  ])('%s: its yes is kept as a yes and its other answers as a no', (_ask, handler_kind, options, yes) => {
    for (const { id: option } of options) {
      expect(buildAnswerActivity(record({ handler_kind, option })).action, option).toBe(yes.includes(option) ? 'approval_allow' : 'approval_deny');
    }
    expect(yes.every((id) => options.some((option) => option.id === id))).toBe(true);
  });

  it('an answer to a question is neither, and a pack\'s own words are never read as a yes', () => {
    for (const [handler_kind, option] of [[GOAL_QUESTION_ASK_KIND, 'yes'], [GOAL_QUESTION_ASK_KIND, 'answer'], ['gateway.in_doubt', 'sent'],
      [AI_AUTOMATION_ERRAND_ASK_KIND, 'paid'], [AI_AUTOMATION_ERRAND_ASK_KIND, 'keep'], [CONTAINER_PICK_HANDLER_KIND, 'list-7'],
      [PEER_ASK_HANDLER_KIND, 'tuesday'], ['acme.survey', 'yes'], ['constructor', 'yes']] as const) {
      expect(buildAnswerActivity(record({ handler_kind, option })).action, `${handler_kind} ${option}`).toBe('question_answer');
    }
    // "Approve" and "Deny" say what they are on any ask.
    expect(buildAnswerActivity(record({ handler_kind: 'acme.survey', option: 'approve' })).action).toBe('approval_allow');
    expect(buildAnswerActivity(record({ handler_kind: 'acme.survey', option: 'deny' })).action).toBe('approval_deny');
    expect(RESERVE_ACTIONS.has('question_answer')).toBe(true);
  });

  it('records an UNKNOWN answer to a held call as a denial, never as consent', () => {
    // The block audits every ask kind, not just `gateway.preflight`, and a
    // non-preflight ask's options are arbitrary pack strings. Reading an
    // unrecognised option as `approval_allow` would record consent the user
    // never expressed; `approval_deny` is the safe direction for a record of
    // what someone agreed to. The raw option still rides the detail, so a
    // human reader is never misled into seeing a plain refusal.
    const entry = buildAnswerActivity(record({ option: 'reschedule', option_label: 'Pick another time' }));
    expect(entry.action).toBe('approval_deny');
    expect(entry.detail).toContain('(reschedule)');
    expect(entry.detail).toContain("'Pick another time'");
  });

  it('falls back to the handler kind when the ask carried no title', () => {
    const { title: _drop, ...noTitle } = record();
    expect(buildAnswerActivity(noTitle as AnswerAuditRecord).detail).toContain(
      'gateway.preflight',
    );
  });

  it('derives a per-ask activity_id so a replay cannot double-write', () => {
    expect(buildAnswerActivity(record()).activity_id).toBe(
      `notification.answered-${NOW}-ask-1`,
    );
  });

  it('🔑 both actions are RESERVE-CLASS — else the prune is lossy after all', () => {
    // This row is now the ONLY durable record of the decision: the terminal
    // `PendingAsk` is pruned, and the run anchor's `ask_id` back-pointer is
    // overwritten when the answer resumes the run (`append` is
    // `set(run_id, …)`). An evictable record would mean the prune destroyed
    // the decision after all, just later and more quietly.
    expect(RESERVE_ACTIONS.has('approval_allow')).toBe(true);
    expect(RESERVE_ACTIONS.has('approval_deny')).toBe(true);
  });

  it('D-410 slice 10, part 3 — a held batch\'s Hold is reserve-class too: why each of its calls waits on its own', () => {
    expect(RESERVE_ACTIONS.has('approval_hold')).toBe(true);
  });
});

describe('FN-2 — the decision is joinable to what it decided about', () => {
  // The defect this pins: `target` is the `ask_id`, and `AskStore.pruneHandled`
  // deletes that row once the ask goes terminal, while the run anchor's
  // back-pointer is overwritten on resume. Reserve-class kept the DECISION and
  // nothing kept what it was ABOUT.
  const preflightPayload = {
    checkpoint_id: 'cp-9',
    run_id: 'run-42',
    recipe_id: 'recued-core.book-appointment',
    gated_step_id: 'send_confirmation',
    tool_slug: 'mail-send',
    risk_tier: 'write',
  };

  it('lifts run / recipe / step / operation off a recipe-bound preflight hold', () => {
    const entry = buildAnswerActivity(record({ handler_payload: preflightPayload }));
    expect(entry.run_id).toBe('run-42');
    expect(entry.recipe_id).toBe('recued-core.book-appointment');
    expect(entry.step_id).toBe('send_confirmation');
    expect(entry.operation_id).toBe('mail-send');
    // ⛔ The pre-existing contract is untouched — `target` still names the ask.
    // Repointing it at the run would have silently broken every existing reader.
    expect(entry.target).toBe('ask-1');
    expect(entry.action).toBe('approval_allow');
  });

  it('uses raw_op_id for a recipe-LESS raw-op door hold', () => {
    // D-182 §8: a raw-op hold has no recipe and no step. The checkpoint guard
    // enforces the partition, so the absent fields are absent — not guessed.
    const entry = buildAnswerActivity(record({
      handler_payload: { run_id: 'run-7', checkpoint_id: 'cp-1', raw_op_id: 'core.mail.send' },
    }));
    expect(entry.run_id).toBe('run-7');
    expect(entry.operation_id).toBe('core.mail.send');
    expect(entry.recipe_id).toBeUndefined();
    expect(entry.step_id).toBeUndefined();
  });

  it('⛔ never writes a non-string into a join key, and a pack ask stays clean', () => {
    // `handler_payload` is `Record<string, unknown>` by contract and any pack
    // may register any ask kind. A wrong join key in a reserve-class ledger is
    // worse than an absent one, so a non-string is ignored rather than coerced.
    const entry = buildAnswerActivity(record({
      handler_kind: 'somepack.confirm',
      handler_payload: { run_id: 42, recipe_id: '', tool_slug: null, other: 'x' },
    }));
    expect(entry.run_id).toBeUndefined();
    expect(entry.recipe_id).toBeUndefined();
    expect(entry.operation_id).toBeUndefined();
  });

  it('🔑 an ask with NO payload yields exactly the pre-FN-2 entry', () => {
    // The control. Without it the assertions above could pass while the
    // ordinary path silently changed shape.
    const before = buildAnswerActivity(record());
    expect(before.run_id).toBeUndefined();
    expect(before.recipe_id).toBeUndefined();
    expect(before.step_id).toBeUndefined();
    expect(before.operation_id).toBeUndefined();
    expect(Object.keys(before).sort()).toEqual(
      // `answered_via` joined the base shape 2026-08-20 (structured channel
      // attribution); it comes from the record itself, not the payload, so it
      // is present even when the FN-2 join keys are absent.
      ['action', 'activity_id', 'answered_via', 'detail', 'target', 'timestamp'].sort(),
    );
  });
});
