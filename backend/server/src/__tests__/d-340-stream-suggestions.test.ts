/** D-340 slice 4 — the AI suggestions inside the stream (§3.2, §3.3), under D-340 ruling 13 (the owner,
 *  2026-11-15): the stream's time is when Recued starts preparing the day, and its suggestions start then
 *  too, with no head start. The message waits while they make progress and goes ONCE: with them inside,
 *  under what holds today and ending with "Talk it over", or with a plain line saying why they are
 *  missing (failed, out of lookups, stuck for `SUGGESTIONS_STALL_MS`, past `SUGGESTIONS_BACKSTOP_MS`).
 *  Suggestions that finish after it went are in Today and their conversation, never a notice of their
 *  own: a second message that changes a list already planned around is a second decision point.
 *
 *  Through the real scheduler, its gated read, the Yours service, the scheduled-prompt service, its
 *  turn queue and the done notices. Only the sources and the send are stand-ins, and a turn writes
 *  its answer: no model runs. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURSUIT_CLASS_ID, SITUATION_SUGGESTIONS_NOTES_MAX, type ExecutionSource, type InternalToolRegistry, type SituationFact, type SituationQuery, type YoursCommandResult } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import type { WsClient } from '../ws-server.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { createScheduledSituations, SUGGESTIONS_MISSING } from '../situations/scheduled-situations.js';
import { createYoursService } from '../situations/yours-service.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
import { agendaSuggestionsCron, agendaSuggestionsPrompt, SUGGESTIONS_BACKSTOP_MS, SUGGESTIONS_CALL_STALL_MS, SUGGESTIONS_RUN_TOOLS, SUGGESTIONS_STALL_MS, SUGGESTIONS_TOOL_ROUNDS } from '../situations/agenda-suggestions.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { createPromptScheduleDoneRuntime, DONE_TEXT_MAX_CHARS } from '../prompt-schedule-done.js';
import { TOOL_BUDGET_EXHAUSTED_MESSAGE } from '../chat-turn-budget.js';
import { SOURCE_PAUSE_WAIT_MS } from '../chat-turn-executor.js';
import type { NotificationSendArgs } from '../notification-handler.js';
import { createPursuitStepOffers } from '../situations/pursuit-steps.js';
import { createPursuitMilestoneReviews } from '../situations/pursuit-milestones.js';

// Monday 19 October 2026, 06:00 UTC (the server's zone is UTC).
const MORNING = Date.parse('2026-10-19T06:00:00Z');
const at = (time: string, day = '2026-10-19') => Date.parse(`${day}T${time}:00Z`);
const fact = (collection: string, id: string, title: string, kind: string, from: number, to: number): SituationFact => ({
  ref: { collection, id }, title, kind, basis: 'declared', when: { from, to }, act_by: from, valid_until: to, people: [], subjects: [], related: [],
  evidence: [{ collection, id }], updated_at: MORNING - 86_400_000, consequence: 'routine' });
// Monday's run and lunch, Tuesday's dentist, nothing on Wednesday, Thursday's flight.
const EVENTS = [
  fact('calendar', 'work:run', 'Run 5 km', 'calendar', at('07:00'), at('07:45')),
  fact('calendar', 'work:lunch', 'Lunch with Sam', 'calendar', at('13:00'), at('14:00')),
  fact('calendar', 'work:dentist', 'Dentist', 'calendar', at('09:00', '2026-10-20'), at('10:00', '2026-10-20')),
  fact('calendar', 'work:flight', 'Flight EI 158', 'calendar', at('15:00', '2026-10-22'), at('17:30', '2026-10-22')),
];
const STATE = { ...fact('asset', 'ring', 'Short night · Oura ring', 'asset_state', at('05:00'), at('22:00')), ref: { collection: 'asset', id: 'ring', field: 'rules.sleep' } };
const ANSWER = 'Leave at 06:40 for the run: the park gates open at 06:45.\nBring the gym bag to lunch.';
// 2026-12-12 (D-342 §64) — a pursuit whose step is due, as the asset source lists one: at no time, and only to a read that
// asks for pursuits (`include_pursuits`), as the suggestions' read and the stream's look at it do.
const PURSUIT: SituationFact = { ref: { collection: 'asset', id: 'tennis' }, title: 'Play tennis', kind: 'pursuit', basis: 'declared', people: [],
  subjects: [], related: [], evidence: [{ collection: 'asset', id: 'tennis' }], updated_at: MORNING - 86_400_000, consequence: 'routine',
  suggest_step: { how_often: 'weekly', last_done: 'Sat 2026-10-10' } };
const BASE = 'https://owner.example.test/';
const signature = { server_kind: 'recued' as const, version: 'fixture', instance_id: 'd340-s4' };
const paired = { instance_id: 'wc_1', client_kind: 'webclient', user_id: 'owner', client_token_id: 'paired' } as unknown as WsClient;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); vi.restoreAllMocks(); });

/** `base`: the server's public address, or null for none. `quietEnd`: quiet hours, as the stream reads them. `stepDue`: a
 *  pursuit's step is due ({@link PURSUIT}). */
