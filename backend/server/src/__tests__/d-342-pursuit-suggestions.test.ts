/** D-342 slice 3 (§5) — the Agenda's AI suggestions read the owner's active pursuits on every run,
 *  beside the day, and no other read does. Through the real asset source and clock index, the real
 *  scheduled-prompt service (the Agenda's managed schedule) and the access the chat's tool reads
 *  through; no model runs. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURSUIT_CLASS_ID, PURSUIT_DAYS, PURSUIT_HOW_OFTEN_DAYS, PURSUIT_OFF, nextPursuitDay, parseSituationQueryInput, pursuitCadence, pursuitDayOf, pursuitDays, pursuitHowOften, pursuitMilestoneIdeas, type Asset, type AssetRule, type ExecutionSource, type InternalToolRegistry } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { buildSituationSources, PURSUIT_PART_OF_MAX, RECORDED_DAYS_MAX } from '../situations/sources.js';
import { createSituationQuery } from '../situations/query.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSituationAccess } from '../situations/access.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { agendaSuggestionsPrompt } from '../situations/agenda-suggestions.js';
import { createPursuitMilestoneReviews, milestoneDue, milestoneIdeaIn, MILESTONE_REVIEW_ANY_DAYS, MILESTONE_REVIEW_HOLD_MS, MILESTONE_REVIEW_PURSUIT_DAYS } from '../situations/pursuit-milestones.js';
import { createPursuitStepOffers, lineNamesPursuit, STEP_OFFER_HOLD_MS, STEPS_A_MORNING, stepNamedIn } from '../situations/pursuit-steps.js';
import { pursuitSchedule } from '../situations/pursuit-schedule.js';
import { pursuitPausedUntil } from '../situations/pursuit-pause.js';
import { createYoursService } from '../situations/yours-service.js';
import { situationModelProjection } from '../situations/model-projection.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { piiEgress } from '@recued/gateway';
import { createClosingRecords } from '../situations/closing-records.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { situationItemForModel } from '../situations/model-projection.js';
import { validateRetainablePromptPart } from '../chat-pii-source.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createPiiEgressPlanForSession, wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';

// Monday 19 October 2026, 06:00 UTC; "tomorrow" is the 20th.
const NOW = Date.parse('2026-10-19T06:00:00Z');
const TOMORROW = '2026-10-20';
/** Every part of the fixture reads this clock; a test that crosses a day moves it. */
const clock = { at: NOW };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { clock.at = NOW; for (const close of cleanups.splice(0).reverse()) await close(); });

const ownerChat: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' };
const runOf = (schedule_id: string): ExecutionSource => ({ channel: 'schedule', actor: 'system', schedule_id, cron: '0 7 * * *',
  prompt_schedule: { schedule_id, occurrence_id: 'occurrence-1', revision: 1, due_at: NOW, cron: '0 7 * * *' },
  chat_session_id: 'suggestions-session', turn_id: 'turn-1' } as ExecutionSource);
const renew: AssetRule = { id: 'renew', title: 'Renew', enabled: true, muted: false, pinned: false, consequence: 'routine',
  expiry_policy: 'strict_expire', when: { kind: 'expiry', field: 'renews_on' }, reaction: { notify: true, occurrence: 'action', emit: false },
  schedule: { before: [], on_day: true } };

/** `zone`: the owner's time zone (2026-11-30: a step's days are counted on it). */
const fixture = async (zone = 'UTC') => {
  const db = new Database(':memory:'); db.pragma('foreign_keys=ON'); ensureWorkEntitySchema(db); ensureChatSchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => clock.at });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, now: () => clock.at, timeZone: () => zone });
  const sources = buildSituationSources({ db, work, reminders: createReminderStore(db), calendars: () => [], now: () => clock.at, timeZone: () => zone });
  const query = createSituationQuery({ now: () => clock.at, sources, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
  // The chat's scheduled prompts, as D-338's test builds them: the Agenda's managed schedule is real.
  const chat = createChatStore(db); const plans = createSqliteChatPlanStore(db);
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const runTurn = async (input: { queue_turn_id?: string }) => ({ turn_id: input.queue_turn_id! });
  const base = createChatOrchestrator({ chatStore: chat, registry, selfSignature: { server_kind: 'recued', version: '1', instance_id: 'd342' } });
  const queue = withQueuedChatTurns({ ...base, runTurn }, { db, store: chat, pollMs: 10 }).turnQueue!;
  const schedules = createPromptSchedules({ db, store: chat, instanceId: 'd342', now: () => clock.at, runTurn, queue,
    readPlans: (session, turn) => plans.listForTurn(session, turn) });
  const send = vi.fn(async (_message: import('../notification-handler.js').NotificationSendArgs) => ({ delivered_to: ['in_app'] }));
  const scheduled = createScheduledSituations({ db, work, store: createSituationStore(db), query, timeZone: () => zone, isVaultUnlocked: () => true,
    now: () => clock.at, isQuiet: () => false, quietEnd: () => null, send, mailHealth: () => [], summarize: () => Promise.resolve(undefined), prepNotesReady: () => false,
    overview: async () => ({ proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }), promptSchedules: () => schedules });
  // As the composition root wires it (`compose-execution-context.ts`).
  const access = createSituationAccess({ contracts: createContractStore(db), query, now: () => clock.at, isVaultUnlocked: () => true,
    isPrivate: item => scheduled.isPrivateItem(item), readsPursuits: source => scheduled.readsPursuits(source) });
  scheduled.bindAccess(access);
  cleanups.push(async () => { await scheduled.stop(); queue.close(); db.close(); });
  const asset = (name: string, patch: Partial<Asset>) => work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
    name, ...patch } as never, NOW - 86_400_000);
  // A thing due tomorrow, by its clock, and three pursuits: open, private (the owner's choice) and ended.
  const insurance = asset('Car insurance', { dates: { renews_on: TOMORROW }, rules: [renew] }); await occurrences.reconcileAsset(insurance.id);
  // The open one has no private setting, as its type makes it (ruling 9).
  const run = asset('Run a 10k', { class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-03-01' },
    attributes: { horizon: 'by spring 2027', where_i_am: 'Up to 6 km without stopping' }, readings: { progress: { value: 6, unit: 'km', as_of: NOW - 1000, evidence: [] } } });
  const spanish = asset('Learn Spanish', { class_id: PURSUIT_CLASS_ID, settings: { sensitive: true }, attributes: { where_i_am: 'Finished unit 4' } });
  const novel = asset('Write a novel', { class_id: PURSUIT_CLASS_ID, settings: { sensitive: true }, status: 'retired', attributes: { ended_as: 'let_go' } });
  // Indexed as a write on the server indexes them: an asset its clock index has not evaluated is
  // read by every window, which would find a pursuit with no help from the pursuits' own seed.
  for (const id of [run.id, spanish.id, novel.id]) await occurrences.reconcileAsset(id);
  // The owner turns the suggestions on: the Agenda makes its managed schedule.
  scheduled.setAgenda({ enabled: true, time: '07:00', day: 'tomorrow', suggestions: true }); await scheduled.syncAgendaSuggestions();
  const [managed] = (await schedules.list(undefined, { managed: true })).filter(row => row.managed_by === 'agenda');
  const read = async (source: ExecutionSource) => (await access.read({ time: TOMORROW }, source, undefined, 'UTC')).clusters.flatMap(cluster => cluster.items);
  return { db, work, scheduled, access, schedules, managed: managed!, send, insurance, run, spanish, novel, read, query, dispatchers, occurrences };
};

/** 2026-12-12 (D-342 §68) — the read lists the pursuits only on a morning that offers one a step or a milestone idea. A
 *  morning that offers the 10k a step: taken a minute before the read, as the run that reads takes it, and held for that
 *  run (`STEP_OFFER_HOLD_MS`). Daily here, so that a test can take one on each of two mornings. */
const offerTheRun = (f: Awaited<ReturnType<typeof fixture>>): void => {
  expect(createPursuitStepOffers(f.db).takeUpTo([{ id: f.run.id, every_days: 1 }], clock.at - 60_000, 'UTC', 1)).toEqual([f.run.id]);
};
/** 2026-12-12 (D-342 §68) — and a pursuit due that morning, for a test whose own pursuit is offered none (Off, or paused):
 *  never done, and monthly, so it is not due again within the test. */
const guitarDue = async (f: Awaited<ReturnType<typeof fixture>>): Promise<void> => {
  const guitar = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn guitar',
    class_id: PURSUIT_CLASS_ID, settings: { how_often: 'monthly' } } as never, NOW - 86_400_000);
  await f.occurrences.reconcileAsset(guitar.id);
};

describe('D-342 §5 — the suggestions read the owner’s pursuits beside the day', () => {
  it('lists each active pursuit, with its own fields, beside the day’s items; never an ended one, and never as due', async () => {
    const f = await fixture();
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    const items = await f.read(runOf(f.managed.schedule_id));
    expect(items.find(item => item.ref.id === f.insurance.id)).toMatchObject({ kind: 'asset_rule', reasons: expect.arrayContaining(['due']) });
    const pursuits = items.filter(item => item.kind === 'pursuit');
    expect(pursuits.map(item => item.what.value).sort()).toEqual(['Learn Spanish', 'Run a 10k']);
    const run = pursuits.find(item => item.ref.id === f.run.id)!;
    expect(run).toMatchObject({ ref: { collection: 'asset', id: f.run.id }, reasons: ['pursuing'],
      details: { class_id: 'pursuit', dates: { target_on: '2027-03-01' }, readings: { progress: { value: 6, unit: 'km' } },
        attributes: { horizon: 'by spring 2027', where_i_am: 'Up to 6 km without stopping' } } });
    expect(items.some(item => item.ref.id === f.novel.id)).toBe(false);
  });
  it('lists none on a morning that offers no pursuit a step or a milestone idea, and all of them on one that does (D-342 §68)', async () => {
    // 2026-12-12 (the owner, asked with the numbers: "Replay: list no pursuits") — listed on such a morning, an unmarked
    //   pursuit drew a step whatever the request said: Season N's Thursday and Friday gave the piano one.
    const f = await fixture();
    // Monday the 19th: the 10k was done this morning and Spanish is private, so the morning offers neither anything.
    const none = await f.read(runOf(f.managed.schedule_id));
    expect(none.some(item => item.ref.id === f.insurance.id)).toBe(true);
    expect(none.filter(item => item.kind === 'pursuit')).toEqual([]);
    // One that offers the 10k a step lists them all, the private one too.
    offerTheRun(f);
    expect((await f.read(runOf(f.managed.schedule_id))).filter(item => item.kind === 'pursuit').map(item => item.what.value).sort())
      .toEqual(['Learn Spanish', 'Run a 10k']);
    // And one that offers a milestone idea alone: a pursuit a week old, whose How often is Off.
    const g = await fixture();
    const lawyer = g.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Become a lawyer',
      class_id: PURSUIT_CLASS_ID, settings: { how_often: 'off' } } as never, NOW - 8 * 86_400_000);
    await g.occurrences.reconcileAsset(lawyer.id);
    const ideas = await g.read(runOf(g.managed.schedule_id));
    expect(ideas.filter(item => item.suggest_step !== undefined)).toEqual([]);
    expect(ideas.find(item => item.ref.id === lawyer.id)?.review_milestone).toBe(true);
    expect(ideas.filter(item => item.kind === 'pursuit').map(item => item.what.value).sort()).toEqual(['Become a lawyer', 'Learn Spanish', 'Run a 10k']);
  });
  it('marks a private pursuit private in the copy the model reads, as the Agenda keeps it', async () => {
    const f = await fixture();
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    const result = await f.access.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC');
    const model = situationModelProjection(result, undefined, { isPrivate: f.access.isPrivate }).clusters.flatMap(cluster => cluster.items);
    expect(model.find(item => item.ref.id === f.spanish.id)).toMatchObject({ kind: 'pursuit', private: true });
    expect(model.find(item => item.ref.id === f.run.id)).not.toHaveProperty('private');
  });
  it('asks the model for a step on a pursuit where the day has room, and to leave out a private one', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'tomorrow', frequency: 'daily', weekday: 1, suggestions: true } as never);
    // 2026-12-12 (D-342 §68) — the pursuits only when one of them is due a step or a milestone idea, as the read lists them.
    expect(prompt).toContain('which lists the same items my agenda does, and beside them what I am working toward (kind pursuit) when one of '
      + 'those is due a step or a milestone idea: give it tomorrow as a date.');
    expect(prompt).toContain('and, where the day has room, a step that fits it on each pursuit marked suggest_step, if one is, from where I am with it');
    expect(prompt).toContain('Leave out a pursuit marked private. Leave out any other item marked private unless a suggestion involves it');
    // D-343 (2026-11-15) — a time for what has none, in a free stretch of the day.
    expect(prompt).toContain('Where an item has no time, or for a step on a pursuit, propose one: a time in a free stretch of tomorrow');
    expect(prompt).toContain('Give each its own time: two in one gap only if both fit in it, one after the other.');
    expect(prompt).toContain('Never tell me a day is unknown or unrecorded.');
    expect(prompt).toContain('Name a gap by when the item before it ends ("free from 19:30, after the team review"), not when it starts.');
    expect(prompt).toContain('not one already past and not over a timed item');
    // Run ahead of the stream, a time must not come before the message does.
    expect(agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true, head_start: true } as never))
      .toContain('not before this reaches me (allow 15 minutes from now) and not over a timed item');
  });
});

describe('D-342 §5 — no other read lists pursuits', () => {
  it('leaves them out of the owner’s chat, another schedule’s run, and a run once the suggestions’ schedule is gone', async () => {
    const f = await fixture();
    for (const source of [ownerChat, runOf('another-schedule')]) {
      const items = await f.read(source);
      expect(items.some(item => item.ref.id === f.insurance.id)).toBe(true);
      expect(items.filter(item => item.kind === 'pursuit' || item.ref.id === f.run.id || item.ref.id === f.spanish.id)).toEqual([]);
    }
    f.db.prepare('DELETE FROM chat_prompt_schedules WHERE schedule_id=?').run(f.managed.schedule_id);
    expect((await f.read(runOf(f.managed.schedule_id))).some(item => item.kind === 'pursuit')).toBe(false);
  });
  it('leaves them out of Today and the Agenda', async () => {
    const f = await fixture();
    const today = (await f.scheduled.today({ now: NOW, before: NOW + 7 * 86_400_000 })).situations.clusters.flatMap(cluster => cluster.items);
    expect(today.some(item => item.ref.id === f.insurance.id)).toBe(true);
    expect(today.some(item => item.kind === 'pursuit' || item.ref.id === f.run.id)).toBe(false);
    await f.scheduled.sendAgendaNow();
    const sent = f.send.mock.calls.map(([message]) => `${message.title}\n${message.text}`).join('\n');
    expect(sent).toContain('Car insurance');
    expect(sent).not.toMatch(/10k|Spanish|novel/u);
  });
  it('never lets a model ask for them: the tool’s input refuses the flag', async () => {
    const f = await fixture();
    expect(() => parseSituationQueryInput({ time: TOMORROW, include_pursuits: true })).toThrow('Invalid situation query');
    await expect(f.access.read({ time: TOMORROW, include_pursuits: true }, ownerChat)).rejects.toThrow('Invalid situation query');
  });
});

describe('D-343 slice 5 (§5) — the suggestions read the days the owner recorded each pursuit this week', () => {
  /** The owner's closing records, as `episode.record` writes them once approved. */
  const recordsOf = (f: Awaited<ReturnType<typeof fixture>>) => {
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const closing = createClosingRecords({ db: f.db, history, work: f.work, calendars: () => [], timeZone: () => 'UTC', now: () => clock.at });
    const record = (pursuit: Asset, day: string, outcome: 'done' | 'skipped') => closing.record({ day,
      records: [{ title: outcome === 'done' ? `Worked on ${pursuit.name}` : `Skipped ${pursuit.name}`, outcome, item: closing.item({ collection: 'asset', id: pursuit.id })! }] })[0]!;
    return { history, record };
  };

  // 2026-12-06 (D-342 §36) — past the week: the latest ten days recorded, whatever their age (a weekly rhythm showed one).
  it('lists the latest days done and skipped, newest first, whatever their age, and leaves out one the owner hid', async () => {
    const f = await fixture(); const { history, record } = recordsOf(f);
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    // Monday 19 October: the week is Tuesday 13 to Monday 19.
    record(f.run, '2026-10-18', 'done'); record(f.run, '2026-10-17', 'done'); record(f.run, '2026-10-15', 'skipped');
    record(f.run, '2026-10-12', 'done');
    const hidden = record(f.run, '2026-10-14', 'done'); history.suppressEpisode(hidden.id, NOW);
    // A day with a record of each is a day it was done (the owner's own Record episode beside the chat's).
    record(f.run, '2026-10-16', 'skipped');
    history.saveEpisode({ title: 'Ran after all', when: { from: Date.parse('2026-10-16T18:00:00Z'), to: Date.parse('2026-10-16T19:00:00Z') }, people: [],
      subjects: [{ collection: 'asset', id: f.run.id }], evidence: [], basis: 'declared', sensitive: [], storage_reason: 'owner_record' }, NOW);
    const items = await f.read(runOf(f.managed.schedule_id));
    // Each day carries what was recorded in the owner's words; a day with a record of each, the done one's.
    expect(items.find(item => item.ref.id === f.run.id)!.recorded).toEqual({
      done: ['Sun 2026-10-18: Worked on Run a 10k', 'Sat 2026-10-17: Worked on Run a 10k', 'Fri 2026-10-16: Ran after all',
        'Mon 2026-10-12: Worked on Run a 10k'],
      skipped: ['Thu 2026-10-15: Skipped Run a 10k'] });
    // Never recorded this week: nothing, for a day not recorded is unknown, not missed.
    expect(items.find(item => item.ref.id === f.spanish.id)).not.toHaveProperty('recorded');
  });

  // 2026-11-30 (the season drive) — "after yesterday's 12 km long run" when the owner had recorded an
  // easy 6 km: the date alone let the model take Where I am for what was done.
  it('carries each day\'s words: the newest three records of a done day, tidied and cut, and not a skipped one beside them', async () => {
    const f = await fixture(); const { history } = recordsOf(f);
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    const save = (title: string, hour: number, outcome?: 'skipped') => history.saveEpisode({ title,
      when: { from: Date.parse(`2026-10-18T${String(hour).padStart(2, '0')}:00:00Z`), to: Date.parse(`2026-10-18T${String(hour).padStart(2, '0')}:30:00Z`) },
      people: [], subjects: [{ collection: 'asset', id: f.run.id }], evidence: [], basis: 'declared', sensitive: [], storage_reason: 'owner_record',
      ...(outcome ? { outcome } : {}) }, NOW);
    save('Easy 6 km run before work', 7); save('Strides   after\nwork', 18); save('x'.repeat(120), 19); save('A fourth one', 20);
    save('Skipped the stretching', 21, 'skipped');
    const items = await f.read(runOf(f.managed.schedule_id));
    expect(items.find(item => item.ref.id === f.run.id)!.recorded).toEqual({
      done: [`Sun 2026-10-18: A fourth one; ${'x'.repeat(79)}…; Strides after work`], skipped: [] });
  });

  it('reaches the model as written, through the tool and the privacy egress, and in the lookup\'s closed copy', async () => {
    const f = await fixture(); const { record } = recordsOf(f);
    // 2026-12-12 (D-342 §68) — a morning that offers guitar a step: the read lists the pursuits only on one that offers a step.
    //   The 10k unmarked, as the chat's closed copy takes a pursuit (no `suggest_step`: no lookup of the owner's lists them).
    await guitarDue(f);
    record(f.run, '2026-10-18', 'done'); record(f.run, '2026-10-15', 'skipped');
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'suggestions-session', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('"recorded":{"done":["Sun 2026-10-18: Worked on Run a 10k"],"skipped":["Thu 2026-10-15: Skipped Run a 10k"]}');
    // The chat's lookup takes a situation item only in its closed shape: a field it does not name
    // turns the whole item away.
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id)!;
    expect(() => validateRetainablePromptPart({ role: 'entity', source: 'situations', entity: 'situation_item',
      payload: [situationItemForModel(item)], render: () => '' } as never)).not.toThrow();
  });

  it('asks for a step from the days recorded, and says a day not listed is unknown', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'tomorrow', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('a step that fits it on each pursuit marked suggest_step, if one is, from where I am with it and what I recorded of '
      + 'it (recorded: the latest days I did or skipped it, in my words, with my reason when I gave one and the tasks for it I finished; '
      + 'said_no, what I turned down this past year and why; no_answer, the step you last gave it that nothing came of; a day it does not '
      + 'list is unknown, not one I missed), saying in a few words why it is due '
      + 'today from its suggest_step: how long since I last did it (its days_since), or, with none, that it is a good day to start (for example '
      + '"- Piano practice at 11:00: 8 days since your last session, and you are free from 10:30"). ');
    // 2026-12-05 (the owner: "go ahead add and after item 5") — up to two marked, each at its own time in its own free part.
    // 2026-12-12 (D-342 §57) — with no order: which of them fits the day, or none, is the model's.
    expect(prompt).toContain('Two marked: each its own line at its own time, in a different free part of the day, never at the same time as '
      + 'each other or as an item; when the day has room for only one, give only the one that fits it best. No step on any '
      + 'other pursuit, however much room the day has, and no line inviting me to fit one in: I chose how often each one comes up, and only '
      + 'the marked ones are due.');
    expect(prompt).not.toMatch(/\border [12]\b|has order/);
  });
});

