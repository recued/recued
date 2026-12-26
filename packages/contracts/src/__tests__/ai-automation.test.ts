/** D-410 slice 3 — the AI automation on a dish: its settings, the floors, the rank, the turn's source and the calls its
 *  turn may make (§1, §2, §7, §15.1; rulings 10, 11, 14, 15). */
import { describe, expect, it } from 'vitest';
import {
  aiAutomationAddressOf,
  aiAutomationListHas,
  aiAutomationTurnAdmitsCall,
  aiAutomationTurnSource,
  incidentFloors,
  incidentRankOf,
  isAiAutomationTurnSource,
  isGovernmentDomain,
  newDishAiAutomation,
  parseDishAiAutomation,
  recipeDeclaresAiAutomation,
  switchedOverAiAutomation,
  aiAutomationReplyKind,
  aiAutomationReplySettles,
  aiAutomationReplySettlesEmail,
  aiAutomationReplyTerms,
  isAiAutomationOnlyTool,
  AI_AUTOMATION_ONLY_TOOL_ENTRIES,
  AI_AUTOMATION_REPLY_TOOL,
  AI_AUTOMATION_REPLY_TOOL_ENTRY,
  AI_AUTOMATION_TURN_TOOLS,
  type AiAutomationReplyFacts,
} from '../ai-automation.js';
import { aiAutomationOf } from '../ai-automation-grid.js';
import { opTermsVerdict } from '../op-terms.js';
import { TIER1_TOOL_NAMES } from '../chat.js';

describe('a recipe declares D-410 support (ruling 10)', () => {
  it('by protocol version, in its metadata', () => {
    expect(recipeDeclaresAiAutomation({ metadata: { ai_automation: { version: 1 } } })).toBe(true);
    // A later protocol is not this server's: it hands nothing it does not speak.
    expect(recipeDeclaresAiAutomation({ metadata: { ai_automation: { version: 2 } } })).toBe(false);
    expect(recipeDeclaresAiAutomation({ metadata: { ai_automation: true } })).toBe(false);
    expect(recipeDeclaresAiAutomation({ metadata: {} })).toBe(false);
    expect(recipeDeclaresAiAutomation(null)).toBe(false);
  });
});

describe('the dish\'s settings (§1, ruling 15)', () => {
  it('a new dish starts switched over, on the default preset, with no model chosen for it', () => {
    expect(newDishAiAutomation()).toEqual({ switched_over: true, grid: { preset: 'balanced' } });
    expect(newDishAiAutomation().model_source_id).toBeUndefined();
  });

  it('parses every setting, and refuses one it does not have or a value out of shape', () => {
    const parsed = parseDishAiAutomation({
      switched_over: true, grid: { preset: 'cautious' }, model_source_id: 'slot_1',
      voice: { speaks_for: 'business', ai_line: 'Answered by our assistant.' },
      knowledge: { memory_ids: ['mem_a', 'mem_a', 'mem_b'], reviewed_at: 1_700_000_000_000 },
      new_sender_floor: true, important: [' Boss@Acme.example ', '@bank.example'], blocked: ['spam@x.example'],
      paused: true,
    });
    expect(parsed).toEqual({ ok: true, value: {
      switched_over: true, grid: { preset: 'cautious' }, model_source_id: 'slot_1',
      voice: { speaks_for: 'business', ai_line: 'Answered by our assistant.' },
      knowledge: { memory_ids: ['mem_a', 'mem_b'], reviewed_at: 1_700_000_000_000 },
      new_sender_floor: true, important: ['boss@acme.example', '@bank.example'], blocked: ['spam@x.example'],
      paused: true,
    } });
    for (const [value, reason] of [
      [{ switched_over: true, grid: { preset: 'balanced' }, colour: 'red' }, 'no setting \'colour\''],
      [{ switched_over: 'yes', grid: { preset: 'balanced' } }, 'switched_over'],
      [{ switched_over: true, grid: { preset: 'reckless' } }, 'grid'],
      [{ switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'gpt-9' }, 'model_source_id'],
      [{ switched_over: true, grid: { preset: 'balanced' }, voice: { speaks_for: 'the AI' } }, 'voice'],
      [{ switched_over: true, grid: { preset: 'balanced' }, important: ['not an address'] }, 'important'],
      [{ switched_over: true, grid: { preset: 'balanced' }, paused: 'until Monday' }, 'paused'],
    ] as const) {
      const result = parseDishAiAutomation(value);
      expect(result.ok).toBe(false);
      expect(result.ok === false ? result.reason : '').toContain(reason);
    }
  });

  it('a dish keeps today\'s rules until it is switched over, and again once switched back', () => {
    expect(switchedOverAiAutomation({})).toBeUndefined();
    expect(switchedOverAiAutomation({ ai_automation: { switched_over: false, grid: { preset: 'balanced' } } })).toBeUndefined();
    // Settings that no longer parse are not an automation either: nothing runs on a guess.
    expect(switchedOverAiAutomation({ ai_automation: { switched_over: true } })).toBeUndefined();
    expect(switchedOverAiAutomation({ ai_automation: { switched_over: true, grid: { preset: 'balanced' } } }))
      .toEqual({ switched_over: true, grid: { preset: 'balanced' } });
  });
});

