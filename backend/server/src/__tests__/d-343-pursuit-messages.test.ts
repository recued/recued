/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — after a pursuit is added in the app, one question: a small idea in the
 *  morning and a short check-in in the evening. One yes turns both on, to the one place the owner picked. It is asked once,
 *  and only while both messages are as Recued starts them, so a yes never changes what the owner set up.
 *
 *  Through the real scheduler, its gated read, the Yours service and its rpc handlers. Only the calendar, the AI's answers
 *  (none here) and the send are stand-ins. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURSUIT_CLASS_ID, type InternalToolRegistry, type SituationAgendaStatus, type SituationFact, type YoursCommandResult } from '@recued/contracts';
import type { WsClient } from '../ws-server.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { createYoursService } from '../situations/yours-service.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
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
import type { NotificationSendArgs } from '../notification-handler.js';

// Thursday 24 December 2026, 10:00 in Madrid (09:00 UTC): this morning's message has gone.
const at = (time: string, day = '2026-12-24') => Date.parse(`${day}T${time}:00+01:00`);
const LUNCH: SituationFact = { ref: { collection: 'calendar', id: 'work:lunch' }, title: 'Lunch with Sam', kind: 'calendar', basis: 'declared',
  when: { from: at('13:00', '2026-12-25'), to: at('14:00', '2026-12-25') }, act_by: at('13:00', '2026-12-25'), valid_until: at('14:00', '2026-12-25'),
  people: [], subjects: [], related: [], evidence: [{ collection: 'calendar', id: 'work:lunch' }], updated_at: at('09:00'), consequence: 'routine' };
const paired = { instance_id: 'wc_1', client_kind: 'webclient', user_id: 'owner', client_token_id: 'paired' } as unknown as WsClient;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

/** `quiet`: the quiet hours, as minutes of the day. `takenOver: false`: a server before the streams. */
const fixture = (options: { quiet?: [number, number]; takenOver?: false; schedules?: false } = {}) => {
  let clock = at('10:00');
  const db = new Database(':memory:'); ensureWorkEntitySchema(db); ensureChatSchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const query = createSituationQuery({ now: () => clock, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }),
    sources: [{ id: 'calendar', collection: 'calendar', verb_op: 'core.work-entity.read', read: vi.fn(() => [LUNCH]) }] });
  const sent: NotificationSendArgs[] = [];
  const store = createSituationStore(db); const timeZone = () => 'Europe/Madrid';
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => clock });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now: () => clock });
  const yours = createYoursService({ db, work, dispatchers, occurrences, situations: store, now: () => clock, timeZone, isVaultUnlocked: () => true });
  const chat = createChatStore(db); const plans = createSqliteChatPlanStore(db);
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const runTurn = async (input: { queue_turn_id?: string }) => ({ turn_id: input.queue_turn_id! });
  const base = createChatOrchestrator({ chatStore: chat, registry, selfSignature: { server_kind: 'recued', version: '1', instance_id: 'd343' } });
  const queue = withQueuedChatTurns({ ...base, runTurn }, { db, store: chat, pollMs: 10 }).turnQueue!;
  const schedules = createPromptSchedules({ db, store: chat, instanceId: 'd343', now: () => clock, runTurn, queue, readPlans: (session, turn) => plans.listForTurn(session, turn) });
  const [from, to] = options.quiet ?? [0, 0];
  const inQuiet = (minute: number) => from < to ? minute >= from && minute < to : from > to && (minute >= from || minute < to);
  const scheduled = createScheduledSituations({ db, work, store, query, timeZone, isVaultUnlocked: () => true, now: () => clock,
    isQuiet: () => false, quietEnd: minute => inQuiet(minute) ? to : null, overview: () => yours.overview(),
    send: async message => { sent.push(message); return { delivered_to: message.channels ?? ['telegram', 'slack', 'in_app'] }; },
    promptSchedules: () => options.schedules === false ? undefined : schedules });
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now: () => clock, isVaultUnlocked: () => true }));
  yours.bindScheduled(scheduled);
  if (options.takenOver !== false) scheduled.takeOverStreams();
  cleanups.push(async () => { await yours.stop(); await scheduled.stop(); queue.close(); db.close(); });
  const handlers = makeYoursHandlers(yours)!.handlers;
  const change = (input: unknown) => handlers['yours.change']!(input as never, paired) as Promise<YoursCommandResult>;
  /** As the app adds one. */
  const add = async (name: string, settings: Record<string, unknown> = {}) =>
    (await change({ action: 'asset.create', class_id: PURSUIT_CLASS_ID, input: { name, settings } })).id!;
  const offer = async (id: string) => (await change({ action: 'pursuit_messages.offer', id })).pursuit_messages;
  const yes = (id: string, picked: Partial<{ morning: string; evening: string; channel: string }> = {}) =>
    change({ action: 'pursuit_messages.turn_on', id, morning: '08:00', evening: '21:00', channel: 'telegram', ...picked });
  const settings = async () => {
    const { streams, close_day } = await handlers['yours.agenda']!(undefined, paired) as SituationAgendaStatus;
    return { daily: streams?.daily.settings, weekly: streams?.weekly.settings, evening: close_day!.settings };
  };
  return { work, store, scheduled, schedules, change, add, offer, yes, settings, sent, setClock: (value: number) => { clock = value; } };
};