describe('D-343 — the loop across days: a day closed in the chat is what the next morning\'s suggestions read', () => {
  it('records Monday through the chat\'s own approved episode.record, and Tuesday\'s suggestions read it as done', async () => {
    const f = await fixture();
    // Monday 19 October, 21:00 UTC: the owner closes the day in the chat.
    clock.at = Date.parse('2026-10-19T21:00:00Z');
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const closing = createClosingRecords({ db: f.db, history, work: f.work, calendars: () => [], timeZone: () => 'UTC', now: () => clock.at });
    const handlers = buildChatTier1Handlers({ getClosingRecords: () => closing, now: () => clock.at,
      getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOwnerGoverned: () => true, isOpGranted: () => true }) } as unknown as ChatToolHandlerDeps);
    const approved = { channel: 'internal_function_call', session_id: 'close-1', execution_source: ownerChat, owner_approved: true } as never;
    const readWednesday = async () => (await f.access.read({ time: '2026-10-21' }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items);
    // Before the close, nothing is recorded for the run this week (on a morning that offers it a step, D-342 §68).
    offerTheRun(f);
    expect((await readWednesday()).find(item => item.ref.id === f.run.id)).not.toHaveProperty('recorded');
    const result = await handlers['episode.record']!({ day: '2026-10-19', time_zone: 'UTC', records: [
      { title: 'Ran 5 km', outcome: 'done', item: { collection: 'asset', id: f.run.id } },
      { title: 'No Spanish today', outcome: 'skipped', item: { collection: 'asset', id: f.spanish.id } },
    ] }, approved);
    expect(result).toMatchObject({ ok: true, result: { recorded: 2, day: '2026-10-19' } });
    // Tuesday 20 October, 06:00 UTC: the suggestions' run reads Wednesday, and the week behind it.
    clock.at = Date.parse('2026-10-20T06:00:00Z');
    offerTheRun(f);
    const items = await readWednesday();
    expect(items.find(item => item.ref.id === f.run.id)!.recorded).toEqual({ done: ['Mon 2026-10-19: Ran 5 km'], skipped: [] });
    expect(items.find(item => item.ref.id === f.spanish.id)!.recorded).toEqual({ done: [], skipped: ['Mon 2026-10-19: No Spanish today'] });
    // The ended pursuit stays out, record or none.
    expect(items.some(item => item.ref.id === f.novel.id)).toBe(false);
  });
});

describe('2026-11-30 — the suggestions read how far a pursuit has come, and are offered a milestone rarely', () => {
  // The owner: "100 lessons in two years would be nice", and of a milestone: "good to have but the problem is I am
  // afraid it will keep repeating or happen too frequently", then: "for piano, or long term ones, once a season or even
  // a year at most makes more sense, for shorter goals, usually the dont have milestones or user will shedule on their
  // own". The suggestions' run opens fresh every morning, so the host decides which pursuit, if any, may get one.
  const DAY = 86_400_000;
  /** Two years of piano lessons: 1 lesson on file then, 100 three days ago. */
  const piano = (f: Awaited<ReturnType<typeof fixture>>) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn piano', class_id: PURSUIT_CLASS_ID,
      attributes: { why: 'To play for my family', where_i_am: 'Grade 2 pieces' },
      readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - 730 * DAY, evidence: [] } } } as never, NOW - 730 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 100, unit: 'lessons', as_of: NOW - 3 * DAY, evidence: [] } } } as never, NOW - 3 * DAY);
  };
  /** Half a year of painting, with no target date: a second long-term pursuit. */
  const painting = (f: Awaited<ReturnType<typeof fixture>>) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn to paint', class_id: PURSUIT_CLASS_ID,
      readings: { progress: { value: 3, unit: 'paintings', as_of: NOW - 200 * DAY, evidence: [] } } } as never, NOW - 200 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 12, unit: 'paintings', as_of: NOW - 5 * DAY, evidence: [] } } } as never, NOW - 5 * DAY);
  };
  const marked = (items: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['read']>>) =>
    items.filter(item => item.review_milestone === true).map(item => item.what.value);

  it('carries a pursuit\'s first progress on file beside the progress now, and none with only one on file', async () => {
    const f = await fixture();
    const learn = piano(f);
    const items = await f.read(runOf(f.managed.schedule_id));
    expect(items.find(item => item.ref.id === learn.id)).toMatchObject({ kind: 'pursuit',
      details: { readings: { progress: { value: 100, unit: 'lessons' } } }, progress_since: { value: 1, unit: 'lessons', on: '2024-10-19' } });
    expect(items.find(item => item.ref.id === f.run.id)).not.toHaveProperty('progress_since');
    // Entered again unchanged, a progress has a history but has not moved: none.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 6, unit: 'km', as_of: NOW - 500, evidence: [] } } } as never, NOW - 500);
    expect((await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === f.run.id)).not.toHaveProperty('progress_since');
  });

  // 2026-12-06 (D-342 §40) — a season apart, whether or not it moved: a stuck pursuit's one idea and silence after was the gap.
  it('offers one long-term pursuit at a time: held through the run, one a month, each a season apart, moved or not', async () => {
    const f = await fixture();
    const learn = piano(f); painting(f);
    const read = async () => marked(await f.read(runOf(f.managed.schedule_id)));
    const progress = (value: number) => f.work.writeAsset({ id: learn.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value, unit: 'lessons', as_of: clock.at - 1000, evidence: [] } } } as never, clock.at - 1000);
    const on = (days: number) => { clock.at = NOW + days * DAY; };
    // The 10k is due within a year and Spanish is private: of the two long ones, the one followed longest.
    expect(await read()).toEqual(['Learn piano']);
    // A second read of the same run marks the same one.
    clock.at = NOW + 10 * 60_000;
    expect(await read()).toEqual(['Learn piano']);
    // The next morning, and up to a month on: one a month at most.
    on(1); expect(await read()).toEqual([]);
    on(MILESTONE_REVIEW_ANY_DAYS - 1); expect(await read()).toEqual([]);
    // A month on: the painting, never offered.
    on(MILESTONE_REVIEW_ANY_DAYS + 1); expect(await read()).toEqual(['Learn to paint']);
    // The piano moves, but a month later it is still under a season since it was offered: none.
    on(MILESTONE_REVIEW_ANY_DAYS + 2); progress(105);
    on(2 * MILESTONE_REVIEW_ANY_DAYS + 2); expect(await read()).toEqual([]);
    // A season after it was offered, and moved since: the piano again.
    on(MILESTONE_REVIEW_PURSUIT_DAYS + 1); expect(await read()).toEqual(['Learn piano']);
    // A season after each, moved or not: the one offered longest ago, the painting.
    on(2 * MILESTONE_REVIEW_PURSUIT_DAYS + 2); expect(await read()).toEqual(['Learn to paint']);
  });

  it('offers it again a season on, whether the owner did it or not, and its progress still at 100 (2026-12-06, D-342 §40)', async () => {
    // Progress moves only when the owner gives a number (D-342 rulings 3 and 12): one who records sessions ("did my piano
    // practice") and never restates it had the piano's one idea, and none after.
    const f = await fixture();
    const learn = piano(f);
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const session = (outcome: 'done' | 'skipped') => {
      const ref = { collection: 'asset', id: learn.id };
      history.saveEpisode({ title: 'Piano practice', when: { from: clock.at - 3_600_000, to: clock.at - 1_800_000 }, people: [], subjects: [ref],
        evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome } as never, clock.at);
    };
    const read = async () => marked(await f.read(runOf(f.managed.schedule_id)));
    const on = (days: number) => { clock.at = NOW + days * DAY; };
    expect(await read()).toEqual(['Learn piano']);
    // Under a season on, a session done or not: none.
    session('done'); on(MILESTONE_REVIEW_PURSUIT_DAYS - 1); expect(await read()).toEqual([]);
    // A season on, with a skip since and nothing moved: again (was: none until it moved, 2026-12-01).
    session('skipped'); on(MILESTONE_REVIEW_PURSUIT_DAYS + 1); expect(await read()).toEqual(['Learn piano']);
    expect(f.work.readAsset(learn.id)!.readings.progress?.value).toBe(100);
  });

  // 2026-12-02 (the year time-lapse) — the piano had "Look into a Grade 2 piano exam" at all four of its reviews, a season
  //   apart: the run keeps nothing it said.
  it('gives a pursuit\'s next review the idea its last review gave, kept from the suggestions that run sent (2026-12-02)', async () => {
    const f = await fixture();
    const learn = piano(f);
    const reviews = createPursuitMilestoneReviews(f.db);
    const read = async () => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === learn.id)?.review_milestone;
    // Never given one: the mark says only that it is offered.
    expect(await read()).toBe(true);
    const text = '- Spanish lesson at 12:00: 7 days since your last lesson\n- Look into a Grade 2 piano exam at 16:30: you are free from 16:00, '
      + 'after the strength session\n- Pack your gym bag';
    const name = (id: string) => f.work.readAsset(id)?.name;
    // Only the run that took the review keeps what it said: a run before it, nothing.
    expect(reviews.said(text, name, NOW - 3 * 3_600_000, NOW - 2 * 3_600_000)).toBeUndefined();
    expect(reviews.said(text, name, NOW - 60_000, NOW + MILESTONE_REVIEW_HOLD_MS)).toEqual({ id: learn.id, idea: 'Look into a Grade 2 piano exam' });
    // A season on, its progress moved: the next review carries the idea and the day it was given.
    clock.at = NOW + (MILESTONE_REVIEW_PURSUIT_DAYS + 1) * DAY;
    f.work.writeAsset({ id: learn.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 110, unit: 'lessons', as_of: clock.at - 1000, evidence: [] } } } as never, clock.at - 1000);
    expect(await read()).toEqual({ last_idea: 'Look into a Grade 2 piano exam', last_on: '2026-10-19' });
  });

  it('sends the last idea to the model as kept, through the tool and the privacy egress (2026-12-02)', async () => {
    const f = await fixture();
    const learn = piano(f);
    const reviews = createPursuitMilestoneReviews(f.db);
    await f.read(runOf(f.managed.schedule_id));
    reviews.said('- Consider looking into a Grade 2 piano exam or a small Christmas performance — 100 lessons in',
      (id) => f.work.readAsset(id)?.name, NOW - 60_000, NOW + MILESTONE_REVIEW_HOLD_MS);
    clock.at = NOW + (MILESTONE_REVIEW_PURSUIT_DAYS + 1) * DAY;
    f.work.writeAsset({ id: learn.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 110, unit: 'lessons', as_of: clock.at - 1000, evidence: [] } } } as never, clock.at - 1000);
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'suggestions-session', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('"review_milestone":{"last_idea":"Look into a Grade 2 piano exam or a small Christmas performance","last_on":"2026-10-19"}');
  });

  it('finds the idea in the line that suggests looking into something and names the pursuit, cut before its time and reasons (2026-12-02)', () => {
    // The year's ideas, as the suggestions gave them.
    const year: Array<[string, string, string]> = [
      ['- Look into a Grade 2 piano exam or scheduling your Christmas family performance — you are at Grade 2 pieces, 100 lessons over two years',
        'Learn piano', 'Look into a Grade 2 piano exam or scheduling your Christmas family performance'],
      ['- Look into booking a graded Spanish test for late spring, as you approach the end of Unit 6.', 'Learn Spanish',
        'Look into booking a graded Spanish test for late spring'],
      ['- Look into a Spanish placement test or next-level class by September: you have completed 9 units since December, and are on Unit 10',
        'Learn Spanish', 'Look into a Spanish placement test or next-level class by September'],
      ['- Look into a Grade 2 piano exam at 16:30: you are free from 16:00, after the strength session, as you are on Grade 2 pieces',
        'Learn piano', 'Look into a Grade 2 piano exam'],
      ['- Look into a Spanish milestone (graded test or next level) at 14:00: you are at Unit 29 with steady progress since December',
        'Learn Spanish', 'Look into a Spanish milestone (graded test or next level)'],
    ];
    // Live, a 19-week run on this build: the phrase "looking into", and the idea after the pursuit's name and a dash.
    year.push(['- Consider looking into a Grade 2 piano exam or a small Christmas performance — 100 lessons in, you are ready for the next step',
      'Learn piano', 'Look into a Grade 2 piano exam or a small Christmas performance'],
    ['- Piano: 100 lessons in since December 2024, and you are into Grade 2 pieces — look into booking a Grade 2 exam for late summer',
      'Learn piano', 'Look into booking a Grade 2 exam for late summer']);
    // 2026-12-06 (D-342 §41) — the line the request now asks for, as replayed: the milestone and its day are kept, its time
    //   and why are not.
    year.push(['- Learn piano: look into performing a Grade 2 piece for your family by 24 December, at 10:00: you have reached 100 lessons, and Christmas is 18 days away',
      'Learn piano', 'Look into performing a Grade 2 piece for your family by 24 December']);
    for (const [line, name, idea] of year) expect(milestoneIdeaIn(`- Pack your gym bag\n${line}\n- Allow travel time`, name), line).toBe(idea);
    // Another pursuit's idea is not this one's; when one line alone suggests something to look into, it is.
    expect(milestoneIdeaIn('- Look into a Grade 2 piano exam\n- Look into a Spanish placement test', 'Learn to paint')).toBeUndefined();
    expect(milestoneIdeaIn('- Look into the spring recital at the music school', 'Learn piano')).toBe('Look into the spring recital at the music school');
    expect(milestoneIdeaIn('- Pack your gym bag\n- Piano practice at 18:00', 'Learn piano')).toBeUndefined();
    // 2026-12-12 — every line that gives an idea says "into", so a pursuit with "into" in its name is named by none of
    //   them for it: Get back into climbing's idea is in the line about climbing, not the dentist's that comes first.
    expect(milestoneIdeaIn('- Look into booking the dentist at 16:00, before the holidays\n- Get back into climbing: look into an '
      + 'outdoor trip in May, at 18:00', 'Get back into climbing')).toBe('Look into an outdoor trip in May');
  });

  it('waits a week after a pursuit is made, then a season after its last review, never for a move (2026-12-06, D-342 §40)', () => {
    const last = { reviewed_at: NOW, signature: 'a' };
    const candidate = (patch: Record<string, unknown> = {}) => ({ id: 'piano', signature: 'a', since: NOW - 400 * DAY, ...patch });
    expect(milestoneDue(candidate(), last, NOW)).toEqual({ at: NOW + MILESTONE_REVIEW_PURSUIT_DAYS * DAY, once_moved: false });
    expect(milestoneDue(candidate({ signature: 'b', last_done: NOW + 1 }), last, NOW)).toEqual({ at: NOW + MILESTONE_REVIEW_PURSUIT_DAYS * DAY, once_moved: false });
    // Made two days ago and never offered: a week after it was made. With nothing to judge from (no progress, no Where I am)
    // it is offered too: the teen who has not started is the one a first idea is for.
    expect(milestoneDue(candidate({ since: NOW - 2 * DAY, signature: '' }), undefined, undefined)).toEqual({ at: NOW + 5 * DAY, once_moved: false });
  });

  it('marks none in any other read: the owner\'s chat, or Today', async () => {
    const f = await fixture();
    piano(f);
    expect(marked(await f.read(ownerChat))).toEqual([]);
    // The owner's chat read none, so the suggestions' run still gets its review.
    expect(marked(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Learn piano']);
  });

  it('chooses the pursuit offered longest ago, never offered first and the longest followed among them, lets go one no longer read, and never offers a short one', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const reviews = createPursuitMilestoneReviews(db);
    const candidates = [{ id: 'new', signature: 'a', since: NOW - 100 * DAY }, { id: 'old', signature: 'b', since: NOW - 400 * DAY }];
    expect(reviews.take(candidates, NOW)).toBe('old');
    // Held for the run; but not for one the read no longer has.
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_HOLD_MS - 1)).toBe('old');
    expect(reviews.take([candidates[0]!], NOW + 1)).toBeUndefined();
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_HOLD_MS)).toBeUndefined();
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_ANY_DAYS * DAY)).toBe('new');
    // Under a week old, or due within a year, never, even alone; due two years out, it is long-term.
    const freshDb = new Database(':memory:'); cleanups.push(() => { freshDb.close(); });
    const fresh = createPursuitMilestoneReviews(freshDb);
    expect(fresh.take([{ id: 'fresh', signature: 'a', since: NOW - 6 * DAY }], NOW)).toBeUndefined();
    const weekDb = new Database(':memory:'); cleanups.push(() => { weekDb.close(); });
    expect(createPursuitMilestoneReviews(weekDb).take([{ id: 'fresh', signature: '', since: NOW - 7 * DAY }], NOW)).toBe('fresh');
    expect(fresh.take([{ id: 'race', signature: 'a', since: NOW - 400 * DAY, target_at: NOW + 200 * DAY }], NOW)).toBeUndefined();
    expect(fresh.take([{ id: 'grade8', signature: 'a', since: NOW - 400 * DAY, target_at: NOW + 730 * DAY }], NOW)).toBe('grade8');
  });

  it('tells the model what progress_since says, and to suggest a milestone only for the pursuit marked review_milestone', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('A pursuit\'s progress_since is its first progress on file: with its progress now, it shows how far I have come and how fast.');
    // 2026-12-06 (D-342 §40) — no kinds named: what to reach next is the model's, from the pursuit and its path.
    // 2026-12-06 (D-342 §41) — the line names the milestone and its day after "look into", never a session about it; a mark of
    //   true is said to mean nothing reached and no idea before, and the milestones on its path to be read only if it has any.
    // 2026-12-08 (D-342 §45) — the mark, whatever it holds: "true when none is reached" kept a mark listing reached milestones
    //   from any idea; and why I do it, first.
    expect(prompt).not.toContain('true when none is reached');
    expect(prompt).toContain('Suggest a milestone only for a pursuit marked review_milestone (true, or the milestones it has reached and the last '
      + 'idea given; either way, suggest one): one thing on its path to reach next and the day to reach it by, as why I do it, where I am with '
      + 'it, what I recorded of it, the milestones on '
      + 'its path if it has any (reached ones in review_milestone, those ahead as items with milestone) and why make fit now, in one line '
      + 'suggesting I look into it at a time, as "- <the pursuit>: look into <the milestone> by <its day>, at <HH:MM>: <why now>"; the milestone '
      + 'is the thing to reach, never a session about it, and if I say yes, it becomes a milestone on that day.');
    expect(prompt).not.toContain('an exam or graded test');
    expect(prompt).not.toContain('suggesting I look into it, with a time');
  });
  // 2026-12-02 (the year time-lapse) — after a bad night the 15:00 session was eased 0 of 6 mornings, and a run marked
  //   for a step was suggested anyway, 3 of 3.
  it('tells the model not to give a pursuit\'s last milestone idea again (2026-12-02)', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('and if I say yes, it becomes a milestone on that day. If the mark gives the last idea a review gave it (last_idea, on '
      + 'last_on), do not give that again: suggest a different milestone, or the next step toward that one. ');
  });
  it('tells the model to go easy after a bad night, at most one marked step, the one that suits a tired day, gentle, or left for another day', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('only the marked ones are due. After a bad night (a state of my body in the read, such as short sleep or low recovery), go '
      + 'easy: say so in one line, suggest moving or lightening a demanding session, and give at most one marked step, the one that best suits '
      + 'a tired day, only as a gentle one whose line says so after its time (such as "…, gently: a short, easy session"), or leave it for another day. ');
  });
  it('tells the model never to put a demanding step straight before or after another demanding session, after the bad night (2026-12-12, §60)', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('or leave it for another day. Never put a demanding step (a run, a climb, a hard session) straight before or after '
      + 'another demanding session the same day: give it in another part of the day, or not today. A pursuit\'s progress_since ');
  });
});

