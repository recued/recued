import { describe, expect, it, vi } from 'vitest';
import type { AIOutput, ChatPriorToolCall, InternalToolRegistry, SituationItem, SituationResult, ToolEntry } from '@recued/contracts';
import { runChatTurn } from '../chat-turn-executor.js';
import { DUE_REVIEW_FEEDBACK, dueLeftOut, dueReviewCalls, situationDue, withSituationDue } from '../situations/due-list.js';

/** 2026-12-19 (D-342 §88; the owner: "go ahead with both, checklist first") — the suggestions' read names each line their
 *  answer is due, first; an answer that gives one none, as the host reads it, gets one more call that marks it. */

const dimension = <T>(value: T) => ({ value, verdict: 'match' as const, basis: 'declared' as const, evidence: [] });
const item = (kind: string, name: string, extra: Partial<SituationItem> = {}): SituationItem => ({
  ref: { collection: kind === 'calendar' ? 'calendar' : 'asset', id: name.toLowerCase().replace(/\W+/gu, '-') }, kind,
  what: dimension(name), when: dimension(null as never), where: dimension(null as never), who: dimension(null as never),
  reasons: ['pursuing'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: 1, ...extra,
} as SituationItem);
const read = (...items: SituationItem[]): SituationResult => ({
  clusters: [{ id: 'c1', subjects: [], span: null, omitted: 0, items }], omitted: 0, ambiguous: [] });

// Case 1's check-in 10, as its read listed it: a run with no step today, a milestone part of Feel well again, and two
// pursuits marked a step. The model found one of the two.
const run = item('pursuit', 'Run 5 km without stopping');
const stairs = item('pursuit', 'Get up the stairs at work without getting out of breath',
  { part_of: ['Feel well again'], milestone: { on: '2027-03-06', days_left: 0 } });
const feelWell = item('pursuit', 'Feel well again', { suggest_step: { how_often: 'weekly', last_done: 'Sat 2027-02-27' } });
const work = item('pursuit', 'Work that helps people', { suggest_step: { how_often: 'weekly', last_done: 'Sat 2027-02-20' } });
const shop = item('calendar', 'Big shop');
const twoSteps = read(run, stairs, feelWell, shop, work);

describe('D-342 §88 — the due list', () => {
  it('names each line the read marks, in its order, and comes first in the read', () => {
    const spanish = item('pursuit', 'Learn Spanish', { review_milestone: true });
    const piano = item('pursuit', 'Play the piano again', { suggest_step: { how_often: 'daily' },
      pace: { unit: 'pieces', by: '2027-06-01', days_left: 40, state: 'far_behind', to_go: 6, offer_smaller: true } as never });
    const short = item('asset_state', 'Short sleep · My body', { details: { class_id: 'body', status: 'active' } });
    const car = item('asset_state', 'Low tyre pressure · Car', { details: { class_id: 'vehicle', status: 'active' } });
    // 2026-12-24 (D-342 §102) — a reading outside the owner's own range can hold for months: no night to go easy after.
    const weight = item('asset_state', 'Weight over your range · My body', { details: { class_id: 'body', status: 'active' },
      ref: { collection: 'asset', id: 'my-body', field: 'readings.weight' } });
    // And a pursuit coming back from a long break, its date too soon for it.
    const fifty = item('pursuit', 'Run 50 km without stopping', { suggest_step: { how_often: 'weekly' },
      pace: { unit: 'km', by: '2030-06-30', days_left: 43, state: 'unknown', to_go: 7.8, best: true, back_to: 5, later_date: '2030-12-07' } });
    const marked = withSituationDue(read(run, feelWell, spanish, piano, short, car, weight, fifty, shop));
    expect(Object.keys(marked)[0]).toBe('due');
    expect(marked.due).toEqual([
      { pursuit: 'Feel well again', line: 'a step' },
      { pursuit: 'Learn Spanish', line: 'a milestone idea' },
      { pursuit: 'Play the piano again', line: 'a step' },
      { pursuit: 'Play the piano again', line: 'the offer of less or a later date' },
      { state: 'Short sleep · My body', line: 'go easy' },
      { pursuit: 'Run 50 km without stopping', line: 'a step' },
      { pursuit: 'Run 50 km without stopping', line: 'the offer of a later date' },
    ]);
    // The read itself is unchanged under it, and a read with nothing due gets no list.
    expect(marked.clusters).toEqual(read(run, feelWell, spanish, piano, short, car, weight, fifty, shop).clusters);
    const nothing = read(run, shop);
    expect(withSituationDue(nothing)).toBe(nothing);
    expect(situationDue(read(run, stairs, shop))).toEqual([]);
  });
});

describe('D-342 §88 — an answer read against it', () => {
  const both = '- Feel well again at 08:15: a 20-minute walk with Biscuit, as you usually do.\n'
    + '- Work that helps people at 13:00: finish the second half of the application.';
  it('finds each step at its own time, and the one left out', () => {
    const marked = withSituationDue(twoSteps);
    expect(dueLeftOut(marked, both)).toEqual([]);
    // Check-in 10's answer: the walk alone.
    expect(dueLeftOut(marked, both.split('\n')[0]!)).toEqual([{ pursuit: 'Work that helps people', line: 'a step' }]);
    // Named with no time of its own, a step is not one the host reads as given (§57): it is left out here too.
    expect(dueLeftOut(marked, `${both.split('\n')[0]!}\n- Work that helps people: finish the application some time today.`))
      .toEqual([{ pursuit: 'Work that helps people', line: 'a step' }]);
    // A line naming the milestone ahead on its path in place of the pursuit gives its step, as the host reads it (§84);
    //   one naming a word of the other marked pursuit too ("at work") is that one's, as the host reads it.
    expect(dueLeftOut(marked, '- The stairs at 08:15: up and down them twice, slowly.\n' + both.split('\n')[1]!)).toEqual([]);
    expect(dueLeftOut(marked, '- The stairs at work at 08:15: up and down them twice.\n' + both.split('\n')[1]!))
      .toEqual([{ pursuit: 'Feel well again', line: 'a step' }]);
  });
  it('asks no step after a bad night, and a milestone idea always', () => {
    const short = item('asset_state', 'Short sleep · My body', { details: { class_id: 'body', status: 'active' } });
    const tired = withSituationDue(read(feelWell, work, short));
    expect(dueLeftOut(tired, '- You slept under five hours, so take today gently.')).toEqual([]);
    const spanish = item('pursuit', 'Learn Spanish', { review_milestone: true });
    const idea = withSituationDue(read(spanish, shop));
    expect(dueLeftOut(idea, '- Before the 11:30 Big shop: write a list.')).toEqual([{ pursuit: 'Learn Spanish', line: 'a milestone idea' }]);
    expect(dueLeftOut(idea, '- Learn Spanish: look into a B1 exam by 30 June, at 18:00: you finished unit 8.')).toEqual([]);
  });
  // 2026-12-24 (D-342 §99) — the owner's own practice was this morning, so a step left out is not one forgotten.
  it('asks no step of a pursuit whose session that day is over, unless another is still to come', () => {
    const guitar = item('pursuit', 'Learn guitar', { suggest_step: { how_often: 'weekly', last_done: 'Sat 2027-01-02' } });
    const session = (title: string, over: boolean) => item('calendar', title, { reasons: over ? ['ended'] : ['related'] });
    const left = (...items: SituationItem[]) => dueLeftOut(withSituationDue(read(guitar, ...items)), '- Before the 11:30 Big shop: write a list.');
    const step = [{ pursuit: 'Learn guitar', line: 'a step' }];
    expect(left(session('Guitar practice', true), shop)).toEqual([]);
    expect(left(session('Guitar practice', false), shop)).toEqual(step);
    expect(left(session('Guitar practice', true), session('Guitar club', false))).toEqual(step);
    // Another thing that is over is no session of it, and nor is a task that names it.
    expect(left(session('Dentist', true))).toEqual(step);
    expect(left(item('task', 'Buy guitar strings', { reasons: ['ended'] }))).toEqual(step);
    // A milestone idea is still asked for: a session done says nothing of it.
    const idea = item('pursuit', 'Learn guitar', { review_milestone: true });
    expect(dueLeftOut(withSituationDue(read(idea, session('Guitar practice', true))), '- Rest.')).toEqual([{ pursuit: 'Learn guitar', line: 'a milestone idea' }]);
  });
  it('marks this turn\'s read for a second look, leaving every call as it was', () => {
    const call = (result: unknown, at = 1): ChatPriorToolCall => ({ tool_name: 'situation.query', tier: 1, args: {}, status: 'ok',
      result, started_at: at, completed_at: at });
    const earlier = call(withSituationDue(twoSteps)); const mine = call(withSituationDue(twoSteps), 2);
    const calls = [earlier, mine];
    const answer = '- Feel well again at 08:15: a 20-minute walk with Biscuit.';
    const marked = dueReviewCalls(calls, 1, answer)!;
    expect(marked[0]).toBe(earlier);
    expect((marked[1]!.result as SituationResult).due).toEqual([
      { pursuit: 'Feel well again', line: 'a step' }, { pursuit: 'Work that helps people', line: 'a step', left_out: true }]);
    expect((mine.result as SituationResult).due!.some((entry) => entry.left_out)).toBe(false);
    // An earlier turn's read alone, an answer that gives each line, or a read with no list: nothing to look at again.
    expect(dueReviewCalls([earlier], 1, answer)).toBeUndefined();
    expect(dueReviewCalls(calls, 1, `${answer}\n- Work that helps people at 13:00: the application.`)).toBeUndefined();
    expect(dueReviewCalls([call(twoSteps)], 0, answer)).toBeUndefined();
  });
});

// 2026-12-24 (D-342 §99) — a step can be missing because the owner's own session of it was this morning. The second look
//   says so, or it brings back the second session the request ruled out.
it('D-342 §99 — the second look leaves out a pursuit whose session that day is already over', () => {
  expect(DUE_REVIEW_FEEDBACK).toBe('Your answer gave no line for each entry of the due list marked left_out. Answer again in full, giving each of '
    + 'those its line as the request says, unless the day has no room for it. One whose session that day is already over stays out, with no word about it.');
});

describe('D-342 §88 — the turn takes one more call for a due line left out', () => {
  const entry: ToolEntry = { name: 'situation.query', tier: 1, description: 'Read the day', arg_schema: {},
    topic_tags: ['agenda'], classification: 'read', risk_tier: 'read', concurrency_safe: true };
  const turn = async (replies: AIOutput[], result: SituationResult = withSituationDue(twoSteps)) => {
    const receipt = { ok: true as const, result };
    const registry: InternalToolRegistry = { list: () => [entry], listByTier: () => [entry], getByName: () => entry,
      dispatch: async () => receipt, subscribeRefresh: () => () => {} };
    const outputs: AIOutput[] = [{ response: '', events: [], tool_calls: [{ tool: entry.name, args: {} }] }, ...replies];
    const executeAiCall = vi.fn(async (_manifest: unknown, _input: Record<string, unknown>) => ({ body: outputs.shift() }));
    const run = await runChatTurn({ session_id: 's', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
      available_tools: [{ recipe_slug: entry.name, args_schema: {} }], content: { chat_tail: [], user_message: 'Suggest for my day.' },
      correction_context: [], model_layer: 'byok' }, { registry, dispatchTool: vi.fn(async () => receipt), executeAiCall, emit: vi.fn(), now: () => 1 } as never);
    const packets = executeAiCall.mock.calls.map((call) => JSON.parse(String(call[1]['llm.prompt'])) as Record<string, unknown>);
    return { run, executeAiCall, packets };
  };
  const reply = (response: string, extra: Partial<AIOutput> = {}): AIOutput => ({ response, events: [], tool_calls: [], ...extra });
  const walk = '- Feel well again at 08:15: a 20-minute walk with Biscuit.';
  const both = `${walk}\n- Work that helps people at 13:00: finish the second half of the application.`;

  it('asks once more with the line marked, and takes the answer that gives it', async () => {
    const { run, executeAiCall, packets } = await turn([reply(walk), reply(both)]);
    expect(executeAiCall).toHaveBeenCalledTimes(3);
    expect(packets[1]!.output_feedback).toBeUndefined();
    expect(String(packets[2]!.output_feedback)).toContain(DUE_REVIEW_FEEDBACK);
    // The names stay in the read, never in the feedback.
    expect(String(packets[2]!.output_feedback)).not.toContain('Work that helps people');
    const reads = packets[2]!.prior_tool_calls as Array<{ tool_name: string; result: SituationResult }>;
    expect(reads.find((call) => call.tool_name === 'situation.query')!.result.due).toEqual([
      { pursuit: 'Feel well again', line: 'a step' }, { pursuit: 'Work that helps people', line: 'a step', left_out: true }]);
    expect(run.assistant_content).toBe(both);
  });
  it('takes no second look at an answer that gives each line, or at a read with no list', async () => {
    expect((await turn([reply(both)])).executeAiCall).toHaveBeenCalledTimes(2);
    expect((await turn([reply(walk)], twoSteps)).executeAiCall).toHaveBeenCalledTimes(2);
  });
  it('keeps the first answer when the second look calls a tool, comes back empty or leaves it out again, once', async () => {
    const called = await turn([reply(walk), reply('', { tool_calls: [{ tool: entry.name, args: {} }] })]);
    expect(called.executeAiCall).toHaveBeenCalledTimes(3);
    expect(called.run.assistant_content).toBe(walk);
    const empty = await turn([reply(walk), reply('')]);
    expect(empty.run.assistant_content).toBe(walk);
    // The model may leave it out again (the day has no room): its answer stands, and no third call is made.
    const again = await turn([reply(walk), reply(`${walk}\n- Nothing else fits today.`)]);
    expect(again.executeAiCall).toHaveBeenCalledTimes(3);
    expect(again.run.assistant_content).toBe(`${walk}\n- Nothing else fits today.`);
  });
});
