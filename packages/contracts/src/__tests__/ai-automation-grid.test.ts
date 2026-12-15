/** D-410 slice 1a — the grid (`ai-automation-grid.ts`). The presets are pinned to the spec's tables (§4), written
 *  out again here so that a change to either shows; every rule that makes a cell stricter is paired with a case
 *  where it must not apply, so none can pass by asking for everything. */
import { describe, expect, it } from 'vitest';
import {
  GRID_PRESETS, actionRankWithoutTerm, aiAutomationInRehearsal, aiAutomationPresetsRow, decideInsideAiAutomation,
  gridCellFor, gridGateAction, incidentRankWords, isAiAutomationSourceContext,
  type ActionRank, type AiAutomationGrid, type GridCell, type GridCells, type IncidentRank,
} from '../index.js';

/** §4's tables, transcribed from D-410. Columns: 1 look/draft, 2 create inside, 3 change records,
 *  4 send outside, 5 pay/delete. */
const SPEC: Record<string, string> = {
  balanced: `
    Routine   | Auto | Auto              | Auto              | Ask until learned | Ask every time
    Normal    | Auto | Auto              | Ask until learned | Ask until learned | Ask every time
    Important | Auto | Auto              | Ask every time    | Ask every time    | Ask every time
    Critical  | Auto | Ask every time    | Ask every time    | Ask every time    | Not allowed`,
  cautious: `
    Routine   | Auto | Auto              | Ask until learned | Ask until learned | Ask every time
    Normal    | Auto | Ask until learned | Ask every time    | Ask every time    | Ask every time
    Important | Auto | Ask every time    | Ask every time    | Ask every time    | Ask every time
    Critical  | Auto | Ask every time    | Ask every time    | Ask every time    | Not allowed`,
  hands_off: `
    Routine   | Auto | Auto              | Auto              | Auto              | Ask until learned
    Normal    | Auto | Auto              | Auto              | Notify first      | Ask every time
    Important | Auto | Auto              | Ask until learned | Ask every time    | Ask every time
    Critical  | Auto | Ask every time    | Ask every time    | Ask every time    | Ask every time`,
};
const WORD_TO_CELL: Record<string, GridCell> = {
  Auto: 'auto', 'Notify first': 'notify_first', 'Ask until learned': 'ask_until_learned',
  'Ask every time': 'ask_every_time', 'Not allowed': 'not_allowed',
};
const parse = (table: string): GridCells => Object.fromEntries(table.trim().split('\n').map((line) => {
  const [rank, ...cells] = line.split('|').map((part) => part.trim());
  return [rank.toLowerCase(), cells.map((word) => WORD_TO_CELL[word])];
})) as unknown as GridCells;

const RANKS: IncidentRank[] = ['routine', 'normal', 'important', 'critical'];
const reply = { isReply: true, reachLimited: true };

describe('the presets are the spec\'s tables', () => {
  for (const name of ['balanced', 'cautious', 'hands_off'] as const) {
    it(name, () => expect(GRID_PRESETS[name]).toEqual(parse(SPEC[name])));
  }

  it('no preset opens column 5, and only Hands-off uses Notify first', () => {
    for (const [name, cells] of Object.entries(GRID_PRESETS)) {
      for (const rank of RANKS) {
        expect(cells[rank][4]).not.toBe('auto');
        if (name !== 'hands_off') expect(cells[rank]).not.toContain('notify_first');
      }
    }
  });
});

