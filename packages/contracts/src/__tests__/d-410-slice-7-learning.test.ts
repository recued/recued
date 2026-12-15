/** D-410 slice 7 — an AI automation learns its own rules (§4; ruling 24): what a call is learned as, the key it is
 *  learned under, and what a key's learning does to its cell. Every case where learning lets a call go is paired with
 *  the same call where it must not: not yet learned, in rehearsal, tightened to Ask every time, or another cell. */
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';
import { describe, expect, it, vi } from 'vitest';
// D-410 slice 7, part 2 — a Reply's answer, and the owner's notes the turn reads (ruling 26).
import {
  AI_AUTOMATION_NOTES_READ_MAX, AI_AUTOMATION_TURN_TOOLS, aiAutomationAnswerAtom, aiAutomationNotesNamed,
  aiAutomationOnlyToolEntriesFor, aiAutomationTurnSource, isAiAutomationOnlyTool,
} from '../index.js';
// D-410 slice 7, part 3 — its rules in the owner's words, and What it does' count of them.
import {
  AI_AUTOMATION_LEARNED_UNSHOWN, aiAutomationLearnedWhat, aiAutomationLearnedWhere, aiAutomationLookupWords,
  aiAutomationWhatItDoes, type AiAutomationWhatFacts,
} from '../index.js';
import {
  AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARNED_FOR_MS, AI_AUTOMATION_LEARN_WINDOW_MS,
  aiAutomationLearnAtoms, aiAutomationLearnKeyHash, aiAutomationReplyTerms, chainCallSignatureHash,
  decideInsideAiAutomation, gridAdmission,
  type AdmissionDecision, type AiAutomationLearnKey, type AiAutomationSourceContext, type ExecutionSource,
  type GridCell, type GridDecisionInput, type GridLearning, type GridRow,
} from '../index.js';

const row = (cell: GridCell): GridRow => [cell, cell, cell, cell, cell];
const ALL = (cell: GridCell) => ({
  preset: 'custom', cells: { routine: row(cell), normal: row(cell), important: row(cell), critical: row(cell) },
} as const);
const KEYS = ['a'.repeat(64)];
const learning = (over: Partial<GridLearning> = {}): GridLearning => ({ keys: KEYS, per: 'address', learned: false, approvals: 0, ...over });

/** A reply in the case as the grid decides it, at Balanced's Routine send (Ask until learned), learning as given. */
const decide = (over: Partial<GridDecisionInput> = {}) => decideInsideAiAutomation({
  automationId: 'dsh_desk', grid: { preset: 'balanced' }, incident: 'routine', action: 4, actionBecause: 'Reply',
  term: 'reply', send: { isReply: true, reachLimited: true }, ...over,
});

describe('what a call of the turn is learned as', () => {
  it('a case\'s reply per address: its recipient, read case-blind, never what it answers or says', () => {
    expect(aiAutomationLearnAtoms('case.reply', { body: 'Hi', to: 'Ana <ANA@Shop.Example>', answers: { slug: 'work', record_id: 'mail:1' } }))
      .toEqual([{ op: 'case.reply', recipient: 'ana@shop.example' }]);
    // Two replies to Ana about different emails, saying different things, are one atom.
    expect(aiAutomationLearnAtoms('case.reply', { body: 'Other words', to: 'ana@shop.example', answers: { slug: 'work', record_id: 'mail:2' }, reminder: true }))
      .toEqual([{ op: 'case.reply', recipient: 'ana@shop.example' }]);
  });

  it('a call it cannot name is learned as nothing, never as something looser', () => {
    for (const args of [{ body: 'Hi' }, { to: 'not an address' }, { to: '' }, { to: 7 }, null, 'ana@shop.example', ['ana@shop.example']]) {
      expect(aiAutomationLearnAtoms('case.reply', args), JSON.stringify(args)).toBeUndefined();
    }
    // A lookup only reads, and a tool the turn is not given is not learned.
    expect(aiAutomationLearnAtoms('case.lookup', { lookup: 'order.search' })).toBeUndefined();
    expect(aiAutomationLearnAtoms('mail.send', { to: 'ana@shop.example' })).toBeUndefined();
  });

  it('a task for the owner is a create inside Recued: learned as its kind, pinning nothing (D-348 Q3)', () => {
    expect(aiAutomationLearnAtoms('work.create', { kind: 'task', title: 'Call Ana back' })).toEqual([{ op: 'tier1:work.create:task' }]);
    expect(aiAutomationLearnAtoms('work.create', { kind: 'task', title: 'Another title' })).toEqual([{ op: 'tier1:work.create:task' }]);
    expect(aiAutomationLearnAtoms('work.create', { title: 'No kind' })).toBeUndefined();
  });
});