describe('2026-11-30 — a step is offered on one pursuit a morning, a week after the later of its last session and its last offer', () => {
  // The owner, shown a Spanish step on 14 of 14 mornings of a season: "a colddown of how long since last ask, minimum
  // weekly makes sense for most pursuits", then "so it is a combination of last perform and last ask".
  const DAY = 86_400_000;
  const steps = (items: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['read']>>) =>
    items.filter(item => item.suggest_step !== undefined).map(item => item.what.value);

  it('offers the pursuit left longest, holds it through the run, and each again only a week after its last session or offer', async () => {
    const f = await fixture();
    const read = async () => steps(await f.read(runOf(f.managed.schedule_id)));
    const on = (days: number) => { clock.at = NOW + days * DAY; };
    // The 10k's progress was entered moments ago, so it was done; Spanish is private: none is due yet.
    expect(await read()).toEqual([]);
    // A week on, the 10k is due, and offered once in the run.
    on(PURSUIT_HOW_OFTEN_DAYS.weekly); expect(await read()).toEqual(['Run a 10k']);
    clock.at += 10 * 60_000; expect(await read()).toEqual(['Run a 10k']);
    // The next mornings, nothing: asked a day ago.
    on(PURSUIT_HOW_OFTEN_DAYS.weekly + 1); expect(await read()).toEqual([]);
    // The owner runs, four days after the offer: a week after that run, not after the offer, it is due again.
    on(PURSUIT_HOW_OFTEN_DAYS.weekly + 4);
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: clock.at, evidence: [] } } } as never, clock.at);
    on(2 * PURSUIT_HOW_OFTEN_DAYS.weekly + 1); expect(await read()).toEqual([]);
    on(2 * PURSUIT_HOW_OFTEN_DAYS.weekly + 4); expect(await read()).toEqual(['Run a 10k']);
  });

  it('counts its days on the owner\'s clock', async () => {
    // The 10k last done at 03:00 UTC on the 20th: 23:00 on the 19th in New York, where 12:00 UTC on the 26th is a week on.
    const f = await fixture('America/New_York');
    const utc = await fixture();
    clock.at = Date.parse('2026-10-26T12:00:00Z');
    for (const each of [f, utc]) each.work.writeAsset({ id: each.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-20T03:00:00Z'), evidence: [] } } } as never, clock.at);
    expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Run a 10k']);
    // In UTC that is a day short.
    expect(steps(await utc.read(runOf(utc.managed.schedule_id)))).toEqual([]);
  });

  // 2026-11-30 (the owner: "or should there be a spanish (last lesson 1d ago)?") — the mark says why the step is due.
  it('says why it is due: the How often the owner chose, the day it was last done and how many days ago; for one never done, its How often', async () => {
    const f = await fixture();
    const marks = (items: Awaited<ReturnType<typeof f.read>>) => items.flatMap(item => item.suggest_step ? [[item.what.value, item.suggest_step]] : []);
    // A run at 22:00 on Monday the 19th: at 06:00 on Tuesday the 27th it is due, and its mark says when it was last done,
    // eight days ago in the owner's days (seven and a third in hours).
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-19T22:00:00Z'), evidence: [] } } } as never, NOW);
    clock.at = Date.parse('2026-10-27T06:00:00Z');
    expect(marks(await f.read(runOf(f.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'weekly', last_done: 'Mon 2026-10-19', days_since: 8 }]]);
    // Spanish, never done, to a run that names private items: its How often alone.
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    clock.at += STEP_OFFER_HOLD_MS;
    expect(marks((await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items)))
      .toEqual([['Learn Spanish', { how_often: 'weekly' }]]);
    // A daily one the day after: one day since.
    const daily = await fixture();
    daily.work.writeAsset({ id: daily.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { how_often: 'daily' } } as never, NOW);
    clock.at = NOW + DAY;
    expect(marks(await daily.read(runOf(daily.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'daily', last_done: 'Mon 2026-10-19', days_since: 1 }]]);
  });

  it('does not count a session recorded skipped as done', async () => {
    const f = await fixture();
    clock.at = NOW + 30 * DAY;
    // Skipped yesterday: the 10k was last done a month ago, so it is due.
    const ref = { collection: 'asset', id: f.run.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Skipped the run', when: { from: clock.at - DAY,
      to: clock.at - DAY + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome: 'skipped' } as never, clock.at);
    expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Run a 10k']);
  });

  it('counts a session recorded in a close as done, and offers a private pursuit only to a run that names private items', async () => {
    const f = await fixture();
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    clock.at = NOW + 30 * DAY;
    // The owner recorded a run yesterday, in a close: the 10k was done, so it is not due; Spanish is private: none.
    const ref = { collection: 'asset', id: f.run.id };
    history.saveEpisode({ title: 'Ran 5 km', when: { from: clock.at - DAY, to: clock.at - DAY + 3_600_000 }, people: [], subjects: [ref], evidence: [ref],
      basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, clock.at);
    expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
    // A run whose stream names private items (as the access asks it of the scheduler): Spanish, never done or asked.
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    clock.at += STEP_OFFER_HOLD_MS;
    const named = (await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items);
    expect(steps(named)).toEqual(['Learn Spanish']);
  });

  it('chooses the one left longest, holds it through the run, and offers one never done or asked at once', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const both = [{ id: 'run', last_done: NOW - 9 * DAY, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY, every_days: 7 }];
    // Both due: the one left longest.
    expect(offers.take(both, NOW, 'UTC')).toBe('spanish');
    // Held for the run that took it; the next morning, the other; then both were asked within the week.
    expect(offers.take(both, NOW + STEP_OFFER_HOLD_MS - 1, 'UTC')).toBe('spanish');
    expect(offers.take(both, NOW + DAY, 'UTC')).toBe('run');
    expect(offers.take(both, NOW + 2 * DAY, 'UTC')).toBeUndefined();
    // Never done and never asked: due at once.
    const freshDb = new Database(':memory:'); cleanups.push(() => { freshDb.close(); });
    expect(createPursuitStepOffers(freshDb).take([{ id: 'meditate', every_days: 7 }], NOW, 'UTC')).toBe('meditate');
  });

  it('stands as asked only once the suggestions that went out carry its step: left out, it comes again the next morning, however often (2026-12-01; §57)', () => {
    // A full morning left the marked pursuit's step out; counted as asked anyway, a Weekly one then waited a week and a
    // Monthly one a month, its page saying "Next step from …" as though it had come.
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const names: Record<string, string> = { spanish: 'Learn Spanish', run: 'Run a half marathon' };
    const name = (id: string) => names[id];
    const window = (at: number) => [at - 60_000, at + STEP_OFFER_HOLD_MS] as const;
    const both = [{ id: 'run', last_done: NOW - 9 * DAY, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY, every_days: 7 }];
    // Carried: it stands, and the next morning the other is offered.
    expect(offers.take(both, NOW, 'UTC')).toBe('spanish');
    expect(offers.settle('- Spanish lesson at 12:00: 20 days since your last session', name, ...window(NOW)))
      .toEqual([{ id: 'spanish', outcome: 'carried' }]);
    expect(offers.offered('spanish')).toBe(NOW);
    // Settled once: a second reading of the answer changes nothing.
    expect(offers.settle('- Nothing else today', name, ...window(NOW))).toEqual([]);
    // Left out of a full morning: the offer goes, so the next morning it is offered again rather than a week on.
    expect(offers.take(both, NOW + DAY, 'UTC')).toBe('run');
    expect(offers.settle('- Leave 20 minutes for the drive to the dentist', name, ...window(NOW + DAY))).toEqual([{ id: 'run', outcome: 'again' }]);
    expect(offers.offered('run')).toBeUndefined();
    expect(offers.take(both, NOW + 2 * DAY, 'UTC')).toBe('run');
    // 2026-12-12 (D-342 §57) — left out again: asked again. Which marked step fits the day, or none, is the model's, so a
    //   step left out is its "not today", never an offer. (Until then the second time counted as asked.)
    expect(offers.settle('- Pack the gym bag the night before', name, ...window(NOW + 2 * DAY))).toEqual([{ id: 'run', outcome: 'again' }]);
    expect(offers.offered('run')).toBeUndefined();
    expect(offers.take(both, NOW + 3 * DAY, 'UTC')).toBe('run');
    expect(offers.settle('- Pack the gym bag the night before', name, ...window(NOW + 3 * DAY))).toEqual([{ id: 'run', outcome: 'again' }]);
    // Carried once a line gives it.
    expect(offers.take(both, NOW + 4 * DAY, 'UTC')).toBe('run');
    expect(offers.settle('- Easy run at 07:00, gently: 13 days since your last one', name, ...window(NOW + 4 * DAY)))
      .toEqual([{ id: 'run', outcome: 'carried' }]);
    expect(offers.offered('run')).toBe(NOW + 4 * DAY);
  });

  it('goes back to the offer before, settles only the run\'s own offers, and lets one whose pursuit is gone stand', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const piano = () => 'Learn piano';
    const one = [{ id: 'piano', last_done: NOW - 30 * DAY, every_days: 7 }];
    expect(offers.take(one, NOW, 'UTC')).toBe('piano');
    expect(offers.settle('- Piano at 10:00', piano, NOW - 60_000, NOW + STEP_OFFER_HOLD_MS)).toEqual([{ id: 'piano', outcome: 'carried' }]);
    // A week on, offered and left out: back to the offer a week ago, so it is due again the next morning.
    expect(offers.take(one, NOW + 7 * DAY, 'UTC')).toBe('piano');
    // An answer read for another run (yesterday's, as Today reads it before this one finishes) settles none of it.
    expect(offers.settle('- Nothing for it', piano, NOW - 60_000, NOW + STEP_OFFER_HOLD_MS)).toEqual([]);
    expect(offers.settle('- Nothing for it', piano, NOW + 7 * DAY - 60_000, NOW + 7 * DAY + STEP_OFFER_HOLD_MS)).toEqual([{ id: 'piano', outcome: 'again' }]);
    expect(offers.offered('piano')).toBe(NOW);
    expect(offers.take(one, NOW + 8 * DAY, 'UTC')).toBe('piano');
    // A pursuit gone by the time its answer is read: its offer stands.
    expect(offers.settle('- Nothing for it', () => undefined, NOW + 8 * DAY - 60_000, NOW + 8 * DAY + STEP_OFFER_HOLD_MS)).toEqual([{ id: 'piano', outcome: 'carried' }]);
    expect(offers.offered('piano')).toBe(NOW + 8 * DAY);
  });

  it('reads a step in a line naming the pursuit by a word of its own name, or with the day count its mark gave', () => {
    expect(stepNamedIn('- Piano practice at 11:00: free from 10:30', 'Learn piano')).toBe(true);
    expect(stepNamedIn('- Leave at 08:00\n- Easy 5 km run at 07:00: 8 days since your last one', 'Run a half marathon')).toBe(true);
    expect(stepNamedIn('- Meditation at 08:00: a good day to start', 'Meditate daily')).toBe(true);
    expect(stepNamedIn('- Gym at 18:00: 8 days since your last session', 'Get stronger', 8)).toBe(true);
    expect(stepNamedIn('- Gym at 18:00, an 8-day gap since you last went', 'Get stronger', 8)).toBe(true);
    // Another pursuit's step, a word that only contains its own, or a count that is not its mark's: none.
    expect(stepNamedIn('- Spanish lesson at 12:00', 'Learn piano')).toBe(false);
    // Short words match only whole: "run" is no form of "runway".
    expect(stepNamedIn('- Check the runway closures before the flight', 'Run a half marathon')).toBe(false);
    expect(stepNamedIn('- Allow travel time to parkrun', 'Run a half marathon')).toBe(false);
    expect(stepNamedIn('- Gym at 18:00: 18 days since', 'Get stronger', 8)).toBe(false);
    expect(stepNamedIn('- Gym at 18:00, 8 days since', 'Get stronger')).toBe(false);
    expect(stepNamedIn('- Book the dentist 1 day before the trip', 'Get stronger', 1)).toBe(false);
  });

  // 2026-12-12 (D-342 §57) — the line has to GIVE the step. The first six are the replayed answers' own lines that the
  //   check recorded as Get back into climbing's step (12 days since it, 16 on the Monday), though none gives it.
  it('reads a step only from a line that gives it at its own time, named in the clause ending there, or with its day count', () => {
    const climb = 'Get back into climbing';
    // Put off by name, with no time.
    expect(stepNamedIn('- Leave climbing for another day to let your body recover.', climb, 12)).toBe(false);
    expect(stepNamedIn('- Climbing: 12 days since your last session, but given how you feel, leave it for another day', climb, 12)).toBe(false);
    expect(stepNamedIn('- Climbing can wait for another day; 12 days since your last session, but rest comes first.', climb, 12)).toBe(false);
    // A word of the name ("into", "back") outside the clause that ends at a step's time.
    expect(stepNamedIn('- You slept short and your recovery is low, so go easy today — consider turning the strength session into light '
      + 'stretching or mobility work instead.', climb, 12)).toBe(false);
    expect(stepNamedIn('- Low recovery and short sleep tonight: go easy, and consider turning the 15:00 strength session into light mobility '
      + 'or resting instead', climb, 12)).toBe(false);
    expect(stepNamedIn('- Read more books at 19:00: 13 days since your last session; 20 minutes with the book club novel to get back into it, '
      + 'free from 16:00 after the strength session', climb, 16)).toBe(false);
    // Another thing's time: "running" names Run a half marathon, here before a strength session's 15:00 (a replayed line).
    const half = 'Run a half marathon';
    expect(stepNamedIn('- Your body is running low on recovery after a short night — consider turning the 15:00 strength session into a '
      + 'light mobility or technique focus', half)).toBe(false);
    expect(stepNamedIn('- Your body is running low, so the strength session at 15:00 should be light', half)).toBe(false);
    expect(stepNamedIn('- Piano practice at 19:00: 12 days since your last session. Run through your pieces slowly.', half)).toBe(false);
    expect(stepNamedIn('- Learn piano at 12:30: 8 days since your last session; half an hour of scales', half)).toBe(false);
    // A race time is no time of day.
    expect(stepNamedIn('- Half marathon: your best is 1:58:00, 5 minutes to go', half)).toBe(false);
    // Steps: with a way out, opening on its time, after another clause, with a mark or a length before its time, in the
    //   12-hour clock.
    expect(stepNamedIn('- Get back into climbing at 13:00, gently: a short, easy session, or leave it for another day', climb)).toBe(true);
    expect(stepNamedIn('- 12:30 — Climbing, gently: a short, easy bouldering session', climb)).toBe(true);
    expect(stepNamedIn('- Short night: go easy — Climbing at 13:00, gently: a short, easy session', climb)).toBe(true);
    expect(stepNamedIn('- Climbing: 12:30 to 13:30, a short, easy session', climb)).toBe(true);
    expect(stepNamedIn('- Piano practice, 30 minutes at 18:00', 'Learn piano')).toBe(true);
    expect(stepNamedIn('- Piano at 7pm: 8 days since your last session', 'Learn piano')).toBe(true);
    expect(stepNamedIn('- 12:30: Read more books, 20 minutes of your novel to get back into it', climb)).toBe(false);
    // A day count two marked share: a line opening on the other one is the other's.
    expect(stepNamedIn('- Reading at 20:00: 12 days since you last read', climb, 12, ['Read more books'])).toBe(false);
    expect(stepNamedIn('- At 17:00, 12 days since your last session: an hour at the wall', climb, 12, ['Read more books'])).toBe(true);
  });

  // 2026-12-12 (the owner: "build", of §57's watch-out) — the two replayed lines above that named Get back into climbing by
  //   "into" and "back" name it nowhere in the line, not only outside the clause that ends at a step's time.
  it('names a pursuit by neither "back" nor "into", anywhere in a line (2026-12-12)', () => {
    const climb = 'Get back into climbing';
    expect(lineNamesPursuit('- Low recovery and short sleep tonight: go easy, and consider turning the 15:00 strength session into light '
      + 'mobility or resting instead', climb)).toBe(false);
    expect(lineNamesPursuit('- Read more books at 19:00: 13 days since your last session; 20 minutes with the book club novel to get back '
      + 'into it, free from 16:00 after the strength session', climb)).toBe(false);
    expect(lineNamesPursuit('- 12:30 — Climbing, gently: a short, easy bouldering session', climb)).toBe(true);
  });

  it('settles a day count two marked share as the step of the one its line opens on (2026-12-12, §57)', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const names: Record<string, string> = { climb: 'Get back into climbing', read: 'Read more books' };
    // Both last done twelve days ago: the climb left out, the book given.
    const both = [{ id: 'climb', last_done: NOW - 12 * DAY, every_days: 7 }, { id: 'read', last_done: NOW - 12 * DAY, every_days: 7 }];
    expect([...offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)].sort()).toEqual(['climb', 'read']);
    const settled = offers.settle('- Short night: go easy today\n- Reading at 20:00, gently: 12 days since you last read', (id) => names[id],
      NOW - 60_000, NOW + STEP_OFFER_HOLD_MS);
    expect([...settled].sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: 'climb', outcome: 'again' }, { id: 'read', outcome: 'carried' }]);
    expect(offers.offered('climb')).toBeUndefined();
  });

  // 2026-11-30 (the owner: "yea build how often") — each after its own How often, in days on the owner's clock.
  it('offers a daily one any morning it was not yet done, and a monthly one a month after it was last done or asked', async () => {
    const f = await fixture();
    const daily = f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      settings: { how_often: 'daily' } } as never, NOW);
    expect(daily.settings.how_often).toBe('daily');
    const read = async () => steps(await f.read(runOf(f.managed.schedule_id)));
    // Its progress was entered moments ago: done today. The next morning, due again; then asked, the morning after too.
    expect(await read()).toEqual([]);
    clock.at = NOW + DAY; expect(await read()).toEqual(['Run a 10k']);
    clock.at = NOW + 2 * DAY; expect(await read()).toEqual(['Run a 10k']);
    // Monthly: thirty days from the last time it was done or asked, counted in the owner's days.
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const monthly = [{ id: 'paint', last_done: NOW, every_days: 30 }];
    expect(offers.take(monthly, NOW + 29 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(monthly, NOW + 30 * DAY, 'UTC')).toBe('paint');
  });

  it('counts whole days on the owner\'s clock: a lesson one evening is due the morning a week on, wherever the owner is', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    // A lesson at 20:00 on the 2nd; the morning of the 9th at 07:30 is a week on, though not seven times 24 hours.
    const lesson = [{ id: 'spanish', last_done: Date.parse('2026-11-02T20:00:00Z'), every_days: 7 }];
    expect(offers.take(lesson, Date.parse('2026-11-08T07:30:00Z'), 'UTC')).toBeUndefined();
    expect(offers.take(lesson, Date.parse('2026-11-09T07:30:00Z'), 'UTC')).toBe('spanish');
    // 03:00 on the 3rd in UTC is 22:00 on the 2nd in New York: there, 12:00 UTC on the 9th is already a week on; in UTC
    // it is a day short.
    const late = [{ id: 'piano', last_done: Date.parse('2026-11-03T03:00:00Z'), every_days: 7 }];
    expect(createPursuitStepOffers(db).take(late, Date.parse('2026-11-09T12:00:00Z'), 'America/New_York')).toBe('piano');
    const utcDb = new Database(':memory:'); cleanups.push(() => { utcDb.close(); });
    expect(createPursuitStepOffers(utcDb).take(late, Date.parse('2026-11-09T12:00:00Z'), 'UTC')).toBeUndefined();
  });

  it('reads How often as the owner chose it, and weekly when it is unset or not one of its choices', () => {
    expect(pursuitHowOften(undefined)).toBe('weekly');
    expect(pursuitHowOften({})).toBe('weekly');
    expect(pursuitHowOften({ how_often: 'monthly' })).toBe('monthly');
    expect(pursuitHowOften({ how_often: 'daily' })).toBe('daily');
    expect(pursuitHowOften({ how_often: 'hourly' })).toBe('weekly');
    expect(pursuitHowOften({ how_often: 7 })).toBe('weekly');
    expect(PURSUIT_HOW_OFTEN_DAYS).toEqual({ daily: 1, weekly: 7, monthly: 30 });
  });
});

describe('2026-11-30 — a pursuit\'s page says when it next comes up, by the rules the morning goes by', () => {
  // The owner: "yea build how often, it is a better way for user to see what to expect from model". How often said the
  // rule ("Weekly: a step after a week without it"); the page now says the day, from what decides it.
  const DAY = 86_400_000;
  /** A pursuit's page as the Yours service reads it, beside the fixture's scheduler, as the composition root binds them. */
  const pageOf = (f: Awaited<ReturnType<typeof fixture>>) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return async (id: string) => (await yours.snapshot({ asset_id: id })).pursuit_schedule;
  };
  const steps = (items: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['read']>>) =>
    items.filter(item => item.suggest_step !== undefined).map(item => item.what.value);
  const milestones = (items: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['read']>>) =>
    items.filter(item => item.review_milestone === true).map(item => item.what.value);
  const owner = { kind: 'owner', ref: 'owner' };
  /** A long-term pursuit: progress on file since `since` days ago, moved `moved` days ago, no target date. */
  const longTerm = (f: Awaited<ReturnType<typeof fixture>>, name: string, since: number, moved: number) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - since * DAY, evidence: [] } } } as never, NOW - since * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 100, unit: 'lessons', as_of: NOW - moved * DAY, evidence: [] } } } as never, NOW - moved * DAY);
  };

  it('names the first morning a step can come, and the morning\'s read marks it that day and not the day before', async () => {
    const f = await fixture(); const page = pageOf(f);
    // The 10k's progress went in on Monday the 19th: weekly, its next step from the 26th.
    expect(await page(f.run.id)).toEqual({ pursuit_id: f.run.id, today: '2026-10-19', last_done_on: '2026-10-19', step: { from: '2026-10-26' } });
    clock.at = Date.parse('2026-10-25T06:00:00Z'); expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
    clock.at = Date.parse('2026-10-26T06:00:00Z'); expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Run a 10k']);
    // It came up that morning: the next from a week on, after the day it came up.
    expect((await page(f.run.id))?.step).toEqual({ from: '2026-11-02', last_on: '2026-10-26' });
    // Due and not yet taken: today.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: owner, settings: { how_often: 'daily' } } as never, clock.at);
    clock.at = Date.parse('2026-10-28T06:00:00Z');
    expect((await page(f.run.id))?.step).toEqual({ from: '2026-10-28', last_on: '2026-10-26' });
  });

  it('says why none can come: the suggestions are off, or it is private and they leave private pursuits out; and gives nothing else one', async () => {
    const f = await fixture(); const page = pageOf(f);
    // Spanish is private, and the Agenda's suggestions never name private items.
    expect((await page(f.spanish.id))?.step).toEqual({ off: 'private' });
    f.scheduled.setAgenda({ enabled: true, time: '07:00', day: 'tomorrow', suggestions: false });
    expect((await page(f.run.id))?.step).toEqual({ off: 'no_suggestions' });
    // A thing that is no pursuit, and a pursuit no longer worked toward: none.
    expect(await page(f.insurance.id)).toBeUndefined();
    expect(await page(f.novel.id)).toBeUndefined();
  });

  it('says when a milestone idea can come, the morning\'s read agreeing, and that one offered waits a season, moved or not', async () => {
    const f = await fixture(); const page = pageOf(f);
    const piano = longTerm(f, 'Learn piano', 730, 3);
    // Two years on file, moved three days ago, no target date: one can come now. The 10k is due within a year: none.
    expect((await page(piano.id))?.milestone).toEqual({ from: '2026-10-19' });
    expect((await page(f.run.id))?.milestone).toBeUndefined();
    expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Learn piano']);
    // Offered: a season on (2026-12-06, D-342 §40: moved or not).
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // A second long one waits a month after any: from the 18th of November, and the morning marks it that day, not before.
    const paint = longTerm(f, 'Learn to paint', 200, 5);
    expect((await page(paint.id))?.milestone).toEqual({ from: '2026-11-18' });
    clock.at = Date.parse('2026-11-17T06:00:00Z'); expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
    clock.at = Date.parse('2026-11-18T06:00:00Z'); expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Learn to paint']);
    // A session recorded done, its progress unchanged (2026-12-01): it waits on the season alone, as the morning does.
    const ref = { collection: 'asset', id: piano.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Piano practice', when: { from: clock.at - 3_600_000,
      to: clock.at - 1_800_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, clock.at);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // The piano's progress moves: the same.
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 104, unit: 'lessons', as_of: clock.at, evidence: [] } } } as never, clock.at);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
  });

  it('works each out from the facts it is given: the later of done and came up, Daily evenings, and none where none can come', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    const at = Date.parse('2026-11-10T08:00:00Z'); const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
    const base = { now: at, time_zone: 'UTC', suggestions: 'on' as const, close_day: true };
    // Done on the 1st, came up on the 5th: a week after the 5th.
    expect(pursuitSchedule({ ...base, asset: asset({}), last_done: day('2026-11-01'), offered: day('2026-11-05') }).step)
      .toEqual({ from: '2026-11-12', last_on: '2026-11-05' });
    // Monthly, done on the 1st: from the 1st of December; never done nor asked about in the evening: this evening.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'monthly', evening: true }), last_done: day('2026-11-01') }))
      .toMatchObject({ step: { from: '2026-12-01' }, evening: { from: '2026-12-01' } });
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true }) }).evening).toEqual({ from: '2026-11-10' });
    // Asked this evening already: the next a week on. Daily: every evening. Close the day off: none.
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true }), asked: '2026-11-10' }).evening).toEqual({ from: '2026-11-17', last_on: '2026-11-10' });
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true, how_often: 'daily' }), asked: '2026-11-10' }).evening).toEqual({ every_evening: true });
    expect(pursuitSchedule({ ...base, close_day: false, asset: asset({ evening: true }) }).evening).toEqual({ off: 'close_day_off' });
    expect(pursuitSchedule({ ...base, asset: asset({}) })).not.toHaveProperty('evening');
    // A milestone comes in the suggestions: none where they cannot name it.
    const milestone = { at: day('2026-12-01'), once_moved: false };
    expect(pursuitSchedule({ ...base, asset: asset({}), milestone }).milestone).toEqual({ from: '2026-12-01' });
    expect(pursuitSchedule({ ...base, suggestions: 'off', asset: asset({}), milestone })).toMatchObject({ step: { off: 'no_suggestions' } });
    expect(pursuitSchedule({ ...base, suggestions: 'off', asset: asset({}), milestone })).not.toHaveProperty('milestone');
    expect(pursuitSchedule({ ...base, suggestions: 'private_off', asset: asset({ sensitive: true }), milestone })).toMatchObject({ step: { off: 'private' } });
    expect(pursuitSchedule({ ...base, asset: asset({}), milestone: null })).not.toHaveProperty('milestone');
  });
});

