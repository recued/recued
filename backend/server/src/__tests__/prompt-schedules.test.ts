import { resolveOwnerRecallCorpusScope } from '../chat-recall-scope.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { buildChatToolRegistryInputs, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { withTurnZone } from '../chat-clock.js';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_CONTRACT_ID, STDIO_MCP_TOKEN_ID, opGrantEntry, isExecutionSource, CHAT_RPC_METHODS, SERVER_RPC_METHODS, isReservedLocalRpc,
  TIER1_TOOL_DESCRIPTORS, tier1CallDetails, type InternalToolRegistry, type CalendarFollowUpPromptRequest, type ExecutionSource, type PromptSchedule, type PromptScheduleRunOutcome } from '@recued/contracts';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createHeldResultTurnStore } from '../storage/chat-held-result-store.js';
import { planApproval } from '@recued/gateway';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { pickedCalendarReads } from '../chat-picked-mail.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { promptRanToItsEnd, promptScheduleForChat } from '../prompt-schedule-outcome.js';
import { handleSend, handleSessionDelete, makeChatHandlers } from '../chat-handler.js';
import type { QueuedChatCommand } from '../storage/chat-turn-queue-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createApprovalResumeAuthorityResolver } from '../approval-resume-authority.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createReadGrantChecker } from '../read-grant-checker.js';

const NOW = Date.parse('2026-10-29T12:00:00Z');
const signature = { server_kind: 'recued' as const, version: 'test', instance_id: 'scheduled-prompts' };
const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0).reverse()) fn(); vi.restoreAllMocks(); });
const latch = () => {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
};
const once = { title: 'Mail summary', prompt: 'Summarize the unread mail in my work mailbox.',
  mode: 'one_shot' as const, time_zone: 'UTC', run_at: new Date(NOW + 60000).toISOString() };
const recurring = { title: once.title, prompt: once.prompt, mode: 'recurring' as const, time_zone: 'UTC', cron_expression: '*/5 * * * *' };
const fixture = (options: { beforeRun?: (input: ChatTurnInput) => Promise<void>; key?: () => Uint8Array | null;
  loseAck?: boolean; beforeSubmit?: (command: QueuedChatCommand) => Promise<void>; beforeReadPlans?: () => Promise<void>;
  isPaused?: () => boolean; file?: string } = {}) => {
  const db = new Database(options.file ?? ':memory:'); db.pragma('foreign_keys = ON'); ensureChatSchema(db);
  const store = createChatStore(db, options.key);
  const plans = createSqliteChatPlanStore(db, options.key);
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const raw = createChatOrchestrator({ chatStore: store, registry, selfSignature: signature });
  let now = NOW, loseAck = options.loseAck ?? false;
  const inputs: ChatTurnInput[] = [];
  const run = async (input: ChatTurnInput) => {
    inputs.push(input); await options.beforeRun?.(input); return raw.runTurn(input);
  };
  const orchestrator = withQueuedChatTurns({ ...raw, runTurn: run }, { db, store, getKey: options.key, pollMs: 10, isPaused: options.isPaused });
  const queue = orchestrator.turnQueue!;
  const service = createPromptSchedules({ db, store, instanceId: signature.instance_id, queue: { ...queue,
    async submit(...args) {
      if (options.beforeSubmit) await options.beforeSubmit(args[0]);
      const result = await queue.submit(...args);
      if (loseAck) { loseAck = false; throw new Error('crash after durable admission'); }
      return result;
    },
  }, runTurn: run, getKey: options.key, now: () => now,
  readPlans: async (session, turn) => { await options.beforeReadPlans?.(); return plans.listForTurn(session, turn); } });
  orchestrator.promptSchedules = service;
  cleanup.push(() => { if (db.open) db.close(); }, () => queue.close());
  const settled = (session: string) => vi.waitFor(async () => {
    const turns = (await queue.snapshot(session)).turns;
    expect(turns.length).toBeGreaterThan(0);
    expect(turns.some(t => ['queued', 'running', 'cancelling'].includes(t.status))).toBe(false);
  });
  return { db, store, plans, service, queue, orchestrator, runTurn: run, inputs, settled, clock: (at: number) => { now = at; } };
};