describe('the key an atom is learned under: one automation, one pair of ranks, one term (§4, §15.2)', () => {
  const key: AiAutomationLearnKey = {
    automation_id: 'dsh_desk', action_rank: 4, incident_rank: 'routine', term: 'reply', atom: { op: 'case.reply', recipient: 'ana@shop.example' },
  };
  it('the same key for the same call; another for each part that differs', () => {
    expect(aiAutomationLearnKeyHash(key)).toBe(aiAutomationLearnKeyHash({ ...key, atom: { ...key.atom } }));
    expect(aiAutomationLearnKeyHash(key)).toMatch(/^[0-9a-f]{64}$/u);
    const others = [
      { ...key, automation_id: 'dsh_other' }, { ...key, action_rank: 3 as const }, { ...key, incident_rank: 'normal' as const },
      { ...key, term: 'send' as const }, { ...key, term: null }, { ...key, atom: { op: 'case.reply', recipient: 'bo@shop.example' } },
      { ...key, atom: { op: 'case.reply' } }, { ...key, atom: { op: 'tier1:work.create:task', recipient: 'ana@shop.example' } },
    ];
    const hashes = new Set([key, ...others].map(aiAutomationLearnKeyHash));
    expect(hashes.size).toBe(others.length + 1);
    // Never a chain's call: no other learner's rule is one of these.
    expect(aiAutomationLearnKeyHash(key)).not.toBe(chainCallSignatureHash({ op: 'case.reply', pins: { recipient: ['ana@shop.example'] } }));
  });

  it('three approvals within 30 days teach it, for 30 days', () => {
    expect([AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARN_WINDOW_MS, AI_AUTOMATION_LEARNED_FOR_MS])
      .toEqual([3, 30 * 86_400_000, 30 * 86_400_000]);
  });
});