// 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend or
// every x day?", then "any needs for month + days case?") — a pursuit's Days of week, beside How often and for each of its
// choices: once its How often has passed, it comes on the next of its days, the morning's step and the page alike.
describe('2026-12-05 — a pursuit comes up only on its Days of week, once its How often has passed', () => {
  const DAY = 86_400_000;
  /** Monday 19 October 2026 is `NOW`'s day: `NOW + n * DAY` is n days on. */
  const offersOf = () => createPursuitStepOffers(new Database(':memory:'));
  it('reads Days of week as the owner chose them, Monday first, and every day when unset or not a set of days', () => {
    expect(pursuitDays(undefined)).toEqual(PURSUIT_DAYS);
    expect(pursuitDays({ how_often: 'daily' })).toEqual(PURSUIT_DAYS);
    expect(pursuitDays({ days: ['sun', 'sat'] })).toEqual(['sat', 'sun']);
    for (const days of [[], ['sat', 'sat'], ['saturday'], 'sat', null, 6]) expect(pursuitDays({ days }), JSON.stringify(days)).toEqual(PURSUIT_DAYS);
    expect(pursuitDayOf('2026-10-19')).toBe('mon');
    expect(pursuitDayOf('2026-10-25')).toBe('sun');
    expect(nextPursuitDay(['sat', 'sun'], '2026-10-19')).toBe('2026-10-24');
    expect(nextPursuitDay(['sat', 'sun'], '2026-10-25')).toBe('2026-10-25');
    expect(nextPursuitDay(['mon'], '2026-10-20')).toBe('2026-10-26');
    expect(nextPursuitDay(['fri'], '2026-12-30')).toBe('2027-01-01');
  });
  it('offers a weekly one due on a weekday on the first of its days, then a week after it came up', () => {
    const offers = offersOf();
    // Done nine days ago, so due — on Saturday or Sunday only.
    const weekend = [{ id: 'long-run', last_done: NOW - 9 * DAY, every_days: 7, days: ['sat', 'sun'] as const }];
    for (const day of [0, 1, 2, 3, 4]) expect(offers.take(weekend, NOW + day * DAY, 'UTC'), `day ${String(day)}`).toBeUndefined();
    expect(offers.take(weekend, NOW + 5 * DAY, 'UTC')).toBe('long-run');
    // It came up on Saturday: not on Sunday, a day on, but on the next Saturday.
    expect(offers.take(weekend, NOW + 6 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekend, NOW + 12 * DAY, 'UTC')).toBe('long-run');
  });
  it('offers a daily one on each of its days it was not yet done, one never done nor offered only on one of them', () => {
    const offers = offersOf();
    const weekdays = [{ id: 'spanish', every_days: 1, days: ['mon', 'tue', 'wed', 'thu', 'fri'] as const }];
    expect(offers.take(weekdays, NOW + 5 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekdays, NOW + 6 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekdays, NOW + 7 * DAY, 'UTC')).toBe('spanish');
    expect(offers.take(weekdays, NOW + 8 * DAY, 'UTC')).toBe('spanish');
  });
  it('offers a monthly one a month after it was last done, then on the next of its days', () => {
    const offers = offersOf();
    // A month on is Wednesday 18 November; its day is Sunday, the 22nd.
    const hike = [{ id: 'hike', last_done: NOW, every_days: 30, days: ['sun'] as const }];
    for (const day of [30, 31, 32, 33]) expect(offers.take(hike, NOW + day * DAY, 'UTC'), `day ${String(day)}`).toBeUndefined();
    expect(offers.take(hike, NOW + 34 * DAY, 'UTC')).toBe('hike');
  });
  it('counts the day of the week on the owner\'s clock', () => {
    // 02:00 on Sunday the 25th in UTC is Saturday evening in New York.
    const at = Date.parse('2026-10-25T02:00:00Z');
    const saturday = [{ id: 'park', every_days: 7, days: ['sat'] as const }];
    expect(offersOf().take(saturday, at, 'America/New_York')).toBe('park');
    expect(offersOf().take(saturday, at, 'UTC')).toBeUndefined();
  });
  it('marks the step in the morning\'s read on the next of its days, as the pursuit\'s page names it', async () => {
    const f = await fixture();
    const pageOf = async () => {
      const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
        now: () => clock.at, timeZone: () => 'UTC' });
      yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
      const snapshot = await yours.snapshot({ asset_id: f.run.id });
      // Said so the app offers Days of week only to a server that goes by them.
      expect(snapshot.pursuit_days).toBe(true);
      return snapshot.pursuit_schedule;
    };
    const steps = async () => (await f.read(runOf(f.managed.schedule_id))).filter(item => item.suggest_step !== undefined).map(item => item.what.value);
    // The 10k's progress went in on Monday the 19th: weekly, due on Monday the 26th; on Tuesdays only, from the 27th.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { days: ['tue'] } } as never, clock.at);
    expect((await pageOf())?.step).toEqual({ from: '2026-10-27' });
    clock.at = Date.parse('2026-10-26T06:00:00Z'); expect(await steps()).toEqual([]);
    clock.at = Date.parse('2026-10-27T06:00:00Z'); expect(await steps()).toEqual(['Run a 10k']);
    // It came up that morning: the next a week on, the next Tuesday.
    expect((await pageOf())?.step).toEqual({ from: '2026-11-03', last_on: '2026-10-27' });
  });
  it('says on the page the first of its days a step and an evening\'s question can come, and a daily evening every one of them', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    // Tuesday 10 November; the 1st was a Sunday.
    const at = Date.parse('2026-11-10T08:00:00Z'); const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
    const base = { now: at, time_zone: 'UTC', suggestions: 'on' as const, close_day: true };
    // Weekly at weekends, done on the 1st: due the 8th, today is past it, and the next weekend day is Saturday the 14th.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['sat', 'sun'], evening: true }), last_done: day('2026-11-01') }))
      .toMatchObject({ step: { from: '2026-11-14' }, evening: { from: '2026-11-14' } });
    // Never done nor asked: today when today is one of its days, else the next of them.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['tue'], evening: true }) })).toMatchObject({ step: { from: '2026-11-10' }, evening: { from: '2026-11-10' } });
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['thu'], evening: true }) })).toMatchObject({ step: { from: '2026-11-12' }, evening: { from: '2026-11-12' } });
    // Monthly on Sundays, done on the 1st: a month on is 1 December, a Tuesday, so Sunday the 6th.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'monthly', days: ['sun'] }), last_done: day('2026-11-01') }).step).toEqual({ from: '2026-12-06' });
    // Asked this evening: a week on is Tuesday the 17th, and the next of its days from then Wednesday the 18th.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['wed', 'sat'], evening: true }), asked: '2026-11-10' }).evening)
      .toEqual({ from: '2026-11-18', last_on: '2026-11-10' });
    // Daily: every evening of its days, which the page names.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'daily', days: ['sat', 'sun'], evening: true }) }).evening).toEqual({ every_evening: true });
  });
});

