/** D-419 slice 3 (§5.8) — the tools a goal's turn is offered: its own, those of what its owner ticked, and its packs' in
 *  full. What a turn may call is judged at each call, in `goal-work.test.ts`. */
import { GOAL_ONLY_TOOL_ENTRIES, TIER1_TOOL_DESCRIPTORS, type GoalSourceContext, type ToolEntry } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { TOOLS_SEARCH_TOOL_NAME } from '../../chat-tools-search-name.js';
import { GOAL_LOOKUP_DESCRIPTION, GOAL_OPERATIONS_LISTED, goalTurnTools } from '../goal-turn-tools.js';

const goal = (kinds: readonly string[], packs: readonly string[] = []): GoalSourceContext => ({ goal_id: 'g', wake_id: 'w', uses: { kinds, packs } }) as GoalSourceContext;
const entry = (name: string, over: Partial<ToolEntry> = {}): ToolEntry => ({ name, description: `What ${name} does`, tier: 2, classification: 'read', arg_schema: { type: 'object', properties: {} }, ...over }) as ToolEntry;
const LOOKUP = entry(TOOLS_SEARCH_TOOL_NAME, { description: 'Find a recipe' });
const CRM = (n: number, write = false) => entry(`recued_op_recued-core.crm.thing.${write ? 'make' : 'read'}${String(n)}`, {
  classification: write ? 'write' : 'read', description: 'Does it; pass "connection" to bind an enrolled connection.',
  arg_schema: { type: 'object', properties: { connection: { type: 'string' }, name: { type: 'string' } }, required: ['connection', 'name'] } });
const names = (tools: readonly ToolEntry[]): string[] => tools.map((tool) => tool.name);
const OWN = names(GOAL_ONLY_TOOL_ENTRIES);

describe('D-419 — the tools a goal\'s turn is offered', () => {
  it('⛔ with nothing ticked, its own alone, and no email to write', () => {
    expect(names(goalTurnTools(goal([]), [entry('mail.search'), entry('work.create'), entry('recued-core/issue-invoice'), CRM(1), LOOKUP], () => false)).sort())
      .toEqual(OWN.filter((name) => !['goal.send_email', 'goal.look_up'].includes(name)).sort());
  });

  it('⛔ of the owner\'s own tools, those of what they ticked; of a pack\'s, those of the ones they ticked', () => {
    const all = [entry('mail.search'), entry('mail.send', { classification: 'write' }), entry('calendar.search'), entry('work.create', { classification: 'write' }), CRM(1), entry('recued_op_recued-core.other.thing.read'), LOOKUP];
    const offered = names(goalTurnTools(goal(['mail'], ['recued-core.crm']), all, () => false));
    expect(offered).toEqual(expect.arrayContaining(['goal.send_email', 'mail.search', CRM(1).name]));
    for (const not of ['mail.send', 'calendar.search', 'work.create', 'recued_op_recued-core.other.thing.read', TOOLS_SEARCH_TOOL_NAME]) expect(offered, not).not.toContain(not);
  });

  it('its packs\' reading recipes first, then their reads, then what asks; past a number, the rest is looked up', () => {
    const recipe = entry('recued-core/what-is-owed'); const reads = Array.from({ length: GOAL_OPERATIONS_LISTED }, (_, n) => CRM(n)); const write = CRM(0, true);
    const listed = (all: readonly ToolEntry[]) => goalTurnTools(goal([], ['recued-core.crm']), all, (tool) => tool === recipe.name).filter((one) => !OWN.includes(one.name));
    expect(names(listed([write, reads[0]!, recipe, LOOKUP]))).toEqual([recipe.name, reads[0]!.name, write.name]);
    const many = listed([write, ...reads, recipe, LOOKUP]);
    expect(many).toHaveLength(GOAL_OPERATIONS_LISTED + 1); expect(names(many)).not.toContain(write.name);
    expect(many.at(-1)).toMatchObject({ name: TOOLS_SEARCH_TOOL_NAME, description: GOAL_LOOKUP_DESCRIPTION });
    // Without a lookup nothing could find the rest, so none is left out.
    expect(listed([write, ...reads, recipe])).toHaveLength(GOAL_OPERATIONS_LISTED + 2);
  });

  it('⛔ a turn that looks something up: what reads the web, all of it at once, and nothing that finds it more', () => {
    const web = (name: string, over: Partial<ToolEntry> = {}) => entry(`recued_op_recued-core.${name}`, over); const page = entry('recued-core/read-web-address');
    const looks = { ...goal([], ['recued-core.tavily', 'recued-core.exa']), looks_up: true } as GoalSourceContext;
    const all = [entry('mail.search'), CRM(1), LOOKUP, web('tavily.search.create'), web('tavily.usage.read'), web('tavily.research.create', { classification: 'write' }), web('brave-search.web.search'), web('exa.web.search'), page];
    expect(names(goalTurnTools(looks, all, (tool) => tool === page.name))).toEqual([page.name, 'recued_op_recued-core.tavily.search.create', 'recued_op_recued-core.exa.web.search']);
    // The goal's own turn is given the asking alone.
    const own = names(goalTurnTools(goal(['web']), all, () => false)); expect(own).toContain('goal.look_up'); expect(own.filter((name) => !name.startsWith('goal.'))).toEqual([]);
  });

  it('⛔ its searches of the files speak of no conversation, for it has none, and take no scope; Chat\'s stay as they are', () => {
    const chats = (['file.search', 'document.search'] as const).map((name) => TIER1_TOOL_DESCRIPTORS[name] as unknown as ToolEntry);
    const takes = (one: ToolEntry): string[] => Object.keys((one.arg_schema as { properties: object }).properties);
    const offered = goalTurnTools(goal(['files']), chats, () => false).filter((one) => !OWN.includes(one.name));
    expect(names(offered)).toEqual(names(chats));
    for (const [n, one] of offered.entries()) {
      expect(JSON.stringify([one.description, one.arg_schema]), one.name).not.toMatch(/conversation|session|scope/iu);
      expect(takes(one), one.name).toEqual(takes(chats[n]!).filter((name) => name !== 'scope')); expect(takes(chats[n]!), one.name).toContain('scope');
    }
  });

  it('an app\'s action is not told to name an account: the owner chose one for the pack', () => {
    const [action] = goalTurnTools(goal([], ['recued-core.crm']), [CRM(1)], () => false).filter((one) => !OWN.includes(one.name)) as [ToolEntry];
    expect(action.description).toBe('Does it.'); expect(action.arg_schema).toMatchObject({ required: ['name'], properties: { name: { type: 'string' }, connection: expect.anything() } });
  });
});
