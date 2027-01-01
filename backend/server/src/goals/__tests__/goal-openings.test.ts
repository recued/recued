/** D-419 §5.13 — what a goal's turn finds read before its model starts: the emails that came in for it since its last turn,
 *  and the last thing it kept. The real goals over the real store of what is read from mail. */
import { describe, expect, it } from 'vitest';

import { GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_RECORD_TOOL, GOAL_RESULT_TOOL, type GoalDraft, type GoalEntry, type GoalResult } from '@recued/contracts';

import { goalOpeningCalls, goalOpenings } from '../goal-openings.js';
import type { GoalActKept } from '../goal-store.js';
import { inbox, QUOTES } from './goal-inbox.js';
import { at, world, WORKS, type Turned } from './goal-world.js';

const WOKEN: GoalDraft = { ...WORKS, automations: [], work: { ...WORKS.work!, wakes_on: [{ type: 'custom_quotes', where: { answer: 'yes' } }] } };
const WAIT = { next: 'wait', then: 'See who has paid', waiting_for: 'Acme to answer', until: '2027-01-10' };
const waits: Turned = async (_turn, call) => { await call(GOAL_END_TOOL, WAIT); };
const reads = (...ids: string[]) => ids.map((record_id) => ({ tool: 'mail.read', args: { slug: 'work', record_id } }));

/** A goal that emails of a kind wake, with its first turn done, and the emails a test lets come in. */
const woken = async (first: Turned = waits, still = false) => {
  const clock = { now: at('2027-01-04', '08:00') }; const mail = inbox([QUOTES], clock);
  // `still`: what comes in and the turn it starts are of one moment. Otherwise each thing that happens takes one.
  const one = world({ mail: mail.numbers, now: () => (still ? clock.now : clock.now += 1) });
  Object.defineProperty(one.state, 'now', { get: () => clock.now, set: (now: number) => { clock.now = now; } });
  one.state.turn = first; await one.started(WOKEN); await one.tick(); one.state.turn = waits; clock.now += 60_000;
  const comes = async (...ids: string[]): Promise<void> => {
    for (const id of ids) { clock.now += 1_000; mail.came(id, '2027-01-04T08:00', { answer: 'yes' }); one.service.mailFact(mail.event(id)); }
    await one.settled();
  };
  return { ...one, mail, clock, comes, opens: () => one.state.turns.map(({ opens }) => opens) };
};

describe('D-419 §5.13 — what is read for a goal\'s turn before it starts', () => {
  it.each([false, true])('the email that woke it, then the last thing it kept; for its first turn, nothing (in one moment: %s)', async (still) => {
    let result_id = '';
    const one = await woken(async (_turn, call) => {
      await call(GOAL_KEEP_TOOL, { title: 'Call list', text: '- Acme' });
      ({ result_id } = (await call(GOAL_KEEP_TOOL, { title: 'Who said yes', text: '- Bolt' })).result as { result_id: string }); await call(GOAL_END_TOOL, WAIT);
    }, still);
    await one.comes('a');
    expect(one.opens()).toEqual([[], [...reads('a'), { tool: GOAL_RESULT_TOOL, args: { result_id } }]]);
    // A turn that starts for something else has only what it kept: it has heard of that email.
    await one.service.tell('goal_00001', 'Any news?'); await one.settled();
    expect(one.opens().at(-1)).toEqual([{ tool: GOAL_RESULT_TOOL, args: { result_id } }]);
  });

  it('an answer to an email it sent, which is the same one where its owner named that kind too', async () => {
    const TO = 'billing@acme.example'; let asked = '';
    const one = await woken(async (_turn, call) => {
      await call(GOAL_RECORD_TOOL); asked = (await call(GOAL_EMAIL_TOOL, { to: TO, subject: 'Our quote', text: 'Do you say yes to our quote?' })).asked!; await call(GOAL_END_TOOL, WAIT);
    });
    await one.answer(asked, true); await one.settled(); one.clock.now += 60_000;
    one.box.back[TO] = { slug: 'work', record_id: 'a', subject: 'Yes', from: TO, received_at: one.clock.now }; one.service.mailCame(); await one.comes('a');
    expect(one.opens().slice(1).flat()).toEqual(expect.arrayContaining(reads('a')));
    for (const opens of one.opens()) expect(opens.length).toBeLessThan(2);
  });

  it.each<[string, (one: Awaited<ReturnType<typeof woken>>) => Promise<void>]>([
    ['failed', async (one) => { one.state.turn = () => ({ kind: 'failed' }); await one.comes('a'); one.state.turn = waits; await one.tick(3_600_000); }],
    ['was stopped by a pause', async (one) => {
      one.state.turn = async () => { await one.service.pause('goal_00001', one.goal().revision, true); return { kind: 'stopped' }; };
      await one.comes('a'); one.state.turn = waits; await one.service.pause('goal_00001', one.goal().revision, false); await one.settled();
    }],
  ])('⛔ after a turn that %s the next one has the email too, in its record as well', async (_how, run) => {
    const one = await woken(); await run(one);
    const before = one.state.turns.length; let record: Record<string, unknown> | undefined;
    expect(one.opens().slice(1)).toEqual([reads('a'), reads('a')]);
    // That one came to its end, so the email is no news any more.
    one.state.turn = async (_turn, call) => { record = (await call(GOAL_RECORD_TOOL)).result; await call(GOAL_END_TOOL, WAIT); };
    await one.service.tell('goal_00001', 'Any news?'); await one.settled();
    expect(one.opens().slice(before)).toEqual([[]]); expect(JSON.stringify(record)).not.toContain('record_id \\"a\\"');
  });

  it('⛔ after a turn that its server cut short, the next one has the email and the record says where it is', async () => {
    const one = await woken(); one.state.turn = () => ({ kind: 'cut' }); await one.comes('a'); await one.service.dispose();
    const next = world({ mail: one.mail.numbers }, one.file); next.state.now = one.clock.now + 60_000; let record: Record<string, unknown> | undefined;
    next.state.turn = async (_turn, call) => { record = (await call(GOAL_RECORD_TOOL)).result; await call(GOAL_END_TOOL, WAIT); };
    await next.tick();
    expect(next.state.turns.map(({ opens }) => opens)).toEqual([reads('a')]); expect(JSON.stringify(record?.lately)).toContain('record_id \\"a\\"');
  });

  it('⛔ one that came in while a turn ran and that this turn read is not read for the next; one it did not read is', async () => {
    const one = await woken(); let come = true;
    one.state.turn = async (_turn, call) => {
      if (come) {
        come = false;
        for (const id of ['b', 'c']) { one.mail.came(id, '2027-01-04T08:00', { answer: 'yes' }); one.service.mailFact(one.mail.event(id)); }
        one.state.seen.push({ tool_name: 'mail.read', result: { record_id: 'b' } });
      }
      await call(GOAL_END_TOOL, WAIT);
    };
    await one.comes('a'); await one.settled();
    expect(one.opens().slice(1)).toEqual([reads('a'), reads('c')]);
  });

  it('⛔ a goal that may read the mail no more is read none of it', async () => {
    const one = await woken(); one.state.runs = true; await one.service.pause('goal_00001', one.goal().revision, true); await one.comes('a');
    await one.service.save({ goal_id: 'goal_00001', revision: one.goal().revision, draft: { ...WORKS, automations: [], work: { ...WORKS.work!, uses: { kinds: [], packs: ['recued-core.invoice-book'] } } } });
    await one.service.pause('goal_00001', one.goal().revision, false); await one.settled();
    expect(one.opens().slice(1).flat()).toEqual([]); expect(one.state.turns.length).toBeGreaterThan(1);
  });
});