const fixture = (options: { base?: string | null; quietEnd?: (minute: number) => number | null; recheckMs?: number; stepDue?: true } = {}) => {
  let clock = MORNING;
  const db = new Database(':memory:'); ensureWorkEntitySchema(db); ensureChatSchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const assetRead = vi.fn((query: SituationQuery) => [STATE, ...(options.stepDue && query.include_pursuits === true ? [PURSUIT] : [])]);
  const query = createSituationQuery({ now: () => clock, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }),
    sources: [{ id: 'calendar', collection: 'calendar', verb_op: 'core.work-entity.read', read: vi.fn(() => EVENTS) },
      { id: 'asset', collection: 'asset', verb_op: 'core.work-entity.read', read: assetRead }] });
  const sent: NotificationSendArgs[] = [];
  const send = vi.fn(async (message: NotificationSendArgs) => { sent.push(message); return { delivered_to: ['telegram'] }; });
  const store = createSituationStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => clock });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC', now: () => clock });
  const yours = createYoursService({ db, work, dispatchers, occurrences, situations: store, now: () => clock, timeZone: () => 'UTC', isVaultUnlocked: () => true });
  // The chat's scheduled prompts, where a stream's AI suggestions are asked for. A turn writes its
  // conversation's answer, after `holding` lets it go.
  const chat = createChatStore(db); const plans = createSqliteChatPlanStore(db);
  const answers = new Map<string, string>(); const failing = new Set<string>(); let holding: Promise<void> | undefined;
  /** 2026-12-19 — runs that had a lookup refused before they answered (or, with no answer, wrote none). */
  const refused = new Set<string>(); const silent = new Set<string>();
  const runTurn = async (input: { queue_turn_id?: string; session_id: string }): Promise<{ turn_id: string }> => {
    if (holding) await holding;
    if (refused.has(input.session_id)) {
      const call = { id: `call:${input.queue_turn_id}`, session_id: input.session_id, turn_id: input.queue_turn_id!, role: 'tool' as const,
        content: 'Tool call', target_server: 'self', ts: clock, picker_at_send: { display_name: 'Self', signature },
        model_used: { provider: 'fixture', model_id: 'fixture' } };
      await chat.toolCalls!.start({ ...call, tool_name: 'situation.query' });
      await chat.appendMessage({ ...call, id: `refused:${input.queue_turn_id}`, content: 'situation.query: `close: true` goes with one day.',
        tool_call_settlements: [{ message_id: call.id, state: 'failed' }] });
      if (silent.has(input.session_id)) return { turn_id: input.queue_turn_id! };
    }
    await chat.appendMessage({ id: `answer:${input.queue_turn_id}`, session_id: input.session_id, role: 'assistant',
      content: answers.get(input.session_id) ?? ANSWER, turn_id: input.queue_turn_id!, target_server: 'self', ts: clock,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } });
    // A run that wrote its answer and then failed.
    if (failing.has(input.session_id)) throw new Error('provider failure');
    return { turn_id: input.queue_turn_id! };
  };
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const base = createChatOrchestrator({ chatStore: chat, registry, selfSignature: signature });
  const queue = withQueuedChatTurns({ ...base, runTurn }, { db, store: chat, pollMs: 10 }).turnQueue!;
  const schedules = createPromptSchedules({ db, store: chat, instanceId: 'd340-s4', now: () => clock, runTurn, queue,
    readPlans: (session, turn) => plans.listForTurn(session, turn) });
  // As `compose-collection-context.ts` and `compose-listeners.ts` compose them.
  const scheduled = createScheduledSituations({ db, work, store, query, timeZone: () => 'UTC', isVaultUnlocked: () => true,
    isQuiet: () => false, now: () => clock, send, overview: () => yours.overview(), promptSchedules: () => schedules,
    ...(options.quietEnd ? { quietEnd: options.quietEnd } : {}), ...(options.recheckMs !== undefined ? { suggestionsRecheckMs: options.recheckMs } : {}) });
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now: () => clock, isVaultUnlocked: () => true }));
  schedules.setRunGate('agenda', (schedule, due_at) => scheduled.agendaRunGate(schedule, due_at));
  yours.bindScheduled(scheduled);
  const readAnswer = async (session_id: string, message_id: string) => (await chat.listMessagePage(session_id, 1, undefined, { around_message_id: message_id }))
    .messages.find(message => message.id === message_id);
  scheduled.bindSuggestionAnswers({ readAnswer, publicBaseUrl: () => (options.base === undefined ? BASE : options.base) });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const notify = vi.fn<NotificationBlock['notify']>(async () => {});
  const done = createPromptScheduleDoneRuntime({ db, schedules, auditLog: { logActivity: vi.fn(async () => {}) }, notifier: { notify },
    readAnswer, now: () => clock, canRun: () => true, getPublicBaseUrl: () => BASE, isQuiet: () => false, gate: scheduled.agendaDoneGate });
  cleanups.push(async () => { done.stop(); await yours.stop(); await scheduled.stop(); queue.close(); db.close(); });
  const handlers = makeYoursHandlers(yours)!.handlers;
  const change = (input: unknown) => handlers['yours.change']!(input as never, paired) as Promise<YoursCommandResult>;
  /** A stream's suggestions' schedule. */
  const suggestions = async (kind: 'daily' | 'weekly' = 'daily') => {
    const id = store.readSetting<{ schedule_id?: string }>(kind === 'daily' ? 'situations.agenda_suggestions' : 'situations.weekly_suggestions', {}).schedule_id;
    return await schedules.get(id!);
  };
  const settled = (session: string) => vi.waitFor(async () => {
    const rows = (await queue.snapshot(session)).turns;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some(row => ['queued', 'running', 'cancelling'].includes(row.status))).toBe(false);
  });
  /** The suggestions' clock admits what is due at `time`, and the queue finishes it. */
  const clockRun = async (time: number, kind: 'daily' | 'weekly' = 'daily') => { clock = time; await schedules.tick(); await settled((await suggestions(kind)).session_id); };
  /** The daily stream, with its Agenda and AI suggestions, at `time`. */
  const stream = async (time: string, kind: 'daily' | 'weekly' = 'daily', day: 'today' | 'tomorrow' = 'today') => {
    await change({ action: 'stream.update', stream: kind, settings: { enabled: true, time, day, weekday: 1, agenda: true, suggestions: true } });
  };
  scheduled.takeOverStreams();
  return { db, work, scheduled, yours, schedules, change, sent, notify, done, suggestions, settled, clockRun, stream, answers, failing, refused, silent,
    /** 2026-12-12 (D-342 §64) — the reads that asked for pursuits: the gates' look for a step, as no other read here does. */
    pursuitReads: () => assetRead.mock.calls.filter(([query]) => query.include_pursuits === true).length,
    setClock: (value: number) => { clock = value; },
    hold: () => { let release = () => {}; holding = new Promise<void>(resolve => { release = resolve; }); return () => { holding = undefined; release(); }; },
    claim: (schedule_id: string) => (db.prepare('SELECT outcome FROM chat_prompt_done_notices WHERE schedule_id=?').all(schedule_id) as Array<{ outcome: string }>)
      .map(row => row.outcome) };
};