// 2026-12-05 (the owner: "go ahead add and after item 5", of many pursuits due on one day: "will model slot them
//   accordingly?") — one a morning, pursuits due together took turns: two kept to Saturdays came every other Saturday.
describe('2026-12-05 — up to two pursuits a morning, the ones left longest first', () => {
  const DAY_MS = 86_400_000;
  it('offers the two left longest, in that order, holds them through the run, and the third waits its turn', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const three = [{ id: 'run', last_done: NOW - 9 * DAY_MS, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY_MS, every_days: 7 },
      { id: 'piano', last_done: NOW - 12 * DAY_MS, every_days: 7 }];
    expect(STEPS_A_MORNING).toBe(2);
    expect(offers.takeUpTo(three, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
    // The run that took them reads again: the same two, in the same order; asked for one, the first.
    expect(offers.takeUpTo(three, NOW + STEP_OFFER_HOLD_MS - 1, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
    expect(offers.take(three, NOW + 1, 'UTC')).toBe('spanish');
    // The next morning, the third; the morning after, none is due.
    expect(offers.takeUpTo(three, NOW + DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['run']);
    expect(offers.takeUpTo(three, NOW + 2 * DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual([]);
  });

  it('a read of the same run gets them in the order taken, though the second was offered on an earlier morning', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    // The piano, offered alone a week before: its offer is the older.
    expect(offers.takeUpTo([{ id: 'piano', last_done: NOW - 30 * DAY_MS, every_days: 7 }], NOW - 7 * DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['piano']);
    // A week on both are due, Spanish never done and so left longer: taken first, and read back first.
    const both = [{ id: 'piano', last_done: NOW - 30 * DAY_MS, every_days: 7 }, { id: 'spanish', every_days: 7 }];
    expect(offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
    expect(offers.takeUpTo(both, NOW + 1_000, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
  });

  it('two kept to one day of the week come together on it, each week, not every other week', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const day = pursuitDayOf('2026-10-19');
    const both = [{ id: 'swim', last_done: NOW - 7 * DAY_MS, every_days: 7, days: [day] }, { id: 'paint', last_done: NOW - 7 * DAY_MS, every_days: 7, days: [day] }];
    expect(offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['paint', 'swim']);
    expect(offers.takeUpTo(both, NOW + 7 * DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['paint', 'swim']);
  });

  it('settles each offer by itself: the one the morning had no room for comes again the next morning it is due', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const names: Record<string, string> = { spanish: 'Learn Spanish', piano: 'Learn piano' };
    const both = [{ id: 'piano', last_done: NOW - 12 * DAY_MS, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY_MS, every_days: 7 }];
    expect(offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
    expect(offers.settle('- Spanish lesson at 12:00: 20 days since your last session', (id) => names[id], NOW - 60_000, NOW + STEP_OFFER_HOLD_MS))
      .toEqual([{ id: 'spanish', outcome: 'carried' }, { id: 'piano', outcome: 'again' }]);
    expect(offers.takeUpTo(both, NOW + DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['piano']);
  });

  // 2026-12-12 (D-342 §57) — with no order: the host keeps the turns, and which of them fits the day is the model's.
  it('marks two in the morning\'s read with no order, as one alone', async () => {
    const f = await fixture();
    const marks = (items: Awaited<ReturnType<typeof f.read>>) => items.flatMap(item => item.suggest_step ? [[item.what.value, item.suggest_step]] : [])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-19T22:00:00Z'), evidence: [] } } } as never, NOW);
    clock.at = Date.parse('2026-10-27T06:00:00Z');
    // A run that names private items reads both: Spanish, never done, left longest; the run eight days on.
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    expect(marks((await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items)))
      .toEqual([['Learn Spanish', { how_often: 'weekly' }], ['Run a 10k', { how_often: 'weekly', last_done: 'Mon 2026-10-19', days_since: 8 }]]);
    // One alone: the same.
    const alone = await fixture();
    alone.work.writeAsset({ id: alone.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-19T22:00:00Z'), evidence: [] } } } as never, NOW);
    expect(marks(await alone.read(runOf(alone.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'weekly', last_done: 'Mon 2026-10-19', days_since: 8 }]]);
  });
});

describe('2026-12-05 — work on a part counts for the pursuits above it, and the morning reads what Part of means', () => {
  // The owner, of a teen's "Become a lawyer" set in grade 10: "reaching at the end will be a huge sucess", then "go ahead with
  // 1 and 2". A pursuit worked on only through its parts was never done: due every week, its step "a good day to start".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  type Items = Awaited<ReturnType<Fixture['read']>>;
  const marks = (items: Items) => items.flatMap(item => item.suggest_step ? [[item.what.value, item.suggest_step]] : []);
  /** A pursuit, part of `parent` when given, indexed as the server indexes a write. */
  const pursuit = async (f: Fixture, name: string, parent?: { id: string }, patch: Partial<Asset> = {}) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      ...(parent ? { belongs_to: parent.id } : {}), ...patch } as never, NOW - DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  /** A session recorded on a pursuit, as a close records it. */
  const session = (f: Fixture, on: { id: string }, at: number, outcome: 'done' | 'skipped' = 'done') => {
    const ref = { collection: 'asset', id: on.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Debate practice', when: { from: at, to: at + 3_600_000 },
      people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [],
      outcome } as never, at + 3_600_000);
  };
  /** Become a lawyer, Get into law school part of it, Debate club part of that. */
  const lawyer = async (f: Fixture, club: Partial<Asset> = {}) => {
    const top = await pursuit(f, 'Become a lawyer'); const school = await pursuit(f, 'Get into law school', top);
    return { top, school, club: await pursuit(f, 'Debate club', school, club) };
  };
  const ours = (items: Items) => marks(items).filter(([name]) => ['Become a lawyer', 'Get into law school', 'Debate club'].includes(String(name)));
  /** A pursuit's page as the Yours service reads it, beside the fixture's scheduler. */
  const pageOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return async (id: string) => (await yours.snapshot({ asset_id: id })).pursuit_schedule;
  };

  it('offers no step on a pursuit worked on through its parts while they are kept up with', async () => {
    const f = await fixture(); const { club } = await lawyer(f);
    // Debate practice two days ago: the club, law school and becoming a lawyer were all worked on then.
    session(f, club, NOW - 2 * DAY);
    expect(ours(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
  });

  it('says how long since the last session on any of its parts, and counts neither a skipped one nor a pursuit\'s own parts twice', async () => {
    const f = await fixture();
    const top = await pursuit(f, 'Become a lawyer'); const club = await pursuit(f, 'Debate club', top, { settings: { how_often: 'monthly' } });
    // Practice on Monday the 12th at 18:00, and a skipped one on Sunday the 18th: a week on, the lawyer is due (weekly), the
    // club is not (monthly).
    session(f, club, Date.parse('2026-10-12T18:00:00Z')); session(f, club, Date.parse('2026-10-18T18:00:00Z'), 'skipped');
    expect(ours(await f.read(runOf(f.managed.schedule_id)))).toEqual([['Become a lawyer', { how_often: 'weekly', last_done: 'Mon 2026-10-12', days_since: 7 }]]);
    // A progress entered on a part is a session on it, as on the pursuit itself.
    const g = await fixture();
    const other = await pursuit(g, 'Become a lawyer'); const team = await pursuit(g, 'Debate club', other, { settings: { how_often: 'monthly' } });
    g.work.writeAsset({ id: team.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 3, unit: 'tournaments', as_of: NOW - 2 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    expect(ours(await g.read(runOf(g.managed.schedule_id)))).toEqual([]);
  });

  it('counts a part marked private only for a pursuit marked private too, and the parts under it each by its own setting', async () => {
    const f = await fixture(); const page = pageOf(f);
    const open = await pursuit(f, 'Become a lawyer');
    const nerves = await pursuit(f, 'Calm my exam nerves', open, { settings: { sensitive: true } });
    const breathing = await pursuit(f, 'Breathing exercises', nerves);
    const family = await pursuit(f, 'Make peace with my family', undefined, { settings: { sensitive: true } });
    const letter = await pursuit(f, 'Write to my brother', family, { settings: { sensitive: true } });
    session(f, nerves, NOW - 3 * DAY); session(f, breathing, NOW - 5 * DAY); session(f, letter, NOW - 3 * DAY);
    // The open pursuit: the breathing five days ago, not the private part's session two days later.
    expect((await page(open.id))?.last_done_on).toBe('2026-10-14');
    // A private one: its private part.
    expect((await page(family.id))?.last_done_on).toBe('2026-10-16');
    // A thing kept under a pursuit is no part of the work on it: only pursuits count.
    const shoes = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Debate blazer', belongs_to: open.id } as never, NOW - DAY);
    session(f, shoes, NOW - DAY);
    expect((await page(open.id))?.last_done_on).toBe('2026-10-14');
  });

  it('names the bigger pursuits a pursuit is part of in the morning\'s read, the nearest first, and none for the biggest', async () => {
    const f = await fixture(); await lawyer(f);
    const partOf = (items: Items) => Object.fromEntries(items.filter(item => item.kind === 'pursuit').map(item => [item.what.value, item.part_of]));
    const read = partOf(await f.read(runOf(f.managed.schedule_id)));
    expect(read['Debate club']).toEqual(['Get into law school', 'Become a lawyer']);
    expect(read['Get into law school']).toEqual(['Become a lawyer']);
    expect(read).toHaveProperty(['Become a lawyer'], undefined);
    // At most PURSUIT_PART_OF_MAX of them.
    const g = await fixture();
    let above = await pursuit(g, 'Level 0');
    for (const level of [1, 2, 3, 4, 5]) above = await pursuit(g, `Level ${String(level)}`, above);
    expect(partOf(await g.read(runOf(g.managed.schedule_id)))['Level 5']).toEqual(['Level 4', 'Level 3', 'Level 2', 'Level 1'].slice(0, PURSUIT_PART_OF_MAX));
  });

  it('stops at one the run may not name: private, to a run that leaves private items out; ended; or in a sphere the read does not cover', async () => {
    const f = await fixture(); const { top, school } = await lawyer(f);
    const partOf = (items: Items) => items.find(item => item.what.value === 'Debate club')?.part_of;
    f.work.writeAsset({ id: school.id, source_id: 'recued.asset', source: owner, settings: { sensitive: true } } as never, NOW);
    expect(partOf(await f.read(runOf(f.managed.schedule_id)))).toBeUndefined();
    // A run whose stream names private items names it, and the one above it.
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    expect(partOf((await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items)))
      .toEqual(['Get into law school', 'Become a lawyer']);
    // Becoming a lawyer let go, law school brought back on its own: only law school.
    f.work.writeAsset({ id: school.id, source_id: 'recued.asset', source: owner, settings: { sensitive: false } } as never, NOW);
    f.work.writeAsset({ id: top.id, source_id: 'recued.asset', source: owner, status: 'retired', attributes: { ended_as: 'let_go' } } as never, NOW);
    // 2026-12-12 (D-342 §68) — read by a run an hour on: the first run's offer went to the one let go, and a read that
    //   offers none a step lists none.
    clock.at += STEP_OFFER_HOLD_MS;
    expect(partOf(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Get into law school']);
    // A read of the personal sphere alone, the lawyer professional: law school and no further.
    const g = await fixture(); const tree = await lawyer(g);
    for (const [part, sphere] of [[tree.club, 'personal'], [tree.school, 'personal'], [tree.top, 'professional']] as const) {
      g.work.writeAsset({ id: part.id, source_id: 'recued.asset', source: owner, sphere } as never, NOW);
    }
    const grants = { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => false };
    const personal = await g.query({ time: { from: Date.parse('2026-10-20T00:00:00Z'), to: Date.parse('2026-10-21T00:00:00Z') }, include_pursuits: true } as never, { owner: false, spheres: ['personal'], grants } as never);
    expect(partOf(personal.clusters.flatMap(cluster => cluster.items))).toEqual(['Get into law school']);
    // A pursuit kept under a thing that is no pursuit: none.
    const h = await fixture();
    const boat = h.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Sailing boat' } as never, NOW - DAY);
    await pursuit(h, 'Learn to sail', boat);
    const sail = (await h.read(runOf(h.managed.schedule_id))).find(item => item.what.value === 'Learn to sail');
    expect(sail?.kind).toBe('pursuit'); expect(sail).not.toHaveProperty('part_of');
  });

  it('sends part_of to the model as read, through the tool and the privacy egress', async () => {
    const f = await fixture(); await lawyer(f);
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'suggestions-session', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('"part_of":["Get into law school","Become a lawyer"]');
  });

  it('tells the model a marked step on a part says which bigger pursuit it works toward', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    // 2026-12-08 (D-342 §44) — after the step's purpose, which follows the step sentence.
    expect(prompt).toContain('and you are free from 10:30"). Shape each step from what I recorded, how long it has been and why I do it, as a good '
      + 'coach would for me today, so that I am likely to do it and it moves me toward why I do it: how much to do and what, not only when. '
      + 'A marked pursuit with part_of is part of those bigger pursuits, the nearest first: its '
      + 'line also says in a few words which one it works toward (for example "- Debate practice at 16:30: 7 days since your last session, toward '
      // 2026-12-07 (D-342 §42 slice 2) — followed by what a marked pursuit's pace does to its line.
      + 'becoming a lawyer"). A marked pursuit with pace');
  });
});

describe('2026-12-06 — a task done for a pursuit is a session on it (D-342 §35)', () => {
  // The owner: "a completed tasks contribute to the pursuit … once that first task completed, the next one will be more
  // natural if model sees that", then "yes go ahead".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  type Items = Awaited<ReturnType<Fixture['read']>>;
  const pursuit = async (f: Fixture, name: string, parent?: { id: string }, patch: Partial<Asset> = {}) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      ...(parent ? { belongs_to: parent.id } : {}), ...patch } as never, NOW - DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  /** A task for a pursuit, done at `at` when given. */
  const task = async (f: Fixture, title: string, on: { id: string }, at?: number) => {
    const made = (await f.dispatchers.taskCreate({ title, pursuit_ids: [on.id] })).task;
    return at === undefined ? made : (await f.dispatchers.taskMarkDone({ id: made.id, completed_at: at })).task;
  };
  const marks = (items: Items, names: readonly string[]) =>
    items.flatMap(item => item.suggest_step && names.includes(String(item.what.value)) ? [[item.what.value, item.suggest_step]] : []);
  const yoursOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };

  it('offers no step while a task for it, or for a part of it, was done within its How often, and counts the days from it', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    const top = await pursuit(f, 'Become a lawyer'); const club = await pursuit(f, 'Debate club', top, { settings: { how_often: 'monthly' } });
    const names = ['Become a lawyer', 'Debate club'];
    // Each one's page says when its next step comes, read before the morning offers one (an offer moves it on).
    const due = async () => [(await yours.snapshot({ asset_id: top.id })).pursuit_schedule?.step, (await yours.snapshot({ asset_id: club.id })).pursuit_schedule?.step];
    // Nothing done: the lawyer and the club are each "a good day to start", due today.
    expect(await due()).toEqual([{ from: '2026-10-19' }, { from: '2026-10-19' }]);
    // A task for the club, made but not done, is no session.
    await task(f, 'Prepare the motion', club);
    expect(await due()).toEqual([{ from: '2026-10-19' }, { from: '2026-10-19' }]);
    // 2026-12-11 (D-342 §54) — and the morning offers one of the two a step: a session on the club is one on the lawyer.
    expect(marks(await f.read(runOf(f.managed.schedule_id)), names)).toHaveLength(1);
    // Done Monday the 12th at 18:00: the club (monthly) is kept up with; the lawyer (weekly) is due a week on, from it.
    const g = await fixture();
    const lawyer = await pursuit(g, 'Become a lawyer'); const team = await pursuit(g, 'Debate club', lawyer, { settings: { how_often: 'monthly' } });
    await task(g, 'Prepare the motion', team, Date.parse('2026-10-12T18:00:00Z'));
    expect(marks(await g.read(runOf(g.managed.schedule_id)), names)).toEqual([['Become a lawyer', { how_often: 'weekly', last_done: 'Mon 2026-10-12', days_since: 7 }]]);
    // A task for the lawyer itself, done two days ago: neither is due (a fresh morning: one offered holds for its day).
    const h = await fixture();
    const own = await pursuit(h, 'Become a lawyer'); const its = await pursuit(h, 'Debate club', own, { settings: { how_often: 'monthly' } });
    await task(h, 'Prepare the motion', its, Date.parse('2026-10-12T18:00:00Z'));
    await task(h, 'Read Miranda v. Arizona', own, NOW - 2 * DAY);
    expect(marks(await h.read(runOf(h.managed.schedule_id)), names)).toEqual([]);
  });

  it('counts a task for a part marked private only for a pursuit marked private too', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    const open = await pursuit(f, 'Become a lawyer');
    const nerves = await pursuit(f, 'Calm my exam nerves', open, { settings: { sensitive: true } });
    await task(f, 'Ten minutes of breathing', nerves, NOW - 2 * DAY);
    expect((await yours.snapshot({ asset_id: open.id })).pursuit_schedule?.last_done_on).toBeUndefined();
    expect((await yours.snapshot({ asset_id: nerves.id })).pursuit_schedule?.last_done_on).toBe('2026-10-17');
  });

  it('shows on the pursuit\'s page when a task was done, its days in Last worked on, and its tasks, open ones first', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    const top = await pursuit(f, 'Become a lawyer'); const club = await pursuit(f, 'Debate club', top);
    const hearing = await f.dispatchers.taskCreate({ title: 'Watch a public hearing', pursuit_ids: [top.id], due_at: NOW + 5 * DAY });
    const essay = await f.dispatchers.taskCreate({ title: 'Write a one-page essay', pursuit_ids: [top.id], due_at: NOW + 2 * DAY });
    const someday = await task(f, 'Ask about mock trial', top);
    const read = await task(f, 'Read Miranda v. Arizona', top, Date.parse('2026-10-10T19:00:00Z'));
    const read2 = await task(f, 'Read Gideon v. Wainwright', top, Date.parse('2026-10-16T19:00:00Z'));
    // A second task the same day is one day worked on; the club's task is the lawyer's too.
    await task(f, 'Watch a TED talk on juries', top, Date.parse('2026-10-16T21:00:00Z'));
    await task(f, 'Prepare the motion', club, Date.parse('2026-10-17T18:00:00Z'));
    const page = await yours.snapshot({ asset_id: top.id });
    expect(page.pursuit_schedule?.last_done_on).toBe('2026-10-17');
    expect(page.pursuit_activity?.[top.id]).toEqual({ last_on: '2026-10-17', days_30: 3 });
    expect(page.pursuit_tasks?.map(row => row.title)).toEqual(['Write a one-page essay', 'Watch a public hearing', 'Ask about mock trial',
      'Watch a TED talk on juries', 'Read Gideon v. Wainwright', 'Read Miranda v. Arizona']);
    expect(page.pursuit_tasks?.slice(0, 3).map(row => row.id)).toEqual([essay.task.id, hearing.task.id, someday.id]);
    expect(page.pursuit_tasks?.slice(4).map(row => row.id)).toEqual([read2.id, read.id]);
    // The club's own page lists its own task, and the Pursuits tab gives each its Last worked on.
    expect((await yours.snapshot({ asset_id: club.id })).pursuit_tasks?.map(row => row.title)).toEqual(['Prepare the motion']);
    const tab = await yours.snapshot({ pursuits: 'only', limit: 200 });
    expect(tab.pursuit_activity?.[club.id]).toEqual({ last_on: '2026-10-17', days_30: 1 });
    expect(tab).not.toHaveProperty('pursuit_tasks');
    // Another asset's page has none.
    expect(await yours.snapshot({ asset_id: f.insurance.id })).not.toHaveProperty('pursuit_tasks');
  });
});

describe('2026-12-06 — the morning reads what came of each step: done, skipped or said no, and why (D-342 §36)', () => {
  // The owner: "so how should a refusal be part of it, recorded and shown as it? (along with reason if have) so if the reason
  // is I dont have the time/mood today, model can suggest again, but I hated it, model will suggest something else?", then
  // "yes go ahead".
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** An owner's closing record on a pursuit, as `episode.record` keeps it. */
  const kept = (f: Fixture, on: { id: string }, day: string, title: string, outcome: 'done' | 'skipped', extra: { declined?: true; reason?: string } = {}) => {
    const ref = { collection: 'asset', id: on.id }; const from = Date.parse(`${day}T17:00:00Z`);
    return createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title, when: { from, to: from + 3_600_000 }, people: [],
      subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome, ...extra } as never, NOW);
  };
  const recordedOf = async (f: Fixture, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id)?.recorded;

  it('keeps each no and why for a year, apart from the days done and skipped, and gives a skipped day its reason', async () => {
    const f = await fixture();
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    kept(f, f.run, '2026-10-17', 'Grammar drills', 'skipped', { declined: true, reason: 'I hated it, too dry' });
    kept(f, f.run, '2026-10-16', 'Long run', 'skipped', { reason: 'no time today' });
    kept(f, f.run, '2025-12-01', 'Track session', 'skipped', { declined: true, reason: 'too boring' });
    kept(f, f.run, '2026-10-12', 'Hill repeats', 'skipped', { declined: true });
    // A year and a day ago: no longer its answer.
    kept(f, f.run, '2025-10-18', 'Fartlek', 'skipped', { declined: true, reason: 'I hated it' });
    expect(await recordedOf(f, f.run.id)).toEqual({ done: [], skipped: ['Fri 2026-10-16: Long run (no time today)'],
      said_no: ['Sat 2026-10-17: Grammar drills (I hated it, too dry)', 'Mon 2026-10-12: Hill repeats', 'Mon 2025-12-01: Track session (too boring)'] });
  });

  it('reads the latest ten days recorded, whatever their age, and no more', async () => {
    const f = await fixture();
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    // Twelve Saturdays of runs, the newest on the 17th: the ten newest are read, back to Saturday 15 August.
    for (let week = 0; week < 12; week += 1) kept(f, f.run, new Date(Date.parse('2026-10-17T12:00:00Z') - week * 7 * 86_400_000).toISOString().slice(0, 10), 'Long run', 'done');
    const recorded = await recordedOf(f, f.run.id);
    expect(recorded?.done).toHaveLength(RECORDED_DAYS_MAX);
    expect(recorded?.done[0]).toBe('Sat 2026-10-17: Long run');
    expect(recorded?.done.at(-1)).toBe('Sat 2026-08-15: Long run');
  });

  it('counts a task for it the owner finished as a day done, in the task\'s words, and not another pursuit\'s', async () => {
    const f = await fixture();
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    const shoes = (await f.dispatchers.taskCreate({ title: 'Buy new running shoes', pursuit_ids: [f.run.id] })).task;
    await f.dispatchers.taskMarkDone({ id: shoes.id, completed_at: Date.parse('2026-10-14T18:00:00Z') });
    await f.dispatchers.taskCreate({ title: 'Book a gait analysis', pursuit_ids: [f.run.id] });
    const verbs = (await f.dispatchers.taskCreate({ title: 'Learn ten verbs', pursuit_ids: [f.spanish.id] })).task;
    await f.dispatchers.taskMarkDone({ id: verbs.id, completed_at: Date.parse('2026-10-15T18:00:00Z') });
    expect(await recordedOf(f, f.run.id)).toEqual({ done: ['Wed 2026-10-14: Buy new running shoes (a task)'], skipped: [] });
  });

  it('says what step a morning gave that nothing came of, until something is recorded from that day, and not today\'s', async () => {
    const f = await fixture(); const steps = createPursuitStepOffers(f.db);
    // The run's step, given on Thursday the 15th and carried by the suggestions that went out.
    const given = Date.parse('2026-10-15T07:00:00Z');
    expect(steps.takeUpTo([{ id: f.run.id, every_days: 7 }], given, 'UTC', 1)).toEqual([f.run.id]);
    steps.settle('- Team stand-up at 09:30\n- Long run at 18:00: a good day to start, and you are free from 17:30', () => 'Run a 10k', given, given);
    expect(steps.lastGiven(f.run.id)).toEqual({ at: given, line: '- Long run at 18:00: a good day to start, and you are free from 17:30' });
    // 2026-12-12 (D-342 §68) — read on a morning that offers it a step again: the read lists the pursuits only then.
    offerTheRun(f);
    expect(await recordedOf(f, f.run.id)).toEqual({ done: [], skipped: [],
      no_answer: ['Thu 2026-10-15: - Long run at 18:00: a good day to start, and you are free from 17:30'] });
    // A record from that day on is an answer, a skip as much as a run.
    kept(f, f.run, '2026-10-16', 'Long run', 'skipped', { reason: 'no time today' });
    expect(await recordedOf(f, f.run.id)).toEqual({ done: [], skipped: ['Fri 2026-10-16: Long run (no time today)'] });
    // A step given this morning has had no day to be answered.
    const g = await fixture(); const today = createPursuitStepOffers(g.db);
    today.takeUpTo([{ id: g.run.id, every_days: 7 }], NOW - 60_000, 'UTC', 1);
    today.settle('- Long run at 18:00: a good day to start', () => 'Run a 10k', NOW - 60_000, NOW - 60_000);
    expect(await recordedOf(g, g.run.id)).toBeUndefined();
  });

  it('tells the model what a no and a step left unanswered mean for the next one', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('Read what I said no to before you suggest: after a reason about the day (no time, not in the mood), the same can '
      + 'come again another day; after one about the thing itself (I hated it), suggest something else for that pursuit. A no with no reason '
      + 'means not now. A step I never answered (no_answer) comes again only in other words, or as another step. ');
  });
});

describe('2026-12-06 — a task or a record for several pursuits counts for each, and a pursuit\'s History holds it all (D-342 §37)', () => {
  // The owner: "so there's should be a link exist for the completed task to tag to relevant pursuit(or pursuits if benefit
  // more than one), and the history shows that?", then "go ahead".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const pursuit = async (f: Fixture, name: string, parent?: { id: string }, patch: Partial<Asset> = {}) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      ...(parent ? { belongs_to: parent.id } : {}), ...patch } as never, NOW - DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  /** A record Close the day kept, citing these pursuits. */
  const record = (f: Fixture, on: ReadonlyArray<{ id: string }>, at: number, title: string) => {
    const refs = on.map(each => ({ collection: 'asset', id: each.id }));
    return createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title, when: { from: at, to: at + 3_600_000 }, people: [],
      subjects: refs, evidence: refs, basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, NOW);
  };
  const yoursOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };
  type Page = Awaited<ReturnType<ReturnType<typeof yoursOf>['snapshot']>>;
  const lines = (page: Page) => (page.pursuit_history ?? []).map(line =>
    [line.kind, line.kind === 'record' ? line.episode.title : line.task.title, line.through?.name ?? null]);

  it('counts a task for two pursuits, and a record citing two, as a session on each', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    const law = await pursuit(f, 'Become a lawyer'); const spanish = await pursuit(f, 'Study Spanish');
    const article = (await f.dispatchers.taskCreate({ title: 'Read a law article in Spanish', pursuit_ids: [law.id, spanish.id] })).task;
    await f.dispatchers.taskMarkDone({ id: article.id, completed_at: Date.parse('2026-10-17T19:00:00Z') });
    // 2026-12-12 (D-342 §68) — a morning that offers the 10k a step: the read lists the pursuits only on one that offers a step.
    offerTheRun(f);
    const read = await f.read(runOf(f.managed.schedule_id));
    const marked = read.filter(item => item.suggest_step && ['Become a lawyer', 'Study Spanish'].includes(String(item.what.value)));
    expect(marked).toEqual([]);
    // The morning reads it on each, the second as much as the first.
    for (const each of [law, spanish]) {
      expect(read.find(item => item.ref.id === each.id)?.recorded).toEqual({ done: ['Sat 2026-10-17: Read a law article in Spanish (a task)'], skipped: [] });
    }
    for (const each of [law, spanish]) {
      const page = await yours.snapshot({ asset_id: each.id });
      expect(page.pursuit_activity?.[each.id]).toEqual({ last_on: '2026-10-17', days_30: 1 });
      expect(lines(page)).toEqual([['task', 'Read a law article in Spanish', null]]);
    }
    // A record citing both is on both pages.
    record(f, [law, spanish], Date.parse('2026-10-18T18:00:00Z'), 'Watched a trial in Spanish');
    expect(lines(await yours.snapshot({ asset_id: spanish.id }))[0]).toEqual(['record', 'Watched a trial in Spanish', null]);
    expect(lines(await yours.snapshot({ asset_id: law.id }))[0]).toEqual(['record', 'Watched a trial in Spanish', null]);
  });

  it('gives a pursuit one History: its records, its parts\' and its finished tasks, each once, newest first, with the part each came through', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    const top = await pursuit(f, 'Become a lawyer'); const club = await pursuit(f, 'Debate club', top);
    const nerves = await pursuit(f, 'Calm my exam nerves', top, { settings: { sensitive: true } });
    record(f, [top], Date.parse('2026-10-12T18:00:00Z'), 'Read about the courts');
    record(f, [club], Date.parse('2026-10-14T18:00:00Z'), 'Debate practice');
    // Citing the pursuit and its part: one line, the pursuit's own.
    record(f, [top, club], Date.parse('2026-10-16T18:00:00Z'), 'Mock trial');
    // A private part's work is not the open pursuit's.
    record(f, [nerves], Date.parse('2026-10-15T18:00:00Z'), 'Breathing');
    const opening = (await f.dispatchers.taskCreate({ title: 'Write the opening statement', pursuit_ids: [club.id] })).task;
    await f.dispatchers.taskMarkDone({ id: opening.id, completed_at: Date.parse('2026-10-17T19:00:00Z') });
    await f.dispatchers.taskCreate({ title: 'Ask about summer programs', pursuit_ids: [top.id] });
    const page = await yours.snapshot({ asset_id: top.id });
    expect(lines(page)).toEqual([['task', 'Write the opening statement', 'Debate club'], ['record', 'Mock trial', null],
      ['record', 'Debate practice', 'Debate club'], ['record', 'Read about the courts', null]]);
    expect(page).not.toHaveProperty('pursuit_history_more');
    // Two lines at a time, and more.
    const two = await yours.snapshot({ asset_id: top.id, history_limit: 2 });
    expect(lines(two)).toEqual(lines(page).slice(0, 2));
    expect(two.pursuit_history_more).toBe(true);
    // The private part's own page has its own; another asset's page has no History of this kind.
    expect(lines(await yours.snapshot({ asset_id: nerves.id }))).toEqual([['record', 'Breathing', null]]);
    expect(await yours.snapshot({ asset_id: f.insurance.id })).not.toHaveProperty('pursuit_history');
  });
});

describe('2026-12-06 — of the pursuits due the same morning, the tree worked on least these two weeks goes first (D-342 §38)', () => {
  // The owner: "if [law, guitar] -> history of [law, guitar] -> law is too much lately, guitar win this time?".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;

  it('orders by the load of each one\'s tree, then by the one left longest', () => {
    const at = Date.parse('2026-10-19T07:00:00Z');
    const due = (id: string, daysAgo: number, load?: number) => ({ id, every_days: 7, last_done: at - daysAgo * DAY, ...(load !== undefined ? { load } : {}) });
    const before = new Database(':memory:'); const after = new Database(':memory:');
    // Left longest alone: the cases (10 days) and the hearings (9) win over the guitar (8).
    expect(createPursuitStepOffers(before).takeUpTo([due('cases', 10), due('hearings', 9), due('guitar', 8)], at, 'UTC', 2)).toEqual(['cases', 'hearings']);
    // The law tree worked on 14 times these two weeks, the guitar once: the guitar first, then the law step left longest.
    expect(createPursuitStepOffers(after).takeUpTo([due('cases', 10, 14), due('hearings', 9, 14), due('guitar', 8, 1)], at, 'UTC', 2)).toEqual(['guitar', 'cases']);
    before.close(); after.close();
  });

  it('gives the guitar the morning when the law tree was worked on most of the fortnight, whatever waited longest', async () => {
    const f = await fixture();
    const pursuit = async (name: string, parent?: { id: string }, how_often = 'weekly') => {
      const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, settings: { how_often },
        ...(parent ? { belongs_to: parent.id } : {}) } as never, NOW - 30 * DAY);
      await f.occurrences.reconcileAsset(written.id);
      return written;
    };
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const session = (on: { id: string }, daysAgo: number) => {
      const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
      history.saveEpisode({ title: 'Session', when: { from, to: from + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared',
        assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, NOW);
    };
    const law = await pursuit('Become a lawyer');
    const debate = await pursuit('Debate club', law, 'daily'); const cases = await pursuit('Read cases', law); const hearings = await pursuit('Watch hearings', law);
    const guitar = await pursuit('Learn guitar');
    for (let d = 1; d <= 13; d += 1) session(debate, d);
    session(cases, 10); session(hearings, 9); session(guitar, 8);
    // Twenty guitar sessions three to five weeks ago are outside the fortnight.
    for (let d = 15; d <= 34; d += 1) session(guitar, d);
    // The fixture's own Spanish, done yesterday, is not due.
    session(f.spanish, 1);
    const marksOf = async (g: Fixture) => (await g.read(runOf(g.managed.schedule_id)))
      .flatMap(item => item.suggest_step ? [String(item.what.value)] : []).sort();
    // 2026-12-12 (D-342 §57) — the marks carry no order, so the pair marked is the evidence: by the one left longest
    //   alone it would be the cases and the hearings.
    expect(await marksOf(f)).toEqual(['Learn guitar', 'Read cases']);
  });

  it('counts a tree\'s finished tasks as its work, and a skipped session as none', async () => {
    const f = await fixture();
    const make = async (name: string, parent?: { id: string }) => {
      const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, settings: { how_often: 'weekly' },
        ...(parent ? { belongs_to: parent.id } : {}) } as never, NOW - 30 * DAY);
      await f.occurrences.reconcileAsset(written.id);
      return written;
    };
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const session = (on: { id: string }, daysAgo: number, outcome: 'done' | 'skipped' = 'done') => {
      const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
      history.saveEpisode({ title: 'Session', when: { from, to: from + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared',
        assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome } as never, NOW);
    };
    const law = await make('Become a lawyer'); const cases = await make('Read cases', law); const guitar = await make('Learn guitar');
    // Law: one session ten days ago and five finished tasks (6). Guitar: three sessions and four skipped (3).
    session(cases, 10);
    for (let k = 0; k < 5; k += 1) {
      const task = (await f.dispatchers.taskCreate({ title: `Brief ${String(k)}`, pursuit_ids: [law.id] })).task;
      await f.dispatchers.taskMarkDone({ id: task.id, completed_at: NOW - (11 + k) * DAY });
    }
    session(guitar, 8); session(guitar, 12); session(guitar, 13);
    for (const d of [9, 10, 11, 12]) session(guitar, d, 'skipped');
    // 2026-12-12 (D-342 §57) — the marks carry no order, so a third tree between the two makes the evidence which two
    //   are marked: a piano worked on four times (4). Tasks not counted, the law (1) and the guitar would be; a skipped
    //   session counted, the piano and the law (the guitar 7).
    const piano = await make('Learn piano');
    for (const d of [8, 9, 11, 13]) session(piano, d);
    session(f.spanish, 1);
    const marks = (await f.read(runOf(f.managed.schedule_id))).flatMap(item => item.suggest_step ? [String(item.what.value)] : []).sort();
    // The law tree's last session was ten days ago and its tasks earlier, so the top is due as well as its part.
    expect(marks).toEqual(['Learn guitar', 'Learn piano']);
  });
});

describe('2026-12-06 — a milestone is a dated part: no steps, its date read, its tree first when it is near, and a path on the page (D-342 §39)', () => {
  // The owner: "yes go ahead", to milestones as dated parts, the page's path, ideas from the model and a date's urgency.
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const make = async (f: Fixture, name: string, patch: Partial<Asset> & { parent?: { id: string } } = {}) => {
    const { parent, ...rest } = patch;
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, ...(parent ? { belongs_to: parent.id } : {}),
      ...rest } as never, NOW - 30 * DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  const session = (f: Fixture, on: { id: string }, daysAgo: number) => {
    const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Session', when: { from, to: from + 3_600_000 }, people: [],
      subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, NOW);
  };
  const marksOf = async (f: Fixture) => (await f.read(runOf(f.managed.schedule_id)))
    .flatMap(item => item.suggest_step ? [String(item.what.value)] : []).sort();

  it('gives a milestone no step of its own, and reads its date and the days left to it', async () => {
    const f = await fixture();
    const school = await make(f, 'Get into law school');
    await make(f, 'Take the LSAT', { parent: school, settings: { milestone: true }, dates: { target_on: '2026-11-30' } });
    session(f, f.spanish, 1);
    const items = await f.read(runOf(f.managed.schedule_id));
    const lsat = items.find(item => item.what.value === 'Take the LSAT')!;
    expect(lsat).toMatchObject({ kind: 'pursuit', milestone: { on: '2026-11-30', days_left: 42 }, part_of: ['Get into law school'] });
    expect(lsat).not.toHaveProperty('suggest_step');
    expect(lsat).not.toHaveProperty('review_milestone');
    expect(await marksOf(f)).not.toContain('Take the LSAT');
  });

  it('puts first the tree with a milestone within six weeks, the nearest first, before the tree worked on least', async () => {
    const at = Date.parse('2026-10-19T07:00:00Z');
    const due = (id: string, load: number, urgent_on?: number) => ({ id, every_days: 7, last_done: at - 8 * DAY, load, ...(urgent_on !== undefined ? { urgent_on } : {}) });
    const db = new Database(':memory:');
    expect(createPursuitStepOffers(db).takeUpTo([due('guitar', 0), due('law', 2, at + 30 * DAY), due('piano', 0, at + 10 * DAY)], at, 'UTC', 2)).toEqual(['piano', 'law']);
    db.close();
    // Through the morning: the law school's LSAT in 32 days puts it before the guitar and the piano, worked on less.
    //   2026-12-12 (D-342 §57) — the marks carry no order, so a third tree due makes the evidence which two are marked.
    const f = await fixture();
    const school = await make(f, 'Get into law school'); await make(f, 'Take the LSAT', { parent: school, settings: { milestone: true }, dates: { target_on: '2026-11-20' } });
    const guitar = await make(f, 'Learn guitar'); const piano = await make(f, 'Learn piano');
    session(f, school, 8); session(f, school, 9); session(f, guitar, 8); session(f, piano, 9); session(f, f.spanish, 1);
    expect(await marksOf(f)).toEqual(['Get into law school', 'Learn piano']);
    // Two months away it is no reason: the guitar and the piano, worked on less, first.
    const g = await fixture();
    const later = await make(g, 'Get into law school'); await make(g, 'Take the LSAT', { parent: later, settings: { milestone: true }, dates: { target_on: '2026-12-20' } });
    // A milestone already let go, two weeks off, is no reason either.
    await make(g, 'A mock trial', { parent: later, settings: { milestone: true }, dates: { target_on: '2026-11-02' }, status: 'retired', attributes: { ended_as: 'let_go' } });
    const strings = await make(g, 'Learn guitar'); const keys = await make(g, 'Learn piano');
    session(g, later, 8); session(g, later, 9); session(g, strings, 8); session(g, keys, 9); session(g, g.spanish, 1);
    expect(await marksOf(g)).toEqual(['Learn guitar', 'Learn piano']);
  });

  it('shows a pursuit\'s path on its page, by date, reached and next, and a milestone\'s own page no step', async () => {
    const f = await fixture();
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const lawyer = await make(f, 'Become a lawyer'); const school = await make(f, 'Get into law school', { parent: lawyer });
    await make(f, 'Join the debate team', { parent: lawyer, settings: { milestone: true }, dates: { target_on: '2026-09-01' }, status: 'retired', attributes: { ended_as: 'reached' } });
    const lsat = await make(f, 'Take the LSAT', { parent: school, settings: { milestone: true }, dates: { target_on: '2028-06-10' } });
    await make(f, 'Pass the bar', { parent: lawyer, settings: { milestone: true }, dates: { target_on: '2032-07-30' } });
    await make(f, 'A summer at a law firm', { parent: school, settings: { milestone: true } });
    const page = await yours.snapshot({ asset_id: lawyer.id });
    expect(page.pursuit_milestones).toBe(true);
    expect(page.pursuit_path).toEqual([
      { id: expect.any(String), name: 'Join the debate team', on: '2026-09-01', status: 'reached' },
      { id: lsat.id, name: 'Take the LSAT', on: '2028-06-10', status: 'ahead', next: true, through: { id: school.id, name: 'Get into law school' } },
      { id: expect.any(String), name: 'Pass the bar', on: '2032-07-30', status: 'ahead' },
      { id: expect.any(String), name: 'A summer at a law firm', status: 'ahead', through: { id: school.id, name: 'Get into law school' } }]);
    expect((await yours.snapshot({ asset_id: lsat.id })).pursuit_schedule?.step).toEqual({ off: 'milestone' });
    // Added from the page, as the Path's field adds one.
    const added = await yours.command({ action: 'asset.create', class_id: PURSUIT_CLASS_ID, input: { name: 'Write a law school essay', belongs_to: lawyer.id,
      settings: { milestone: true }, dates: { target_on: '2027-11-01' }, idempotency_key: 'yours:essay' } } as never,
      { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' } as ExecutionSource);
    expect(added).not.toHaveProperty('failed');
    expect((await yours.snapshot({ asset_id: lawyer.id })).pursuit_path?.map(row => [row.name, row.on ?? null, row.next ?? false]))
      .toEqual([['Join the debate team', '2026-09-01', false], ['Write a law school essay', '2027-11-01', true], ['Take the LSAT', '2028-06-10', false],
        ['Pass the bar', '2032-07-30', false], ['A summer at a law firm', null, false]]);
  });

  it('tells the model what a milestone is and what a step toward a near one may say', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('A pursuit with milestone is a dated checkpoint on the path of the pursuits it is part of: never a step of its own; when it '
      + 'is near (its milestone days_left), a step toward it may say so in a few words ("…, the LSAT in 5 weeks"). ');
  });
});

describe('2026-12-06 — a milestone idea comes from the model, for a pursuit not yet started too, with the path it is on (D-342 §40)', () => {
  // The owner: "I think that should entirely comes from the model not by recued's prompt, which means how the model see
  // the progress would influence the next suggestion"; of a teen with no start of their own: "the first one comes from
  // model"; then "yes go ahead", to ideas from the model.
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const write = async (f: Fixture, name: string, at: number, patch: Partial<Asset> = {}) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, ...patch } as never, at);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  const markOf = async (f: Fixture, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id)?.review_milestone;

  it('offers a pursuit with no progress and no Where I am a week after it was made, with the milestones reached on its path', async () => {
    const f = await fixture();
    const lawyer = await write(f, 'Become a lawyer', NOW - 8 * DAY);
    // Its part, made two days ago, is not yet a week old: the lawyer's is the idea offered.
    const school = await write(f, 'Get into law school', NOW - 2 * DAY, { belongs_to: lawyer.id });
    await write(f, 'Join the debate team', NOW - 8 * DAY, { belongs_to: lawyer.id, settings: { milestone: true }, dates: { target_on: '2026-09-01' },
      status: 'retired', attributes: { ended_as: 'reached' } });
    await write(f, 'Win a school debate', NOW - 8 * DAY, { belongs_to: school.id, settings: { milestone: true }, dates: { target_on: '2026-10-01' },
      status: 'retired', attributes: { ended_as: 'reached' } });
    // Let go, and ahead: neither is a milestone reached.
    await write(f, 'A mock trial', NOW - 8 * DAY, { belongs_to: lawyer.id, settings: { milestone: true }, dates: { target_on: '2026-10-10' },
      status: 'retired', attributes: { ended_as: 'let_go' } });
    await write(f, 'Take the LSAT', NOW - 8 * DAY, { belongs_to: school.id, settings: { milestone: true }, dates: { target_on: '2028-06-10' } });
    expect(await markOf(f, lawyer.id)).toEqual({ reached: ['Win a school debate (2026-10-01)', 'Join the debate team (2026-09-01)'] });
  });

  it('waits a week for a pursuit just made', async () => {
    const f = await fixture();
    const lawyer = await write(f, 'Become a lawyer', NOW - 3 * DAY);
    expect(await markOf(f, lawyer.id)).toBeUndefined();
    clock.at = NOW + 4 * DAY;
    expect(await markOf(f, lawyer.id)).toBe(true);
  });

  it('counts a pursuit brought in with years of progress as old as its first progress, not the day it was made', async () => {
    const f = await fixture();
    // Made two days ago, its lessons on file since two years back.
    const cello = await write(f, 'Learn cello', NOW - 2 * DAY, { readings: { progress: { value: 40, unit: 'lessons', as_of: NOW - 2 * DAY, evidence: [] } } });
    f.work.writeAsset({ id: cello.id, source_id: 'recued.asset', source: owner, readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - 730 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    f.work.writeAsset({ id: cello.id, source_id: 'recued.asset', source: owner, readings: { progress: { value: 40, unit: 'lessons', as_of: NOW - 2 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    expect(await markOf(f, cello.id)).toBe(true);
  });

  it('never offers a milestone an idea of its own, though it is long-term and old enough', async () => {
    const f = await fixture();
    // Its pursuit is a day old; the milestone, two years out, was made two weeks ago.
    const lawyer = await write(f, 'Become a lawyer', NOW - DAY);
    const bar = await write(f, 'Pass the bar', NOW - 14 * DAY, { belongs_to: lawyer.id, settings: { milestone: true }, dates: { target_on: '2032-07-30' } });
    const items = await f.read(runOf(f.managed.schedule_id));
    expect(items.find(item => item.ref.id === bar.id)).not.toHaveProperty('review_milestone');
    expect(items.filter(item => item.review_milestone)).toEqual([]);
  });
});

describe('2026-12-07 — a pursuit offered a step reads where it stands against a number to reach by a day (D-342 §42)', () => {
  // The owner: "if the model is seeing enough of context: a two hour out of 30 hour piano practice with 10 more days to
  // Xmas, it is logical to push more right?", then "do slice 1". The read gives the numbers; the request's words are slice 2.
  const DAY = 86_400_000;
  /** Piano practice counted in hours: `target` (30 hours) by 29 October, ten days off; none on file `ago[0]` days ago
   *  (eleven), 2 hours `ago[1]` days ago (yesterday). */
  const practice = (f: Awaited<ReturnType<typeof fixture>>, settings: Record<string, unknown> = { how_often: 'daily' }, target = '30 hours',
    ago: readonly [number, number] = [11, 1]) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Practise piano', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2026-10-29' }, attributes: { target, why: 'To play for my family' }, settings,
      readings: { progress: { value: 0, unit: 'hours', as_of: NOW - ago[0] * DAY, evidence: [] } } } as never, NOW - ago[0] * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 2, unit: 'hours', as_of: NOW - ago[1] * DAY, evidence: [] } } } as never, NOW - ago[1] * DAY);
  };
  const FAR = { unit: 'hours', by: '2026-10-29', days_left: 10, state: 'far_behind', to_go: 28, needed: { value: 2.8, per: 'day' },
    so_far: { value: 0.2, per: 'day', since: '2026-10-08' } };
  const itemOf = async (f: Awaited<ReturnType<typeof fixture>>, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id);

  // 2026-12-11 (D-342 §55; the owner: "I dont know if thresholds looks like a setting because we cannot assume") — once
  //   for each target and date: the owner's answer stands (was: again each week).
  it('gives the pace with the step, and far behind an offer of a smaller goal: held through the run, then not again for that target and date', async () => {
    const f = await fixture();
    const piano = practice(f);
    expect(await itemOf(f, piano.id)).toMatchObject({ suggest_step: { how_often: 'daily' }, pace: { ...FAR, offer_smaller: true } });
    // A second read of the same run: the same offer.
    clock.at = NOW + 10 * 60_000;
    expect((await itemOf(f, piano.id))?.pace).toEqual({ ...FAR, offer_smaller: true });
    // The next morning: a step and a pace, still far behind, and no offer.
    clock.at = NOW + DAY;
    const next = await itemOf(f, piano.id);
    expect(next).toMatchObject({ suggest_step: {}, pace: { state: 'far_behind', days_left: 9, needed: { value: 3.11, per: 'day' } } });
    expect(next?.pace).not.toHaveProperty('offer_smaller');
    // A week after the offer, the goal kept: still far behind, and not asked again.
    clock.at = NOW + 7 * DAY;
    const week = await itemOf(f, piano.id);
    expect(week?.pace).toMatchObject({ state: 'far_behind', days_left: 3 });
    expect(week?.pace).not.toHaveProperty('offer_smaller');
    // The owner moves the date: still far behind with it, and asked once.
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, dates: { target_on: '2026-11-30' } } as never, clock.at);
    clock.at = NOW + 8 * DAY;
    expect((await itemOf(f, piano.id))?.pace).toMatchObject({ by: '2026-11-30', state: 'far_behind', offer_smaller: true });
    clock.at = NOW + 9 * DAY;
    expect((await itemOf(f, piano.id))?.pace).not.toHaveProperty('offer_smaller');
  });

  it('offers no smaller goal to a pursuit on track, even on its first morning', async () => {
    const f = await fixture();
    // 4 hours by the 29th: 2 to go in ten days, 0.2 a day, the pace so far.
    const piano = practice(f, { how_often: 'daily' }, '4 hours');
    expect((await itemOf(f, piano.id))?.pace).toEqual({ unit: 'hours', by: '2026-10-29', days_left: 10, state: 'on_track', to_go: 2,
      needed: { value: 0.2, per: 'day' }, so_far: { value: 0.2, per: 'day', since: '2026-10-08' } });
  });

  it('gives no numbers when the number on file is over two weeks older than work since: a part\'s progress counts', async () => {
    const f = await fixture();
    // 2 hours entered twenty days ago; the piece it is learning for moved two days ago.
    const piano = practice(f, { how_often: 'daily' }, '30 hours', [30, 20]);
    f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn the Christmas piece', class_id: PURSUIT_CLASS_ID,
      belongs_to: piano.id, readings: { progress: { value: 1, unit: 'pieces', as_of: NOW - 2 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    expect((await itemOf(f, piano.id))?.pace).toEqual({ unit: 'hours', by: '2026-10-29', days_left: 10, state: 'not_current' });
  });

  it('gives none to a pursuit not offered a step this morning, or to a race, which is reached on its day', async () => {
    const f = await fixture();
    // On Tuesdays only: Monday's read offers it no step, so it reads no pace.
    const piano = practice(f, { how_often: 'daily', days: ['tue'] });
    const race = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Run a half marathon',
      class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-04-11' }, settings: { how_often: 'daily' },
      readings: { progress: { value: 13, unit: 'km', as_of: NOW - 10 * DAY, evidence: [] } } } as never, NOW - 10 * DAY);
    const monday = await f.read(runOf(f.managed.schedule_id));
    expect(monday.find(item => item.ref.id === piano.id)).not.toHaveProperty('suggest_step');
    expect(monday.find(item => item.ref.id === piano.id)).not.toHaveProperty('pace');
    expect(monday.find(item => item.ref.id === race.id)).toHaveProperty('suggest_step');
    expect(monday.find(item => item.ref.id === race.id)).not.toHaveProperty('pace');
    clock.at = NOW + DAY;
    expect(await itemOf(f, piano.id)).toMatchObject({ suggest_step: {}, pace: { state: 'far_behind', offer_smaller: true } });
  });

  it('reaches the model as built, through the tool and the privacy egress', async () => {
    const f = await fixture();
    practice(f);
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'suggestions-session', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('"pace":{"unit":"hours","by":"2026-10-29","days_left":10,"state":"far_behind","to_go":28,"needed":{"value":2.8,"per":"day"},'
      + '"so_far":{"value":0.2,"per":"day","since":"2026-10-08"},"offer_smaller":true}');
  });

  // 2026-12-07 (slice 2; the owner: "do slice 2") — the words, as replayed on the season's mornings (D-342 §42).
  it('tells the model what a marked pursuit\'s pace does to its line, and to offer a smaller goal only when marked', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    const words = 'A marked pursuit with pace has a number to reach by a day: pace gives what is left (to_go, in its unit), '
      + 'the days left, what they need a day or a week (needed), what my own numbers show I have done (so_far), '
      + 'and where that leaves me (state). On its line, after why it is due: on_track, nothing more, or that I am '
      + 'on track; behind or far_behind, make the step itself a little bigger than usual (such as a longer '
      + 'session, naming no length the read does not give) and say in a few words what is left and the days left; '
      + 'unknown, what the days left need, as needed gives it, never that I am behind; not_current, nothing of '
      + 'it. With offer_smaller, and only then, give a line of its own right after the step, as "- <the pursuit>: '
      + '<needed> <its unit> a <day or week> by <its day> is more than twice your <so_far> so far; would you '
      + 'rather aim for less by then, or a later date?", for me to decide. Pace never adds a step, and after a '
      + 'bad night it changes nothing: one gentle step, with no bigger step and no offer.';
    expect(prompt).toContain(words);
    // After what a part says it works toward, and before the noes: what the marked pursuit's own line holds.
    expect(prompt.indexOf(words)).toBeGreaterThan(prompt.indexOf('toward becoming a lawyer"). '));
    expect(prompt.indexOf(words)).toBeLessThan(prompt.indexOf('Read what I said no to'));
  });

  it('gives no pace the morning a pursuit is offered a milestone idea, and the next morning gives it, with its offer', async () => {
    const f = await fixture();
    // 100 books by mid-2028, over a year out: ten on file two hundred days ago, eleven yesterday. Far behind, and long
    // enough to be offered a milestone idea, which the morning gives that pursuit instead.
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Read 100 books', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2028-06-30' }, attributes: { target: '100 books' }, settings: { how_often: 'daily' },
      readings: { progress: { value: 10, unit: 'books', as_of: NOW - 200 * DAY, evidence: [] } } } as never, NOW - 200 * DAY);
    const books = f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 11, unit: 'books', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    const first = await itemOf(f, books.id);
    expect(first).toMatchObject({ review_milestone: true, suggest_step: { how_often: 'daily' } });
    expect(first).not.toHaveProperty('pace');
    clock.at = NOW + DAY;
    const next = await itemOf(f, books.id);
    expect(next).not.toHaveProperty('review_milestone');
    expect(next?.pace).toMatchObject({ state: 'far_behind', unit: 'books', offer_smaller: true });
  });

  it('counts the page\'s days on the owner\'s clock (slice 3)', async () => {
    const f = await fixture('Asia/Tokyo');
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'Asia/Tokyo' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const piano = practice(f);
    // 16:00 UTC on the 19th is 01:00 on the 20th in Tokyo: nine days to the 29th there, ten in UTC.
    clock.at = Date.parse('2026-10-19T16:00:00Z');
    expect((await yours.snapshot({ asset_id: piano.id })).pursuit_schedule?.pace).toMatchObject({ days_left: 9, needed: { value: 3.11, per: 'day' } });
  });

  it('gives a pursuit\'s page its pace on any day, without the morning\'s offer (slice 3)', async () => {
    const f = await fixture();
    // As the composition root binds them: the Yours service beside the fixture's scheduler.
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const page = async (id: string) => (await yours.snapshot({ asset_id: id })).pursuit_schedule;
    const piano = practice(f);
    expect((await page(piano.id))?.pace).toEqual(FAR);
    // On Tuesdays only, read on a Monday: no step this morning, and the page says it all the same.
    const tuesdays = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn Spanish on Tuesdays',
      class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-11-30' }, attributes: { target: '20 units' }, settings: { how_often: 'daily', days: ['tue'] },
      readings: { progress: { value: 6, unit: 'units', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    expect((await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === tuesdays.id)).not.toHaveProperty('pace');
    expect((await page(tuesdays.id))?.pace).toEqual({ unit: 'units', by: '2026-11-30', days_left: 42, state: 'unknown', to_go: 14,
      needed: { value: 2.33, per: 'week' } });
    // A race keeps no target: no pace on its page either.
    const race = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Run a half marathon', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2027-04-11' }, readings: { progress: { value: 13, unit: 'km', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    expect(await page(race.id)).not.toHaveProperty('pace');
    // A number older than the work since: the page says so, with no numbers.
    const stale = practice(f, { how_often: 'daily' }, '30 hours', [30, 20]);
    f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn the Christmas piece', class_id: PURSUIT_CLASS_ID,
      belongs_to: stale.id, readings: { progress: { value: 1, unit: 'pieces', as_of: NOW - 2 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    expect((await page(stale.id))?.pace).toEqual({ unit: 'hours', by: '2026-10-29', days_left: 10, state: 'not_current' });
  });
});

describe('2026-12-07 — a pursuit\'s page says how it has gone, and the model is told nothing of it (D-342 §43)', () => {
  // The owner, of a summary on each pursuit: "I do have concerns that it will backfire and steer model in unexpected way",
  // then "go": on the pursuit's page, for the owner alone.
  const DAY = 86_400_000;
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** An owner's closing record on a pursuit, as `episode.record` keeps it. */
  const save = (f: Fixture, id: string, iso: string, outcome: 'done' | 'skipped', extra: { declined?: true; reason?: string } = {}, also?: string) => {
    const refs = [id, ...(also ? [also] : [])].map(each => ({ collection: 'asset', id: each })); const from = Date.parse(iso);
    return createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Practised', when: { from, to: from + 3_600_000 }, people: [],
      subjects: refs, evidence: refs, basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome, ...extra } as never, NOW);
  };

  it('counts its records, its parts\' and its finished tasks on its own page, and the read for the model carries none of it', async () => {
    const f = await fixture();
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const owner = { kind: 'owner', ref: 'owner' };
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Learn piano', class_id: PURSUIT_CLASS_ID } as never, NOW - 60 * DAY);
    const piece = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Learn the Christmas piece', class_id: PURSUIT_CLASS_ID,
      belongs_to: piano.id } as never, NOW - 30 * DAY);
    save(f, piano.id, '2026-09-01T18:00:00Z', 'done');
    save(f, piano.id, '2026-10-10T18:00:00Z', 'done');
    // A part's work counts for the pursuit above it (§34).
    save(f, piece.id, '2026-10-12T18:00:00Z', 'done');
    save(f, piano.id, '2026-10-14T18:00:00Z', 'skipped', { reason: 'no time' });
    save(f, piano.id, '2026-10-15T18:00:00Z', 'skipped', { declined: true, reason: 'tired of scales' });
    // A no kept on both the pursuit and its part (§37): read under each, counted once.
    save(f, piano.id, '2026-10-16T18:00:00Z', 'skipped', { declined: true, reason: 'no carols yet' }, piece.id);
    const lesson = (await f.dispatchers.taskCreate({ title: 'Book a lesson', pursuit_ids: [piano.id] })).task;
    await f.dispatchers.taskMarkDone({ id: lesson.id, completed_at: Date.parse('2026-10-18T09:00:00Z') });
    // Monday 19 October: the last two weeks from the 6th.
    expect((await yours.snapshot({ asset_id: piano.id })).pursuit_outline)
      .toEqual({ pursuit_id: piano.id, sessions: 4, since: '2026-09-01', recent: 3, declined: 2, skipped: 1 });
    // All of it, not only the History lines a read gives.
    const short = await yours.snapshot({ asset_id: piano.id, history_limit: 2 } as never);
    expect(short.pursuit_history).toHaveLength(2);
    expect(short.pursuit_outline).toMatchObject({ sessions: 4, declined: 2, skipped: 1 });
    // The part's own page counts its own.
    expect((await yours.snapshot({ asset_id: piece.id })).pursuit_outline).toEqual({ pursuit_id: piece.id, sessions: 1, since: '2026-10-12', recent: 1,
      declined: 1, skipped: 0 });
    // Nothing recorded: none.
    const quiet = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Learn to sing', class_id: PURSUIT_CLASS_ID } as never, NOW - DAY);
    expect(await yours.snapshot({ asset_id: quiet.id })).not.toHaveProperty('pursuit_outline');
    // The morning's read lists the pursuit, with none of the counts.
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === piano.id);
    expect(item).toBeDefined();
    expect(Object.keys(item!)).not.toContain('pursuit_outline');
    expect(JSON.stringify(item)).not.toMatch(/"(sessions|declined|outline)"/u);
  });
});

