/** 2026-12-20 (D-347 §14; the owner, shown what the morning's fold costs: "Stop writing it") — a run that starts fresh
 *  ("Your day", "Your week": `fresh_context` on a saved scheduled request) and gave its whole answer closes with no
 *  fold. The next run reads no brief, and the brief's only reader, a turn of the owner's in that conversation, reads
 *  the situation again. On deepseek-flash's 12 Saturdays that fold, run after the suggestions had gone, wrote a third
 *  of what the morning wrote. The conversation's older brief and carry go too: that turn read them as today's. */
import { afterEach, expect, it } from 'vitest';
import type { ChatPriorToolCall, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { runChatTurn } from '../chat-turn-executor.js';
import {
  BRIEF_INSTRUCTION, __clearSessionBriefs, __clearUnfoldedUserMessages, type RollingBrief,
} from '../chat-rolling-brief.js';

afterEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

const page: ToolEntry = { name: 'fixture.page', tier: 1, classification: 'read', description: 'Read a page by name.',
  arg_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, topic_tags: ['web'],
  concurrency_safe: true };
const note: ToolEntry = { name: 'fixture.note', tier: 1, classification: 'write', description: 'Save a note.',
  arg_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, topic_tags: ['notes'],
  concurrency_safe: false };
const registry: InternalToolRegistry = { list: () => [page, note], listByTier: () => [page, note],
  getByName: (n) => [page, note].find((t) => t.name === n) ?? null,
  subscribeRefresh: () => () => {}, dispatch: async () => { throw Error('Use the native dispatch seam'); } };
const runResult = (name: string) => ({ recipe_id: 'fixture-page', success: true,
  output: { render: [{ type: 'json', data: { outline: `OUTLINE-${name.toUpperCase()} a heading and its links.` } }] },
  steps: [], errors: [] });

const promptSchedule = { schedule_id: 'ps_1', occurrence_id: 'ps_1:1:1', revision: 1, due_at: 1_000,
  cron: '30 7 * * *' };
/** "Your day"'s run: a saved scheduled request. */
const suggestionsRun = { channel: 'schedule', actor: 'system', schedule_id: 'ps_1', cron: '30 7 * * *',
  prompt_schedule: promptSchedule, chat_session_id: 's', turn_id: 't' };
/** A run on the schedule channel with no saved request behind it. */
const scheduleNoRequest = { channel: 'schedule', actor: 'system', schedule_id: 'ps_1', cron: '30 7 * * *',
  chat_session_id: 's', turn_id: 't' };
/** A run the host starts on an event, as an AI automation's is; it opens fresh too. */
const reactiveRun = { channel: 'reactive', actor: 'system', chat_session_id: 's', turn_id: 't' };

const OLD_BRIEF = { intent: 'Plan yesterday', constraints: [], pending: [],
  findings: ['Big shop at 11:30 yesterday.'] } as unknown as RollingBrief;
const OLD_CARRY: readonly ChatPriorToolCall[] = [{ tool_name: page.name, tier: 1, args: { name: 'yesterday' },
  status: 'ok', started_at: 500, completed_at: 501, result: runResult('yesterday') }];

/** Three page reads, then the answer (with `fails`, a model call that fails in its place; with `held`, the answer
 *  beside a note held for the owner's yes; with `wordless`, an answer that is only a noted event), in a conversation
 *  that holds an older brief and carry. */
const morning = async (opts: {
  source: object; fresh?: true; fails?: true; held?: true; wordless?: true; defer?: true;
}) => {
  const session = `fresh-${String(Math.random())}`;
  const briefs = new Map<string, RollingBrief>([[session, OLD_BRIEF]]);
  const carries = new Map<string, readonly ChatPriorToolCall[]>([[session, OLD_CARRY]]);
  const trail: string[] = [];
  let folds = 0; let main = 0;
  const result = await runChatTurn({ session_id: session, turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: page.name }, { recipe_slug: note.name }],
    content: { chat_tail: [], user_message: '[Scheduled request: ps_1] My day, with your suggestions.' },
    execution_source: opts.source, correction_context: [], model_layer: 'byok',
    ...(opts.fresh ? { fresh_context: true } : {}), ...(opts.defer ? { defer_closing_fold: true } : {}) } as never, {
    rollingBriefEnabled: () => true,
    briefStore: { read: async (s: string) => briefs.get(s) ?? null,
      write: async (s: string, b: RollingBrief) => { briefs.set(s, b); }, clear: (s: string) => { briefs.delete(s); } },
    carryStore: { read: async (s: string) => carries.get(s) ?? [],
      write: async (s: string, c: readonly ChatPriorToolCall[]) => { carries.set(s, c); },
      clear: (s: string) => { carries.delete(s); } },
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      if (String(input['llm.system_prompt']).startsWith(BRIEF_INSTRUCTION)) {
        folds += 1;
        return { body: { intent: 'My day', constraints: [], pending: [], findings: ['Each page lists its links.'] } };
      }
      main += 1;
      const next = ['a', 'b', 'c'][main - 1];
      if (next === undefined && opts.fails) throw new Error('The provider is unavailable.');
      if (next === undefined && opts.wordless) return { body: { response: '', tool_calls: [],
        events: [{ kind: 'extraction.note', payload: { text: 'Spanish at 08:00.' }, confidence: 0.9 }] } };
      if (next === undefined && opts.held) return { body: { response: 'I have asked you to approve a note.',
        events: [], tool_calls: [{ tool: note.name, args: { text: 'x' } }] } };
      return { body: next ? { response: '', events: [], tool_calls: [{ tool: page.name, args: { name: next } }] }
        : { response: '- Learn Spanish at 08:00.', events: [], tool_calls: [] } };
    },
    registry,
    dispatchTool: async (r: { tool_name?: string; arg_values: Record<string, unknown> }) => (r.tool_name === note.name
      ? { ok: false as const, reason: 'awaiting_approval',
        detail: 'plan_id=p-1. It was sent to the owner for approval and runs by itself once they approve it.' }
      : { ok: true as const, result: runResult(String(r.arg_values.name)) }),
    emit: (event: { kind?: string; event?: { kind?: string; decisions?: string[] } }) => {
      if (event.kind === 'chat.transparency' && event.event?.kind === 'recued.rolling_brief.trail') {
        trail.push(...(event.event.decisions ?? []));
      }
    },
    now: () => 1_000,
  } as never) as { after_reply?: () => Promise<void>; supersede_after_reply?: () => Promise<void> };
  return { result, session, briefs, carries, trail, folds: () => folds };
};
const answeredFresh = (trail: readonly string[]) => trail.filter((d) => d.startsWith('fresh_run_answered:'));

