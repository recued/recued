/** D-342 slice 3 (§5) — the Agenda's AI suggestions read the owner's active pursuits on every run,
 *  beside the day, and no other read does. Through the real asset source and clock index, the real
 *  scheduled-prompt service (the Agenda's managed schedule) and the access the chat's tool reads
 *  through; no model runs. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURSUIT_CLASS_ID, PURSUIT_DAYS, PURSUIT_HOW_OFTEN_DAYS, PURSUIT_OFF, nextPursuitDay, parseSituationQueryInput, pursuitCadence, pursuitDayOf, pursuitDays, pursuitHowOften, pursuitMilestoneIdeas, type Asset, type AssetRule, type Episode, type ExecutionSource, type InternalToolRegistry,
  type Task } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { buildSituationSources, PURSUIT_OPEN_TASKS_MAX, PURSUIT_PART_OF_MAX, RECORDED_DAYS_MAX, TASKS_AHEAD_DAYS, TASKS_AHEAD_MAX } from '../situations/sources.js';
import { createSituationQuery } from '../situations/query.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSituationAccess } from '../situations/access.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { agendaSuggestionsPrompt } from '../situations/agenda-suggestions.js';
import { createPursuitMilestoneReviews, milestoneDue, milestoneIdeaIn, milestoneIdeaWithoutDay, MILESTONE_FIRST_IDEA_WEEKS, MILESTONE_REVIEW_ANY_DAYS,
  MILESTONE_REVIEW_HOLD_MS, MILESTONE_REVIEW_PURSUIT_DAYS, type MilestoneCandidate } from '../situations/pursuit-milestones.js';
import { createPursuitStepOffers, lineNamesPursuit, STEP_FLOOR_SHARE, STEP_OFFER_HOLD_MS, STEP_QUIETEST_DAYS, STEPS_A_MORNING, stepDueOn, stepEveryNth,
  stepFloorShare, stepInStretch, stepLineIn, stepNamedIn, stepShareOn, pursuitDayMs, stepAfterBreak, stepsBetween,
  stepClauseOf, type StepCandidate } from '../situations/pursuit-steps.js';
import { pursuitMilestoneFacts, pursuitNoDays, pursuitSchedule, pursuitSessionWeeks, pursuitStepScale } from '../situations/pursuit-schedule.js';
import { pursuitPausedUntil } from '../situations/pursuit-pause.js';
import { createPursuitDateChecks } from '../situations/pursuit-evening-asks.js';
import { createYoursService } from '../situations/yours-service.js';
import { situationModelProjection } from '../situations/model-projection.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { MILESTONE_URGENT_DAYS, OWNER_CONTRACT_ID } from '@recued/contracts';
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
 *  run (`STEP_OFFER_HOLD_MS`). Daily here, so that a test can take one on each of two mornings; 2026-12-16 (D-342 §84)
 *  and within six weeks of a date set a year before, so on every one of its days (`EVERY_DAY`). */
const EVERY_DAY = { dates: [{ since: NOW - 365 * 86_400_000, on: NOW + 40 * 86_400_000 }] };
const offerTheRun = (f: Awaited<ReturnType<typeof fixture>>): void => {
  expect(createPursuitStepOffers(f.db).takeUpTo([{ id: f.run.id, every_days: 1, scale: EVERY_DAY }], clock.at - 60_000, 'UTC', 1)).toEqual([f.run.id]);
};
/** 2026-12-12 (D-342 §68) — and a pursuit due that morning, for a test whose own pursuit is offered none (Off, or paused):
 *  never done, and monthly, so it is not due again within the test. */
const guitarDue = async (f: Awaited<ReturnType<typeof fixture>>): Promise<void> => {
  const guitar = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn guitar',
    class_id: PURSUIT_CLASS_ID, settings: { how_often: 'monthly' } } as never, NOW - 86_400_000);
  await f.occurrences.reconcileAsset(guitar.id);
};
/** 2026-12-16 (D-342 §84 slice 3) — sessions done on a pursuit, from each of `at` (ms): its first milestone idea waits for
 *  sessions in three different weeks (`MILESTONE_FIRST_IDEA_WEEKS`), and one on a break for the next session. */