describe('Ask until learned, with what the automation learned (ruling 24)', () => {
  it('nothing learned of the call: it asks as before, with no learning kept', () => {
    const plain = decide();
    expect(plain).toMatchObject({ cell: 'ask_until_learned', action: 'ask' });
    expect(plain).not.toHaveProperty('learning');
    expect(decide({ learning: () => undefined })).toEqual(plain);
  });

  it('not learned yet: it asks, saying how far it is, and on the third ask, that approving it teaches', () => {
    const first = decide({ learning: () => learning({ approvals: 0 }) });
    expect(first).toMatchObject({ cell: 'ask_until_learned', action: 'ask', learning: { keys: KEYS, teaches: true, approvals: 0 } });
    expect(first.pieces.at(-1)).toBe('learning: 0 of 3 approvals for this address; at 3, it goes without asking for 30 days');
    const third = decide({ learning: () => learning({ approvals: 2 }) });
    expect(third).toMatchObject({ action: 'ask', learning: { teaches: true, approvals: 2 } });
    expect(third.pieces.at(-1))
      .toBe('learning: 2 of 3 approvals for this address; approving this one teaches it: the next goes without asking for 30 days');
    // A task, learned as the call, says so without an address.
    expect(decide({ learning: () => learning({ per: 'call', approvals: 1 }) }).pieces.at(-1))
      .toBe('learning: 1 of 3 approvals; at 3, it goes without asking for 30 days');
  });

  it('learned: it goes on its own, naming the rule; the log keeps that a rule did', () => {
    const learned = decide({ learning: () => learning({ learned: true, approvals: 0 }) });
    expect(learned).toMatchObject({ cell: 'ask_until_learned', action: 'run', learning: { keys: KEYS, teaches: true, learned: true } });
    expect(learned.learning).not.toHaveProperty('approvals');
    expect(learned.pieces.at(-1)).toBe('learned: you approved it 3 times for this address, so it goes without asking');
    // Through the gate's own admission: a yes, with no lift reason, so nothing else is asked.
    const source: ExecutionSource = {
      channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
      ai_automation: { automation_id: 'dsh_desk', incident_rank: 'routine', grid: { preset: 'balanced' }, auto_on: true } satisfies AiAutomationSourceContext,
    };
    const BASE: AdmissionDecision = { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } };
    const admitted = gridAdmission({
      source, op: 'case.reply', risk: 'write', args: { body: 'Hello', to: 'ana@shop.example' }, terms: aiAutomationReplyTerms('reply'),
      base: BASE, learning: () => learning({ learned: true }),
    });
    expect(admitted).toMatchObject({ verdict: 'admit', grid: { action: 'run', learning: { learned: true } } });
    expect(gridAdmission({
      source, op: 'case.reply', risk: 'write', args: { body: 'Hello', to: 'ana@shop.example' }, terms: aiAutomationReplyTerms('reply'),
      base: BASE, learning: () => learning({ learned: false, approvals: 2 }),
    })).toMatchObject({ verdict: 'ask', authorization_provenance: { lift_reason: 'ai_automation_cell' } });
  });

  it('in rehearsal it still asks, learned or not, and says what it will do once Auto is on; its approval still teaches', () => {
    const learned = decide({ rehearsal: true, learning: () => learning({ learned: true }) });
    expect(learned).toMatchObject({ action: 'ask', rehearsal: true, learning: { teaches: true, learned: true } });
    expect(learned.pieces).toEqual(expect.arrayContaining([
      'learned: you approved it 3 times for this address; once Auto is on, it goes without asking',
      'in rehearsal: every action asks until you switch Auto on',
    ]));
    const third = decide({ rehearsal: true, learning: () => learning({ approvals: 2 }) });
    expect(third).toMatchObject({ action: 'ask', learning: { teaches: true, approvals: 2 } });
    expect(third.pieces).toContain(
      'learning: 2 of 3 approvals for this address; approving this one teaches it: the next goes without asking for 30 days, once Auto is on',
    );
  });

  it('what asks every time stays asking, and teaches nothing: its keys are kept, so its Deny still resets them', () => {
    const tightened = decide({ tighten: { ownerAlwaysAsks: 'Always ask, set for this op' }, learning: () => learning({ learned: true }) });
    expect(tightened).toMatchObject({ cell: 'ask_every_time', action: 'ask', learning: { keys: KEYS } });
    expect(tightened.learning).toEqual({ keys: KEYS });
    expect(tightened.pieces.some((piece) => piece.startsWith('learn'))).toBe(false);
    // So does a cell of Ask every time, and Not allowed stays a refusal.
    for (const cell of ['ask_every_time', 'not_allowed'] as const) {
      const decided = decide({ grid: ALL(cell), learning: () => learning({ learned: true }) });
      expect(decided, cell).toMatchObject({ cell, action: cell === 'not_allowed' ? 'refuse' : 'ask', learning: { keys: KEYS } });
      expect(decided.learning, cell).toEqual({ keys: KEYS });
    }
  });

  it('an Auto cell runs as it did, teaching nothing; a pause and a case the owner holds read no learning', () => {
    const auto = decide({ grid: ALL('auto'), learning: () => learning() });
    expect(auto).toMatchObject({ cell: 'auto', action: 'run', learning: { keys: KEYS } });
    expect(auto.learning).toEqual({ keys: KEYS });
    const read = vi.fn(() => learning({ learned: true }));
    expect(decide({ tighten: { paused: 'Pause AI is on' }, learning: read })).toMatchObject({ action: 'refuse', paused: true });
    expect(decide({ tighten: { held: 'you took the case over' }, learning: read })).toMatchObject({ action: 'refuse', held: true });
    expect(read).not.toHaveBeenCalled();
  });

  it('is read once per decision, at the rank and term the gate decided, a draft\'s promise included', () => {
    const read = vi.fn<NonNullable<GridDecisionInput['learning']>>(() => learning());
    decide({ rehearsal: true, learning: read });
    expect(read.mock.calls).toEqual([[{ action: 4, term: 'reply' }]]);
    // A reply whose draft promises a booking ranks as a Make a booking: its key is that term's, never the Reply's.
    const source: ExecutionSource = {
      channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
      ai_automation: { automation_id: 'dsh_desk', incident_rank: 'routine', grid: ALL('ask_until_learned'), auto_on: true },
    };
    const booked = vi.fn<NonNullable<GridDecisionInput['learning']>>(() => learning());
    gridAdmission({
      source, op: 'case.reply', risk: 'write', args: { body: 'Booked', to: 'ana@shop.example' }, terms: aiAutomationReplyTerms('reply'),
      base: { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } },
      draft: { read: true, promises: [{ kind: 'booking', stated: true, unheld: [] }], variables: {} }, learning: booked,
    });
    expect(booked).toHaveBeenCalledTimes(1);
    expect(booked.mock.calls[0]![0]).toMatchObject({ term: 'make_booking' });
  });
});