describe('D-340 ruling 13 — the suggestions start when the stream does (§3.3)', () => {
  it('start at the stream\'s time, know their lookups are few, and keep the Agenda\'s own time', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    expect(schedule.cron_expression).toBe('30 7 * * *');
    expect(schedule.prompt).toContain('My agenda for today goes to me with your suggestions as soon as you answer.');
    // The read holds the pursuits and their recorded days, and the lookups are a ceiling in no order:
    // told there was "room for 2 lookups after reading today", 7 of 15 live runs spent a second round
    // looking for what the owner had done on a pursuit.
    // 2026-12-12 (D-342 §68; the owner: "fix the wording then commit") — the pursuits' days for the pursuits it lists, and
    //   a read that lists none says none is due: told the read had "my pursuits", a morning that listed none read them as
    //   missing, and one live answer told the owner "no pursuits are marked for a step".
    expect(schedule.prompt).toContain('That read has what most suggestions need, and the days I recorded each pursuit it lists: look '
      + `something else up only if a suggestion cannot do without it, at most ${String(SUGGESTIONS_TOOL_ROUNDS - 1)} lookups besides the read. `
      + 'When it lists no pursuit, none is due: suggest from its items alone, and say nothing of my pursuits. Then suggest what would help');
    expect(schedule.prompt).not.toContain('my pursuits and the days I recorded each too');
    expect(schedule.prompt).not.toContain('after reading');
    const agenda = { enabled: true, time: '00:05', day: 'today' as const, frequency: 'daily' as const, weekday: 1, suggestions: true };
    expect(agendaSuggestionsCron({ ...agenda, head_start: true })).toBe('5 0 * * *');
    expect(agendaSuggestionsCron({ ...agenda, frequency: 'weekly', weekday: 7, head_start: true })).toBe('5 0 * * 0');
    expect(agendaSuggestionsCron(agenda)).toBe('5 0 * * *');
  });

  it('take the stream\'s own rounds, and no other run does', async () => {
    const f = fixture();
    await f.stream('07:30'); await f.stream('07:30', 'weekly');
    const run = (schedule_id: string) => ({ channel: 'schedule', actor: 'system', schedule_id,
      prompt_schedule: { schedule_id, occurrence_id: 'occurrence-1', revision: 1, due_at: at('07:30'), cron: '30 7 * * *' } }) as ExecutionSource;
    expect(f.scheduled.suggestionsToolRounds(run((await f.suggestions()).schedule_id))).toBe(SUGGESTIONS_TOOL_ROUNDS);
    expect(f.scheduled.suggestionsToolRounds(run((await f.suggestions('weekly')).schedule_id))).toBe(SUGGESTIONS_TOOL_ROUNDS);
    expect(f.scheduled.suggestionsToolRounds(run('someone-elses'))).toBeUndefined();
    expect(f.scheduled.suggestionsToolRounds({ channel: 'chat', actor: 'user_self' } as ExecutionSource)).toBeUndefined();
    // 2026-11-30 (the season drive) — and open fresh, listing only the reads a day's suggestions use;
    // no other run, and no owner's chat ("Talk it over" in their conversation keeps its tail).
    for (const kind of ['daily', 'weekly'] as const) {
      const own = run((await f.suggestions(kind === 'daily' ? undefined : kind)).schedule_id);
      expect(f.scheduled.suggestionsStartFresh(own)).toBe(true);
      expect(f.scheduled.suggestionsRunTools(own)).toBe(SUGGESTIONS_RUN_TOOLS);
      // And they wait out a short pause of their AI source (the owner, 2026-11-30).
      expect(f.scheduled.suggestionsPauseWait(own)).toBeTypeOf('function');
      // And say when each model call starts (2026-12-12, D-342 §68).
      expect(f.scheduled.suggestionsModelCall(own)).toBeTypeOf('function');
    }
    for (const other of [run('someone-elses'), { channel: 'chat', actor: 'user_self' } as ExecutionSource]) {
      expect(f.scheduled.suggestionsStartFresh(other)).toBe(false);
      expect(f.scheduled.suggestionsRunTools(other)).toBeUndefined();
      expect(f.scheduled.suggestionsPauseWait(other)).toBeUndefined();
      expect(f.scheduled.suggestionsModelCall(other)).toBeUndefined();
    }
    // The day's read and lookups only: no write, schedule or CRM enrichment.
    expect([...SUGGESTIONS_RUN_TOOLS].sort()).toEqual(['calendar.search', 'contact.read', 'document.search', 'mail.search', 'recall.search',
      'situation.query', 'work.read', 'work.search']);
  });

  it('⛔ keep the backstop out of the rounds\' reach: raising the rounds means revisiting it (the owner, 2026-11-15)', () => {
    // Each round is a model reply (≤ about a minute measured) and its lookups; the stall limit already
    // ends a run that stops moving. If the rounds grow so that a working run could outlast the backstop,
    // this fails, so the backstop is raised with them.
    expect(SUGGESTIONS_TOOL_ROUNDS * SUGGESTIONS_STALL_MS).toBeLessThanOrEqual(SUGGESTIONS_BACKSTOP_MS);
    // 2026-12-12 (D-342 §68) — a reply is no longer that short (one answer took 244 s): a call in progress is moving
    // for its own limit, and every round's may run to it.
    expect(SUGGESTIONS_TOOL_ROUNDS * SUGGESTIONS_CALL_STALL_MS).toBeLessThanOrEqual(SUGGESTIONS_BACKSTOP_MS);
  });

  it('run for the day the stream goes, and skip a day the Agenda lists nothing', async () => {
    const f = fixture();
    await f.stream('00:05');
    const schedule = await f.suggestions();
    expect(schedule.cron_expression).toBe('5 0 * * *');
    // Wednesday has nothing on; Thursday has the flight.
    expect(await f.scheduled.agendaRunGate(schedule, at('00:05', '2026-10-21'))).toBe('skip');
    expect(await f.scheduled.agendaRunGate(schedule, at('00:05', '2026-10-22'))).toBe('run');
    await f.clockRun(at('00:05', '2026-10-20'));
    await f.scheduled.tick();
    expect(f.sent.map(message => message.title)).toEqual(['Your day · Tue 20 Oct']);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect((await f.yours.overview()).suggestions).toEqual({ text: ANSWER, session_id: schedule.session_id, day: '2026-10-20' });
  });
});