describe('2026-12-08 — a step is shaped by why I do it, with no case named (D-342 §44)', () => {
  // The owner: "will that added example steer model differently? its not much different than without the example but I am
  //   worry that the example is already an answer to a suggestion", then "go". The step's purpose, not an example of a case:
  //   replayed, an example's lines came back in its words, and an example caps a stronger model at the answer it gives.
  const PURPOSE = 'Shape each step from what I recorded, how long it has been and why I do it, as a good coach would for me today, so that I '
    + 'am likely to do it and it moves me toward why I do it: how much to do and what, not only when. ';
  const promptOf = () => agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);

  it('asks for how much and what by the step\'s purpose, once, right after why a step is due and before part_of', () => {
    const prompt = promptOf();
    expect(prompt.split(PURPOSE)).toHaveLength(2);
    const at = prompt.indexOf(PURPOSE); const due = 'and you are free from 10:30"). ';
    expect(prompt.slice(at - due.length, at)).toBe(due);
    expect(prompt.slice(at + PURPOSE.length).startsWith('A marked pursuit with part_of')).toBe(true);
  });

  it('names no case and no answer for one, which the model would give back in its words', () => {
    const prompt = promptOf();
    for (const answer of ['after a long gap', 'way back in', 'small, easy', 'never a push', 'the next stage', 'what I would enjoy', 'for its own sake']) {
      expect(prompt).not.toContain(answer);
    }
  });
});

