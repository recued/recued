/** D-410 ruling 20 — the server's AI confirmation of one of the owner's checks (`createOwnerCheckAiConfirmer`), the model
 *  stood in: what it reads, on which models, and that every way of not answering is a no (the owner: "Ask you"). */
import { describe, expect, it, vi } from 'vitest';
import { PII_ENTITY_MARKER_KEY, type OwnerCheckAiConfirmInput } from '@recued/contracts';

import type { MailFactAiEmail } from '../mail-facts/ai-pass.js';
import { createOwnerCheckAiConfirmer, OWNER_CHECK_AI_CONFIRM_SYSTEM_PROMPT } from '../owner-check-ai-confirm.js';

const EMAIL: MailFactAiEmail = {
  from: 'ana@shop.example', to: ['pay@acme.example'], cc: [], subject: 'New bank details', date: '2026-12-05T09:00:00Z',
  body_text: 'Please pay this month\'s bill into our new account, 9876.',
};
const ASK: OwnerCheckAiConfirmInput = {
  check: { check_id: 'finance', name: 'Finance\'s approval', watch_for: 'a request to pay a new bank account' },
  action: { ingredient_id: 'acme-payouts', operation_id: 'acme.payouts.payout.create', description: 'Pay a bill.',
    args: { 'body.bill_id': 'b2', 'body.payee': 'acct_ana', 'body.amount': 10_000 } },
  record: { id: 'ap_2', payee: 'acct_ana', approved: '100.00', state: 'approved' },
  email: { slug: 'gmail', record_id: 'm1' },
};

const confirmer = (setup: { answer?: unknown; fail?: Error; paused?: boolean; byok?: boolean } = {}) => {
  const call = vi.fn(async (_input: Record<string, unknown>, _opts: { timeout_ms: number }) => {
    if (setup.fail !== undefined) throw setup.fail;
    return setup.answer ?? { confirm: true };
  });
  const confirm = createOwnerCheckAiConfirmer({
    readEmail: async (ref) => (ref.slug === 'gmail' && ref.record_id === 'm1' ? EMAIL : null),
    call, isPaused: () => setup.paused === true, byokAllowed: () => setup.byok === true, now: () => 1_000,
  });
  const packet = () => JSON.parse(String(call.mock.calls[0]![0]['llm.prompt'])) as {
    prior_tool_calls: Array<{ tool_name: string; result: Record<string, unknown> }>;
  };
  return { confirm, call, packet };
};

describe('D-410 ruling 20 — the AI\'s confirmation of a check, on the server', () => {
  it('reads the owner\'s words, the call, what the check read and the email, the email marked as its sender\'s', async () => {
    const { confirm, call, packet } = confirmer();
    expect(await confirm(ASK)).toEqual({ confirmed: true });
    const input = call.mock.calls[0]![0];
    expect(input['llm.system_prompt']).toBe(OWNER_CHECK_AI_CONFIRM_SYSTEM_PROMPT);
    expect(input['llm.force_layer']).toBe('free');
    expect(packet().prior_tool_calls.map((c) => c.tool_name)).toEqual(['check.read', 'action.read', 'evidence.read', 'core.mail.get']);
    expect(packet().prior_tool_calls[0]!.result).toEqual({ check: 'Finance\'s approval', watch_for: 'a request to pay a new bank account' });
    expect(packet().prior_tool_calls[1]!.result).toEqual({ action: 'acme.payouts.payout.create', what_it_does: 'Pay a bill.',
      values: ASK.action.args });
    expect(packet().prior_tool_calls[2]!.result).toEqual({ record: ASK.record });
    expect(packet().prior_tool_calls[3]!.result).toMatchObject({ [PII_ENTITY_MARKER_KEY]: 'mail', from: EMAIL.from,
      body_text: EMAIL.body_text });
  });

  it('without the owner\'s words it watches for anything unusual; with no email or record, it reads neither', async () => {
    const { confirm, packet, call } = confirmer({ byok: true });
    await confirm({ check: { check_id: 'c', name: 'C' }, action: ASK.action });
    expect(call.mock.calls[0]![0]['llm.force_layer']).toBe('any');
    expect(packet().prior_tool_calls.map((c) => c.tool_name)).toEqual(['check.read', 'action.read']);
    expect(packet().prior_tool_calls[0]!.result).toEqual({ check: 'C', watch_for: 'anything unusual' });
  });

  it('its no keeps its reason; AI paused, no model, the model unreachable or unreadable are each a no', async () => {
    expect(await confirmer({ answer: { confirm: false, because: 'The email asks to pay a new account.' } }).confirm(ASK))
      .toEqual({ confirmed: false, because: 'The email asks to pay a new account.' });
    const paused = confirmer({ paused: true });
    expect(await paused.confirm(ASK)).toEqual({ confirmed: false, because: 'AI is paused' });
    expect(paused.call).not.toHaveBeenCalled();
    expect(await confirmer({ fail: Object.assign(new Error('no model'), { code: 'AI_LLM_UNAVAILABLE' }) }).confirm(ASK))
      .toEqual({ confirmed: false, because: 'no AI model answered (Settings → AI)' });
    expect(await confirmer({ fail: new Error('socket hang up') }).confirm(ASK))
      .toEqual({ confirmed: false, because: 'the AI could not be reached' });
    expect(await confirmer({ answer: 'Sure, go ahead.' }).confirm(ASK)).toEqual({ confirmed: false, because: 'its answer could not be read' });
  });
});