describe('D-419 §5.13 — which of them', () => {
  const entry = (record_id: string, when: number): GoalEntry => ({ entry_id: record_id, at: when, kind: 'email', text: 'An email came in.', email: { slug: 'work', record_id, thing_id: 't' } });
  const act = (record_id: string, over: Partial<GoalActKept> = {}): GoalActKept => ({ act_id: record_id, goal_id: 'g', wake_id: 'w', at: 1, kind: 'ask', state: 'done', ref: 'r', text: 'Email', targets: [],
    came_back: { slug: 'work', record_id, from: 'a@b.example', subject: 'Re', received_at: 5 }, ...over });
  const result = (result_id: string, over: Partial<GoalResult> = {}): GoalResult => ({ result_id, at: 1, title: result_id, text: 'Text', ...over } as GoalResult);
  const open = (over: Partial<Parameters<typeof goalOpenings>[0]>) => goalOpenings({ mail: true, acts: [], trail: [], results: [], since: undefined, read: [], ...over });

  it('the three newest emails, as they came in, each once', () => {
    expect(open({ trail: [entry('e', 50), entry('d', 40), entry('c', 30), entry('b', 20)], acts: [act('d', { came_back_at: 40 }), act('a', { came_back_at: 10 })] })).toEqual(reads('c', 'd', 'e'));
  });
  it('an answer counts from when Recued saw it, which can be long after it came; one kept before that was known, from when it came', () => {
    expect(open({ acts: [act('late', { came_back_at: 20 })], since: 10 })).toEqual(reads('late'));
    expect(open({ acts: [act('old')], since: 10 })).toEqual([]); expect(open({ acts: [act('old')], since: 4 })).toEqual(reads('old'));
  });
  it('⛔ none with a tool its owner turned off for their AI; the record comes first, whatever else there is', () => {
    const record = { tool: GOAL_RECORD_TOOL, args: {} }; const page = { tool: GOAL_RESULT_TOOL, args: { result_id: 'new' } };
    expect(goalOpeningCalls([...reads('a'), page], () => true)).toEqual([record, ...reads('a'), page]);
    expect(goalOpeningCalls([...reads('a'), page], (tool) => tool !== 'mail.read')).toEqual([record, page]); expect(goalOpeningCalls([], () => true)).toEqual([record]);
  });
  it('the page it wrote last, also where that was an older one, and never an answer from the web', () => {
    expect(open({ results: [result('web', { at: 9, web: true }), result('new', { at: 5 }), result('old', { at: 2, changed_at: 7 })] })).toEqual([{ tool: GOAL_RESULT_TOOL, args: { result_id: 'old' } }]);
    expect(open({ results: [result('web', { at: 9, web: true })] })).toEqual([]);
  });
});