describe('2026-12-08 — a pursuit the owner takes off: How often Off, and Milestone ideas off (D-342 §47)', () => {
  // The owner: "I think whether a pursuit is off the shelf is entirely up to the user as long as user is able to take it off",
  //   then "do the suggested order": How often gets Off, and a pursuit a switch for its milestone ideas.
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const yoursOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };
  const read = async (f: Fixture) => f.read(runOf(f.managed.schedule_id));
  const set = (f: Fixture, id: string, settings: Record<string, unknown>) =>
    f.work.writeAsset({ id, source_id: 'recued.asset', source: owner, settings } as never, clock.at);

  it('reads Off and Milestone ideas from a pursuit\'s settings, each on when unset', () => {
    expect(pursuitHowOften({ how_often: 'off' })).toBe(PURSUIT_OFF);
    expect(pursuitCadence({ how_often: 'off' })).toBeUndefined();
    expect(pursuitCadence({})).toBe('weekly');
    expect(pursuitCadence({ how_often: 'daily' })).toBe('daily');
    expect(pursuitMilestoneIdeas({})).toBe(true);
    expect(pursuitMilestoneIdeas({ milestone_ideas: true })).toBe(true);
    expect(pursuitMilestoneIdeas({ milestone_ideas: false })).toBe(false);
  });

  it('offers no step to a pursuit whose How often is Off, which the read still lists, and one again once it is back on', async () => {
    const f = await fixture();
    // The 10k is weekly, and due on Monday the 26th.
    set(f, f.run.id, { how_often: 'off' });
    // 2026-12-12 (D-342 §68) — guitar is due that morning: the read lists the pursuits only on one that offers a step.
    await guitarDue(f);
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    const off = await read(f);
    expect(off.filter(item => item.suggest_step !== undefined).map(item => item.what.value)).toEqual(['Learn guitar']);
    expect(off.find(item => item.ref.id === f.run.id)).toMatchObject({ kind: 'pursuit' });
    set(f, f.run.id, { how_often: 'weekly' });
    // A run an hour later (an offer holds for the run that took it).
    clock.at += STEP_OFFER_HOLD_MS;
    expect((await read(f)).filter(item => item.suggest_step !== undefined).map(item => item.what.value)).toEqual(['Run a 10k']);
  });

  it('says on its page that none comes while it is Off, its step and its evening, before any other reason', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    const base = { now: Date.parse('2026-11-10T08:00:00Z'), time_zone: 'UTC', suggestions: 'on' as const, close_day: true };
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'off', evening: true }) })).toMatchObject({
      step: { off: 'how_often_off' }, evening: { off: 'how_often_off' } });
    // Its own Off says more than the suggestions or Close the day being off.
    expect(pursuitSchedule({ ...base, suggestions: 'off', close_day: false, asset: asset({ how_often: 'off', evening: true }) })).toMatchObject({
      step: { off: 'how_often_off' }, evening: { off: 'how_often_off' } });
    // No evening line without Ask me in the evening, as before.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'off' }) })).not.toHaveProperty('evening');
  });

  it('never marks for a milestone idea a pursuit whose Milestone ideas are off, nor gives its page a day for one; on, it does', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    // A week old: an idea can come (§40).
    const lawyer = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Become a lawyer', class_id: PURSUIT_CLASS_ID,
      settings: { milestone_ideas: false } } as never, NOW - 8 * DAY);
    await f.occurrences.reconcileAsset(lawyer.id);
    const markOf = async () => (await read(f)).find(item => item.ref.id === lawyer.id)?.review_milestone;
    expect(await markOf()).toBeUndefined();
    expect((await yours.snapshot({ asset_id: lawyer.id })).pursuit_schedule).not.toHaveProperty('milestone');
    set(f, lawyer.id, { milestone_ideas: true });
    expect((await yours.snapshot({ asset_id: lawyer.id })).pursuit_schedule?.milestone).toBeDefined();
    expect(await markOf()).toBe(true);
  });

  it('tells the app it reads both, so the app offers them', async () => {
    const f = await fixture();
    expect((await yoursOf(f).snapshot({ asset_id: f.run.id })).pursuit_off).toBe(true);
  });
});

describe('2026-12-08 — the morning reads where a pursuit is done (D-342 §48)', () => {
  // The owner: "some activities require travel time, so two hour gap is mostly not a good place to fill a suggestion, but
  //   then if the activity is horse back riding in user's own mansion stable with forest, that two hour gap is fillable".
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const ride = (f: Fixture, anchors: unknown[] = []) => f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Horse riding',
    class_id: PURSUIT_CLASS_ID, settings: { how_often: 'weekly' }, anchors } as never, NOW);
  const whereOf = async (f: Fixture, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id)?.where.value;

  // Read since D-325 for any thing with a place (`sources.ts`): §48 gives a pursuit one, and this keeps the morning reading it.
  it('gives the morning a pursuit\'s place as its where, and none to a pursuit without one', async () => {
    const f = await fixture();
    const away = ride(f, [{ kind: 'place', name: "Oakfield Riding School, 40 minutes' drive" }]);
    expect(await whereOf(f, away.id)).toMatchObject({ name: "Oakfield Riding School, 40 minutes' drive" });
    const home = ride(f);
    expect(await whereOf(f, home.id)).toBeNull();
  });
});

describe('2026-12-08 — a pursuit the owner said no to until a day comes up again on that day (D-342 §51)', () => {
  // The owner: "is the dated pause just like a bad day or dont feel like doing on closing just more specific so it can ride
  //   along with those?", then "go with the chat slice and dated pause". A no with the day, kept by the host.
  const DAY = 86_400_000;
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const history = (f: Fixture) => createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
  const record = (f: Fixture, id: string, iso: string, extra: Record<string, unknown>) => history(f).saveEpisode({ title: 'A run',
    when: { from: Date.parse(iso), to: Date.parse(iso) + 3_600_000 }, people: [], subjects: [{ collection: 'asset', id }], evidence: [{ collection: 'asset', id }],
    basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], ...extra } as never, Date.parse(iso) + 3_600_000);
  const no = (f: Fixture, id: string, iso: string, until: string) => record(f, id, iso, { outcome: 'skipped', declined: true, reason: 'too busy', until });
  const steps = async (f: Fixture) => (await f.read(runOf(f.managed.schedule_id))).filter(item => item.suggest_step !== undefined).map(item => item.what.value);
  const yoursOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };
  const episode = (iso: string, extra: Record<string, unknown>) => ({ when: { from: Date.parse(iso), to: Date.parse(iso) }, ...extra }) as never;
  const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

  it('is paused until the latest no that names a day, unless something was done of it after that no', () => {
    const late = episode('2026-10-20T18:00:00Z', { declined: true, until: '2026-11-02' });
    const early = episode('2026-10-10T18:00:00Z', { declined: true, until: '2026-12-01' });
    expect(pursuitPausedUntil([late, early], '2026-10-26', dayOf)).toBe('2026-11-02');
    expect(pursuitPausedUntil([late], '2026-11-02', dayOf)).toBeUndefined();
    expect(pursuitPausedUntil([episode('2026-10-20T18:00:00Z', { declined: true })], '2026-10-26', dayOf)).toBeUndefined();
    expect(pursuitPausedUntil([late], '2026-10-26', dayOf, '2026-10-22')).toBeUndefined();
    expect(pursuitPausedUntil([late], '2026-10-26', dayOf, '2026-10-20')).toBe('2026-11-02');
    expect(pursuitPausedUntil([], '2026-10-26', dayOf)).toBeUndefined();
  });

  it('says on its page the day it comes up again: its step, its evening and its milestone idea no earlier', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    const base = { now: Date.parse('2026-11-10T08:00:00Z'), time_zone: 'UTC', suggestions: 'on' as const, close_day: true, paused_until: '2026-12-01' };
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'daily', evening: true }), milestone: { at: Date.parse('2026-11-12T00:00:00Z') } as never }))
      .toMatchObject({ step: { from: '2026-12-01', paused_until: '2026-12-01' }, evening: { from: '2026-12-01', paused_until: '2026-12-01' },
        milestone: { from: '2026-12-01' } });
  });

  it('offers no step until the day its no names, says so on its page and in the read, and offers one that day', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    // The 10k is weekly, done on Monday the 19th and due on the 26th; on Tuesday the 20th the owner said no to it until 2 November.
    no(f, f.run.id, '2026-10-20T18:00:00Z', '2026-11-02');
    // 2026-12-12 (D-342 §68) — guitar is due that morning: the read lists the pursuits only on one that offers a step.
    await guitarDue(f);
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    expect(await steps(f)).toEqual(['Learn guitar']);
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-11-02', paused_until: '2026-11-02' });
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id);
    expect(item?.recorded?.said_no?.[0]).toBe('Tue 2026-10-20: A run (too busy), until 2026-11-02');
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect(await steps(f)).toEqual(['Run a 10k']);
  });

  it('ends when something is done of it after the no, or the no is deleted', async () => {
    const done = await fixture(); const doneYours = yoursOf(done);
    no(done, done.run.id, '2026-10-20T18:00:00Z', '2026-11-02');
    record(done, done.run.id, '2026-10-22T07:00:00Z', { outcome: 'done' });
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    expect((await doneYours.snapshot({ asset_id: done.run.id })).pursuit_schedule?.step).not.toHaveProperty('paused_until');
    const gone = await fixture(); const goneYours = yoursOf(gone);
    const kept = no(gone, gone.run.id, '2026-10-20T18:00:00Z', '2026-11-02');
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    expect((await goneYours.snapshot({ asset_id: gone.run.id })).pursuit_schedule?.step).toMatchObject({ paused_until: '2026-11-02' });
    history(gone).deleteEpisode(kept.id, clock.at);
    expect((await goneYours.snapshot({ asset_id: gone.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-10-26' });
    expect(await steps(gone)).toEqual(['Run a 10k']);
  });

  it('marks no milestone idea while it is paused', async () => {
    const f = await fixture();
    const lawyer = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Become a lawyer',
      class_id: PURSUIT_CLASS_ID } as never, NOW - 8 * DAY);
    await f.occurrences.reconcileAsset(lawyer.id);
    no(f, lawyer.id, '2026-10-18T18:00:00Z', '2026-11-30');
    const mark = async () => (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === lawyer.id)?.review_milestone;
    expect(await mark()).toBeUndefined();
    clock.at = Date.parse('2026-11-30T06:00:00Z');
    expect(await mark()).toBe(true);
  });

  // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — a pause ended before its day (`settings.pause_lifted_at`): a
  //   no written before then holds nothing off, and one written after holds the pursuit off again.
  it('is not paused by a no written before the owner ended the pause, and is by one written after', () => {
    const no = (iso: string, written: string) => episode(iso, { declined: true, until: '2026-11-30', updated_at: Date.parse(written) });
    const lifted = Date.parse('2026-10-22T09:00:00Z');
    expect(pursuitPausedUntil([no('2026-10-20T18:00:00Z', '2026-10-20T19:00:00Z')], '2026-10-26', dayOf)).toBe('2026-11-30');
    expect(pursuitPausedUntil([no('2026-10-20T18:00:00Z', '2026-10-20T19:00:00Z')], '2026-10-26', dayOf, undefined, lifted)).toBeUndefined();
    expect(pursuitPausedUntil([no('2026-10-22T18:00:00Z', '2026-10-22T19:00:00Z')], '2026-10-26', dayOf, undefined, lifted)).toBe('2026-11-30');
    // Written after, though of a day before.
    expect(pursuitPausedUntil([no('2026-10-20T18:00:00Z', '2026-10-23T08:00:00Z')], '2026-10-26', dayOf, undefined, lifted)).toBe('2026-11-30');
  });

  it('offers a step again once the owner ends the pause, its read no longer saying the day, until a later no', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    no(f, f.run.id, '2026-10-20T18:00:00Z', '2026-11-02');
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    expect(await steps(f)).toEqual([]);
    // Ended from Yours on a device whose clock is an hour ahead: held to the server's time.
    await yours.command({ action: 'asset.update', id: f.run.id, patch: { settings: { pause_lifted_at: clock.at + 3_600_000 } } } as never,
      { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' } as ExecutionSource);
    expect(f.work.readAsset(f.run.id)!.settings.pause_lifted_at).toBe(clock.at);
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-10-26' });
    expect(await steps(f)).toEqual(['Run a 10k']);
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id);
    expect(item?.recorded?.said_no?.[0]).toBe('Tue 2026-10-20: A run (too busy)');
    // A no the owner gives after it holds the pursuit off again.
    clock.at = Date.parse('2026-10-27T06:00:00Z');
    no(f, f.run.id, '2026-10-26T18:00:00Z', '2026-11-09');
    expect(await steps(f)).toEqual([]);
  });
});

describe('2026-12-11 — a pursuit paused on its page in Yours (D-342 §53)', () => {
  // The owner: "yes go ahead with 1" — a pursuit's page can end a pause (§52) but could not start one: a pause came only
  //   from telling the chat. Pause on its page keeps the chat's no until a day, through the same closing records.
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const owner = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' } as ExecutionSource;
  const history = (f: Fixture) => createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
  const closingOf = (f: Fixture, zone = 'UTC') => createClosingRecords({ db: f.db, history: history(f), work: f.work, calendars: () => [],
    timeZone: () => zone, now: () => clock.at });
  const yoursOf = (f: Fixture, closing: ReturnType<typeof closingOf> | null = closingOf(f), zone = 'UTC') => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => zone, ...(closing ? { closingRecords: () => closing } : {}) });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };
  const pause = (yours: ReturnType<typeof yoursOf>, id: string, until: unknown, reason?: unknown) =>
    yours.command({ action: 'pursuit.pause', id, until, ...(reason !== undefined ? { reason } : {}) } as never, owner);
  const steps = async (f: Fixture) => (await f.read(runOf(f.managed.schedule_id))).filter(item => item.suggest_step !== undefined).map(item => item.what.value);
  const noes = (f: Fixture, id: string) => history(f).listedEpisodes({ subject: { collection: 'asset', id } }, 50).filter(episode => episode.declined === true);

  it('keeps the chat’s no until a day, so the morning, its read and the page hold it off until that day', async () => {
    const f = await fixture(); const closing = closingOf(f); const yours = yoursOf(f, closing);
    // The 10k is weekly, done on Monday the 19th and due on the 26th; on Tuesday evening the owner pauses it until 2 November.
    clock.at = Date.parse('2026-10-20T18:00:00Z');
    expect(await pause(yours, f.run.id, '2026-11-02', '  moving   house ')).toEqual({ id: f.run.id, message: 'Run a 10k is paused until 2026-11-02.' });
    expect(noes(f, f.run.id)).toEqual([expect.objectContaining({ title: 'Run a 10k', outcome: 'skipped', declined: true, until: '2026-11-02',
      reason: 'moving house', basis: 'declared', storage_reason: 'owner_record', assembly_rule: 'owner_record.v1',
      subjects: [{ collection: 'asset', id: f.run.id }], when: { from: Date.parse('2026-10-20T00:00:00Z'), to: clock.at } })]);
    expect(closing.pausedUntil(f.run.id)).toBe('2026-11-02');
    // 2026-12-12 (D-342 §68) — guitar is due that morning: the read lists the pursuits only on one that offers a step.
    await guitarDue(f);
    clock.at = Date.parse('2026-10-26T06:00:00Z');
    expect(await steps(f)).toEqual(['Learn guitar']);
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-11-02', paused_until: '2026-11-02' });
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id);
    expect(item?.recorded?.said_no?.[0]).toBe('Tue 2026-10-20: Run a 10k (moving house), until 2026-11-02');
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect(await steps(f)).toEqual(['Run a 10k']);
  });

  it('is the chat’s own record of that no: in the same words on the same day, one record, whichever came first', async () => {
    const f = await fixture(); const closing = closingOf(f); const yours = yoursOf(f, closing);
    const day = '2026-10-20'; const served = () => closing.pursuit({ collection: 'asset', id: f.run.id }, day)!;
    clock.at = Date.parse('2026-10-20T08:00:00Z');
    // The chat kept "not today" in the pursuit's name that morning; the page's pause that evening is that no, with its day.
    closing.record({ day, records: [{ title: 'Run a 10k', outcome: 'skipped', declined: true, reason: 'too tired', pursuit: served() }] });
    clock.at = Date.parse('2026-10-20T18:00:00Z');
    await pause(yours, f.run.id, '2026-11-02');
    expect(closing.recorded(day)).toEqual([expect.objectContaining({ title: 'Run a 10k', until: '2026-11-02' })]);
    // Given no why, it keeps the one they gave that morning; given one, it takes it.
    expect(noes(f, f.run.id)).toEqual([expect.objectContaining({ until: '2026-11-02', reason: 'too tired' })]);
    clock.at = Date.parse('2026-10-20T19:00:00Z');
    await pause(yours, f.run.id, '2026-11-09', 'moving house');
    expect(noes(f, f.run.id)).toEqual([expect.objectContaining({ until: '2026-11-09', reason: 'moving house' })]);
    // And the chat's no until a later day, the same evening, is the same record again.
    clock.at = Date.parse('2026-10-20T20:00:00Z');
    closing.record({ day, records: [{ title: 'Run a 10k', outcome: 'skipped', declined: true, until: '2026-11-16', pursuit: served() }] });
    expect(closing.recorded(day)).toEqual([expect.objectContaining({ until: '2026-11-16' })]);
    expect(closing.pausedUntil(f.run.id)).toBe('2026-11-16');
  });

  it('holds it off again after End the pause, its own record saved again the same day too', async () => {
    const f = await fixture(); const closing = closingOf(f); const yours = yoursOf(f, closing);
    clock.at = Date.parse('2026-10-20T18:00:00Z');
    await pause(yours, f.run.id, '2026-11-02');
    clock.at = Date.parse('2026-10-20T19:00:00Z');
    await yours.command({ action: 'asset.update', id: f.run.id, patch: { settings: { pause_lifted_at: clock.at } } } as never, owner);
    expect(closing.pausedUntil(f.run.id)).toBeUndefined();
    clock.at = Date.parse('2026-10-20T20:00:00Z');
    await pause(yours, f.run.id, '2026-11-09');
    expect(noes(f, f.run.id)).toHaveLength(1);
    expect(closing.pausedUntil(f.run.id)).toBe('2026-11-09');
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toMatchObject({ paused_until: '2026-11-09' });
  });

  it('refuses what is not a pursuit worked toward that something brings up, a day it cannot pause until, and a long why, writing nothing', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    clock.at = Date.parse('2026-10-20T18:00:00Z');
    const pursuit = (name: string, extra: Record<string, unknown>) => f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      name, class_id: PURSUIT_CLASS_ID, ...extra } as never, clock.at);
    const piano = pursuit('Learn piano', { settings: { how_often: PURSUIT_OFF } });
    const grade = pursuit('Grade 5 exam', { settings: { milestone: true }, dates: { target_on: '2026-12-01' } });
    // Ended today: the closing records still take a record of it for that day (a late close), so its status refuses.
    const cello = pursuit('Learn the cello', { status: 'retired', attributes: { ended_as: 'let_go' } });
    await expect(pause(yours, f.insurance.id, '2026-11-02')).rejects.toThrow('Car insurance is not a pursuit');
    await expect(pause(yours, f.novel.id, '2026-11-02')).rejects.toThrow('Write a novel has ended: bring it back first');
    await expect(pause(yours, cello.id, '2026-11-02')).rejects.toThrow('Learn the cello has ended: bring it back first');
    await expect(pause(yours, grade.id, '2026-11-02')).rejects.toThrow('Grade 5 exam is a milestone, which has no steps of its own to pause');
    await expect(pause(yours, piano.id, '2026-11-02')).rejects.toThrow('Learn piano\'s How often is Off, so nothing suggests it now');
    await expect(pause(yours, 'missing', '2026-11-02')).rejects.toThrow('Asset not found');
    for (const until of ['2026-10-20', '2026-10-19', '20261102', '2027-10-21', undefined, 20261102]) {
      await expect(pause(yours, f.run.id, until)).rejects.toThrow('Pause it until a day after today, within a year. For longer, set How often to Off.');
    }
    await expect(pause(yours, f.run.id, '2026-11-02', 'x'.repeat(301))).rejects.toThrow('Say why in at most 300 characters');
    await expect(pause(yoursOf(f, null), f.run.id, '2026-11-02')).rejects.toThrow('Pausing a pursuit is not available on this server');
    for (const id of [f.run.id, f.insurance.id, f.novel.id, grade.id, piano.id, cello.id]) expect(noes(f, id)).toEqual([]);
    // A year to the day is the latest, and a blank why is none.
    await pause(yours, f.run.id, '2027-10-20', '   ');
    expect(noes(f, f.run.id)).toEqual([expect.not.objectContaining({ reason: expect.anything() })]);
    expect(noes(f, f.run.id)[0]!.until).toBe('2027-10-20');
  });

  it('counts its day from the owner’s today, not the server’s UTC day', async () => {
    const f = await fixture(); const zone = 'Pacific/Auckland'; const closing = closingOf(f, zone); const yours = yoursOf(f, closing, zone);
    // 18:00 UTC on the 20th is 07:00 on the 21st in Auckland.
    clock.at = Date.parse('2026-10-20T18:00:00Z');
    await expect(pause(yours, f.run.id, '2026-10-21')).rejects.toThrow('Pause it until a day after today');
    await pause(yours, f.run.id, '2026-10-22');
    expect(closing.recorded('2026-10-21', zone)).toEqual([expect.objectContaining({ title: 'Run a 10k', until: '2026-10-22' })]);
  });
});