const sessionsOn = (f: { readonly db: Database.Database }, id: string, ...at: number[]): void => {
  const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)); const ref = { collection: 'asset', id };
  for (const from of at) history.saveEpisode({ title: 'A session', when: { from, to: from + 1_800_000 }, people: [], subjects: [ref], evidence: [ref],
    basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, from + 1_800_000);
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
    // And one that offers a milestone idea alone: a pursuit whose How often is Off, with sessions in three weeks (2026-12-16,
    //   D-342 §84 slice 3: was a week old).
    const g = await fixture();
    const lawyer = g.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Become a lawyer',
      class_id: PURSUIT_CLASS_ID, settings: { how_often: 'off' } } as never, NOW - 20 * 86_400_000);
    await g.occurrences.reconcileAsset(lawyer.id);
    sessionsOn(g, lawyer.id, NOW - 15 * 86_400_000, NOW - 8 * 86_400_000, NOW - 86_400_000);
    const ideas = await g.read(runOf(g.managed.schedule_id));
    expect(ideas.filter(item => item.suggest_step !== undefined)).toEqual([]);
    expect(ideas.find(item => item.ref.id === lawyer.id)?.review_milestone).toBe(true);
    expect(ideas.filter(item => item.kind === 'pursuit').map(item => item.what.value).sort()).toEqual(['Become a lawyer', 'Learn Spanish', 'Run a 10k']);
  });
  it('puts what the morning is due first in its own read, and in no other read (D-342 §88)', async () => {
    // 2026-12-19 (the owner: "go ahead with both, checklist first") — the marks were each inside its pursuit's item: on case
    //   1's check-in 10 the model found one marked pursuit of two and gave the other no line.
    const f = await fixture();
    offerTheRun(f);
    const mine = await f.access.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC');
    expect(Object.keys(mine)[0]).toBe('due');
    expect(mine.due).toEqual([{ pursuit: 'Run a 10k', line: 'a step' }]);
    for (const source of [ownerChat, runOf('another-schedule')]) {
      expect(await f.access.read({ time: TOMORROW }, source, undefined, 'UTC')).not.toHaveProperty('due');
    }
    // A morning that offers nothing lists no pursuit, and nothing due.
    const g = await fixture();
    expect(await g.access.read({ time: TOMORROW }, runOf(g.managed.schedule_id), undefined, 'UTC')).not.toHaveProperty('due');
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
    // 2026-12-19 (D-342 §88) — and the due list the read gives, first.
    expect(prompt).toContain('Its due list, first in the read, names each line I am due from it (a step or a milestone idea on a pursuit, '
      + 'the offer a pace makes, going easy after a bad night): give each as below.');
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
  // 2026-12-24 (D-342 §99) — a practice, a run or a club night I planned is that day's step: never a second one beside it.
  it.each([['daily', 'today'], ['daily', 'tomorrow'], ['weekly', 'today']])('asks for the step in a session the owner planned already, and for no second one (%s, %s)', (frequency, day) => {
    expect(agendaSuggestionsPrompt({ enabled: true, time: '07:00', day, frequency, weekday: 1, suggestions: true } as never))
      // Right after the rule it is the exception to: a step's time is a free one, not over a timed item.
      .toContain('and not over a timed item, and say why it fits (for example "- Spanish lesson at 12:00: you are free until the 17:00 call"). '
        + 'A timed item can already be a session of that pursuit I planned (such as "Piano practice" for learning piano, or a club\'s run for '
        + 'running): the step is then for that session, at its time, saying what to do in it, with no other session of it that day; once it is '
        + 'over, give that pursuit no step that day. A lesson someone teaches me is not such a session. Give each its own time: two in one gap');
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
      + 'list is unknown, not one I missed), each its own line naming the pursuit before its time ("- <the pursuit> at <time>: <the step>"). ');
    // 2026-12-16 (D-342 §84; the owner: "maybe we can simplify to without needing a day count") — no line says how long
    //   since I last did it, and a step needs no reason; a return after a break is an easy one.
    expect(prompt).toContain('A step needs no reason: its line gives one only from why I do it, a date it works toward, its pace or a bad night, '
      + 'as below, and never says how long since I last did it. With after_break in its suggest_step, the step is my return after a '
      + 'break: an easy one, short and on something I already know, with nothing new and no catching up. ');
    // 2026-12-22 (D-342 §39 amended a third time; the owner chose "Fix day-before step") — and on its last
    //   day, the step gets it done, the least that does.
    expect(prompt).toContain('no catching up. With last_day in its suggest_step, its own date is today or '
      + 'tomorrow: the step gets it done by then, even after a bad night or a break, as the least that still '
      + 'does it. ');
    for (const count of ['days_since', 'since your last session', 'a good day to start']) expect(prompt).not.toContain(count);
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
  /** Two years of piano lessons: 1 lesson on file then, 100 three days ago. 2026-12-16 (D-342 §84 slice 3) — and 50 a year
   *  ago: progress entered in three different weeks, as a first milestone idea waits for. */
  const piano = (f: Awaited<ReturnType<typeof fixture>>) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn piano', class_id: PURSUIT_CLASS_ID,
      attributes: { why: 'To play for my family', where_i_am: 'Grade 2 pieces' },
      readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - 730 * DAY, evidence: [] } } } as never, NOW - 730 * DAY);
    f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 50, unit: 'lessons', as_of: NOW - 365 * DAY, evidence: [] } } } as never, NOW - 365 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 100, unit: 'lessons', as_of: NOW - 3 * DAY, evidence: [] } } } as never, NOW - 3 * DAY);
  };
  /** Half a year of painting, with no target date: a second long-term pursuit; in three weeks of it, as the piano. */
  const painting = (f: Awaited<ReturnType<typeof fixture>>) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Learn to paint', class_id: PURSUIT_CLASS_ID,
      readings: { progress: { value: 3, unit: 'paintings', as_of: NOW - 200 * DAY, evidence: [] } } } as never, NOW - 200 * DAY);
    f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'paintings', as_of: NOW - 100 * DAY, evidence: [] } } } as never, NOW - 100 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 12, unit: 'paintings', as_of: NOW - 5 * DAY, evidence: [] } } } as never, NOW - 5 * DAY);
  };
  // 2026-12-16 (D-342 §84 slice 3) — the mark given an idea is the idea, not `true`.
  const marked = (items: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['read']>>) =>
    items.filter(item => item.review_milestone !== undefined).map(item => item.what.value);
  const owner = { kind: 'owner', ref: 'owner' };
  /** 2026-12-16 (D-342 §84 slice 3) — the idea the run gave the piano that morning, kept as the run does (`said`). */
  const gaveIdea = (f: Awaited<ReturnType<typeof fixture>>, line = '- Learn piano: look into a Grade 2 piano exam by 30 November, at 16:30') =>
    createPursuitMilestoneReviews(f.db).said(line, (id) => f.work.readAsset(id)?.name, clock.at - 60_000, clock.at + MILESTONE_REVIEW_HOLD_MS);
  /** A milestone on a pursuit's path, made at `at`; reached, let go or ahead. */
  const milestoneOn = async (f: Awaited<ReturnType<typeof fixture>>, id: string, name: string, on: string, at: number, ended?: 'reached' | 'let_go') => {
    const made = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, belongs_to: id, settings: { milestone: true },
      dates: { target_on: on }, ...(ended ? { status: 'retired', attributes: { ended_as: ended } } : {}) } as never, at);
    await f.occurrences.reconcileAsset(made.id);
    return made;
  };
  const end = async (f: Awaited<ReturnType<typeof fixture>>, id: string, ended: 'reached' | 'let_go') => {
    f.work.writeAsset({ id, source_id: 'recued.asset', source: owner, status: 'retired', attributes: { ended_as: ended } } as never, clock.at);
    await f.occurrences.reconcileAsset(id);
  };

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
  // 2026-12-24 (D-342 §101) — an idea not taken too: from 2026-12-16 (§84 slice 3) the next waited for a milestone the owner
  //   set or took since, and case 1's two wishes, their last ideas unanswered, had none in all of 2029.
  it('offers one long-term pursuit at a time: held through the run, one a month, each a season apart, its idea taken or not', async () => {
    const f = await fixture();
    const learn = piano(f); const paint = painting(f);
    const read = async () => marked(await f.read(runOf(f.managed.schedule_id)));
    const progress = (value: number) => f.work.writeAsset({ id: learn.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value, unit: 'lessons', as_of: clock.at - 1000, evidence: [] } } } as never, clock.at - 1000);
    const on = (days: number) => { clock.at = NOW + days * DAY; };
    // The 10k is due within a year and Spanish is private: of the two long ones, the one followed longest. The run gives it
    //   an idea.
    expect(await read()).toEqual(['Learn piano']);
    gaveIdea(f);
    // A second read of the same run marks the same one.
    clock.at = NOW + 10 * 60_000;
    expect(await read()).toEqual(['Learn piano']);
    // The next morning, and up to a month on: one a month at most.
    on(1); expect(await read()).toEqual([]);
    on(MILESTONE_REVIEW_ANY_DAYS - 1); expect(await read()).toEqual([]);
    // A month on: the painting, never offered, painted the day before (not on a break).
    sessionsOn(f, paint.id, clock.at); on(MILESTONE_REVIEW_ANY_DAYS + 1); expect(await read()).toEqual(['Learn to paint']);
    // Up to a season after the piano was offered, and moved since: none. A season on, its idea not taken: again.
    on(MILESTONE_REVIEW_PURSUIT_DAYS - 1); progress(105); expect(await read()).toEqual([]);
    on(MILESTONE_REVIEW_PURSUIT_DAYS + 1); expect(await read()).toEqual(['Learn piano']);
    // The painting, offered but given no idea, the same (and a month after the piano's), painted the day before.
    on(MILESTONE_REVIEW_ANY_DAYS + MILESTONE_REVIEW_PURSUIT_DAYS + 1); sessionsOn(f, paint.id, clock.at);
    on(MILESTONE_REVIEW_ANY_DAYS + MILESTONE_REVIEW_PURSUIT_DAYS + 2); expect(await read()).toEqual(['Learn to paint']);
    // The owner sets one on the piano's path: none while it is ahead, its season over; reached, and played the day before,
    //   again.
    const recital = await milestoneOn(f, learn.id, 'Play at the summer recital', '2027-06-20', clock.at);
    on(2 * MILESTONE_REVIEW_PURSUIT_DAYS + 2); sessionsOn(f, learn.id, clock.at); expect(await read()).toEqual([]);
    await end(f, recital.id, 'reached');
    on(2 * MILESTONE_REVIEW_PURSUIT_DAYS + 3); expect(await read()).toEqual(['Learn piano']);
  });

  it('offers it again a season on, with the idea not taken in its mark, its progress still at 100; an idea taken holds it while ahead (2026-12-24)', async () => {
    // Progress moves only when the owner gives a number (D-342 rulings 3 and 12): one who records sessions ("did my piano
    // practice") and never restates it had the piano's one idea, and none after (2026-12-06, D-342 §40: so a season on).
    // 2026-12-24 (D-342 §101) — and one who never answers an idea had none after it (from 2026-12-16, §84 slice 3).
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
    gaveIdea(f);
    // Under a season on, a session done or not: none.
    session('done'); on(MILESTONE_REVIEW_PURSUIT_DAYS - 1); expect(await read()).toEqual([]);
    // A season on, a session done and nothing moved, the idea not taken: again, its mark holding that idea, so the next is
    //   a different one.
    session('done'); on(MILESTONE_REVIEW_PURSUIT_DAYS + 1);
    const again = (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === learn.id)?.review_milestone;
    expect(again).toEqual({ last_idea: expect.stringMatching(/^Look into /u), last_on: '2026-10-19' });
    gaveIdea(f);
    // The owner takes that one: the exam becomes a milestone. None while it is ahead, a season on; let go, with a skip and
    //   a session since: again.
    const exam = await milestoneOn(f, learn.id, 'Grade 2 piano exam', '2027-06-27', clock.at);
    on(2 * MILESTONE_REVIEW_PURSUIT_DAYS + 2); session('done'); expect(await read()).toEqual([]);
    await end(f, exam.id, 'let_go'); session('skipped'); session('done');
    on(2 * MILESTONE_REVIEW_PURSUIT_DAYS + 3); expect(await read()).toEqual(['Learn piano']);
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
    // A season on, its progress moved and a milestone the owner set since reached: the next review carries the idea, the
    //   day it was given and the milestone.
    clock.at = NOW + (MILESTONE_REVIEW_PURSUIT_DAYS + 1) * DAY;
    f.work.writeAsset({ id: learn.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 110, unit: 'lessons', as_of: clock.at - 1000, evidence: [] } } } as never, clock.at - 1000);
    await milestoneOn(f, learn.id, 'Grade 2 piano exam', '2026-12-12', NOW + DAY, 'reached');
    expect(await read()).toEqual({ last_idea: 'Look into a Grade 2 piano exam', last_on: '2026-10-19', reached: ['Grade 2 piano exam (2026-12-12)'] });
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
    await milestoneOn(f, learn.id, 'Grade 2 piano exam', '2026-12-12', NOW + DAY, 'reached');
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'suggestions-session', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('"review_milestone":{"last_idea":"Look into a Grade 2 piano exam or a small Christmas performance","last_on":"2026-10-19",'
      + '"reached":["Grade 2 piano exam (2026-12-12)"]}');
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
    // 2026-12-16 (D-342 §84 slice 3) — with sessions in three weeks, as a first idea waits for (the waits: below).
    const candidate = (patch: Record<string, unknown> = {}) => ({ id: 'piano', signature: 'a', since: NOW - 400 * DAY,
      session_weeks: MILESTONE_FIRST_IDEA_WEEKS, ...patch });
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
    // 2026-12-16 (D-342 §84 slice 3) — each with sessions in three weeks, as a first idea waits for.
    const weeks = MILESTONE_FIRST_IDEA_WEEKS;
    const candidates = [{ id: 'new', signature: 'a', since: NOW - 100 * DAY, session_weeks: weeks }, { id: 'old', signature: 'b', since: NOW - 400 * DAY, session_weeks: weeks }];
    expect(reviews.take(candidates, NOW)).toBe('old');
    // Held for the run; but not for one the read no longer has.
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_HOLD_MS - 1)).toBe('old');
    expect(reviews.take([candidates[0]!], NOW + 1)).toBeUndefined();
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_HOLD_MS)).toBeUndefined();
    expect(reviews.take(candidates, NOW + MILESTONE_REVIEW_ANY_DAYS * DAY)).toBe('new');
    // Under a week old, or due within a year, never, even alone; due two years out, it is long-term.
    const freshDb = new Database(':memory:'); cleanups.push(() => { freshDb.close(); });
    const fresh = createPursuitMilestoneReviews(freshDb);
    expect(fresh.take([{ id: 'fresh', signature: 'a', since: NOW - 6 * DAY, session_weeks: weeks }], NOW)).toBeUndefined();
    const weekDb = new Database(':memory:'); cleanups.push(() => { weekDb.close(); });
    expect(createPursuitMilestoneReviews(weekDb).take([{ id: 'fresh', signature: '', since: NOW - 7 * DAY, session_weeks: weeks }], NOW)).toBe('fresh');
    expect(fresh.take([{ id: 'race', signature: 'a', since: NOW - 400 * DAY, target_at: NOW + 200 * DAY, session_weeks: weeks }], NOW)).toBeUndefined();
    expect(fresh.take([{ id: 'grade8', signature: 'a', since: NOW - 400 * DAY, target_at: NOW + 730 * DAY, session_weeks: weeks }], NOW)).toBe('grade8');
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

  // 2026-12-16 (D-342 §84) — a weekly pursuit with no date near comes every other week: its floor, never quieter.
  it('offers the pursuit left longest, holds it through the run, and each again only two weeks after its last session or offer', async () => {
    const f = await fixture();
    const read = async () => steps(await f.read(runOf(f.managed.schedule_id)));
    const on = (days: number) => { clock.at = NOW + days * DAY; };
    const fortnight = 2 * PURSUIT_HOW_OFTEN_DAYS.weekly;
    // The 10k's progress was entered moments ago, so it was done; Spanish is private: none is due yet.
    expect(await read()).toEqual([]);
    // A week on, not yet: its date is months off, so it comes every other week.
    on(PURSUIT_HOW_OFTEN_DAYS.weekly); expect(await read()).toEqual([]);
    // Two weeks on, the 10k is due, and offered once in the run.
    on(fortnight); expect(await read()).toEqual(['Run a 10k']);
    clock.at += 10 * 60_000; expect(await read()).toEqual(['Run a 10k']);
    // The next mornings, nothing: asked a day ago.
    on(fortnight + 1); expect(await read()).toEqual([]);
    // The owner runs, four days after the offer: two weeks after that run, not after the offer, it is due again.
    on(fortnight + 4);
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: clock.at, evidence: [] } } } as never, clock.at);
    on(2 * fortnight); expect(await read()).toEqual([]);
    on(2 * fortnight + 3); expect(await read()).toEqual([]);
    on(2 * fortnight + 4); expect(await read()).toEqual(['Run a 10k']);
  });

  it('counts its days on the owner\'s clock', async () => {
    // The 10k last done at 03:00 UTC on the 20th: 23:00 on the 19th in New York, where 12:00 UTC on 2 November is two weeks
    // on (every other week, its date months off: D-342 §84).
    const f = await fixture('America/New_York');
    const utc = await fixture();
    clock.at = Date.parse('2026-11-02T12:00:00Z');
    for (const each of [f, utc]) each.work.writeAsset({ id: each.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-20T03:00:00Z'), evidence: [] } } } as never, clock.at);
    expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Run a 10k']);
    // In UTC that is a day short.
    expect(steps(await utc.read(runOf(utc.managed.schedule_id)))).toEqual([]);
  });

  // 2026-11-30 (the owner: "or should there be a spanish (last lesson 1d ago)?") — the mark says why the step is due.
  // 2026-12-16 (D-342 §84; the owner: "maybe we can simplify to without needing a day count") — and no longer how many
  //   days ago: the model is not given the number.
  it('gives the same rhythm in the morning step and its details, keeping the stored pair private', async () => {
    for (const [settings, expected] of [[{}, 'slowly'], [{ how_often: 'weekly', every_time: true }, 'weekly'],
      [{ how_often: 'daily', every_time: true }, 'daily']] as const) {
      const f = await fixture();
      f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
        settings: { ...settings, evening: true } } as never, NOW);
      clock.at = Date.parse('2026-11-02T06:00:00Z');
      const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id);
      expect(item).toMatchObject({ suggest_step: { how_often: expected }, details: { settings: { how_often: expected, evening: true } } });
      expect(JSON.stringify(item)).not.toContain('every_time');
    }
  });

  it('says the How often the owner chose and the day it was last done, never how many days ago; for one never done, its How often', async () => {
    const f = await fixture();
    const marks = (items: Awaited<ReturnType<typeof f.read>>) => items.flatMap(item => item.suggest_step ? [[item.what.value, item.suggest_step]] : []);
    // A run at 22:00 on Monday the 19th: at 06:00 on Monday 2 November it is due (every other week, D-342 §84), and its mark
    // says when it was last done, fourteen days ago in the owner's days (thirteen and a third in hours): no break.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-19T22:00:00Z'), evidence: [] } } } as never, NOW);
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect(marks(await f.read(runOf(f.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19' }]]);
    // Spanish, never done, to a run that names private items: its How often alone.
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    clock.at += STEP_OFFER_HOLD_MS;
    expect(marks((await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items)))
      .toEqual([['Learn Spanish', { how_often: 'slowly' }]]);
    // A daily one, its date four and a half months off, so on every fourth of its days for now (D-342 §84): four days since.
    const daily = await fixture();
    daily.work.writeAsset({ id: daily.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { how_often: 'daily' } } as never, NOW);
    clock.at = NOW + 4 * DAY;
    expect(marks(await daily.read(runOf(daily.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'every fifth day', last_done: 'Mon 2026-10-19' }]]);
  });

  // 2026-12-16 (D-342 §84; the owner: "we probably need a better restart policy in this case") — a break: no session for
  //   more than two weeks, or twice its How often where that is longer, paused or not. The mark says only that the step is
  //   a return after one, and the next session ends it. 2026-12-21 (D-342 §95; the owner chose to change it) — twice
  //   the days from its last session to the step due after it, not its How often: four weeks for one stepped every
  //   other week.
  it('marks a return after a break of twice the gap to its next step, at least two weeks, paused or not', async () => {
    const marks = (items: Array<{ what: { value: unknown }; suggest_step?: unknown }>) => items.flatMap(item => item.suggest_step ? [[item.what.value, item.suggest_step]] : []);
    const ranOn = (f: Awaited<ReturnType<typeof fixture>>, iso: string) => f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset',
      source: { kind: 'owner', ref: 'owner' }, readings: { progress: { value: 7, unit: 'km', as_of: Date.parse(iso), evidence: [] } } } as never, clock.at);
    // The weekly 10k last run on Monday the 19th: due from the 2nd (every other week, its date months off), first read
    //   on Tuesday the 3rd, fifteen days on: no break (2026-12-21, D-342 §95; it was one). Not run, and read two weeks
    //   after: twenty-nine days on, a return.
    const f = await fixture();
    ranOn(f, '2026-10-19T22:00:00Z');
    clock.at = Date.parse('2026-11-03T06:00:00Z');
    expect(marks(await f.read(runOf(f.managed.schedule_id))))
      .toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19' }]]);
    clock.at = Date.parse('2026-11-17T06:00:00Z');
    expect(marks(await f.read(runOf(f.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19', after_break: true }]]);
    // Run that evening: two weeks on, no break.
    clock.at = Date.parse('2026-11-17T19:00:00Z'); ranOn(f, '2026-11-17T18:00:00Z');
    clock.at = Date.parse('2026-12-01T06:00:00Z');
    expect(marks(await f.read(runOf(f.managed.schedule_id))))
      .toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Tue 2026-11-17' }]]);
    // Paused until 17 November by a no on the 20th: its first step back, four weeks and a day after the last run, is a
    //   return too (three weeks was one until 2026-12-21).
    const paused = await fixture();
    ranOn(paused, '2026-10-19T22:00:00Z');
    const said = Date.parse('2026-10-20T18:00:00Z');
    createProactiveHistoryStore(paused.db, createProactiveProposalStore(paused.db)).saveEpisode({ title: 'A run', when: { from: said, to: said + 3_600_000 },
      people: [], subjects: [{ collection: 'asset', id: paused.run.id }], evidence: [{ collection: 'asset', id: paused.run.id }], basis: 'declared',
      assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'skipped', declined: true, reason: 'too busy',
      until: '2026-11-17' } as never, said + 3_600_000);
    clock.at = Date.parse('2026-11-17T06:00:00Z');
    expect(marks(await paused.read(runOf(paused.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19', after_break: true }]]);
    // Monthly: twice its How often, sixty days, is no break; sixty-one is.
    for (const [days, mark] of [[60, {}], [61, { after_break: true }]] as const) {
      const monthly = await fixture();
      clock.at = Date.parse('2026-12-20T06:00:00Z');
      monthly.work.writeAsset({ id: monthly.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { how_often: 'monthly' } } as never, clock.at);
      ranOn(monthly, new Date(clock.at - days * DAY).toISOString());
      const last = new Date(clock.at - days * DAY);
      const lastDone = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][last.getUTCDay()]!} ${last.toISOString().slice(0, 10)}`;
      expect(marks(await monthly.read(runOf(monthly.managed.schedule_id))), `${String(days)} days`)
        .toEqual([['Run a 10k', { how_often: 'monthly', last_done: lastDone, ...mark }]]);
    }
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
    const both = [{ id: 'run', last_done: NOW - 16 * DAY, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY, every_days: 7 }];
    // Both due, two weeks and more on (every other week, D-342 §84): the one left longest.
    expect(offers.take(both, NOW, 'UTC')).toBe('spanish');
    // Held for the run that took it; the next morning, the other; then both were asked within the fortnight.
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
    const both = [{ id: 'run', last_done: NOW - 16 * DAY, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY, every_days: 7 }];
    // Carried: it stands, and the next morning the other is offered.
    expect(offers.take(both, NOW, 'UTC')).toBe('spanish');
    expect(offers.settle('- Spanish lesson at 12:00: 20 days since your last session', name, ...window(NOW)))
      .toEqual([{ id: 'spanish', outcome: 'carried' }]);
    expect(offers.offered('spanish')).toBe(NOW);
    // Settled once: a second reading of the answer changes nothing.
    expect(offers.settle('- Nothing else today', name, ...window(NOW))).toEqual([]);
    // Left out of a full morning: the offer goes, so the next morning it is offered again rather than two weeks on.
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
    expect(offers.settle('- Easy run at 07:00, gently: 20 days since your last one', name, ...window(NOW + 4 * DAY)))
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
    // Two weeks on (every other week, D-342 §84), offered and left out: back to the offer before, so it is due again the
    // next morning.
    expect(offers.take(one, NOW + 14 * DAY, 'UTC')).toBe('piano');
    // An answer read for another run (yesterday's, as Today reads it before this one finishes) settles none of it.
    expect(offers.settle('- Nothing for it', piano, NOW - 60_000, NOW + STEP_OFFER_HOLD_MS)).toEqual([]);
    expect(offers.settle('- Nothing for it', piano, NOW + 14 * DAY - 60_000, NOW + 14 * DAY + STEP_OFFER_HOLD_MS)).toEqual([{ id: 'piano', outcome: 'again' }]);
    expect(offers.offered('piano')).toBe(NOW);
    expect(offers.take(one, NOW + 15 * DAY, 'UTC')).toBe('piano');
    // A pursuit gone by the time its answer is read: its offer stands.
    expect(offers.settle('- Nothing for it', () => undefined, NOW + 15 * DAY - 60_000, NOW + 15 * DAY + STEP_OFFER_HOLD_MS)).toEqual([{ id: 'piano', outcome: 'carried' }]);
    expect(offers.offered('piano')).toBe(NOW + 15 * DAY);
  });

  // 2026-12-16 (D-342 §84) — and never by a day count: the morning is given none, and says none.
  it('reads a step in a line naming the pursuit by a word of its own name, never by a day count', () => {
    expect(stepNamedIn('- Piano practice at 11:00: free from 10:30', 'Learn piano')).toBe(true);
    expect(stepNamedIn('- Leave at 08:00\n- Easy 5 km run at 07:00: 8 days since your last one', 'Run a half marathon')).toBe(true);
    expect(stepNamedIn('- Meditation at 08:00: a good day to start', 'Meditate daily')).toBe(true);
    // Another pursuit's step, a word that only contains its own, or a line naming none of its words: none.
    expect(stepNamedIn('- Spanish lesson at 12:00', 'Learn piano')).toBe(false);
    // Short words match only whole: "run" is no form of "runway".
    expect(stepNamedIn('- Check the runway closures before the flight', 'Run a half marathon')).toBe(false);
    expect(stepNamedIn('- Allow travel time to parkrun', 'Run a half marathon')).toBe(false);
    expect(stepNamedIn('- Gym at 18:00: 8 days since your last session', 'Get stronger')).toBe(false);
  });

  // 2026-12-12 (D-342 §57) — the line has to GIVE the step. The first six are the replayed answers' own lines that the
  //   check recorded as Get back into climbing's step (12 days since it, 16 on the Monday), though none gives it.
  it('reads a step only from a line that gives it at its own time, named in the clause ending there', () => {
    const climb = 'Get back into climbing';
    // Put off by name, with no time.
    expect(stepNamedIn('- Leave climbing for another day to let your body recover.', climb)).toBe(false);
    expect(stepNamedIn('- Climbing: 12 days since your last session, but given how you feel, leave it for another day', climb)).toBe(false);
    expect(stepNamedIn('- Climbing can wait for another day; 12 days since your last session, but rest comes first.', climb)).toBe(false);
    // A word of the name ("into", "back") outside the clause that ends at a step's time.
    expect(stepNamedIn('- You slept short and your recovery is low, so go easy today — consider turning the strength session into light '
      + 'stretching or mobility work instead.', climb)).toBe(false);
    expect(stepNamedIn('- Low recovery and short sleep tonight: go easy, and consider turning the 15:00 strength session into light mobility '
      + 'or resting instead', climb)).toBe(false);
    expect(stepNamedIn('- Read more books at 19:00: 13 days since your last session; 20 minutes with the book club novel to get back into it, '
      + 'free from 16:00 after the strength session', climb)).toBe(false);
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
  });

  // 2026-12-16 (D-342 §84) — with no day count, a line that names no word of the pursuit's own is found by a milestone ahead
  //   on its path: the six recorded years' 294 step lines with a time and a count named the piano before their time but
  //   for these five, the Christmas milestone's, found until now by their count alone.
  it('reads a step named only by a milestone ahead on its path, when no line names the pursuit, and never one opening on another marked pursuit', () => {
    const piano = 'Play the piano again'; const carols = ['Carols for the family'];
    for (const line of [
      '- Carols for the family at 15:00: 2 days since you last played them, toward playing the piano again. Spend twenty minutes on a new carol.',
      '- Carols for the family at 14:00: 2 days since, you are free from 12:00 after the shop — toward playing the piano again, the family '
        + 'carols milestone is in 5 weeks',
      '- Carols for the family at 18:00: 2 days since your last session, toward playing the piano again. You are free from 17:00, after '
        + 'visiting Mum.',
      '- Carols for the family at 14:00: 2 days since your last session, and you are free from 12:00, after the big shop. Work on Silent '
        + 'Night, toward playing for the family at Christmas in 70 days',
      '- Carols practice at 14:00: 2 days since your last session, free after the big shop, toward playing the piano again (the family '
        + 'carols in 7 days) - run through O Holy Night a few times to get it ready',
    ]) {
      const morning = `- For swimming at 09:30: pack the kids' towels\n${line}\n- For dinner at 19:00: allow time to travel`;
      expect(stepLineIn(morning, piano, carols), line).toBe(line);
      expect(stepLineIn(morning, piano), line).toBeUndefined();
    }
    // A line naming the pursuit is its step before one naming a milestone: the year with both took the piano's.
    expect(stepLineIn('- Carols for the family at 15:00: a new carol\n- Piano practice at 17:00: Clair de Lune', piano, carols))
      .toBe('- Piano practice at 17:00: Clair de Lune');
    // A line whose step clause names another marked pursuit is that one's.
    expect(stepNamedIn('- Choir carols at 19:00: the alto part', piano, carols, ['Sing in a choir'])).toBe(false);
    expect(stepNamedIn('- Carols at 19:00: Silent Night', piano, carols, ['Sing in a choir'])).toBe(true);
    // A milestone idea's line comes after every other: the slice's replay of year 6's carols idea morning gave the idea first
    //   once in five, and it was read as the step. Still a step's line where the morning gave nothing else for it.
    const idea = '- Play the piano again: look into playing carols for the family on Christmas Day by 25 December, at 18:00: 77 days to go';
    const step = '- Play the piano again at 19:00: play some pieces you know well, perhaps returning to Clair de Lune';
    expect(stepLineIn(`${idea}\n${step}`, piano, carols)).toBe(step);
    expect(stepLineIn(`- Play the piano again at 17:00: look into choosing carols for the family by 25 December\n${step}`, piano)).toBe(step);
    expect(stepLineIn(`${idea}\n- Carols for the family at 14:00: Silent Night once through`, piano, carols))
      .toBe('- Carols for the family at 14:00: Silent Night once through');
    // 2026-12-22 (D-343 §10.54; the owner chose "Both") — a step's line from its time on, for the evening's
    //   close: from the word before its time, or whole but for its bullet when it opens with its time or has none.
    expect(stepClauseOf('- Apply for the degree by 30 April at 09:00: email your tutor, saying they close on '
      + '30 April')).toBe('at 09:00: email your tutor, saying they close on 30 April');
    expect(stepClauseOf('- Short night: go easy — Climbing around 13:00, the easy wall'))
      .toBe('around 13:00, the easy wall');
    expect(stepClauseOf('- 12:30 — Climbing, gently: an easy hour')).toBe('12:30 — Climbing, gently: an easy hour');
    expect(stepClauseOf('- Read your notes again, no time given')).toBe('Read your notes again, no time given');
    expect(stepLineIn(`- For swimming at 09:30: pack the kids' towels\n${idea}`, piano, carols)).toBe(idea);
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

  // 2026-12-16 (D-342 §84) — by a milestone ahead on its path when no line names it, never by a day count, and a line
  //   opening on another marked pursuit is that one's.
  it('settles a step given under a milestone ahead on its path, and a line opening on another marked pursuit as that one\'s', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const names: Record<string, string> = { piano: 'Play the piano again', choir: 'Sing in a choir' };
    const milestones: Record<string, readonly string[]> = { piano: ['Carols for the family'], choir: [] };
    // Both last done sixteen days ago, so due (every other week): the piano given as its carols, the choir left out.
    const both = [{ id: 'piano', last_done: NOW - 16 * DAY, every_days: 7 }, { id: 'choir', last_done: NOW - 16 * DAY, every_days: 7 }];
    expect([...offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)].sort()).toEqual(['choir', 'piano']);
    const settled = offers.settle('- Short night: go easy today\n- Carols for the family at 20:00, gently: Silent Night once through',
      (id) => names[id], NOW - 60_000, NOW + STEP_OFFER_HOLD_MS, (id) => milestones[id] ?? []);
    expect([...settled].sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: 'choir', outcome: 'again' }, { id: 'piano', outcome: 'carried' }]);
    expect(offers.lastGiven('piano')?.line).toBe('- Carols for the family at 20:00, gently: Silent Night once through');
    expect(offers.offered('choir')).toBeUndefined();
    // The same two held on another server: a line opening on the choir is its step, though it names the carols too.
    const other = new Database(':memory:'); cleanups.push(() => { other.close(); });
    const elsewhere = createPursuitStepOffers(other);
    expect([...elsewhere.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)].sort()).toEqual(['choir', 'piano']);
    const choir = elsewhere.settle('- Choir carols at 19:00: the alto part', (id) => names[id], NOW - 60_000, NOW + STEP_OFFER_HOLD_MS,
      (id) => milestones[id] ?? []);
    expect([...choir].sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: 'choir', outcome: 'carried' }, { id: 'piano', outcome: 'again' }]);
  });

  // 2026-11-30 (the owner: "yea build how often") — each after its own How often, in days on the owner's clock.
  // 2026-12-16 (D-342 §84) — then on its share of its due days: a daily one with no date near on every fifth of its days,
  //   more as a date nears; a monthly one every month, as before.
  it('offers a daily one on every fifth of its days with no date near, more often with one, and a monthly one a month after it was last done or asked', async () => {
    const f = await fixture();
    const daily = f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      settings: { how_often: 'daily' } } as never, NOW);
    expect(daily.settings.how_often).toBe('daily');
    const read = async () => steps(await f.read(runOf(f.managed.schedule_id)));
    // Its progress was entered moments ago: done today. Its date, 1 March, four and a half months off: every fourth of its
    //   days for now, so none the next three mornings, then due; then asked, not the morning after.
    expect(await read()).toEqual([]);
    for (const days of [1, 2, 3]) { clock.at = NOW + days * DAY; expect(await read(), `day ${String(days)}`).toEqual([]); }
    clock.at = NOW + 4 * DAY; expect(await read()).toEqual(['Run a 10k']);
    clock.at = NOW + 5 * DAY; expect(await read()).toEqual([]);
    // With no date: every fifth of its days.
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const meditate = [{ id: 'meditate', last_done: NOW, every_days: 1 }];
    expect(offers.take(meditate, NOW + 4 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(meditate, NOW + 5 * DAY, 'UTC')).toBe('meditate');
    expect(offers.take(meditate, NOW + 9 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(meditate, NOW + 10 * DAY, 'UTC')).toBe('meditate');
    // Monthly: thirty days from the last time it was done or asked, counted in the owner's days.
    const monthly = [{ id: 'paint', last_done: NOW, every_days: 30 }];
    expect(offers.take(monthly, NOW + 29 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(monthly, NOW + 30 * DAY, 'UTC')).toBe('paint');
  });

  it('counts whole days on the owner\'s clock: a lesson one evening is due the morning two weeks on, wherever the owner is', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    // A lesson at 20:00 on the 2nd; the morning of the 16th at 07:30 is two weeks on (every other week, D-342 §84), though
    // not fourteen times 24 hours.
    const lesson = [{ id: 'spanish', last_done: Date.parse('2026-11-02T20:00:00Z'), every_days: 7 }];
    expect(offers.take(lesson, Date.parse('2026-11-15T07:30:00Z'), 'UTC')).toBeUndefined();
    expect(offers.take(lesson, Date.parse('2026-11-16T07:30:00Z'), 'UTC')).toBe('spanish');
    // 03:00 on the 3rd in UTC is 22:00 on the 2nd in New York: there, 12:00 UTC on the 16th is already two weeks on; in
    // UTC it is a day short.
    const late = [{ id: 'piano', last_done: Date.parse('2026-11-03T03:00:00Z'), every_days: 7 }];
    expect(createPursuitStepOffers(db).take(late, Date.parse('2026-11-16T12:00:00Z'), 'America/New_York')).toBe('piano');
    const utcDb = new Database(':memory:'); cleanups.push(() => { utcDb.close(); });
    expect(createPursuitStepOffers(utcDb).take(late, Date.parse('2026-11-16T12:00:00Z'), 'UTC')).toBeUndefined();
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
  /** A long-term pursuit: progress on file since `since` days ago, moved `moved` days ago, no target date. 2026-12-16 (D-342
   *  §84 slice 3) — and halfway between: progress entered in three different weeks, as a first milestone idea waits for. */
  const longTerm = (f: Awaited<ReturnType<typeof fixture>>, name: string, since: number, moved: number) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - since * DAY, evidence: [] } } } as never, NOW - since * DAY);
    const half = Math.round((since + moved) / 2);
    f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 50, unit: 'lessons', as_of: NOW - half * DAY, evidence: [] } } } as never, NOW - half * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 100, unit: 'lessons', as_of: NOW - moved * DAY, evidence: [] } } } as never, NOW - moved * DAY);
  };

  it('names the first morning a step can come, and the morning\'s read marks it that day and not the day before', async () => {
    const f = await fixture(); const page = pageOf(f);
    // The 10k's progress went in on Monday the 19th: weekly, its date months off, so its next step from two weeks on, the
    //   2nd of November (D-342 §84).
    expect(await page(f.run.id)).toEqual({ pursuit_id: f.run.id, today: '2026-10-19', last_done_on: '2026-10-19', step: { from: '2026-11-02' } });
    clock.at = Date.parse('2026-11-01T06:00:00Z'); expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
    clock.at = Date.parse('2026-11-02T06:00:00Z'); expect(steps(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Run a 10k']);
    // It came up that morning: the next from two weeks on, after the day it came up.
    expect((await page(f.run.id))?.step).toEqual({ from: '2026-11-16', last_on: '2026-11-02' });
    // Daily, due on the 5th and not yet taken: today.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: owner, settings: { how_often: 'daily' } } as never, clock.at);
    clock.at = Date.parse('2026-11-07T06:00:00Z');
    expect((await page(f.run.id))?.step).toEqual({ from: '2026-11-07', last_on: '2026-11-02' });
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

  // 2026-12-16 (D-342 §84 slice 3) — and what it waits for besides the day, as the morning goes by. 2026-12-24 (§101) — an
  //   idea given waits its season alone, taken or not.
  it('says when a milestone idea can come and what it waits for, the morning\'s read agreeing, and that one given waits its season alone', async () => {
    const f = await fixture(); const page = pageOf(f);
    const piano = longTerm(f, 'Learn piano', 730, 3);
    // Two years on file, in three weeks of it, moved three days ago, no target date: one can come now. The 10k is due within
    //   a year: none.
    expect((await page(piano.id))?.milestone).toEqual({ from: '2026-10-19' });
    expect((await page(f.run.id))?.milestone).toBeUndefined();
    expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Learn piano']);
    // Offered: a season on (2026-12-06, D-342 §40: moved or not). Given an idea, the same.
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    createPursuitMilestoneReviews(f.db).said('- Learn piano: look into a Grade 2 piano exam by 30 November, at 16:30', (id) => f.work.readAsset(id)?.name,
      clock.at - 60_000, clock.at + MILESTONE_REVIEW_HOLD_MS);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // A second long one waits a month after any: from the 18th of November, and the morning marks it that day, not before;
    //   painted the day before, so not on a break.
    const paint = longTerm(f, 'Learn to paint', 200, 5);
    expect((await page(paint.id))?.milestone).toEqual({ from: '2026-11-18' });
    clock.at = Date.parse('2026-11-17T06:00:00Z'); expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual([]);
    sessionsOn(f, paint.id, clock.at);
    clock.at = Date.parse('2026-11-18T06:00:00Z'); expect(milestones(await f.read(runOf(f.managed.schedule_id)))).toEqual(['Learn to paint']);
    // A session recorded done, its progress unchanged (2026-12-01): the same.
    sessionsOn(f, piano.id, clock.at - 3_600_000);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // The piano's progress moves: the same.
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 104, unit: 'lessons', as_of: clock.at, evidence: [] } } } as never, clock.at);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // The owner sets one on its path: none while it is ahead; reached, the season's day.
    const exam = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Grade 2 piano exam', class_id: PURSUIT_CLASS_ID, belongs_to: piano.id,
      settings: { milestone: true }, dates: { target_on: '2026-12-12' } } as never, clock.at);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18', waits: 'milestone' });
    f.work.writeAsset({ id: exam.id, source_id: 'recued.asset', source: owner, status: 'retired', attributes: { ended_as: 'reached' } } as never, clock.at);
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // Nothing done for over two weeks: no break for one stepped every other week (2026-12-21, D-342 §95; it was one).
    clock.at = Date.parse('2026-12-04T06:00:00Z');
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    // One with no sessions yet: sessions in three weeks, or a milestone set; from a week after it was made, and a month after
    //   the painting's.
    const cello = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Learn cello', class_id: PURSUIT_CLASS_ID } as never, clock.at);
    expect((await page(cello.id))?.milestone).toEqual({ from: '2026-12-18', waits: 'sessions' });
    // Nothing done for over four weeks, twice the days to the step due after the last: on a break, until the next
    //   session.
    clock.at = Date.parse('2026-12-16T06:00:00Z');
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18' });
    clock.at = Date.parse('2026-12-17T06:00:00Z');
    expect((await page(piano.id))?.milestone).toEqual({ from: '2027-01-18', waits: 'break' });
  });

  it('works each out from the facts it is given: the later of done and came up, the evening on its step\'s days, and none where none can come', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    const at = Date.parse('2026-11-10T08:00:00Z'); const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
    const base = { now: at, time_zone: 'UTC', suggestions: 'on' as const, close_day: true };
    // Done on the 1st, came up on the 5th: two weeks after the 5th (every other week with no date near, D-342 §84).
    expect(pursuitSchedule({ ...base, asset: asset({}), last_done: day('2026-11-01'), offered: day('2026-11-05') }).step)
      .toEqual({ from: '2026-11-19', last_on: '2026-11-05' });
    // Monthly, done on the 1st: from the 1st of December; never done nor asked about in the evening: this evening.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'monthly', evening: true }), last_done: day('2026-11-01') }))
      .toMatchObject({ step: { from: '2026-12-01' }, evening: { from: '2026-12-01' } });
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true }) }).evening).toEqual({ from: '2026-11-10' });
    // 2026-12-16 (D-342 §84) — the evening on its step's days, an evening's ask counted as one. Asked this evening already:
    //   the next two weeks on; daily, five of its days on. Offered a step this morning and not asked yet: tonight. Close
    //   the day off: none.
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true }), asked: '2026-11-10' }).evening).toEqual({ from: '2026-11-24', last_on: '2026-11-10' });
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true, how_often: 'daily' }), asked: '2026-11-10' }).evening).toEqual({ from: '2026-11-15', last_on: '2026-11-10' });
    expect(pursuitSchedule({ ...base, asset: asset({ evening: true }), offered: Date.parse('2026-11-10T07:00:00Z') }))
      .toMatchObject({ step: { from: '2026-11-24', last_on: '2026-11-10' }, evening: { from: '2026-11-10' } });
    expect(pursuitSchedule({ ...base, close_day: false, asset: asset({ evening: true }) }).evening).toEqual({ off: 'close_day_off' });
    expect(pursuitSchedule({ ...base, asset: asset({}) })).not.toHaveProperty('evening');
    // A milestone comes in the suggestions: none where they cannot name it.
    const milestone = { at: day('2026-12-01'), once_moved: false };
    expect(pursuitSchedule({ ...base, asset: asset({}), milestone }).milestone).toEqual({ from: '2026-12-01' });
    // 2026-12-16 (D-342 §84 slice 3) — and what it waits for besides the day.
    expect(pursuitSchedule({ ...base, asset: asset({}), milestone: { ...milestone, waits: 'sessions' } }).milestone)
      .toEqual({ from: '2026-12-01', waits: 'sessions' });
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
  // 2026-12-16 (D-342 §84) — its due days are a week apart, on the first of its days, and with no date near it comes on
  //   every other one.
  it('offers a weekly one due on a weekday on the first of its days, then two of its weeks after it came up', () => {
    const offers = offersOf();
    // Done nine days ago, on Saturday the 10th: its due days are the 17th and the 24th, so due on the 24th only.
    const weekend = [{ id: 'long-run', last_done: NOW - 9 * DAY, every_days: 7, days: ['sat', 'sun'] as const }];
    for (const day of [0, 1, 2, 3, 4]) expect(offers.take(weekend, NOW + day * DAY, 'UTC'), `day ${String(day)}`).toBeUndefined();
    expect(offers.take(weekend, NOW + 5 * DAY, 'UTC')).toBe('long-run');
    // It came up on Saturday: not on Sunday, a day on, nor on the next Saturday, but on the one after.
    expect(offers.take(weekend, NOW + 6 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekend, NOW + 12 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekend, NOW + 19 * DAY, 'UTC')).toBe('long-run');
  });
  // 2026-12-16 (D-342 §84) — then on every fifth of its days, with no date near.
  it('offers a daily one never done nor offered on the first of its days, then on every fifth of them', () => {
    const offers = offersOf();
    const weekdays = [{ id: 'spanish', every_days: 1, days: ['mon', 'tue', 'wed', 'thu', 'fri'] as const }];
    expect(offers.take(weekdays, NOW + 5 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekdays, NOW + 6 * DAY, 'UTC')).toBeUndefined();
    expect(offers.take(weekdays, NOW + 7 * DAY, 'UTC')).toBe('spanish');
    // Offered on Monday the 26th: Tuesday to Friday are four of its days, the next Monday the fifth.
    for (const day of [8, 9, 10, 11, 12, 13]) expect(offers.take(weekdays, NOW + day * DAY, 'UTC'), `day ${String(day)}`).toBeUndefined();
    expect(offers.take(weekdays, NOW + 14 * DAY, 'UTC')).toBe('spanish');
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
    // The 10k's progress went in on Monday the 19th: weekly on Tuesdays, its due days the 27th and 3 November, and with
    //   its date months off on every other one (D-342 §84): from the 3rd.
    f.work.writeAsset({ id: f.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { days: ['tue'] } } as never, clock.at);
    expect((await pageOf())?.step).toEqual({ from: '2026-11-03' });
    clock.at = Date.parse('2026-10-27T06:00:00Z'); expect(await steps()).toEqual([]);
    clock.at = Date.parse('2026-11-02T06:00:00Z'); expect(await steps()).toEqual([]);
    clock.at = Date.parse('2026-11-03T06:00:00Z'); expect(await steps()).toEqual(['Run a 10k']);
    // It came up that morning: the next two of its weeks on.
    expect((await pageOf())?.step).toEqual({ from: '2026-11-17', last_on: '2026-11-03' });
  });
  it('says on the page the first of its days a step and an evening\'s question can come', () => {
    const asset = (settings: Record<string, unknown>) => ({ id: 'p', class_id: PURSUIT_CLASS_ID, settings, status: 'active' }) as unknown as Asset;
    // Tuesday 10 November; the 1st was a Sunday.
    const at = Date.parse('2026-11-10T08:00:00Z'); const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
    const base = { now: at, time_zone: 'UTC', suggestions: 'on' as const, close_day: true };
    // Weekly at weekends, done on Sunday the 1st: its due days the 8th and the 15th, and with no date on every other one
    //   (D-342 §84): the 15th, the evening on the step's day.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['sat', 'sun'], evening: true }), last_done: day('2026-11-01') }))
      .toMatchObject({ step: { from: '2026-11-15' }, evening: { from: '2026-11-15' } });
    // Never done nor asked: today when today is one of its days, else the next of them.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['tue'], evening: true }) })).toMatchObject({ step: { from: '2026-11-10' }, evening: { from: '2026-11-10' } });
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['thu'], evening: true }) })).toMatchObject({ step: { from: '2026-11-12' }, evening: { from: '2026-11-12' } });
    // Monthly on Sundays, done on the 1st: a month on is 1 December, a Tuesday, so Sunday the 6th.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'monthly', days: ['sun'] }), last_done: day('2026-11-01') }).step).toEqual({ from: '2026-12-06' });
    // Asked this evening: a week on is Tuesday the 17th, the next of its days from then Wednesday the 18th, and the one
    //   after, Wednesday the 25th, is its step's day.
    expect(pursuitSchedule({ ...base, asset: asset({ days: ['wed', 'sat'], evening: true }), asked: '2026-11-10' }).evening)
      .toEqual({ from: '2026-11-25', last_on: '2026-11-10' });
    // Daily, never done nor asked: the first of its days, Saturday the 14th, the evening with it (no longer every evening).
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'daily', days: ['sat', 'sun'], evening: true }) }))
      .toMatchObject({ step: { from: '2026-11-14' }, evening: { from: '2026-11-14' } });
  });
});

