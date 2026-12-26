/** D-338 slice 2 — "Notify me when it's done", and slice 3's managed schedule, through the real
 *  scheduled-prompt service, turn queue and clock. The turn is stubbed to write its answer; no model
 *  runs. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldSuppressForQuietHours, type InternalToolRegistry } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createHeldResultTurnStore } from '../storage/chat-held-result-store.js';
import { createHeldResultContinuations } from '../chat-held-results.js';
import { createChatRunSettledSink } from '../chat-run-settled-sink.js';
import { createEventBus } from '../events/bus.js';
import { createQuietHoursStore } from '../storage/quiet-hours-store.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { createPromptScheduleAlertRuntime } from '../prompt-schedule-alert-runtime.js';
import { CARRY_ON_GRACE_MS, createPromptScheduleDoneRuntime, DONE_TEXT_MAX_CHARS, type PromptScheduleDoneGate } from '../prompt-schedule-done.js';
import { TOOL_BUDGET_EXHAUSTED_MESSAGE } from '../chat-turn-budget.js';

const NOW = Date.parse('2026-11-04T12:00:00Z');
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks(); });
const signature = { server_kind: 'recued' as const, version: 'fixture', instance_id: 'done-fixture' };

const fixture = () => {
  const db = new Database(':memory:'); db.pragma('foreign_keys=ON'); ensureChatSchema(db);
  const store = createChatStore(db), plans = createSqliteChatPlanStore(db), quiet = createQuietHoursStore(db);
  let at = NOW, answer = 'Leave at 08:10 for the dentist: the A4 is closed.', fail = false, open = true;
  let breaks: 'lookup' | 'action' | undefined;
  let asks: string | undefined, entered: (() => void) | undefined, held: Promise<void> | undefined;
  const runTurn = async (input: { queue_turn_id?: string; session_id: string }): Promise<{ turn_id: string }> => {
    if (fail) throw new Error('provider failure');
    // Its check waits for the owner's yes, as a held run does: the call, its run, the wait.
    if (asks !== undefined) {
      const run = asks; asks = undefined;
      await store.toolCalls!.start({ id: `call:${run}`, session_id: input.session_id, turn_id: input.queue_turn_id!, tool_name: 'recued-core/check',
        role: 'tool', content: 'recued-core/check', target_server: 'self', ts: at, picker_at_send: { display_name: 'Self', signature },
        model_used: { provider: 'fixture', model_id: 'fixture' } });
      store.toolCalls!.bind(`call:${run}`, run, 'check'); store.toolCalls!.hold(`call:${run}`);
    }
    // A call of its fails on the way, and it goes on: one that only looks something up, or an action.
    if (breaks !== undefined) {
      const call = { id: `broke:${input.queue_turn_id}`, session_id: input.session_id, turn_id: input.queue_turn_id!, role: 'tool' as const, content: 'A call',
        target_server: 'self' as const, ts: at, picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } };
      await store.toolCalls!.start({ ...call, tool_name: 'recued-core/check' });
      await store.appendMessage({ ...call, id: `${call.id}:result`, content: 'It failed.',
        tool_call_settlements: [{ message_id: call.id, state: 'failed', ...(breaks === 'lookup' ? { only_read: true } : {}) }] });
    }
    entered?.(); await held;
    await store.appendMessage({ id: `answer:${input.queue_turn_id}`, session_id: input.session_id, role: 'assistant',
      content: answer, turn_id: input.queue_turn_id!, target_server: 'self', ts: at,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } });
    return { turn_id: input.queue_turn_id! };
  };
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const base = createChatOrchestrator({ chatStore: store, registry, selfSignature: signature });
  const bus = createEventBus();
  const queue = withQueuedChatTurns({ ...base, runTurn }, { db, store, pollMs: 10, broadcast: { emit: event => { bus.emit(event as never); } } }).turnQueue!;
  const service = createPromptSchedules({ db, store, instanceId: 'done-fixture', now: () => at, runTurn, queue,
    readPlans: (session, turn) => plans.listForTurn(session, turn) });
  // The owner's yes, through the code that settles a held run and carries its conversation on.
  const continuations = createHeldResultContinuations({ queue, runTurn: runTurn as never, turns: createHeldResultTurnStore(db, () => at),
    gather: { quiet_ms: 0, max_ms: 0 }, later: () => {}, now: () => at });
  const yes = (session: string, run: string, carriesOn = true) => createChatRunSettledSink(store, signature, { emit: event => { bus.emit(event as never); } },
    { continueWith: carriesOn ? continuations.continueWith : async () => false })({ run_id: run, tool_name: 'check', ts: at,
    result: { success: true, output: {} }, execution_source: { channel: 'schedule', actor: 'system', schedule_id: 'any', cron: '*/5 * * * *', chat_session_id: session,
      turn_id: store.toolCalls!.get(`call:${run}`)!.turn_id,
      prompt_schedule: { schedule_id: 'any', occurrence_id: 'any', revision: 1, due_at: at, cron: '*/5 * * * *' } } });
  cleanup.push(() => { queue.close(); db.close(); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.fn<AuditLogStore['logActivity']>(async () => {});
  const notify = vi.fn<NotificationBlock['notify']>(async () => {});
  const runtime = (gate?: PromptScheduleDoneGate, told = false) => {
    const value = createPromptScheduleDoneRuntime({ db, schedules: service, auditLog: { logActivity: log }, notifier: { notify },
      readAnswer: async (session_id, message_id) => (await store.listMessagePage(session_id, 1, undefined, { around_message_id: message_id }))
        .messages.find(message => message.id === message_id),
      now: () => at, canRun: () => open, getPublicBaseUrl: () => 'https://owner.example.test/',
      isQuiet: time => shouldSuppressForQuietHours({ policy: quiet.read(), instant: time, timeZone: 'UTC' }),
      ...(gate ? { gate } : {}), ...(told ? { events: bus } : {}) });
    cleanup.push(() => value.stop()); return value;
  };
  /** The failure notice's own runtime, beside it as the server runs both. */
  const failed = vi.fn<NotificationBlock['notify']>(async () => {});
  const failures = () => {
    const value = createPromptScheduleAlertRuntime({ db, schedules: service, auditLog: { logActivity: async () => {} }, notifier: { notify: failed },
      now: () => at, isQuiet: () => false, getPublicBaseUrl: () => 'https://owner.example.test/' });
    cleanup.push(() => value.stop()); return value;
  };
  const create = async (id: string, notify_on_done?: boolean) => (await service.create({ title: 'Agenda suggestions',
    prompt: 'Suggest what would help today.', mode: 'recurring', time_zone: 'UTC', cron_expression: '*/5 * * * *',
    ...(notify_on_done !== undefined ? { notify_on_done } : {}) }, id))!;
  const settled = (session: string) => vi.waitFor(async () => {
    const rows = (await queue.snapshot(session)).turns;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some(row => ['queued', 'running', 'cancelling'].includes(row.status))).toBe(false);
  });
  /** The clock admits the run due at `time`, and the queue finishes it. */
  const clockRun = async (session: string, time: number) => { at = time; await service.tick(); await settled(session); };
  return { db, store, quiet, service, runtime, notify, failures, failed, log, create, clockRun, settled, yes,
    /** A call of the next runs fails on the way. */
    breaks: (kind: typeof breaks) => { breaks = kind; },
    /** The next turn's check waits for the owner, as run `run`. */
    asks: (run: string) => { asks = run; vi.spyOn(Date, 'now').mockImplementation(() => at); },
    /** The next turns stop before they answer: `begun` once one has, until `go`. */
    pause: () => { let go = (): void => {}; const begun = new Promise<void>(resolve => { entered = resolve; });
      held = new Promise<void>(resolve => { go = resolve; }); return { begun, go: () => { held = undefined; go(); } }; },
    answer: (value: string) => { answer = value; }, fail: (value: boolean) => { fail = value; }, open: (value: boolean) => { open = value; },
    clock: (time: number) => { at = time; } };
};