describe('D-340 ruling 13 — one message, with them inside (§3.2, §3.3)', () => {
  it('in a stream that lists tomorrow', async () => {
    const f = fixture();
    await f.stream('07:30', 'daily', 'tomorrow');
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent.map(message => message.title)).toEqual(['Your day · Tue 20 Oct']);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
  });

  it('when quiet hours carry its time past midnight: the evening\'s, in the morning\'s stream', async () => {
    // A stream at 23:30, in quiet hours from 23:00 to 07:00: it goes at 07:00 the morning after.
    const f = fixture({ quietEnd: minute => minute >= 23 * 60 ? 7 * 60 : null });
    await f.stream('23:30');
    expect((await f.suggestions()).cron_expression).toBe('30 23 * * *');
    await f.clockRun(at('23:30'));
    f.setClock(at('07:00', '2026-10-20')); await f.scheduled.tick();
    expect(f.sent.map(message => message.title)).toEqual(['Your day · Tue 20 Oct']);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
  });

  it('a Send now before the stream\'s time goes without them, and the stream then carries them', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.setClock(at('07:25')); await f.change({ action: 'stream.send_now', stream: 'daily' });
    expect(f.sent[0]!.text).not.toContain('Suggestions');
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(2);
    expect(f.sent[1]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect(f.claim(schedule.schedule_id)).toEqual(['included']);
  });

  it('under what holds today, ending with "Talk it over", and they do not go again on their own', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    await f.clockRun(at('07:30'));
    await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    await f.scheduled.tick();
    expect(f.sent.map(message => message.text)).toEqual([['Short night · Oura ring · until 22:00', '',
      'Suggestions', ...ANSWER.split('\n'), `Talk it over: https://owner.example.test/#chat/session/${encodeURIComponent(schedule.session_id)}`, '',
      'Agenda', '07:00 Run 5 km', '13:00 Lunch with Sam'].join('\n')]);
    expect(f.claim(schedule.schedule_id)).toEqual(['included']);
    // Today shows when it started preparing and how its suggestions went.
    expect(f.scheduled.agendaStatus().streams!.daily.last_sent).toMatchObject({ prepared_at: at('07:30'), suggestions: 'included' });
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    // A Send now later that day does not carry them again; Today still shows them.
    await f.change({ action: 'stream.send_now', stream: 'daily' });
    expect(f.sent).toHaveLength(2);
    expect(f.sent[1]!.text).not.toContain('Suggestions');
    expect((await f.yours.overview()).suggestions).toEqual({ text: ANSWER, session_id: schedule.session_id, day: '2026-10-19' });
    f.setClock(at('06:00', '2026-10-20'));
    expect((await f.yours.overview()).suggestions).toBeUndefined();
  });

  it('cuts a long answer as a notice does, and says where to reply without a public address', async () => {
    const f = fixture({ base: null });
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.answers.set(schedule.session_id, `${'x'.repeat(DONE_TEXT_MAX_CHARS)}END`);
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    const lines = f.sent[0]!.text.split('\n');
    expect(lines.slice(2, 5)).toEqual(['Suggestions', `${'x'.repeat(DONE_TEXT_MAX_CHARS)}…`, 'Talk it over: reply to this message, or open Today in Recued.']);
    expect((await f.yours.overview()).suggestions!.text).toBe(`${'x'.repeat(DONE_TEXT_MAX_CHARS)}…`);
  });

  // 2026-12-24 — the message and Today's card are plain text: a mark only the app's chat opens was shown as written.
  it('says them without the marks of their sources, in the message and on Today, before the cut', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const mark = '[source](#source/src_a8ea0e9d315bc99a03898b64)';
    f.answers.set(schedule.session_id, `- Book the boiler service ${mark}\n- Answer Kiln & Co ([order 4417](#data/mail/record/personal/3f2a))`);
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    const said = '- Book the boiler service\n- Answer Kiln & Co (order 4417)';
    expect(f.sent[0]!.text).toContain(`Suggestions\n${said}\nTalk it over`);
    expect((await f.yours.overview()).suggestions!.text).toBe(said);
  });

  it('a weekly stream carries its own, and the daily one its own', async () => {
    const f = fixture();
    await f.stream('07:30'); await f.stream('07:30', 'weekly');
    const daily = await f.suggestions(); const weekly = await f.suggestions('weekly');
    expect(weekly.cron_expression).toBe('30 7 * * 1');
    f.answers.set(daily.session_id, 'Daily: leave at 06:40.'); f.answers.set(weekly.session_id, 'Weekly: book the dentist taxi.');
    f.setClock(at('07:30')); await f.schedules.tick(); await f.settled(daily.session_id); await f.settled(weekly.session_id);
    await f.scheduled.tick();
    const byTitle = Object.fromEntries(f.sent.map(message => [message.title?.split(' · ')[0], message.text]));
    expect(byTitle['Your day']).toContain('Suggestions\nDaily: leave at 06:40.\n');
    expect(byTitle['Your day']).not.toContain('Weekly:');
    expect(byTitle['Your week']).toContain('Suggestions\nWeekly: book the dentist taxi.\n');
    expect(byTitle['Your week']).not.toContain('Daily:');
    expect([...f.claim(daily.schedule_id), ...f.claim(weekly.schedule_id)]).toEqual(['included', 'included']);
  });
});