describe('part 2 — a Reply\'s answer, by what its turn read (ruling 9, Q6; ruling 26)', () => {
  const base = { automation_id: 'dsh_desk', action_rank: 4 as const, incident_rank: 'routine' as const, term: 'reply' as const };

  it('an answer is what the turn read, sorted, each once; a turn that read nothing has none', () => {
    expect(aiAutomationAnswerAtom({ notes: ['m-2', 'm-1', 'm-2'], lookups: ['shopify_orders'] }))
      .toEqual({ op: 'case.reply#answer', answer: { notes: ['m-1', 'm-2'], lookups: ['shopify_orders'] } });
    expect(aiAutomationAnswerAtom({ notes: [], lookups: ['shopify_orders'] })).toEqual({ op: 'case.reply#answer', answer: { notes: [], lookups: ['shopify_orders'] } });
    expect(aiAutomationAnswerAtom({ notes: [], lookups: [] })).toBeUndefined();
  });

  it('its key is apart from every address\'s and every other answer\'s, whatever order it read in; a part 1 key is as it was', () => {
    const one = aiAutomationLearnKeyHash({ ...base, atom: aiAutomationAnswerAtom({ notes: ['m-1'], lookups: [] })! });
    const two = aiAutomationLearnKeyHash({ ...base, atom: aiAutomationAnswerAtom({ notes: ['m-1', 'm-2'], lookups: [] })! });
    const looked = aiAutomationLearnKeyHash({ ...base, atom: aiAutomationAnswerAtom({ notes: ['m-1'], lookups: ['shopify_orders'] })! });
    const ana = aiAutomationLearnKeyHash({ ...base, atom: { op: 'case.reply', recipient: 'ana@shop.example' } });
    expect(new Set([one, two, looked, ana]).size).toBe(4);
    expect(aiAutomationLearnKeyHash({ ...base, atom: { op: 'case.reply#answer', answer: { notes: ['m-2', 'm-1'], lookups: [] } } })).toBe(two);
    // Part 1's keys hash as they did, with no answer in them: nothing learned before part 2 starts again.
    expect(ana).toBe(sha256Hex(canonicalJSONStringify({
      kind: 'd410.learn', automation_id: 'dsh_desk', action_rank: 4, incident_rank: 'routine', term: 'reply',
      op: 'case.reply', recipient: 'ana@shop.example',
    })));
  });

  it('notes are named by their numbers: none for the list, each once, at most ten', () => {
    expect(aiAutomationNotesNamed(undefined)).toEqual({ list: true });
    expect(aiAutomationNotesNamed({})).toEqual({ list: true });
    expect(aiAutomationNotesNamed({ notes: [2, 1] })).toEqual({ read: [2, 1] });
    expect(AI_AUTOMATION_NOTES_READ_MAX).toBe(10);
    for (const raw of [
      { notes: [] }, { notes: [0] }, { notes: [1.5] }, { notes: ['1'] }, { notes: [1, 1] }, { notes: 1 }, { note: [1] },
      { notes: Array.from({ length: 11 }, (_, i) => i + 1) }, 'notes', [1],
    ]) {
      expect(aiAutomationNotesNamed(raw), JSON.stringify(raw)).toBeUndefined();
    }
  });

  it('the turn is offered its notes only when its automation has some, and only the automation\'s turn has the tool', () => {
    const turn = (memory_ids?: string[]) => aiAutomationTurnSource({
      dish_id: 'dsh_desk', recipe_id: 'desk', case_id: 'case_1', incident_rank: 'routine',
      settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', ...(memory_ids !== undefined ? { knowledge: { memory_ids } } : {}) },
    });
    expect(aiAutomationOnlyToolEntriesFor(turn()).map((entry) => entry.name)).toEqual(['case.reply']);
    expect(aiAutomationOnlyToolEntriesFor(turn([])).map((entry) => entry.name)).toEqual(['case.reply']);
    expect(aiAutomationOnlyToolEntriesFor(turn(['m-1'])).map((entry) => entry.name)).toEqual(['case.reply', 'case.notes']);
    expect(AI_AUTOMATION_TURN_TOOLS.has('case.notes')).toBe(true);
    expect(isAiAutomationOnlyTool('case.notes')).toBe(true);
  });

  it('a Reply goes on its own once its answer is learned; its ask says both counts, and which one approving teaches', () => {
    const ANSWER = 'b'.repeat(64);
    const withAnswer = (over: Partial<NonNullable<GridLearning['answer']>> = {}, address: Partial<GridLearning> = {}) =>
      learning({ ...address, answer: { key: ANSWER, learned: false, approvals: 0, ...over } });
    const asked = decide({ learning: () => withAnswer({ approvals: 1 }) });
    expect(asked).toMatchObject({ action: 'ask', learning: { keys: [...KEYS, ANSWER], teaches: true, approvals: 0, answer: { approvals: 1 } } });
    expect(asked.pieces.at(-1))
      .toBe('learning: 0 of 3 approvals for this address, 1 of 3 for this answer; at 3 either way, it goes without asking for 30 days');
    expect(decide({ learning: () => withAnswer({ approvals: 2 }) }).pieces.at(-1)).toBe('learning: 0 of 3 approvals for this address, 2 of 3'
      + ' for this answer; approving this one teaches the answer: any reply drawing on the same notes and records goes without asking for'
      + ' 30 days');
    expect(decide({ learning: () => withAnswer({}, { approvals: 2 }) }).pieces.at(-1)).toBe('learning: 2 of 3 approvals for this address,'
      + ' 0 of 3 for this answer; approving this one teaches this address: the next reply to it goes without asking for 30 days');
    const learned = decide({ learning: () => withAnswer({ learned: true }) });
    expect(learned).toMatchObject({ action: 'run', learning: { keys: [...KEYS, ANSWER], teaches: true, learned: true, answer: { learned: true } } });
    expect(learned.pieces.at(-1)).toBe('learned: you approved this answer 3 times (replies from the same notes and records), so it goes without asking');
    // Learned for its address, it is named as part 1 names it.
    const byAddress = decide({ learning: () => withAnswer({}, { learned: true }) });
    expect(byAddress).toMatchObject({ action: 'run', learning: { learned: true } });
    expect(byAddress.learning).not.toHaveProperty('answer');
    expect(byAddress.pieces.at(-1)).toBe('learned: you approved it 3 times for this address, so it goes without asking');
    // In rehearsal it still asks.
    const rehearsed = decide({ rehearsal: true, learning: () => withAnswer({ learned: true }) });
    expect(rehearsed).toMatchObject({ action: 'ask', learning: { learned: true, answer: { learned: true } } });
    expect(rehearsed.pieces).toContain(
      'learned: you approved this answer 3 times (replies from the same notes and records); once Auto is on, it goes without asking',
    );
    // Every line fits an ask's message, which clips a row's value at 200 characters (`HELD_DETAIL_VALUE_CLIP`).
    for (const rehearsal of [false, true]) {
      for (const each of [
        learning({ approvals: 2 }), learning({ per: 'call', approvals: 1 }), withAnswer({ approvals: 2 }), withAnswer({}, { approvals: 2 }),
        withAnswer({ approvals: 1 }, { approvals: 1 }),
      ]) {
        const piece = decide({ rehearsal, learning: () => each }).pieces.find((one) => one.startsWith('learning: '))!;
        expect(piece.slice('learning: '.length).length, piece).toBeLessThanOrEqual(200);
      }
      for (const each of [learning({ learned: true }), withAnswer({ learned: true })]) {
        const piece = decide({ rehearsal, learning: () => each }).pieces.find((one) => one.startsWith('learned: '))!;
        expect(piece.slice('learned: '.length).length, piece).toBeLessThanOrEqual(200);
      }
    }
    // What asks every time keeps the answer's key with the address's, teaching neither, so its Deny resets both.
    expect(decide({ tighten: { ownerAlwaysAsks: 'Always ask, set for this op' }, learning: () => withAnswer({ learned: true }) }).learning)
      .toEqual({ keys: [...KEYS, ANSWER] });
  });
});