describe('D-338 a scheduled prompt that notifies when it is done', () => {
  it('sends a finished run\'s answer once, titled as the schedule and linked to the answer', async () => {
    const f = fixture(); const schedule = await f.create('notify', true);
    expect(schedule.notify_on_done).toBe(true);
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const turn = (await f.service.get(schedule.schedule_id)).last_turn_id!;
    const done = f.runtime(); await done.tick(); await done.tick();
    const hash = `#chat/session/${encodeURIComponent(schedule.session_id)}/answer/${encodeURIComponent(`answer:${turn}`)}`;
    expect(f.notify).toHaveBeenCalledOnce();
    expect(f.notify).toHaveBeenCalledWith({ title: 'Agenda suggestions', text: 'Leave at 08:10 for the dentist: the A4 is closed.',
      link_url: `https://owner.example.test/${hash}` }, undefined, { persisted_activity_id: `prompt-done:${schedule.schedule_id}:${turn}`, ui_link_url: hash });
    // The audit trail says it went and where it links; the answer stays in the conversation.
    expect(JSON.stringify(f.log.mock.calls)).not.toContain('dentist');
    // The next run is noticed too.
    await f.clockRun(schedule.session_id, NOW + 600_000); await done.tick();
    expect(f.notify).toHaveBeenCalledTimes(2);
  });

  it('waits out quiet hours, and never sends a run due before notifying was turned on', async () => {
    const f = fixture(); const schedule = await f.create('later');
    expect(schedule.notify_on_done).toBe(false);
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const on = await f.service.update({ schedule_id: schedule.schedule_id, expected_revision: schedule.revision, notify_on_done: true });
    expect(on?.notify_on_done).toBe(true);
    const done = f.runtime(); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.quiet.write({ enabled: true, from_minute: 11 * 60, to_minute: 13 * 60 }, NOW);
    await f.clockRun(schedule.session_id, NOW + 600_000); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.quiet.write({ enabled: false }, NOW); await done.tick();
    expect(f.notify).toHaveBeenCalledOnce();
  });

  it('sends a run that asked the owner once they answered, with the answer its conversation went on to', async () => {
    const f = fixture(); const schedule = await f.create('asks', true);
    f.asks('run-1'); f.answer('The check waits for your yes.');
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const done = f.runtime(); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    // Yes. The turn that carries it on has begun: the earlier answer, which says it waits, never goes.
    f.answer('Your certificate runs out on 17 January.'); const turn = f.pause();
    await f.yes(schedule.session_id, 'run-1'); await turn.begun; await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    turn.go(); await f.settled(schedule.session_id); await done.tick(); await done.tick();
    expect(f.notify.mock.calls.map(([message]) => message.text)).toEqual(['Your certificate runs out on 17 January.']);
    const later = (await f.store.listMessagePage(schedule.session_id, 50)).messages.find(message => message.content.includes('17 January'))!;
    expect(f.notify.mock.calls[0]![0].link_url).toBe(
      `https://owner.example.test/#chat/session/${encodeURIComponent(schedule.session_id)}/answer/${encodeURIComponent(later.id)}`);
  });

  it('waits for each thing the run asks, and for the turn a yes is about to start', async () => {
    const f = fixture(); const schedule = await f.create('asks-twice', true);
    f.asks('run-1'); f.answer('The first check waits.');
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const done = f.runtime();
    // The turn that carries it on asks for something else.
    f.asks('run-2'); f.answer('The first ran, the second waits.');
    await f.yes(schedule.session_id, 'run-1'); await f.settled(schedule.session_id); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    // The second yes, and no turn comes to carry it on: after a minute that turn's own answer goes, so the owner hears something.
    await f.yes(schedule.session_id, 'run-2', false); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.clock(NOW + 301_000 + CARRY_ON_GRACE_MS); await done.tick();
    expect(f.notify.mock.calls.map(([message]) => message.text)).toEqual(['The first ran, the second waits.']);
  });

  it('sends the answer as the run ends, not at the next minute\'s check', async () => {
    const f = fixture(); const schedule = await f.create('at-once', true);
    const done = f.runtime(undefined, true); done.start(); await done.tick();
    await f.clockRun(schedule.session_id, NOW + 300_000);
    await vi.waitFor(() => { expect(f.notify).toHaveBeenCalledOnce(); }, { timeout: 5_000 });
    // Once stopped, it listens no more.
    await done.stop(); await f.clockRun(schedule.session_id, NOW + 600_000);
    await new Promise(resolve => { setTimeout(resolve, 1_200); });
    expect(f.notify).toHaveBeenCalledOnce();
  });

  it('leaves out a Run now, a failed run, a sealed vault, and a schedule that does not notify', async () => {
    const f = fixture(); const notifying = await f.create('notifying', true); const silent = await f.create('silent', false);
    // A minute after notifying was turned on, so only its being a Run now leaves it out.
    f.clock(NOW + 60_000);
    await f.service.runNow({ schedule_id: notifying.schedule_id, expected_revision: notifying.revision, submission_id: 'by-hand' });
    await f.settled(notifying.session_id);
    const done = f.runtime(); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.fail(true); await f.clockRun(notifying.session_id, NOW + 300_000); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.fail(false); await f.clockRun(silent.session_id, NOW + 600_000); await f.settled(notifying.session_id);
    f.open(false); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.open(true); await done.tick();
    // Only the schedule that notifies, for its latest run.
    expect(f.notify.mock.calls.map(([message]) => message.title)).toEqual(['Agenda suggestions']);
    expect(f.notify).toHaveBeenCalledOnce();
    expect((await f.service.get(silent.schedule_id)).last_outcome?.status).toBe('finished');
  });

  it('sends the answer, and no failure notice, when a lookup failed on the way', async () => {
    const f = fixture(); const schedule = await f.create('lookup', true);
    const done = f.runtime(), failures = f.failures();
    // The failure notice looks while the run is still at work, its lookup failed already, and then whichever looks first.
    f.breaks('lookup'); const turn = f.pause(), run = f.clockRun(schedule.session_id, NOW + 300_000);
    await turn.begun; await failures.tick(); turn.go(); await run;
    await failures.tick(); await done.tick(); await failures.tick(); await done.tick();
    expect(f.notify.mock.calls.map(([message]) => message.text)).toEqual(['Leave at 08:10 for the dentist: the A4 is closed.']);
    const saved = await f.service.get(schedule.schedule_id);
    expect(saved.last_outcome).toEqual({ status: 'finished', reason: 'tool_failed', message_id: `answer:${saved.last_turn_id}` });
    // Nor once notifying is turned off: that run's answer has gone.
    await f.service.update({ schedule_id: schedule.schedule_id, expected_revision: schedule.revision, notify_on_done: false });
    await failures.tick();
    expect(f.failed).not.toHaveBeenCalled();
  });

  it('leaves a failed action to the failure notice', async () => {
    const f = fixture(); const schedule = await f.create('action', true);
    f.breaks('action'); await f.clockRun(schedule.session_id, NOW + 300_000);
    const done = f.runtime(), failures = f.failures(); await done.tick(); await failures.tick();
    expect(f.notify).not.toHaveBeenCalled();
    expect(f.failed).toHaveBeenCalledOnce();
    expect((await f.service.get(schedule.schedule_id)).last_outcome).toMatchObject({ status: 'needs_attention', reason: 'tool_failed' });
  });

  it('keeps the failure notice for a failed lookup where no answer is sent: a schedule that does not notify, and a Run now', async () => {
    const f = fixture(); const silent = await f.create('silent-lookup', false); f.breaks('lookup');
    await f.clockRun(silent.session_id, NOW + 300_000);
    const failures = f.failures(); await failures.tick(); await failures.tick();
    const turn = (await f.service.get(silent.schedule_id)).last_turn_id!;
    expect(f.failed.mock.calls.map(([message]) => [message.title, message.link_url])).toEqual([['Scheduled prompt needs attention',
      `https://owner.example.test/#chat/session/${encodeURIComponent(silent.session_id)}/answer/${encodeURIComponent(`broke:${turn}`)}`]]);
    const notifying = await f.create('by-hand', true);
    f.clock(NOW + 360_000);
    await f.service.runNow({ schedule_id: notifying.schedule_id, expected_revision: notifying.revision, submission_id: 'by-hand' });
    await f.settled(notifying.session_id); const done = f.runtime(); await done.tick(); await failures.tick();
    expect(f.notify).not.toHaveBeenCalled(); expect(f.failed).toHaveBeenCalledTimes(2);
  });

  it('cuts a long answer and says where the rest is', async () => {
    const f = fixture(); const schedule = await f.create('long', true);
    f.answer(`${'x'.repeat(DONE_TEXT_MAX_CHARS)}END`);
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const done = f.runtime(); await done.tick();
    const text = f.notify.mock.calls[0]![0].text;
    expect(text.startsWith('x'.repeat(DONE_TEXT_MAX_CHARS))).toBe(true);
    expect(text).not.toContain('END');
    expect(text.endsWith('…\n\nOpen the conversation for the rest.')).toBe(true);
  });

  it('D-340 slice 4 — sends a run that ran out of its tool budget, saying so, for a schedule the owner made', async () => {
    const f = fixture(); const schedule = await f.create('budget', true);
    f.answer(`I read the week.\n\n${TOOL_BUDGET_EXHAUSTED_MESSAGE}`);
    await f.clockRun(schedule.session_id, NOW + 300_000);
    const done = f.runtime(); await done.tick();
    expect(f.notify).toHaveBeenCalledOnce();
    expect(f.notify.mock.calls[0]![0].text).toContain(TOOL_BUDGET_EXHAUSTED_MESSAGE);
  });

  it('lets the schedule\'s owner hold a run\'s notice, or drop it for good', async () => {
    const f = fixture(); const schedule = await f.create('gated', true);
    await f.clockRun(schedule.session_id, NOW + 300_000);
    let verdict: ReturnType<PromptScheduleDoneGate> = 'wait';
    const done = f.runtime(() => verdict); await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    verdict = 'skip'; await done.tick();
    verdict = 'notify'; await done.tick();
    expect(f.notify).not.toHaveBeenCalled();
    await f.clockRun(schedule.session_id, NOW + 600_000); await done.tick();
    expect(f.notify).toHaveBeenCalledOnce();
  });
});

