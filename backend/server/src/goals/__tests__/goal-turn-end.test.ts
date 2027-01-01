import { describe, expect, it } from 'vitest';

import { GOAL_BACK_TOOL, GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_LOOK_UP_TOOL, GOAL_SUGGEST_TOOL, GOAL_TASK_TOOL, type ChatDispatchResult } from '@recued/contracts';

import { createGoalTurnEnd } from '../goal-turn-end.js';
import { GOAL_ENDED_IN_WORDS } from '../goal-turn-text.js';

const OK: ChatDispatchResult = { ok: true, result: {} };
const REFUSED: ChatDispatchResult = { ok: false, reason: 'identifier_evidence_missing', detail: 'That address was read nowhere.' };
const ASKED: ChatDispatchResult = { ok: false, reason: 'awaiting_approval', detail: 'The user is asked now.' };
const RUN_FAILED = { ok: true, result: {}, run_failed: { summary: 'It could not be read.' } } as unknown as ChatDispatchResult;
const END = { tool: GOAL_END_TOOL };

/** What each call of one message is answered. */
const message = async (end: ReturnType<typeof createGoalTurnEnd>, of: readonly (readonly [tool: string, result: ChatDispatchResult | Error])[]) => {
  const answers = new Map(of.map(([tool, result]) => [tool, result]));
  const run = end.afterTheRest(async ({ tool }: { readonly tool: string }) => {
    const result = answers.get(tool) ?? OK;
    if (result instanceof Error) throw result;
    return { result };
  }, (detail) => ({ result: { ok: false as const, reason: 'classification_blocked' as const, detail } }));
  const told: string[] = [];
  for (const call of end.last([...of.map(([tool]) => ({ tool })), END])) {
    const { result } = await run(call).catch(() => ({ result: { ok: false as const, reason: 'execution_error' as const, detail: 'It broke.' } }));
    told.push(result.ok ? `${call.tool}: ok` : `${call.tool}: ${result.detail ?? ''}`);
  }
  return told;
};