describe('D-340 ruling 13 — the message waits for them, or says why they are missing', () => {
  it('waits while the run is going, then goes once with them inside; never a second notice', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const release = f.hold();
    f.setClock(at('07:30')); await f.schedules.tick(); await f.scheduled.tick();
    f.setClock(at('07:31')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    release(); await f.settled(schedule.session_id);
    f.setClock(at('07:32')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('goes within moments of them finishing, without waiting for the next minute\'s tick', async () => {
    const f = fixture({ recheckMs: 20 });
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const release = f.hold();
    f.setClock(at('07:30')); await f.schedules.tick(); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    // Nobody ticks again: the waiting message checks on its own.
    release(); await f.settled(schedule.session_id);
    await vi.waitFor(() => expect(f.sent).toHaveLength(1), { timeout: 2_000 });
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
  });

  it('goes without a run that made no progress for the stall limit, says so, and never notifies them later', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const release = f.hold();
    f.setClock(at('07:30')); await f.schedules.tick(); await f.scheduled.tick();
    f.setClock(at('07:30') + SUGGESTIONS_STALL_MS - 60_000); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    f.setClock(at('07:30') + SUGGESTIONS_STALL_MS); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.stuck}\n`);
    expect(f.scheduled.agendaStatus().streams!.daily.last_sent).toMatchObject({ prepared_at: at('07:30'), suggestions: 'stuck',
      at: at('07:30') + SUGGESTIONS_STALL_MS });
    // They finish after it went: in Today and their conversation, with no notice of their own.
    release(); await f.settled(schedule.session_id);
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    expect((await f.yours.overview()).suggestions).toEqual({ text: ANSWER, session_id: schedule.session_id, day: '2026-10-19' });
  });

  // 2026-12-16 (the pursuits demo's fifth year, check-in 44: "Your day" went with "they did not start" while the morning's
  //   suggestions ran) — a clock waking to a missed day lets that day through its gate; the morning's own time can pass while
  //   the gate reads. The clock then has to be moved on from the day it let through, not from the time the gate finished,
  //   or the morning's own run is stepped over and the message waits for one that never comes. A server woken a minute
  //   before its stream does this; the drive's jump from 06:50 to 07:30 did it in the fifth year.
  for (const missed of ['let through', 'skipped'] as const) {
    it(`runs the morning's own suggestions after a missed day's are ${missed} while the clock passes their time`, async () => {
      const f = fixture(missed === 'let through' ? { stepDue: true } : {});
      f.setClock(at('06:00', '2026-10-18')); await f.stream('07:30');
      const schedule = await f.suggestions();
      // The 18th goes by unseen; the server wakes on the 19th at 06:50, and 07:30 passes while the gate reads the 18th.
      f.setClock(at('06:50'));
      f.schedules.setRunGate('agenda', async (s, due_at) => {
        const verdict = await f.scheduled.agendaRunGate(s, due_at);
        if (due_at < at('07:30')) f.setClock(at('07:30') + 5_000);
        return verdict;
      });
      await f.schedules.tick();
      if (missed === 'let through') await f.settled(schedule.session_id);
      await f.scheduled.tick();
      expect(f.sent).toHaveLength(0);
      // The morning's own run comes due next: it is not stepped over.
      expect((await f.suggestions()).next_run_at).toBe(at('07:30'));
      await f.clockRun(at('07:31')); await f.scheduled.tick();
      expect(f.sent).toHaveLength(1);
      expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}`);
      expect(f.sent[0]!.text).not.toContain(SUGGESTIONS_MISSING.not_started);
      const due = (f.db.prepare('SELECT due_at, turn_id FROM chat_prompt_occurrences WHERE schedule_id=? ORDER BY due_at')
        .all(schedule.schedule_id) as Array<{ due_at: number; turn_id: string | null }>);
      expect(due.map(row => row.due_at)).toEqual(missed === 'let through' ? [at('07:30', '2026-10-18'), at('07:30')] : [at('07:30')]);
      expect(due.every(row => row.turn_id !== null)).toBe(true);
    });
  }

  it('waits for a run waiting out a short pause of its AI source, counting the stall from when it calls again', async () => {
    // The owner, 2026-11-30: "add the wait to the morning suggestions too". The run waits out a pause of up
    // to three minutes (`SOURCE_PAUSE_WAIT_MS`) and says when the wait ends; it writes no row meanwhile.
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const release = f.hold();
    f.setClock(at('07:30')); await f.schedules.tick(); await f.scheduled.tick();
    const { turn_id } = f.db.prepare('SELECT turn_id FROM chat_prompt_occurrences WHERE schedule_id=?').get(schedule.schedule_id) as { turn_id: string };
    const own = { channel: 'schedule', actor: 'system', schedule_id: schedule.schedule_id, prompt_schedule: { schedule_id: schedule.schedule_id,
      occurrence_id: 'occurrence-1', revision: 1, due_at: at('07:30'), cron: '30 7 * * *' } } as ExecutionSource;
    // Its first call met a pause as long as it waits out: it calls again at 07:33.
    const until = at('07:30') + SOURCE_PAUSE_WAIT_MS;
    f.scheduled.suggestionsPauseWait(own)!(turn_id, until);
    f.setClock(at('07:30') + SUGGESTIONS_STALL_MS); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    f.setClock(until + SUGGESTIONS_STALL_MS - 60_000); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    // Calling again, it made no progress for the stall limit: the message goes without it, saying so.
    f.setClock(until + SUGGESTIONS_STALL_MS); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.stuck}\n`);
    release(); await f.settled(schedule.session_id);
  });

  it('waits for a run whose model call is in progress for 5 minutes from the call\'s start, and 3 again once a step follows it', async () => {
    // 2026-12-12 (D-342 §68; the owner, asked with the numbers: "5 min for a call"). A call writes no row until it
    // answers: Season N's Thursday and Friday answers, 244 s and 188 s of a model reasoning, were cut off at the
    // stall limit and the mornings went without them.
    const ownRun = (schedule_id: string) => ({ channel: 'schedule', actor: 'system', schedule_id, prompt_schedule: { schedule_id,
      occurrence_id: 'occurrence-1', revision: 1, due_at: at('07:30'), cron: '30 7 * * *' } }) as ExecutionSource;
    const turnOf = (f: ReturnType<typeof fixture>, schedule_id: string) =>
      (f.db.prepare('SELECT turn_id FROM chat_prompt_occurrences WHERE schedule_id=?').get(schedule_id) as { turn_id: string }).turn_id;
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    const release = f.hold();
    f.setClock(at('07:30')); await f.schedules.tick(); await f.scheduled.tick();
    // Its first call starts at 07:30:10, and is still going past the stall limit.
    const started = at('07:30') + 10_000;
    f.scheduled.suggestionsModelCall(ownRun(schedule.schedule_id))!(turnOf(f, schedule.schedule_id), started);
    f.setClock(started + SUGGESTIONS_STALL_MS); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    f.setClock(started + SUGGESTIONS_CALL_STALL_MS - 60_000); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    // A call that never answers is stuck at its own limit: the message goes without them, saying so.
    f.setClock(started + SUGGESTIONS_CALL_STALL_MS); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.stuck}\n`);
    release(); await f.settled(schedule.session_id);

    // A call followed by a row has ended: its lookup came back at 07:31, and from that row nothing moves.
    const g = fixture();
    await g.stream('07:30');
    const second = await g.suggestions();
    const let_go = g.hold();
    g.setClock(at('07:30')); await g.schedules.tick(); await g.scheduled.tick();
    const turn_id = turnOf(g, second.schedule_id);
    g.scheduled.suggestionsModelCall(ownRun(second.schedule_id))!(turn_id, at('07:30') + 10_000);
    await createChatStore(g.db).appendMessage({ id: 'lookup:result', session_id: second.session_id, role: 'tool', turn_id,
      content: 'situation.query: the day', target_server: 'self', ts: at('07:31'), picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'fixture', model_id: 'fixture' } });
    g.setClock(at('07:31') + SUGGESTIONS_STALL_MS - 60_000); await g.scheduled.tick();
    expect(g.sent).toHaveLength(0);
    g.setClock(at('07:31') + SUGGESTIONS_STALL_MS); await g.scheduled.tick();
    expect(g.sent).toHaveLength(1);
    expect(g.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.stuck}\n`);
    let_go(); await g.settled(second.session_id);

    // A call that met a pause of its AI source after 4 minutes: the wait is not the call's, and once it ends the call
    //   the run makes again is moving for 5 minutes from its own start.
    const h = fixture();
    await h.stream('07:30');
    const third = await h.suggestions();
    const free = h.hold();
    h.setClock(at('07:30')); await h.schedules.tick(); await h.scheduled.tick();
    const turn = turnOf(h, third.schedule_id); const source = ownRun(third.schedule_id);
    const first = at('07:30') + 10_000; const until = first + 4 * 60_000 + SOURCE_PAUSE_WAIT_MS;
    h.scheduled.suggestionsModelCall(source)!(turn, first);
    h.scheduled.suggestionsPauseWait(source)!(turn, until);
    h.setClock(first + SUGGESTIONS_CALL_STALL_MS); await h.scheduled.tick();
    expect(h.sent).toHaveLength(0);
    h.scheduled.suggestionsModelCall(source)!(turn, until);
    h.setClock(until + SUGGESTIONS_STALL_MS); await h.scheduled.tick();
    expect(h.sent).toHaveLength(0);
    h.setClock(until + SUGGESTIONS_CALL_STALL_MS); await h.scheduled.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.stuck}\n`);
    free(); await h.settled(third.session_id);
  });

  it('goes at once with a run that failed, saying so plainly, whatever it wrote', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.failing.add(schedule.session_id);
    await f.clockRun(at('07:30'));
    expect((await f.schedules.get(schedule.schedule_id)).last_outcome).toMatchObject({ status: 'failed' });
    await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.failed}\n`);
    expect(f.sent[0]!.text).not.toContain('provider failure');
    expect((await f.yours.overview()).suggestions).toBeUndefined();
  });

  it('2026-12-19 — goes with them inside when a lookup was refused and the run answered all the same, never "waiting on your approval"', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.refused.add(schedule.session_id);
    await f.clockRun(at('07:30'));
    expect((await f.schedules.get(schedule.schedule_id)).last_outcome).toMatchObject({ status: 'needs_attention', reason: 'tool_failed' });
    await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect(f.sent[0]!.text).not.toContain(SUGGESTIONS_MISSING.approval);
    expect((await f.yours.overview()).suggestions?.text).toBe(ANSWER);
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('2026-12-19 — reads that run as finished when it left no answer, not as waiting on an approval', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.refused.add(schedule.session_id); f.silent.add(schedule.session_id);
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.unfinished}\n`);
    expect(f.sent[0]!.text).not.toContain(SUGGESTIONS_MISSING.approval);
  });

  it('goes at once with a run that ran out of its lookups: says so, no notice, not on Today', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.answers.set(schedule.session_id, `I read the day.\n\n${TOOL_BUDGET_EXHAUSTED_MESSAGE}`);
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent[0]!.text).toContain(`Suggestions\n${SUGGESTIONS_MISSING.unfinished}\n`);
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    expect((await f.yours.overview()).suggestions).toBeUndefined();
  });

  it('a Run now the owner started is not this message\'s: it waits for its own run', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.setClock(at('07:25'));
    await f.schedules.runNow({ schedule_id: schedule.schedule_id, expected_revision: schedule.revision, submission_id: 'by-hand' });
    await f.settled(schedule.session_id);
    const { preview } = await f.change({ action: 'stream.preview', stream: 'daily' });
    expect(preview!.counts.suggestions).toBe(0);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
  });

  it('says nothing with the suggestions off, and carries nothing from another day', async () => {
    const f = fixture();
    await f.stream('07:30');
    const schedule = await f.suggestions();
    await f.clockRun(at('07:30'));
    // Monday's, unsent, are not Tuesday's.
    f.setClock(at('07:29', '2026-10-20'));
    const { preview } = await f.change({ action: 'stream.preview', stream: 'daily' });
    expect(preview!.counts.suggestions).toBe(0);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions: false } });
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).not.toContain('Suggestions');
    expect(f.claim(schedule.schedule_id)).toEqual([]);
  });
});