// 2026-12-05 (the owner: "go ahead add and after item 5", of many pursuits due on one day: "will model slot them
//   accordingly?") — one a morning, pursuits due together took turns: two kept to Saturdays came every other Saturday.
describe('2026-12-05 — up to two pursuits a morning, the ones left longest first', () => {
  const DAY_MS = 86_400_000;
  it('offers the two left longest, in that order, holds them through the run, and the third waits its turn', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    // Each due, two weeks and more on (every other week with no date near, D-342 §84).
    const three = [{ id: 'run', last_done: NOW - 15 * DAY_MS, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY_MS, every_days: 7 },
      { id: 'piano', last_done: NOW - 17 * DAY_MS, every_days: 7 }];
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
    // The piano, offered alone two weeks before: its offer is the older.
    expect(offers.takeUpTo([{ id: 'piano', last_done: NOW - 30 * DAY_MS, every_days: 7 }], NOW - 14 * DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['piano']);
    // Two weeks on (every other week, D-342 §84) both are due, Spanish never done and so left longer: taken first, and
    // read back first.
    const both = [{ id: 'piano', last_done: NOW - 30 * DAY_MS, every_days: 7 }, { id: 'spanish', every_days: 7 }];
    expect(offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
    expect(offers.takeUpTo(both, NOW + 1_000, 'UTC', STEPS_A_MORNING)).toEqual(['spanish', 'piano']);
  });

  // 2026-12-16 (D-342 §84) — both behind on a total with numbers, so on each of their due days.
  it('two kept to one day of the week come together on it, each week, not every other week', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const day = pursuitDayOf('2026-10-19');
    const behind = { behind: true };
    const both = [{ id: 'swim', last_done: NOW - 7 * DAY_MS, every_days: 7, days: [day], scale: behind },
      { id: 'paint', last_done: NOW - 7 * DAY_MS, every_days: 7, days: [day], scale: behind }];
    expect(offers.takeUpTo(both, NOW, 'UTC', STEPS_A_MORNING)).toEqual(['paint', 'swim']);
    expect(offers.takeUpTo(both, NOW + 7 * DAY_MS, 'UTC', STEPS_A_MORNING)).toEqual(['paint', 'swim']);
  });

  it('settles each offer by itself: the one the morning had no room for comes again the next morning it is due', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const names: Record<string, string> = { spanish: 'Learn Spanish', piano: 'Learn piano' };
    const both = [{ id: 'piano', last_done: NOW - 16 * DAY_MS, every_days: 7 }, { id: 'spanish', last_done: NOW - 20 * DAY_MS, every_days: 7 }];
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
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    // A run that names private items reads both: Spanish, never done, left longest; the run two weeks on (every other week
    // with its date months off, D-342 §84).
    const naming = createSituationAccess({ contracts: createContractStore(f.db), query: f.query, now: () => clock.at, isVaultUnlocked: () => true,
      isPrivate: item => f.scheduled.isPrivateItem(item), readsPursuits: source => f.scheduled.readsPursuits(source), showsWithheldValues: () => true });
    expect(marks((await naming.read({ time: TOMORROW }, runOf(f.managed.schedule_id), undefined, 'UTC')).clusters.flatMap(cluster => cluster.items)))
      .toEqual([['Learn Spanish', { how_often: 'slowly' }], ['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19' }]]);
    // One alone: the same.
    const alone = await fixture();
    alone.work.writeAsset({ id: alone.run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 7, unit: 'km', as_of: Date.parse('2026-10-19T22:00:00Z'), evidence: [] } } } as never, NOW);
    expect(marks(await alone.read(runOf(alone.managed.schedule_id)))).toEqual([['Run a 10k', { how_often: 'slowly', last_done: 'Mon 2026-10-19' }]]);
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
    // Practice on Monday the 5th at 18:00, and a skipped one on Sunday the 18th: two weeks on, the lawyer is due (weekly,
    // every other week with no date, D-342 §84), the club is not (monthly).
    session(f, club, Date.parse('2026-10-05T18:00:00Z')); session(f, club, Date.parse('2026-10-18T18:00:00Z'), 'skipped');
    expect(ours(await f.read(runOf(f.managed.schedule_id)))).toEqual([['Become a lawyer', { how_often: 'slowly', last_done: 'Mon 2026-10-05' }]]);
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
    // 2026-12-08 (D-342 §44) — after the step's purpose, which follows the step sentence. 2026-12-16 (D-342 §84) — its
    //   example with no day count.
    expect(prompt).toContain('less after a bad night or on a return after a break, more only by its pace. '
      // 2026-12-26 — and after how much a day I was ill asks for.
      + 'After a day I skipped because I am ill or hurt, a small, gentle one, only if I feel up to it; once I am back, start from what I did '
      + 'last and go up a little at a time. A marked pursuit with part_of is part of those bigger pursuits, the nearest first: its '
      + 'line also says in a few words which one it works toward (for example "- Debate practice at 16:30: …, toward '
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
    // Done Monday the 5th at 18:00: the club (monthly) is kept up with; the lawyer (weekly, every other week with no date,
    // D-342 §84) is due two weeks on, from it.
    const g = await fixture();
    const lawyer = await pursuit(g, 'Become a lawyer'); const team = await pursuit(g, 'Debate club', lawyer, { settings: { how_often: 'monthly' } });
    await task(g, 'Prepare the motion', team, Date.parse('2026-10-05T18:00:00Z'));
    expect(marks(await g.read(runOf(g.managed.schedule_id)), names)).toEqual([['Become a lawyer', { how_often: 'slowly', last_done: 'Mon 2026-10-05' }]]);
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
    // Left longest alone: the cases (16 days) and the hearings (15) win over the guitar (14), each due (every other week
    // with no date, D-342 §84).
    expect(createPursuitStepOffers(before).takeUpTo([due('cases', 16), due('hearings', 15), due('guitar', 14)], at, 'UTC', 2)).toEqual(['cases', 'hearings']);
    // The law tree worked on 14 times these two weeks, the guitar once: the guitar first, then the law step left longest.
    expect(createPursuitStepOffers(after).takeUpTo([due('cases', 16, 14), due('hearings', 15, 14), due('guitar', 14, 1)], at, 'UTC', 2)).toEqual(['guitar', 'cases']);
    before.close(); after.close();
  });

  it('gives the guitar the morning when the law tree was worked on most of the fortnight, whatever waited longest', async () => {
    const f = await fixture();
    // 2026-12-16 (D-342 §84) — daily, so each is due eight days on (every fifth of its days with no date): weekly, every
    //   other week, none worked on within the fortnight would be due.
    const pursuit = async (name: string, parent?: { id: string }, how_often = 'daily') => {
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
    // 2026-12-16 (D-342 §84) — daily, so each is due eight days on (every fifth of its days with no date).
    const make = async (name: string, parent?: { id: string }) => {
      const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, settings: { how_often: 'daily' },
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
    // 2026-12-24 (§39 amended a fourth time) — and near it, the steps its pursuit has left: the block of that day, below.
    expect(lsat).toMatchObject({ kind: 'pursuit', milestone: { on: '2026-11-30', days_left: 42 }, part_of: ['Get into law school'] });
    expect(lsat).not.toHaveProperty('suggest_step');
    expect(lsat).not.toHaveProperty('review_milestone');
    expect(await marksOf(f)).not.toContain('Take the LSAT');
  });

  it('puts first the tree with a milestone within six weeks, the nearest first, before the tree worked on least', async () => {
    const at = Date.parse('2026-10-19T07:00:00Z');
    const due = (id: string, load: number, urgent_on?: number) => ({ id, every_days: 7, last_done: at - 16 * DAY, load, ...(urgent_on !== undefined ? { urgent_on } : {}) });
    const db = new Database(':memory:');
    expect(createPursuitStepOffers(db).takeUpTo([due('guitar', 0), due('law', 2, at + 30 * DAY), due('piano', 0, at + 10 * DAY)], at, 'UTC', 2)).toEqual(['piano', 'law']);
    db.close();
    // Through the morning: the law school's LSAT in 32 days puts it before the guitar and the piano, worked on less.
    //   2026-12-12 (D-342 §57) — the marks carry no order, so a third tree due makes the evidence which two are marked.
    //   2026-12-16 (D-342 §84) — daily, so each is due eight days on (every fifth of its days with no date near).
    const f = await fixture(); const daily = { settings: { how_often: 'daily' } };
    const school = await make(f, 'Get into law school', daily); await make(f, 'Take the LSAT', { parent: school, settings: { milestone: true }, dates: { target_on: '2026-11-20' } });
    const guitar = await make(f, 'Learn guitar', daily); const piano = await make(f, 'Learn piano', daily);
    session(f, school, 8); session(f, school, 9); session(f, guitar, 8); session(f, piano, 9); session(f, f.spanish, 1);
    expect(await marksOf(f)).toEqual(['Get into law school', 'Learn piano']);
    // Two months away it is no reason: the guitar and the piano, worked on less, first.
    const g = await fixture();
    const later = await make(g, 'Get into law school', daily); await make(g, 'Take the LSAT', { parent: later, settings: { milestone: true }, dates: { target_on: '2026-12-20' } });
    // A milestone already let go, two weeks off, is no reason either.
    await make(g, 'A mock trial', { parent: later, settings: { milestone: true }, dates: { target_on: '2026-11-02' }, status: 'retired', attributes: { ended_as: 'let_go' } });
    const strings = await make(g, 'Learn guitar', daily); const keys = await make(g, 'Learn piano', daily);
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

  // 2026-12-22 (§39 amended: a degree application due 30 April closed with every step the course's reading).
  // 2026-12-24 (§39 amended a fourth time) — near is the host's to say, by the steps left.
  it('tells the model what a milestone is, and that a near one\'s pursuit steps toward it, in the steps left', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    expect(prompt).toContain('A pursuit with milestone is a dated checkpoint on the path of the pursuits it is '
      + 'part of: never a step of its own. With steps_left in it, its date is near: the step of the pursuit it is '
      + 'part of works toward it, a part of what it still needs (a draft, a form, a booking), enough of it that all is '
      + 'done in that many steps, this one counted, but never past the size its pace gives, and may say so in a few '
      + 'words, by its date, never by that count ("…, the LSAT in 5 weeks"). ');
    expect(prompt).not.toContain('a step toward it may say so');
    expect(prompt).not.toContain('when it is near (its milestone days_left)');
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

  // 2026-12-16 (D-342 §84 slice 3) — once the owner set a milestone on its path (with no sessions in three weeks yet), and
  //   none over one ahead: was a week after it was made, whatever was ahead.
  it('offers a pursuit with no progress and no Where I am once a milestone is on its path and none ahead, with the milestones reached', async () => {
    const f = await fixture();
    const lawyer = await write(f, 'Become a lawyer', NOW - 8 * DAY);
    // Its part, made two days ago, is not yet a week old: the lawyer's is the idea offered.
    const school = await write(f, 'Get into law school', NOW - 2 * DAY, { belongs_to: lawyer.id });
    await write(f, 'Join the debate team', NOW - 8 * DAY, { belongs_to: lawyer.id, settings: { milestone: true }, dates: { target_on: '2026-09-01' },
      status: 'retired', attributes: { ended_as: 'reached' } });
    await write(f, 'Win a school debate', NOW - 8 * DAY, { belongs_to: school.id, settings: { milestone: true }, dates: { target_on: '2026-10-01' },
      status: 'retired', attributes: { ended_as: 'reached' } });
    // Let go, and ahead: neither is a milestone reached. Ahead, on its part's path: none over it.
    await write(f, 'A mock trial', NOW - 8 * DAY, { belongs_to: lawyer.id, settings: { milestone: true }, dates: { target_on: '2026-10-10' },
      status: 'retired', attributes: { ended_as: 'let_go' } });
    const lsat = await write(f, 'Take the LSAT', NOW - 8 * DAY, { belongs_to: school.id, settings: { milestone: true }, dates: { target_on: '2028-06-10' } });
    expect(await markOf(f, lawyer.id)).toBeUndefined();
    f.work.writeAsset({ id: lsat.id, source_id: 'recued.asset', source: owner, status: 'retired', attributes: { ended_as: 'let_go' } } as never, NOW);
    await f.occurrences.reconcileAsset(lsat.id);
    expect(await markOf(f, lawyer.id)).toEqual({ reached: ['Win a school debate (2026-10-01)', 'Join the debate team (2026-09-01)'] });
  });

  // 2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
  //   — was a week: the model had nothing to go on, and every year's first idea came on the first Saturday.
  it('waits for sessions in three different weeks for a pursuit just made, a week at the least', async () => {
    const f = await fixture();
    const lawyer = await write(f, 'Become a lawyer', NOW - 3 * DAY);
    expect(await markOf(f, lawyer.id)).toBeUndefined();
    // A week on, a session on the 20th: one week of them.
    clock.at = NOW + 4 * DAY; sessionsOn(f, lawyer.id, NOW + DAY);
    expect(await markOf(f, lawyer.id)).toBeUndefined();
    // The 27th: two.
    clock.at = NOW + 9 * DAY; sessionsOn(f, lawyer.id, NOW + 8 * DAY);
    expect(await markOf(f, lawyer.id)).toBeUndefined();
    // The 3rd of November: three.
    clock.at = NOW + 16 * DAY; sessionsOn(f, lawyer.id, NOW + 15 * DAY);
    expect(await markOf(f, lawyer.id)).toBe(true);
  });

  it('counts a pursuit brought in with years of progress as old as its first progress, not the day it was made', async () => {
    const f = await fixture();
    // Made two days ago, its lessons on file since two years back, in three weeks of them (2026-12-16, D-342 §84 slice 3).
    const cello = await write(f, 'Learn cello', NOW - 2 * DAY, { readings: { progress: { value: 40, unit: 'lessons', as_of: NOW - 2 * DAY, evidence: [] } } });
    f.work.writeAsset({ id: cello.id, source_id: 'recued.asset', source: owner, readings: { progress: { value: 1, unit: 'lessons', as_of: NOW - 730 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
    f.work.writeAsset({ id: cello.id, source_id: 'recued.asset', source: owner, readings: { progress: { value: 20, unit: 'lessons', as_of: NOW - 365 * DAY, evidence: [] } } } as never, NOW - 2 * DAY);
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
   *  (thirteen), 2 hours `ago[1]` days ago (three). 2026-12-16 (D-342 §84) — far behind, so on every third of its days,
   *  of which this morning is one (was eleven and one: due every day). */
  const practice = (f: Awaited<ReturnType<typeof fixture>>, settings: Record<string, unknown> = { how_often: 'daily' }, target = '30 hours',
    ago: readonly [number, number] = [13, 3]) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Practise piano', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2026-10-29' }, attributes: { target, why: 'To play for my family' }, settings,
      readings: { progress: { value: 0, unit: 'hours', as_of: NOW - ago[0] * DAY, evidence: [] } } } as never, NOW - ago[0] * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 2, unit: 'hours', as_of: NOW - ago[1] * DAY, evidence: [] } } } as never, NOW - ago[1] * DAY);
  };
  const FAR = { unit: 'hours', by: '2026-10-29', days_left: 10, state: 'far_behind', to_go: 28, needed: { value: 2.8, per: 'day' },
    so_far: { value: 0.2, per: 'day', since: '2026-10-06' } };
  const itemOf = async (f: Awaited<ReturnType<typeof fixture>>, id: string) => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === id);

  // 2026-12-11 (D-342 §55; the owner: "I dont know if thresholds looks like a setting because we cannot assume") — once
  //   for each target and date: the owner's answer stands (was: again each week).
  it('gives the pace with the step, and far behind an offer of a smaller goal: held through the run, then not again for that target and date', async () => {
    const f = await fixture();
    const piano = practice(f);
    expect(await itemOf(f, piano.id)).toMatchObject({ suggest_step: { how_often: 'every fifth day' }, pace: { ...FAR, offer_smaller: true } });
    // A second read of the same run: the same offer.
    clock.at = NOW + 10 * 60_000;
    expect((await itemOf(f, piano.id))?.pace).toEqual({ ...FAR, offer_smaller: true });
    // The next morning it is offered a step, three of its days on (far behind, D-342 §84): a pace, still far behind, and no
    // offer.
    clock.at = NOW + 3 * DAY;
    const next = await itemOf(f, piano.id);
    expect(next).toMatchObject({ suggest_step: {}, pace: { state: 'far_behind', days_left: 7, needed: { value: 4, per: 'day' } } });
    expect(next?.pace).not.toHaveProperty('offer_smaller');
    // A week after the offer, the goal kept: still far behind, and not asked again.
    clock.at = NOW + 7 * DAY;
    const week = await itemOf(f, piano.id);
    expect(week?.pace).toMatchObject({ state: 'far_behind', days_left: 3 });
    expect(week?.pace).not.toHaveProperty('offer_smaller');
    // The owner moves the date: still far behind with it, and asked once, on its next morning and not the one after.
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, dates: { target_on: '2026-11-30' } } as never, clock.at);
    clock.at = NOW + 10 * DAY;
    expect((await itemOf(f, piano.id))?.pace).toMatchObject({ by: '2026-11-30', state: 'far_behind', offer_smaller: true });
    clock.at = NOW + 13 * DAY;
    expect((await itemOf(f, piano.id))?.pace).toMatchObject({ by: '2026-11-30', state: 'far_behind' });
    expect((await itemOf(f, piano.id))?.pace).not.toHaveProperty('offer_smaller');
  });

  // 2026-12-18 (D-342 §86; the owner: "bigger step can say the recorded # units, so both big or small works the same") —
  //   with two gains on file, the morning's read sizes the bigger step its line asks for; with one (above), none.
  it('gives the size of a bigger step from the owner\'s own gains, behind, with two gains on file', async () => {
    const f = await fixture();
    // 0 hours thirteen days ago, 2 eight days ago, 3 three days ago: done last three days ago, as above, since its step's
    //   due day counts from then (a reading yesterday would put this morning's step two days off, and offer none).
    const piano = practice(f, undefined, undefined, [13, 8]);
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 3, unit: 'hours', as_of: NOW - 3 * DAY, evidence: [] } } } as never, NOW - 3 * DAY);
    // Gains of 2 and 1 hours: a usual day's 1.5, and half as much again, rounded up to a whole hour, 3.
    expect((await itemOf(f, piano.id))?.pace).toMatchObject({ state: 'far_behind', to_go: 27, size: { usual: 1.5, bigger: 3 } });
  });

  it('offers no smaller goal to a pursuit on track, even on its first morning', async () => {
    const f = await fixture();
    // 4 hours by the 29th: 2 to go in ten days, 0.2 a day, the pace so far. On track, so on every fifth of its days
    // (D-342 §84): last worked on five days ago.
    const piano = practice(f, { how_often: 'daily' }, '4 hours', [15, 5]);
    expect((await itemOf(f, piano.id))?.pace).toEqual({ unit: 'hours', by: '2026-10-29', days_left: 10, state: 'on_track', to_go: 2,
      needed: { value: 0.2, per: 'day' }, so_far: { value: 0.2, per: 'day', since: '2026-10-04' } });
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
      + '"so_far":{"value":0.2,"per":"day","since":"2026-10-06"},"offer_smaller":true}');
  });

  // 2026-12-07 (slice 2; the owner: "do slice 2") — the words, as replayed on the season's mornings (D-342 §42).
  it('tells the model what a marked pursuit\'s pace does to its line, and to offer a smaller goal only when marked', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);
    // 2026-12-18 (D-342 §86) — the bigger step's size, from the read's `size`, named in its unit.
    const words = 'A marked pursuit with pace has a number to reach by a day: pace gives what is left (to_go, in its unit), '
      + 'the days left, what they need a day or a week (needed), what my own numbers show I have done (so_far), '
      + 'where that leaves me (state), and, behind, what a usual day of mine adds and a bigger step\'s size, in its '
      + 'unit (size: usual, bigger). On its line: on_track, nothing more, or that I am on track; behind or '
      + 'far_behind, make the step itself bigger than usual: with size, as big as its bigger, named in its unit '
      + '("<bigger> <its unit>"); without, such as a longer session, naming no length the read does not give; and '
      + 'say in a few words what is left and the days left; '
      + 'unknown, what the days left need, as needed gives it, never that I am behind; '
      // 2026-12-24 (D-342 §102) — a number the latest sessions have left behind: by what those were.
      + 'not_current, nothing of it: go by my latest sessions, and where they were something else, such as exercises for an '
      + 'injury, make it an easy return. '
      // 2026-12-19 (D-342 §89) — a best's next one to reach, from the read's `next_best`, named in its unit.
      + 'With best, the number is my best so far, not a total: with next_best, make the step one try at that next '
      + 'best, the way the target counts it, named in its unit ("<next_best> <its unit>"), and say in a few words what is '
      + 'left and the days left. '
      // 2026-12-26 (D-342 §109) — a best tried once a week, the days between easier.
      + 'With easier, I try for a new best once a week and today is not that day: make the step an easier one of about that '
      + 'size or less, named in its unit, not a new best, and say nothing of what is left. '
      // 2026-12-23 (D-342 §98) — a long race's peak, held once reached, the easing off, and a long run's hours.
      // 2026-12-24 (D-342 §100) — the long run's own size, and the coming back from a very long one; no "race day" here.
      + 'With peak, it is a long distance to run on its date: the longest run before that day is the peak, reached by '
      + 'peak_by, about three weeks before, never the whole distance. With long_run, make the step a long run of about '
      + 'that size or less, not a new best, and say it keeps my distance for that day, by its date or by what the pursuit '
      // 2026-12-25 (D-342 §105) — an easier one after a long one.
      + 'calls it; with easy_run, I ran a long one in the last nine days: an easier run of about that size after it, not a new '
      + 'best, so I am fresh for the next long one, and say nothing of what is left; '
      + 'with ease_to, that day is near: an easy run of that size, the easing off before it. With recover_to, I '
      + 'ran a very long one in the last four weeks: make the step an easy run of about that size, coming back from it, '
      + 'not a new best; at 0, a walk or a rest, no run yet. '
      // 2026-12-24 (D-342 §102) — the way back after a long break, and below, a date it no longer fits.
      + 'With back_to, I am coming back after weeks without one: make the step an easy one of about that size, not a new '
      + 'best, less where I said how far I may go, and say nothing of what is left. '
      + 'A long run takes hours: put it where that many hours are free, early enough to end in daylight, and make it shorter '
      + 'when fewer are free. '
      // 2026-12-24 (D-342 §103) — a goal's own day, near enough to it.
      + 'With whole, today is the day I set for it: make the step all of it in one go, named in its unit ("<whole> <its unit>"), '
      + 'early enough, and say that today is the day I set; where an item is in its way, say which. '
      // 2026-12-25 (D-342 §108) — beside a marathon, a short, gentle step for the body, whatever it is usually.
      + 'Where all of it takes hours, any other step that day that is work for the body is a short, gentle one after it, '
      + 'ten or fifteen easy minutes, whatever its milestone still needs. '
      + 'With offer_smaller, and only then, give a line of its own right after the step, as "- <the pursuit>: '
      + '<needed> <its unit> a <day or week> by <its day> is more than twice your <so_far> so far; would you '
      + 'rather aim for less by then, or a later date?", for me to decide. With later_date, and only then, that line is '
      + '"- <the pursuit>: after your weeks off, <its day> comes too soon; would you rather make it <later_date>?", each day '
      + 'in words ("5 May"). Pace never adds a step, and after a '
      // 2026-12-16 (D-342 §84) — nor on a return after a break: an easy one, with no catching up. 2026-12-26 — nor to one who is ill:
      //   behind on 100 km, the morning after "sick" gave a bigger step 9 of 10.
      + 'bad night, on a return after a break or after a day I was ill or hurt it changes nothing: one gentle step, with no bigger step and no offer.';
    expect(prompt).toContain(words);
    // After what a part says it works toward, and before the noes: what the marked pursuit's own line holds.
    expect(prompt.indexOf(words)).toBeGreaterThan(prompt.indexOf('toward becoming a lawyer"). '));
    expect(prompt.indexOf(words)).toBeLessThan(prompt.indexOf('Read what I said no to'));
  });

  it('gives no pace the morning a pursuit is offered a milestone idea, and the next morning gives it, with its offer', async () => {
    const f = await fixture();
    // 100 books by mid-2028, over a year out: ten on file two hundred days ago, eleven three days ago. Far behind (so on
    // every third of its days, D-342 §84), and long enough to be offered a milestone idea, which the morning gives that
    // pursuit instead.
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Read 100 books', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2028-06-30' }, attributes: { target: '100 books' }, settings: { how_often: 'daily' },
      readings: { progress: { value: 10, unit: 'books', as_of: NOW - 200 * DAY, evidence: [] } } } as never, NOW - 200 * DAY);
    const books = f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 11, unit: 'books', as_of: NOW - 3 * DAY, evidence: [] } } } as never, NOW - 3 * DAY);
    // 2026-12-16 (D-342 §84 slice 3) — and a session ten days ago: three weeks of it, as a first idea waits for.
    sessionsOn(f, books.id, NOW - 10 * DAY);
    const first = await itemOf(f, books.id);
    expect(first).toMatchObject({ review_milestone: true, suggest_step: { how_often: 'every fifth day' } });
    expect(first).not.toHaveProperty('pace');
    // Its next step, three of its days on.
    clock.at = NOW + 3 * DAY;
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
  // 2026-12-16 (D-342 §84) — from what I recorded and why I do it, no longer how long it has been; how much stays my usual
  //   session, less after a bad night or on a return after a break, more only by its pace.
  const PURPOSE = 'Shape each step from what I recorded and why I do it, as a good coach would for me today, so that I am likely to do it '
    + 'and it moves me toward why I do it: what to do, not only when, and as much as I usually do, less after a bad night or on a return after '
    + 'a break, more only by its pace. ';
  // 2026-12-26 — what comes after it: a day I was ill or hurt, and the first ones back. Replayed, "sick" brought the usual 30 minutes
  //   the next morning; no example of a step, as above.
  const ILL = 'After a day I skipped because I am ill or hurt, a small, gentle one, only if I feel up to it; once I am back, start '
    + 'from what I did last and go up a little at a time. ';
  const promptOf = () => agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1, suggestions: true } as never);

  // 2026-12-22 (D-342 §39 amended a third time) — after a last day's step too, as replayed.
  it('asks for what by the step\'s purpose, once, right after a return after a break and a last day, before part_of',
    () => {
    const prompt = promptOf();
    expect(prompt.split(PURPOSE)).toHaveLength(2);
    const at = prompt.indexOf(PURPOSE);
    const due = 'with nothing new and no catching up. With last_day in its suggest_step, its own date is today or '
      + 'tomorrow: the step gets it done by then, even after a bad night or a break, as the least that still does it. ';
    expect(prompt.slice(at - due.length, at)).toBe(due);
    expect(prompt.slice(at + PURPOSE.length).startsWith(`${ILL}A marked pursuit with part_of`)).toBe(true);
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
    // The 10k is weekly, and due on Monday 2 November (every other week, its date months off: D-342 §84).
    set(f, f.run.id, { how_often: 'off' });
    // 2026-12-12 (D-342 §68) — guitar is due that morning: the read lists the pursuits only on one that offers a step.
    await guitarDue(f);
    clock.at = Date.parse('2026-11-02T06:00:00Z');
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
    // Sessions in three weeks: an idea can come (2026-12-16, D-342 §84 slice 3; was a week old, §40).
    const lawyer = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Become a lawyer', class_id: PURSUIT_CLASS_ID,
      settings: { milestone_ideas: false } } as never, NOW - 20 * DAY);
    await f.occurrences.reconcileAsset(lawyer.id);
    sessionsOn(f, lawyer.id, NOW - 15 * DAY, NOW - 8 * DAY, NOW - DAY);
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
    // 2026-12-26 — on Saturdays only, paused until a Tuesday: it comes that Saturday, the 5th, by day and in the evening.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'weekly', evening: true, days: ['sat'] }) }))
      .toMatchObject({ step: { from: '2026-12-05', paused_until: '2026-12-01' }, evening: { from: '2026-12-05', paused_until: '2026-12-01' } });
    // Once a month, last offered two days ago: neither comes the day the pause ends.
    expect(pursuitSchedule({ ...base, asset: asset({ how_often: 'monthly', evening: true }), offered: Date.parse('2026-11-08T08:00:00Z') }))
      .toMatchObject({ step: { from: '2026-12-08', paused_until: '2026-12-01' }, evening: { from: '2026-12-08', paused_until: '2026-12-01' } });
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

  // 2026-12-16 (D-342 §84) — the 10k due on 2 November (every other week, its date months off), said no to the Tuesday
  //   before until the 9th.
  it('ends when something is done of it after the no, or the no is deleted', async () => {
    const done = await fixture(); const doneYours = yoursOf(done);
    no(done, done.run.id, '2026-10-27T18:00:00Z', '2026-11-09');
    record(done, done.run.id, '2026-10-29T07:00:00Z', { outcome: 'done' });
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect((await doneYours.snapshot({ asset_id: done.run.id })).pursuit_schedule?.step).not.toHaveProperty('paused_until');
    const gone = await fixture(); const goneYours = yoursOf(gone);
    const kept = no(gone, gone.run.id, '2026-10-27T18:00:00Z', '2026-11-09');
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect((await goneYours.snapshot({ asset_id: gone.run.id })).pursuit_schedule?.step).toMatchObject({ paused_until: '2026-11-09' });
    history(gone).deleteEpisode(kept.id, clock.at);
    expect((await goneYours.snapshot({ asset_id: gone.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-11-02' });
    expect(await steps(gone)).toEqual(['Run a 10k']);
  });

  // 2026-12-16 (D-342 §84 slice 3) — nor back from it, until a session: a break is no session for over two weeks, paused or
  //   not, and the morning of a return brings no milestone idea.
  it('marks no milestone idea while it is paused, nor after until its next session', async () => {
    const f = await fixture();
    const lawyer = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Become a lawyer',
      class_id: PURSUIT_CLASS_ID } as never, NOW - 20 * DAY);
    await f.occurrences.reconcileAsset(lawyer.id);
    sessionsOn(f, lawyer.id, NOW - 15 * DAY, NOW - 8 * DAY, NOW - DAY);
    no(f, lawyer.id, '2026-10-18T18:00:00Z', '2026-11-30');
    const mark = async () => (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === lawyer.id)?.review_milestone;
    expect(await mark()).toBeUndefined();
    clock.at = Date.parse('2026-11-30T06:00:00Z');
    expect(await mark()).toBeUndefined();
    sessionsOn(f, lawyer.id, clock.at - 3_600_000);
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

  // 2026-12-16 (D-342 §84) — the 10k due on 2 November (every other week, its date months off), said no to the Tuesday
  //   before until the 16th.
  it('offers a step again once the owner ends the pause, its read no longer saying the day, until a later no', async () => {
    const f = await fixture(); const yours = yoursOf(f);
    no(f, f.run.id, '2026-10-27T18:00:00Z', '2026-11-16');
    clock.at = Date.parse('2026-11-02T06:00:00Z');
    expect(await steps(f)).toEqual([]);
    // Ended from Yours on a device whose clock is an hour ahead: held to the server's time.
    await yours.command({ action: 'asset.update', id: f.run.id, patch: { settings: { pause_lifted_at: clock.at + 3_600_000 } } } as never,
      { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' } as ExecutionSource);
    expect(f.work.readAsset(f.run.id)!.settings.pause_lifted_at).toBe(clock.at);
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toEqual({ from: '2026-11-02' });
    expect(await steps(f)).toEqual(['Run a 10k']);
    const item = (await f.read(runOf(f.managed.schedule_id))).find(row => row.ref.id === f.run.id);
    expect(item?.recorded?.said_no?.[0]).toBe('Tue 2026-10-27: A run (too busy)');
    // A no the owner gives after it holds the pursuit off again, as its page says (its step came yesterday, so the
    // morning would offer none today either way).
    clock.at = Date.parse('2026-11-03T06:00:00Z');
    no(f, f.run.id, '2026-11-02T18:00:00Z', '2026-11-23');
    expect(await steps(f)).toEqual([]);
    expect((await yours.snapshot({ asset_id: f.run.id })).pursuit_schedule?.step).toMatchObject({ paused_until: '2026-11-23' });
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
    // Moving to Madrid, left 20 days, counts its Spanish (17) and its flat hunt (16); the piano stands alone (15). Each is
    //   due (every other week with no date, D-342 §84).
    const morning = [due('move', 20, ['spanish', 'flat']), due('spanish', 17), due('flat', 16), due('piano', 15)];
    expect(offers.takeUpTo(morning, at, 'UTC', 2)).toEqual(['move', 'piano']);
    // The next morning the move and the piano were asked about: the two parts, side by side, both come.
    expect(offers.takeUpTo(morning, at + DAY, 'UTC', 2)).toEqual(['spanish', 'flat']);
    // A part left longer than its pursuit takes the morning, and the pursuit waits behind one that stands alone.
    const other = new Database(':memory:');
    expect(createPursuitStepOffers(other).takeUpTo([due('move', 15, ['spanish']), due('spanish', 25), due('piano', 14)], at, 'UTC', 2))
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
    // The move did a session of its own 15 days ago and its Spanish 20: both are due (every other week with no date,
    //   D-342 §84), the Spanish left longest. The fixture's own pursuits were done yesterday.
    const f = await fixture(); session(f, f.run, 1); session(f, f.spanish, 1);
    const move = await pursuit(f, 'Move to Madrid'); const words = await pursuit(f, 'Spanish for the move', move);
    session(f, move, 15); session(f, words, 20);
    expect(await marksOf(f)).toEqual(['Spanish for the move']);
    // The move did one yesterday, so it is not due; its two parts, 17 and 16 days ago, are, and neither counts for the other.
    const g = await fixture(); session(g, g.run, 1); session(g, g.spanish, 1);
    const moving = await pursuit(g, 'Move to Madrid'); const spanish = await pursuit(g, 'Spanish for the move', moving);
    const flat = await pursuit(g, 'Find a flat', moving);
    session(g, moving, 1); session(g, spanish, 17); session(g, flat, 16);
    expect(await marksOf(g)).toEqual(['Find a flat', 'Spanish for the move']);
  });
});

describe('2026-12-11 — a target is a total or a best, and reaching it keeps the pursuit (D-342 §56 slice 1)', () => {
  // The owner: "so now we have two patterns: total, best?", then "reaching the goal does not mean that the pursuit is
  //   stopped, and user may want to keep the pursuit even after the goal is reached, such as long term habits".
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** A daily pursuit toward `target` by 29 October, ten days off: `first` forty days ago and `latest` `ago` days ago, in
   *  `unit`. 2026-12-16 (D-342 §84) — three by default (was yesterday): far behind, it comes on every third of its days. */
  const write = (f: Fixture, name: string, target: string, unit: string, first: number, latest: number, kind?: 'best', ago = 3) => {
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-10-29' },
      attributes: { target, ...(kind ? { target_kind: kind } : {}) }, settings: { how_often: 'daily' },
      readings: { progress: { value: first, unit, as_of: NOW - 40 * DAY, evidence: [] } } } as never, NOW - 40 * DAY);
    return f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: latest, unit, as_of: NOW - ago * DAY, evidence: [] } } } as never, NOW - ago * DAY);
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
    expect(morning(best.id)).toMatchObject({ suggest_step: { how_often: 'every fifth day' } });
    expect(morning(best.id)?.pace).toEqual({ unit: 'kg', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 20, best: true });
    expect(morning(total.id)).toMatchObject({ suggest_step: { how_often: 'every fifth day' }, pace: { state: 'far_behind', unit: 'kg' } });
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

  // 2026-12-19 (D-342 §89; the owner: "go ahead with both, checklist first") — the best to aim at next: the morning's only.
  it('gives the morning a best that builds up the best to aim at next, and its page none', async () => {
    const f = await fixture();
    // 0.1 km forty days ago, 1 km three days ago, daily, ten days to the 29th: 4 km left over ten runs, 1.4 km next.
    const run = write(f, 'Run 5 km without stopping', '5 km without stopping', 'km', 0.1, 1, 'best');
    const left = { unit: 'km', by: '2026-10-29', days_left: 10, state: 'unknown', to_go: 4, best: true };
    expect((await itemOf(f, run.id))?.pace).toEqual({ ...left, next_best: 1.4 });
    expect((await yoursOf(f).snapshot({ asset_id: run.id })).pursuit_schedule?.pace).toEqual(left);
  });

  it('says on its page that a target is reached, the pursuit still active and still offered its steps', async () => {
    const f = await fixture();
    // 31 hours of piano against 30, entered in minutes five days ago: reached, so on every fifth of its days (D-342 §84).
    const piano = write(f, 'Practise piano', '30 hours', 'minutes', 0, 1860, undefined, 5);
    expect(await itemOf(f, piano.id)).toMatchObject({ suggest_step: { how_often: 'every fifth day' } });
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
    // Monday: the swim is due (every other week with no date, D-342 §84); tennis, kept to the weekend and done on
    // Saturday the 10th, comes on the second Saturday from then.
    const due = [{ id: 'tennis', last_done: NOW - 9 * DAY, every_days: 7, days: ['sat', 'sun'] as const },
      { id: 'swim', last_done: NOW - 15 * DAY, every_days: 7 }];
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
    // Piano practice, far behind its 30 hours by 29 October (D-342 §42): a run's read offers it a smaller goal. Last
    // worked on three days ago: far behind, it comes on every third of its days (D-342 §84).
    const owner = { kind: 'owner', ref: 'owner' };
    const started = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Practise piano', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2026-10-29' }, attributes: { target: '30 hours' }, settings: { how_often: 'daily' },
      readings: { progress: { value: 0, unit: 'hours', as_of: NOW - 13 * DAY, evidence: [] } } } as never, NOW - 13 * DAY);
    const piano = f.work.writeAsset({ id: started.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 2, unit: 'hours', as_of: NOW - 3 * DAY, evidence: [] } } } as never, NOW - 3 * DAY);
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
    // Two weeks on, a milestone review is due too: a look takes none of it, the run's read takes it. All three are due
    // then (the weekly two every other week, D-342 §84), for two places, and tie: which two is the pursuits' ids' (random)
    // to say, so the look is held to the read's.
    const week = NOW + 2 * PURSUIT_HOW_OFTEN_DAYS.weekly * DAY + 60 * 60_000;
    // 2026-12-16 (D-342 §84 slice 3) — Spanish's: an exam the owner set on its path and passed, as its first idea waits for.
    const exam = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Pass the A1 exam', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id,
      settings: { milestone: true }, dates: { target_on: '2026-10-10' }, status: 'retired', attributes: { ended_as: 'reached' } } as never, NOW - DAY);
    await f.occurrences.reconcileAsset(exam.id);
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
    // Sunday 1 and Monday 2 November have nothing on. The 10k is due on the Monday, two weeks after its progress went in
    // (every other week, its date months off: D-342 §84); Spanish, private, is due any day.
    const sunday = Date.parse('2026-11-01T07:00:00Z'); const monday = Date.parse('2026-11-02T07:00:00Z');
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
    await f.query({ time: { from: Date.parse('2026-11-02T00:00:00Z'), to: Date.parse('2026-11-03T00:00:00Z') - 1 }, surface: 'tool',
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
    // The week from Monday 2 November has nothing on, and the 10k is due that Monday, two weeks after its progress went in
    // (every other week, its date months off: D-342 §84).
    const monday = Date.parse('2026-11-02T07:30:00Z');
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

// 2026-12-16 (D-342 §84; the owner: "yes go ahead", to how often a pursuit comes up following its date or its number) —
//   a share of its due days: a floor of one in five, never quieter than two weeks; more toward a date, or while behind.
describe('2026-12-16 (D-342 §84) — how often a pursuit comes up follows its date or its number', () => {
  const DAY = 86_400_000;
  /** A day as the steps count them (`pursuitDayMs` on UTC's clock). */
  const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
  const due = (candidate: Parameters<typeof stepDueOn>[0], offered?: number): string =>
    new Date(stepDueOn(candidate, offered, 'UTC')).toISOString().slice(0, 10);

  it('keeps each to its floor: one due day in five, never quieter than two weeks or its How often', () => {
    expect([STEP_FLOOR_SHARE, STEP_QUIETEST_DAYS]).toEqual([0.2, 14]);
    // Daily: one in five, on four days a week too; on two days a week every fourth, on one every other.
    expect(stepFloorShare({ every_days: 1 })).toBe(0.2);
    expect(stepFloorShare({ every_days: 1, days: ['mon', 'tue', 'wed', 'thu'] })).toBe(0.2);
    expect(stepFloorShare({ every_days: 1, days: ['sat', 'sun'] })).toBe(0.25);
    expect(stepFloorShare({ every_days: 1, days: ['sat'] })).toBe(0.5);
    // Weekly: every other week. Monthly: every month, as before.
    expect(stepFloorShare({ every_days: 7 })).toBe(0.5);
    expect(stepFloorShare({ every_days: 30 })).toBe(1);
    // Done on Monday the 19th: a daily one five days on, a weekly one two weeks on, a monthly one thirty days on.
    expect(due({ id: 'p', last_done: NOW, every_days: 1 })).toBe('2026-10-24');
    expect(due({ id: 'p', last_done: NOW, every_days: 7 })).toBe('2026-11-02');
    expect(due({ id: 'p', last_done: NOW, every_days: 30 })).toBe('2026-11-18');
    // Daily on Saturdays: the second Saturday on. Never done nor offered: at once.
    expect(due({ id: 'p', last_done: NOW, every_days: 1, days: ['sat'] })).toBe('2026-10-31');
    expect(stepDueOn({ id: 'p', every_days: 1 }, undefined, 'UTC')).toBe(-Infinity);
  });

  it('comes every so many due days, the whole number nearest its share, and never fewer than its floor\'s', () => {
    expect([1, 0.75, 0.74, 5 / 12, 0.41, 7 / 24, 0.29, 9 / 40, 0.22, 0.2, 0.1].map(stepEveryNth)).toEqual([1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5]);
    // Every due day only at a whole share (the owner: "at 80+% towards deadline, mention everytime"): just short of it,
    // every other.
    expect([0.999, 0.9].map(stepEveryNth)).toEqual([2, 2]);
    // Twice the floor, as behind: every third day for a daily one (the spec's 40% kept as a third), every week for a weekly one.
    expect(stepEveryNth(0.4)).toBe(3);
    expect(stepShareOn({ every_days: 1, scale: { behind: true } }, day('2026-10-19'))).toBe(0.4);
    expect(stepShareOn({ every_days: 7, scale: { behind: true } }, day('2026-10-19'))).toBe(1);
    expect(due({ id: 'p', last_done: NOW, every_days: 1, scale: { behind: true } })).toBe('2026-10-22');
    expect(due({ id: 'p', last_done: NOW, every_days: 7, scale: { behind: true } })).toBe('2026-10-26');
  });

  it('rises from the floor toward a date, to every due day four fifths of the way on or in its last six weeks, and drops back after it', () => {
    const toward = (since: string, on: string) => ({ every_days: 1, scale: { dates: [{ since: day(since), on: day(on) }] } });
    // A hundred days, 1 September to 10 December: the floor on the first, 0.7 halfway, every day from 20 November to the date.
    const short = toward('2026-09-01', '2026-12-10');
    expect(stepShareOn(short, day('2026-09-01'))).toBeCloseTo(0.2);
    expect(stepShareOn(short, day('2026-10-21'))).toBeCloseTo(0.7);
    expect(stepShareOn(short, day('2026-11-20'))).toBe(1);
    expect(stepShareOn(short, day('2026-12-10'))).toBe(1);
    expect(stepShareOn(short, day('2026-12-11'))).toBe(0.2);
    // Four hundred days, to 10 November: every day for its last six weeks only, not the last fifth.
    const long = toward('2025-10-06', '2026-11-10');
    expect(stepShareOn(long, day('2026-09-20'))).toBeLessThan(1);
    expect(stepShareOn(long, day('2026-09-30'))).toBe(1);
    // Ten weeks, 9 September to 18 November: a month before it, past ¾ of a share yet every other day; every day only in
    // its last fourteen (the owner: "at 80+% towards deadline, mention everytime"), not its last 31 as the nearest would.
    const ten = toward('2026-09-09', '2026-11-18');
    expect(stepShareOn(ten, day('2026-10-19'))).toBeGreaterThan(0.75);
    expect(due({ id: 'p', last_done: NOW, ...ten })).toBe('2026-10-21');
    expect(due({ id: 'p', last_done: day('2026-11-02'), ...ten })).toBe('2026-11-04');
    expect(due({ id: 'p', last_done: day('2026-11-04'), ...ten })).toBe('2026-11-05');
    // Two dates: the higher share of the two.
    const both = { every_days: 1, scale: { dates: [{ since: day('2026-09-01'), on: day('2027-09-01') }, { since: day('2026-10-01'), on: day('2026-10-31') }] } };
    expect(stepShareOn(both, day('2026-10-19'))).toBeCloseTo(0.8);
    // Counted on each due day as it rises: from Monday the 19th, its share passes 5/12 by the second day, so it comes then.
    expect(due({ id: 'p', last_done: NOW, ...toward('2026-10-01', '2026-11-30') })).toBe('2026-10-21');
    // Within a date's last six weeks: every due day, a weekly one every week. A date gone by: the floor again.
    expect(due({ id: 'p', last_done: NOW, ...toward('2026-01-01', '2026-11-15') })).toBe('2026-10-20');
    expect(due({ id: 'p', last_done: NOW, every_days: 7, scale: toward('2026-01-01', '2026-11-15').scale })).toBe('2026-10-26');
    expect(due({ id: 'p', last_done: NOW, ...toward('2026-01-01', '2026-10-18') })).toBe('2026-10-24');
  });

  it('counts from the later of done and offered: one kept up with is never asked about', () => {
    expect(due({ id: 'p', last_done: NOW - 3 * DAY, every_days: 1 }, NOW + 2 * DAY)).toBe('2026-10-26');
    expect(due({ id: 'p', last_done: NOW + 2 * DAY, every_days: 1 }, NOW - 3 * DAY)).toBe('2026-10-26');
  });

  it('counts a pursuit\'s own date from the day the steps first saw it, kept when it moves, and from its making when already set', () => {
    const offers = createPursuitStepOffers(new Database(':memory:'));
    const made = day('2026-09-01');
    // First seen with its date set: from the day the pursuit was made, whatever day it is read.
    expect(offers.dateSince('a', '2027-03-01', made, day('2026-10-19'))).toBe(made);
    expect(offers.dateSince('a', '2027-03-01', made, day('2026-10-20'))).toBe(made);
    // Moved: the day it counts from stays. Taken off: none. Set again: from that day.
    expect(offers.dateSince('a', '2027-02-01', made, day('2026-10-21'))).toBe(made);
    expect(offers.dateSince('a', undefined, made, day('2026-10-22'))).toBeUndefined();
    expect(offers.dateSince('a', '2027-04-01', made, day('2026-10-23'))).toBe(day('2026-10-23'));
    // First seen with none, a date added later: from the day it was added.
    expect(offers.dateSince('b', undefined, made, day('2026-10-19'))).toBeUndefined();
    expect(offers.dateSince('b', '2027-01-01', made, day('2026-11-02'))).toBe(day('2026-11-02'));
  });

  it('reads the scale on the page as the morning does: a milestone near, counted from its making; a date added, from that day', async () => {
    const f = await fixture();
    const owner = { kind: 'owner', ref: 'owner' };
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const step = async (id: string) => (await yours.snapshot({ asset_id: id })).pursuit_schedule?.step;
    const make = async (name: string, patch: Record<string, unknown>, at: number) => {
      const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID, ...patch } as never, at);
      await f.occurrences.reconcileAsset(written.id);
      return written;
    };
    const session = (on: { id: string }, at: number) => {
      const ref = { collection: 'asset', id: on.id };
      createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Session', when: { from: at, to: at + 3_600_000 },
        people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record',
        sensitive: [], outcome: 'done' } as never, at + 3_600_000);
    };
    // Daily, last worked on yesterday, no date: five of its days on, the 23rd.
    const school = await make('Get into law school', { settings: { how_often: 'daily' } }, NOW - 60 * DAY);
    session(school, NOW - DAY);
    expect(await step(school.id)).toEqual({ from: '2026-10-23' });
    // A milestone under it, made a month ago, ten days off: three quarters of its way, so every other day, the 20th (every
    // day comes only from four fifths: the owner's "at 80+% towards deadline, mention everytime").
    const lsat = await make('Take the LSAT', { belongs_to: school.id, settings: { milestone: true }, dates: { target_on: '2026-10-29' } },
      NOW - 30 * DAY);
    expect(await step(school.id)).toEqual({ from: '2026-10-20' });
    // Moved a week off, still counted from its making: past four fifths of its way, so every day: today, the morning agreeing.
    f.work.writeAsset({ id: lsat.id, source_id: 'recued.asset', source: owner, dates: { target_on: '2026-10-26' } } as never, NOW);
    expect(await step(school.id)).toEqual({ from: '2026-10-19' });
    const marked = (await f.read(runOf(f.managed.schedule_id))).filter(item => item.suggest_step !== undefined).map(item => item.what.value);
    expect(marked).toContain('Get into law school');
    // Its own date, set today on a pursuit the steps saw with none: from today, so from its floor, rising by a sixty-sixth
    // of the way a day: past a fourth on the 21st, so the fourth day, the 22nd, a day sooner than with none.
    const piano = await make('Play the piano again', { settings: { how_often: 'daily' } }, NOW - 200 * DAY);
    session(piano, NOW - DAY);
    expect(await step(piano.id)).toEqual({ from: '2026-10-23' });
    f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: owner, dates: { target_on: '2026-12-24' } } as never, NOW);
    expect(await step(piano.id)).toEqual({ from: '2026-10-22' });
    // The same date on one the steps first see with it: from the day it was made, two hundred of its 266 days on its way,
    // short of its last fifth, so every other day: the 20th.
    const violin = await make('Learn the violin', { settings: { how_often: 'daily' }, dates: { target_on: '2026-12-24' } }, NOW - 200 * DAY);
    session(violin, NOW - DAY);
    expect(await step(violin.id)).toEqual({ from: '2026-10-20' });
  });
});

