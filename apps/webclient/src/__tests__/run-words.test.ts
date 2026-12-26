/** 2026-12-25 — the page of a run looked at before it starts, in a person's words. It read "Execution: prepared", "Owner
 *  decision: approve", "Applies to: next trigger" and "preapproval stale". */
import { describe, expect, it } from 'vitest';
import { parsePreapprovalActivation, PREAPPROVAL_NEXT_RUN_ONLY, preapprovalRunComesAnyway, preapprovalUncoveredName, type PreapprovalInspection,
  type PreapprovalMemberReview } from '@recued/contracts';
import { ACTION_STATE_WORDS, DECISION_WORDS, RUN_STATE_WORDS, RUN_WHEN_WORDS, runReasonWords, runStateWords } from '../approvals/run-words.js';
import { reviewActions, reviewSelection } from '../approvals/preapproval-members.js';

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
    for (const unknown of [null, 'something-else', 'recued-core/reception-intake.intake.materialize']) {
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