describe('2026-12-01 — a step the suggestions were offered stands only if the message that went carries it', () => {
  // A full morning left the marked pursuit's step out; counted as asked anyway, a Weekly one then waited a week and a
  // Monthly one a month. The message that goes settles it (`PursuitStepOffers.settle`), through the real stream.
  it('goes back to the offer before when the message went without its step, and stands when it carried it', async () => {
    const f = fixture();
    await f.stream('07:30');
    const offers = createPursuitStepOffers(f.db);
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn piano',
      class_id: PURSUIT_CLASS_ID } as never, MORNING - 86_400_000);
    // The run's read is offered a step on the piano, as the suggestions' read takes it (`sources.ts`); its answer is
    // about the run and lunch.
    expect(offers.take([{ id: piano.id, every_days: 7 }], at('07:30'), 'UTC')).toBe(piano.id);
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect(offers.offered(piano.id)).toBeUndefined();
    // The next morning it is offered again, and this time the answer carries it.
    f.answers.set((await f.suggestions()).session_id, '- Piano practice at 18:00: free after work');
    expect(offers.take([{ id: piano.id, every_days: 7 }], at('07:30', '2026-10-20'), 'UTC')).toBe(piano.id);
    await f.clockRun(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.sent[1]!.text).toContain('- Piano practice at 18:00');
    expect(offers.offered(piano.id)).toBe(at('07:30', '2026-10-20'));
  });
  // 2026-12-14 (D-342 §79) — live, "Your week"'s answer, which gave no step, settled the morning's two as left out: an
  //   offer's window is a time, not a run, and the week's message went first.
  it('settles none of the morning\'s offers by "Your week" while it leaves the pursuits to the mornings, and its own without them', async () => {
    const f = fixture();
    await f.stream('07:40'); await f.stream('07:30', 'weekly');
    const offers = createPursuitStepOffers(f.db);
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn piano',
      class_id: PURSUIT_CLASS_ID } as never, MORNING - 86_400_000);
    // The week's suggestions at 07:30, about the week's items; the morning's at 07:40 give the piano its step.
    f.answers.set((await f.suggestions()).session_id, '- Piano practice at 18:00: free after work');
    await f.clockRun(at('07:30'), 'weekly');
    // The morning's read takes the piano's offer, then "Your week" goes, its answer giving no step.
    f.setClock(at('07:40'));
    expect(offers.take([{ id: piano.id, every_days: 7 }], at('07:40'), 'UTC')).toBe(piano.id);
    await f.scheduled.tick();
    const week = f.sent.find(message => message.title?.startsWith('Your week'));
    expect(week?.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect(offers.offered(piano.id)).toBe(at('07:40'));
    // "Your day" carries it, and the offer stands.
    await f.clockRun(at('07:40')); await f.scheduled.tick();
    expect(f.sent.find(message => message.title?.startsWith('Your day'))?.text).toContain('- Piano practice at 18:00');
    expect(offers.offered(piano.id)).toBe(at('07:40'));
    // With the daily stream sending no suggestions, the week offers the steps, and its answer settles its own: left out.
    const g = fixture();
    await g.stream('07:30', 'weekly');
    const own = createPursuitStepOffers(g.db);
    const guitar = g.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn guitar',
      class_id: PURSUIT_CLASS_ID } as never, MORNING - 86_400_000);
    expect(own.take([{ id: guitar.id, every_days: 7 }], at('07:30'), 'UTC')).toBe(guitar.id);
    await g.clockRun(at('07:30'), 'weekly'); await g.scheduled.tick();
    expect(g.sent.find(message => message.title?.startsWith('Your week'))?.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect(own.offered(guitar.id)).toBeUndefined();
  });
  // 2026-12-02 (the year time-lapse) — the piano had "Look into a Grade 2 piano exam" at all four of its reviews.
  it('keeps the milestone idea the message gave the pursuit the run offered for a review, for its next review', async () => {
    const f = fixture();
    await f.stream('07:30');
    const reviews = createPursuitMilestoneReviews(f.db);
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn piano',
      class_id: PURSUIT_CLASS_ID } as never, MORNING - 86_400_000);
    // The run's read offers the piano a milestone review, as the suggestions' read takes it (`sources.ts`); with sessions in
    //   three weeks, as a first idea waits for (2026-12-16, D-342 §84 slice 3).
    expect(reviews.take([{ id: piano.id, signature: 'a', since: MORNING - 400 * 86_400_000, session_weeks: 3 }], at('07:30'))).toBe(piano.id);
    f.answers.set((await f.suggestions()).session_id, '- Look into a Grade 2 piano exam at 16:30: you are free from 16:00\n- Pack your gym bag');
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent[0]!.text).toContain('- Look into a Grade 2 piano exam at 16:30');
    expect(reviews.lastIdea(piano.id)).toEqual({ idea: 'Look into a Grade 2 piano exam', said_at: at('07:30') });
  });
});