describe('calendar follow-up prompts', () => {
  const minute = 60_000;
  const event = { slug: 'work', calendar_id: 'planning', source_id: 'site-visit', record_id: 'cal:work:visit',
    incarnation: 'planning-first-lifetime' };
  const create: Extract<CalendarFollowUpPromptRequest, { action: 'create' }> = {
    action: 'create', event, minutes_after_end: 30, creation_id: 'site-follow-up', title: 'Site visit follow-up',
    prompt: 'Summarize the open commitments from this meeting.', time_zone: 'America/Los_Angeles',
  };
  const calendar = (f: ReturnType<typeof fixture>) => {
    let saved = { startAt: NOW + 60 * minute, endAt: NOW + 120 * minute, title: 'Site visit' };
    let verified: ReturnType<import('../reminders/calendar-event-reminders.js').CalendarReminderReader['saved']> = saved;
    const verify = vi.fn(async () => verified);
    f.service.setCalendarReader({ saved: () => saved, verify });
    return { verify, moveEnd(at: number, sync = true) {
      const moved = { ...saved, endAt: at };
      verified = moved;
      if (sync) saved = moved;
    }, issue(issue: 'event_cancelled' | 'unconfirmed') { verified = { issue }; } };
  };
  const ownerCreate = async (f: ReturnType<typeof fixture>) => (await f.service.forEvent(create)) as PromptSchedule;

  it('tracks a moved end, recovers a lost creation response and supplies the exact event to the run', async () => {
    const f = fixture(); const c = calendar(f);
    const slice = makeChatHandlers({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature })!;
    const handlers = slice.handlers as unknown as Record<string,
      (args: unknown, client: { instance_id: string | null }) => Promise<unknown>>;
    const handler = handlers['chat.schedule.event_follow_up']!;
    await expect(handler(create, { instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    expect(isReservedLocalRpc('chat.schedule.event_follow_up')).toBe(true);
    const saved = await handler(create, { instance_id: 'owner' }) as PromptSchedule;
    expect(saved.next_run_at).toBe(NOW + 150 * minute);

    c.moveEnd(NOW + 90 * minute);
    await f.service.tick();
    expect(await ownerCreate(f)).toMatchObject({ schedule_id: saved.schedule_id, next_run_at: NOW + 120 * minute });
    expect(c.verify).toHaveBeenCalledTimes(1);
    await expect(f.service.forEvent({ ...create, prompt: 'An unrelated request' })).rejects.toMatchObject({ code: 'conflict' });
    expect(await f.service.forEvent({ action: 'list', event: { ...event, incarnation: 'replacement' } })).toEqual([]);
    const started = await f.service.forEvent({ action: 'list', event }) as PromptSchedule[];
    expect(started.map(row => row.schedule_id)).toEqual([saved.schedule_id]);
    await expect(f.service.runNow({ schedule_id: saved.schedule_id, expected_revision: 1,
      submission_id: 'too-soon' })).rejects.toMatchObject({ code: 'conflict' });
    f.clock(NOW + 120 * minute); await f.service.tick(); await f.settled(saved.session_id);
    expect(f.inputs).toHaveLength(1);
    const input = f.inputs[0]!;
    expect(input).toMatchObject({ message: create.prompt, calendar_refs: [{ slug: event.slug, record_id: event.record_id }],
      scheduled_prompt: { due_at: NOW + 120 * minute } });
    // Where the turn after an approval reads the clock from (D-337 §3.2).
    expect((await f.queue.commandOf(input.queue_turn_id!))?.input.time_zone).toBe(create.time_zone);
    const executionSource = (await f.store.listMessages(saved.session_id))[0]!.execution_source!;
    expect(pickedCalendarReads({ picker_target: 'self', execution_source: executionSource, calendar_refs: input.calendar_refs }))
      .toEqual([{ slug: event.slug, record_id: event.record_id }]);
    expect((await f.service.forEvent({ action: 'list', event }) as PromptSchedule[])[0]?.last_outcome).toMatchObject({ status: 'finished' });
    await expect(f.service.control('resume', { schedule_id: saved.schedule_id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('checks the live end again after admission and safely defers the run when the saved mirror is behind', async () => {
    const f = fixture({ loseAck: true }); const c = calendar(f);
    const saved = await ownerCreate(f);
    c.moveEnd(NOW + 180 * minute, false);
    f.clock(NOW + 150 * minute); await f.service.tick(); await f.settled(saved.session_id);
    expect(f.inputs).toHaveLength(0);
    expect(await f.service.get(saved.schedule_id)).toMatchObject({ enabled: true, next_run_at: NOW + 210 * minute });
    c.moveEnd(NOW + 180 * minute);
    f.clock(NOW + 210 * minute); await f.service.tick(); await f.settled(saved.session_id); await f.service.tick();
    expect(f.inputs).toHaveLength(1);
    expect(await f.service.get(saved.schedule_id)).toMatchObject({ enabled: false, next_run_at: null, last_outcome: { status: 'finished' } });
  });

  it('skips a cancelled event and keeps an unconfirmed event for an explicit recheck', async () => {
    const f = fixture(); const c = calendar(f);
    const cancelled = await ownerCreate(f);
    c.issue('event_cancelled');
    f.clock(NOW + 150 * minute); await f.service.tick(); await f.settled(cancelled.session_id);
    expect(await f.service.get(cancelled.schedule_id)).toMatchObject({ calendar_issue: 'event_cancelled', calendar_resume_available: false });
    await expect(f.service.control('resume', { schedule_id: cancelled.schedule_id })).rejects.toMatchObject({ code: 'conflict' });

    c.moveEnd(NOW + 180 * minute);
    const waiting = await f.service.forEvent({ ...create, creation_id: 'unconfirmed-site-visit' }) as PromptSchedule;
    c.issue('unconfirmed');
    f.clock(NOW + 210 * minute); await f.service.tick(); await f.settled(waiting.session_id);
    expect(await f.service.get(waiting.schedule_id)).toMatchObject({ calendar_issue: 'unconfirmed', calendar_resume_available: true });
    expect(f.inputs).toHaveLength(0);
    await expect(f.service.control('resume', { schedule_id: waiting.schedule_id })).rejects.toMatchObject({ code: 'resource_changed' });
    c.moveEnd(NOW + 180 * minute);
    await f.service.control('resume', { schedule_id: waiting.schedule_id });
    await f.service.tick(); await f.settled(waiting.session_id);
    expect(f.inputs).toHaveLength(1);
    expect((await f.service.get(waiting.schedule_id)).calendar_issue).toBeUndefined();
  });
});

describe('scheduled prompts use durable conversations', () => {
  it('runs the saved request now without moving its recurring timing, and works while paused', async () => {
    const f = fixture(); const schedule = (await f.service.create(recurring, 'manual-recurring'))!;
    const first = await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'manual-first' });
    await f.settled(schedule.session_id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ enabled: true, revision: 1,
      next_run_at: schedule.next_run_at, prompt: recurring.prompt, last_turn_id: first.turn_id });
    const source = (await f.store.listMessages(schedule.session_id))[0]!.execution_source!;
    expect(source).toMatchObject({ channel: 'schedule', actor: 'system',
      prompt_schedule: { trigger: 'manual', revision: 1, due_at: NOW } });
    expect(isExecutionSource(source)).toBe(true);
    expect((await f.store.listMessages(schedule.session_id))[0]!.contributor).toBe('tool_result');
    const paused = (await f.service.control('pause', { schedule_id: schedule.schedule_id }))!;
    const second = await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: paused.revision, submission_id: 'manual-paused' });
    await f.settled(schedule.session_id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ enabled: false, revision: paused.revision,
      next_run_at: null, last_turn_id: second.turn_id, last_outcome: { status: 'finished' } });
    expect(f.inputs.map(i => i.message)).toEqual([recurring.prompt, recurring.prompt]);
    expect(await f.store.listMessages(schedule.session_id)).toHaveLength(4);
  });

  it('keeps the schedule\'s clock with each run, by hand and by the clock, for the turn after an approval', async () => {
    const f = fixture(); const time_zone = 'Asia/Kathmandu';
    const schedule = (await f.service.create({ ...recurring, time_zone }, 'its-clock'))!;
    await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'by-hand' });
    await f.settled(schedule.session_id);
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    expect(await Promise.all(f.inputs.map(async (input) => (await f.queue.commandOf(input.queue_turn_id!))?.input.time_zone)))
      .toEqual([time_zone, time_zone]);
  });

  it('runs a finished one-off again without rearming it or replaying its occurrence through Chat retry', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'manual-one-off'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const manual = await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'repeat-once' });
    await f.settled(schedule.session_id); await f.service.tick();
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ enabled: false, revision: 1,
      run_at: schedule.run_at, next_run_at: null, last_turn_id: manual.turn_id });
    const retry = await f.queue.retry(schedule.session_id, manual.turn_id, 'generic-chat-retry');
    await f.settled(schedule.session_id);
    expect((await f.queue.snapshot(schedule.session_id)).turns.find(t => t.turn_id === retry.turn_id)?.status).toBe('cancelled');
    expect(f.inputs).toHaveLength(2);
    expect((await f.service.get(schedule.schedule_id)).last_turn_id).toBe(manual.turn_id);
  });

  it('edits a finished one-off request without moving its saved instant or rearming it', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'finished-edit'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id); f.clock(NOW + 120000);
    const changed = (await f.service.update({ schedule_id: schedule.schedule_id, expected_revision: 1, prompt: 'Review urgent mail only.' }))!;
    expect(changed).toMatchObject({ enabled: false, run_at: schedule.run_at, next_run_at: null, revision: 2 });
    expect(f.service.preview({ mode: 'one_shot', time_zone: 'UTC', run_at: once.run_at }))
      .toMatchObject({ next_runs: [], past_run_at: schedule.run_at });
    await expect(f.service.update({ schedule_id: schedule.schedule_id, expected_revision: 2,
      run_at: new Date(NOW).toISOString() })).rejects.toThrow('future');
    await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 2, submission_id: 'edited-finished-run' });
    await f.settled(schedule.session_id); await f.service.tick();
    expect(f.inputs.map(input => input.message)).toEqual([once.prompt, 'Review urgent mail only.']);
    expect((await f.service.get(schedule.schedule_id)).next_run_at).toBeNull();
  });

  it.each(['approved action', 'held tool'] as const)('keeps an older unfinished %s visible and blocks a new manual run', async kind => {
    const f = fixture(); const schedule = (await f.service.create(recurring, `older-${kind}`))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    const first = await f.service.get(schedule.schedule_id);
    if (kind === 'approved action') {
      const args = { to: 'owner@example.com' };
      await f.plans.put({ plan_id: 'older-running-action', session_id: schedule.session_id, turn_id: first.last_turn_id!,
        tool: 'mail.send', tier: 1, classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args),
        status: 'proposed', created_at: NOW + 300000 });
      await f.plans.resolve('older-running-action', 'approved', NOW + 300001);
      await f.plans.consumeForDispatch!('older-running-action', NOW + 300002, 'older-resume');
    } else {
      await f.store.toolCalls!.start({ id: 'older-held-tool', session_id: schedule.session_id, turn_id: first.last_turn_id!,
        tool_name: 'recipe.run', role: 'tool', content: 'Waiting', target_server: 'self',
        picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } });
      f.store.toolCalls!.hold('older-held-tool');
    }
    f.clock(NOW + 600000); await f.service.tick(); await f.settled(schedule.session_id);
    const attempt = await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'while-older-action-waits' })
      .then(() => ({ accepted: true }), error => ({ accepted: false, error }));
    if (attempt.accepted) await f.settled(schedule.session_id);
    expect(attempt).toMatchObject({ accepted: false, error: { code: 'conflict' } });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' }, run_now_available: false,
      pending_work: { status: kind === 'approved action' ? 'running' : 'needs_attention' } });
    expect(f.inputs).toHaveLength(2);
  });

  it('keeps Run now blocked while an action is running even if a sibling action has failed', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'partial-action-outcome'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const turn = (await f.service.get(schedule.schedule_id)).last_turn_id!;
    for (const id of ['failed-sibling', 'running-sibling']) {
      const args = { to: `${id}@example.com` };
      await f.plans.put({ plan_id: id, session_id: schedule.session_id, turn_id: turn, tool: 'mail.send', tier: 1,
        classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args), status: 'proposed', created_at: NOW + 60000 });
      await f.plans.resolve(id, 'approved', NOW + 60001);
      await f.plans.consumeForDispatch!(id, NOW + 60002, `${id}-resume`);
    }
    await f.plans.recordExecution!('failed-sibling', { status: 'failed', turn_id: 'failed-sibling-resume', reason: 'execution_error' });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'running' }, run_now_available: false,
      pending_work: { plan_id: 'running-sibling' } });
  });

  it('rechecks unfinished actions when admitting a manual run after a slow submission', async () => {
    const entered = latch(), release = latch(); cleanup.push(release.release);
    const f = fixture({ beforeSubmit: async command => {
      if (String(command.input.occurrence_id).includes(':manual:')) { entered.release(); await release.promise; }
    } });
    const schedule = (await f.service.create(recurring, 'late-action-admission'))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    const turn = (await f.service.get(schedule.schedule_id)).last_turn_id!;
    const attempt = f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'late-action' })
      .then(() => ({ accepted: true }), error => ({ accepted: false, error }));
    await entered.promise;
    const args = { to: 'owner@example.com' };
    await f.plans.put({ plan_id: 'late-action', session_id: schedule.session_id, turn_id: turn, tool: 'mail.send', tier: 1,
      classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args), status: 'proposed', created_at: NOW + 300001 });
    await f.plans.resolve('late-action', 'approved', NOW + 300002);
    await f.plans.consumeForDispatch!('late-action', NOW + 300003, 'late-action-resume');
    release.release(); const result = await attempt;
    if (result.accepted) await f.settled(schedule.session_id);
    expect(result).toMatchObject({ accepted: false, error: { code: 'conflict' } });
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(1);
  });

  it('recovers a lost Run now acknowledgement after service restart and removal without another execution', async () => {
    const key = new Uint8Array(32).fill(51);
    const f = fixture({ key: () => key, loseAck: true }); const schedule = (await f.service.create(recurring, 'manual-lost-reply'))!;
    const request = { schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'stable-manual-request' };
    await expect(f.service.runNow(request)).rejects.toThrow('crash after durable admission');
    await f.settled(schedule.session_id);
    const original = (await f.queue.snapshot(schedule.session_id)).turns[0]!;
    await f.service.control('remove', { schedule_id: schedule.schedule_id }); f.queue.close();
    const reopened = withQueuedChatTurns({ ...f.orchestrator, runTurn: f.runTurn }, { db: f.db, store: f.store, getKey: () => key, pollMs: 10 });
    cleanup.push(() => reopened.turnQueue!.close());
    const service = createPromptSchedules({ db: f.db, store: f.store, queue: reopened.turnQueue!, runTurn: f.runTurn,
      instanceId: signature.instance_id,
      getKey: () => key, readPlans: (session, turn) => f.plans.listForTurn(session, turn) });
    expect(await service.runNow(request)).toMatchObject({ turn_id: original.turn_id, status: 'completed', disposition: 'replayed' });
    await expect(service.runNow({ ...request, expected_revision: 2 })).rejects.toThrow('another schedule revision');
    await expect(service.runNow({ ...request, submission_id: 'new-after-remove' })).rejects.toThrow('no longer exists');
    expect(f.inputs).toHaveLength(1);
    const rows = f.db.prepare('SELECT turn_id, payload FROM chat_prompt_occurrences').all() as Array<{ turn_id: string; payload: string }>;
    expect(rows).toHaveLength(1); expect(rows[0]!.turn_id).toBe(original.turn_id);
    expect(rows[0]!.payload).not.toContain(recurring.prompt);
  });

  it.each([true, false])('admits simultaneous Run now requests once when their IDs match: %s', async sameId => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: () => held.promise }); const schedule = (await f.service.create(recurring, 'manual-concurrent'))!;
    const requests = ['one', sameId ? 'one' : 'two'].map(submission_id => ({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id }));
    const results = await Promise.allSettled(requests.map(request => f.service.runNow(request)));
    const receipts = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    expect(receipts).toHaveLength(sameId ? 2 : 1);
    expect(new Set(receipts.map(receipt => receipt.turn_id)).size).toBe(1);
    await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(1);
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 1 });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ next_run_at: schedule.next_run_at, run_now_available: false });
    held.release(); await f.settled(schedule.session_id);
  });

  it('admits only one prompt occurrence when Run now and the clock race, then retains the unclaimed clock tick', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: () => held.promise }); const schedule = (await f.service.create(recurring, 'manual-clock-race'))!;
    f.clock(schedule.next_run_at!);
    const [manual] = await Promise.allSettled([f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'race' }), f.service.tick()]);
    await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(1);
    expect((await f.service.get(schedule.schedule_id)).next_run_at).toBe(manual.status === 'fulfilled' ? schedule.next_run_at : NOW + 600000);
    held.release(); await f.settled(schedule.session_id); await f.service.tick(); await f.settled(schedule.session_id);
    expect(f.inputs).toHaveLength(manual.status === 'fulfilled' ? 2 : 1);
    expect((await f.service.get(schedule.schedule_id)).next_run_at).toBe(NOW + 600000);
  });

  it('refuses a Run now admission if the saved request changes while admission is in flight', async () => {
    const entered = latch(), release = latch(); cleanup.push(release.release);
    const f = fixture({ beforeSubmit: async () => { entered.release(); await release.promise; } });
    const schedule = (await f.service.create(recurring, 'manual-edit-race'))!;
    const pending = f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'old-edit' });
    const refused = expect(pending).rejects.toThrow('changed');
    await entered.promise;
    await f.service.update({ schedule_id: schedule.schedule_id, expected_revision: 1, prompt: 'Use the edited request.' });
    release.release(); await refused;
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(0);
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 0 });
    expect(f.inputs).toHaveLength(0);
  });

  it('rolls a manual occurrence back if its queue insert fails and admits the same request after recovery', async () => {
    const f = fixture(); const schedule = (await f.service.create(recurring, 'manual-atomic-insert'))!;
    const request = { schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'disk-retry' };
    f.db.exec("CREATE TRIGGER refuse_manual_queue BEFORE INSERT ON chat_turn_queue WHEN NEW.family='scheduled_prompt' BEGIN SELECT RAISE(ABORT, 'queue unavailable'); END;");
    await expect(f.service.runNow(request)).rejects.toThrow('queue unavailable');
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 0 });
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(0);
    f.db.exec('DROP TRIGGER refuse_manual_queue');
    await f.service.runNow(request); await f.settled(schedule.session_id);
    expect(f.inputs).toHaveLength(1);
    expect((await f.service.get(schedule.schedule_id)).next_run_at).toBe(schedule.next_run_at);
  });

  it('withdraws a queued manual run on pause and returns its cancelled receipt on retry', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: async input => { if (!input.scheduled_prompt) await held.promise; } });
    const schedule = (await f.service.create(recurring, 'manual-queued-pause'))!;
    await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature },
      { session_id: schedule.session_id, message: 'Owner turn', submission_id: 'owner-before-manual', picker_state: { current: 'self' } });
    await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    const request = { schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'queued-manual' };
    const accepted = await f.service.runNow(request);
    await f.service.control('pause', { schedule_id: schedule.schedule_id });
    expect(await f.service.runNow(request)).toMatchObject({ turn_id: accepted.turn_id, status: 'cancelled', disposition: 'replayed' });
    held.release(); await f.settled(schedule.session_id); expect(f.inputs).toHaveLength(1);
  });

  it('exposes Run now only to paired clients and refuses a new run while the chat vault is locked', async () => {
    let key: Uint8Array | null = new Uint8Array(32).fill(63);
    const f = fixture({ key: () => key }); const schedule = (await f.service.create(recurring, 'manual-authority'))!;
    const slice = makeChatHandlers({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature })!;
    const handlers = slice.handlers as unknown as Record<string,
      (args: unknown, client: { instance_id: string | null }) => Promise<unknown>>;
    const request = { schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'manual-owner' };
    expect(slice.methods).toContain('chat.schedule.run_now');
    expect(CHAT_RPC_METHODS).toContain('chat.schedule.run_now');
    expect(SERVER_RPC_METHODS).toContain('chat.schedule.run_now');
    expect(isReservedLocalRpc('chat.schedule.run_now')).toBe(true);
    await expect(handlers['chat.schedule.run_now']!(request, { instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    key = null;
    await expect(handlers['chat.schedule.run_now']!(request, { instance_id: 'paired' })).rejects.toThrow(/locked/i);
    expect((await f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get())).toEqual({ n: 0 });
    key = new Uint8Array(32).fill(63);
    expect(await handlers['chat.schedule.run_now']!(request, { instance_id: 'paired' })).toMatchObject({ disposition: 'accepted' });
    await f.settled(schedule.session_id); expect(f.inputs).toHaveLength(1);
  });

  it('runs a one-off exactly once, records system provenance, and retains its conversation', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'first'))!;
    expect(f.store.getSession(schedule.session_id)?.title).toBe(once.title);
    await f.service.tick(); expect(f.inputs).toHaveLength(0);
    f.clock(NOW + 60000); await Promise.all([f.service.tick(), f.service.tick()]); await f.settled(schedule.session_id);
    await f.service.tick(); expect(f.inputs).toHaveLength(1);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ enabled: false, next_run_at: null, last_status: 'completed' });
    const messages = await f.store.listMessages(schedule.session_id);
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({
      last_outcome: { status: 'finished', message_id: messages[1]!.id }, pending_approvals: null,
    });
    for (const m of messages) {
      expect(m.execution_source).toMatchObject({ channel: 'schedule', actor: 'system', schedule_id: schedule.schedule_id,
        chat_session_id: schedule.session_id, prompt_schedule: { revision: 1, due_at: NOW + 60000 } });
      expect(isExecutionSource(m.execution_source)).toBe(true);
    }
    await f.service.control('remove', { schedule_id: schedule.schedule_id });
    expect(f.store.getSession(schedule.session_id)).not.toBeNull();
    expect(await f.store.listMessages(schedule.session_id)).toHaveLength(2);
    await expect(f.service.create(once, 'first')).rejects.toThrow('removed');
    expect(messages[0]?.contributor).toBe('tool_result');
  });

  it('reuses one session for recurring turns and follow-ups without changing the saved request', async () => {
    const f = fixture(); const schedule = (await f.service.create(recurring, 'repeat'))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature },
      { session_id: schedule.session_id, message: 'Explain the second item.', submission_id: 'follow-up', picker_state: { current: 'self' } });
    await f.settled(schedule.session_id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ revision: 1, enabled: true, prompt: recurring.prompt });
    f.clock(NOW + 600000); await f.service.tick(); await f.settled(schedule.session_id);
    expect(f.inputs.map(i => i.message)).toEqual([recurring.prompt, 'Explain the second item.', recurring.prompt]);
    expect(new Set(f.inputs.map(i => i.session_id)).size).toBe(1);
    expect(new Set(f.inputs.map(i => i.queue_turn_id)).size).toBe(3);
    expect(f.inputs[1]!.scheduled_prompt).toBeUndefined();
  });

  it('keeps older scheduled approvals visible without counting unrelated conversation actions or consuming them', async () => {
    const key = new Uint8Array(32).fill(43);
    const f = fixture({ key: () => key }); const schedule = (await f.service.create(recurring, 'approval-outcome'))!;
    const plans = createSqliteChatPlanStore(f.db, () => key);
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    const first = await f.service.get(schedule.schedule_id);
    const args = { to: 'owner@example.com', body: 'Review the briefing.' };
    const proposal = { plan_id: 'schedule-approval', session_id: schedule.session_id, turn_id: first.last_turn_id!,
      tool: 'mail.send', tier: 1 as const, classification: 'write' as const, args,
      args_hash: planApproval.computePlanArgsHash(args), status: 'proposed' as const, created_at: NOW + 300000 };
    await plans.put(proposal);
    await plans.linkTurnToMessage!(schedule.session_id, first.last_turn_id!, first.last_outcome!.message_id!);
    await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature },
      { session_id: schedule.session_id, message: 'Send a separate note.', submission_id: 'unrelated-follow-up', picker_state: { current: 'self' } });
    await f.settled(schedule.session_id);
    await plans.put({ ...proposal, plan_id: 'ordinary-follow-up', turn_id: f.inputs.at(-1)!.queue_turn_id! });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'needs_approval', plan_id: proposal.plan_id, message_id: first.last_outcome!.message_id },
      pending_approvals: { count: 1, plan_id: proposal.plan_id } });
    expect((await plans.get(proposal.plan_id))?.status).toBe('proposed');
    expect(JSON.stringify(await f.service.list())).not.toContain('owner@example.com');
    await expect(f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'while-awaiting-approval' }))
      .rejects.toThrow('waiting');

    f.clock(NOW + 600000); await f.service.tick(); await f.settled(schedule.session_id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' },
      pending_approvals: { count: 1, plan_id: proposal.plan_id } });
    await plans.resolve(proposal.plan_id, 'cancelled', NOW + 600001);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' }, pending_approvals: null });
    expect((await plans.get('ordinary-follow-up'))?.status).toBe('proposed');
    expect(f.inputs).toHaveLength(3);
  });

  it('D-337 slice F — counts what the turns that carried a run on wait on as the schedule\'s, however long the chain or folded', async () => {
    const f = fixture();
    const schedule = (await f.service.create(recurring, 'carry-on-outcome'))!;
    const other = (await f.service.create({ ...recurring, title: 'Other prompt' }, 'carry-on-other'))!;
    f.clock(NOW + 300000); await f.service.tick();
    await f.settled(schedule.session_id); await f.settled(other.session_id);
    const occurrence = (await f.service.get(schedule.schedule_id)).last_turn_id!;
    const turns = createHeldResultTurnStore(f.db, () => NOW + 300000);
    const write = (plan_id: string, turn_id: string, at: number) => {
      const args = { to: 'owner@example.com', body: plan_id };
      return { plan_id, session_id: schedule.session_id, turn_id, tool: 'mail.send', tier: 1 as const, classification: 'write' as const,
        args, args_hash: planApproval.computePlanArgsHash(args), status: 'proposed' as const, created_at: at };
    };
    const carry = (turn_id: string, origin_turn_id: string) =>
      turns.record({ turn_id, session_id: schedule.session_id, run_id: `run-${turn_id}`, origin_turn_id });
    // The other schedule's own run waits on a write of its own.
    const otherRun = (await f.service.get(other.schedule_id)).last_turn_id!;
    await f.plans.put({ ...write('other-run-write', otherRun, NOW + 300000), session_id: other.session_id });

    // The run's write was approved and its conversation carried on: that turn held another write.
    carry('carry-1', occurrence);
    await f.plans.put(write('held-in-carry-on', 'carry-1', NOW + 300001));
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' },
      pending_approvals: { count: 1, plan_id: 'held-in-carry-on' }, run_now_available: false });
    await expect(f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'carry-on-waits' }))
      .rejects.toThrow('waiting');
    expect(await f.service.get(other.schedule_id)).toMatchObject({ pending_approvals: { count: 1, plan_id: 'other-run-write' }, pending_work: null });

    // A turn carrying that one on: the chain keeps its first turn, the run's.
    carry('carry-2', 'carry-1');
    await f.plans.put(write('held-in-chain', 'carry-2', NOW + 300002));
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ pending_approvals: { count: 2, plan_id: 'held-in-carry-on' } });

    // A turn carrying on the owner's own request is the owner's, until it takes the run's in.
    await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature },
      { session_id: schedule.session_id, message: 'Send a separate note.', submission_id: 'owner-request', picker_state: { current: 'self' } });
    await f.settled(schedule.session_id);
    carry('carry-owner', f.inputs.at(-1)!.queue_turn_id!);
    carry('carry-3', occurrence);
    await f.plans.put(write('held-for-both', 'carry-owner', NOW + 300003));
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ pending_approvals: { count: 2 } });
    turns.fold(['carry-3'], 'carry-owner');
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ pending_approvals: { count: 3, plan_id: 'held-in-carry-on' } });
    expect(await f.service.get(other.schedule_id)).toMatchObject({ pending_approvals: { count: 1, plan_id: 'other-run-write' } });

    // An approved write a carry-on turn has not acted on yet.
    for (const plan_id of ['held-in-chain', 'held-for-both']) await f.plans.resolve(plan_id, 'cancelled', NOW + 300004);
    await f.plans.resolve('held-in-carry-on', 'approved', NOW + 300005);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ pending_approvals: null,
      pending_work: { status: 'needs_attention', reason: 'awaiting_execution', plan_id: 'held-in-carry-on' }, run_now_available: false });
    await f.plans.consumeForDispatch!('held-in-carry-on', NOW + 300006, 'carry-resume');
    await f.plans.recordExecution!('held-in-carry-on', { status: 'completed', turn_id: 'carry-resume', result_ref: 'carry-result' });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ pending_work: null, run_now_available: true });

    // A call a carry-on turn holds.
    const message = { id: 'carry-on-call', session_id: schedule.session_id, turn_id: 'carry-2', role: 'tool' as const,
      content: 'Tool call', target_server: 'self', picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'test', model_id: 'test' } };
    await f.store.toolCalls!.start({ ...message, tool_name: 'mail.list' });
    f.store.toolCalls!.hold(message.id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' },
      pending_work: { status: 'needs_attention', reason: 'action_held' }, run_now_available: false });
    expect(f.inputs).toHaveLength(3);
  });

  it('D-337 slice F — refuses a Run now when a carry-on turn holds a write while it is being queued', async () => {
    const entered = latch(), release = latch(); cleanup.push(release.release);
    const f = fixture({ beforeSubmit: async command => {
      if (String(command.input.occurrence_id).includes(':manual:')) { entered.release(); await release.promise; }
    } });
    const schedule = (await f.service.create(recurring, 'late-carry-on-approval'))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    const occurrence = (await f.service.get(schedule.schedule_id)).last_turn_id!;
    const attempt = f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'late-carry-on' })
      .then(() => ({ accepted: true }), error => ({ accepted: false, error }));
    await entered.promise;
    createHeldResultTurnStore(f.db, () => NOW + 300001)
      .record({ turn_id: 'late-carry', session_id: schedule.session_id, run_id: 'late-run', origin_turn_id: occurrence });
    const args = { to: 'owner@example.com' };
    await f.plans.put({ plan_id: 'late-carry-on', session_id: schedule.session_id, turn_id: 'late-carry', tool: 'mail.send', tier: 1,
      classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args), status: 'proposed', created_at: NOW + 300001 });
    release.release(); const result = await attempt;
    if (result.accepted) await f.settled(schedule.session_id);
    expect(result).toMatchObject({ accepted: false, error: { code: 'conflict', message: expect.stringContaining('approval waiting') } });
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(1);
  });

  it('D-337 slice F — looks a turn up among the schedule\'s runs by the turn, never by scanning every run it kept', async () => {
    const f = fixture(); const schedule = (await f.service.create(recurring, 'carry-on-indexed'))!;
    const reads = new Set<string>(); const prepare = f.db.prepare.bind(f.db);
    vi.spyOn(f.db, 'prepare').mockImplementation(sql => { if (/\bchat_held_result_turns\b/.test(sql)) reads.add(sql); return prepare(sql); });
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    await f.service.get(schedule.schedule_id);
    await f.service.runNow({ schedule_id: schedule.schedule_id, expected_revision: 1, submission_id: 'indexed-run' });
    await f.settled(schedule.session_id);
    vi.restoreAllMocks();
    expect(reads.size).toBeGreaterThanOrEqual(4);
    const plans = [...reads].flatMap(sql => (f.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all({ schedule_id: schedule.schedule_id,
      ...(sql.includes('@session_id') ? { session_id: schedule.session_id } : {}) }) as Array<{ detail: string }>).map(row => row.detail));
    expect(plans.filter(detail => /\bSCAN [oh]\b/.test(detail)
      || /\bSEARCH o\b/.test(detail) && !/USING INDEX chat_prompt_occurrences_turn \(turn_id=\?\)/.test(detail))).toEqual([]);
  });

  it('distinguishes approval, unexecuted approval, active dispatch and uncertain recovery after a finished turn', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'dispatch-outcome'))!;
    const plans = createSqliteChatPlanStore(f.db);
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const finished = await f.service.get(schedule.schedule_id);
    const args = { to: 'owner@example.com' };
    await plans.put({ plan_id: 'dispatch', session_id: schedule.session_id, turn_id: finished.last_turn_id!,
      tool: 'mail.send', tier: 1, classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args),
      status: 'proposed', created_at: NOW + 60000 });
    await plans.resolve('dispatch', 'approved', NOW + 60001);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'needs_attention', reason: 'awaiting_execution', plan_id: 'dispatch' }, pending_approvals: null });
    await plans.consumeForDispatch!('dispatch', NOW + 60002, 'approval-resume');
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'running' } });
    createSqliteChatPlanStore(f.db);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({
      last_outcome: { status: 'interrupted', reason: 'outcome_unknown', plan_id: 'dispatch' } });
    expect((await f.queue.snapshot(schedule.session_id)).turns).toHaveLength(1);
  });

  it('reads held, interrupted and failed tool receipts after the chat turn completes, without starting another run', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'tool-outcome'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const finished = await f.service.get(schedule.schedule_id);
    const message = { id: 'scheduled-tool', session_id: schedule.session_id, turn_id: finished.last_turn_id!,
      role: 'tool' as const, content: 'Tool call', target_server: 'self',
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } };
    const calls = f.store.toolCalls!;
    await calls.start({ ...message, tool_name: 'mail.list' });
    calls.hold(message.id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'needs_attention', reason: 'action_held' } });
    calls.interrupt(message.id, true);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'interrupted', reason: 'outcome_unknown' } });
    await f.store.appendMessage({ ...message, id: 'tool-result', content: 'Read failed.',
      tool_call_settlements: [{ message_id: message.id, state: 'failed' }] });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'needs_attention', reason: 'tool_failed' } });
    expect(f.inputs).toHaveLength(1);
  });

  it('D-337 slice R — reads a held call whose approval expired as that, as a held write\'s, not as a failed tool', async () => {
    const f = fixture(); const schedule = (await f.service.create(once, 'tool-expired'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const finished = await f.service.get(schedule.schedule_id);
    const message = { id: 'scheduled-expired', session_id: schedule.session_id, turn_id: finished.last_turn_id!,
      role: 'tool' as const, content: 'Tool call', target_server: 'self',
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } };
    const calls = f.store.toolCalls!;
    await calls.start({ ...message, tool_name: 'recipe.run' });
    calls.hold(message.id);
    await f.store.appendMessage({ ...message, id: 'expired-result', content: 'Its approval expired.',
      tool_call_settlements: [{ message_id: message.id, state: 'failed', expired: true }] });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'needs_attention', reason: 'approval_expired' } });
    expect(f.inputs).toHaveLength(1);
  });

  it('reports a failed approved action even when its chat turn finished, without applying it to a later occurrence', async () => {
    const f = fixture(); const schedule = (await f.service.create(recurring, 'action-failure'))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(schedule.session_id);
    const first = await f.service.get(schedule.schedule_id); const args = { to: 'owner@example.com' };
    await f.plans.put({ plan_id: 'failed-action', session_id: schedule.session_id, turn_id: first.last_turn_id!,
      tool: 'mail.send', tier: 1, classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args),
      status: 'proposed', created_at: NOW + 300000 });
    await f.plans.resolve('failed-action', 'approved', NOW + 300001);
    await f.plans.consumeForDispatch!('failed-action', NOW + 300002, 'approval-resume');
    await f.plans.recordExecution!('failed-action', { status: 'failed', turn_id: 'approval-resume', reason: 'execution_error' });
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_status: 'completed',
      last_outcome: { status: 'failed', reason: 'tool_failed', plan_id: 'failed-action' } });
    f.clock(NOW + 600000); await f.service.tick(); await f.settled(schedule.session_id);
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ last_outcome: { status: 'finished' } });
    expect(f.inputs).toHaveLength(2);
  });

  it('reports a failed request without exposing the execution error or automatically retrying it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = fixture({ beforeRun: async () => { throw new Error('private provider detail'); } });
    const schedule = (await f.service.create(once, 'failed-outcome'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(schedule.session_id);
    const result = await f.service.get(schedule.schedule_id);
    expect(result).toMatchObject({ enabled: false, last_status: 'failed', last_outcome: { status: 'failed', reason: 'turn_failed' } });
    expect(JSON.stringify(result)).not.toContain('private provider detail');
    await f.service.list(); await f.service.tick(); expect(f.inputs).toHaveLength(1);
  });

  it.each(['pause', 'remove'] as const)('%s withdraws a queued one-off and advances the queue revision even after its clock has been disarmed', async (action) => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: async i => { if (!i.scheduled_prompt) await held.promise; } });
    const s = (await f.service.create(once, 'paused-queued'))!;
    await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature },
      { session_id: s.session_id, message: 'Current user turn', submission_id: 'owner', picker_state: { current: 'self' } });
    await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    f.clock(NOW + 60000); await f.service.tick();
    expect(await f.service.get(s.schedule_id)).toMatchObject({ enabled: false, last_status: 'queued' });
    const before = await f.queue.snapshot(s.session_id);
    await f.service.control(action, { schedule_id: s.schedule_id, expected_revision: 1 });
    const after = await f.queue.snapshot(s.session_id);
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.turns.at(-1)?.status).toBe('cancelled');
    held.release(); await f.settled(s.session_id);
    expect(f.inputs).toHaveLength(1);
    if (action === 'pause') expect(await f.service.get(s.schedule_id)).toMatchObject({ last_status: 'cancelled' });
    else expect(await f.service.list(s.session_id)).toEqual([]);
  });

  it('pause lets a running occurrence finish and resume schedules a fresh occurrence', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: () => held.promise }); const s = (await f.service.create(recurring, 'running'))!;
    f.clock(NOW + 300000); await f.service.tick(); await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    const paused = (await f.service.control('pause', { schedule_id: s.schedule_id }))!;
    held.release(); await f.settled(s.session_id);
    f.clock(NOW + 900000); await f.service.tick(); expect(f.inputs).toHaveLength(1);
    const resumed = (await f.service.control('resume', { schedule_id: s.schedule_id, expected_revision: paused.revision }))!;
    expect(resumed.next_run_at).toBe(NOW + 1200000);
    f.clock(resumed.next_run_at!); await f.service.tick(); await f.settled(s.session_id); expect(f.inputs).toHaveLength(2);
  });

  it('coalesces missed recurring ticks while an earlier occurrence is still running', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: () => held.promise }); const s = (await f.service.create(recurring, 'slow'))!;
    f.clock(NOW + 300000); await f.service.tick(); await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    f.clock(NOW + 1800000); await f.service.tick();
    expect((await f.queue.snapshot(s.session_id)).turns).toHaveLength(1);
    held.release(); await f.settled(s.session_id); await f.service.tick(); await f.settled(s.session_id);
    expect(f.inputs).toHaveLength(2);
    expect((await f.service.get(s.schedule_id)).next_run_at).toBe(NOW + 2100000);
  });

  // 2026-12-01 (the year time-lapse) — a gated daily clock the server missed for days (the Agenda's suggestions): its
  // first tick came just after the time, the occurrence due days before was gated as that day's, and the run worked out
  // from a minute on was tomorrow's, so today's passed unrun.
  it('gates the latest occurrence passed when the server missed days of a gated clock, runs it once and goes on from it', async () => {
    const f = fixture(); const daily = { ...recurring, cron_expression: '30 7 * * *' };
    const gated: number[] = [];
    f.service.setRunGate('agenda', (_schedule, due_at) => { gated.push(due_at); return 'run'; });
    const s = (await f.service.create(daily, 'missed-days', false, { managed_by: 'agenda' }))!;
    const morning = (day: string) => Date.parse(`${day}T07:30:00Z`);
    f.clock(morning('2026-10-30') + 20_000); await f.service.tick(); await f.settled(s.session_id);
    // A week off: the first tick comes 20 seconds after the morning's time.
    f.clock(morning('2026-11-06') + 20_000); await f.service.tick(); await f.settled(s.session_id);
    expect(gated).toEqual([morning('2026-10-30'), morning('2026-11-06')]);
    const due = (f.db.prepare('SELECT due_at FROM chat_prompt_occurrences WHERE schedule_id=? ORDER BY due_at').all(s.schedule_id) as Array<{ due_at: number }>)
      .map((row) => row.due_at);
    expect(due).toEqual([morning('2026-10-30'), morning('2026-11-06')]);
    expect(f.inputs).toHaveLength(2);
    expect((await f.service.get(s.schedule_id)).next_run_at).toBe(morning('2026-11-07'));
  });

  it('gates the occurrence a late tick is late for, when no later one has passed; an owner\'s own prompt keeps its first missed one', async () => {
    const f = fixture(); const daily = { ...recurring, cron_expression: '30 7 * * *' };
    const gated: number[] = [];
    f.service.setRunGate('agenda', (_schedule, due_at) => { gated.push(due_at); return 'run'; });
    const managed = (await f.service.create(daily, 'late-tick', false, { managed_by: 'agenda' }))!;
    const own = (await f.service.create(daily, 'own-prompt'))!;
    f.clock(Date.parse('2026-10-30T09:10:00Z')); await f.service.tick(); await f.settled(managed.session_id); await f.settled(own.session_id);
    expect(gated).toEqual([Date.parse('2026-10-30T07:30:00Z')]);
    // Days later, the owner's own prompt runs once, dated by the first time it missed, as before.
    f.clock(Date.parse('2026-11-03T09:10:00Z')); await f.service.tick(); await f.settled(own.session_id);
    expect((f.db.prepare('SELECT due_at FROM chat_prompt_occurrences WHERE schedule_id=? ORDER BY due_at').all(own.schedule_id) as Array<{ due_at: number }>)
      .map((row) => row.due_at)).toEqual([Date.parse('2026-10-30T07:30:00Z'), Date.parse('2026-10-31T07:30:00Z')]);
  });

  it('rotates past a full busy batch, including equal due times, then revisits earlier work after it settles', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture();
    f.queue.register('scheduled_prompt', async (_command, turn) => { await held.promise; return { turn_id: turn }; });
    const busy: PromptSchedule[] = [];
    for (let i = 0; i < 100; i++) busy.push((await f.service.create(recurring, `busy-${i}`))!);
    const ready = (await f.service.create({ ...once, run_at: new Date(NOW + 600000).toISOString() }, 'after-busy'))!;
    f.clock(NOW + 300000); await f.service.tick();
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 100 });
    // The busy schedules stay due at the same time as the ready one-off.
    f.clock(NOW + 900000); await f.service.tick();
    f.clock(NOW + 1200000); await f.service.tick();
    expect(await f.service.get(ready.schedule_id)).toMatchObject({ enabled: false, last_status: 'queued' });
    await f.service.tick();
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 101 });
    held.release(); await f.settled(ready.session_id);
    f.clock(NOW + 1500000); await f.service.tick();
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 201 });
    expect(await f.service.get(busy[0]!.schedule_id)).toMatchObject({ next_run_at: NOW + 1800000 });
    await f.settled(busy.at(-1)!.session_id);
  });

  it('finishes a scan pass instead of following later recurrences past earlier ready schedules', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture();
    f.queue.register('scheduled_prompt', async (_command, turn) => { await held.promise; return { turn_id: turn }; });
    let first: PromptSchedule | undefined;
    for (let i = 0; i < 100; i++) {
      const schedule = (await f.service.create(recurring, `earlier-${i}`))!;
      first ??= schedule;
    }
    f.clock(NOW + 300000); await f.service.tick();
    const later = (await f.service.create({ ...recurring, cron_expression: '2,7,12,17,22,27,32,37,42,47,52,57 * * * *' }, 'later-recurring'))!;
    f.clock(NOW + 900000); await f.service.tick();
    held.release(); await f.settled(later.session_id);
    // Later runs keep becoming due between clock checks. Earlier work must
    // still get another turn once its original occurrence has finished.
    for (const minutes of [20, 25, 30]) {
      f.clock(NOW + minutes * 60000); await f.service.tick(); await f.settled(later.session_id);
    }
    const count = f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences WHERE schedule_id=?')
      .get(first!.schedule_id) as { n: number };
    expect(count.n).toBeGreaterThan(1);
  });

  it('bounds each batch and does not admit future work when the clock moves backwards between batches', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture();
    f.queue.register('scheduled_prompt', async (_command, turn) => { await held.promise; return { turn_id: turn }; });
    let last: PromptSchedule | undefined;
    for (let i = 0; i < 200; i++) last = (await f.service.create(once, `bounded-${i}`))!;
    for (const count of [100, 200]) {
      f.clock(NOW + 60000);
      await f.service.tick();
      expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: count });
      expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedules WHERE enabled=1').get()).toEqual({ n: 200 - count });
      if (count === 100) {
        f.clock(NOW); await f.service.tick();
        expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 100 });
      }
    }
    await f.service.tick();
    expect(f.db.prepare('SELECT COUNT(DISTINCT turn_id) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 200 });
    held.release(); await f.settled(last!.session_id);
  });

  it('recovers a lost admission acknowledgement after rebuilding the schedule service without replaying its occurrence', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = fixture({ loseAck: true }); const s = (await f.service.create(once, 'lost-ack'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(s.session_id);
    expect((await f.service.get(s.schedule_id)).enabled).toBe(true);
    expect((await f.service.get(s.schedule_id)).scheduling_issue).toBeNull();
    const recovered = createPromptSchedules({ db: f.db, store: f.store, queue: f.queue,
      instanceId: signature.instance_id, runTurn: f.runTurn, now: () => NOW + 60000,
      readPlans: (session, turn) => f.plans.listForTurn(session, turn) });
    await recovered.tick(); await f.settled(s.session_id);
    expect(f.inputs).toHaveLength(1);
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 1 });
    expect((await f.service.get(s.schedule_id)).enabled).toBe(false);
  });

  it('does not attribute an old admission failure to a newly edited request', async () => {
    const entered = latch(), release = latch(); cleanup.push(release.release);
    const f = fixture({ beforeSubmit: async () => { entered.release(); await release.promise; throw new Error('PRIVATE queue error'); } });
    const schedule = (await f.service.create(once, 'edit-during-queue-failure'))!;
    f.clock(NOW + 60000); const tick = f.service.tick(); await entered.promise;
    await f.service.update({ schedule_id: schedule.schedule_id, expected_revision: 1, run_at: new Date(NOW + 180000).toISOString() });
    release.release(); await tick;
    expect(await f.service.get(schedule.schedule_id)).toMatchObject({ revision: 2, next_run_at: NOW + 180000, scheduling_issue: null });
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_notices').get()).toEqual({ n: 0 });
  });

  it('edits use revisions, keep immutable occurrence snapshots, and retain a paused state', async () => {
    const f = fixture(); const s = (await f.service.create(recurring, 'edit'))!;
    f.clock(NOW + 300000); await f.service.tick(); await f.settled(s.session_id);
    await f.service.update({ schedule_id: s.schedule_id, expected_revision: 1, prompt: 'Check the news.' });
    await expect(f.service.update({ schedule_id: s.schedule_id, expected_revision: 1, prompt: 'Stale edit.' })).rejects.toThrow('changed');
    f.clock(NOW + 600000); await f.service.tick(); await f.settled(s.session_id);
    expect(f.inputs.map(i => [i.message, i.scheduled_prompt?.revision])).toEqual([[recurring.prompt, 1], ['Check the news.', 2]]);
    await f.service.control('pause', { schedule_id: s.schedule_id });
    expect(await f.service.update({ schedule_id: s.schedule_id, expected_revision: 3, cron_expression: '0 9 * * *' }))
      .toMatchObject({ enabled: false, next_run_at: null });
  });

  it('deleting the conversation cancels its schedule and queued occurrences', async () => {
    const held = latch(); cleanup.push(held.release);
    const f = fixture({ beforeRun: () => held.promise }); const s = (await f.service.create(recurring, 'delete'))!;
    f.clock(NOW + 300000); await f.service.tick(); await vi.waitFor(() => expect(f.inputs).toHaveLength(1));
    await handleSessionDelete({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature }, { session_id: s.session_id });
    held.release(); await new Promise(resolve => setTimeout(resolve, 30));
    expect(await f.service.list()).toEqual([]); expect(f.store.getSession(s.session_id)).toBeNull();
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_turn_queue').get()).toEqual({ n: 0 });
  });

  it('encrypts prompts and snapshots, refuses a locked vault, and does not create in check mode', async () => {
    let key: Uint8Array | null = new Uint8Array(32).fill(21);
    const f = fixture({ key: () => key });
    expect(await f.service.create(once, 'check', true)).toBeNull(); expect(await f.service.list()).toEqual([]);
    const s = (await f.service.create(once, 'encrypted'))!;
    f.clock(NOW + 60000); await f.service.tick(); await f.settled(s.session_id);
    for (const table of ['chat_prompt_schedules', 'chat_prompt_occurrences']) {
      expect(JSON.stringify(f.db.prepare(`SELECT * FROM ${table}`).all())).not.toContain(once.prompt);
    }
    key = null; await expect(f.service.list()).rejects.toThrow();
    await expect(f.service.create({ ...once, run_at: new Date(NOW + 120000).toISOString() }, 'locked')).rejects.toThrow();
  });

  it('validates timezones, future one-offs, cron cadence, idempotent creation, and scheduler shutdown', async () => {
    const f = fixture();
    for (const input of [{ ...once, run_at: '2026-10-30T09:00:00' }, { ...once, time_zone: 'Bad/Zone' },
      { ...recurring, cron_expression: '* * * * *' }, { ...recurring, cron_expression: '1,59 * * * *' }, { ...recurring, cron_expression: '*/5,2 * * * *' }]) {
      await expect(f.service.create(input, 'bad')).rejects.toThrow();
    }
    const s = (await f.service.create(once, 'duplicate'))!;
    expect(await f.service.create(once, 'duplicate')).toEqual(s);
    await expect(f.service.create({ ...once, prompt: 'different' }, 'duplicate')).rejects.toThrow('creation ID');
    f.clock(NOW + 60000); await f.service.tick(() => true); expect(f.inputs).toHaveLength(0);
    expect((await f.service.get(s.schedule_id)).next_run_at).toBe(NOW + 60000);
    const zoned = (await f.service.create({ ...recurring, cron_expression: '0 9 * * *', time_zone: 'America/Los_Angeles' }, 'zone'))!;
    expect(zoned.next_run_at).toBe(Date.parse('2026-10-29T16:00:00Z'));
  });
});