describe('D-343 §10.65 — what is asked, and when', () => {
  it('asks about the first pursuit added on a new server, at the times its messages have, and never about another', async () => {
    const f = fixture(); const before = await f.settings();
    const piano = await f.add('Learn piano');
    expect(await f.offer(piano)).toEqual({ morning: '08:00', evening: '21:00', time_zone: 'Europe/Madrid' });
    // Asking changes nothing.
    expect(await f.settings()).toEqual(before);
    expect(f.work.readAsset(piano)!.settings.evening).toBeUndefined();
    expect(await f.offer(await f.add('Run a 10k'))).toBeUndefined();
    // A reply lost on the way: the app asks again about the same one.
    expect(await f.offer(piano)).toEqual({ morning: '08:00', evening: '21:00', time_zone: 'Europe/Madrid' });
  });

  it('says nothing, and is not used up, for a pursuit that would get neither', async () => {
    const f = fixture();
    expect(await f.offer(await f.add('Lose weight', { sensitive: true }))).toBeUndefined();
    expect(await f.offer(await f.add('Learn Greek', { how_often: 'off' }))).toBeUndefined();
    const ended = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, class_id: PURSUIT_CLASS_ID,
      name: 'Paint the shed', status: 'retired' } as never, at('10:00')).id;
    expect(await f.offer(ended)).toBeUndefined();
    const parent = await f.add('Run a marathon');
    const milestone = (await f.change({ action: 'asset.create', class_id: PURSUIT_CLASS_ID, input: { name: 'Run a half', belongs_to: parent, settings: { milestone: true } } })).id!;
    expect(await f.offer(milestone)).toBeUndefined();
    const boiler = (await f.change({ action: 'asset.create', input: { name: 'Boiler' } })).id!;
    expect(await f.offer(boiler)).toBeUndefined();
    expect(await f.offer(await f.add('Learn piano'))).toBeDefined();
  });

  it.each<[string, (f: ReturnType<typeof fixture>) => unknown]>([
    ['another time for the daily message', f => f.change({ action: 'stream.update', stream: 'daily', settings: { time: '07:00' } })],
    ['another place for it', f => f.change({ action: 'stream.update', stream: 'daily', settings: { channels: ['email'] } })],
    ['the daily message off', f => f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false } })],
    ['ideas in the daily message', f => f.change({ action: 'stream.update', stream: 'daily', settings: { agenda: true, suggestions: true } })],
    ['ideas once a week', f => f.change({ action: 'stream.update', stream: 'weekly', settings: { agenda: true, suggestions: true } })],
    ['the evening check-in on', f => f.change({ action: 'close_day.update', settings: { enabled: true } })],
    ['the evening check-in tried, and off again', async f => {
      await f.change({ action: 'close_day.update', settings: { enabled: true } });
      await f.change({ action: 'close_day.update', settings: { enabled: false } });
    }],
    ['an AI automation, whose digest goes with the daily message', f => f.scheduled.bindAutomationDigest({ any: () => true } as never)],
  ])('asks nothing once the owner has %s', async (_what, setUp) => {
    const f = fixture(); await setUp(f);
    expect(await f.offer(await f.add('Learn piano'))).toBeUndefined();
  });

  it('still asks with a weekly message that brings no ideas changed, and asks nothing before the daily message exists', async () => {
    const weekly = fixture();
    await weekly.change({ action: 'stream.update', stream: 'weekly', settings: { time: '09:00', weekday: 7 } });
    expect(await weekly.offer(await weekly.add('Learn piano'))).toBeDefined();
    const older = fixture({ takenOver: false });
    expect(await older.offer(await older.add('Learn piano'))).toBeUndefined();
  });

  it('offers times outside the quiet hours: in them, the check-in would come the next morning', async () => {
    const early = fixture({ quiet: [20 * 60, 8 * 60 + 30] });
    expect(await early.offer(await early.add('Learn piano'))).toMatchObject({ morning: '08:30', evening: '19:30' });
    // Quiet the whole evening: its usual time, as the owner would set it themselves.
    const all = fixture({ quiet: [16 * 60, 7 * 60] });
    expect(await all.offer(await all.add('Learn piano'))).toMatchObject({ morning: '08:00', evening: '21:00' });
  });
});