describe('the floors and the rank (§2; rulings 11, 14)', () => {
  const facts = { sender_check: 'pass' as const, important: false, new_sender: true };

  it('"this is routine" from a new sender stays at Normal with the new-sender floor on, and is Routine without it', () => {
    const on = incidentFloors(facts, { new_sender_floor: true });
    expect(on).toEqual([{ kind: 'new_sender', rank: 'normal' }]);
    expect(incidentRankOf({ rated: 'routine', floors: on })).toBe('normal');
    // Recued's presets set no such floor: only the owner's choice does.
    expect(incidentRankOf({ rated: 'routine', floors: incidentFloors(facts, {}) })).toBe('routine');
    expect(incidentRankOf({ rated: 'routine', floors: incidentFloors(facts, { new_sender_floor: false }) })).toBe('routine');
  });

  it('an unauthenticated message is Critical with the new-sender floor on and with it off', () => {
    for (const settings of [{ new_sender_floor: true }, { new_sender_floor: false }]) {
      const floors = incidentFloors({ ...facts, sender_check: 'fail' }, settings);
      expect(incidentRankOf({ rated: 'routine', floors })).toBe('critical');
    }
  });

  it('an unknown check, the usual answer for a small sender, sets no floor', () => {
    expect(incidentFloors({ ...facts, sender_check: 'unknown', new_sender: false }, {})).toEqual([]);
  });

  it('a lookalike domain, a government\'s domain and an important sender are at least Important; a sender\'s open case lends its rank', () => {
    const floors = incidentFloors({ ...facts, lookalike_of: 'shop.example', government: true, important: true, open_case_rank: 'critical',
      new_sender: false }, {});
    expect(floors.map((floor) => `${floor.kind}:${floor.rank}`))
      .toEqual(['lookalike_domain:important', 'government_domain:important', 'important_sender:important', 'open_case:critical']);
    expect(incidentRankOf({ rated: 'routine', floors: floors.slice(0, 3) })).toBe('important');
    expect(incidentRankOf({ rated: 'routine', floors })).toBe('critical');
  });

  it('no rating is Critical, and the AI\'s reading never lowers a case below what it rated before', () => {
    expect(incidentRankOf({ rated: null, floors: [] })).toBe('critical');
    expect(incidentRankOf({ rated: 'routine', case_rated_max: 'important', floors: [] })).toBe('important');
    expect(incidentRankOf({ rated: 'critical', case_rated_max: 'normal', floors: [] })).toBe('critical');
  });

  it('a government\'s domain is one under a suffix only a government registers, its own name never enough', () => {
    for (const domain of ['hmrc.gov.uk', 'justice.gov.uk', 'irs.gov', 'courts.ca.gov', 'impots.gouv.fr', 'sat.gob.mx',
      'ato.gov.au', 'met.police.uk', 'ird.govt.nz', 'cra-arc.gc.ca', 'estv.admin.ch', 'army.mil', 'ec.europa.eu', 'HMRC.GOV.UK.']) {
      expect({ domain, government: isGovernmentDomain(domain) }).toEqual({ domain, government: true });
    }
    for (const domain of ['barclays.co.uk', 'gov.co.uk', 'mygov.uk', 'hmrc-gov.uk', 'gov-uk.example', 'gov.example', 'gov',
      'police.example', 'notgov', '', 'a..gov']) {
      expect({ domain, government: isGovernmentDomain(domain) }).toEqual({ domain, government: false });
    }
    // Only a raise: no floor when the fact is absent or false.
    expect(incidentFloors({ ...facts, new_sender: false }, {})).toEqual([]);
    expect(incidentFloors({ ...facts, government: false, new_sender: false }, {})).toEqual([]);
  });

  it('the lists match an address or its whole domain', () => {
    expect(aiAutomationAddressOf('Ana Ruiz <Ana@Shop.Example>')).toBe('ana@shop.example');
    expect(aiAutomationListHas(['@shop.example'], 'ana@shop.example')).toBe(true);
    expect(aiAutomationListHas(['ana@shop.example'], 'bo@shop.example')).toBe(false);
    expect(aiAutomationListHas(undefined, 'ana@shop.example')).toBe(false);
  });
});

