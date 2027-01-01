/** D-419 slice 3 — the rules of a goal's own work that the server, the page and Chat share (D-419 §5.7–§5.9):
 *  what a turn may call and what of it asks, whose source it is, how its owner sets it, and which AI it can use. */
import { describe, expect, it } from 'vitest';

import { isExecutionSource, type ExecutionSource } from '../commits.js';
import { goalTurnSource, goalWakeOf, isGoalTurnSource, type GoalSourceContext, type GoalUseKind } from '../goal-source.js';
import {
  GOAL_ONLY_TOOL_ENTRIES, GOAL_QUOTA_DEFAULT, GOAL_SUGGESTS, goalAddressRefused, goalCallAsks, goalModelIssue, goalModelStart, goalOnlyToolEntriesFor, goalTurnAdmitsTool, goalUsesNames,
  goalUsesAll, goalUsesBeyond, goalWorkStart, isGoalOnlyTool, parseGoalWork, type GoalPackChoice,
} from '../goal-work.js';
import { tier1CallTitle } from '../grant-switch-guide.js';
import type { PromptModelOption, PromptModelOptions } from '../prompt-schedule.js';

const goal = (kinds: readonly GoalUseKind[] = [], packs: readonly string[] = []): GoalSourceContext => ({ goal_id: 'g1', wake_id: 'w1', uses: { kinds, packs } });
const OP = 'recued_op_recued-core.airtable.record.create';
const OWN = ['goal.record', 'goal.keep_result', 'goal.read_result', 'goal.add_task', 'goal.take_back', 'goal.automations', 'goal.end_turn'];
/** Some of what the owner's own Chat can call, and what a page or an email may ask for. */
const ELSEWHERE = ['mail.send', 'mail.move', 'work.create', 'work.update', 'schedule.create', 'goal.read', 'goal.start', 'goal.tell', 'goal.stop', 'http.get', 'web.search', 'web.read', 'memory.search',
  'memory.save', 'data.search', 'situation.read', 'recipe.run', 'browser.open', 'pair.revoke', 'connection.create', '', 'goal.record ', 'constructor'];