describe('D-343 §10.65 — the yes', () => {
  it('turns both on at the owner\'s times, to the one place, with the pursuit in the evening, and leaves every other setting', async () => {
    const f = fixture(); const before = await f.settings();
    const piano = await f.add('Learn piano', { how_often: 'daily' });
    await f.offer(piano);
    const said = await f.yes(piano, { morning: '07:30', evening: '20:30' });
    expect(said).toMatchObject({ id: piano, message: 'Morning idea and evening check-in are on.', pursuit_messages: { morning: '07:30', evening: '20:30',
      time_zone: 'Europe/Madrid', morning_at: at('07:30', '2026-12-25'), evening_at: at('20:30') } });
    expect(await f.settings()).toEqual({ weekly: before.weekly, evening: { enabled: true, time: '20:30' },
      daily: { ...before.daily, time: '07:30', agenda: true, suggestions: true, channels: ['telegram'] } });
    expect(f.work.readAsset(piano)!.settings).toMatchObject({ how_often: 'daily', evening: true });
    // The ideas have their own schedule, as Today's Daily stream sets it up.
    expect((await f.schedules.list(undefined, { managed: true })).filter(row => row.managed_by === 'agenda')).toMatchObject([{ enabled: true, time_zone: 'Europe/Madrid' }]);
  });

  it('then sends the evening\'s message and the morning\'s to that place only, the pursuit asked about', async () => {
    const f = fixture({ schedules: false }); const piano = await f.add('Learn piano');
    await f.yes(piano, { channel: 'in_app' });
    f.setClock(at('21:00')); await f.scheduled.tick();
    expect(f.sent.map(message => [message.title, message.channels])).toEqual([['Close the day · Thu 24 Dec', ['in_app']]]);
    expect(f.sent[0]!.text).toContain('Learn piano');
    f.setClock(at('08:00', '2026-12-25')); await f.scheduled.tick();
    expect(f.sent.slice(1).map(message => [message.title, message.channels])).toEqual([['Your day · Fri 25 Dec', ['in_app']]]);
    expect(f.sent[1]!.text).toContain('Lunch with Sam');
  });

  it('a no, or no answer, leaves the morning note as it was, and no evening one', async () => {
    const f = fixture({ schedules: false }); await f.offer(await f.add('Learn piano'));
    f.setClock(at('21:00')); await f.scheduled.tick();
    f.setClock(at('08:00', '2026-12-25')); await f.scheduled.tick();
    expect(f.sent.map(message => message.title)).toEqual(['Your day · Fri 25 Dec']);
    expect(f.sent[0]!.text).toContain('Due today');
    expect(f.sent[0]!.channels).toBeUndefined();
  });

  it('changes nothing when the owner set a message up in the meantime, and says where to look', async () => {
    const f = fixture(); const piano = await f.add('Learn piano'); await f.offer(piano);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { time: '06:45' } });
    const before = await f.settings();
    await expect(f.yes(piano)).rejects.toThrow('Your daily messages were changed in the meantime, so they were left as they are. See them in Today, under Daily stream.');
    expect(await f.settings()).toEqual(before);
    expect(f.work.readAsset(piano)!.settings.evening).toBeUndefined();
  });

  it.each([['morning', { morning: '7am' }], ['evening', { evening: '25:00' }], ['place', { channel: 'pigeon' }]])(
    'turns neither on for a %s it cannot use', async (_which, picked) => {
      const f = fixture(); const before = await f.settings(); const piano = await f.add('Learn piano');
      await expect(f.yes(piano, picked)).rejects.toThrow(/^Choose a valid/u);
      expect(await f.settings()).toEqual(before);
      expect(f.work.readAsset(piano)!.settings.evening).toBeUndefined();
      // Nor is it told as set up: the owner can still say yes.
      await expect(f.yes(piano)).resolves.toMatchObject({ message: 'Morning idea and evening check-in are on.' });
    });

  it('takes the same yes twice, its reply lost, and refuses a second one that differs', async () => {
    const f = fixture(); const piano = await f.add('Learn piano');
    const first = await f.yes(piano); const after = await f.settings();
    expect(await f.yes(piano)).toEqual(first);
    expect(await f.settings()).toEqual(after);
    await expect(f.yes(piano, { channel: 'slack' })).rejects.toThrow('left as they are');
    expect(await f.settings()).toEqual(after);
  });

  it('is only for a pursuit', async () => {
    const f = fixture(); const before = await f.settings();
    const boiler = (await f.change({ action: 'asset.create', input: { name: 'Boiler' } })).id!;
    await expect(f.yes(boiler)).rejects.toThrow('Boiler is not a pursuit');
    await expect(f.yes('nothing-here')).rejects.toThrow('Asset not found');
    expect(await f.settings()).toEqual(before);
  });
});