describe('scheduled prompt timing previews', () => {
  it('uses the server clock and save-time calculation without writing or executing, and preserves exact one-off instants', async () => {
    const f = fixture(); f.clock(Date.parse('2026-10-29T08:59:45Z'));
    const timing = { mode: 'recurring' as const, time_zone: 'UTC', cron_expression: '0 9 * * 1-5' };
    const before = f.db.prepare('SELECT total_changes() AS n').get();
    const preview = f.service.preview(timing);
    expect(preview.next_runs.map(at => new Date(at).toISOString())).toEqual([
      '2026-10-29T09:00:00.000Z', '2026-10-30T09:00:00.000Z', '2026-11-02T09:00:00.000Z',
    ]);
    expect(f.service.preview({ mode: 'one_shot', time_zone: 'America/New_York', run_at: '2026-10-29T05:01:27.123-04:00' }))
      .toMatchObject({ next_runs: [Date.parse('2026-10-29T09:01:27.123Z')] });
    expect(f.db.prepare('SELECT total_changes() AS n').get()).toEqual(before); expect(f.inputs).toHaveLength(0);
    const saved = (await f.service.create({ ...recurring, ...timing }, 'preview-save-parity'))!;
    expect(saved.next_run_at).toBe(preview.next_runs[0]);
  });

  // Sunday is 0 or 7, as for a recipe's schedule. A 7 was refused.
  it('takes Sunday as 7, and refuses what is no day', async () => {
    const f = fixture(); f.clock(Date.parse('2026-12-23T20:00:00Z'));
    const weekend = (days: string) => ({ mode: 'recurring' as const, time_zone: 'UTC', cron_expression: `0 10 * * ${days}` });
    for (const days of ['6,7', '6-7', '0,6']) expect(f.service.preview(weekend(days)).next_runs.map(at => new Date(at).toISOString().slice(0, 10)))
      .toEqual(['2026-12-26', '2026-12-27', '2027-01-02']);
    expect((await f.service.create({ ...recurring, ...weekend('7') }, 'sundays'))!).toMatchObject({ cron_expression: '0 10 * * 7', next_run_at: Date.parse('2026-12-27T10:00:00Z') });
    for (const days of ['8', '6-8', '7-1', '*/8']) expect(() => f.service.preview(weekend(days)), days).toThrow('Use a valid five-field cron expression.');
    expect(f.service.preview(weekend('*/7')).next_runs).toHaveLength(3);
  });

  it.each([
    { from: '2026-03-08T05:00:00Z', cron: '30 2 * * *', expected: ['2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z', '2026-03-11T06:30:00.000Z'] },
    // ⛔ The fall-back plays 01:00–01:59 twice. This used to expect BOTH 01:30s,
    // pinning the double run the execution clock then had. A fixed-time cron now
    // runs once in the repeated hour, as classic cron does (`nextCronMatch`).
    { from: '2026-11-01T04:00:00Z', cron: '30 1 * * *', expected: ['2026-11-01T05:30:00.000Z', '2026-11-02T06:30:00.000Z', '2026-11-03T06:30:00.000Z'] },
  ])('previews the execution clock across daylight-saving changes from $from', ({ from, cron, expected }) => {
    const f = fixture(); f.clock(Date.parse(from));
    expect(f.service.preview({ mode: 'recurring', time_zone: 'America/New_York', cron_expression: cron })
      .next_runs.map(at => new Date(at).toISOString())).toEqual(expected);
  });

  it('bounds sparse previews to one year and rejects caller clock overrides and invalid timing', () => {
    const f = fixture(); const timing = { mode: 'recurring', time_zone: 'UTC', cron_expression: '0 0 1 1 *' };
    const preview = f.service.preview(timing);
    expect(preview.next_runs).toEqual([Date.parse('2027-01-01T00:00:00Z')]);
    expect(preview.window_ends_at).toBeLessThanOrEqual(NOW + 367 * 86400000);
    expect(() => f.service.preview({ ...timing, calculated_at: NOW - 86400000 })).toThrow('Unknown schedule timing field');
    expect(() => f.service.preview({ ...timing, cron_expression: '* * * * *' })).toThrow('five minutes');
    expect(() => f.service.preview({ ...timing, time_zone: 'Bad/Zone' })).toThrow('IANA timezone');
  });

  it('only discloses account labels to the paired webclient and keeps timing available without a snapshot', async () => {
    const f = fixture();
    const options = { default_source: 'slot_1' as const, free_pool: [], account_pool: [],
      slot_1: { model: 'small', provider: 'Gemini API', account: 'Private label', status: 'ready' as const } };
    const scheduleModelOptions = vi.fn(() => options);
    const slice = makeChatHandlers({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature, scheduleModelOptions })!;
    const preview = slice.handlers['chat.schedule.preview'] as unknown as (args: unknown, client: object) => Promise<unknown>;
    const timing = { mode: 'recurring', time_zone: 'UTC', cron_expression: '*/5 * * * *' };
    const paired = { instance_id: 'paired', client_token_id: 'token' };
    const owner = { ...paired, client_kind: 'webclient' };
    expect(await preview(timing, { ...paired, client_kind: 'extension' })).not.toHaveProperty('model_options');
    expect(await preview(timing, { instance_id: 'paired', client_kind: 'webclient' })).not.toHaveProperty('model_options');
    expect(scheduleModelOptions).not.toHaveBeenCalled();
    expect(await preview(timing, owner)).toMatchObject({ model_options: options });
    scheduleModelOptions.mockImplementationOnce(() => { throw Error('locked'); });
    expect(await preview(timing, owner)).toMatchObject({ calculated_at: NOW, model_choice_available: true });
  });

  it('keeps preview paired-only and read-only even when the chat vault is locked', async () => {
    const f = fixture({ key: () => null });
    const slice = makeChatHandlers({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature })!;
    const handlers = slice.handlers as unknown as Record<string,
      (args: unknown, client: { instance_id: string | null }) => Promise<unknown>>;
    const timing = { mode: 'recurring', time_zone: 'UTC', cron_expression: '*/5 * * * *' };
    expect(slice.methods).toContain('chat.schedule.preview'); expect(CHAT_RPC_METHODS).toContain('chat.schedule.preview');
    expect(SERVER_RPC_METHODS).toContain('chat.schedule.preview'); expect(isReservedLocalRpc('chat.schedule.preview')).toBe(true);
    const before = f.db.prepare('SELECT total_changes() AS n').get();
    await expect(handlers['chat.schedule.preview']!(timing, { instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await handlers['chat.schedule.preview']!(timing, { instance_id: 'paired' })).toMatchObject({
      calculated_at: NOW, next_runs: [NOW + 300000, NOW + 600000, NOW + 900000] });
    expect(f.db.prepare('SELECT total_changes() AS n').get()).toEqual(before); expect(f.inputs).toHaveLength(0);
  });

  it('retains creation-retry compatibility with an encrypted one-off saved before timing validation was shared', async () => {
    const key = new Uint8Array(32).fill(79), f = fixture({ key: () => key });
    const input = { title: once.title, prompt: once.prompt, mode: 'one_shot' as const,
      time_zone: 'America/New_York', run_at: '2026-10-29T08:01:00-04:00' };
    const saved = (await f.service.create(input, 'legacy-one-off-fingerprint'))!;
    const legacyHash = createHmac('sha256', key).update(JSON.stringify(input)).digest('hex');
    f.db.prepare('UPDATE chat_prompt_schedules SET creation_hash=? WHERE schedule_id=?').run(legacyHash, saved.schedule_id);
    expect(await f.service.create(input, 'legacy-one-off-fingerprint')).toEqual(saved);
  });
});

it('scheduled prompt tools use current owner grants and resume under their original system identity', () => {
  const db = new Database(':memory:'); cleanup.push(() => db.close());
  const contracts = createContractStore(db), grants = createContractGrantEntryStore(contracts);
  const definitions = createContractDefinitionStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: definitions });
  const source: ExecutionSource = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', schedule_id: 'ps', chat_session_id: 'session', turn_id: 'turn',
    prompt_schedule: { schedule_id: 'ps', occurrence_id: 'ps:1:1', revision: 1, due_at: 1, cron: '0 9 * * *', trigger: 'manual' } };
  expect(resolveOwnerRecallCorpusScope(source, definitions)?.governing_contract_id).toBe(OWNER_CONTRACT_ID);
  expect(gate.isOwnerGoverned(source)).toBe(true); expect(gate.isOpGranted(source, 'core.mail.send')).toBe(true);
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.mail.send'), false, NOW);
  expect(gate.isOpGranted(source, 'core.mail.send')).toBe(false);
  const authority = createApprovalResumeAuthorityResolver({ manifests: createManifestRegistry(), opAdmissionGate: gate });
  expect(authority.resolve({ execution_source: source, required_raw_op_id: 'core.mail.send' })).toMatchObject({ admitted: false });
  expect(authority.resolve({ execution_source: source })).toEqual({ admitted: true, execution_source: source });
  expect(isExecutionSource({ ...source, contract_id: OWNER_CONTRACT_ID })).toBe(false);
});