describe('2026-12-11 — of a pursuit and a part counted in it, a morning offers a step to one (D-342 §54)', () => {
  // The owner: "deal with this in the list of order", of "a pursuit and one of its parts can both get a step the same
  //   morning" (§34's open item): a session on the part is one on the pursuit, so a step for each asked for it twice.
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;

  it('takes the first of the two in the morning’s order, the other on a later morning, and two parts side by side both', () => {
    const at = Date.parse('2026-10-19T07:00:00Z');
    const due = (id: string, daysAgo: number, counted_parts?: string[]) => ({ id, every_days: 7, last_done: at - daysAgo * DAY,
      ...(counted_parts ? { counted_parts } : {}) });
    const db = new Database(':memory:'); const offers = createPursuitStepOffers(db);
    // Moving to Madrid, left 20 days, counts its Spanish (15) and its flat hunt (12); the piano stands alone (10).
    const morning = [due('move', 20, ['spanish', 'flat']), due('spanish', 15), due('flat', 12), due('piano', 10)];
    expect(offers.takeUpTo(morning, at, 'UTC', 2)).toEqual(['move', 'piano']);
    // The next morning the move and the piano were asked about: the two parts, side by side, both come.
    expect(offers.takeUpTo(morning, at + DAY, 'UTC', 2)).toEqual(['spanish', 'flat']);
    // A part left longer than its pursuit takes the morning, and the pursuit waits behind one that stands alone.
    const other = new Database(':memory:');
    expect(createPursuitStepOffers(other).takeUpTo([due('move', 8, ['spanish']), due('spanish', 25), due('piano', 7)], at, 'UTC', 2))
      .toEqual(['spanish', 'piano']);
    db.close(); other.close();
  });

  it('marks one of a pursuit and its part in the morning’s read, and both of two parts side by side', async () => {
    const pursuit = async (f: Fixture, name: string, parent?: { id: string }) => {
      const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, settings: { how_often: 'weekly' },
        ...(parent ? { belongs_to: parent.id } : {}) } as never, NOW - 30 * DAY);
      await f.occurrences.reconcileAsset(written.id);
      return written;
    };
    const session = (f: Fixture, on: { id: string }, daysAgo: number) => {
      const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
      createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Session', when: { from, to: from + 3_600_000 },
        people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record',
        sensitive: [], outcome: 'done' } as never, NOW);
    };
    const marksOf = async (f: Fixture) => (await f.read(runOf(f.managed.schedule_id)))
      .flatMap(item => item.suggest_step ? [String(item.what.value)] : []).sort();
    // The move did a session of its own 8 days ago and its Spanish 20: both are due, the Spanish left longest. The
    //   fixture's own pursuits were done yesterday.
    const f = await fixture(); session(f, f.run, 1); session(f, f.spanish, 1);
    const move = await pursuit(f, 'Move to Madrid'); const words = await pursuit(f, 'Spanish for the move', move);
    session(f, move, 8); session(f, words, 20);
    expect(await marksOf(f)).toEqual(['Spanish for the move']);
    // The move did one yesterday, so it is not due; its two parts, 10 and 9 days ago, are, and neither counts for the other.
    const g = await fixture(); session(g, g.run, 1); session(g, g.spanish, 1);
    const moving = await pursuit(g, 'Move to Madrid'); const spanish = await pursuit(g, 'Spanish for the move', moving);
    const flat = await pursuit(g, 'Find a flat', moving);
    session(g, moving, 1); session(g, spanish, 10); session(g, flat, 9);
    expect(await marksOf(g)).toEqual(['Find a flat', 'Spanish for the move']);
  });
});

describe('2026-12-11 — a target is a total or a best, and reaching it keeps the pursuit (D-342 §56 slice 1)', () => {
  // The owner: "so now we have two patterns: total, best?", then "reaching the goal does not mean that the pursuit is
  //   stopped, and user may want to keep the pursuit even after the goal is reached, such as long term habits".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** A daily pursuit toward `target` by 29 October, ten days off: `first` forty days ago and `latest` yesterday, in `unit`. */
  const write = (f: Fixture, name: string, target: string, unit: string, first: number, latest: number, kind?: 'best') => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-10-29' },
      attributes: { target, ...(kind ? { target_kind: kind } : {}) }, settings: { how_often: 'daily' },
      readings: { progress: { value: first, unit, as_of: NOW - 40 * DAY, evidence: [] } } } as never, NOW - 40 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: latest, unit, as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
  };
  const yoursOf = (f: Fixture) => {
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    return yours;
  };
  const itemOf = async (f: Fixture, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id);

  // 2026-12-11 (D-342 §56 slice 4, decision 4) — the morning too, since slice 4: what is left and the days left, marked best.
  it('gives the morning and the page a best\'s pace, what is left and the days left, and its twin kept as a total its judged one', async () => {
    const f = await fixture();
    const best = write(f, 'Deadlift 100 kg', '100 kg', 'kg', 60, 80, 'best');
    const total = write(f, 'Lift 100 kg in all', '100 kg', 'kg', 60, 80);
    const items = await f.read(runOf(f.managed.schedule_id));
    const morning = (id: string) => items.find(item => item.ref.id === id);
    // Both offered a step this morning: the best with what is left, never judged nor offered smaller; the total far behind.
    expect(morning(best.id)).toMatchObject({ suggest_step: { how_often: 'daily' } });
    expect(morning(best.id)?.pace).toEqual({ unit: 'kg', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 20, best: true });
    expect(morning(total.id)).toMatchObject({ suggest_step: { how_often: 'daily' }, pace: { state: 'far_behind', unit: 'kg' } });
    const yours = yoursOf(f);
    const page = await yours.snapshot({ asset_id: best.id });
    expect(page.pursuit_schedule?.pace).toEqual({ unit: 'kg', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 20, best: true });
    expect(page.pursuit_schedule).not.toHaveProperty('target_reached');
    expect(page.pursuit_target_kinds).toBe(true);
  });

  // 2026-12-12 (D-342 §59) — a best kept in minutes toward a target in hours: what is left in minutes, the morning's and the page's.
  it('gives a best what is left in its progress\'s unit when that is finer than its target\'s: 5 min to go, not 0.08 h', async () => {
    const f = await fixture();
    const half = write(f, 'Run a half marathon under 2 hours', '2 h', 'min', 130, 125, 'best');
    const want = { unit: 'min', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 5, best: true };
    expect((await itemOf(f, half.id))?.pace).toEqual(want);
    expect((await yoursOf(f).snapshot({ asset_id: half.id })).pursuit_schedule?.pace).toEqual(want);
  });

  it('says on its page that a target is reached, the pursuit still active and still offered its steps', async () => {
    const f = await fixture();
    // 31 hours of piano against 30, entered in minutes.
    const piano = write(f, 'Practise piano', '30 hours', 'minutes', 0, 1860);
    expect(await itemOf(f, piano.id)).toMatchObject({ suggest_step: { how_often: 'daily' } });
    const yours = yoursOf(f);
    const page = (await yours.snapshot({ asset_id: piano.id })).pursuit_schedule;
    expect(page).toMatchObject({ target_reached: true });
    expect(page).not.toHaveProperty('pace');
    expect(f.work.readAsset(piano.id)).toMatchObject({ status: 'active' });
    // A time come down to its best, and one to beat that is still above it.
    const sprint = write(f, 'Run 100 m in 9.65 s', '9.65 s', 's', 10.5, 9.6, 'best');
    expect((await yours.snapshot({ asset_id: sprint.id })).pursuit_schedule).toMatchObject({ target_reached: true });
    const fiveK = write(f, 'Run 5 km in 25 min', '25 min', 'min', 27, 26, 'best');
    const pending = (await yours.snapshot({ asset_id: fiveK.id })).pursuit_schedule;
    expect(pending).not.toHaveProperty('target_reached');
    expect(pending?.pace).toEqual({ unit: 'min', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 1, best: true });
  });
});

// 2026-12-12 (D-342 §64; the owner: "do the latter", of still running the suggestions when a marked pursuit is due) — a
// day the Agenda lists nothing for ran no suggestions (D-338 §5's empty-day skip, decided before the suggestions offered
// steps), and a pursuit has no time, so it was offered no step: one kept to the weekend, with the weekends free, never came.
describe('2026-12-12 (D-342 §64) — a day with nothing on runs the suggestions while a pursuit\'s step is due', () => {
  const DAY = 86_400_000;
  /** What the read's takes write: the steps offered, held and given, the milestone reviews and ideas, the smaller goals. */
  const written = (db: Database.Database) => ['pursuit_step_offers', 'pursuit_step_holds', 'pursuit_step_lines', 'pursuit_milestone_reviews',
    'pursuit_milestone_ideas', 'pursuit_pace_offers'].map((table) => `${table}: ${JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all())}`);
  const grants = { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => false };

  it('peeks at the pursuits a take would offer, records nothing, and sees an offer held for its run', () => {
    const offers = createPursuitStepOffers(new Database(':memory:'));
    // Monday: the swim is due; tennis, kept to the weekend, comes on Saturday.
    const due = [{ id: 'tennis', last_done: NOW - 9 * DAY, every_days: 7, days: ['sat', 'sun'] as const },
      { id: 'swim', last_done: NOW - 8 * DAY, every_days: 7 }];
    expect(offers.peekUpTo(due, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['swim']);
    expect(offers.peekUpTo(due, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['swim']);
    expect(offers.offered('swim')).toBeUndefined();
    // The take gets what the peek said, and records it; within the hour its run reads again, and the peek sees that too.
    expect(offers.takeUpTo(due, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['swim']);
    expect(offers.offered('swim')).toBe(NOW);
    expect(offers.peekUpTo(due, NOW + 10 * 60_000, 'UTC', STEPS_A_MORNING)).toEqual(['swim']);
    // After the hour, nothing that day; on Saturday, tennis, still never offered.
    expect(offers.peekUpTo(due, NOW + 2 * 3_600_000, 'UTC', STEPS_A_MORNING)).toEqual([]);
    expect(offers.peekUpTo(due, NOW + 5 * DAY, 'UTC', STEPS_A_MORNING)).toEqual(['tennis']);
    expect(offers.offered('tennis')).toBeUndefined();
  });

  it('marks through the read the steps the run would be offered, and takes nothing: no step, review or smaller goal', async () => {
    const f = await fixture();
    // Piano practice, far behind its 30 hours by 29 October (D-342 §42): a run's read offers it a smaller goal.
    const owner = { kind: 'owner', ref: 'owner' };
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Practise piano', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2026-10-29' }, attributes: { target: '30 hours' }, settings: { how_often: 'daily' },
      readings: { progress: { value: 0, unit: 'hours', as_of: NOW - 11 * DAY, evidence: [] } } } as never, NOW - 11 * DAY);
    const piano = f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 2, unit: 'hours', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    await f.occurrences.reconcileAsset(piano.id);
    const read = async (at: number, peek: boolean) => {
      clock.at = at; const from = Date.parse(`${new Date(at).toISOString().slice(0, 10)}T00:00:00Z`);
      return (await f.query({ time: { from, to: from + DAY - 1 }, surface: 'tool', include_pursuits: true, pursuits_name_private: true },
        { owner: true, grants, ...(peek ? { peekPursuitSteps: true as const } : {}) } as never)).clusters.flatMap(cluster => cluster.items);
    };
    const marked = (items: Awaited<ReturnType<typeof read>>) => items.filter(item => item.suggest_step !== undefined).map(item => item.what.value).sort();
    const count = (table: string) => (f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    // Monday 19 October: Spanish and the piano are due (the 10k was done that morning). Looked at twice, nothing taken.
    const before = written(f.db);
    expect(marked(await read(NOW, true))).toEqual(['Learn Spanish', 'Practise piano']);
    expect(marked(await read(NOW, true))).toEqual(['Learn Spanish', 'Practise piano']);
    expect(written(f.db)).toEqual(before);
    // The run's own read takes the same, and offers the piano a smaller goal.
    const taken = await read(NOW, false);
    expect(marked(taken)).toEqual(['Learn Spanish', 'Practise piano']);
    expect(taken.find(item => item.ref.id === piano.id)?.pace).toMatchObject({ state: 'far_behind', offer_smaller: true });
    expect([count('pursuit_step_offers'), count('pursuit_pace_offers')]).toEqual([2, 1]);
    // A week on, a milestone review is due too: a look takes none of it, the run's read takes it. All three are due then,
    // for two places, and tie: which two is the pursuits' ids' (random) to say, so the look is held to the read's.
    const week = NOW + PURSUIT_HOW_OFTEN_DAYS.weekly * DAY + 60 * 60_000;
    const after = written(f.db);
    const looked = marked(await read(week, true));
    expect(looked).toHaveLength(STEPS_A_MORNING);
    expect(written(f.db)).toEqual(after);
    expect(count('pursuit_milestone_reviews')).toBe(0);
    const took = await read(week, false);
    expect(marked(took)).toEqual(looked);
    expect(took.some(item => item.review_milestone !== undefined)).toBe(true);
    expect(count('pursuit_milestone_reviews')).toBe(1);
  });

  it('runs a stream\'s on a day its Agenda lists nothing for while a step is due, a private one only when it names them', async () => {
    const f = await fixture();
    // Sunday 25 and Monday 26 October have nothing on. The 10k is due on the Monday, a week after its progress went in;
    // Spanish, private, is due any day.
    const sunday = Date.parse('2026-10-25T07:00:00Z'); const monday = Date.parse('2026-10-26T07:00:00Z');
    // Before the streams, as before: no run on a day with nothing on (the Agenda's own suggestions say nothing beside
    // an Agenda that sent nothing). Every server takes the streams over when it starts.
    clock.at = monday; expect(await f.scheduled.agendaRunGate(f.managed, monday)).toBe('skip');
    clock.at = NOW; f.scheduled.takeOverStreams();
    f.scheduled.setStream('daily', { enabled: true, time: '07:00', day: 'today', agenda: true, suggestions: true, include_private: false });
    const before = written(f.db);
    clock.at = sunday; expect(await f.scheduled.agendaRunGate(f.managed, sunday)).toBe('skip');
    clock.at = monday; expect(await f.scheduled.agendaRunGate(f.managed, monday)).toBe('run');
    expect(written(f.db)).toEqual(before);
    // A stream that names private items: Spanish is due on the Sunday too.
    clock.at = NOW; f.scheduled.setStream('daily', { include_private: true });
    clock.at = sunday; expect(await f.scheduled.agendaRunGate(f.managed, sunday)).toBe('run');
    expect(written(f.db)).toEqual(before);
    // Both steps taken by a run's read two hours before Monday's: none due then, and nothing on, so none run.
    clock.at = monday - 2 * 3_600_000;
    await f.query({ time: { from: Date.parse('2026-10-26T00:00:00Z'), to: Date.parse('2026-10-27T00:00:00Z') - 1 }, surface: 'tool',
      include_pursuits: true, pursuits_name_private: true }, { owner: true, grants } as never);
    clock.at = monday; expect(await f.scheduled.agendaRunGate(f.managed, monday)).toBe('skip');
  });
});

describe('2026-12-14 (D-342 §79) — "Your week" leaves the pursuits to the mornings while they have their suggestions', () => {
  // The owner: "#1", of "Your day" and "Your week" giving the same pursuits a step on a Monday: both streams at 07:30, their
  //   default, read within the hour an offer is held for, and the two reads shared the marks 2 of 2 live.
  /** The weekly stream with its suggestions, the daily one as `daily` says (the fixture's Agenda carries it on, with its
   *  suggestions, from 07:00), and each stream's own schedule. */
  const streams = async (f: Awaited<ReturnType<typeof fixture>>, daily: Parameters<typeof f.scheduled.setStream>[1]) => {
    f.scheduled.takeOverStreams();
    f.scheduled.setStream('weekly', { enabled: true, time: '07:30', weekday: 1, day: 'today', agenda: true, suggestions: true });
    await f.scheduled.syncStreamSuggestions('weekly');
    f.scheduled.setStream('daily', daily);
    const managed = (await f.schedules.list(undefined, { managed: true })).filter(row => row.managed_by === 'agenda');
    const weeklySession = f.scheduled.streamStatus('weekly').suggestions_session_id;
    const weekly = managed.find(row => row.session_id === weeklySession);
    const morning = managed.find(row => row.session_id !== weeklySession);
    expect(weekly).toBeDefined(); expect(morning).toBeDefined();
    return { weekly: weekly!, morning: morning! };
  };
  /** A pursuit due on the fixture's Monday: never done, and monthly, so no other read of the test makes it due again. */
  const guitar = async (f: Awaited<ReturnType<typeof fixture>>) => {
    const made = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn guitar',
      class_id: PURSUIT_CLASS_ID, settings: { how_often: 'monthly' } } as never, NOW - 86_400_000);
    await f.occurrences.reconcileAsset(made.id);
    return made;
  };

  it('reads them only while the daily stream sends no AI suggestions', async () => {
    const f = await fixture();
    const { weekly, morning } = await streams(f, { enabled: true, agenda: true, suggestions: true });
    expect(f.scheduled.readsPursuits(runOf(weekly.schedule_id))).toBe(false);
    expect(f.scheduled.readsPursuits(runOf(morning.schedule_id))).toBe(true);
    // The daily stream's suggestions off, or its Agenda (they come only with it), or the stream itself: the week reads them.
    for (const daily of [{ suggestions: false }, { suggestions: true, agenda: false }, { agenda: true, enabled: false }]) {
      f.scheduled.setStream('daily', daily);
      expect(f.scheduled.readsPursuits(runOf(weekly.schedule_id))).toBe(true);
    }
    f.scheduled.setStream('daily', { enabled: true });
    expect(f.scheduled.readsPursuits(runOf(weekly.schedule_id))).toBe(false);
  });

  it('lists no pursuit in the week\'s read and takes no offer, so the morning\'s read the same minute gives the step', async () => {
    const f = await fixture();
    const { weekly, morning } = await streams(f, { enabled: true, agenda: true, suggestions: true });
    const due = await guitar(f);
    const offers = createPursuitStepOffers(f.db);
    // The week's read first, as live: nothing of the owner's pursuits, no step, no milestone idea, and no offer taken.
    const week = await f.read(runOf(weekly.schedule_id));
    expect(week.some(item => item.ref.id === f.insurance.id)).toBe(true);
    expect(week.filter(item => item.kind === 'pursuit')).toEqual([]);
    expect(week.some(item => item.suggest_step !== undefined || item.review_milestone !== undefined)).toBe(false);
    expect(offers.offered(due.id)).toBeUndefined();
    // The morning's: its step, and the pursuits listed beside it.
    const day = await f.read(runOf(morning.schedule_id));
    expect(day.filter(item => item.suggest_step !== undefined).map(item => item.ref.id)).toEqual([due.id]);
    // Listed with them, the private one too (the request leaves out what may not be named).
    expect(day.filter(item => item.kind === 'pursuit').map(item => item.what.value).sort()).toEqual(['Learn Spanish', 'Learn guitar', 'Run a 10k']);
    expect(offers.offered(due.id)).toBe(clock.at);
    // With the daily stream sending no suggestions, the week's read offers it as before.
    const g = await fixture();
    const without = await streams(g, { suggestions: false });
    const solo = await guitar(g);
    const alone = await g.read(runOf(without.weekly.schedule_id));
    expect(alone.filter(item => item.suggest_step !== undefined).map(item => item.ref.id)).toEqual([solo.id]);
    expect(alone.filter(item => item.kind === 'pursuit').map(item => item.what.value).sort()).toEqual(['Learn Spanish', 'Learn guitar', 'Run a 10k']);
  });

  it('runs no suggestions for a week with nothing on while it leaves them to the mornings, and runs them for one with a step due otherwise', async () => {
    // The week from Monday 26 October has nothing on, and the 10k is due that Monday, a week after its progress went in.
    const monday = Date.parse('2026-10-26T07:30:00Z');
    const f = await fixture();
    const { weekly, morning } = await streams(f, { enabled: true, time: '07:30', day: 'today', agenda: true, suggestions: true });
    clock.at = monday;
    expect(await f.scheduled.agendaRunGate(weekly, monday)).toBe('skip');
    // The morning's run that day still looks: the 10k's step is due.
    expect(await f.scheduled.agendaRunGate(morning, monday)).toBe('run');
    // No daily suggestions: the week's run goes for the step, as before.
    clock.at = NOW; f.scheduled.setStream('daily', { suggestions: false });
    clock.at = monday; expect(await f.scheduled.agendaRunGate(weekly, monday)).toBe('run');
  });
});