describe('2026-12-16 — a milestone idea waits for a few weeks of sessions, and never comes over one on the path (D-342 §84 slice 3)', () => {
  // The owner: "wait until a few weeks of sessions are in, or unless user set it manually". Six recorded years gave an idea
  // on the first Saturday, one a week after the wedding was set, one a season on with nothing taken ("the May date has
  // passed", year 6 c28), and Christmas ideas once Christmas was on the path.
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  const candidate = (patch: Partial<MilestoneCandidate> = {}): MilestoneCandidate => ({ id: 'piano', signature: 'a', since: NOW - 400 * DAY,
    session_weeks: MILESTONE_FIRST_IDEA_WEEKS, ...patch });

  it('waits for none over a milestone ahead, the first for three weeks of sessions or a milestone, the next for its season alone, none on a break', () => {
    const waits = (patch: Partial<MilestoneCandidate>) => milestoneDue(candidate(patch), undefined, undefined)?.waits;
    expect(waits({})).toBeUndefined();
    // The first: sessions in three different weeks, or a milestone on its path, ended or not.
    expect(waits({ session_weeks: MILESTONE_FIRST_IDEA_WEEKS - 1 })).toBe('sessions');
    expect(waits({ session_weeks: 0, milestone_set_at: NOW - DAY })).toBeUndefined();
    // None over one ahead, whatever else.
    expect(waits({ session_weeks: 0, milestone_ahead: true, milestone_set_at: NOW - DAY })).toBe('milestone');
    expect(waits({ milestone_ahead: true, milestone_set_at: NOW - DAY, last_idea_at: NOW - 2 * DAY, on_break: true })).toBe('milestone');
    // After an idea: nothing but its season, a milestone set (or the idea taken) since it or not (2026-12-24, D-342 §101;
    //   it waited for one).
    expect(waits({ last_idea_at: NOW - 100 * DAY })).toBeUndefined();
    expect(waits({ last_idea_at: NOW - 100 * DAY, session_weeks: 0 })).toBeUndefined();
    expect(waits({ last_idea_at: NOW - 100 * DAY, milestone_set_at: NOW - 101 * DAY })).toBeUndefined();
    expect(waits({ last_idea_at: NOW - 100 * DAY, milestone_set_at: NOW - 99 * DAY })).toBeUndefined();
    expect(milestoneDue(candidate({ last_idea_at: NOW }), { reviewed_at: NOW, signature: 'a' }, NOW))
      .toEqual({ at: NOW + MILESTONE_REVIEW_PURSUIT_DAYS * DAY, once_moved: false });
    // On a break: none until the next session, said after the rest.
    expect(waits({ on_break: true })).toBe('break');
    expect(waits({ on_break: true, session_weeks: 1 })).toBe('sessions');
    expect(waits({ on_break: true, last_idea_at: NOW - 100 * DAY })).toBe('break');
    // Its day stands beside each, as do the season and the year.
    expect(milestoneDue(candidate({ session_weeks: 1 }), { reviewed_at: NOW, signature: 'a' }, NOW))
      .toEqual({ at: NOW + MILESTONE_REVIEW_PURSUIT_DAYS * DAY, once_moved: false, waits: 'sessions' });
    expect(milestoneDue(candidate({ milestone_ahead: true, target_at: NOW + 200 * DAY }), { reviewed_at: NOW, signature: 'a' }, NOW)).toBeNull();
    // The morning takes none that waits, even alone.
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const reviews = createPursuitMilestoneReviews(db);
    for (const patch of [{ milestone_ahead: true }, { session_weeks: 2 }, { milestone_ahead: true, last_idea_at: NOW - 100 * DAY }, { on_break: true }])
      expect(reviews.take([candidate({ id: 'waits', ...patch })], NOW), JSON.stringify(patch)).toBeUndefined();
    expect(reviews.take([candidate({ id: 'waits', last_idea_at: NOW - 100 * DAY })], NOW)).toBe('waits');
  });

  it('counts the weeks a pursuit\'s sessions fall in from the first, on the owner\'s clock: done, progress and tasks, on it or a part', () => {
    const at = Date.parse;
    const asset = (id: string) => ({ id, class_id: PURSUIT_CLASS_ID, settings: {}, readings: {}, status: 'active' }) as unknown as Asset;
    const piano = asset('piano');
    const session = (iso: string, outcome = 'done') => ({ when: { from: at(iso) }, outcome }) as unknown as Episode;
    const weeks = (episodes: Episode[], zone = 'UTC') => pursuitSessionWeeks(() => episodes, piano, zone);
    expect(weeks([])).toBe(0);
    // Tuesday the 20th to Monday the 26th of October is the first week, from the first session; the 27th starts the second.
    expect(weeks([session('2026-10-20T18:00:00Z'), session('2026-10-22T18:00:00Z'), session('2026-10-26T18:00:00Z')])).toBe(1);
    expect(weeks([session('2026-10-20T18:00:00Z'), session('2026-10-27T18:00:00Z'), session('2026-11-03T18:00:00Z')])).toBe(MILESTONE_FIRST_IDEA_WEEKS);
    // A skip or a no is not a session.
    expect(weeks([session('2026-10-20T18:00:00Z'), session('2026-10-27T18:00:00Z'), session('2026-11-03T18:00:00Z', 'skipped')])).toBe(2);
    // On the owner's clock: noon in UTC on Monday the 26th is Tuesday the 27th in Auckland.
    const late = [session('2026-10-20T09:00:00Z'), session('2026-10-26T12:00:00Z')];
    expect([weeks(late), weeks(late, 'Pacific/Auckland')]).toEqual([1, 2]);
    // Progress entered and a task done count, on a part counted in it too.
    expect(pursuitSessionWeeks(() => [session('2026-10-20T18:00:00Z')], piano, 'UTC', (id) => id === 'piano' ? [asset('scales')] : [],
      (ids) => ids.includes('scales') ? [{ done: true, completed_at: at('2026-10-28T18:00:00Z') } as unknown as Task] : [],
      (id) => id === 'scales' ? [{ as_of: at('2026-11-04T18:00:00Z') }] : [])).toBe(3);
  });

  it('reads its milestones and a break: one ahead, the newest made (ended or not, never one deleted), and a break by its How often', () => {
    const at = Date.parse; const now = at('2026-11-20T06:00:00Z');
    const pursuit = (settings: Record<string, unknown> = {}) => ({ id: 'piano', class_id: PURSUIT_CLASS_ID, settings, readings: {}, status: 'active' }) as unknown as Asset;
    const facts = (settings: Record<string, unknown>, last_done?: number, scale?: StepCandidate['scale']) =>
      pursuitMilestoneFacts(pursuit(settings), { episodes: () => [], ...(last_done !== undefined ? { last_done } : {}),
        ...(scale !== undefined ? { scale } : {}), now, time_zone: 'UTC' });
    // A break: no session for more than two weeks, or twice the days to the step due after the last where that is
    //   longer (2026-12-21, D-342 §95; was twice its How often); weekly's when Off. Never done: none. Weekly, every
    //   other week: four weeks; by its scale where given, every week in its date's last stretch: two.
    expect(facts({}, at('2026-11-05T18:00:00Z'))).toEqual({ session_weeks: 0 });
    expect(facts({}, at('2026-10-23T18:00:00Z'))).toEqual({ session_weeks: 0 });
    expect(facts({}, at('2026-10-22T18:00:00Z'))).toEqual({ session_weeks: 0, on_break: true });
    expect(facts({ how_often: 'monthly' }, at('2026-10-01T18:00:00Z'))).toEqual({ session_weeks: 0 });
    expect(facts({ how_often: 'monthly' }, at('2026-09-20T18:00:00Z'))).toEqual({ session_weeks: 0, on_break: true });
    expect(facts({ how_often: PURSUIT_OFF }, at('2026-10-22T18:00:00Z'))).toEqual({ session_weeks: 0, on_break: true });
    const stretch = { dates: [{ since: at('2026-06-01T00:00:00Z'), on: at('2026-12-01T00:00:00Z') }] };
    expect(facts({}, at('2026-11-05T18:00:00Z'), stretch)).toEqual({ session_weeks: 0, on_break: true });
    expect(facts({})).toEqual({ session_weeks: 0 });
    // Its milestones, on a part's path too: one ahead; the newest made, a reached one among them, never a deleted one.
    const milestone = (id: string, made: string, patch: Record<string, unknown> = {}) => ({ id, class_id: PURSUIT_CLASS_ID, settings: { milestone: true },
      readings: {}, status: 'active', created_at: at(made), ...patch }) as unknown as Asset;
    const scales = { id: 'scales', class_id: PURSUIT_CLASS_ID, settings: {}, readings: {}, status: 'active', created_at: at('2026-09-01T00:00:00Z') } as unknown as Asset;
    const tree: Record<string, Asset[]> = { piano: [milestone('recital', '2026-10-01T00:00:00Z', { status: 'retired' }), scales],
      scales: [milestone('grade', '2026-10-10T00:00:00Z'), milestone('gone', '2026-11-01T00:00:00Z', { deleted_at: at('2026-11-02T00:00:00Z') })] };
    const read = { episodes: () => [], parts: (id: string) => tree[id] ?? [], now, time_zone: 'UTC' };
    expect(pursuitMilestoneFacts(pursuit(), read)).toEqual({ session_weeks: 0, milestone_ahead: true, milestone_set_at: at('2026-10-10T00:00:00Z') });
    tree.scales = [milestone('grade', '2026-10-10T00:00:00Z', { status: 'retired' })];
    expect(pursuitMilestoneFacts(pursuit(), read)).toEqual({ session_weeks: 0, milestone_set_at: at('2026-10-10T00:00:00Z') });
    expect(pursuitMilestoneFacts(pursuit(), { ...read, last_idea_at: at('2026-10-05T00:00:00Z') })).toMatchObject({ last_idea_at: at('2026-10-05T00:00:00Z') });
  });

  it('gives the model the last idea without its day: the model\'s day, never the owner\'s, in every idea the six years kept', () => {
    // Each idea the six recorded years kept (`milestoneIdeaIn`), and it without its day.
    const kept: [string, string][] = [
      ['Look into playing a simple piece all the way through by 31 January', 'Look into playing a simple piece all the way through'],
      ['Look into a piece for Ciara\'s wedding by 15 May', 'Look into a piece for Ciara\'s wedding'],
      ['Look into playing a simple piece all the way through for the family by Sat 2027-01-30', 'Look into playing a simple piece all the way through for the family'],
      ['Look into playing at Ciara\'s wedding by 18 September', 'Look into playing at Ciara\'s wedding'],
      ['Look into playing carols for the family by 25 December', 'Look into playing carols for the family'],
      ['Look into playing a simple piece for the family by 31 January', 'Look into playing a simple piece for the family'],
      ['Look into playing a simple piece for the family by 31 July', 'Look into playing a simple piece for the family'],
      ['Look into playing the Canon through without stopping by 24 July', 'Look into playing the Canon through without stopping'],
      ['Look into playing a complete simple piece for the family by mid-February', 'Look into playing a complete simple piece for the family'],
      ['Look into choosing the complete simple piece for the family by mid-May', 'Look into choosing the complete simple piece for the family'],
      ['Look into having a simple piece performance-ready for the family by Sunday 15 August', 'Look into having a simple piece performance-ready for the family'],
      ['Look into having Silent Night performance-ready for the family by Sunday 28 November', 'Look into having Silent Night performance-ready for the family'],
      ['Look into choosing a piece for Ciara\'s wedding by 31 May', 'Look into choosing a piece for Ciara\'s wedding'],
      ['Look into choosing carols for the family by 25 December, free after the party', 'Look into choosing carols for the family'],
      ['Look into playing one simple piece all the way through for the family by Sunday 14 February', 'Look into playing one simple piece all the way through for the family'],
      ['Look into playing two pieces from your current repertoire for the family at a weekend gathering by Sunday 16 May',
        'Look into playing two pieces from your current repertoire for the family at a weekend gathering'],
      ['Look into playing your current pieces for the family at a weekend gathering by Sunday 15 August', 'Look into playing your current pieces for the family at a weekend gathering'],
    ];
    for (const [idea, without] of kept) expect(milestoneIdeaWithoutDay(idea), idea).toBe(without);
    // An idea with no day stands, and a "by" that names no day.
    for (const idea of ['Look into a Grade 2 piano exam', 'Look into playing by ear', 'Look into being judged by May\'s panel',
      'Look into a piece by Ciara\'s wedding', 'Look into paying by the hour']) expect(milestoneIdeaWithoutDay(idea)).toBe(idea);
    // The last "by" before a day goes, however the day is said.
    expect(milestoneIdeaWithoutDay('Look into a trip by train by 5 May')).toBe('Look into a trip by train');
    expect(milestoneIdeaWithoutDay('Look into a Grade 2 exam by the end of the year')).toBe('Look into a Grade 2 exam');
    expect(milestoneIdeaWithoutDay('Look into the recital by the beginning of the new year')).toBe('Look into the recital');
    expect(milestoneIdeaWithoutDay('Look into playing carols by Christmas Eve')).toBe('Look into playing carols');
  });

  it('the year: the first once sessions fall in three weeks, none while the wedding is ahead, the next after it and a session back from a break', async () => {
    const f = await fixture();
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    const page = async (id: string) => (await yours.snapshot({ asset_id: id })).pursuit_schedule?.milestone;
    // Made on Monday the 19th of October.
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Play the piano again', class_id: PURSUIT_CLASS_ID,
      attributes: { why: 'To play for my family' } } as never, NOW);
    await f.occurrences.reconcileAsset(piano.id);
    const mark = async () => (await f.read(runOf(f.managed.schedule_id))).find(item => item.ref.id === piano.id)?.review_milestone;
    const evening = (iso: string) => Date.parse(`${iso}T18:00:00Z`);
    const on = (iso: string) => { clock.at = Date.parse(`${iso}T06:00:00Z`); };
    // Two weeks of sessions: none, and its page says what it waits for.
    sessionsOn(f, piano.id, evening('2026-10-20'), evening('2026-10-22'), evening('2026-10-27'), evening('2026-10-29'));
    on('2026-11-02'); expect(await mark()).toBeUndefined();
    expect(await page(piano.id)).toEqual({ from: '2026-11-02', waits: 'sessions' });
    // A session in a third week: the next morning, one. The run gives it an idea, with the model's day.
    sessionsOn(f, piano.id, evening('2026-11-03'));
    on('2026-11-04'); expect(await mark()).toBe(true);
    expect(createPursuitMilestoneReviews(f.db).said('- Play the piano again: look into playing one simple piece all the way through for the family by '
      + 'Sunday 14 February, at 17:00: you have been rebuilding steadily for two weeks', (id) => f.work.readAsset(id)?.name, clock.at - 60_000,
    clock.at + MILESTONE_REVIEW_HOLD_MS)).toEqual({ id: piano.id, idea: 'Look into playing one simple piece all the way through for the family by Sunday 14 February' });
    expect(await page(piano.id)).toEqual({ from: '2027-02-03' });
    // The owner sets their own: the wedding, on the 20th of March. A season on and practised: none while it is ahead.
    const wedding = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Play at Ciara\'s wedding', class_id: PURSUIT_CLASS_ID,
      belongs_to: piano.id, settings: { milestone: true }, dates: { target_on: '2027-03-20' } } as never, evening('2026-12-01'));
    await f.occurrences.reconcileAsset(wedding.id);
    sessionsOn(f, piano.id, evening('2027-02-09'));
    on('2027-02-10'); expect(await mark()).toBeUndefined();
    expect(await page(piano.id)).toEqual({ from: '2027-02-10', waits: 'milestone' });
    // Played at it, and nothing since the 9th of February: on a break, none until the next session.
    f.work.writeAsset({ id: wedding.id, source_id: 'recued.asset', source: owner, status: 'retired', attributes: { ended_as: 'reached' } } as never,
      evening('2027-03-20'));
    on('2027-03-22'); expect(await mark()).toBeUndefined();
    expect(await page(piano.id)).toEqual({ from: '2027-03-22', waits: 'break' });
    // Back at it: the next, given the last idea without its day and the wedding reached.
    sessionsOn(f, piano.id, evening('2027-03-22'));
    on('2027-03-23');
    expect(await mark()).toEqual({ last_idea: 'Look into playing one simple piece all the way through for the family', last_on: '2026-11-04',
      reached: ['Play at Ciara\'s wedding (2027-03-20)'] });
  });
});