it('scheduled work reads and write review use current owner grants without admitting ordinary system jobs', async () => {
  const f = fixture(), contracts = createContractStore(f.db), grants = createContractGrantEntryStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: createContractDefinitionStore(contracts) });
  ensureWorkEntitySchema(f.db); const work = createWorkEntityStore(f.db); autoRegisterRecuedBuiltinSources(work);
  work.writeTask({ id: 'scheduled-task', source_id: 'recued.task', title: 'Review briefing' }, NOW);
  const resolver = createWorkEntityResolver(work), checker = createReadGrantChecker({ isGranted: () => true }, OWNER_CONTRACT_ID);
  const crud = { store: work, resolver, dispatchers: createWorkEntityDispatchers({ store: work, resolver }) };
  const deps: ChatToolHandlerDeps = { getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); },
    getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate, getWorkEntityResolver: () => resolver, getWorkEntityCrudDeps: () => crud,
    getReadGrantResolver: () => ({ resolveForSource: () => checker, resolveForContract: () => checker }) };
  const tools = buildChatToolRegistryInputs(deps);
  const source: ExecutionSource = { channel: 'schedule', actor: 'system', cron: 'one_shot', schedule_id: 'ps', chat_session_id: 'S', turn_id: 'T',
    prompt_schedule: { schedule_id: 'ps', occurrence_id: 'ps:1:1', revision: 1, due_at: 1, cron: 'one_shot' } };
  const ctx = { channel: 'internal_function_call' as const, session_id: 'S', turn_id: 'T', execution_source: source };
  expect(await tools.tier1Handlers['work.read']!({ kind: 'task', id: 'scheduled-task' }, ctx)).toMatchObject({ ok: true, result: { found: true, entity: { title: 'Review briefing' } } });
  expect(await tools.tier1Checks['work.update']({ kind: 'task', id: 'scheduled-task', done: true }, ctx)).toBeNull();
  expect(work.readTask('scheduled-task')!.done).toBe(false);
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.work-entity.read'), false, NOW);
  expect(await tools.tier1Handlers['work.read']!({ kind: 'task', id: 'scheduled-task' }, ctx)).toMatchObject({ ok: true, result: { found: false, entity: null, hint: expect.any(String) } });
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.work-entity.task.mark-done'), false, NOW);
  expect(await tools.tier1Checks['work.update']({ kind: 'task', id: 'scheduled-task', done: true }, ctx)).toMatchObject({ ok: false });
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.work-entity.read'), true, NOW);
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.work-entity.task.mark-done'), true, NOW);
  const ordinary: ExecutionSource = { channel: 'schedule', actor: 'system', cron: 'one_shot', source_recipe: 'ordinary-recipe' };
  expect(await tools.tier1Handlers['work.read']!({ kind: 'task', id: 'scheduled-task' }, { ...ctx, execution_source: ordinary })).toMatchObject({ ok: true, result: { found: false, entity: null, hint: expect.any(String) } });
  expect(await tools.tier1Checks['work.update']({ kind: 'task', id: 'scheduled-task', done: true }, { ...ctx, execution_source: ordinary })).toMatchObject({ ok: false });
});