it('"Your day"\'s run that gave its whole answer closes with no fold, and leaves its conversation no brief or carry',
  async () => {
    const m = await morning({ source: suggestionsRun, fresh: true });
    expect(m.folds()).toBe(0);
    expect(m.briefs.has(m.session)).toBe(false);
    expect(m.carries.has(m.session)).toBe(false);
    expect(answeredFresh(m.trail)).toEqual(['fresh_run_answered:3 call(s) closed with no fold: the next run starts '
      + 'fresh, and a turn of the owner\'s here reads the situation again']);
  });

it('closed after its reply, the same; and a newer turn that would take its results over takes nothing', async () => {
  for (const order of ['after first', 'newer turn first'] as const) {
    const m = await morning({ source: suggestionsRun, fresh: true, defer: true });
    expect(m.result.after_reply).toBeDefined();
    if (order === 'after first') {
      await m.result.after_reply!();
      await m.result.supersede_after_reply!();
    } else {
      await Promise.all([m.result.supersede_after_reply!(), m.result.after_reply!()]);
    }
    expect(m.folds()).toBe(0);
    expect(m.briefs.has(m.session)).toBe(false);
    // Taken over, the morning's reads would ride raw into the owner's turn.
    expect(m.carries.has(m.session)).toBe(false);
    expect(answeredFresh(m.trail)).toHaveLength(1);
  }
});

it.each([
  ['a run that does not start fresh', { source: suggestionsRun }],
  ['a fresh run on the schedule channel with no saved request', { source: scheduleNoRequest, fresh: true as const }],
  ['a fresh run the host starts on an event', { source: reactiveRun, fresh: true as const }],
  ['a fresh run that ended without its answer', { source: suggestionsRun, fresh: true as const, fails: true as const }],
  ['a fresh run that answered with no words',
    { source: suggestionsRun, fresh: true as const, wordless: true as const }],
])('%s closes as before', async (_label, opts) => {
  const m = await morning(opts);
  expect(answeredFresh(m.trail)).toEqual([]);
  // Its results are kept for the next turn, folded or riding raw; never dropped.
  const kept = m.folds() > 0 || JSON.stringify(m.carries.get(m.session) ?? []).includes('OUTLINE-C');
  expect(kept).toBe(true);
});

it('a fresh run that waits on a yes closes as before: the wait rides to the turn the answer starts', async () => {
  const m = await morning({ source: suggestionsRun, fresh: true, held: true });
  expect(answeredFresh(m.trail)).toEqual([]);
  expect(JSON.stringify(m.carries.get(m.session) ?? [])).toContain('awaiting_approval');
});
