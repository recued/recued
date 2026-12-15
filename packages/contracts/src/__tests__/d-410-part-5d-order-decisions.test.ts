/** D-410 part 5d, step 1 — the two actions an order's automation decides, each once at the case (§7.6): making the
 *  document, which creates it inside Recued, and sending it, which is learned per template (D-410 slice 7, part 4) and
 *  asks until it is. Who gets it is the form's email, held against the payer's as Stripe names them. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_ORDER_ASK_OPTIONS, AI_AUTOMATION_ORDER_WORDS, aiAutomationActionWords, aiAutomationOrderAskMessage, aiAutomationOrderCaseKey,
  aiAutomationOrderNotice, aiAutomationOrderWithdrawnNote,
  aiAutomationOrderDeliveryCall, aiAutomationOrderGenerationCall, parseAiAutomationOrderAskPayload,
  aiAutomationOrderKeyOf, aiAutomationOrderRecipient, gridAdmission, missingPieces, GRID_PRESETS,
  aiAutomationLearnKeyHash, aiAutomationLearnedWhat, aiAutomationOrderTemplateAtom, AI_AUTOMATION_ORDER_DELIVER,
  type AiAutomationGrid, type AiAutomationOrderFacts, type ExecutionSource, type GridLearning, type IncidentRank,
} from '../index.js';

const KEY = 'ord:off_1:sub_1';
const HASH = 'f'.repeat(64);
const FACTS: AiAutomationOrderFacts = {
  order_key: KEY, submission_id: 'sub_1', form_email: 'Hannah.Cole@mailbox.example', payer_email: 'hannah.cole@mailbox.example ',
  artifact_hash: HASH, artifact_name: 'report-hannah.pdf', artifact_bytes: 48_000, product_name: 'Business plan review',
  amount_minor: 4900, currency: 'gbp',
  // D-410 slice 11 — its AI's draft, read as its case's run made it: none left in it.
  draft_placeholders: [],
};
const source = (grid: AiAutomationGrid, incident_rank: IncidentRank = 'routine', auto_on = true): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'generate-paid-document',
  ai_automation: { automation_id: 'dsh_docs', case_id: 'case_1', incident_rank, grid, ...(auto_on ? { auto_on } : {}) },
} as ExecutionSource);
const decide = (
  call: ReturnType<typeof aiAutomationOrderDeliveryCall>, grid: AiAutomationGrid, incident: IncidentRank = 'routine', auto_on = true,
  learning?: Omit<GridLearning, 'keys' | 'per'>,
) => {
  if (!call.ok) throw new Error(call.detail);
  return gridAdmission({
    source: source(grid, incident, auto_on), op: 'paid_document', risk: 'write', args: call.args, terms: call.terms,
    ...(call.send_rule !== undefined ? { sendRule: call.send_rule } : {}),
    // D-410 slice 7, part 4 — the template's learning, as the order work reads it.
    ...(learning !== undefined ? { learning: () => ({ keys: ['k_template'], per: 'template' as const, ...learning }) } : {}),
    base: { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } },
  });
};

describe('D-410 part 5d, step 3b — an order\'s ask', () => {
  it('carries its case, its action and its log entry back, and a send\'s document; anything else is no ask of an order\'s', () => {
    expect(parseAiAutomationOrderAskPayload({ case_id: 'case_1', action: 'paid_document.generate', action_id: 'act_1', extra: 1 }))
      .toEqual({ case_id: 'case_1', action: 'paid_document.generate', action_id: 'act_1' });
    expect(parseAiAutomationOrderAskPayload({ case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: HASH }))
      .toEqual({ case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: HASH });
    // Step 4a — a send's ask names the file it would send, as the order pins it: its record with its hash.
    const FILE = `file:${'c'.repeat(32)}`;
    expect(parseAiAutomationOrderAskPayload({ case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: HASH,
      artifact_ref: FILE })).toEqual({ case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: HASH, artifact_ref: FILE });
    for (const bad of [{ artifact_ref: FILE }, { artifact_hash: HASH, artifact_ref: 'file:short' }, { artifact_hash: HASH, artifact_ref: 7 },
      { artifact_hash: HASH, artifact_ref: `FILE:${'c'.repeat(32)}` }]) {
      expect(parseAiAutomationOrderAskPayload({ case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', ...bad }),
        JSON.stringify(bad)).toBeNull();
    }
    for (const value of [null, [], { case_id: 'case_1', action: 'paid_document.refund', action_id: 'act_1' },
      { case_id: '', action: 'paid_document.generate', action_id: 'act_1' }, { case_id: 'case_1', action: 'paid_document.generate' },
      { case_id: 'case_1', action: 'paid_document.deliver', action_id: 'act_2', artifact_hash: 'nope' }]) {
      expect(parseAiAutomationOrderAskPayload(value), JSON.stringify(value)).toBeNull();
    }
  });

  it('asks in the owner\'s words: what it would do for which order, the call\'s rows, and why it asks', () => {
    expect(aiAutomationOrderAskMessage('paid_document.generate', FACTS, [{ label: 'Order', value: 'Business plan review' }],
      [{ label: 'Why it asks', value: 'it is rehearsing' }])).toEqual({
      title: 'Make the document for Business plan review?', text: 'Order: Business plan review\nWhy it asks: it is rehearsing',
    });
    expect(aiAutomationOrderAskMessage('paid_document.deliver', { order_key: KEY, submission_id: 'sub_1' }, [], []).title)
      .toBe('Send the document for a paid order?');
    expect(AI_AUTOMATION_ORDER_ASK_OPTIONS['paid_document.generate'].map((option) => option.label)).toEqual(['Make it', 'Not this one']);
    expect(AI_AUTOMATION_ORDER_ASK_OPTIONS['paid_document.deliver'].map((option) => option.label)).toEqual(['Send it', 'Not this one']);
    // Its log reads each action in words.
    expect(aiAutomationActionWords({ tool_name: 'paid_document.generate', decision: 'ask', outcome: 'approved' } as never).what)
      .toBe('The document for the order');
    expect(aiAutomationActionWords({ tool_name: 'paid_document.deliver', decision: 'ask' } as never).what).toBe('The document sent to the customer');
    // Withdrawn, it was the automation's doing (its case closed, its document made another way, a yes while paused):
    // never the owner answering or taking the case over, which reach no order's ask.
    for (const tool_name of ['paid_document.generate', 'paid_document.deliver']) {
      expect(aiAutomationActionWords({ tool_name, decision: 'ask', outcome: 'withdrawn' }).became).toBe('Withdrawn by the automation');
    }
  });
});

describe('D-410 part 5d, step 3b — an order\'s notice and a withdrawn ask', () => {
  it('names the order, whose it is and why it needs the owner; handed over, that the case is theirs', () => {
    expect(aiAutomationOrderNotice(FACTS, 'its document could not be made', false)).toEqual({
      title: 'AI automation: an order needs you',
      text: `The order for “Business plan review” (${FACTS.form_email!}) needs you: its document could not be made.`,
    });
    expect(aiAutomationOrderNotice({ order_key: KEY, submission_id: 'sub_1' }, 'the cell does not allow it', true).text)
      .toBe('A paid order needs you: the cell does not allow it. The case is yours now: the automation does nothing more in it until you hand it back.');
    expect(aiAutomationOrderWithdrawnNote('its payment was refunded')).toBe('Withdrawn: its payment was refunded. Answering it does nothing now.');
  });
});

describe('D-410 part 5d, step 1 — an order\'s case key', () => {
  it('is the order\'s own, read back only from an order\'s', () => {
    expect(aiAutomationOrderCaseKey(KEY)).toBe(`order:${KEY}`);
    expect(aiAutomationOrderKeyOf(aiAutomationOrderCaseKey(KEY))).toBe(KEY);
    for (const other of ['mail:work/th-1', 'th-1', 'order:', 'order:not an order', `x${aiAutomationOrderCaseKey(KEY)}`]) {
      expect(aiAutomationOrderKeyOf(other), other).toBeNull();
    }
  });
});

describe('D-410 part 5d, step 1 — who gets the document (§7.6)', () => {
  it('the form\'s email, the same as the payer\'s at Stripe (case and spaces aside), different, or with none from Stripe', () => {
    expect(aiAutomationOrderRecipient(FACTS)).toEqual({ to: 'Hannah.Cole@mailbox.example', payer: 'matches' });
    expect(aiAutomationOrderRecipient({ ...FACTS, payer_email: 'someone@else.example' })).toEqual({ to: 'Hannah.Cole@mailbox.example', payer: 'differs' });
    expect(aiAutomationOrderRecipient({ form_email: 'a@b.example' })).toEqual({ to: 'a@b.example', payer: 'none' });
    expect(aiAutomationOrderRecipient({ form_email: '  ', payer_email: 'a@b.example' })).toEqual({ refused: 'no_email' });
  });
});

describe('D-410 part 5d, step 1 — the two decisions', () => {
  it('making the document creates it inside Recued, settling the order\'s document', () => {
    const call = aiAutomationOrderGenerationCall(FACTS);
    expect(call).toMatchObject({ ok: true, args: { order_key: KEY, submission_id: 'sub_1' }, terms: [{ term: 'create_inside' }],
      settles: `${KEY}#document` });
  });

  it('sending it is a complete send of the exact PDF to the form\'s email, settling the order\'s delivery, its ask naming all of it', () => {
    const call = aiAutomationOrderDeliveryCall(FACTS);
    if (!call.ok) throw new Error(call.detail);
    expect(call.args).toEqual({ order_key: KEY, submission_id: 'sub_1', to: 'Hannah.Cole@mailbox.example', artifact_hash: HASH });
    expect(call.terms.map((term) => [term.term, missingPieces(term)])).toEqual([['send', []]]);
    // Each piece read from the call's own arguments: whom it reaches from `to`, what it discloses and promises from the
    // exact PDF, so its ask and part 7's learning read the same values.
    expect(call.terms).toEqual([{
      term: 'send', counterparty: { kind: 'person', from: [{ arg: 'to' }] }, discloses: { from: [{ arg: 'artifact_hash' }] },
      measure: { kind: 'count' }, promises: { from: [{ arg: 'artifact_hash' }] }, purpose: { is: 'notice' },
    }]);
    expect(call.settles).toBe(`${KEY}#delivery`);
    // D-410 slice 7, part 4 — learned per template: a payer the payment vouches for adds no rule of its own.
    expect(call.send_rule).toBeUndefined();
    expect(call.rows).toEqual([
      { label: 'To', value: 'Hannah.Cole@mailbox.example' },
      { label: 'Payer', value: 'The same as the payer at Stripe' },
      { label: 'Order', value: 'Business plan review' },
      { label: 'Paid', value: '49.00 GBP' },
      { label: 'Document', value: `report-hannah.pdf · 47 KB · SHA-256 ${HASH}` },
    ]);
  });

  it('a payer Stripe names otherwise, or none, is a reason of its own; no document or no email is refused before anything asks', () => {
    const differs = aiAutomationOrderDeliveryCall({ ...FACTS, payer_email: 'someone@else.example' });
    expect(differs).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_ORDER_WORDS.payer_differs });
    expect(differs.ok && differs.rows?.[1]).toEqual({ label: 'Payer', value: 'Stripe has someone@else.example for the payer' });
    const none = aiAutomationOrderDeliveryCall({ ...FACTS, payer_email: undefined });
    expect(none).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_ORDER_WORDS.payer_none });
    expect(aiAutomationOrderDeliveryCall({ ...FACTS, artifact_hash: undefined }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_ORDER_WORDS.no_document });
    expect(aiAutomationOrderDeliveryCall({ ...FACTS, artifact_hash: 'F'.repeat(64) })).toMatchObject({ ok: false });
    expect(aiAutomationOrderDeliveryCall({ ...FACTS, form_email: undefined }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_ORDER_WORDS.no_email });
  });

  it('at Routine, making it goes on its own under every preset, and sending it asks under every one, and in a grid that opens it all', () => {
    const generation = aiAutomationOrderGenerationCall(FACTS);
    for (const preset of ['balanced', 'cautious', 'hands_off'] as const) {
      expect(decide(generation, { preset })?.verdict, preset).toBe('admit');
      const sent = decide(aiAutomationOrderDeliveryCall(FACTS), { preset });
      expect(sent?.verdict, preset).toBe('ask');
      // D-410 slice 7, part 4 — a send that is no Reply is Ask until learned at most (§4's ⚠), under every preset.
      expect(sent?.grid?.cell, preset).toBe('ask_until_learned');
    }
    const open: AiAutomationGrid = { preset: 'custom', cells: { routine: ['auto', 'auto', 'auto', 'auto', 'auto'],
      normal: GRID_PRESETS.hands_off.normal, important: GRID_PRESETS.hands_off.important, critical: GRID_PRESETS.hands_off.critical } };
    expect(decide(aiAutomationOrderDeliveryCall(FACTS), open)?.verdict).toBe('ask');
    // A cell that does not allow it refuses it; in rehearsal, making it asks too.
    const shut: AiAutomationGrid = { preset: 'custom', cells: { ...open.cells!, routine: ['auto', 'auto', 'auto', 'not_allowed', 'auto'] } };
    expect(decide(aiAutomationOrderDeliveryCall(FACTS), shut)?.verdict).toBe('deny');
    expect(decide(generation, { preset: 'balanced' }, 'routine', false)?.verdict).toBe('ask');
  });
});

describe('D-410 slice 7, part 4 — a document\'s send, learned per template (§7.6)', () => {
  const TEMPLATE = { sha256: 'b'.repeat(64), mode: 'static' as const, name: 'brief-template.md' };
  const keyOf = (template: typeof TEMPLATE | { sha256: string; mode: 'static' | 'ai'; name?: string }) => aiAutomationLearnKeyHash({
    automation_id: 'dsh_docs', action_rank: 4, incident_rank: 'routine', term: 'send', atom: aiAutomationOrderTemplateAtom(template),
  });

  it('is learned as the template it is made from, never the customer: its content and its mode key it, its name does not', () => {
    expect(aiAutomationOrderTemplateAtom(TEMPLATE)).toEqual({ op: AI_AUTOMATION_ORDER_DELIVER, template: TEMPLATE });
    expect(keyOf({ ...TEMPLATE, name: 'renamed.md' })).toBe(keyOf(TEMPLATE));
    expect(keyOf({ sha256: TEMPLATE.sha256, mode: 'static' })).toBe(keyOf(TEMPLATE));
    expect(keyOf({ ...TEMPLATE, sha256: 'c'.repeat(64) })).not.toBe(keyOf(TEMPLATE));
    expect(keyOf({ ...TEMPLATE, mode: 'ai' })).not.toBe(keyOf(TEMPLATE));
    // Another automation's, or at another rank, learns apart.
    expect(aiAutomationLearnKeyHash({ automation_id: 'dsh_other', action_rank: 4, incident_rank: 'routine', term: 'send',
      atom: aiAutomationOrderTemplateAtom(TEMPLATE) })).not.toBe(keyOf(TEMPLATE));
    expect(aiAutomationLearnKeyHash({ automation_id: 'dsh_docs', action_rank: 4, incident_rank: 'normal', term: 'send',
      atom: aiAutomationOrderTemplateAtom(TEMPLATE) })).not.toBe(keyOf(TEMPLATE));
  });

  it('its rule says the template it lets go, by name, and its AI\'s draft when it has one', () => {
    const names = { note: () => undefined };
    expect(aiAutomationLearnedWhat(aiAutomationOrderTemplateAtom(TEMPLATE), names))
      .toBe('Paid documents made from “brief-template.md”, sent to each order\'s customer');
    expect(aiAutomationLearnedWhat(aiAutomationOrderTemplateAtom({ ...TEMPLATE, mode: 'ai' }), names))
      .toBe('Paid documents made from “brief-template.md” with its AI\'s draft, sent to each order\'s customer');
    expect(aiAutomationLearnedWhat(aiAutomationOrderTemplateAtom({ sha256: TEMPLATE.sha256, mode: 'static' }), names))
      .toBe('Paid documents made from one of your templates, sent to each order\'s customer');
  });

  it('asks until learned, saying how far for this template; learned, it goes on its own with Auto on, and still asks in rehearsal', () => {
    const call = aiAutomationOrderDeliveryCall(FACTS);
    const asking = decide(call, { preset: 'balanced' }, 'routine', true, { learned: false, approvals: 2 });
    expect(asking?.verdict).toBe('ask');
    expect(asking?.grid?.learning).toMatchObject({ keys: ['k_template'], teaches: true, approvals: 2 });
    expect(asking?.grid?.pieces.join('; ')).toContain('learning: 2 of 3 approvals for this template; approving this one teaches it');
    expect(decide(call, { preset: 'balanced' }, 'routine', true, { learned: true, approvals: 0 })?.verdict).toBe('admit');
    expect(decide(call, { preset: 'hands_off' }, 'routine', true, { learned: true, approvals: 0 })?.verdict).toBe('admit');
    const rehearsing = decide(call, { preset: 'balanced' }, 'routine', false, { learned: true, approvals: 0 });
    expect(rehearsing?.verdict).toBe('ask');
    // Important (a dispute): its cell asks every time, learned or not; Ask every time set by the owner too.
    expect(decide(call, { preset: 'balanced' }, 'important', true, { learned: true, approvals: 0 })?.verdict).toBe('ask');
    const reviewed: AiAutomationGrid = { preset: 'custom', cells: { ...GRID_PRESETS.balanced,
      routine: ['auto', 'auto', 'auto', 'ask_every_time', 'ask_every_time'] } };
    expect(decide(call, reviewed, 'routine', true, { learned: true, approvals: 0 })?.verdict).toBe('ask');
  });

  it('a payer the payment does not vouch for asks every time, learned or not', () => {
    const differs = aiAutomationOrderDeliveryCall({ ...FACTS, payer_email: 'someone@else.example' });
    const decided = decide(differs, { preset: 'balanced' }, 'routine', true, { learned: true, approvals: 0 });
    expect(decided?.verdict).toBe('ask');
    expect(decided?.grid?.pieces.join('; ')).toContain(`asks every time: ${AI_AUTOMATION_ORDER_WORDS.payer_differs}`);
  });
});

describe('D-410 slice 11 — a placeholder left in its AI\'s draft (driven live: "Preparation Date: [Date]")', () => {
  it('asks every time, naming each placeholder, after the payer\'s reason; a draft with none is no reason', () => {
    const left = aiAutomationOrderDeliveryCall({ ...FACTS, draft_placeholders: ['[Date]', '[Your Name]'] });
    expect(left.ok && left.send_rule).toBe(`${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: [Date], [Your Name]`);
    const both = aiAutomationOrderDeliveryCall({ ...FACTS, payer_email: undefined, draft_placeholders: ['[Date]'] });
    expect(both.ok && both.send_rule)
      .toBe(`${AI_AUTOMATION_ORDER_WORDS.payer_none}; ${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: [Date]`);
    const clean = aiAutomationOrderDeliveryCall(FACTS);
    expect(clean.ok && clean.send_rule).toBeUndefined();
  });

  it('a draft not read is unchecked, and asks every time, unless its dish fills its template in with no AI', () => {
    const { draft_placeholders: _read, ...unread } = FACTS;
    for (const document_mode of ['ai', undefined] as const) {
      const call = aiAutomationOrderDeliveryCall({ ...unread, ...(document_mode !== undefined ? { document_mode } : {}) });
      expect(call.ok && call.send_rule, String(document_mode)).toBe(AI_AUTOMATION_ORDER_WORDS.draft_unchecked);
    }
    const filledIn = aiAutomationOrderDeliveryCall({ ...unread, document_mode: 'static' });
    expect(filledIn.ok && filledIn.send_rule).toBeUndefined();
    // What was read decides, whatever its dish does now.
    const read = aiAutomationOrderDeliveryCall({ ...FACTS, document_mode: 'static', draft_placeholders: ['[Date]'] });
    expect(read.ok && read.send_rule).toBe(`${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: [Date]`);
  });

  it('a template learned is no word on one customer\'s draft: with Auto on it asks, and its yes teaches nothing', () => {
    const left = decide(aiAutomationOrderDeliveryCall({ ...FACTS, draft_placeholders: ['[Date]'] }), { preset: 'hands_off' }, 'routine',
      true, { learned: true, approvals: 0 });
    expect(left?.verdict).toBe('ask');
    expect(left?.grid?.cell).toBe('ask_every_time');
    expect(left?.grid?.pieces.join('; ')).toContain(`asks every time: ${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: [Date]`);
    expect(left?.grid?.learning?.teaches).not.toBe(true);
    // The same document, none left in its draft, goes on its own.
    expect(decide(aiAutomationOrderDeliveryCall(FACTS), { preset: 'hands_off' }, 'routine', true, { learned: true, approvals: 0 })?.verdict)
      .toBe('admit');
  });
});

