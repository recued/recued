/** D-410 part 5d, step 3a — a run on its case's decision (§7.6: decided once, at the case). The host starts D-200's
 *  run with the decision on its source; each of the run's writes that belongs to it goes through the gate on it, the
 *  cell, the op's own terms, rehearsal and limits answered once at the case. A pause, a case the owner holds, the
 *  owner's own "ask every time", a review, the pack's own "ask every time" and a standing tripwire still stand. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_ORDER_DELIVER, AI_AUTOMATION_ORDER_GENERATE, aiAutomationOrderDeliveryReconciliationId, aiAutomationRunDecisionCovers,
  aiAutomationRunDecisionOf, gridAdmission, type AdmissionDecision, type AiAutomationGrid, type AiAutomationRunDecision,
  type ExecutionSource,
} from '../index.js';

const KEY = 'ord:brief:sub_1';
const REF = `file:${'a'.repeat(32)}`;
const RECON = aiAutomationOrderDeliveryReconciliationId(' sub_1 ');
const GENERATE: AiAutomationRunDecision = { action: AI_AUTOMATION_ORDER_GENERATE, order_key: KEY };
const DELIVER: AiAutomationRunDecision = {
  action: AI_AUTOMATION_ORDER_DELIVER, order_key: KEY, to: 'Hannah@Mailbox.example', artifact_ref: REF, reconciliation_id: RECON,
};
const source = (decided?: unknown, grid: AiAutomationGrid = { preset: 'balanced' }, auto_on = true): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'generate-paid-document',
  ai_automation: { automation_id: 'dsh_docs', case_id: 'case_1', incident_rank: 'routine', grid, ...(auto_on ? { auto_on } : {}),
    ...(decided !== undefined ? { decided } : {}) },
} as ExecutionSource);
const ASK: AdmissionDecision = { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } };
const admit = (src: ExecutionSource, op: string, args: Record<string, unknown>, extra: Partial<Parameters<typeof gridAdmission>[0]> = {}) =>
  gridAdmission({ source: src, op, risk: 'write', args, base: ASK, ...extra });

describe('D-410 part 5d, step 3a — the decision a run carries', () => {
  it('reads a decision the host set, and none that is not one', () => {
    expect(RECON).toBe('ord:paid-doc:sub_1:delivery');
    expect(aiAutomationRunDecisionOf(source(GENERATE))).toEqual(GENERATE);
    expect(aiAutomationRunDecisionOf(source({ ...DELIVER, to: ' Hannah@Mailbox.example ' }))).toEqual(DELIVER);
    for (const decided of [undefined, 'generate', { action: 'paid_document.refund', order_key: KEY }, { action: AI_AUTOMATION_ORDER_GENERATE, order_key: 'x' },
      { ...DELIVER, to: ' ' }, { ...DELIVER, artifact_ref: undefined }, { ...DELIVER, reconciliation_id: 7 }]) {
      expect(aiAutomationRunDecisionOf(source(decided)), JSON.stringify(decided)).toBeUndefined();
    }
    // A source outside every automation carries none, whatever it holds.
    expect(aiAutomationRunDecisionOf({ channel: 'user', actor: 'user_self', ai_automation: { decided: GENERATE } } as unknown as ExecutionSource)).toBeUndefined();
  });

  it('making the document covers the order\'s move to fulfilling, its artifact, and its files; nothing else', () => {
    for (const op of ['seller-order-transition', 'core.seller.order.transition']) {
      expect(aiAutomationRunDecisionCovers(GENERATE, op, { order_key: KEY, next_phase: 'fulfilling', expected_revision: 3 }), op).toBe(true);
      expect(aiAutomationRunDecisionCovers(GENERATE, op, { order_key: KEY, next_phase: 'complete' }), op).toBe(false);
      expect(aiAutomationRunDecisionCovers(GENERATE, op, { order_key: 'ord:brief:sub_2', next_phase: 'fulfilling' }), op).toBe(false);
    }
    expect(aiAutomationRunDecisionCovers(GENERATE, 'seller-order-attach-artifact', { order_key: KEY })).toBe(true);
    expect(aiAutomationRunDecisionCovers(GENERATE, 'core.seller.order.attach-artifact', { order_key: 'ord:brief:sub_2' })).toBe(false);
    for (const op of ['file-render-markdown-template', 'recued-core/pandoc.document.markdown_to_pdf', 'document.markdown_to_pdf',
      'recued-core.docling.document.to_markdown', 'recued-core/docling.document.to_markdown']) {
      expect(aiAutomationRunDecisionCovers(GENERATE, op, {}), op).toBe(true);
    }
    for (const op of ['mail-send', 'mail-sent-reconcile', 'seller-order-confirm-payment', 'recued-core/pandoc-pack.document.render']) {
      expect(aiAutomationRunDecisionCovers(GENERATE, op, { order_key: KEY, reconciliation_id: RECON }), op).toBe(false);
    }
  });

  it('sending it covers its own moves, the one send of that file to that address alone, and its reconciling', () => {
    const send = { to: ['hannah@mailbox.example'], attachments: [REF], reconciliation_id: RECON, subject: 'Your brief', body: 'Attached.' };
    for (const phase of ['approved', 'delivering', 'complete']) {
      expect(aiAutomationRunDecisionCovers(DELIVER, 'seller-order-transition', { order_key: KEY, next_phase: phase }), phase).toBe(true);
    }
    expect(aiAutomationRunDecisionCovers(DELIVER, 'seller-order-transition', { order_key: KEY, next_phase: 'fulfilling' })).toBe(false);
    expect(aiAutomationRunDecisionCovers(DELIVER, 'mail-send', send)).toBe(true);
    expect(aiAutomationRunDecisionCovers(DELIVER, 'core.mail.send', { ...send, to: 'hannah@mailbox.example' })).toBe(true);
    for (const changed of [{ to: ['someone@else.example'] }, { to: ['hannah@mailbox.example', 'x@y.example'] }, { cc: ['x@y.example'] },
      { bcc: 'x@y.example' }, { attachments: [`file:${'b'.repeat(32)}`] }, { attachments: [REF, REF] }, { attachments: [] },
      { reconciliation_id: 'ord:paid-doc:sub_2:delivery' }]) {
      expect(aiAutomationRunDecisionCovers(DELIVER, 'mail-send', { ...send, ...changed }), JSON.stringify(changed)).toBe(false);
    }
    expect(aiAutomationRunDecisionCovers(DELIVER, 'mail-sent-reconcile', { reconciliation_id: RECON })).toBe(true);
    expect(aiAutomationRunDecisionCovers(DELIVER, 'mail-sent-reconcile', { reconciliation_id: 'ord:paid-doc:sub_2:delivery' })).toBe(false);
    expect(aiAutomationRunDecisionCovers(DELIVER, 'file-render-markdown-template', {})).toBe(false);
  });
});

describe('D-410 part 5d, step 3a — the gate, on a run\'s decision', () => {
  const MOVE = { order_key: KEY, next_phase: 'fulfilling', expected_revision: 3 };
  it('a covered write goes, where its own terms, its cell or rehearsal would ask, and says it was decided at its case', () => {
    // Without the decision the order's move declares no terms: it would ask every time.
    expect(admit(source(), 'seller-order-transition', MOVE)?.verdict).toBe('ask');
    const decided = admit(source(GENERATE), 'seller-order-transition', MOVE);
    expect(decided?.verdict).toBe('admit');
    expect(decided?.grid?.pieces.at(-1)).toBe('decided at its case: paid_document.generate');
    // In rehearsal, and where its own cell does not allow it: the case's decision answered both.
    expect(admit(source(GENERATE, { preset: 'balanced' }, false), 'seller-order-transition', MOVE)?.verdict).toBe('admit');
    const shut: AiAutomationGrid = { preset: 'custom', cells: { routine: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
      normal: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'], important: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
      critical: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'] } };
    expect(admit(source(GENERATE, shut), 'seller-order-transition', MOVE)?.verdict).toBe('admit');
    // A write it does not cover is decided as any is.
    expect(admit(source(GENERATE), 'seller-order-transition', { ...MOVE, order_key: 'ord:brief:sub_2' })?.verdict).toBe('ask');
  });

  it('a pause, a case the owner holds, their own "ask every time", a review, the pack\'s own and a tripwire still stand', () => {
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { paused: 'Pause AI is on' })?.verdict).toBe('deny');
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { held: 'you took the case over' })?.verdict).toBe('deny');
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { ownerAlwaysAsks: 'Always ask, set for this op' })?.verdict).toBe('ask');
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE,
      { base: { ...ASK, authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'review_customer_payment' } } })?.verdict).toBe('ask');
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { authorAlways: true })?.verdict).toBe('ask');
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { tripwire: { saw: ['money'], stands: true } as never })?.verdict).toBe('ask');
    // And a refusal the gate itself found.
    const fenced: AdmissionDecision = { verdict: 'deny', code: 'server_paused', detail: 'paused', risk_tier: 'write' } as AdmissionDecision;
    expect(admit(source(GENERATE), 'seller-order-transition', MOVE, { base: fenced })).toBe(fenced);
  });
});