// 2026-12-23 — an approval to pause a request said "Schedule id: ps_1f0c… · Expected revision: 3".
it('an approval names the saved request with its times, and says the new ones as they would be saved', async () => {
  const f = fixture();
  const tools = buildChatToolRegistryInputs({ getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
    getRecipeStore: () => { throw new Error('unused'); }, getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getPromptSchedules: () => f.service, now: () => NOW });
  const asks = async (tool: 'schedule.run_prompt' | 'schedule.update' | 'schedule.pause' | 'schedule.resume' | 'schedule.remove', args: Record<string, unknown>, time_zone: string | undefined = 'Europe/Madrid') =>
    tier1CallDetails(tool, args, await tools.tier1AskLabels[tool]!(args, { channel: 'internal_function_call', session_id: 'owner', ...(time_zone ? { time_zone } : {}) })).args;
  const daily = { title: 'Morning summary', prompt: 'Summarise my day.', mode: 'recurring' as const, time_zone: 'Europe/Madrid', cron_expression: '30 7 * * 1-5' };
  expect(await asks('schedule.run_prompt', daily)).toEqual({ title: 'Morning summary', Runs: 'Every weekday at 07:30', Request: 'Summarise my day.' });
  expect((await asks('schedule.run_prompt', { ...daily, time_zone: 'America/New_York' })).Runs).toBe('Every weekday at 07:30 (America/New_York)');
  expect((await asks('schedule.run_prompt', { ...daily, mode: 'one_shot', cron_expression: undefined, run_at: '2027-01-15T07:00:00Z' })).Runs).toBe('Fri 15 Jan 2027, 08:00, once');
  // Every 1 January: no words of ours say it, so its next runs do.
  expect((await asks('schedule.run_prompt', { ...daily, cron_expression: '0 9 1 1 *' })).Runs).toBe('Fri 1 Jan 2027, 09:00, then Sat 1 Jan 2028, 09:00, then Mon 1 Jan 2029, 09:00, and so on');

  const saved = (await f.service.create(daily, 'daily'))!, later = (await f.service.create({ ...once, run_at: '2027-01-15T07:00:00Z' }, 'later'))!;
  const target = { schedule_id: saved.schedule_id, expected_revision: saved.revision };
  for (const tool of ['schedule.pause', 'schedule.resume', 'schedule.remove'] as const) expect(await asks(tool, target)).toEqual({ 'Scheduled request': 'Morning summary, every weekday at 07:30' });
  expect(await asks('schedule.pause', { schedule_id: later.schedule_id, expected_revision: 1 })).toEqual({ 'Scheduled request': 'Mail summary, Fri 15 Jan 2027, 08:00, once' });
  expect((await asks('schedule.pause', target, 'America/New_York'))['Scheduled request']).toBe('Morning summary, every weekday at 07:30 (Europe/Madrid)');
  // Its name stays on one line, so nothing in it reads as another row of the approval.
  const broken = (await f.service.create({ ...daily, title: 'Mail\nNew times: Never' }, 'broken'))!;
  expect(await asks('schedule.pause', { schedule_id: broken.schedule_id, expected_revision: 1 })).toEqual({ 'Scheduled request': 'Mail New times: Never, every weekday at 07:30' });
  // A change of one part keeps the rest, and the approval says what would be saved.
  const change = async (args: Record<string, unknown>, of = saved) => {
    const { 'Scheduled request': _request, ...rows } = await asks('schedule.update', { schedule_id: of.schedule_id, expected_revision: of.revision, ...args });
    return { rows, saved: await f.service.update({ schedule_id: of.schedule_id, expected_revision: (await f.service.get(of.schedule_id)).revision, ...args }) };
  };
  const moved = await change({ cron_expression: '0 8 * * *' });
  expect([moved.rows, moved.saved]).toMatchObject([{ 'New times': 'Every day at 08:00' }, { cron_expression: '0 8 * * *', time_zone: 'Europe/Madrid' }]);
  const zoned = await change({ time_zone: 'Europe/Dublin' });
  expect([zoned.rows, zoned.saved]).toMatchObject([{ 'New times': 'Every day at 08:00 (Europe/Dublin)' }, { cron_expression: '0 8 * * *', time_zone: 'Europe/Dublin' }]);
  const dated = await change({ run_at: '2027-01-16T07:00:00Z' }, later);
  expect([dated.rows, dated.saved]).toMatchObject([{ 'New times': 'Sat 16 Jan 2027, 08:00, once' }, { run_at: Date.parse('2027-01-16T07:00:00Z') }]);
  expect((await change({ title: 'Day ahead', prompt: 'What is on today?', notify_on_done: true })).rows).toEqual({ 'New name': 'Day ahead', 'New request': 'What is on today?', 'Notifies you when it finishes': 'Yes' });
  // One that is gone keeps its id, as the call has it.
  expect(await tools.tier1AskLabels['schedule.pause']!({ schedule_id: 'ps_gone', expected_revision: 1 }, { channel: 'internal_function_call', session_id: 'owner' }).catch(() => 'nothing named')).toBe('nothing named');
});

