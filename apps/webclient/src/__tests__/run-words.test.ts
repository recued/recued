/** 2026-12-25 — the page of a run looked at before it starts, in a person's words. It read "Execution: prepared", "Owner
 *  decision: approve", "Applies to: next trigger" and "preapproval stale". */
import { describe, expect, it } from 'vitest';
import { parsePreapprovalActivation, PREAPPROVAL_NEXT_RUN_ONLY, preapprovalReasonWords, preapprovalRunComesAnyway, preapprovalUncoveredName, type PreapprovalInspection,
  type PreapprovalMemberReview } from '@recued/contracts';
import { ACTION_STATE_WORDS, automationLeftOff, DECISION_WORDS, RUN_STATE_WORDS, RUN_WHEN_WORDS, runReasonWords as wordsOfRun, runStateWords } from '../approvals/run-words.js';
import { reviewActions, reviewSelection } from '../approvals/preapproval-members.js';
import { parseShellRoute } from '../shell/route.js';

/** Of a run that never began: of a schedule's next one, or of one asked for once. */
const runReasonWords = (status_reason: string, comes = false) =>
  wordsOfRun({ execution_status: 'invalidated', decision: null, status_reason }, comes ? 'next_schedule' : 'one_shot');

/** The server's words for itself, which no person is to meet. */
const ENGINE = /_|\b(execution|preapproval|dispatch\w*|invalidated|in doubt|prepared|provider|lineage|checkpoint|operation|occurrence)\b/iu;