describe('column 4 runs on its own only for a Reply within a limited reach (§4\'s ⚠)', () => {
  it('Hands-off\'s Routine send is capped to Ask until learned unless it is such a Reply', () => {
    const grid = { preset: 'hands_off' } as const;
    expect(gridCellFor(grid, 'routine', 4)).toMatchObject({ held: 'auto', cell: 'ask_until_learned' });
    expect(gridCellFor(grid, 'routine', 4, { isReply: true, reachLimited: false }).cell).toBe('ask_until_learned');
    expect(gridCellFor(grid, 'routine', 4, reply)).toEqual({ held: 'auto', cell: 'auto' });
    expect(gridCellFor(grid, 'normal', 4)).toMatchObject({ held: 'notify_first', cell: 'ask_until_learned' });
    expect(gridCellFor(grid, 'normal', 4, reply).cell).toBe('notify_first');
  });

  it('the cap leaves other columns, and column 4\'s asking cells, alone', () => {
    const grid = { preset: 'hands_off' } as const;
    expect(gridCellFor(grid, 'routine', 3)).toEqual({ held: 'auto', cell: 'auto' });
    expect(gridCellFor(grid, 'important', 4)).toEqual({ held: 'ask_every_time', cell: 'ask_every_time' });
    expect(gridCellFor({ preset: 'balanced' }, 'routine', 4)).toEqual({ held: 'ask_until_learned', cell: 'ask_until_learned' });
  });
});

describe('what the gate does with a cell in slice 1a', () => {
  it('Auto runs, Not allowed is refused, and every other cell asks', () => {
    expect(gridGateAction('auto')).toBe('run');
    expect(gridGateAction('not_allowed')).toBe('refuse');
    for (const cell of ['notify_first', 'ask_until_learned', 'ask_every_time'] as const) expect(gridGateAction(cell)).toBe('ask');
  });
});

describe('the action rank of an op without a term (§3.4, rule 6; §3.1)', () => {
  it('a read is 1; a destructive or admin op is 5; any other write is 4', () => {
    expect(actionRankWithoutTerm('read')).toBe(1);
    expect(actionRankWithoutTerm('destructive')).toBe(5);
    expect(actionRankWithoutTerm('admin')).toBe(5);
    expect(actionRankWithoutTerm('write')).toBe(4);
  });

  it('a write whose arguments reach only the owner is 2 when it creates and 3 when it changes; reaching others, 4', () => {
    expect(actionRankWithoutTerm('write', { reach: 'owner', creates: true })).toBe(2);
    expect(actionRankWithoutTerm('write', { reach: 'owner', creates: false })).toBe(3);
    expect(actionRankWithoutTerm('write', { reach: 'others', creates: true })).toBe(4);
  });

  it('the arguments never lower a read or a destructive op', () => {
    expect(actionRankWithoutTerm('destructive', { reach: 'owner', creates: false })).toBe(5);
    expect(actionRankWithoutTerm('read', { reach: 'others', creates: false })).toBe(1);
  });
});