describe('⛔ what a goal\'s turn may call', () => {
  it('its own tools alone when its owner ticked nothing, and never what lies outside its list, whatever they ticked', () => {
    const all = goal(['mail', 'calendar', 'files', 'contacts'], ['recued-core.airtable']);
    for (const tool of OWN) expect(goalTurnAdmitsTool(goal(), tool), tool).toBe(true);
    for (const tool of [...ELSEWHERE, 'mail.search', 'calendar.search', 'file.search', 'contact.read', 'goal.send_email', 'tools.search', OP]) expect(goalTurnAdmitsTool(goal(), tool), tool).toBe(false);
    for (const tool of ELSEWHERE) expect(goalTurnAdmitsTool(all, tool), tool).toBe(false);
  });

  it.each<[GoalUseKind, readonly string[], readonly string[]]>([
    ['mail', ['mail.search', 'mail.read'], ['goal.send_email']],
    ['calendar', ['calendar.search'], ['calendar.create', 'calendar.update']],
    ['files', ['file.search', 'document.search', 'document.read'], []],
    ['contacts', ['contact.search', 'contact.read'], ['contact.write']],
    ['web', ['goal.look_up'], []],
  ])('%s: it reads there by itself, and each change there asks', (kind, reads, asks) => {
    for (const tool of [...reads, ...asks]) expect(goalTurnAdmitsTool(goal([kind]), tool), tool).toBe(true);
    // Whatever the tool says of itself.
    for (const said of ['read', 'write', 'unknown'] as const) {
      for (const tool of reads) expect(goalCallAsks(tool, said), tool).toBe(false);
      for (const tool of asks) expect(goalCallAsks(tool, said), tool).toBe(true);
    }
    const others = (['mail', 'calendar', 'files', 'contacts', 'web'] as const).filter((one) => one !== kind);
    for (const tool of [...reads, ...asks]) expect(goalTurnAdmitsTool(goal(others), tool), tool).toBe(false);
  });

  it('a ticked pack\'s own actions, never those of one whose name begins the same; each asks unless it is known to read', () => {
    expect(goalTurnAdmitsTool(goal([], ['recued-core.airtable']), OP)).toBe(true);
    for (const pack of ['recued-core.air', 'recued-core.airtable-two', 'other.airtable']) expect(goalTurnAdmitsTool(goal([], [pack]), OP), pack).toBe(false);
    expect([goalCallAsks(OP, 'read'), goalCallAsks(OP, 'write'), goalCallAsks(OP, 'unknown')]).toEqual([false, true, true]);
    // The lookup only finds what it may use, and comes with a pack.
    expect([goalTurnAdmitsTool(goal(['mail']), 'tools.search'), goalTurnAdmitsTool(goal([], ['recued-core.airtable']), 'tools.search')]).toEqual([false, true]);
  });

  it('⛔ a turn that looks something up has the web\'s own actions, and nothing of its goal\'s or of its owner\'s', () => {
    const SEARCH = 'recued_op_recued-core.tavily.search.create'; const looks = (kinds: readonly GoalUseKind[] = [], packs = ['recued-core.tavily']): GoalSourceContext => ({ ...goal(kinds, packs), looks_up: true });
    expect(goalTurnAdmitsTool(looks(), SEARCH)).toBe(true); expect(goalOnlyToolEntriesFor(looks())).toEqual([]);
    // Nor what the owner's account at that service holds.
    for (const theirs of ['usage.read', 'research.read', 'search.create.more']) expect(goalTurnAdmitsTool(looks(), `recued_op_recued-core.tavily.${theirs}`), theirs).toBe(false);
    for (const tool of [...OWN, ...ELSEWHERE, 'goal.look_up', 'goal.send_email', 'mail.search', 'contact.read', 'tools.search', OP]) {
      expect(goalTurnAdmitsTool(looks(), tool), tool).toBe(false);
      // Nor when its source says more than the host ever gives such a turn.
      expect(goalTurnAdmitsTool(looks(['mail', 'calendar', 'files', 'contacts', 'web'], ['recued-core.airtable']), tool), tool).toBe(false);
    }
    // And no other turn of the goal has the web's, though it may ask it.
    expect(goalTurnAdmitsTool(goal(['web'], ['recued-core.tavily']), SEARCH)).toBe(false);
  });

  it('what is not known here asks, and what stays with its owner does not', () => {
    for (const tool of ['anything.else', 'mail.send', '']) expect(goalCallAsks(tool, 'read'), tool).toBe(true);
    for (const tool of OWN) expect(goalCallAsks(tool, 'write'), tool).toBe(false);
  });

  it('⛔ suggests an automation whatever its owner ticked, and asks each time; never where it looks something up', () => {
    expect(goalTurnAdmitsTool(goal(), 'goal.suggest')).toBe(true); expect(goalTurnAdmitsTool({ ...goal(), looks_up: true }, 'goal.suggest')).toBe(false);
    for (const said of ['read', 'write', 'unknown'] as const) expect(goalCallAsks('goal.suggest', said), said).toBe(true);
    const titles = [['add', 'Add'], ['change', 'Change'], ['switch_on', 'Switch on'], ['switch_off', 'Switch off']] as const; expect(titles.map(([one]) => one)).toEqual(GOAL_SUGGESTS);
    for (const [one, verb] of titles) expect(tier1CallTitle('goal.suggest', { do: one, automation: 'Chase invoices' })).toBe(`${verb} the automation “Chase invoices”`);
    expect(tier1CallTitle('goal.suggest', { do: 'constructor' })).toBe('Change the automation');
  });

  it('writing an email is offered with mail, and every tool only a goal has is known as one', () => {
    expect(goalOnlyToolEntriesFor(goal()).map((entry) => entry.name)).toEqual([...OWN.slice(0, -1), 'goal.suggest', 'goal.end_turn']);
    expect(goalOnlyToolEntriesFor(goal(['mail'])).map((entry) => entry.name)).toContain('goal.send_email');
    expect(GOAL_ONLY_TOOL_ENTRIES.every((entry) => isGoalOnlyTool(entry.name))).toBe(true);
    expect(['goal.read', 'goal.start', 'goal.tell'].some(isGoalOnlyTool)).toBe(false);
  });

  it('⛔ a price in such an email is the owner\'s own: where none is known, its AI makes none up and leaves them a task to decide it', () => {
    expect(GOAL_ONLY_TOOL_ENTRIES.find((entry) => entry.name === 'goal.send_email')!.description).toContain('Any price, discount or promise in it is the user\'s own: one you have'
      + ' read, or that they told you. When one is missing, do not make it up: leave them a task to decide it, with what you would propose, and write the email once they have.');
  });
});