it('model schedule tools check owner authority and the grant before asking or writing', async () => {
  const f = fixture();
  const contracts = createContractStore(f.db), grants = createContractGrantEntryStore(contracts);
  const definitions = createContractDefinitionStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: definitions });
  const deps: ChatToolHandlerDeps = {
    getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); },
    getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate, getPromptSchedules: () => f.service,
  };
  const tools = buildChatToolRegistryInputs(deps);
  const ctx = { channel: 'internal_function_call' as const, session_id: 'owner', turn_id: 'create-turn',
    execution_source: { channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 'owner', user_id: 'owner', turn_id: 'create-turn' } };
  await tools.tier1Checks['schedule.run_prompt'](once, ctx);
  expect(await f.service.list()).toEqual([]);
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, ctx)).toMatchObject({ ok: true });
  expect(await f.service.list()).toHaveLength(1);
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.schedule.prompt'), false, NOW);
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, { ...ctx, turn_id: 'denied' })).toMatchObject({ ok: false });
  grants.set(OWNER_CONTRACT_ID, opGrantEntry('core.schedule.prompt'), true, NOW);
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, { channel: 'mcp_wire',
    execution_source: { channel: 'mcp', actor: 'contracted_user', mcp_token_id: 'remote', contract_id: 'remote', agent_id: 'remote', tool_call_id: 'remote' } })).toMatchObject({ ok: false });
  expect(await f.service.list()).toHaveLength(1);
  // 2026-12-05 — nor the owner's local client's old source (the stdio sentinel), whose route no door has made since
  // D-411 slice 5: refused with every other MCP source, in words that name only the owner's chat.
  const refused = { ok: false, reason: 'classification_blocked', detail: 'Scheduled prompts require your own chat and the Scheduled prompts grant.' };
  for (const name of ['schedule.run_prompt', 'schedule.list'] as const) {
    expect(await tools.tier1Handlers[name]!(name === 'schedule.list' ? { all: true } : { ...once, title: 'Local' }, { channel: 'mcp_wire',
      execution_source: { channel: 'mcp', actor: 'contracted_user', mcp_token_id: STDIO_MCP_TOKEN_ID, contract_id: OWNER_CONTRACT_ID,
        agent_id: 'cli', tool_call_id: `local-${name}` } })).toEqual(refused);
  }
  expect(await tools.tier1Handlers['schedule.list']!({ all: true }, { ...ctx, turn_id: 'listed' })).toMatchObject({ ok: true, result: [{ title: once.title }] });
  expect(await f.service.list()).toHaveLength(1);
});

it('2026-12-24 — the chat\'s AI reads a run that gave its answer as finished, with a note of the lookup that had failed on the way', async () => {
  const f = fixture(); const contracts = createContractStore(f.db);
  const gate = createOpAdmissionGate({ grantEntryStore: createContractGrantEntryStore(contracts), definitionStore: createContractDefinitionStore(contracts) });
  const { tier1Handlers } = buildChatToolRegistryInputs({ getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); }, getExecutorConfig: () => { throw new Error('unused'); },
    getExecuteRecipe: () => undefined, getOpAdmissionGate: () => gate, getPromptSchedules: () => f.service });
  const ctx = { channel: 'internal_function_call' as const, session_id: 'owner', turn_id: 'asks',
    execution_source: { channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 'owner', user_id: 'owner', turn_id: 'asks' } };
  const { schedule_id, session_id } = (await f.service.create(recurring, 'one-lookup-failed'))!;
  f.clock(NOW + 300000); await f.service.tick(); await f.settled(session_id);
  const turn_id = (await f.service.get(schedule_id)).last_turn_id!;
  const lookup = { id: 'lookup', session_id, turn_id, role: 'tool' as const, content: 'Search the web', target_server: 'self',
    picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } };
  await f.store.toolCalls!.start({ ...lookup, tool_name: 'recued/search-web' });
  await f.store.appendMessage({ ...lookup, id: 'refused', content: 'Its pack is not installed.', tool_call_settlements: [{ message_id: 'lookup', state: 'failed' }] });
  // The row keeps it, for the owner's page and the failure notice.
  const { last_outcome: kept } = await f.service.get(schedule_id);
  expect(kept).toMatchObject({ status: 'needs_attention', reason: 'tool_failed' });
  const finished = { status: 'finished', message_id: kept!.message_id, note: 'One of its calls failed on the way; it went on and gave its answer.' };
  const listed = await tier1Handlers['schedule.list']!({ all: true }, ctx) as { result: PromptSchedule[] };
  expect(listed.result.map(row => [row.schedule_id, row.last_outcome])).toEqual([[schedule_id, finished]]);
  // So does what a change of it answers.
  const paused = await tier1Handlers['schedule.pause']!({ schedule_id, expected_revision: 1 }, ctx) as { result: PromptSchedule };
  expect(paused.result).toMatchObject({ schedule_id, enabled: false, conversation_href: `#chat/session/${session_id}` });
  expect(paused.result.last_outcome).toEqual(finished);
});

it('2026-12-24 — a run is finished when all that failed in it only looked something up and it gave its answer, and its chat\'s AI reads it as before', async () => {
  const f = fixture(); const { schedule_id, session_id } = (await f.service.create(recurring, 'lookups'))!;
  f.clock(NOW + 300000); await f.service.tick(); await f.settled(session_id);
  const turn_id = (await f.service.get(schedule_id)).last_turn_id!;
  const row = { session_id, turn_id, target_server: 'self', picker_at_send: { display_name: 'Self', signature },
    model_used: { provider: 'test', model_id: 'test' }, content: 'A call' };
  const fails = async (id: string, more: { only_read?: true; denied?: true }) => {
    await f.store.toolCalls!.start({ ...row, id, role: 'tool', tool_name: 'recued/search-web' });
    await f.store.appendMessage({ ...row, id: `${id}:result`, role: 'tool', tool_call_settlements: [{ message_id: id, state: 'failed', ...more }] });
  };
  const outcome = async () => (await f.service.get(schedule_id)).last_outcome;
  await fails('lookup', { only_read: true });
  // With no answer, there is nothing to go by but the failure.
  f.db.prepare("DELETE FROM chat_messages WHERE turn_id=? AND role='assistant'").run(turn_id);
  expect(await outcome()).toMatchObject({ status: 'needs_attention', reason: 'tool_failed' });
  await f.store.appendMessage({ ...row, id: 'answer', role: 'assistant', content: 'Two offices open in March.' });
  expect(await outcome()).toEqual({ status: 'finished', reason: 'tool_failed', message_id: 'answer' });
  expect(promptScheduleForChat({ last_outcome: await outcome() })).toEqual({ last_outcome: { status: 'finished', message_id: 'answer',
    note: 'One of its calls failed on the way; it went on and gave its answer.' } });
  // An action the owner declined takes none of that away; one that failed is for them to check.
  await fails('declined', { denied: true });
  expect(await outcome()).toEqual({ status: 'finished', reason: 'tool_failed', message_id: 'answer' });
  await fails('action', {});
  expect(await outcome()).toEqual({ status: 'needs_attention', reason: 'tool_failed', message_id: 'answer' });
});


