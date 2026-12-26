/** D-410 slice 10, part 1, step 1 — what a send nobody reviews never does (§5; ruling 14), and Reply in the case
 *  (§3.3): each reason the send rule gives, the addresses no person reads, and the gate asking every time on a rule's
 *  word whatever the cell. Every case that asks is paired with the same call that goes, so nothing passes by asking
 *  for everything. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_AI_LINE_DEFAULTS, aiAutomationAiLine, aiAutomationReplyWithAiLine,
  AI_AUTOMATION_SEND_RULE_WORDS, aiAutomationNoPersonAddress, aiAutomationReplyTerms, aiAutomationSendRule,
  aiAutomationPlaceholdersIn,
  decideInsideAiAutomation, gridAdmission,
  type AdmissionDecision, type AiAutomationSendRuleFacts, type AiAutomationSourceContext, type ExecutionSource,
  type GridLearning,
} from '../index.js';

const facts = (over: Partial<AiAutomationSendRuleFacts> = {}): AiAutomationSendRuleFacts => ({
  reads: 'unmarked', from: 'ana@shop.example', sender_check: 'pass', alias_left: false, ...over,
});

describe('the send rule (§5)', () => {
  it('lets a reply to a person\'s authenticated email, with nothing hidden left in it, go: no reason', () => {
    expect(aiAutomationSendRule(facts())).toBeUndefined();
  });

  it('never answers an email that reads as automatic, or that it cannot tell was a person\'s', () => {
    expect(aiAutomationSendRule(facts({ reads: 'automatic' }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.automatic);
    // A list's, a bulk sender's or a delivery report, an empty return path, or headers stored before Recued read them.
    expect(aiAutomationSendRule(facts({ reads: 'unknown' }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.maybe_automatic);
  });

  it('never answers an email whose sender did not pass its check, unknown or failed', () => {
    expect(aiAutomationSendRule(facts({ sender_check: 'unknown' }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.sender_unknown);
    expect(aiAutomationSendRule(facts({ sender_check: 'fail' }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.sender_failed);
  });

  it('never goes with an alias left in its text (ruling 14)', () => {
    expect(aiAutomationSendRule(facts({ alias_left: true }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.alias);
  });

  it('D-410 slice 11 — never goes with a placeholder left for someone to fill in', () => {
    expect(aiAutomationSendRule(facts({ placeholder_left: true }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.placeholder);
    expect(aiAutomationSendRule(facts({ placeholder_left: false }))).toBeUndefined();
    // A placeholder: a short bracketed word or phrase, as written.
    expect(aiAutomationPlaceholdersIn('Best regards,\n[Owner]')).toEqual(['[Owner]']);
    expect(aiAutomationPlaceholdersIn('Thanks, [Your Name] at [Company Name]')).toEqual(['[Your Name]', '[Company Name]']);
    expect(aiAutomationPlaceholdersIn('Kind regards, [ Owner\u2019s name ]')).toEqual(['[ Owner\u2019s name ]']);
    // Not the owner's quote's marker, a link's text, a number, or plain text.
    // In the customer's language, or with a word on what belongs there.
    expect(aiAutomationPlaceholdersIn('Un saludo, [Tu nombre], [Número de teléfono]. С уважением, [Имя]')).toEqual(['[Tu nombre]', '[Número de teléfono]', '[Имя]']);
    expect(aiAutomationPlaceholdersIn('Kind regards, [Name, if known]')).toEqual(['[Name, if known]']);
    expect(aiAutomationPlaceholdersIn('Here is our price: [QUOTE]')).toEqual([]);
    expect(aiAutomationPlaceholdersIn('See [our hours](https://shop.example/hours).')).toEqual([]);
    expect(aiAutomationPlaceholdersIn('As in note [1], we open at 9.')).toEqual([]);
    expect(aiAutomationPlaceholdersIn('We open 9:00 to 13:00 on Saturdays. Best regards,')).toEqual([]);
  });

  it('never answers an address no person reads, even one that passed its check', () => {
    expect(aiAutomationSendRule(facts({ from: 'MAILER-DAEMON@mx.shop.example' }))).toBe(AI_AUTOMATION_SEND_RULE_WORDS.no_person);
  });

  it('gives every reason that holds, in one line', () => {
    expect(aiAutomationSendRule(facts({ reads: 'unknown', sender_check: 'unknown', alias_left: true }))).toBe([
      AI_AUTOMATION_SEND_RULE_WORDS.maybe_automatic, AI_AUTOMATION_SEND_RULE_WORDS.sender_unknown,
      AI_AUTOMATION_SEND_RULE_WORDS.alias,
    ].join('; '));
  });

  it('keeps each reason short enough for a row of an ask, which a message clips at 200 characters', () => {
    const all = aiAutomationSendRule({ reads: 'unknown', from: 'noreply@shop.example', sender_check: 'unknown', alias_left: true })!;
    expect(`asks every time: ${all}`.length).toBeLessThan(400);
    for (const words of Object.values(AI_AUTOMATION_SEND_RULE_WORDS)) expect(`asks every time: ${words}`.length).toBeLessThan(200);
  });
});

describe('the AI line (§5; ruling 9, Q10)', () => {
  it('is on by default, in the automation\'s voice: the business\'s when it names none', () => {
    expect(aiAutomationAiLine({})).toBe('Written by an AI assistant.');
    expect(aiAutomationAiLine({ voice: { speaks_for: 'business' } })).toBe(AI_AUTOMATION_AI_LINE_DEFAULTS.business);
    expect(aiAutomationAiLine({ voice: { speaks_for: 'owner' } })).toBe('Written by my AI assistant.');
  });

  it('is the owner\'s own words where they wrote some, and off where they emptied it', () => {
    expect(aiAutomationAiLine({ voice: { speaks_for: 'owner', ai_line: '  Sent by Ana\'s assistant, an AI.  ' } }))
      .toBe('Sent by Ana\'s assistant, an AI.');
    expect(aiAutomationAiLine({ voice: { speaks_for: 'business', ai_line: '' } })).toBeUndefined();
    expect(aiAutomationAiLine({ voice: { speaks_for: 'business', ai_line: '   ' } })).toBeUndefined();
  });

  it('goes below the reply, on a line of its own, and nothing is added when it is off', () => {
    expect(aiAutomationReplyWithAiLine('We open 9 to 1.', 'Written by an AI assistant.'))
      .toBe('We open 9 to 1.\n\nWritten by an AI assistant.');
    expect(aiAutomationReplyWithAiLine('We open 9 to 1.', undefined)).toBe('We open 9 to 1.');
  });
});

describe('the addresses no person reads', () => {
  it('are a mail system\'s, a list\'s and a no-reply address\'s, whatever their case', () => {
    for (const address of [
      'mailer-daemon@mx.example', 'MAILER-DAEMON@mx.example', 'postmaster@shop.example', 'owner-staff@lists.example',
      'staff-request@lists.example', 'listserv@lists.example', 'majordomo@lists.example', 'noreply@shop.example',
      'no-reply@shop.example', 'no_reply@shop.example', 'NoReply@shop.example', 'no-reply-billing@shop.example',
      'noreply+abc@shop.example', 'donotreply@shop.example', 'do-not-reply@shop.example', 'do_not_reply@shop.example',
    ]) expect(aiAutomationNoPersonAddress(address), address).toBe(true);
  });

  it('are not a person\'s whose name only sounds like one', () => {
    for (const address of [
      'ana@shop.example', 'noreen@shop.example', 'replyto@shop.example', 'owner@shop.example', 'request@shop.example',
      'postmaster.ana@shop.example', 'daemon@shop.example', 'norepl@shop.example', 'mailer-daemon', '',
    ]) expect(aiAutomationNoPersonAddress(address), address).toBe(false);
  });
});

// Auto on, Hands-off: a Routine Reply in the case is Auto in column 4 (§4), so only the rule makes it ask.
const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'hands_off' }, auto_on: true, ...over,
});
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/customer-support-reply-desk',
    ai_automation: context(over) });
const BASE: AdmissionDecision = {
  verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' },
};
const reply = (extra: { sendRule?: string; source?: ExecutionSource; learning?: () => GridLearning | undefined } = {}) =>
  gridAdmission({
    source: extra.source ?? inside(), op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('reply'),
    args: { body: 'We open 9 to 1.', to: 'ana@shop.example', answers: { slug: 'gmail', record_id: 'r1' } },
    ...(extra.sendRule !== undefined ? { sendRule: extra.sendRule } : {}),
    ...(extra.learning !== undefined ? { learning: extra.learning } : {}),
  });

describe('the gate asks every time on the send rule\'s word, whatever the cell', () => {
  it('a Reply its Auto cell lets go asks instead, its ask naming why; the same Reply with no reason goes', () => {
    expect(reply()).toMatchObject({ verdict: 'admit', grid: { cell: 'auto', action: 'run' } });
    const held = reply({ sendRule: AI_AUTOMATION_SEND_RULE_WORDS.automatic });
    expect(held).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_every_time', action: 'ask' } });
    expect(held!.grid!.pieces).toContain(`asks every time: ${AI_AUTOMATION_SEND_RULE_WORDS.automatic}`);
  });

  it('a Reply a learned rule would let go asks too, and the owner\'s yes to it teaches nothing', () => {
    const learned: GridLearning = { keys: ['k1'], per: 'address', learned: true, approvals: 3 };
    const balanced = inside({ grid: { preset: 'balanced' } });
    expect(reply({ source: balanced, learning: () => learned })).toMatchObject({
      verdict: 'admit', grid: { cell: 'ask_until_learned', action: 'run', learning: { learned: true } },
    });
    const held = reply({ source: balanced, learning: () => learned, sendRule: AI_AUTOMATION_SEND_RULE_WORDS.sender_unknown });
    expect(held).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_every_time', action: 'ask', learning: { keys: ['k1'] } } });
    expect(held!.grid!.learning?.teaches).toBeUndefined();
    expect(held!.grid!.learning?.learned).toBeUndefined();
  });

  it('never loosens: a pause still refuses, and so does a cell that does not allow it', () => {
    const noReplies = { preset: 'custom', cells: {
      routine: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'], normal: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
      important: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'], critical: ['auto', 'auto', 'auto', 'not_allowed', 'not_allowed'],
    } } as const;
    expect(reply({ source: inside({ grid: noReplies }), sendRule: AI_AUTOMATION_SEND_RULE_WORDS.alias }))
      .toMatchObject({ verdict: 'deny', code: 'ai_automation_not_allowed' });
    const paused = gridAdmission({
      source: inside(), op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('reply'),
      paused: 'Pause AI is on', sendRule: AI_AUTOMATION_SEND_RULE_WORDS.alias,
    });
    expect(paused).toMatchObject({ verdict: 'deny', code: 'ai_automation_paused' });
  });

  it('in rehearsal, every preset\'s cell says it would have asked every time', () => {
    const decided = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'hands_off' }, incident: 'routine', action: 4, actionBecause: 'Reply',
      term: 'reply', send: { isReply: true, reachLimited: true }, rehearsal: true,
      tighten: { sendRule: AI_AUTOMATION_SEND_RULE_WORDS.no_person },
    });
    expect(decided.by_preset).toEqual({ balanced: 'ask_every_time', cautious: 'ask_every_time', hands_off: 'ask_every_time' });
  });
});