describe('⛔ whose turn it is', () => {
  const source = goalTurnSource(goal(['mail']), { chat_session_id: 'goal_g1', turn_id: 't1' });
  it('is whole or none: nothing else a source can carry stands beside its goal', () => {
    expect(isExecutionSource(source)).toBe(true); expect(goalWakeOf(source)).toEqual(goal(['mail'])); expect(isGoalTurnSource(source)).toBe(true);
    expect(goalWakeOf({ ...source, goal: { ...source.goal, looks_up: true } })).toMatchObject({ looks_up: true });
    for (const beside of [{ contract_id: 'owner' }, { source_recipe: 'x' }, { trigger_id: 'x' }, { dish_id: 'x' }, { ai_automation: { automation_id: 'a', case_id: 'c' } }]) {
      expect(isExecutionSource({ ...source, ...beside }), JSON.stringify(beside)).toBe(false);
    }
    for (const broken of [{ goal: {} }, { goal: { ...source.goal, uses: { kinds: ['sms'], packs: [] } } }, { goal: { ...source.goal, uses: { kinds: [], packs: ['../x'] } } }, { goal: { ...source.goal, looks_up: 'no' } }, { turn_id: undefined }, { chat_session_id: 7 }, { actor: 'user_self' }]) {
      expect(isExecutionSource({ ...source, ...broken }), JSON.stringify(broken)).toBe(false);
    }
  });
  it('is never read from another door that says it works for a goal', () => {
    for (const said of [{ channel: 'mcp', actor: 'contracted_user', agent_id: 'a', mcp_token_id: 't', contract_id: 'c' }, { channel: 'chat', actor: 'user_self', chat_session_id: 'cs1', user_id: 'owner' },
      { channel: 'schedule', actor: 'system', schedule_id: 's' }, { channel: 'reactive', actor: 'contracted_user', event_kind: 'goal.turn' }]) {
      expect(goalWakeOf({ ...said, goal: source.goal } as unknown as ExecutionSource), said.channel).toBeUndefined();
    }
    expect(goalWakeOf(undefined)).toBeUndefined(); expect(isGoalTurnSource('goal.turn')).toBe(false);
  });
  it('is told what to do about an address it read nowhere, by what it can do', () => {
    expect(goalAddressRefused(['https://a.example/x'])).toMatch(/^Not done: "https:\/\/a\.example\/x" is a web address you read nowhere\..*leave this to the user as a task\.$/u);
    expect(goalAddressRefused(['a.example/x', 'b.example/y'], true)).toMatch(/^Not done: "a\.example\/x", "b\.example\/y" are web addresses you read nowhere\..*Search for the page you need\.$/u);
  });
});

describe('how its owner sets it', () => {
  const WORK = { uses: { kinds: ['contacts', 'mail'], packs: ['recued-core.b', 'recued-core.a'] }, quota: { turns: 10, past: 'ask' } };
  it('keeps what they chose, in one order whatever order they ticked it in', () => {
    expect(parseGoalWork(WORK)).toEqual({ value: { uses: { kinds: ['mail', 'contacts'], packs: ['recued-core.a', 'recued-core.b'] }, quota: { turns: 10, past: 'ask' } } });
    expect(parseGoalWork({ ...WORK, quota: { turns: 200, past: 'keep_going' }, model: 'account_pool' })).toMatchObject({ value: { model: 'account_pool' } });
  });
  it.each<[string, unknown, RegExp]>([
    ['no choice at all', undefined, /works on this goal, or only watches it/u],
    ['something the page has no field for', { ...WORK, approves: true }, /works on this goal, or only watches it/u],
    ['a kind that is none', { ...WORK, uses: { kinds: ['sms'], packs: [] } }, /from the list/u],
    ['the same twice', { ...WORK, uses: { kinds: ['mail', 'mail'], packs: [] } }, /from the list/u],
    ['a pack that is no pack\'s name', { ...WORK, uses: { kinds: [], packs: ['airtable'] } }, /from the list/u],
    ['more packs than one goal can use', { ...WORK, uses: { kinds: [], packs: Array.from({ length: 201 }, (_, index) => `recued-core.p${String(index)}`) } }, /at most 200 packs/u],
    ['no turns', { ...WORK, quota: { turns: 0, past: 'ask' } }, /from 1 to 200/u],
    ['too many turns', { ...WORK, quota: { turns: 201, past: 'ask' } }, /from 1 to 200/u],
    ['half a turn', { ...WORK, quota: { turns: 2.5, past: 'ask' } }, /from 1 to 200/u],
    ['nothing said of what comes past them', { ...WORK, quota: { turns: 5 } }, /used up/u],
    ['a model that is not on the list', { ...WORK, model: 'gpt' }, /model from the list/u],
  ])('⛔ refuses %s, in a sentence for the form', (_name, raw, says) => {
    const parsed = parseGoalWork(raw); expect('error' in parsed ? parsed.error : undefined).toMatch(says);
  });
  it('names what it reads as its owner knows it, one that is gone too', () => {
    const packs: GoalPackChoice[] = [{ pack: 'recued-core.airtable', name: 'Airtable', kind: 'app' }];
    expect(goalUsesNames({ kinds: ['mail', 'files'], packs: ['recued-core.airtable', 'recued-core.gone'] }, packs)).toEqual(['Your mail', 'Your files', 'Airtable', 'a pack that is not here any more']);
  });
});