describe('2026-12-16 — two noes running in a date\'s last weeks end its every-day stretch until an evening asks whether the date stands (D-342 §84 slice 4)', () => {
  // The owner: "two cases to look for: 1) when user still says no"; the spec: "Two noes running in the every-due-day stretch
  // end it: the close asks once whether the date still stands (kept, moved, or let go), and the scale follows the answer."
  const DAY = 86_400_000;
  const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
  const owner = { kind: 'owner', ref: 'owner' };

  it('knows a date\'s stretch: the days its share is whole, from four fifths of the way or its last six weeks, to the date', () => {
    // A hundred days, 1 September to 10 December: from 20 November.
    const hundred = { since: day('2026-09-01'), on: day('2026-12-10') };
    expect(['2026-11-19', '2026-11-20', '2026-12-10', '2026-12-11'].map(iso => stepInStretch(hundred, day(iso)))).toEqual([false, true, true, false]);
    // Four hundred days to 10 November: its last six weeks, from 29 September.
    const long = { since: day('2025-10-06'), on: day('2026-11-10') };
    expect(['2026-09-28', '2026-09-29'].map(iso => stepInStretch(long, day(iso)))).toEqual([false, true]);
    // The days a daily pursuit's share is whole, for every span to two years and more.
    for (let span = 1; span <= 800; span += 1) {
      const date = { since: day('2026-01-01'), on: day('2026-01-01') + span * DAY };
      for (let at = date.since; at <= date.on + DAY; at += DAY) {
        expect(stepInStretch(date, at)).toBe(at <= date.on && stepShareOn({ every_days: 1, scale: { dates: [date] } }, at) >= 1);
      }
    }
  });

  it('ends it on two noes in it with no session since, until an evening asks whether it stands or its date is set again', async () => {
    const f = await fixture();
    const made = day('2026-06-01');
    const write = (patch: Record<string, unknown>, at: number) => f.work.writeAsset({ source_id: 'recued.asset', source: owner, ...patch } as never, at);
    const piano = write({ name: 'Play the piano again', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'daily' } }, made);
    const wedding = write({ name: 'Play at Ciara\'s wedding', class_id: PURSUIT_CLASS_ID, belongs_to: piano.id, settings: { milestone: true },
      dates: { target_on: '2026-11-14' } }, made);
    const scale = (of: { id: string }, facts: { noes?: string[]; done?: string; checked?: string; date_since?: number }) =>
      pursuitStepScale(f.work.readAsset(of.id)!, { parts: id => f.work.listAssetChildren(id), now: NOW, time_zone: 'UTC',
        ...(facts.noes ? { noes: facts.noes.map(day) } : {}), ...(facts.done ? { last_done: day(facts.done) + 18 * 3_600_000 } : {}),
        ...(facts.checked ? { checked: (id: string) => id === wedding.id || id === of.id ? day(facts.checked!) : undefined } : {}),
        ...(facts.date_since !== undefined ? { date_since: facts.date_since } : {}) });
    // Its last weeks run from 12 October (a fifth of 166 days): every day. Done on the 13th.
    const near = { dates: [{ since: made, on: day('2026-11-14') }] };
    expect(scale(piano, { done: '2026-10-13' })).toEqual(near);
    // Said no on the 15th and the 17th: off its scale, to be asked about.
    const ended = { ended: [{ of: wedding.id, target_on: '2026-11-14' }] };
    expect(scale(piano, { done: '2026-10-13', noes: ['2026-10-17', '2026-10-15'] })).toEqual(ended);
    // One of them before its last weeks: one no in them.
    expect(scale(piano, { done: '2026-09-01', noes: ['2026-10-17', '2026-10-10'] })).toEqual(near);
    // A session between them, or on the day of the second: not running.
    expect(scale(piano, { done: '2026-10-16', noes: ['2026-10-17', '2026-10-15'] })).toEqual(near);
    expect(scale(piano, { done: '2026-10-17', noes: ['2026-10-17', '2026-10-15'] })).toEqual(near);
    // An evening asked yesterday whether it stands: those noes count no more. Asked this evening: ended until it has.
    expect(scale(piano, { done: '2026-10-13', noes: ['2026-10-17', '2026-10-15'], checked: '2026-10-18' })).toEqual(near);
    expect(scale(piano, { done: '2026-10-13', noes: ['2026-10-17', '2026-10-15'], checked: '2026-10-19' })).toEqual(ended);
    // Its date moved two days on yesterday, both noes still in its last weeks (from the 14th): counted afresh from then.
    write({ id: wedding.id, dates: { target_on: '2026-11-16' } }, day('2026-10-18') + 3_600_000);
    expect(scale(piano, { done: '2026-10-13', noes: ['2026-10-17', '2026-10-15'] })).toEqual({ dates: [{ since: made, on: day('2026-11-16') }] });
    // A pursuit's own date the same, the pursuit itself the one asked about.
    const violin = write({ name: 'Learn the violin', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'daily' }, dates: { target_on: '2026-11-14' } }, made);
    expect(scale(violin, { done: '2026-10-13', noes: ['2026-10-15', '2026-10-17'], date_since: made })).toEqual({ ended: [{ of: violin.id, target_on: '2026-11-14' }] });
    expect(scale(violin, { done: '2026-10-13', noes: ['2026-10-15', '2026-10-17'], date_since: made, checked: '2026-10-18' }))
      .toEqual({ dates: [{ since: made, on: day('2026-11-14') }] });
    // Ended, its step comes at the floor: five days after the 13th, not the next.
    const due = (scale: Parameters<typeof stepDueOn>[0]['scale']) => new Date(stepDueOn({ id: piano.id, every_days: 1, last_done: day('2026-10-13') + 18 * 3_600_000,
      ...(scale ? { scale } : {}) }, undefined, 'UTC')).toISOString().slice(0, 10);
    expect(due(near)).toBe('2026-10-14');
    expect(due(ended)).toBe('2026-10-18');
  });

  it('offers no step the morning after two noes in a milestone\'s last weeks, and offers it again once an evening asked whether it stands', async () => {
    const f = await fixture();
    const made = day('2026-06-01');
    const write = (patch: Record<string, unknown>) => f.work.writeAsset({ source_id: 'recued.asset', source: owner, ...patch } as never, made);
    const piano = write({ name: 'Play the piano again', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'daily' } });
    const wedding = write({ name: 'Play at Ciara\'s wedding', class_id: PURSUIT_CLASS_ID, belongs_to: piano.id, settings: { milestone: true },
      dates: { target_on: '2026-11-14' } });
    for (const id of [piano.id, wedding.id]) await f.occurrences.reconcileAsset(id);
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)); const ref = { collection: 'asset', id: piano.id };
    const keep = (iso: string, no: boolean) => history.saveEpisode({ title: 'Piano', when: { from: day(iso) + 18 * 3_600_000, to: day(iso) + 19 * 3_600_000 },
      people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [],
      ...(no ? { outcome: 'skipped', declined: true } : { outcome: 'done' }) } as never, day(iso) + 19 * 3_600_000);
    // Done on the 15th, no on the 16th and the 18th: at its floor, five days after the 15th, not this morning.
    keep('2026-10-15', false); keep('2026-10-16', true); keep('2026-10-18', true);
    const marked = async () => (await f.read(runOf(f.managed.schedule_id))).filter(item => item.suggest_step !== undefined).map(item => item.what.value);
    expect(await marked()).not.toContain('Play the piano again');
    // An evening asked yesterday whether the wedding's date stands, and nothing moved: its last weeks are back.
    createPursuitDateChecks(f.db).note([{ id: wedding.id, target_on: '2026-11-14' }], '2026-10-18');
    expect(await marked()).toContain('Play the piano again');
  });

  it('reads the noes a pursuit was given: its said-no days, once each, on the owner\'s clock', async () => {
    const f = await fixture('Pacific/Auckland');
    const history = createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db));
    const piano = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Play the piano again', class_id: PURSUIT_CLASS_ID } as never, NOW);
    const ref = { collection: 'asset', id: piano.id };
    const keep = (iso: string, outcome: 'done' | 'skipped', declined: boolean) => history.saveEpisode({ title: 'Piano', when: { from: Date.parse(iso),
      to: Date.parse(iso) + 60_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome, ...(declined ? { declined: true } : {}) } as never, Date.parse(iso) + 60_000);
    // Two noes the same Auckland day (the 16th there), one the next; a plain skip and a session are no noes.
    keep('2026-10-15T20:00:00Z', 'skipped', true); keep('2026-10-15T22:00:00Z', 'skipped', true); keep('2026-10-16T20:00:00Z', 'skipped', true);
    keep('2026-10-17T20:00:00Z', 'skipped', false); keep('2026-10-18T20:00:00Z', 'done', false);
    expect(pursuitNoDays((scope, limit) => history.listedEpisodes(scope, limit), piano, 'Pacific/Auckland').sort())
      .toEqual([day('2026-10-16'), day('2026-10-17')]);
  });
});