describe('2026-12-01 — after days the server missed, the suggestions are the morning\'s the stream goes', () => {
  // The year time-lapse: after a week's jump the first tick came just after 07:30, the suggestions due six days before
  // were gated as that day's, and the next run, worked out from a minute on, was tomorrow's. Every later "Your day" went
  // without them ("not_started").
  it('runs them once, for the morning the stream goes, not for a day long gone', async () => {
    const f = fixture();
    await f.stream('07:30');
    await f.clockRun(at('07:30')); await f.scheduled.tick();
    expect(f.sent.map((message) => message.title)).toEqual(['Your day · Mon 19 Oct']);
    // Three days on, the first tick comes 20 seconds after the time: Tuesday's and Wednesday's runs were missed.
    await f.clockRun(at('07:30', '2026-10-22') + 20_000); await f.scheduled.tick();
    expect(f.sent.map((message) => message.title)).toEqual(['Your day · Mon 19 Oct', 'Your day · Thu 22 Oct']);
    expect(f.sent[1]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    expect((f.db.prepare('SELECT due_at FROM chat_prompt_occurrences ORDER BY due_at').all() as Array<{ due_at: number }>).map((row) => row.due_at))
      .toEqual([at('07:30'), at('07:30', '2026-10-22')]);
  });
});

// 2026-12-05 (the owner: "add the notes box and read-only view to the list", then "go ahead with item 7") — the request is
//   Recued's: How often, Days of week, private items and the step's read-back depend on its rules. The owner's own notes
//   end it, and the status gives it to read.
describe('2026-12-05 — the owner\'s notes for a stream\'s AI suggestions, after the request\'s rules', () => {
  const NOTE = ' My own notes for these suggestions follow. Where one asks for something the rules above do not allow, such as '
    + 'naming what they leave out or a step on a pursuit not marked, the rules hold. My notes: ';
  it('end the request its schedule runs, trimmed, each stream its own; the status gives the request to read', async () => {
    const f = fixture();
    await f.stream('07:30'); await f.stream('08:00', 'weekly');
    const before = (await f.suggestions()).prompt;
    expect(before.endsWith('If nothing is worth suggesting, say so in one line.')).toBe(true);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: '  Keep it short. Nothing before 08:00.  ' } });
    await f.change({ action: 'stream.update', stream: 'weekly', settings: { suggestions_notes: 'Plan the Sunday cook.' } });
    const daily = (await f.suggestions()).prompt; const weekly = (await f.suggestions('weekly')).prompt;
    expect(daily).toBe(`${before}${NOTE}Keep it short. Nothing before 08:00.`);
    expect(weekly.endsWith(`${NOTE}Plan the Sunday cook.`)).toBe(true);
    expect(weekly).not.toContain('Keep it short');
    expect(f.scheduled.streamSettings('daily').suggestions_notes).toBe('Keep it short. Nothing before 08:00.');
    expect(f.scheduled.streamStatus('daily').suggestions_prompt).toBe(daily);
    expect(f.scheduled.streamStatus('weekly').suggestions_prompt).toBe(weekly);
    // A save that names no notes keeps them; an empty one takes them out.
    await f.change({ action: 'stream.update', stream: 'daily', settings: { time: '07:45' } });
    expect((await f.suggestions()).prompt.endsWith(`${NOTE}Keep it short. Nothing before 08:00.`)).toBe(true);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: '' } });
    expect((await f.suggestions()).prompt.endsWith('If nothing is worth suggesting, say so in one line.')).toBe(true);
  });

  it('refuses notes longer than the box holds, or that are not words, and keeps what was saved', async () => {
    const f = fixture();
    await f.stream('07:30');
    await f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: 'Keep it short.' } });
    await expect(f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: 'x'.repeat(SITUATION_SUGGESTIONS_NOTES_MAX + 1) } }))
      .rejects.toThrow(`Notes for the AI suggestions are at most ${String(SITUATION_SUGGESTIONS_NOTES_MAX)} characters`);
    await expect(f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: 7 } })).rejects.toThrow('Notes for the AI suggestions are words');
    expect(f.scheduled.streamSettings('daily').suggestions_notes).toBe('Keep it short.');
    // As many as the box holds, the spaces around them aside.
    await f.change({ action: 'stream.update', stream: 'daily', settings: { suggestions_notes: ` ${'y'.repeat(SITUATION_SUGGESTIONS_NOTES_MAX)} ` } });
    expect(f.scheduled.streamSettings('daily').suggestions_notes).toHaveLength(SITUATION_SUGGESTIONS_NOTES_MAX);
  });

  it('a request with no notes, or only spaces, ends with its rules', () => {
    const agenda = { enabled: true, time: '07:30', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as const;
    expect(agendaSuggestionsPrompt({ ...agenda, notes: '   ' })).toBe(agendaSuggestionsPrompt(agenda));
    expect(agendaSuggestionsPrompt(agenda).endsWith('If nothing is worth suggesting, say so in one line.')).toBe(true);
  });
});