describe('the AI it uses', () => {
  const one = (status: PromptModelOption['status']): PromptModelOption => ({ model: 'm', provider: 'p', status });
  const options = (over: Partial<PromptModelOptions> = {}): PromptModelOptions => ({ default_source: 'automatic', free_pool: [], account_pool: [], ...over });
  it('is held back only while none of the accounts it may use is ready, and by what', () => {
    expect(goalModelIssue(options({ slot_1: one('ready') }), undefined)).toBeUndefined();
    // One that rests a moment is no trouble; one of several that is ready is enough.
    expect(goalModelIssue(options({ free_pool: [one('daily_limit'), one('cooldown')] }), 'free_pool')).toBeUndefined();
    expect(goalModelIssue(options({ slot_1: one('ready'), slot_2: one('reconnect') }), 'slot_2')).toBe('reconnect');
    expect(goalModelIssue(options({ free_pool: [one('daily_limit')] }), 'free_pool')).toBe('daily_limit');
    expect(goalModelIssue(options({ account_pool: [one('daily_limit'), one('reconnect')] }), 'account_pool')).toBe('mixed');
    expect(goalModelIssue(options(), undefined)).toBe('unavailable'); expect(goalModelIssue(options({ slot_1: one('unavailable') }), 'slot_1')).toBe('unavailable');
    // Chat's own choice is what a goal without one follows.
    expect(goalModelIssue(options({ default_source: 'free_pool', slot_1: one('ready') }), undefined)).toBe('unavailable');
  });
  it('⛔ a new goal starts with the AI Chat starts with, else the first that is set up, and never with accounts its owner may pay for', () => {
    expect(goalModelStart(options({ slot_1: one('daily_limit') }))).toEqual({});
    expect(goalModelStart(options({ free_pool: [one('ready')] }))).toEqual({ use: 'free_pool' });
    expect(goalModelStart(options({ default_source: 'free_pool', slot_2: one('ready') }))).toEqual({ use: 'slot_2' });
    expect(goalModelStart(options({ account_pool: [one('ready')] }))).toBeUndefined(); expect(goalModelStart(undefined)).toBeUndefined();
  });
  it('a new goal reads what its parts work with already, as far as a goal can be let use it', () => {
    const packs: GoalPackChoice[] = [{ pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' }, { pack: 'recued-core.hubspot', name: 'HubSpot', kind: 'app', pick_account: true }];
    const parts = [{ kinds: ['mail' as const], packs: ['recued-core.hubspot'] }, undefined, { kinds: ['calendar' as const, 'mail' as const], packs: ['recued-core.invoice-book', 'recued-core.gone'] }];
    expect(goalWorkStart({ packs, models: options({ free_pool: [one('ready')] }) }, parts))
      .toEqual({ uses: { kinds: ['mail', 'calendar'], packs: ['recued-core.invoice-book'] }, quota: GOAL_QUOTA_DEFAULT, model: 'free_pool' });
    // Without the mail it writes to nobody and reads no answer.
    expect(goalWorkStart({ packs }, [{ kinds: [], packs: ['recued-core.invoice-book'] }]).uses).toEqual({ kinds: ['mail'], packs: ['recued-core.invoice-book'] });
  });
  it('⛔ an open one starts with everything Chat may read but the web: where its parts name nothing, or nothing a goal can use', () => {
    const packs: GoalPackChoice[] = [{ pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' }, { pack: 'recued-core.airtable', name: 'Airtable', kind: 'app' },
      { pack: 'recued-core.hubspot', name: 'HubSpot', kind: 'app', pick_account: true }];
    const ALL = { kinds: ['mail', 'calendar', 'files', 'contacts'], packs: ['recued-core.airtable', 'recued-core.invoice-book'] };
    for (const parts of [[], [undefined], [{ kinds: [], packs: [] }], [{ kinds: [], packs: ['recued-core.hubspot', 'recued-core.web-watch'] }]] as const) {
      expect(goalWorkStart({ packs }, parts)).toEqual({ uses: ALL, quota: { turns: 10, past: 'ask' } });
    }
    expect(goalUsesAll(packs)).toEqual(ALL);
    // However many packs its owner has, what it starts with can be kept.
    const many = goalWorkStart({ packs: Array.from({ length: 260 }, (_, index) => ({ pack: `recued-core.p${String(index)}`, name: 'P', kind: 'app' as const })) }, []);
    expect(many.uses.packs).toHaveLength(200); expect(parseGoalWork(many)).toEqual({ value: many });
  });
  it('tells what one list has and another has not', () => {
    const [was, is] = [{ kinds: ['mail', 'contacts'], packs: ['recued-core.airtable'] }, { kinds: ['mail', 'files'], packs: ['recued-core.airtable', 'recued-core.invoice-book'] }] as const;
    expect([goalUsesBeyond(is, was), goalUsesBeyond(was, is), goalUsesBeyond(was, was)])
      .toEqual([{ kinds: ['files'], packs: ['recued-core.invoice-book'] }, { kinds: ['contacts'], packs: [] }, { kinds: [], packs: [] }]);
  });
});