describe('D-410 slice 7, part 3 — a rule in the owner\'s words, as its page and Contracts list it (§17.1)', () => {
  const titles: Record<string, string> = { 'm-hours': 'When we answer email', 'm-ship': 'Shipping times', 'm-fees': 'Late fees' };
  const names = { note: (memory_id: string) => titles[memory_id] };

  it('a reply is learned per address, and says to whom; a task as its kind', () => {
    expect(aiAutomationLearnedWhat({ op: 'case.reply', recipient: 'ana@shop.example' }, names)).toBe('Replies to ana@shop.example');
    expect(aiAutomationLearnedWhat({ op: 'tier1:work.create:task' }, names)).toBe('Tasks it makes for you');
    expect(aiAutomationLearnedWhat({ op: 'tier1:work.create:note' }, names)).toBe('New notes it makes for you');
    expect(aiAutomationLearnedWhat({ op: 'tier1:work.create:asset:passport' }, names)).toBe('New assets it makes for you (passport)');
  });

  it('an answer names its notes by title and its lookups by what they find; a note removed since is said to be', () => {
    const answer = (notes: string[], lookups: string[] = []) => ({ op: 'case.reply#answer', answer: { notes, lookups } });
    expect(aiAutomationLearnedWhat(answer(['m-hours']), names)).toBe('Replies drawn from your note “When we answer email”');
    expect(aiAutomationLearnedWhat(answer(['m-hours', 'm-ship']), names))
      .toBe('Replies drawn from your notes “When we answer email” and “Shipping times”');
    expect(aiAutomationLearnedWhat(answer(['m-fees', 'm-hours', 'm-ship']), names))
      .toBe('Replies drawn from your notes “Late fees”, “When we answer email” and “Shipping times”');
    expect(aiAutomationLearnedWhat(answer(['m-hours'], ['shopify_orders']), names))
      .toBe('Replies drawn from your note “When we answer email”, and their Shopify orders');
    expect(aiAutomationLearnedWhat(answer([], ['shopify_customer', 'shopify_orders']), names))
      .toBe('Replies drawn from their Shopify customer record, and their Shopify orders');
    expect(aiAutomationLearnedWhat(answer(['m-gone', 'm-hours', 'm-lost']), names))
      .toBe('Replies drawn from your note “When we answer email”, and 2 notes since removed');
    expect(aiAutomationLearnedWhat(answer(['m-gone']), names)).toBe('Replies drawn from a note since removed');
    // A title that is only spaces names nothing, as a removed note does; a lookup this server does not declare is said so.
    expect(aiAutomationLearnedWhat(answer(['m-blank']), { note: () => '   ' })).toBe('Replies drawn from a note since removed');
    expect(aiAutomationLearnedWhat(answer([], ['crm_people']), names))
      .toBe('Replies drawn from a lookup of their records Recued cannot name now');
    expect(aiAutomationLookupWords('shopify_orders')).toBe('their Shopify orders');
    expect(aiAutomationLookupWords('crm_people')).toBeUndefined();
  });

  it('a call it cannot open or name is said to be one Recued cannot show now, never guessed', () => {
    expect(AI_AUTOMATION_LEARNED_UNSHOWN).toBe('An action Recued cannot show now');
    for (const atom of [
      null, { op: 'case.reply' }, { op: 'case.reply#answer' }, { op: 'case.reply#answer', answer: { notes: [], lookups: [] } },
      { op: 'tier1:work.create' }, { op: 'tier1:calendar.create:local' }, { op: 'tier1:nonsense' }, { op: 'mail.send' },
    ]) {
      expect(aiAutomationLearnedWhat(atom, names), JSON.stringify(atom)).toBe(AI_AUTOMATION_LEARNED_UNSHOWN);
    }
  });

  it('where it holds is said as an ask\'s kind is: its term, or its rank, in its case\'s rank', () => {
    expect(aiAutomationLearnedWhere({ action_rank: 4, incident_rank: 'routine', term: 'reply' })).toBe('Reply, in Routine cases');
    expect(aiAutomationLearnedWhere({ action_rank: 2, incident_rank: 'normal', term: 'create_inside' })).toBe('Create inside, in Normal cases');
    expect(aiAutomationLearnedWhere({ action_rank: 3, incident_rank: 'important', term: null })).toBe('Rank 3 of 5, in Important cases');
    expect(aiAutomationLearnedWhere({ action_rank: 3, incident_rank: 'unheard', term: 'no_such_term' })).toBe('Rank 3 of 5');
  });

  it('What it does says how many rules its approvals taught it, or that it could not read them; nothing when not told', () => {
    const facts: AiAutomationWhatFacts = {
      automation_id: 'dsh_desk', name: 'Front desk', settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' },
      dish_on: true, sources: { all: true, mailboxes: [], triggers: 1, triggers_on: 1, filtered: false },
      knowledge: { found: 0, deleted: 0 }, lookups: [], data_apps: [], model_set_up: true,
      calls: { read: 0, total: 0, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 0 } },
      ask_channels: [], paused_all: { ai: false, server: false }, others: [], starts: { kinds: [], recipes: [], deeper: false }, now: 1,
    };
    const line = (learned?: AiAutomationWhatFacts['learned']) => aiAutomationWhatItDoes({ ...facts, ...(learned !== undefined ? { learned } : {}) })
      .sections.flatMap((section) => section.lines.map((one) => ({ section: section.key, ...one }))).find((one) => one.key === 'learned');
    expect(line()).toBeUndefined();
    expect(line(0)).toMatchObject({ section: 'on_its_own', text: expect.stringMatching(/^It has learned nothing yet\./u) });
    expect(line(1)?.text).toBe('Your approvals have taught it 1 rule. Once Auto is on, it lets one kind of action go without asking,'
      + ' until it lapses 30 days after it was learned.');
    expect(line(2)?.text).toMatch(/^Your approvals have taught it 2 rules\. Once Auto is on, each lets one kind of action/u);
    expect(line('unreadable')).toMatchObject({ text: 'Recued could not read what it has learned.', unreadable: true });
  });
});