describe('the end of a goal\'s turn, beside other calls', () => {
  it('goes through beside calls that did, one that waits for a yes among them', async () => {
    expect(await message(createGoalTurnEnd(true), [[GOAL_KEEP_TOOL, OK], [GOAL_EMAIL_TOOL, ASKED]])).toContain(`${GOAL_END_TOOL}: ok`);
  });

  it.each([['was refused', REFUSED], ['ran and failed', RUN_FAILED], ['broke', new Error('It broke.')]])('⛔ not over one that %s: its model reads why first', async (_how, result) => {
    expect((await message(createGoalTurnEnd(true), [[GOAL_KEEP_TOOL, OK], [GOAL_EMAIL_TOOL, result]])).at(-1))
      .toBe(`${GOAL_END_TOOL}: Not ended yet. A call you sent with this did not go through: ${GOAL_EMAIL_TOOL}. Read why in the answer, put right what the goal still needs, then end the turn again.`);
  });

  it('⛔ not over what it asked to read in the same message: its model has not seen it yet', async () => {
    const news = 'Not ended yet. What you asked to read with this has only come now: mail.search, recued-core/list-what-clients-owe. You had not seen it when you wrote the rest.'
      + ' Read it, put right what you kept, left or asked if it says otherwise, then end the turn again.';
    const end = createGoalTurnEnd(true); const reads = [['mail.search', OK], ['recued-core/list-what-clients-owe', OK], ['mail.search', OK], [GOAL_KEEP_TOOL, OK]] as const;
    expect((await message(end, reads)).at(-1)).toBe(`${GOAL_END_TOOL}: ${news}`);
    // Seen since, it holds nothing up.
    expect(await message(end, [])).toEqual([`${GOAL_END_TOOL}: ok`]);
    // What it leaves or asks for has nothing for it to read, a step of a pack that waits for a yes among them.
    const held = { ok: true, run_held: { kind: 'approval' }, result: { awaiting_approval: true } } as unknown as ChatDispatchResult;
    expect((await message(createGoalTurnEnd(true), [[GOAL_KEEP_TOOL, OK], [GOAL_TASK_TOOL, OK], [GOAL_BACK_TOOL, OK], [GOAL_LOOK_UP_TOOL, OK], [GOAL_EMAIL_TOOL, OK], [GOAL_SUGGEST_TOOL, OK], ['recued_op_x.y.z', held]])).at(-1)).toBe(`${GOAL_END_TOOL}: ok`);
    // One that did not go through is what it is told of.
    expect((await message(createGoalTurnEnd(true), [['mail.search', OK], [GOAL_EMAIL_TOOL, REFUSED]])).at(-1)).toContain(`did not go through: ${GOAL_EMAIL_TOOL}.`);
  });

  it('a call that failed in an earlier message holds nothing up', async () => {
    const end = createGoalTurnEnd(true);
    await message(end, [[GOAL_EMAIL_TOOL, REFUSED]]);
    expect(await message(end, [])).toEqual([`${GOAL_END_TOOL}: ok`]);
  });

  it('⛔ a model that never gets it right still ends its turn, the third time', async () => {
    const end = createGoalTurnEnd(true); const ends: (string | undefined)[] = [];
    for (let n = 0; n < 3; n += 1) ends.push((await message(end, [[GOAL_EMAIL_TOOL, REFUSED]])).at(-1)?.slice(0, 28));
    expect(ends).toEqual([`${GOAL_END_TOOL}: Not ended yet`, `${GOAL_END_TOOL}: Not ended yet`, `${GOAL_END_TOOL}: ok`]);
  });

  it('⛔ a reply in words alone that gave no task is asked for once more, whatever it says and in whatever language', async () => {
    const words = (response: string, tool_calls: { readonly tool: string; readonly args: Record<string, unknown> }[] = []) => ({ response, tool_calls });
    for (const said of ['I left you one task.', 'Ich habe dir eine Aufgabe dagelassen.', 'Nothing to do today.']) {
      const end = createGoalTurnEnd(true);
      expect([end.inWords(words(said)), end.inWords(words(said))]).toEqual([GOAL_ENDED_IN_WORDS, undefined]);
    }
    // With calls beside them the turn goes on. A reply with nothing at all has a round of its own already.
    const end = createGoalTurnEnd(true);
    expect([end.inWords(words('I look first.', [{ tool: 'mail.search', args: {} }])), end.inWords(words(' ')), end.inWords(words('Done.'))]).toEqual([undefined, undefined, GOAL_ENDED_IN_WORDS]);
    // What it kept or asked for is no task, nor is one that was refused; one that was given is what the words speak of.
    const kept = createGoalTurnEnd(true); await message(kept, [[GOAL_KEEP_TOOL, OK], [GOAL_EMAIL_TOOL, ASKED]]); expect(kept.inWords(words('I left you one task.'))).toBe(GOAL_ENDED_IN_WORDS);
    const refused = createGoalTurnEnd(true); await message(refused, [[GOAL_TASK_TOOL, REFUSED]]); expect(refused.inWords(words('I left you one task.'))).toBe(GOAL_ENDED_IN_WORDS);
    const given = createGoalTurnEnd(true); await message(given, [[GOAL_TASK_TOOL, OK]]); expect(given.inWords(words('I left you one task.'))).toBeUndefined();
    expect(createGoalTurnEnd(false).inWords(words('I left you one task.'))).toBeUndefined();
  });

  it('goes last, wherever it was put, and the others keep their order', () => {
    const calls = [END, { tool: 'mail.search' }, { tool: GOAL_KEEP_TOOL }];
    expect(createGoalTurnEnd(true).last(calls).map(({ tool }) => tool)).toEqual(['mail.search', GOAL_KEEP_TOOL, GOAL_END_TOOL]);
    // Any other turn is as it was.
    expect(createGoalTurnEnd(false).last(calls)).toBe(calls);
  });
});