it('a model can ask to be told when a scheduled prompt is done, and turn it off again (D-338 §12)', async () => {
  const f = fixture();
  const contracts = createContractStore(f.db), grants = createContractGrantEntryStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: createContractDefinitionStore(contracts) });
  const deps: ChatToolHandlerDeps = {
    getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); },
    getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate, getPromptSchedules: () => f.service,
  };
  const tools = buildChatToolRegistryInputs(deps);
  const ctx = { channel: 'internal_function_call' as const, session_id: 'owner', turn_id: 'notify-turn',
    execution_source: { channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 'owner', user_id: 'owner', turn_id: 'notify-turn' } };
  // The schema offers it, so a closed-schema caller (an MCP client) can send it, and the model reads when to.
  for (const name of ['schedule.run_prompt', 'schedule.update'] as const) {
    expect((TIER1_TOOL_DESCRIPTORS[name].arg_schema as { properties: Record<string, unknown> }).properties.notify_on_done).toMatchObject({ type: 'boolean' });
  }
  // D-338 §12 — and that the answer is kept either way, so a request for a summary is not one to be told.
  expect(TIER1_TOOL_DESCRIPTORS['schedule.run_prompt'].description).toContain("Each run's answer stays in that conversation. "
    + "notify_on_done also sends it to their notifications: set it only when the user asks to be told or sent it ('let me know', "
    + "'notify me', 'send me'), not when they only ask for something written.");
  expect(await tools.tier1Handlers['schedule.run_prompt']!({ ...once, notify_on_done: true }, ctx)).toMatchObject({ ok: true });
  const [made] = await f.service.list();
  expect(made).toMatchObject({ notify_on_done: true });
  expect(await tools.tier1Handlers['schedule.update']!({ schedule_id: made!.schedule_id, expected_revision: made!.revision, notify_on_done: false },
    { ...ctx, turn_id: 'notify-off' })).toMatchObject({ ok: true });
  expect((await f.service.list())[0]).toMatchObject({ notify_on_done: false });
});


it('a model may leave the zone out, and the turn\'s is the one stored; a call still without one is refused (D-338 §13)', async () => {
  const f = fixture();
  const contracts = createContractStore(f.db), grants = createContractGrantEntryStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: createContractDefinitionStore(contracts) });
  const deps: ChatToolHandlerDeps = {
    getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); },
    getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate, getPromptSchedules: () => f.service,
  };
  const tools = buildChatToolRegistryInputs(deps);
  const ctx = { channel: 'internal_function_call' as const, session_id: 'owner', turn_id: 'zone-turn',
    execution_source: { channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 'owner', user_id: 'owner', turn_id: 'zone-turn' } };
  // The model is told it may, and a closed-schema caller is not made to.
  const schema = TIER1_TOOL_DESCRIPTORS['schedule.run_prompt'].arg_schema as { required: string[]; properties: Record<string, { description?: string }> };
  expect(schema.required).not.toContain('time_zone');
  expect(schema.properties.time_zone!.description).toContain("Leave it out to use the user's own");
  const { time_zone: _zone, ...unzoned } = recurring;
  // As the chat's dispatch hands it on (`withTurnZone`): stored in the turn's zone.
  expect(await tools.tier1Handlers['schedule.run_prompt']!(withTurnZone('schedule.run_prompt', unzoned, 'Europe/Dublin'), ctx))
    .toMatchObject({ ok: true });
  expect(await f.service.list()).toMatchObject([{ time_zone: 'Europe/Dublin', cron_expression: recurring.cron_expression }]);
  // A call no zone filled (none a chat makes) is told to name one.
  expect(withTurnZone('schedule.run_prompt', unzoned, undefined)).toBe(unzoned);
  expect(await tools.tier1Handlers['schedule.run_prompt']!({ ...unzoned, title: 'Other' }, { ...ctx, turn_id: 'zone-none' }))
    .toMatchObject({ ok: false, detail: 'time_zone is required: an IANA zone such as America/New_York.' });
  expect(await f.service.list()).toHaveLength(1);
});

it('a scheduled prompt is made once per call, keyed by its turn; no creation_id is offered (2026-12-05)', async () => {
  const f = fixture();
  const contracts = createContractStore(f.db), grants = createContractGrantEntryStore(contracts);
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: createContractDefinitionStore(contracts) });
  const deps: ChatToolHandlerDeps = {
    getContactStore: () => undefined, getCollectionRegistry: () => undefined, getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined, getRecipeStore: () => { throw new Error('unused'); },
    getExecutorConfig: () => { throw new Error('unused'); }, getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate, getPromptSchedules: () => f.service,
  };
  const tools = buildChatToolRegistryInputs(deps);
  const source = { channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 'owner', user_id: 'owner' };
  const ctx = (turn_id?: string) => ({ channel: 'internal_function_call' as const, session_id: 'owner',
    ...(turn_id !== undefined ? { turn_id } : {}), execution_source: source });
  // Only an MCP client sent one, in place of a turn; that route is gone, and the model is not offered it, nor told of
  // an MCP client anywhere in the tool.
  expect(Object.keys((TIER1_TOOL_DESCRIPTORS['schedule.run_prompt'].arg_schema as { properties: Record<string, unknown> }).properties))
    .not.toContain('creation_id');
  expect(JSON.stringify(TIER1_TOOL_DESCRIPTORS['schedule.run_prompt'])).not.toMatch(/MCP/u);
  // The same call run again (its check, its approval) makes one schedule; another turn's makes its own.
  await tools.tier1Checks['schedule.run_prompt'](once, ctx('turn-1'));
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, ctx('turn-1'))).toMatchObject({ ok: true });
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, ctx('turn-1'))).toMatchObject({ ok: true });
  expect(await f.service.list()).toHaveLength(1);
  expect(await tools.tier1Handlers['schedule.run_prompt']!(once, ctx('turn-2'))).toMatchObject({ ok: true });
  expect(await f.service.list()).toHaveLength(2);
  // And a second prompt asked for in the same turn is a schedule of its own.
  expect(await tools.tier1Handlers['schedule.run_prompt']!({ ...once, title: 'Evening summary' }, ctx('turn-2'))).toMatchObject({ ok: true });
  expect((await f.service.list()).map((made) => made.title).sort()).toEqual(['Evening summary', 'Mail summary', 'Mail summary']);
  // A call that came without its turn makes none.
  expect(await tools.tier1Handlers['schedule.run_prompt']!({ ...once, title: 'No turn' }, ctx()))
    .toMatchObject({ ok: false, detail: 'Nothing was scheduled: the call came without its conversation turn.' });
  expect(await f.service.list()).toHaveLength(3);
});

it('chat.send cannot forge scheduled provenance', async () => {
  const f = fixture(); f.store.createSession({ id: 'owner-session' });
  const input = { session_id: 'owner-session', message: 'Hello', submission_id: 'untrusted', picker_state: { current: 'self' as const },
    scheduled_prompt: { schedule_id: 'ps', occurrence_id: 'ps:1:1', revision: 1, due_at: 1, cron: 'one_shot' } };
  await handleSend({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature }, input);
  await f.settled('owner-session'); expect(f.inputs[0]?.scheduled_prompt).toBeUndefined();
  expect((await f.store.listMessages('owner-session'))[0]?.contributor).toBe('user');
});

describe('D-341 slice B3 — each run names the version of the prompt it runs', () => {
  it('stamps a run with its prompt\'s version, keyed, which an edit to the text changes and nothing else does', async () => {
    const key = new Uint8Array(32).fill(7);
    const f = fixture({ key: () => key });
    const schedule = (await f.service.create(recurring, 'b3-version'))!;
    const id = schedule.schedule_id;
    const first = (await f.service.promptVersion(id))!;
    expect(first).toEqual({ title: recurring.title, prompt_sha256: expect.stringMatching(/^[0-9a-f]{64}$/u) });
    // Keyed by the chat's key: no checkable digest of what the owner wrote travels on the run.
    expect(first.prompt_sha256).not.toBe(createHash('sha256').update(recurring.prompt).digest('hex'));
    await f.service.runNow({ schedule_id: id, expected_revision: 1, submission_id: 'b3-first-run' });
    await f.settled(schedule.session_id);
    expect(f.inputs[0]!.scheduled_prompt).toMatchObject({ schedule_id: id, prompt_sha256: first.prompt_sha256 });

    // A new title, a new time and a pause leave it as it was.
    await f.service.update({ schedule_id: id, expected_revision: 1, title: 'Work mail summary', cron_expression: '0 8 * * *' });
    await f.service.control('pause', { schedule_id: id });
    expect((await f.service.promptVersion(id))!.prompt_sha256).toBe(first.prompt_sha256);
    // A new prompt changes it.
    const paused = await f.service.get(id);
    await f.service.update({ schedule_id: id, expected_revision: paused.revision, prompt: 'Summarize urgent mail only.' });
    expect((await f.service.promptVersion(id))!.prompt_sha256).not.toBe(first.prompt_sha256);
    await f.service.control('remove', { schedule_id: id });
    expect(await f.service.promptVersion(id)).toBeNull();
  });
});