// 2026-12-21 (D-342 §95; the owner chose "Fix all three": size each run for the steps that really come; count a break
//   against that rhythm; a goal passed over on a due morning goes first the next time, so none loses two in a row).
describe('2026-12-21 — steps as they come: counted to a date, a break by them, none passed over twice (§95)', () => {
  const DAY = 86_400_000;
  const on = (iso: string) => pursuitDayMs(Date.parse(`${iso}T12:00:00Z`), 'UTC');
  /** A weekly one whose date, set on 20 January, is on 19 June: every week in its last 30 days (a fifth of 150). */
  const dated = { every_days: 7, scale: { dates: [{ since: on('2027-01-20'), on: on('2027-06-19') }] } };

  it('counts the steps that come before a date: every other week until its last stretch, every week in it', () => {
    // From a step on Saturday 20 March to the 18th of June. Weekly with no date: every other week, 6.
    expect(stepsBetween({ every_days: 7 }, on('2027-03-20'), on('2027-06-18'))).toBe(6);
    // Its date on the 19th: the 3rd and 17th of April, the 1st and 15th of May, then every week from the 22nd: 8.
    expect(stepsBetween(dated, on('2027-03-20'), on('2027-06-18'))).toBe(8);
    // Daily on every day, no date: every fifth day. Monthly: every thirty days. None before the first comes.
    expect(stepsBetween({ every_days: 1 }, on('2027-03-20'), on('2027-04-19'))).toBe(6);
    expect(stepsBetween({ every_days: 30 }, on('2027-03-20'), on('2027-06-18'))).toBe(3);
    expect(stepsBetween({ every_days: 7 }, on('2027-03-20'), on('2027-04-02'))).toBe(0);
    // 2026-12-25 (D-342 §105) — those ten days apart or more: of the 8, the 22nd and 29th of May and the 5th and 12th of June
    //   come a week apart, so the 29th and the 12th count. A daily one's every fifth day: every other.
    expect(stepsBetween(dated, on('2027-03-20'), on('2027-06-18'), 10)).toBe(6);
    expect(stepsBetween({ every_days: 1 }, on('2027-03-20'), on('2027-04-19'), 10)).toBe(3);
    expect(stepsBetween({ every_days: 7 }, on('2027-03-20'), on('2027-06-18'), 14)).toBe(6);
  });

  it('counts a break by the gap to the next step: four weeks every other week, two in a date\'s last stretch', () => {
    const last = on('2027-03-20');
    const after = (candidate: Parameters<typeof stepAfterBreak>[0], from: number, ...days: string[]) =>
      days.map((iso) => stepAfterBreak(candidate, from, on(iso)));
    // Weekly, its next step two weeks on: a break after four.
    expect(after({ every_days: 7 }, last, '2027-04-17', '2027-04-18')).toEqual([false, true]);
    // In its date's last stretch, its next step a week on: after two.
    expect(after(dated, on('2027-05-29'), '2027-06-12', '2027-06-13')).toEqual([false, true]);
    // Daily, every fifth day: after two weeks, as before. Monthly: after sixty days, as before.
    expect(after({ every_days: 1 }, last, '2027-04-03', '2027-04-04')).toEqual([false, true]);
    expect(after({ every_days: 30 }, last, '2027-05-19', '2027-05-20')).toEqual([false, true]);
  });

  it('puts one passed over on an earlier morning first, the first passed ahead, until marked or done since', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const sat = Date.parse('2026-10-24T06:00:00Z');
    // Daily, near their dates so on every day: each with its milestone so many days off. The half marathon on
    //   Saturdays and Mondays only.
    const due = (id: string, near: number, patch: Partial<StepCandidate> = {}): StepCandidate =>
      ({ id, every_days: 1, scale: EVERY_DAY, urgent_on: sat + near * DAY, ...patch });
    const walk = due('walk', 5); const choir = due('choir', 10); const degree = due('degree', 20);
    const half = due('half', 40, { days: ['sat', 'mon'] });
    const morning = (days: number, ...candidates: StepCandidate[]) =>
      offers.takeUpTo(candidates, sat + days * DAY, 'UTC', STEPS_A_MORNING);
    // Saturday: the nearest two; the degree and the half passed over.
    expect(morning(0, walk, choir, degree, half)).toEqual(['walk', 'choir']);
    // Sunday: the degree first, though its milestone is further; the half not due; the choir passed over.
    expect(morning(1, walk, choir, degree, half)).toEqual(['degree', 'walk']);
    // Monday: both passed over, the half (Saturday) ahead of the choir (Sunday), though the choir's milestone is
    //   nearer.
    expect(morning(2, walk, choir, degree, half)).toEqual(['half', 'choir']);
    // Tuesday: the walk, passed over on Monday, was done that evening: no longer first, so the degree, then the
    //   nearest.
    const walked = { ...walk, last_done: sat + 2 * DAY + 12 * 3_600_000 };
    expect(morning(3, walked, choir, degree, half)).toEqual(['degree', 'walk']);
    // Its suggestions give the walk a line and leave the degree out (the model's "not today"): passed over too.
    const names: Record<string, string> = { walk: 'Walk to the lake', choir: 'Sing in the choir',
      degree: 'Apply for the degree', half: 'Run a half' };
    const settled = offers.settle('- 07:00 — Walk to the lake: thirty minutes', (id) => names[id],
      sat + 3 * DAY - 60_000, sat + 3 * DAY + STEP_OFFER_HOLD_MS);
    expect([...settled].sort((a, b) => a.id.localeCompare(b.id)))
      .toEqual([{ id: 'degree', outcome: 'again' }, { id: 'walk', outcome: 'carried' }]);
    // Wednesday: the choir (passed over at Tuesday's take) and the degree (left out of Tuesday's suggestions) before
    //   the walk.
    expect(morning(4, walked, choir, degree, half)).toEqual(['choir', 'degree']);
  });

  it('sizes a best\'s step on the morning over the steps that come before its date', async () => {
    const f = await fixture();
    const owner = { kind: 'owner', ref: 'owner' };
    // Made on the 9th of September at 0.1 km, 1 km two weeks ago; "5 km without stopping" by 18 January, weekly.
    const made = { source_id: 'recued.asset', source: owner, name: 'Run 5 km without stopping',
      class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-01-18' }, settings: { how_often: 'weekly' },
      attributes: { target: '5 km without stopping', target_kind: 'best' },
      readings: { progress: { value: 0.1, unit: 'km', as_of: NOW - 40 * DAY, evidence: [] } } };
    const run = f.work.writeAsset(made as never, NOW - 40 * DAY);
    f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: owner,
      readings: { progress: { value: 1, unit: 'km', as_of: NOW - 14 * DAY, evidence: [] } } } as never, NOW - 14 * DAY);
    const item = (await f.read(runOf(f.managed.schedule_id))).find(each => each.ref.id === run.id);
    // Its steps after today's: every other week (the 2nd, 16th and 30th of November, the 14th of December), then
    //   every week in its last stretch (the 28th of December, the 4th and 11th of January). Eight with today's: 4 km
    //   over eight, 1.5 km next. Over §89's step a week, thirteen, it was 1.4.
    expect(item).toMatchObject({ suggest_step: { how_often: 'slowly' } });
    expect(item?.pace).toMatchObject({ days_left: 91, to_go: 4, best: true, next_best: 1.5 });
  });
});