describe('the turn\'s source, filled from the dish each time (§15.1)', () => {
  const source = aiAutomationTurnSource({
    dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
    settings: { switched_over: true, grid: { preset: 'hands_off' }, model_source_id: 'free_pool' },
  });

  it('is a reactive, system source carrying the automation, its case, rank and the dish\'s grid, read through aiAutomationOf', () => {
    expect(source).toEqual({
      channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'front-desk',
      ai_automation: { automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'normal', grid: { preset: 'hands_off' } },
    });
    expect(aiAutomationOf(source)).toEqual(source.ai_automation);
    expect(isAiAutomationTurnSource(source)).toBe(true);
    expect(isAiAutomationTurnSource({ channel: 'chat', actor: 'user_self' })).toBe(false);
    expect(isAiAutomationTurnSource({ channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'x' })).toBe(false);
  });
});

describe('what the turn may call (§6, §7)', () => {
  const attached = [{ slug: 'work', record_id: 'mail:1' }];

  it('its own tools, and the email attached to it, by exactly that email', () => {
    // D-410 part 5c, step 3a — and a booking case's free times; step 3b, its booking. Slice 12g, its second part, its third
    // step — and a comment case's thread and its reply.
    expect([...AI_AUTOMATION_TURN_TOOLS]).toEqual(['work.create', 'case.reply', 'case.lookup', 'case.notes', 'case.free_times', 'case.book',
      'case.comment', 'case.comment_reply']);
    expect(aiAutomationTurnAdmitsCall('work.create', { title: 'Call Ana back' }, attached)).toBe(true);
    expect(aiAutomationTurnAdmitsCall('case.reply', { body: 'Thanks, Ana.' }, attached)).toBe(true);
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'work', record_id: 'mail:1' }, attached)).toBe(true);
    // The rest of a long one, as its read says to ask for it (until 2026-12-25 a second page was refused).
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'work', record_id: 'mail:1', offset: 24000, read_version: 'a'.repeat(64) }, attached)).toBe(true);
  });

  it('and an earlier email of its conversation, only as its host says of that very one', () => {
    const asked: unknown[] = [];
    const earlier = (ref: { slug: string; record_id: string }) => { asked.push(ref); return ref.record_id === 'mail:0'; };
    const admits = (args: Record<string, unknown>, tool = 'mail.read') => aiAutomationTurnAdmitsCall(tool, args, attached, undefined, earlier);
    expect(admits({ slug: 'work', record_id: 'mail:0' })).toBe(true);
    expect(admits({ slug: 'work', record_id: 'mail:2' })).toBe(false);
    expect(asked).toEqual([{ slug: 'work', record_id: 'mail:0' }, { slug: 'work', record_id: 'mail:2' }]);
    // Never asked for anything that is not one email, by its mailbox and id, nor for another tool.
    expect(admits({ slug: 'work', record_id: 'mail:0', thread: true })).toBe(false);
    expect(admits({ record_id: 'mail:0' })).toBe(false);
    expect(admits({ slug: 'work' })).toBe(false);
    expect(admits({ slug: 'work', record_id: 'mail:0' }, 'mail.search')).toBe(false);
    expect(asked).toHaveLength(2);
  });

  it('never the owner\'s other mail, nor a read with anything more than the email, nor any other tool', () => {
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'work', record_id: 'mail:2' }, attached)).toBe(false);
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'home', record_id: 'mail:1' }, attached)).toBe(false);
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'work', record_id: 'mail:1', thread: true }, attached)).toBe(false);
    expect(aiAutomationTurnAdmitsCall('mail.read', { slug: 'work', record_id: 'mail:1' }, [])).toBe(false);
    for (const tool of ['mail.search', 'contact.write', 'contact.search', 'memory.search', 'calendar.list', 'situation.read']) {
      expect(aiAutomationTurnAdmitsCall(tool, {}, attached)).toBe(false);
    }
  });
});