describe('D-338 a schedule the Agenda owns', () => {
  const managed = async (f: ReturnType<typeof fixture>) => (await f.service.create({ title: 'Agenda suggestions',
    prompt: 'Suggest.', mode: 'recurring', time_zone: 'UTC', cron_expression: '0 7 * * *', notify_on_done: true },
    'managed', false, { managed_by: 'agenda' }))!;

  it('is left out of every list but its owner\'s', async () => {
    const f = fixture(); const owned = await managed(f); const mine = await f.create('mine');
    expect(owned.managed_by).toBe('agenda');
    expect((await f.service.list()).map(s => s.schedule_id)).toEqual([mine.schedule_id]);
    expect(await f.service.list(owned.session_id)).toEqual([]);
    expect((await f.service.list(undefined, { managed: true })).map(s => s.schedule_id).sort())
      .toEqual([owned.schedule_id, mine.schedule_id].sort());
  });

  it('refuses changes from the screens and tools, and takes them from its owner', async () => {
    const f = fixture(); const owned = await managed(f);
    await expect(f.service.update({ schedule_id: owned.schedule_id, expected_revision: owned.revision, prompt: 'Something else.' }))
      .rejects.toThrow('belongs to your daily or weekly stream');
    await expect(f.service.control('pause', { schedule_id: owned.schedule_id, expected_revision: owned.revision }))
      .rejects.toThrow('belongs to your daily or weekly stream');
    // 2026-12-05 — each refusal says where it is changed now: the stream's settings on Today (D-340 §3.6), the notes too (§12).
    await expect(f.service.update({ schedule_id: owned.schedule_id, expected_revision: owned.revision, prompt: 'Something else.' }))
      .rejects.toThrow('This schedule belongs to your daily or weekly stream. Its AI suggestions are changed in the stream\'s settings on Today, where you can also add your own notes for them.');
    await expect(f.service.runs({ schedule_id: owned.schedule_id })).rejects.toThrow('Review its AI suggestions in the stream\'s settings on Today.');
    await expect(f.service.pauseUntil({ schedule_id: owned.schedule_id, expected_revision: owned.revision, until_at: Date.now() + 86_400_000 }))
      .rejects.toThrow('This schedule belongs to your daily or weekly stream. Its AI suggestions are changed in the stream\'s settings on Today.');
    expect((await f.service.bulk.preview({ schedule_ids: [owned.schedule_id], action: { kind: 'pause' } })).items[0])
      .toMatchObject({ status: 'unavailable', message: 'This prompt belongs to your daily or weekly stream. Its AI suggestions are changed in the stream\'s settings on Today.' });
    const paused = await f.service.control('pause', { schedule_id: owned.schedule_id, expected_revision: owned.revision }, false, { managed: true });
    expect(paused?.enabled).toBe(false);
  });

  it('goes with its conversation when the owner deletes that', async () => {
    const f = fixture(); const owned = await managed(f);
    await f.service.beforeDeleteSession(owned.session_id);
    await expect(f.service.get(owned.schedule_id)).rejects.toThrow('no longer exists');
  });

  it('tells a client that a run can notify, from the timing preview', () => {
    const f = fixture();
    expect(f.service.preview({ mode: 'recurring', time_zone: 'UTC', cron_expression: '0 7 * * *' }))
      .toMatchObject({ notify_on_done_available: true });
  });
});