// 2026-12-24 (D-342 §39 amended a fourth time) — case 1's placement form, a milestone due 26 April: "not near" to the model at
//   41 and 27 days, so its pursuit's step was the week's chapter, and at 13 days what was still to do of it was cut from the
//   end of Where I am. It closed unsent.
describe('2026-12-24 — a near milestone: the steps left before it, and Where I am in full (§39)', () => {
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const make = async (f: Fixture, name: string, patch: Partial<Asset> & { parent?: { id: string } } = {}) => {
    const { parent, ...rest } = patch;
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      ...(parent ? { belongs_to: parent.id } : {}), ...rest } as never, NOW - 30 * DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  const session = (f: Fixture, on: { id: string }, daysAgo: number) => {
    const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Session',
      when: { from, to: from + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared',
      assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, NOW);
  };
  const form = (parent: { id: string }, target_on: string) => ({ parent, settings: { milestone: true }, dates: { target_on } });
  const itemsOf = async (f: Fixture) => f.read(runOf(f.managed.schedule_id));
  const named = async (f: Fixture, name: string) => (await itemsOf(f)).find(item => item.what.value === name);

  it('counts the steps its pursuit has up to its day, this morning\'s one of them, from six weeks before', async () => {
    const left = async (target_on: string) => {
      const f = await fixture(); const work = await make(f, 'Work that helps people');
      await make(f, 'Get my placement form in', form(work, target_on));
      session(f, f.spanish, 1);
      expect(await named(f, 'Work that helps people')).toMatchObject({ suggest_step: { how_often: 'slowly' } });
      return (await named(f, 'Get my placement form in'))?.milestone;
    };
    // Made a month ago and due in 42 days: today, the 2nd of November, then its last fortnight's 16th, 23rd and 30th.
    expect(await left('2026-11-30')).toEqual({ on: '2026-11-30', days_left: 42, steps_left: 5 });
    expect(await left('2026-12-01')).toEqual({ on: '2026-12-01', days_left: 43 });
    // Eight days off: today and next Monday. Six: today alone. On its day: that day's own.
    expect(await left('2026-10-27')).toEqual({ on: '2026-10-27', days_left: 8, steps_left: 2 });
    expect(await left('2026-10-26')).toEqual({ on: '2026-10-26', days_left: 7, steps_left: 2 });
    expect(await left('2026-10-25')).toEqual({ on: '2026-10-25', days_left: 6, steps_left: 1 });
    expect(await left('2026-10-19')).toEqual({ on: '2026-10-19', days_left: 0, steps_left: 1 });
    expect(await left('2026-10-18')).toEqual({ on: '2026-10-18', days_left: -1 });
  });

  it('counts those of the nearest pursuit it is part of that has a step this morning, and none where none has', async () => {
    const f = await fixture();
    // The part done yesterday has no step today; the pursuit it is part of, daily, has one: today and the next six days.
    const work = await make(f, 'Work that helps people', { settings: { how_often: 'daily' } });
    const course = await make(f, 'Finish the degree', { parent: work });
    await make(f, 'Get my placement form in', form(course, '2026-10-25'));
    session(f, course, 1); session(f, f.spanish, 1); session(f, f.run, 1);
    expect(await named(f, 'Finish the degree')).not.toHaveProperty('suggest_step');
    expect((await named(f, 'Get my placement form in'))?.milestone).toEqual({ on: '2026-10-25', days_left: 6, steps_left: 7 });
    // Its pursuit done yesterday, and part of nothing: another's step this morning is none of its own.
    const h = await fixture(); const alone = await make(h, 'Work that helps people');
    await make(h, 'Get my placement form in', form(alone, '2026-10-25'));
    session(h, alone, 1); session(h, h.spanish, 1); await guitarDue(h);
    const items = await itemsOf(h);
    expect(items.some(item => item.suggest_step !== undefined)).toBe(true);
    expect(items.find(item => item.what.value === 'Get my placement form in')?.milestone).toEqual({ on: '2026-10-25', days_left: 6 });
  });

  // Cut, the ankle's "No running until Saturday 11 May" was not there on 6 April: the step was "a slow jog or a brisk walk".
  it('reads Where I am in full where it has a step this morning, is asked an idea, or a date of its or a milestone\'s is near', async () => {
    const where = `${'I listen at the helpline and I am in the second year of the degree. '.repeat(4)}`
      + 'Still to do: page, reference, form, sending it';
    expect(where.length).toBeGreaterThan(300);
    const cut = `${where.slice(0, 200)}… (${String(where.length - 200)} more characters)`;
    const shown = async (of: { step: boolean; milestone?: string; own?: string }) => {
      const f = await fixture();
      const work = await make(f, 'Work that helps people', { attributes: { where_i_am: where },
        ...(of.own !== undefined ? { dates: { target_on: of.own } } : {}) });
      if (of.milestone !== undefined) await make(f, 'Get my placement form in', form(work, of.milestone));
      session(f, f.spanish, 1);
      if (!of.step) { session(f, work, 1); await guitarDue(f); }
      const item = await named(f, 'Work that helps people');
      expect(item?.suggest_step !== undefined).toBe(of.step);
      return item?.details?.attributes?.where_i_am;
    };
    expect(await shown({ step: true })).toBe(where);
    expect(await shown({ step: true, milestone: '2026-12-01' })).toBe(where);
    // Done yesterday, so no step this morning.
    expect(await shown({ step: false })).toBe(cut);
    expect(await shown({ step: false, milestone: '2026-11-30' })).toBe(where);
    expect(await shown({ step: false, milestone: '2026-12-01' })).toBe(cut);
    expect(await shown({ step: false, milestone: '2026-10-18' })).toBe(cut);
    expect(await shown({ step: false, own: '2026-11-20' })).toBe(where);
    // Asked for a milestone idea alone: sessions in three weeks, How often Off.
    const f = await fixture();
    const idea = await make(f, 'Work that helps people', { attributes: { where_i_am: where }, settings: { how_often: 'off' } });
    for (const days of [15, 8, 1]) session(f, idea, days);
    const asked = await named(f, 'Work that helps people');
    expect(asked).toMatchObject({ review_milestone: true }); expect(asked).not.toHaveProperty('suggest_step');
    expect(asked?.details?.attributes?.where_i_am).toBe(where);
  });

  it('reaches the model with its steps left', async () => {
    const f = await fixture(); const work = await make(f, 'Work that helps people');
    await make(f, 'Get my placement form in', form(work, '2026-10-26')); session(f, f.spanish, 1);
    const item = (await named(f, 'Get my placement form in'))!;
    expect(situationItemForModel(item).milestone).toEqual({ on: '2026-10-26', days_left: 7, steps_left: 2 });
  });
});

// 2026-12-22 (D-342 §39 amended again; the owner chose "Near date first") — case 1's degree application, due on 30 April,
//   lost the 29th to the course and the half marathon, both passed over the week before, and no morning read past the
//   first 80 characters of what it still needed ("…the reference comes first").
describe('2026-12-22 — a pursuit\'s own date near: the nearest first, before one passed over, and its records in full (§39)', () => {
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const make = async (f: Fixture, name: string, patch: Partial<Asset> & { parent?: { id: string } } = {}) => {
    const { parent, ...rest } = patch;
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      ...(parent ? { belongs_to: parent.id } : {}), ...rest } as never, NOW - 30 * DAY);
    await f.occurrences.reconcileAsset(written.id);
    return written;
  };
  const session = (f: Fixture, on: { id: string }, daysAgo: number, title = 'Session') => {
    const ref = { collection: 'asset', id: on.id }; const from = NOW - daysAgo * DAY;
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title, when: { from, to: from + 3_600_000 },
      people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record',
      sensitive: [], outcome: 'done' } as never, NOW);
  };
  const marksOf = async (f: Fixture) => (await f.read(runOf(f.managed.schedule_id)))
    .flatMap(item => item.suggest_step ? [String(item.what.value)] : []).sort();

  it('puts the one whose own date is nearest before them all, one passed over too, and only that one', () => {
    const db = new Database(':memory:'); cleanups.push(() => { db.close(); });
    const offers = createPursuitStepOffers(db);
    const sat = Date.parse('2026-10-24T06:00:00Z');
    const due = (id: string, load: number, patch: Partial<StepCandidate> = {}): StepCandidate =>
      ({ id, every_days: 1, scale: EVERY_DAY, load, ...patch });
    // The degree's own date eight days off; an exam's twenty, worked on least.
    const degree = due('degree', 3, { own_on: sat + 8 * DAY, urgent_on: sat + 8 * DAY });
    const exam = due('exam', 0, { own_on: sat + 20 * DAY, urgent_on: sat + 20 * DAY });
    const walk = due('walk', 0); const course = due('course', 2); const half = due('half', 3);
    const morning = (days: number, ...candidates: StepCandidate[]) =>
      offers.takeUpTo(candidates, sat + days * DAY, 'UTC', STEPS_A_MORNING);
    // Saturday: the degree, though worked on most; then the walk, worked on least. The course and the half passed over.
    expect(morning(0, degree, walk, course, half)).toEqual(['degree', 'walk']);
    // Sunday: the degree again, before both passed over; then the course, worked on less than the half.
    expect(morning(1, degree, walk, course, half)).toEqual(['degree', 'course']);
    // Monday: the half, passed over first, then; the walk passed over on Sunday waits.
    expect(morning(2, degree, walk, course, half)).toEqual(['degree', 'half']);
    // Tuesday, the exam due too: only the nearest own date goes before those passed over; the exam's goes as a
    //   milestone's does, after them (the walk, passed over first, then the course).
    expect(morning(3, degree, exam, walk, course)).toEqual(['degree', 'walk']);
  });

  it('marks a pursuit whose own date is within six weeks before those worked on less, and not at 43 days or past it',
    async () => {
      const daily = { settings: { how_often: 'daily' } };
      const marks = async (target_on: string) => {
        const f = await fixture();
        const apply = await make(f, 'Apply for the degree', { ...daily, dates: { target_on } });
        const guitar = await make(f, 'Learn guitar', daily); const piano = await make(f, 'Learn piano', daily);
        session(f, apply, 8); session(f, apply, 9); session(f, guitar, 8); session(f, piano, 9); session(f, f.spanish, 1);
        return marksOf(f);
      };
      // 42 days off (the 30th of November): the degree, worked on most, and the piano, left longest.
      expect(await marks('2026-11-30')).toEqual(['Apply for the degree', 'Learn piano']);
      // 43 days off, or gone by: no reason, so the two worked on less.
      expect(await marks('2026-12-01')).toEqual(['Learn guitar', 'Learn piano']);
      expect(await marks('2026-10-18')).toEqual(['Learn guitar', 'Learn piano']);
    });

  it('through the morning: the next day, before two passed over the day before, then the one left longest of them',
    async () => {
      const f = await fixture(); const daily = { settings: { how_often: 'daily' } };
      // Its date five days off, set a month ago: in its last stretch, so due every day.
      const apply = await make(f, 'Apply for the degree', { ...daily, dates: { target_on: '2026-10-24' } });
      const guitar = await make(f, 'Learn guitar', daily); const piano = await make(f, 'Learn piano', daily);
      const cello = await make(f, 'Learn cello', daily);
      session(f, apply, 8); session(f, apply, 9); session(f, guitar, 8); session(f, piano, 9); session(f, cello, 10);
      session(f, f.spanish, 1);
      // Monday: the degree, and the cello, left longest; the guitar and the piano passed over.
      expect(await marksOf(f)).toEqual(['Apply for the degree', 'Learn cello']);
      // Tuesday: the degree again, before both passed over; then the piano, left longer than the guitar.
      clock.at = NOW + DAY;
      expect(await marksOf(f)).toEqual(['Apply for the degree', 'Learn piano']);
    });

  it('reads what was recorded in full, to 300 characters, while its own date or a milestone\'s is near, and to 80 else',
    async () => {
      const f = await fixture(); const daily = { settings: { how_often: 'daily' } };
      const said = `Wrote the whole personal statement in one go — not sent yet, the reference comes first. ${'And more. '.repeat(30)}`;
      const apply = await make(f, 'Apply for the degree', { ...daily, dates: { target_on: '2026-11-20' } });
      const school = await make(f, 'Get into law school', daily);
      await make(f, 'Take the LSAT', { parent: school, settings: { milestone: true }, dates: { target_on: '2026-11-20' } });
      const guitar = await make(f, 'Learn guitar', { ...daily, dates: { target_on: '2027-03-01' } });
      for (const each of [apply, school, guitar]) session(f, each, 3, said);
      const items = await f.read(runOf(f.managed.schedule_id));
      const done = (name: string) => items.find(item => item.what.value === name)?.recorded?.done?.[0] ?? '';
      const whole = said.trim().replace(/\s+/gu, ' ');
      expect(done('Apply for the degree')).toBe(`Fri 2026-10-16: ${whole.slice(0, 299)}…`);
      expect(done('Get into law school')).toBe(`Fri 2026-10-16: ${whole.slice(0, 299)}…`);
      expect(done('Learn guitar')).toBe(`Fri 2026-10-16: ${whole.slice(0, 79)}…`);
      expect(done('Apply for the degree')).toContain('the reference comes first');
    });
  // 2026-12-22 (§39 amended a third time; the owner chose "Fix day-before step") — case 1's degree
  //   application: on the bad night before applications closed, a return after a break by its read, its
  //   step was "a few lines written and saved, nothing new", and it was never sent.
  it('marks the step of one whose own date is the day it lists or the next its last day, but for a number to reach',
    async () => {
      const stepOf = async (patch: Partial<Asset>, time?: string, worked = true) => {
        const f = await fixture();
        const settings = { how_often: 'daily', ...patch.settings };
        const apply = await make(f, 'Apply for the degree', { ...patch, settings });
        if (worked) session(f, apply, 20);
        session(f, f.spanish, 1);
        const source = runOf(f.managed.schedule_id);
        const items = time === undefined ? await f.read(source)
          : (await f.access.read({ time }, source, undefined, 'UTC')).clusters.flatMap(cluster => cluster.items);
        const step = items.find(item => item.ref.id === apply.id)?.suggest_step;
        expect(step, JSON.stringify(patch)).toBeDefined();
        return step;
      };
      const on = (target_on: string) => ({ dates: { target_on } });
      // The fixture's Agenda lists tomorrow, the 20th: a date then is its last day, after a break too, or
      //   never done yet.
      expect(await stepOf(on('2026-10-20'))).toEqual({ how_often: 'every fifth day', last_done: 'Tue 2026-09-29',
        after_break: true, last_day: 'tomorrow' });
      expect(await stepOf(on('2026-10-20'), undefined, false)).toEqual({ how_often: 'every fifth day', last_day: 'tomorrow' });
      // Today's is gone by the day it lists; the day after it is not the last.
      expect((await stepOf(on('2026-10-19')))?.last_day).toBeUndefined();
      expect((await stepOf(on('2026-10-21')))?.last_day).toBeUndefined();
      // A race's day is the race: a number to reach, or a body goal, has none.
      expect((await stepOf({ ...on('2026-10-20'), attributes: { target: '21.1 km' } }))?.last_day).toBeUndefined();
      const goal = { asset_id: 'body-1', reading: 'weight', target: 70, unit: 'kg', start: 80,
        start_day: '2026-09-01' };
      expect((await stepOf({ ...on('2026-10-20'), settings: { goal } }))?.last_day).toBeUndefined();
      // A read that lists today: today's date, and tomorrow's.
      expect((await stepOf(on('2026-10-19'), '2026-10-19'))?.last_day).toBe('today');
      expect((await stepOf(on('2026-10-20'), '2026-10-19'))?.last_day).toBe('tomorrow');
    });
});

// 2026-12-23 (D-342 §96; the owner chose "Fix it, rerun part 1") — a listed pursuit's open tasks with a due day, for the
//   morning: case 1's year 3 made the first-year essay a task for its pursuit, due 5 March, and no morning read it until
//   five days after.
describe('2026-12-23 — a listed pursuit carries its open tasks with a due day, after the day\'s own (§96)', () => {
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  /** A pursuit due a step on the fixture's morning: daily, its own date six weeks off, last done twenty days before. */
  const marked = async (f: Fixture, name: string) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      settings: { how_often: 'daily' }, dates: { target_on: '2026-11-30' } } as never, NOW - 30 * DAY);
    await f.occurrences.reconcileAsset(written.id);
    const ref = { collection: 'asset', id: written.id }; const from = NOW - 20 * DAY;
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Session',
      when: { from, to: from + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared',
      assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, NOW);
    return written;
  };
  const task = async (f: Fixture, title: string, on: { id: string }, due?: string) => (await f.dispatchers.taskCreate({
    title, pursuit_ids: [on.id], ...(due !== undefined ? { due_at: Date.parse(due) } : {}) })).task;
  const itemOf = async (f: Fixture, on: { id: string }) => (await f.read(runOf(f.managed.schedule_id)))
    .find((row) => row.ref.id === on.id);

  it('lists its open ones due after the day\'s own, the soonest first, at most three, each with the days left', async () => {
    const f = await fixture();
    const work = await marked(f, 'Work that helps people');
    await task(f, 'Send the placement form', work, '2026-12-18T12:00:00Z');
    await task(f, 'Book the skills assessment', work, '2026-11-18T12:00:00Z');
    // A due day kept as midnight UTC is that day.
    await task(f, 'Hand in the first-year essay', work, '2026-10-28T00:00:00Z');
    await task(f, 'Read the chapter on ethics', work, '2026-10-23T12:00:00Z');
    // None of the day's own (due by the day after the one the read lists, which its task read lists), none without a due
    //   day, none done, none another pursuit's.
    await task(f, 'Pick up the books', work, '2026-10-21T12:00:00Z');
    await task(f, 'Ask about placements', work);
    const done = await task(f, 'Write the reflection', work, '2026-10-25T12:00:00Z');
    // Done before the pursuit's last session, so it is no session of today's.
    await f.dispatchers.taskMarkDone({ id: done.id, completed_at: NOW - 25 * DAY });
    await task(f, 'Buy running shoes', f.run, '2026-10-24T12:00:00Z');
    const item = await itemOf(f, work);
    expect(item?.suggest_step).toBeDefined();
    expect(PURSUIT_OPEN_TASKS_MAX).toBe(3);
    expect(item?.open_tasks).toEqual([
      { title: 'Read the chapter on ethics', due: '2026-10-23', days_left: 4 },
      { title: 'Hand in the first-year essay', due: '2026-10-28', days_left: 9 },
      { title: 'Book the skills assessment', due: '2026-11-18', days_left: 30 }]);
    // And so on the copy the model reads.
    expect(situationItemForModel(item!).open_tasks).toEqual(item?.open_tasks);
  });

  it('lists none while the owner\'s switch for reading tasks, or for reading work, is off', async () => {
    const f = await fixture();
    const work = await marked(f, 'Work that helps people');
    await task(f, 'Hand in the first-year essay', work, '2026-10-28T00:00:00Z');
    const grants = createContractGrantEntryStore(createContractStore(f.db));
    expect((await itemOf(f, work))?.open_tasks).toHaveLength(1);
    grants.set(OWNER_CONTRACT_ID, 'data.task', false, NOW);
    const without = await itemOf(f, work);
    expect(without?.suggest_step).toBeDefined();
    expect(without?.open_tasks).toBeUndefined();
    grants.set(OWNER_CONTRACT_ID, 'data.task', true, NOW);
    grants.set(OWNER_CONTRACT_ID, 'core.work-entity.read', false, NOW);
    expect((await itemOf(f, work))?.open_tasks).toBeUndefined();
  });

  it('asks the step of a pursuit with a near one to work on it, right after a near milestone\'s words', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1,
      suggestions: true, head_start: true } as never);
    const words = 'A pursuit with open_tasks has tasks to get done for it by a day (due, days_left), the soonest first: when one '
      + 'is near, its step works on it, a part of what it still needs, and may say so in a few words ("…, due on 12 May"). ';
    const milestone = 'and may say so in a few words, by its date, never by that count ("…, the LSAT in 5 weeks"). ';
    expect(prompt).toContain(words);
    expect(prompt.indexOf(words)).toBe(prompt.indexOf(milestone) + milestone.length);
  });
});