describe('the case\'s reply (§3.3, §7; ruling 11)', () => {
  const facts = (over: Partial<AiAutomationReplyFacts> = {}): AiAutomationReplyFacts => ({
    from: 'ana@customer.example', case_sender: 'ana@customer.example', sender_check: 'pass', forged: false,
    answered: false, reminder_due: false, reply_to: 'from', ...over,
  });

  it('is the automation\'s alone: not a Tier-1 name, so no door, MCP app or owner\'s chat lists it', () => {
    expect(AI_AUTOMATION_REPLY_TOOL).toBe('case.reply');
    expect(isAiAutomationOnlyTool('case.reply')).toBe(true);
    expect(isAiAutomationOnlyTool('work.create')).toBe(false);
    expect((TIER1_TOOL_NAMES as readonly string[]).includes('case.reply')).toBe(false);
    expect(AI_AUTOMATION_ONLY_TOOL_ENTRIES.every((entry) => AI_AUTOMATION_TURN_TOOLS.has(entry.name))).toBe(true);
    // The model gives the text alone: whom it answers is the case's.
    expect(AI_AUTOMATION_REPLY_TOOL_ENTRY).toMatchObject({ tier: 1, classification: 'write', concurrency_safe: false });
    expect(Object.keys((AI_AUTOMATION_REPLY_TOOL_ENTRY.arg_schema as { properties: object }).properties)).toEqual(['body']);
  });

  it('is a Reply only to its own sender, whose mail passed the check, in an email nobody answered', () => {
    expect(aiAutomationReplyKind(facts())).toBe('reply');
    expect(aiAutomationReplyKind(facts({ sender_check: 'unknown' }))).toBe('send');
    expect(aiAutomationReplyKind(facts({ sender_check: 'fail' }))).toBe('send');
    expect(aiAutomationReplyKind(facts({ forged: true }))).toBe('send');
    expect(aiAutomationReplyKind(facts({ from: 'someone@else.example' }))).toBe('send');
    expect(aiAutomationReplyKind(facts({ from: '', case_sender: '' }))).toBe('send');
    // D-410 slice 10 — and only where the email asks its replies to go to its From (§3.3): a Reply-To naming anyone
    // else, or one Recued has not read, makes it a Send.
    expect(aiAutomationReplyKind(facts({ reply_to: 'other' }))).toBe('send');
    expect(aiAutomationReplyKind(facts({ reply_to: 'unknown' }))).toBe('send');
  });

  it('answers an email once: answered, it is refused, unless the case\'s reminder is due, which is a Send', () => {
    expect(aiAutomationReplyKind(facts({ answered: true }))).toBe('answered');
    expect(aiAutomationReplyKind(facts({ answered: true, reminder_due: true }))).toBe('reminder');
    // A due reminder does not make an unanswered email a reminder.
    expect(aiAutomationReplyKind(facts({ reminder_due: true }))).toBe('reply');
  });

  it('declares every piece of its term, so the term decides: a Reply settles the email, a Send nothing', () => {
    expect(opTermsVerdict(aiAutomationReplyTerms('reply'))).toMatchObject({ term: 'reply', rank: 4, incomplete: [] });
    expect(aiAutomationReplyTerms('reply')[0]).toMatchObject({
      counterparty: { kind: 'person', from: [{ arg: 'to' }] },
      settles: { record: 'message', from: { arg: 'answers.record_id' } },
      purpose: { is: 'answer' },
    });
    for (const kind of ['send', 'reminder'] as const) {
      expect(opTermsVerdict(aiAutomationReplyTerms(kind))).toMatchObject({ term: 'send', rank: 4, incomplete: [] });
      expect(aiAutomationReplyTerms(kind)[0]!.settles).toBeUndefined();
    }
    expect(aiAutomationReplyTerms('reminder')[0]!.purpose).toEqual({ is: 'notice' });
  });

  it('settles one key per email: a Reply and a Send to it share one; a reminder has one per wait', () => {
    const ref = { slug: 'support', record_id: 'mail:7' };
    expect(aiAutomationReplySettles('reply', ref)).toBe('message:support/mail:7');
    expect(aiAutomationReplySettles('send', ref, 5)).toBe(aiAutomationReplySettles('reply', ref));
    expect(aiAutomationReplySettles('reminder', ref, 5)).toBe('reminder:support/mail:7@5');
    expect(aiAutomationReplySettles('reminder', ref, 6)).not.toBe(aiAutomationReplySettles('reminder', ref, 5));
  });

  it('D-410 slice 10 — a reply\'s key names its email back: the one it answers, or the one a reminder follows up', () => {
    // A record id may hold '/' and '@'; a reminder's wait is the digits after its last '@'.
    for (const ref of [{ slug: 'support', record_id: 'mail:7' }, { slug: 'support', record_id: 'INBOX/7@shop.example@12' }]) {
      expect(aiAutomationReplySettlesEmail(aiAutomationReplySettles('reply', ref))).toEqual(ref);
      expect(aiAutomationReplySettlesEmail(aiAutomationReplySettles('reminder', ref, 5))).toEqual(ref);
      expect(aiAutomationReplySettlesEmail(aiAutomationReplySettles('reminder', ref))).toEqual(ref);
    }
    for (const other of ['', 'message:', 'message:support', 'message:/mail:7', 'message:support/', 'reminder:support/mail:7',
      'reminder:support/mail:7@', 'reminder:support/mail:7@soon', 'lead:support/mail:7', 'support/mail:7']) {
      expect(aiAutomationReplySettlesEmail(other)).toBeNull();
    }
  });
});