describe('skipping one recurring occurrence', () => {
  const request = (saved: PromptSchedule) => ({ schedule_id: saved.schedule_id, expected_revision: saved.revision,
    expected_skip_revision: saved.skip_state?.revision ?? 0, run_at: saved.next_run_at! });
  const undo = (saved: PromptSchedule) => ({ schedule_id: saved.schedule_id, expected_revision: saved.revision,
    expected_skip_revision: saved.skip_state!.revision, skip_id: saved.skip_state!.skipped!.skip_id });

  it('previews without writes, skips exactly one occurrence and runs the following one on its original cadence', async () => {
    const f = fixture(), saved = (await f.service.create(recurring, 'skip-one'))!, original = request(saved);
    const preview = await f.service.previewSkip(original);
    expect(preview).toEqual({ ...original, time_zone: 'UTC', following_run_at: NOW + 600000 });
    expect(await f.service.get(saved.schedule_id)).toMatchObject({ revision: 1, next_run_at: NOW + 300000, skip_state: { revision: 0 } });
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_skips').get()).toEqual({ n: 0 });
    const skipped = await f.service.changeSkip('skip_next', original);
    expect(skipped).toMatchObject({ action: 'skip_next', disposition: 'applied', expected_skip_revision: 0, skip_revision: 1,
      schedule: { enabled: true, revision: 1, next_run_at: preview.following_run_at,
        skip_state: { revision: 1, skipped: { run_at: original.run_at, following_run_at: preview.following_run_at, undo_available: true } } } });
    expect(skipped.schedule.skip_state?.next).toBeUndefined(); expect(f.inputs).toEqual([]);
    f.clock(original.run_at); await f.service.tick(); expect(f.inputs).toEqual([]);
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_occurrences').get()).toEqual({ n: 0 });
    f.clock(preview.following_run_at); await f.service.tick(); await f.settled(saved.session_id);
    expect(f.inputs).toHaveLength(1); expect(f.inputs[0]?.scheduled_prompt?.due_at).toBe(preview.following_run_at);
    expect(await f.service.get(saved.schedule_id)).toMatchObject({ enabled: true, revision: 1, next_run_at: NOW + 900000 });
  });

  it('replays exact changes and refuses old requests after skip, Undo and a later cycle returning to the same clock', async () => {
    const f = fixture(), saved = (await f.service.create(recurring, 'skip-replay'))!, first = request(saved);
    const skipped = await f.service.changeSkip('skip_next', first), restore = undo(skipped.schedule);
    expect(await f.service.changeSkip('skip_next', first)).toMatchObject({ disposition: 'replayed', skip_revision: 1 });
    await f.service.changeSkip('undo_skip', restore);
    expect(await f.service.changeSkip('undo_skip', restore)).toMatchObject({ disposition: 'replayed', skip_revision: 2 });
    await expect(f.service.changeSkip('skip_next', first)).rejects.toMatchObject({ code: 'conflict' });
    const second = await f.service.changeSkip('skip_next', request(await f.service.get(saved.schedule_id)));
    await expect(f.service.changeSkip('undo_skip', restore)).rejects.toMatchObject({ code: 'conflict' });
    await f.service.changeSkip('undo_skip', undo(second.schedule));
    await expect(f.service.changeSkip('skip_next', first)).rejects.toMatchObject({ code: 'conflict' });
    expect(await f.service.get(saved.schedule_id)).toMatchObject({ enabled: true, revision: 1, next_run_at: first.run_at, skip_state: { revision: 4 } });
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_skips').get()).toEqual({ n: 1 });
    expect(f.inputs).toEqual([]);
  });

  it('expires Undo at the original instant without rearming the skipped run, including after downtime', async () => {
    const f = fixture(), saved = (await f.service.create(recurring, 'skip-expire'))!;
    const changed = await f.service.changeSkip('skip_next', request(saved)), restore = undo(changed.schedule);
    f.clock(saved.next_run_at!);
    expect((await f.service.get(saved.schedule_id)).skip_state?.skipped?.undo_available).toBe(false);
    await expect(f.service.changeSkip('undo_skip', restore)).rejects.toMatchObject({ code: 'conflict' });
    expect((await f.service.get(saved.schedule_id)).next_run_at).toBe(changed.schedule.next_run_at);
    f.clock(NOW + 1800000); await f.service.tick(); await f.settled(saved.session_id);
    expect(f.inputs).toHaveLength(1); expect(f.inputs[0]?.scheduled_prompt?.due_at).toBe(NOW + 600000);
  });

  it.each(['queued', 'running'] as const)('leaves an existing %s run and its configuration revision intact through skip and Undo', async status => {
    let paused = status === 'queued'; const held = latch();
    const f = fixture({ isPaused: () => paused, beforeRun: () => held.promise });
    try {
      const saved = (await f.service.create(recurring, 'skip-with-' + status))!;
      const manual = await f.service.runNow({ schedule_id: saved.schedule_id, expected_revision: 1, submission_id: 'existing-run' });
      await vi.waitFor(async () => expect((await f.queue.snapshot(saved.session_id)).turns.find(t => t.turn_id === manual.turn_id)?.status).toBe(status));
      const changed = await f.service.changeSkip('skip_next', request(saved));
      await f.service.changeSkip('undo_skip', undo(changed.schedule));
      expect((await f.queue.snapshot(saved.session_id)).turns.find(t => t.turn_id === manual.turn_id)?.status).toBe(status);
      expect(await f.service.get(saved.schedule_id)).toMatchObject({ revision: 1, enabled: true, next_run_at: saved.next_run_at });
      paused = false; held.release(); await f.settled(saved.session_id); expect(f.inputs).toHaveLength(1);
    } finally { paused = false; held.release(); }
  });

  it('preserves a skip across request edits, but timing changes and pause invalidate its Undo', async () => {
    const f = fixture(), saved = (await f.service.create(recurring, 'skip-edit'))!;
    const changed = await f.service.changeSkip('skip_next', request(saved)), oldUndo = undo(changed.schedule);
    const edited = (await f.service.update({ schedule_id: saved.schedule_id, expected_revision: 1, title: 'Renamed', prompt: 'A new request' }))!;
    expect(edited).toMatchObject({ revision: 2, next_run_at: changed.schedule.next_run_at, skip_state: changed.schedule.skip_state });
    expect(await f.service.changeSkip('skip_next', request(saved))).toMatchObject({ disposition: 'replayed', schedule: { revision: 2, next_run_at: changed.schedule.next_run_at } });
    await expect(f.service.changeSkip('undo_skip', oldUndo)).rejects.toMatchObject({ code: 'conflict' });
    await f.service.changeSkip('undo_skip', undo(edited));
    const again = await f.service.changeSkip('skip_next', request(await f.service.get(saved.schedule_id)));
    const retimed = (await f.service.update({ schedule_id: saved.schedule_id, expected_revision: 2, cron_expression: '*/10 * * * *' }))!;
    expect(retimed.skip_state?.skipped).toBeUndefined(); expect(retimed.next_run_at).toBe(NOW + 600000);
    await expect(f.service.changeSkip('undo_skip', undo(again.schedule))).rejects.toMatchObject({ code: 'conflict' });
    const onceMore = await f.service.changeSkip('skip_next', request(retimed));
    const paused = (await f.service.control('pause', { schedule_id: saved.schedule_id, expected_revision: retimed.revision }))!;
    expect(paused.skip_state?.skipped).toBeUndefined(); expect(paused.next_run_at).toBeNull();
    await expect(f.service.changeSkip('undo_skip', undo(onceMore.schedule))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('keeps a concurrent skip when a request edit finishes an earlier asynchronous read', async () => {
    const held = latch(); let block = false, waiting = false;
    const f = fixture({ beforeReadPlans: async () => { if (block && !waiting) { waiting = true; await held.promise; } } });
    const saved = (await f.service.create(recurring, 'skip-race'))!;
    await f.service.runNow({ schedule_id: saved.schedule_id, expected_revision: 1, submission_id: 'history' }); await f.settled(saved.session_id);
    block = true; const updating = f.service.update({ schedule_id: saved.schedule_id, expected_revision: 1, title: 'Edited while skipping' });
    try {
      await vi.waitFor(() => expect(waiting).toBe(true));
      const skipped = await f.service.changeSkip('skip_next', request(saved)); held.release();
      expect(await updating).toMatchObject({ revision: 2, next_run_at: skipped.schedule.next_run_at, skip_state: skipped.schedule.skip_state });
    } finally { held.release(); await updating; }
  });

  it('rechecks the deadline after an asynchronous state read', async () => {
    const held = latch(); let block = false, waiting = false;
    const f = fixture({ beforeReadPlans: async () => { if (block && !waiting) { waiting = true; await held.promise; } } });
    const saved = (await f.service.create(recurring, 'skip-deadline-race'))!;
    await f.service.runNow({ schedule_id: saved.schedule_id, expected_revision: 1, submission_id: 'history' }); await f.settled(saved.session_id);
    block = true; const changing = f.service.changeSkip('skip_next', request(saved));
    try {
      await vi.waitFor(() => expect(waiting).toBe(true)); f.clock(saved.next_run_at!); held.release();
      await expect(changing).rejects.toMatchObject({ code: 'conflict' });
      expect((await f.service.get(saved.schedule_id)).next_run_at).toBe(saved.next_run_at);
      expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_skips').get()).toEqual({ n: 0 });
    } finally { held.release(); await changing.catch(() => {}); }
  });

  it('refuses an already-admitted occurrence even if its planned instant is still in the future', async () => {
    const f = fixture(), saved = (await f.service.create(recurring, 'skip-admitted'))!;
    const stored = f.db.prepare('SELECT payload FROM chat_prompt_schedules WHERE schedule_id=?').get(saved.schedule_id) as { payload: string };
    f.db.prepare('INSERT INTO chat_prompt_occurrences VALUES (?,?,?,?,?,NULL,?)').run(saved.schedule_id + ':1:' + saved.next_run_at,
      saved.schedule_id, saved.session_id, 1, saved.next_run_at, stored.payload);
    await expect(f.service.previewSkip(request(saved))).rejects.toMatchObject({ code: 'conflict' });
    await expect(f.service.changeSkip('skip_next', request(saved))).rejects.toMatchObject({ code: 'conflict' });
    expect((await f.service.get(saved.schedule_id)).next_run_at).toBe(saved.next_run_at);
  });

  it('retains skip and replay receipts through a SQLite close and reopen', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'prompt-skip-')); cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
    const file = join(folder, 'chat.sqlite'), f = fixture({ file }), saved = (await f.service.create(recurring, 'skip-restart'))!;
    const original = request(saved), skipped = await f.service.changeSkip('skip_next', original);
    f.queue.close(); f.db.close();
    const db = new Database(file); db.pragma('foreign_keys = ON'); const store = createChatStore(db), plans = createSqliteChatPlanStore(db);
    const restored = createPromptSchedules({ db, store, queue: { register() {} } as never, instanceId: signature.instance_id,
      runTurn: f.runTurn, now: () => NOW, readPlans: (session, turn) => plans.listForTurn(session, turn) });
    cleanup.push(() => db.close());
    expect(await restored.get(saved.schedule_id)).toMatchObject({ revision: 1, next_run_at: skipped.schedule.next_run_at, skip_state: skipped.schedule.skip_state });
    expect(await restored.changeSkip('skip_next', original)).toMatchObject({ disposition: 'replayed', skip_revision: 1 });
    const result = await restored.changeSkip('undo_skip', undo(skipped.schedule));
    expect(result.schedule).toMatchObject({ enabled: true, revision: 1, next_run_at: saved.next_run_at });
    await restored.control('remove', { schedule_id: saved.schedule_id });
    expect(db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_skips').get()).toEqual({ n: 0 });
  });

  it('keeps daily fixed-time skips on the existing timezone and repeated-hour policy', async () => {
    const f = fixture(); f.clock(Date.parse('2026-10-31T12:00Z'));
    const saved = (await f.service.create({ ...recurring, cron_expression: '30 1 * * *', time_zone: 'America/New_York' }, 'skip-dst'))!;
    const preview = await f.service.previewSkip(request(saved));
    expect(preview.run_at).toBe(Date.parse('2026-11-01T05:30Z')); expect(preview.following_run_at).toBe(Date.parse('2026-11-02T06:30Z'));
    const changed = await f.service.changeSkip('skip_next', request(saved));
    expect(changed.schedule.next_run_at).toBe(preview.following_run_at); expect(changed.schedule.time_zone).toBe('America/New_York');
    await f.service.changeSkip('undo_skip', undo(changed.schedule));
    expect((await f.service.get(saved.schedule_id)).next_run_at).toBe(preview.run_at);
  });

  it('requires paired RPC callers, an unlocked vault, valid targets and a user-owned recurring schedule', async () => {
    let key: Uint8Array | null = new Uint8Array(32).fill(42); const f = fixture({ key: () => key });
    const saved = (await f.service.create(recurring, 'skip-authority'))!, input = request(saved);
    const slice = makeChatHandlers({ store: f.store, orchestrator: f.orchestrator, selfSignature: signature })!;
    const handlers = slice.handlers as unknown as Record<string, (args: unknown, client: { instance_id: string | null }) => Promise<unknown>>;
    for (const action of ['skip_preview', 'skip_next', 'undo_skip'] as const) {
      const method = 'chat.schedule.' + action;
      expect(slice.methods).toContain(method); expect(CHAT_RPC_METHODS).toContain(method); expect(SERVER_RPC_METHODS).toContain(method); expect(isReservedLocalRpc(method)).toBe(true);
      await expect(handlers[method]!(input, { instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    }
    key = null; await expect(handlers['chat.schedule.skip_next']!(input, { instance_id: 'paired' })).rejects.toThrow(/locked/i); key = new Uint8Array(32).fill(42);
    for (const invalid of [{ ...input, expected_skip_revision: -1 }, { ...input, expected_revision: undefined }, { ...input, run_at: NaN }, { ...input, enabled: false }])
      await expect(f.service.changeSkip('skip_next', invalid)).rejects.toMatchObject({ code: 'bad_request' });
    const managed = (await f.service.create(recurring, 'skip-managed', false, { managed_by: 'agenda' }))!;
    expect(managed.skip_state).toBeUndefined(); await expect(f.service.changeSkip('skip_next', request(managed))).rejects.toMatchObject({ code: 'forbidden' });
    const oneOff = (await f.service.create(once, 'skip-once'))!; expect(oneOff.skip_state).toBeUndefined();
    await expect(f.service.changeSkip('skip_next', request(oneOff))).rejects.toMatchObject({ code: 'conflict' });
    expect(f.inputs).toEqual([]); expect(f.db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedule_skips').get()).toEqual({ n: 0 });
  });
});

describe('which runs went to their end', () => {
  // "Your day" and a goal both ask this: the one carries the answer, the other does not say that its automation failed.
  it('takes one that gave its answer after a call had failed, and none that waits on its owner, failed or was cut short', () => {
    const ran = (status: PromptScheduleRunOutcome['status'], reason?: PromptScheduleRunOutcome['reason']): boolean =>
      promptRanToItsEnd({ status, ...(reason === undefined ? {} : { reason }) });
    expect([ran('finished'), ran('finished', 'approval_declined'), ran('needs_attention', 'tool_failed')]).toEqual([true, true, true]);
    for (const [status, reason] of [['needs_attention', 'action_held'], ['needs_attention', 'awaiting_execution'], ['needs_attention', 'approval_expired'],
      ['needs_approval', undefined], ['running', undefined], ['failed', 'tool_failed'], ['failed', 'turn_failed'], ['interrupted', 'outcome_unknown']] as const) {
      expect([status, reason, ran(status, reason)]).toEqual([status, reason, false]);
    }
    expect([promptRanToItsEnd(null), promptRanToItsEnd(undefined)]).toEqual([false, false]);
  });

  it('is told to the chat\'s AI as finished only then; a step that failed, waits or was cut short is told as it is kept', () => {
    const told = (last_outcome: PromptSchedule['last_outcome']) => promptScheduleForChat({ last_outcome }).last_outcome;
    expect(told({ status: 'needs_attention', reason: 'tool_failed', message_id: 'answer' })).toMatchObject({ status: 'finished', message_id: 'answer', note: expect.stringContaining('failed on the way') });
    const others: Array<PromptSchedule['last_outcome']> = [null, undefined, { status: 'finished', reason: 'approval_declined' }, { status: 'needs_attention', reason: 'action_held' },
      { status: 'needs_attention', reason: 'approval_expired' }, { status: 'failed', reason: 'tool_failed', plan_id: 'step' }, { status: 'interrupted', reason: 'outcome_unknown' }];
    for (const kept of others) expect(told(kept)).toBe(kept);
  });
});