describe('2026-12-23 — the morning\'s read lists the owner\'s dated tasks ahead, for none of the pursuits it lists (§97)', () => {
  const DAY = 86_400_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const session = (f: Fixture, id: string, from: number) => createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db))
    .saveEpisode({ title: 'Session', when: { from, to: from + 3_600_000 }, people: [], subjects: [{ collection: 'asset', id }],
      evidence: [{ collection: 'asset', id }], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record',
      sensitive: [], outcome: 'done' } as never, NOW);
  /** A pursuit due a step on the fixture's morning (as §96's), or one done yesterday, weekly, that the read does not list. */
  const pursuit = async (f: Fixture, name: string, due: boolean) => {
    const written = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name, class_id: PURSUIT_CLASS_ID,
      settings: { how_often: due ? 'daily' : 'weekly' }, ...(due ? { dates: { target_on: '2026-11-30' } } : {}) } as never, NOW - 30 * DAY);
    await f.occurrences.reconcileAsset(written.id);
    session(f, written.id, NOW - (due ? 20 : 1) * DAY);
    return written;
  };
  const task = async (f: Fixture, title: string, due?: string, on?: { id: string }) => (await f.dispatchers.taskCreate({
    title, ...(on ? { pursuit_ids: [on.id] } : {}), ...(due !== undefined ? { due_at: Date.parse(due) } : {}) })).task;
  const morning = async (f: Fixture, source: ExecutionSource = runOf(f.managed.schedule_id)) =>
    f.access.read({ time: TOMORROW }, source, undefined, 'UTC');

  it('lists the open ones due after the day\'s own and within six weeks, for no pursuit it lists, the soonest three', async () => {
    const f = await fixture();
    const work = await pursuit(f, 'Work that helps people', true);
    // A morning with a pursuit due lists them all (§68), each with its own (§96): this one's task is on it.
    const memoir = await pursuit(f, 'Write a memoir', false);
    await task(f, 'Send the placement form', '2026-11-30T12:00:00Z');
    await task(f, 'Renew the passport', '2026-11-20T12:00:00Z');
    await task(f, 'Return the library books', '2026-11-10T12:00:00Z');
    // A due day kept as midnight UTC is that day.
    await task(f, 'Hand in the first-year essay', '2026-10-28T00:00:00Z');
    await task(f, 'Send the first chapter', '2026-11-05T12:00:00Z', memoir);
    // None of the day's own, none undated, none done, none beyond six weeks, none for a listed pursuit.
    await task(f, 'Pick up the books', '2026-10-21T12:00:00Z');
    await task(f, 'Ask about placements');
    const done = await task(f, 'Write the reflection', '2026-10-25T12:00:00Z');
    await f.dispatchers.taskMarkDone({ id: done.id, completed_at: NOW - 25 * DAY });
    await task(f, 'Book the boiler service', '2026-12-01T12:00:00Z');
    await task(f, 'Read the chapter on ethics', '2026-10-23T12:00:00Z', work);
    const read = await morning(f);
    const items = read.clusters.flatMap(cluster => cluster.items);
    expect(items.find(item => item.ref.id === work.id)?.open_tasks).toEqual([{ title: 'Read the chapter on ethics', due: '2026-10-23', days_left: 4 }]);
    expect(items.find(item => item.ref.id === memoir.id)?.open_tasks).toEqual([{ title: 'Send the first chapter', due: '2026-11-05', days_left: 17 }]);
    expect(TASKS_AHEAD_MAX).toBe(3);
    expect(read.tasks_ahead).toEqual([
      { title: 'Hand in the first-year essay', due: '2026-10-28', days_left: 9 },
      { title: 'Return the library books', due: '2026-11-10', days_left: 22 },
      { title: 'Renew the passport', due: '2026-11-20', days_left: 32 }]);
    // After the due list, before the read's items: a read cut to fit still has both.
    expect(Object.keys(read).slice(0, 2)).toEqual(['due', 'tasks_ahead']);
  });

  it('with no pursuit due lists none, and their dated tasks are ahead with the rest, first in the read', async () => {
    const f = await fixture();
    const memoir = await pursuit(f, 'Write a memoir', false);
    await task(f, 'Send the first chapter', '2026-11-05T12:00:00Z', memoir);
    await task(f, 'Hand in the first-year essay', '2026-10-28T00:00:00Z');
    const read = await morning(f);
    expect(read.clusters.flatMap(cluster => cluster.items).filter(item => item.kind === 'pursuit')).toEqual([]);
    expect(read.due).toBeUndefined();
    expect(read.tasks_ahead).toEqual([
      { title: 'Hand in the first-year essay', due: '2026-10-28', days_left: 9 },
      { title: 'Send the first chapter', due: '2026-11-05', days_left: 17 }]);
    expect(Object.keys(read)[0]).toBe('tasks_ahead');
  });

  it('lists one six weeks off, as near as a milestone counts near, and none a day further', async () => {
    const f = await fixture();
    await pursuit(f, 'Work that helps people', true);
    await task(f, 'Send the placement form', '2026-11-30T12:00:00Z');
    await task(f, 'Book the boiler service', '2026-12-01T12:00:00Z');
    expect(TASKS_AHEAD_DAYS).toBe(MILESTONE_URGENT_DAYS);
    expect((await morning(f)).tasks_ahead).toEqual([{ title: 'Send the placement form', due: '2026-11-30', days_left: 42 }]);
  });

  it('lists none while the switch for reading tasks or work is off, nor on a read that lists no pursuits', async () => {
    const f = await fixture();
    await pursuit(f, 'Work that helps people', true);
    await task(f, 'Hand in the first-year essay', '2026-10-28T00:00:00Z');
    expect((await morning(f)).tasks_ahead).toHaveLength(1);
    expect((await morning(f, ownerChat)).tasks_ahead).toBeUndefined();
    const grants = createContractGrantEntryStore(createContractStore(f.db));
    grants.set(OWNER_CONTRACT_ID, 'data.task', false, NOW);
    expect((await morning(f)).tasks_ahead).toBeUndefined();
    grants.set(OWNER_CONTRACT_ID, 'data.task', true, NOW);
    grants.set(OWNER_CONTRACT_ID, 'core.work-entity.read', false, NOW);
    expect((await morning(f)).tasks_ahead).toBeUndefined();
  });

  it('reaches the model through the tool with each task title\'s private parts aliased, ahead and on a pursuit', async () => {
    // The egress's pass over every tool result aliases them (`chat-pii-egress.ts`, the whole-warehouse resolver: emails,
    //   phones and domains by their shape, the names it holds): a task's title needs no field tag of its own.
    const f = await fixture();
    const work = await pursuit(f, 'Work that helps people', true);
    await task(f, 'Send the essay to tutor.one@private.example', '2026-10-28T00:00:00Z');
    await task(f, 'Ask placement.lead@private.example about May', '2026-10-23T12:00:00Z', work);
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ time: TOMORROW }, { execution_source: runOf(f.managed.schedule_id), time_zone: 'UTC' } as never) as { ok: true; result: unknown };
    expect(JSON.stringify(tool.result)).toContain('tutor.one@private.example');
    expect(JSON.stringify(tool.result)).toContain('placement.lead@private.example');
    const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(f.db),
      CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'tasks-ahead', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'My agenda for tomorrow goes to me at this time.',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { time: TOMORROW }, status: 'ok', result: tool.result }] }) });
    expect(sent).toContain('Send the essay to'); expect(sent).toContain('about May');
    expect(sent).not.toContain('tutor.one@private.example'); expect(sent).not.toContain('placement.lead@private.example');
    expect(sent).not.toContain('__entity');
  });

  it('asks a near one a line of its own, or the step of a pursuit it serves, right after a pursuit\'s own tasks\' words', () => {
    const prompt = agendaSuggestionsPrompt({ enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1,
      suggestions: true, head_start: true } as never);
    const words = 'The read\'s tasks_ahead lists their other open tasks with a due day in the coming weeks (due, days_left), the '
      + 'soonest first: when one is near, give it a line of its own at a free time, or let the step of a pursuit it serves '
      + 'work on it, a part of what it still needs; say so in a few words ("…, due on 12 May"). ';
    const own = 'and may say so in a few words ("…, due on 12 May"). ';
    expect(prompt).toContain(words);
    expect(prompt.indexOf(words)).toBe(prompt.indexOf(own) + own.length);
  });
});

describe('2026-12-24 — a morning on the way back from a long break (D-342 §102)', () => {
  // The owner, asked "Should I fix that before recording? … long runs would build back up after a long break, and Recued
  //   would offer a later date": "yes". Read through the real source, its clock at Monday 19 October 2026.
  const DAY = 86_400_000; const HOUR = 3_600_000;
  const owner = { kind: 'owner', ref: 'owner' };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const did = (f: Fixture, id: string, ago: number, title: string, outcome: 'done' | 'skipped' = 'done'): void => {
    const from = NOW - ago * DAY + 2 * HOUR; const ref = { collection: 'asset', id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title, when: { from, to: from + HOUR }, people: [], subjects: [ref],
      evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome } as never, from + HOUR);
  };
  /** 50 km by 20 December, its best the marathon's 42.2 km in March; long runs until 3 August, eleven weeks ago. */
  const runner = (f: Fixture, since: ReadonlyArray<readonly [number, string]>): string => {
    const run = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Run 50 km without stopping', class_id: PURSUIT_CLASS_ID,
      dates: { target_on: '2026-12-20' }, attributes: { target: '50 km', target_kind: 'best' }, settings: { how_often: 'weekly' },
      readings: { progress: { value: 42.2, unit: 'km', as_of: NOW - 218 * DAY, evidence: [] } } } as never, NOW - 218 * DAY);
    for (const [ago, km] of [[119, 36.6], [105, 37], [91, 37.4], [77, 37.9]] as const) did(f, run.id, ago, `Ran ${km} km with the club`);
    for (const [ago, said] of since) did(f, run.id, ago, said);
    return run.id;
  };
  const firstBack = [[14, 'Ran 3 km round the park, my first since the ankle']] as const;
  const items = (f: Fixture) => f.read(runOf(f.managed.schedule_id));
  const itemOf = async (f: Fixture, id: string) => (await items(f)).find((item) => item.ref.id === id);
  const left = { unit: 'km', by: '2026-12-20', days_left: 62, state: 'unknown', to_go: 7.8, best: true };
  const body = async (f: Fixture, patch: Partial<Asset>): Promise<void> => {
    const made = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'My body', class_id: 'body', ...patch } as never, NOW - HOUR);
    await f.occurrences.reconcileAsset(made.id);
  };
  const shortNight = { id: 'short_sleep', title: 'Short sleep', enabled: true, muted: false, pinned: false, consequence: 'routine', expiry_policy: 'indefinite',
    when: { kind: 'condition', field: 'short_sleep', certainty: 'confirmed' }, reaction: { notify: false, occurrence: null, emit: false, state: true },
    schedule: { before: [], on_day: true } } as AssetRule;
  const badNight = (f: Fixture) => body(f, { rules: [shortNight], observations: { short_sleep: { active: true, certainty: 'confirmed', as_of: NOW - HOUR,
    until: Date.parse(`${TOMORROW}T00:00:00Z`) + DAY, evidence: [], source: 'owner' } } as never });

  it('sizes the step from the longest since, offers a later date once, and the page gives neither', async () => {
    const f = await fixture(); const run = runner(f, firstBack);
    // One left out is not one done.
    did(f, run, 7, 'Run 12 km round the park (a cold)', 'skipped');
    // 40 km its usual, 2.2 a week, two weeks on; nineteen weeks back to it, easier ones among them, do not fit before December.
    expect(await itemOf(f, run)).toMatchObject({ suggest_step: { how_often: 'slowly', last_done: 'Mon 2026-10-05' } });
    expect((await itemOf(f, run))?.suggest_step).not.toHaveProperty('after_break');
    expect((await itemOf(f, run))?.pace).toEqual({ ...left, back_to: 7.4, later_date: '2027-04-19' });
    const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences, situations: createSituationStore(f.db),
      now: () => clock.at, timeZone: () => 'UTC' });
    yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
    expect((await yours.snapshot({ asset_id: run })).pursuit_schedule?.pace).toEqual(left);
    // Its next step, two weeks on: the next size, and the same date is not offered again.
    did(f, run, 0, 'Ran 7.4 km round the park'); clock.at = NOW + 14 * DAY;
    expect((await itemOf(f, run))?.pace).toEqual({ ...left, days_left: 48, back_to: 11.8 });
  });

  it('marks a return while nothing since the break names a size, and keeps the offer for the morning that sizes its step', async () => {
    const f = await fixture(); const run = runner(f, [[14, 'Did the ankle exercises']]);
    const back = await itemOf(f, run);
    // The exercises are its last session, but no run: until now they ended the break, and the long run was 40 km.
    expect(back?.suggest_step).toEqual({ how_often: 'slowly', last_done: 'Mon 2026-10-05', after_break: true });
    expect(back?.pace).toEqual(left);
    did(f, run, 0, 'Ran 3 km, my first since the ankle'); clock.at = NOW + 14 * DAY;
    expect((await itemOf(f, run))?.pace).toEqual({ ...left, days_left: 48, back_to: 7.4, later_date: '2027-05-03' });
  });

  it('gives no number after weeks of sessions that name none', async () => {
    const f = await fixture(); const run = runner(f, [56, 42, 28, 14].map((ago) => [ago, 'Did the ankle exercises'] as const));
    const item = await itemOf(f, run);
    expect(item?.suggest_step).toEqual({ how_often: 'slowly', last_done: 'Mon 2026-10-05' });
    expect(item?.pace).toEqual({ unit: 'km', by: '2026-12-20', days_left: 62, state: 'not_current' });
  });

  it('makes no offer after a bad night, and keeps it for a better morning', async () => {
    const f = await fixture(); const run = runner(f, firstBack); await badNight(f);
    expect((await items(f)).filter((item) => item.kind === 'asset_state')).toHaveLength(1);
    expect((await itemOf(f, run))?.pace).toEqual({ ...left, back_to: 7.4 });
    did(f, run, 0, 'Ran 5 km round the park'); clock.at = NOW + 14 * DAY;
    expect((await items(f)).filter((item) => item.kind === 'asset_state')).toHaveLength(0);
    expect((await itemOf(f, run))?.pace).toMatchObject({ back_to: 9.4, later_date: '2027-04-26' });
  });

  /** 30 hours of piano by 29 October, two on file `ago` days ago: far behind. */
  const piano = (f: Fixture, ago: number): string => {
    const made = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Practise piano', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-10-29' },
      attributes: { target: '30 hours' }, settings: { how_often: 'daily' }, readings: { progress: { value: 1, unit: 'hours', as_of: NOW - 40 * DAY, evidence: [] } } } as never,
    NOW - 40 * DAY);
    f.work.writeAsset({ id: made.id, source_id: 'recued.asset', source: owner, readings: { progress: { value: 2, unit: 'hours', as_of: NOW - ago * DAY, evidence: [] } } } as never,
      NOW - ago * DAY);
    return made.id;
  };

  it('keeps the offer of a smaller goal the same way, after a bad night and on a return after a break', async () => {
    const f = await fixture(); await badNight(f); const tired = piano(f, 3);
    expect((await itemOf(f, tired))?.pace).toMatchObject({ state: 'far_behind' }); expect((await itemOf(f, tired))?.pace).not.toHaveProperty('offer_smaller');
    clock.at = NOW + 3 * DAY;
    expect((await itemOf(f, tired))?.pace).toMatchObject({ state: 'far_behind', offer_smaller: true });
    clock.at = NOW; const g = await fixture(); const back = piano(g, 18);
    expect(await itemOf(g, back)).toMatchObject({ suggest_step: { after_break: true }, pace: { state: 'far_behind' } });
    expect((await itemOf(g, back))?.pace).not.toHaveProperty('offer_smaller');
    g.work.writeAsset({ id: back, source_id: 'recued.asset', source: owner, readings: { progress: { value: 2.5, unit: 'hours', as_of: NOW + HOUR, evidence: [] } } } as never,
      NOW + HOUR);
    clock.at = NOW + 3 * DAY;
    expect((await itemOf(g, back))?.pace).toMatchObject({ state: 'far_behind', offer_smaller: true });
  });

  // 2026-12-24 (D-342 §103; the owner's "go ahead" to "if they've already run three-quarters of the distance since the
  //   break, the morning asks for all of it").
  describe('on the day the goal is for (D-342 §103)', () => {
    /** 50 km by `on`, its long runs up to 40 km a month ago, and one yesterday: due again in a week by its How often. */
    const ready = (f: Fixture, on: string, last: readonly [number, string] = [1, 'Ran 5 km, loosening up']): string => {
      const id = runner(f, [[63, 'Ran 30 km with the club'], [49, 'Ran 34 km with the club'], [35, 'Ran 38 km with the club'],
        [28, 'Ran 40 km with the club'], [14, 'Ran 26.7 km with the club'], last]);
      f.work.writeAsset({ id, source_id: 'recued.asset', source: owner, dates: { target_on: on } } as never, NOW - DAY);
      return id;
    };
    const page = async (f: Fixture, id: string) => {
      const yours = createYoursService({ db: f.db, work: f.work, dispatchers: f.dispatchers, occurrences: f.occurrences,
        situations: createSituationStore(f.db), now: () => clock.at, timeZone: () => 'UTC' });
      yours.bindScheduled(f.scheduled); cleanups.push(async () => { await yours.stop(); });
      return (await yours.snapshot({ asset_id: id })).pursuit_schedule;
    };

    it('asks for all of it that morning, the day after another run, and its page names the day', async () => {
      const f = await fixture(); const run = ready(f, '2026-10-19');
      expect(await itemOf(f, run)).toMatchObject({ suggest_step: { how_often: 'slowly', last_done: 'Sun 2026-10-18' },
        pace: { unit: 'km', by: '2026-10-19', days_left: 0, state: 'unknown', best: true, whole: 50 } });
      expect((await itemOf(f, run))?.pace).not.toHaveProperty('to_go');
      const eve = await fixture(); const tomorrow = ready(eve, '2026-10-20');
      // The day before: no step today, and its page says it comes tomorrow.
      expect((await itemOf(eve, tomorrow))?.suggest_step).toBeUndefined();
      expect((await page(eve, tomorrow))?.step).toMatchObject({ from: '2026-10-20' });
      // Not near enough to it, its next step is a week on, as its How often has it.
      const short = await fixture(); const far = ready(short, '2026-10-19', [1, 'Ran 5 km, loosening up']);
      short.work.writeAsset({ id: far, source_id: 'recued.asset', source: owner, attributes: { target: '60 km' } } as never, NOW - DAY);
      expect((await itemOf(short, far))?.suggest_step).toBeUndefined();
      expect((await page(short, far))?.step).not.toMatchObject({ from: '2026-10-19' });
    });

    it('gives a return after a break its mark alone', async () => {
      const f = await fixture(); const run = runner(f, []);
      f.work.writeAsset({ id: run, source_id: 'recued.asset', source: owner, dates: { target_on: '2026-10-19' } } as never, NOW - DAY);
      const item = await itemOf(f, run);
      expect(item?.suggest_step).toMatchObject({ after_break: true });
      expect(item).not.toHaveProperty('pace');
    });

    it('builds a marathon up again after 50 km, its page not calling it reached until the day is past (D-342 §104)', async () => {
      const f = await fixture(); const run = ready(f, '2027-04-25', [7, 'Ran 50 km without stopping']);
      f.work.writeAsset({ id: run, source_id: 'recued.asset', source: owner, attributes: { target: '42.2 km', target_kind: 'best' },
        readings: { progress: { value: 50, unit: 'km', as_of: NOW - 7 * DAY, evidence: [] } } } as never, NOW - 7 * DAY);
      clock.at = NOW + 7 * DAY;
      expect((await itemOf(f, run))?.pace).toEqual({ unit: 'km', by: '2027-04-25', days_left: 181, state: 'unknown', best: true, recover_to: 11.3 });
      expect(await page(f, run)).not.toHaveProperty('target_reached');
      expect(await page(f, run)).not.toHaveProperty('pace');
      clock.at = Date.parse('2027-04-26T07:30:00Z');
      expect(await page(f, run)).toMatchObject({ target_reached: true });
    });

    it('steps to a marathon run before every week as its day nears, as to any date (D-342 §104)', async () => {
      const f = await fixture(); const run = ready(f, '2026-11-08', [7, 'Ran 22.5 km with the club']);
      f.work.writeAsset({ id: run, source_id: 'recued.asset', source: owner, attributes: { target: '42.2 km', target_kind: 'best' },
        readings: { progress: { value: 50, unit: 'km', as_of: NOW - 150 * DAY, evidence: [] } } } as never, NOW - 150 * DAY);
      // Reached, its date would not count, and a step a week after the last would wait for another.
      expect(await itemOf(f, run)).toMatchObject({ suggest_step: { last_done: 'Mon 2026-10-12' }, pace: { days_left: 20, ease_to: 22.5 } });
    });
  });

  // 2026-12-25 (D-342 §105; the owner's yes to "Put easier weeks between the longest runs?").
  describe('an easier week after a long run on the way to a marathon (D-342 §105)', () => {
    /** A marathon on 29 November, six weeks off, so a step a week: its best `best` km two weeks ago, `before` three weeks earlier. */
    const marathoner = (f: Fixture, before: number, best: number, sessions: ReadonlyArray<readonly [number, number]>): string => {
      const progress = (value: number, ago: number) => ({ readings: { progress: { value, unit: 'km', as_of: NOW - ago * DAY, evidence: [] } } });
      const run = f.work.writeAsset({ source_id: 'recued.asset', source: owner, name: 'Run a marathon', class_id: PURSUIT_CLASS_ID,
        dates: { target_on: '2026-11-29' }, attributes: { target: '42.2 km', target_kind: 'best' }, settings: { how_often: 'weekly' },
        ...progress(before, 35) } as never, NOW - 218 * DAY);
      f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: owner, ...progress(best, 14) } as never, NOW - 14 * DAY);
      for (const [ago, km] of sessions) did(f, run.id, ago, `Ran ${km} km with the club`);
      return run.id;
    };

    it('asks for two-thirds of it a week after one, and the whole of it a week later', async () => {
      const f = await fixture(); const run = marathoner(f, 30.5, 35.4, [[35, 30.5], [14, 35.4], [7, 33.8]]);
      const peak = { unit: 'km', by: '2026-11-29', state: 'unknown', to_go: 6.8, best: true, peak: 33.8, peak_by: '2026-11-08' };
      expect(await itemOf(f, run)).toMatchObject({ suggest_step: { how_often: 'slowly', last_done: 'Mon 2026-10-12' } });
      expect((await itemOf(f, run))?.pace).toEqual({ ...peak, days_left: 41, easy_run: 22.5 });
      did(f, run, 0, 'Ran 22.5 km with the club'); clock.at = NOW + 7 * DAY;
      expect((await itemOf(f, run))?.pace).toEqual({ ...peak, days_left: 34, long_run: 33.8 });
    });

    it('spreads what is left to the peak over the long runs alone, not the easier ones between', async () => {
      const f = await fixture(); const run = marathoner(f, 26.5, 28, [[35, 26.5], [14, 28]]);
      // 5.8 km to 8 November: today's and the one on 2 November, 26 October's an easier one. Over all three, 29.9.
      expect((await itemOf(f, run))?.pace).toMatchObject({ peak: 33.8, peak_by: '2026-11-08', next_best: 30.9 });
    });
  });

  it('makes it while a weight outside the owner\'s range holds: that is no bad night', async () => {
    const f = await fixture(); const run = runner(f, firstBack);
    await body(f, { settings: { ranges: { weight: { low: 50, high: 52, unit: 'kg', set_on: '2026-10-01' } } },
      readings: { weight: { value: 60, unit: 'kg', as_of: NOW - DAY, evidence: [] } } as never });
    expect((await items(f)).filter((item) => item.kind === 'asset_state').map((item) => item.what.value)).toEqual(['Weight over your range · My body']);
    expect((await itemOf(f, run))?.pace).toMatchObject({ back_to: 7.4, later_date: '2027-04-19' });
  });
});