describe('one decision inside an AI automation', () => {
  const decide = (incident: IncidentRank, action: ActionRank, tighten = {}) => decideInsideAiAutomation({
    automationId: 'dish_1', grid: { preset: 'balanced' }, incident, action, actionBecause: 'test', tighten,
  });

  it('the cell decides: Balanced runs a Routine change, asks for a Routine send, refuses a Critical delete', () => {
    expect(decide('routine', 3).action).toBe('run');
    expect(decide('routine', 4).action).toBe('ask');
    expect(decide('critical', 5)).toMatchObject({ action: 'refuse', cell: 'not_allowed' });
    expect(decide('critical', 5).paused).toBeUndefined();
  });

  it('a review or the owner\'s "Always ask" turns a cell that runs into an ask, and says so', () => {
    const reviewed = decide('routine', 3, { review: 'a customer payment' });
    expect(reviewed.action).toBe('ask');
    expect(reviewed.pieces).toContain('asks each time: a customer payment');
    const owner = decide('routine', 1, { ownerAlwaysAsks: 'Always ask for this op' });
    expect(owner.action).toBe('ask');
    expect(owner.pieces).toContain('your setting: Always ask for this op');
    const both = decide('routine', 3, { review: 'r', ownerAlwaysAsks: 'o' });
    expect(both.pieces).toEqual(expect.arrayContaining(['asks each time: r', 'your setting: o']));
  });

  it('neither loosens: a Not allowed cell stays refused, and an asking cell stays an ask', () => {
    expect(decide('critical', 5, { ownerAlwaysAsks: 'o', review: 'r' }).action).toBe('refuse');
    expect(decide('important', 3, { review: 'r' }).action).toBe('ask');
  });

  it('a pause refuses, marked as a pause, whatever the cell', () => {
    const paused = decide('routine', 1, { paused: 'Pause AI is on' });
    expect(paused).toMatchObject({ action: 'refuse', paused: true, cell: 'auto' });
    expect(paused.pieces).toContain('paused: Pause AI is on');
  });

  it('a case the owner holds refuses anything above a look, marked as held; a look or a draft runs as its cell says (ruling 15)', () => {
    const held = decide('routine', 2, { held: 'the owner holds this case until they hand it back' });
    // Refused where the cell alone would run it, and not as a pause.
    expect(decide('routine', 2).action).toBe('run');
    expect(held).toMatchObject({ action: 'refuse', held: true, cell: 'auto' });
    expect(held.paused).toBeUndefined();
    expect(held.pieces).toContain('handed over: the owner holds this case until they hand it back');
    // Rank 1 is the cell's: it runs on Auto, and the owner's Always ask still asks it.
    expect(decide('routine', 1, { held: 'h' })).toMatchObject({ action: 'run' });
    expect(decide('routine', 1, { held: 'h' }).held).toBeUndefined();
    expect(decide('routine', 1, { held: 'h', ownerAlwaysAsks: 'o' }).action).toBe('ask');
    // A pause in a held case is the pause.
    const both = decide('routine', 2, { held: 'h', paused: 'Pause AI is on' });
    expect(both).toMatchObject({ action: 'refuse', paused: true });
    expect(both.held).toBeUndefined();
  });

  it('the log keeps both ranks, no term yet, the cell, its preset and why', () => {
    const d = decideInsideAiAutomation({
      automationId: 'dish_7', grid: { preset: 'hands_off' }, incident: 'routine', action: 4,
      actionBecause: 'a write reaches others',
    });
    expect(d).toMatchObject({
      automation_id: 'dish_7', incident_rank: 'routine', action_rank: 4, term: null, preset: 'hands_off',
      cell: 'ask_until_learned', action: 'ask',
    });
    expect(d.pieces).toEqual([
      'incident: Routine',
      'action: 4, send outside (a write reaches others)',
      'cell: Auto, from Hands-off',
      'Ask until learned instead: only a Reply in the case goes out on its own, and this is not one',
    ]);
  });
});