// 2026-12-12 (D-342 §64; the owner: "do the latter", of still running the suggestions when a marked pursuit is due) — a day
// the Agenda lists nothing for ran no suggestions (D-338 §5), and a pursuit has no time, so its step never came on one.
describe('2026-12-12 (D-342 §64) — a day with nothing on, while a pursuit\'s step is due', () => {
  it('runs the suggestions, waits for them, and sends "Your day" with them alone', async () => {
    const f = fixture({ stepDue: true });
    await f.stream('07:30');
    const schedule = await f.suggestions();
    // Wednesday has nothing on, and the step is due.
    expect(await f.scheduled.agendaRunGate(schedule, at('07:30', '2026-10-21'))).toBe('run');
    const release = f.hold();
    f.setClock(at('07:30', '2026-10-21')); await f.schedules.tick(); await f.scheduled.tick();
    f.setClock(at('07:31', '2026-10-21')); await f.scheduled.tick();
    expect(f.sent).toHaveLength(0);
    release(); await f.settled(schedule.session_id);
    f.setClock(at('07:32', '2026-10-21')); await f.scheduled.tick();
    expect(f.sent.map(message => message.title)).toEqual(['Your day · Wed 21 Oct']);
    expect(f.sent[0]!.text).toContain(`Suggestions\n${ANSWER}\n`);
    await f.done.tick(); await f.done.tick();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('runs a week\'s with nothing on while one is due, and not without', async () => {
    const free = fixture(); const due = fixture({ stepDue: true });
    for (const f of [free, due]) await f.stream('07:30', 'weekly');
    // The week from Monday 26 October has nothing on.
    expect(await free.scheduled.agendaRunGate(await free.suggestions('weekly'), at('07:30', '2026-10-26'))).toBe('skip');
    expect(await due.scheduled.agendaRunGate(await due.suggestions('weekly'), at('07:30', '2026-10-26'))).toBe('run');
  });

  it('sends nothing when they are missing: why they are missing goes only beside something else', async () => {
    const f = fixture({ stepDue: true });
    await f.stream('07:30');
    const schedule = await f.suggestions();
    f.failing.add(schedule.session_id);
    await f.clockRun(at('07:30', '2026-10-21'));
    expect((await f.schedules.get(schedule.schedule_id)).last_outcome).toMatchObject({ status: 'failed' });
    await f.scheduled.tick();
    // The day's run is done with, sending nothing; a later tick sends nothing either, nor looks for a step again (a whole
    // read, each tick of the day). ("Your week", late from the days the clock skipped, goes at its own time: not this
    // stream's.)
    expect(f.db.prepare("SELECT state FROM scheduled_situation_runs WHERE mode='stream'").all()).toEqual([{ state: 'skipped' }]);
    const looks = f.pursuitReads(); expect(looks).toBeGreaterThan(0);
    f.setClock(at('09:00', '2026-10-21')); await f.scheduled.tick();
    expect(f.sent.filter(message => message.title?.startsWith('Your day'))).toEqual([]);
    expect(f.pursuitReads()).toBe(looks);
  });
});

// 2026-12-25 (D-342 §106; the owner's yes to fixing "It has suggested steps for 21:00 and 21:15, although the evening message
//   comes at 21:00").
describe('2026-12-25 — a step is done before the evening check-in asks about it (D-342 §106)', () => {
  const words = (at: string) => 'A lesson someone teaches me is not such a session. '
    + `At ${at} my evening check-in asks how the day went. Give a step its usual time, or, where it has none, one in a free stretch that `
    + 'leaves it done by then, if there is one, and say nothing of the check-in. Give each its own time: two in one gap only if both fit in it';
  const agenda = { enabled: true, time: '07:30', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as const;

  it('the request of each stream says when Close the day comes, while it is on, and follows its time', async () => {
    const f = fixture();
    await f.stream('07:30'); await f.stream('08:00', 'weekly');
    const before = (await f.suggestions()).prompt;
    expect(before).not.toContain('evening check-in');
    await f.change({ action: 'close_day.update', settings: { enabled: true, time: '21:00' } });
    await f.scheduled.tick();
    for (const kind of ['daily', 'weekly'] as const) {
      expect((await f.suggestions(kind)).prompt).toContain(words('21:00'));
      expect(f.scheduled.streamStatus(kind).suggestions_prompt).toBe((await f.suggestions(kind)).prompt);
    }
    await f.change({ action: 'close_day.update', settings: { time: '20:30' } });
    await f.scheduled.tick();
    expect((await f.suggestions()).prompt).toContain(words('20:30'));
    await f.change({ action: 'close_day.update', settings: { enabled: false } });
    await f.scheduled.tick();
    expect((await f.suggestions()).prompt).toBe(before);
  });

  it('names when it goes, not when it is set, and not one that quiet hours carry to the next morning', async () => {
    // Quiet from 20:00 to 21:30: the check-in set for 21:00 goes at 21:30.
    const held = fixture({ quietEnd: minute => minute >= 20 * 60 && minute < 21.5 * 60 ? 21.5 * 60 : null });
    await held.stream('07:30'); await held.change({ action: 'close_day.update', settings: { enabled: true, time: '21:00' } });
    await held.scheduled.tick();
    expect((await held.suggestions()).prompt).toContain(words('21:30'));
    // Quiet from 20:00 to 07:00: it goes at 07:00, no evening's; the week's message is not after it either.
    const carried = fixture({ quietEnd: minute => minute >= 20 * 60 || minute < 7 * 60 ? 7 * 60 : null });
    await carried.stream('07:30'); await carried.stream('08:00', 'weekly');
    await carried.change({ action: 'close_day.update', settings: { enabled: true, time: '21:00' } });
    await carried.scheduled.tick();
    for (const kind of ['daily', 'weekly'] as const) expect((await carried.suggestions(kind)).prompt).not.toContain('evening check-in');
  });

  it('leaves out one that is over when the message goes, for that day alone', () => {
    const at = (time: string, patch = {}) => agendaSuggestionsPrompt({ ...agenda, time, evening_at: '21:00', ...patch });
    expect(at('20:59')).toContain(words('21:00'));
    for (const time of ['21:00', '21:30']) {
      expect(at(time)).toBe(agendaSuggestionsPrompt({ ...agenda, time }));
      // A message about tomorrow, or about a week, has one to come.
      expect(at(time, { day: 'tomorrow' })).toContain(words('21:00'));
      expect(at(time, { frequency: 'weekly' })).toContain(words('21:00'));
    }
  });
});