describe('a run looked at before it starts', () => {
  it('stands in words, whatever its state, its actions\' states, the answer and which run it is for', () => {
    const said = [RUN_STATE_WORDS, ACTION_STATE_WORDS, DECISION_WORDS, RUN_WHEN_WORDS].flatMap(words => Object.values(words));
    expect(said.filter(words => ENGINE.test(words))).toEqual([]);
    // Every kind of run the server takes has its words but the owner's own email, whose page names no run.
    for (const kind of ['one_shot', 'next_schedule', 'next_auto_run', 'next_trigger'] as const) expect(RUN_WHEN_WORDS[kind]).toMatch(/^[A-Z]/u);
    expect(() => parsePreapprovalActivation({ kind: 'next_week' })).toThrow();
  });

  it('needs checking until somebody has checked it', () => {
    const run = (reconciled_outcome: 'succeeded' | null) => ({ execution_status: 'in_doubt', coverage: 'complete',
      members: [{ status: 'in_doubt', reconciled_outcome }] }) as unknown as PreapprovalInspection;
    expect(runStateWords(run(null))).toBe('Needs checking');
    expect(runStateWords(run('succeeded'))).toBe('Checked');
  });

  // 2027-01-01 — nobody could turn such an automation on again, and nothing said that it was off.
  it.each([
    [{ kind: 'next_schedule', schedule_id: 'sch/1', expected_revision: 1 }, ['schedules', 'sch/1']],
    [{ kind: 'next_trigger', trigger_id: 'trg 2', expected_revision: 1 }, ['triggers', 'trg 2']],
    [{ kind: 'next_auto_run', recipe_id: 'r', publisher_id: 'p', dish_id: 'dsh_3', expected_revision: 1 }, ['auto-run', 'dsh_3']],
  ] as const)('leads to the automation that is off because nobody can tell how its run ended, and only to one that is (%o)', (activation, segments) => {
    const off = automationLeftOff({ automation_left_off: true }, activation)!;
    expect(off.text).toBe('Recued turned its automation off. Turn it on again when you have checked.');
    expect(parseShellRoute(off.href)).toMatchObject({ surface: 'automation', segments });
    expect(automationLeftOff({}, activation)).toBeUndefined();
    expect(automationLeftOff({ automation_left_off: true }, { kind: 'one_shot', run_at: 1, time_zone: 'UTC' })).toBeUndefined();
  });

  // 2026-12-25 — "Decline" and "Cancel action" stood side by side and did the same. After a no the page said "Cancelled. It
  // was stopped before it was done.", and of an automation's next run nothing said that it comes all the same.
  it('a no reads as a no, and of an automation\'s next run it says that the run still comes', () => {
    const run = (decision: 'deny' | 'cancel' | null) => ({ execution_status: 'cancelled', coverage: 'complete', members: [],
      decision: decision && { decision } }) as unknown as PreapprovalInspection;
    expect([run('deny'), run('cancel'), run(null)].map(runStateWords)).toEqual(['Declined', 'Cancelled', 'Cancelled']);
    // A run whose changes were made together is not "Cancelled" to anybody.
    expect(runStateWords({ ...run(null), status_reason: 'applied_as_atomic_change_set' })).toBe('Made together');
    const COMES = 'The run itself comes as usual, and asks you then if it has to.';
    for (const code of ['denied', 'cancelled']) {
      expect(runReasonWords(code)).toEqual({ text: 'Nothing was done.' });
      expect(runReasonWords(code, true)).toEqual({ text: COMES });
    }
    for (const code of ['preapproval_expired', 'preapproval_stale', 'preapproval_authority_changed']) {
      expect(runReasonWords(code).text).toMatch(/^[A-Z][^.]+, so it did not run\.$/u);
      expect(runReasonWords(code, true).text).toMatch(new RegExp(`^[A-Z][^.]+\\. ${COMES}$`, 'u'));
      expect(runReasonWords(code, true).text).not.toContain('did not run');
    }
    // What stopped one that had its yes reads the same for any run.
    expect(runReasonWords('member_failed', true)).toEqual(runReasonWords('member_failed'));
    expect((['one_shot', 'mail_undo_send', 'next_schedule', 'next_auto_run', 'next_trigger'] as const).filter(preapprovalRunComesAnyway))
      .toEqual(['next_schedule', 'next_auto_run', 'next_trigger']);
    expect(PREAPPROVAL_NEXT_RUN_ONLY).toContain('If you decline, the next run still comes');
  });

  // 2026-12-31 — "It was taken back before it ran", of a run half done whose time had run out.
  it('of one stopped on its way it does not say that it did not run', () => {
    const on_its_way = (status_reason: string, decision: 'approve' | null = 'approve') =>
      wordsOfRun({ execution_status: 'partial', decision: decision && { decision }, status_reason } as Parameters<typeof wordsOfRun>[0], 'next_schedule').text;
    expect(on_its_way('preapproval_expired')).toBe('Its time ran out before it was done.');
    expect(on_its_way('preapproval_cancelled')).toBe('It was taken back before it was done.');
    expect(on_its_way('preapproval_stale')).toBe('Something it depends on changed after it was shown, so it was stopped there.');
    expect(preapprovalReasonWords('preapproval_expired').text).toBe('Its time passed, so it did not run.');
    // Its time ran out while it waited for a further answer: its status alone does not tell that it had started.
    const waited = (begun?: true) => wordsOfRun({ execution_status: 'expired', decision: { decision: 'approve' }, status_reason: 'preapproval_expired',
      ...(begun ? { begun } : {}) } as Parameters<typeof wordsOfRun>[0], 'next_schedule').text;
    expect([waited(true), waited()]).toEqual(['Its time ran out before it was done.', 'Its time passed, so it did not run.']);
  });

  it('says why it stopped in a sentence, and keeps a word nobody can read apart', () => {
    for (const code of ['preapproval_expired', 'preapproval_stale', 'member_failed', 'mail_recipient_paused', 'schedule_mailbox_sync_skipped',
      'schedule_occurrence_changed', 'automation_deal_paused', 'restored_lineage', 'local_mutation_recovered', 'applied_as_atomic_change_set']) {
      const { text, code: folded } = runReasonWords(code);
      expect(text).not.toMatch(ENGINE);
      expect(folded).toBeUndefined();
    }
    expect(runReasonWords('some_new_code')).toEqual({ text: 'It was stopped before it was done.', code: 'some_new_code' });
    expect(runReasonWords('The mailbox was removed.')).toEqual({ text: 'The mailbox was removed.' });
  });

  it('names what the yes does not cover, and folds the reason written for the AI that prepared it', () => {
    expect(preapprovalUncoveredName('core.mail.send')).toBe('Send an email');
    expect(preapprovalUncoveredName('recued-core/hubspot.deal.update')).toBe('Update deal · HubSpot');
    expect(preapprovalUncoveredName('recued-core/reception-intake.intake.materialize')).toBe('Intake materialize · Reception Intake');
    for (const unknown of [null, 'something-else']) {
      expect(preapprovalUncoveredName(unknown)).toBe('An action Recued cannot name in advance');
    }
    class Part {
      children: Part[] = []; dataset: Record<string, string> = {}; className = ''; private own = '';
      constructor(readonly tag: string) {}
      set textContent(value: string) { this.own = value; }
      append(...items: Part[]): void { this.children.push(...items); }
      setAttribute(): void { /* not read here */ }
      get childElementCount(): number { return this.children.length; }
      said(open: boolean): string { return open && this.tag === 'details' ? '' : [this.own, ...this.children.map(child => child.said(open))].filter(Boolean).join(' '); }
    }
    const reason = 'The loop inventory depends on a future value. Supply the list in the proposal config.';
    const outside = { member_id: 'm', parent_member_id: null, required_child_ids: [], invocation_path: [], op_id: 'core.calendar.create', family: 'kernel',
      risk: 'write', label: 'Add a visit', detail: '', arguments: {}, output: {}, connection_id: null, account_id: null, resources: [],
      conditional: false, eligible: false, reason } as unknown as PreapprovalMemberReview;
    const review = { members: [outside], selected_member_ids: [], activation: { kind: 'next_auto_run' } as never,
      uncovered: [{ invocation_path: [], op_id: 'recued-core/hubspot.deal.update', reason, subtree: true }] };
    const cards = reviewActions({ createElement: (tag: string) => new Part(tag) } as unknown as Document, review,
      reviewSelection(review, new Set()), { disabled: false }) as unknown as Part[];
    const [action, uncovered] = cards;
    expect(action!.said(true)).toContain('It cannot be approved in advance. If it needs your yes, it asks when its turn comes.');
    expect(uncovered!.said(true)).toBe('Not covered: Update deal · HubSpot. It cannot be approved in advance. If it needs your yes, it asks when its turn comes.');
    for (const card of cards) {
      expect(card.said(true)).not.toContain('proposal config');
      expect(card.said(false)).toContain(reason);
    }
  });
});