describe('D-410 slice 4a — rehearsal: it drafts and asks for everything (§1.1)', () => {
  const decide = (incident: IncidentRank, action: ActionRank, extra: { tighten?: object; rehearsal?: boolean; grid?: AiAutomationGrid } = {}) =>
    decideInsideAiAutomation({
      automationId: 'dish_1', grid: extra.grid ?? { preset: 'hands_off' }, incident, action, actionBecause: 'test',
      tighten: extra.tighten ?? {}, ...(extra.rehearsal !== undefined ? { rehearsal: extra.rehearsal } : {}),
    });

  it('an action ranked 2 or more that its cell would run asks instead, keeping the cell it would have had', () => {
    for (const action of [2, 3] as const) {
      expect(decide('routine', action).action).toBe('run');
      const rehearsed = decide('routine', action, { rehearsal: true });
      expect(rehearsed).toMatchObject({ action: 'ask', cell: 'auto', rehearsal: true });
      expect(rehearsed.pieces).toContain('in rehearsal: every action asks until you switch Auto on');
    }
  });

  it('a look or a draft (rank 1) runs as its cell says, still marked as decided in rehearsal', () => {
    const look = decide('critical', 1, { rehearsal: true });
    expect(look).toMatchObject({ action: 'run', cell: 'auto', rehearsal: true });
    expect(look.pieces).not.toContain('in rehearsal: every action asks until you switch Auto on');
  });

  it('rehearsal never loosens: a pause and Not allowed still refuse, and an ask stays the same ask', () => {
    expect(decide('critical', 5, { rehearsal: true, grid: { preset: 'balanced' } })).toMatchObject({ action: 'refuse', cell: 'not_allowed' });
    expect(decide('routine', 2, { rehearsal: true, tighten: { paused: 'Pause AI is on' } })).toMatchObject({ action: 'refuse', paused: true });
    const asked = decide('important', 4, { rehearsal: true });
    expect(asked).toMatchObject({ action: 'ask', cell: 'ask_every_time' });
    expect(asked.pieces).not.toContain('in rehearsal: every action asks until you switch Auto on');
  });

  it('keeps what each preset would have done, after the same tighteners, and only in rehearsal', () => {
    expect(decide('normal', 3, { rehearsal: true }).by_preset).toEqual({
      balanced: 'ask_until_learned', cautious: 'ask_every_time', hands_off: 'auto',
    });
    // A term that asks every time asks in every preset: the log must not say a preset would have run it.
    expect(decide('routine', 3, { rehearsal: true, tighten: { termAsksEveryTime: 'Refund, until you lift it' } }).by_preset)
      .toEqual({ balanced: 'ask_every_time', cautious: 'ask_every_time', hands_off: 'ask_every_time' });
    // A Custom grid is the automation's own cell; the presets are still Recued's.
    const custom: AiAutomationGrid = { preset: 'custom', cells: { ...GRID_PRESETS.cautious, routine: ['auto', 'auto', 'auto', 'auto', 'auto'] } };
    expect(decide('routine', 5, { rehearsal: true, grid: custom })).toMatchObject({
      cell: 'auto', action: 'ask', by_preset: { balanced: 'ask_every_time', cautious: 'ask_every_time', hands_off: 'ask_until_learned' },
    });
    const live = decide('normal', 3);
    expect(live.rehearsal).toBeUndefined();
    expect(live.by_preset).toBeUndefined();
  });

  it('D-410 slice 4b — a case\'s item says what each preset would have done, in Recued\'s order, and only in rehearsal', () => {
    expect(aiAutomationPresetsRow(decide('normal', 3, { rehearsal: true }))).toEqual({
      label: 'Each preset', value: 'Balanced: Ask until learned · Cautious: Ask every time · Hands-off: Auto',
    });
    // Out of rehearsal the decision keeps no preset's cell, so the item says nothing of them.
    expect(aiAutomationPresetsRow(decide('normal', 3))).toBeUndefined();
    // A cell this app has no words for (a newer server's) is left out, never shown as "undefined".
    expect(aiAutomationPresetsRow({ by_preset: { balanced: 'auto', cautious: 'soon' as never, hands_off: 'auto' } }))
      .toEqual({ label: 'Each preset', value: 'Balanced: Auto · Hands-off: Auto' });
    expect(['routine', 'normal', 'important', 'critical'].map((rank) => incidentRankWords(rank as IncidentRank)))
      .toEqual(['Routine', 'Normal', 'Important', 'Critical']);
  });

  it('the source is in rehearsal unless the host says Auto is on: absent, false and true read apart', () => {
    const base = { automation_id: 'dish_1', incident_rank: 'normal', grid: { preset: 'balanced' } } as const;
    expect(isAiAutomationSourceContext(base)).toBe(true);
    expect(aiAutomationInRehearsal(base)).toBe(true);
    expect(aiAutomationInRehearsal({ ...base, auto_on: false })).toBe(true);
    expect(aiAutomationInRehearsal({ ...base, auto_on: true })).toBe(false);
    // Anything but a yes or a no is no source at all: the call is outside every automation, where a system source's
    // writes are refused.
    expect(isAiAutomationSourceContext({ ...base, auto_on: 'yes' })).toBe(false);
  });
});
