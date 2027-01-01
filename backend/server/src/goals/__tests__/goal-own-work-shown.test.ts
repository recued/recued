/** D-419 slice 3 (§5.10) — a goal's own work as its page has it and as the owner's Chat reads it (`goal.read`): what it is at,
 *  what it waits for, what it gave and left them, and what holds it back. Each is read from the same standing, so the two
 *  cannot tell its owner different things. */
import { GOAL_END_TOOL, GOAL_EMAIL_TOOL, GOAL_KEEP_TOOL, GOAL_TASK_TOOL } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { goalOwnWorkFacts } from '../goal-chat-work.js';
import { at, DRAFT, TZ, wait, WORKS, world, YES_NO } from './goal-world.js';

const WAITS = { next: 'wait', then: 'Read what Berg answered', waiting_for: 'Berg to answer', until: '2027-01-03' };
const EMAIL = { to: 'billing@acme.example', subject: 'Invoice 2031', text: 'Hello, invoice 2031 is open.' };
const shown = async (one: ReturnType<typeof world>) => { const page = await one.service.page('goal_00001'); return { page, facts: goalOwnWorkFacts(page, TZ).own_work as Record<string, unknown> }; };

describe('D-419 — a goal\'s own work, on its page and in Chat', () => {
  it('what it left and gave, what it waits for, and when it looks again', async () => {
    const one = world(); const { started, state, tick } = one;
    state.turn = async (_turn, call) => {
      await call(GOAL_KEEP_TOOL, { title: 'Call list', text: 'Acme, then Berg' }); await call(GOAL_TASK_TOOL, { title: 'Call Acme' });
      await call(GOAL_EMAIL_TOOL, EMAIL); await call(GOAL_END_TOOL, WAITS);
    };
    await started(WORKS); await tick();
    const { page, facts } = await shown(one);
    expect(page.work).toMatchObject({ state: 'waiting', turns_today: 1, turns_allowed: 10, chat_session_id: 'goal_goal_00001', results: [{ title: 'Call list', text: 'Acme, then Berg' }],
      acts: expect.arrayContaining([expect.objectContaining({ kind: 'task', text: 'Call Acme', state: 'waiting', task_id: expect.stringMatching(/^task:/u) }), expect.objectContaining({ kind: 'ask', state: 'waiting' })]) });
    // What it asked stands with what its automations wait for, as its own.
    expect(page.waits).toEqual([{ ask_id: 'ask_run_goal_1', text: 'As its approval says it', since: expect.any(Number) }]);
    expect(page.reads).toEqual(['Your mail', 'Invoice Book', 'What its automations find']);
    expect(facts).toEqual({ now: 'Waiting.', its_note_of_what_comes_next: 'Read what Berg answered', waits_for: 'Berg to answer', looks_again: '3 January',
      reads_by_itself: ['Your mail', 'Invoice Book', 'What its automations find'], ai_turns_today: '1 of 10', tasks_it_gave_the_user: ['Call Acme'], prepared_on_its_page: ['Call list'] });
  });

  it('beside its automations\' steps, the oldest first, each under whose it is', async () => {
    const one = world(); const { started, state, tick } = one;
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: true, stuck: [], waiting: [wait({ since: at('2027-01-01', '09:00') })] };
    state.turn = async (_turn, call) => { await call(GOAL_EMAIL_TOOL, { ...EMAIL, to: 'billing@berg.example' }); await call(GOAL_END_TOOL, WAITS); };
    state.now = at('2027-01-01', '10:00'); await started(WORKS); await tick();
    expect((await shown(one)).page.waits.map((waiting) => waiting.automation)).toEqual(['dish:dsh_remind', undefined]);
  });

  it('while it works, before it does, and when one that failed is tried again', async () => {
    const one = world(); const { started, state, tick } = one; let during: unknown;
    await started(WORKS); expect((await shown(one)).facts.now).toBe('About to work on it.');
    state.turn = async () => { during = (await shown(one)).facts.now; return { kind: 'failed' }; };
    await tick(); expect(during).toBe('Working on it now.');
    const { page } = await shown(one);
    expect(page.work).toMatchObject({ state: 'next', next_at: state.now + 3_600_000 });
  });

  // Measured 2026-12-26: with its note beside that, deepseek-flash told the owner in 12 of 12 answers that the goal waits for the yes
  // they had given, and Agnes in 2 of 4. Without the note neither did, in 36.
  it('⛔ an answer no turn of its has read: by when it takes that up, and not its note, which may still ask for it', async () => {
    const one = world(); const { started, state, tick, answer, settled, service, goal } = one;
    state.turn = async (_turn, call) => { await call(GOAL_EMAIL_TOOL, EMAIL); await call(GOAL_END_TOOL, { ...WAITS, waiting_for: 'your yes to the email to Acme' }); };
    await started(WORKS); await tick(); await answer('run_goal_1', true); await settled();
    const { page, facts } = await shown(one);
    expect(page.work!.takes_up_by).toBe(at('2027-01-02', '08:00'));
    expect(facts).toEqual({ now: 'Waiting.', comes_next: 'The user has answered something since its last turn. Recued takes that up when it works on this goal again, on 2 January at the latest.',
      reads_by_itself: ['Your mail', 'Invoice Book', 'What its automations find'], ai_turns_today: '1 of 10' });
    // Paused, nothing takes it up on that day.
    await service.pause('goal_00001', goal().revision, true); expect((await shown(one)).facts).not.toHaveProperty('comes_next');
  });

  it('what holds it back, instead of saying it waits', async () => {
    const one = world(); const { started, state, tick, service, goal } = one;
    state.turn = async (_turn, call) => { await call(GOAL_END_TOOL, WAITS); };
    await started(WORKS); await tick(); await service.pause('goal_00001', goal().revision, true);
    const { page, facts } = await shown(one);
    expect(page.work!.held_back).toBe('paused'); expect(facts.now).toBe('You paused its work. Recued still watches its number and its automations.');
    // What it waits for is still there for when it goes on.
    expect(facts.waits_for).toBe('Berg to answer');
  });

  it('more than a few results are counted, not listed; a done task is not one to do', async () => {
    const one = world(); const { started, state, tick } = one;
    state.turn = async (_turn, call) => { for (let n = 1; n <= 7; n += 1) await call(GOAL_KEEP_TOOL, { title: `List ${String(n)}`, text: 'x' }); await call(GOAL_TASK_TOOL, { title: 'Call Acme' }); await call(GOAL_END_TOOL, WAITS); };
    await started(WORKS); await tick();
    const { facts, page } = await shown(one);
    expect(facts.prepared_on_its_page).toHaveLength(5); expect(facts.more_prepared).toBe(2);
    state.turn = async (_turn, call) => { await call(GOAL_END_TOOL, WAITS); };
    state.tasks[page.work!.acts.find((act) => act.kind === 'task')!.task_id!] = 'done'; await tick(3_600_000);
    expect((await shown(one)).facts).not.toHaveProperty('tasks_it_gave_the_user');
  });

  it('⛔ one that only watches says so, and one that is over says nothing of it', async () => {
    const one = world(); await one.started(DRAFT); await one.tick();
    const { page, facts } = await shown(one);
    expect(page.work).toBeUndefined(); expect(facts).toMatch(/^None: Recued only watches it\. So nothing reads what the user would tell it\./u);
    const two = world(); await two.started({ ...YES_NO, work: WORKS.work! }); await two.tick(); await two.service.end('goal_00001', two.goal().revision);
    expect((await two.service.page('goal_00001')).work?.held_back).toBeUndefined();
  });
});
