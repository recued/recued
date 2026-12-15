/** D-410 slice 10, part 2, step 2d (§4.1, §15.5) — "Your day" carries the calls Notify first keeps for it: listed under
 *  "Waiting to go" after its reminders and numbered after them, each call's notice in the message's one delivery after
 *  the reminders' buttons. Their time counts from when the message reached the owner beyond the app, and each goes its
 *  wait later unless stopped from its button. One the message reached only in the app asks instead; one that moved
 *  since the message read it, or a message that could not go as read, waits for the next. Close the day carries the
 *  calls kept for it in the same way, after its ask (step 2d's fourteenth part).
 *
 *  Through the real scheduler and its Yours service, the real reminder service, the real notification block, and the
 *  real Notify first over the real store. Only the situation sources, the stream's own send, the messenger and the
 *  server's holds are stand-ins: the messenger records each envelope, the holds what was done to each call. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiAutomationDigestEntry, AssetRule, Checkpoint, OwnerSettingsCount, SituationFact, YoursCommandResult } from '@recued/contracts';
import { OWNER_SETTINGS_WORDS } from '@recued/contracts';
import {
  createAskDeliveryStore, createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type AskDeliveryEnvelope, type AskDeliveryRecord, type Channel, type NotificationSettings, type PendingAsk,
  type UiNotificationEvent,
} from '@recued/notification';
import type { WsClient } from '../ws-server.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { AI_AUTOMATION_DIGEST_SETTING, createScheduledSituations, STREAM_WAITING_MAX } from '../situations/scheduled-situations.js';
import { createYoursService } from '../situations/yours-service.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createAssetReminderService } from '../situations/asset-reminder-service.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import type { NotificationSendArgs } from '../notification-handler.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import {
  createAiAutomationNotifyFirst, notifyFirstMessageItems, type AiAutomationNotifyHolds,
} from '../ai-automation/notify-first.js';

// Monday 19 October 2026, 06:00 UTC.
const MORNING = Date.parse('2026-10-19T06:00:00Z');
const at = (time: string, day = '2026-10-19') => Date.parse(`${day}T${time}:00Z`);
const HOUR = 60 * 60_000;
const RUN: SituationFact = { ref: { collection: 'calendar', id: 'work:run' }, title: 'Run 5 km', kind: 'calendar', basis: 'declared',
  when: { from: at('07:00'), to: at('07:45') }, act_by: at('07:00'), valid_until: at('07:45'), people: [], subjects: [], related: [],
  evidence: [{ collection: 'calendar', id: 'work:run' }], updated_at: MORNING - 86_400_000, consequence: 'routine' };
/** A month before its date, its first reminder falls today. */
const renew = (patch: Partial<AssetRule> = {}): AssetRule => ({ id: 'renew', title: 'Renew', enabled: true, muted: false, pinned: false,
  consequence: 'routine', expiry_policy: 'escalate_overdue', when: { kind: 'expiry', field: 'expires_on' },
  reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [{ amount: 1, unit: 'months' }], on_day: true }, ...patch });
const paired = { instance_id: 'wc_1', client_kind: 'webclient', user_id: 'owner', client_token_id: 'paired' } as unknown as WsClient;
const telegram = { id: 'owner-telegram', channel: 'telegram' as const, connection_name: 'private', connection_enrolled_at: 100,
  recipient: 'private-chat', expected_sender: 'owner' };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

type Done = { readonly what: 'go' | 'ask' | 'stop'; readonly checkpoint_id: string };
const byCheckpoint = (done: readonly Done[]): Done[] => [...done].sort((a, b) => a.checkpoint_id.localeCompare(b.checkpoint_id));

const fixture = (o: { zone?: string } = {}) => {
  const zone = o.zone ?? 'UTC';
  let clock = MORNING;
  let unlocked = true;
  const db = new Database(':memory:'); ensureWorkEntitySchema(db); ensureChatSchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  /** What the day holds: its run, unless a test sets more (a contact's birthday, whose name the Agenda links), each read
   *  from its own collection's source. */
  let facts: readonly SituationFact[] = [RUN];
  const query = createSituationQuery({ now: () => clock, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }),
    sources: ['calendar', 'contact'].map(collection => ({ id: collection, collection, verb_op: 'core.work-entity.read',
      read: vi.fn(() => facts.filter(row => row.ref.collection === collection)) })) });
  // The stream's own message, to the channels it names; the app's card is always set up.
  const notified: NotificationSendArgs[] = [];
  const send = vi.fn(async (message: NotificationSendArgs) => { notified.push(message); return { delivered_to: message.channels ?? ['in_app', 'telegram'] }; });
  const store = createSituationStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => clock });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => zone, now: () => clock });
  const yours = createYoursService({ db, work, dispatchers, occurrences, situations: store, now: () => clock, timeZone: () => zone,
    isVaultUnlocked: () => unlocked });
  // The owner's messenger: it records each envelope, the stream's message among them.
  const envelopes: AskDeliveryEnvelope[] = []; let refuses = false;
  const messenger: Channel = { name: 'telegram', capability: 'inline', owns_llm_egress: false, deliverNotify: async () => {}, deliverAsk: async () => {},
    closeAsk: async () => {}, restoreAskDelivery: async () => {}, withdrawAskDelivery: vi.fn(async () => true),
    deliverAskDelivery: async envelope => { envelopes.push(structuredClone(envelope));
      return refuses ? { outcome: 'not_delivered', error: 'offline' } : { outcome: 'delivered', provider_message_id: `m-${envelopes.length}` }; } };
  /** Part 3, step 3d — what the app is sent, as its paired clients get it. */
  const appEvents: UiNotificationEvent[] = [];
  let holdsReminders = (): boolean => false;
  const reminderDeps = { db, work, dispatchers, occurrences, timeZone: () => zone, isQuiet: () => false, isVaultUnlocked: () => unlocked,
    now: () => clock, heldForStream: () => holdsReminders() };
  const reminders = createAssetReminderService(reminderDeps);
  /** One never bound to the owner's asks. */
  const unbound = createAssetReminderService(reminderDeps);
  const block = createNotificationBlock({ askStore: createAskStore(createSQLiteCollection<PendingAsk>(db, 'pending_asks')),
    deliveryStore: createAskDeliveryStore(createSQLiteCollection<AskDeliveryRecord>(db, 'ask_deliveries')),
    settingsStore: createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(db, 'notification_settings')),
    channels: [createUiChannel({ busSink: (event) => { appEvents.push(event); } }), messenger], now: () => clock,
    isVaultUnlocked: () => unlocked,
    resolveReminderDestinations: async () => ({ destinations: [{ id: 'owner-ui', channel: 'ui' }, telegram], issues: [] }) });
  reminders.bind(block);
  /** The owner's quiet hours, as the scheduler reads them (D-410 slice 10: the digest's own message keeps them). */
  let messagesQuiet = false;
  // As `compose-collection-context.ts` composes them.
  const scheduled = createScheduledSituations({ db, work, store, query, timeZone: () => zone, isVaultUnlocked: () => unlocked,
    isQuiet: () => messagesQuiet, now: () => clock, send, overview: () => yours.overview(), reminders });
  holdsReminders = () => scheduled.holdsReminders();
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now: () => clock, isVaultUnlocked: () => unlocked }));
  yours.bindScheduled(scheduled);
  // Notify first, as `compose-ai-automation.ts` composes it: a call kept for "Your day" waits while that message reaches
  // the owner beyond the app, and the message carries it; one kept for Close the day, by that message.
  const automation = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  const checkpoints = new Map<string, Checkpoint>();
  const done: Done[] = [];
  /** Runs once, the next time a hold is read: what changes while the message reads what waits. */
  let onRead: (() => void) | undefined;
  const holds: AiAutomationNotifyHolds = {
    checkpoint: async (checkpoint_id) => {
      const meanwhile = onRead;
      onRead = undefined;
      meanwhile?.();
      return checkpoints.get(checkpoint_id) ?? null;
    },
    go: async (checkpoint) => {
      done.push({ what: 'go', checkpoint_id: checkpoint.checkpoint_id });
      checkpoints.delete(checkpoint.checkpoint_id);
      return 'completed';
    },
    askInstead: async (checkpoint) => {
      done.push({ what: 'ask', checkpoint_id: checkpoint.checkpoint_id });
      return 'asked';
    },
    stop: async (checkpoint) => {
      done.push({ what: 'stop', checkpoint_id: checkpoint.checkpoint_id });
      checkpoints.delete(checkpoint.checkpoint_id);
    },
    notice: (checkpoint) => ({ title: `Goes in 1 hour: reply ${checkpoint.checkpoint_id}`, text: `The reply ${checkpoint.checkpoint_id}.` }),
    what: (checkpoint) => `Reply ${checkpoint.checkpoint_id}`,
  };
  const names = new Map<string, string>();
  /** The owner's quiet hours, as Notify first reads them (step 2d-6). */
  let quiet = false;
  const notify = createAiAutomationNotifyFirst({
    store: automation, block, holds, askChannels: async () => ['ui', 'telegram'], recheck: () => ({ kind: 'go' }),
    isQuiet: () => quiet,
    withdrawHold: async () => true, now: () => clock, log: () => undefined,
    messageOn: async (timing) => timing === 'your_day' ? await scheduled.dayMessageReaches()
      : timing === 'close_the_day' && await scheduled.closeDayMessageReaches(),
    // Step 2d-7 — when each next goes, as compose binds it.
    messageAt: (timing) => timing === 'short_wait' ? null : scheduled.messageNextAt(timing),
    // Part 3, step 3d — the app's notice of a call it carries opens its case's Chat, as compose links it.
    caseLink: (chat) => `#chat/session/${chat}`,
  });
  notify.register();
  scheduled.bindWaitingToGo(notifyFirstMessageItems(notify, 'your_day', (case_id) => names.get(case_id)));
  scheduled.bindWaitingToGo(notifyFirstMessageItems(notify, 'close_the_day', (case_id) => names.get(case_id)), 'close_the_day');
  cleanups.push(async () => { await reminders.stop(); await unbound.stop(); await yours.stop(); await scheduled.stop(); db.close(); });
  const handlers = makeYoursHandlers(yours)!.handlers;
  const change = (input: unknown) => handlers['yours.change']!(input as never, paired) as Promise<YoursCommandResult>;
  // Its clock is indexed as a write on the server indexes it, so its reminder is due today.
  const put = async (name: string, patch: Record<string, unknown> = {}, rule: Partial<AssetRule> = {}) => {
    const asset = work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name, dates: { expires_on: '2026-11-19' },
      rules: [renew(rule)], ...patch } as never, clock - 86_400_000);
    await occurrences.reconcileAsset(asset.id); return asset;
  };
  /** The daily stream at 07:30, listing today, holding the Agenda and the day's reminders. */
  const stream = async (settings: Record<string, unknown> = {}) => {
    scheduled.takeOverStreams();
    await change({ action: 'stream.update', stream: 'daily', settings: { enabled: true, time: '07:30', day: 'today', agenda: true,
      coming_up: false, due_today: false, reminders: true, ...settings } });
    await change({ action: 'stream.update', stream: 'weekly', settings: { enabled: false } });
  };
  let n = 0;
  /** A call its automation keeps for "Your day", or Close the day, to go an hour after the message unless stopped; or
   *  for the short wait, its wait its own (step 2d-6). Its case named or not; the time it must go by, if any (2d-7). */
  const keep = async (k: {
    dish?: string; name?: string; timing?: 'short_wait' | 'your_day' | 'close_the_day'; wait_ms?: number; deadline_at?: number;
    /** Part 3, step 3d — the Chat its call was held in, as its hold records it; none, unless given. */
    chat?: string;
  } = {}) => {
    n += 1;
    const dish_id = k.dish ?? 'dsh_desk';
    const claimed = (await automation.claim({ thread_key: `${dish_id}:th-${String(n)}`, dish_id, sender: 'ana@shop.example', slug: 'work',
      thread_id: `th-${String(n)}` })).case;
    const call = { hold_run_id: `run-${String(n)}`, checkpoint_id: `cp-${String(n)}`, case_id: claimed.case_id };
    checkpoints.set(call.checkpoint_id, { checkpoint_id: call.checkpoint_id, run_id: call.hold_run_id,
      ...(k.chat !== undefined ? { raw_op: { tier1_session_id: k.chat } } : {}) } as unknown as Checkpoint);
    expect(automation.keepNotifyItem({ hold_run_id: call.hold_run_id, dish_id, case_id: claimed.case_id, checkpoint_id: call.checkpoint_id,
      wait_ms: k.wait_ms ?? HOUR, timing: k.timing ?? 'your_day', ...(k.deadline_at !== undefined ? { deadline_at: k.deadline_at } : {}) }))
      .toBe(true);
    if (k.name !== undefined) names.set(claimed.case_id, k.name);
    return call;
  };
  /** The notice a message carried for `call`, as its item holds it. */
  const noticeOf = (call: { readonly hold_run_id: string }): string => automation.notifyItem(call.hold_run_id)!.ask_id!;
  const asks = createAskStore(createSQLiteCollection<PendingAsk>(db, 'pending_asks'));
  return {
    db, store, work, scheduled, reminders, unbound, block, automation, notify, change, put, stream, keep, noticeOf, asks, envelopes,
    notified, done, appEvents, send,
    toMessenger: () => envelopes.filter(envelope => envelope.destination.id === 'owner-telegram'),
    attempts: () => (db.prepare('SELECT count(*) AS n FROM scheduled_situation_attempts').get() as { n: number }).n,
    whileReading: (fn: () => void) => { onRead = fn; },
    setClock: (value: number) => { clock = value; },
    setFacts: (value: readonly SituationFact[]) => { facts = value; },
    refuse: (value: boolean) => { refuses = value; },
    quiet: (value: boolean) => { quiet = value; },
    quietForMessages: (value: boolean) => { messagesQuiet = value; },
    lock: (value: boolean) => { unlocked = !value; },
  };
};

describe('D-410 slice 10 — "Your day" carries what waits for it (§4.1)', () => {
  it('lists it under "Waiting to go", after its reminders and numbered after them, each notice in its one delivery after '
    + 'theirs; once it reached the owner, each goes its wait later, and not before', async () => {
    const f = fixture();
    await f.put('Boiler');
    const one = await f.keep({ name: 'Ana asks about Saturday' });
    const two = await f.keep();
    await f.stream();
    // 06:00: they wait for the message, with no notice of their own.
    await f.notify.pass();
    expect(f.envelopes).toEqual([]);
    expect(f.automation.notifyItem(one.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null });
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(envelope!.asks.map(ask => ask.message.title)).toEqual(['Boiler', 'Goes in 1 hour: reply cp-1', 'Goes in 1 hour: reply cp-2']);
    expect(envelope!.asks.slice(1).map(ask => ask.ask_id)).toEqual([f.noticeOf(one), f.noticeOf(two)]);
    expect(envelope!.lead!.text).toMatch(/^Reminders\n1\. Boiler\n/mu);
    expect(envelope!.lead!.text).toMatch(
      /\n\nWaiting to go\n2\. Reply cp-1 · Ana asks about Saturday\n3\. Reply cp-2\nThey go at 08:30 unless you stop them\.$/u);
    // It reached the owner at 07:30: each goes an hour on.
    for (const call of [one, two]) {
      expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', due_at: at('08:30') });
    }
    f.setClock(at('08:29')); await f.notify.pass();
    expect(f.done).toEqual([]);
    f.setClock(at('08:30')); await f.notify.pass();
    expect(byCheckpoint(f.done)).toEqual([{ what: 'go', checkpoint_id: 'cp-1' }, { what: 'go', checkpoint_id: 'cp-2' }]);
    // Their notices in the message close once they went.
    for (const ask of envelope!.asks.slice(1)) expect(await f.asks.get(ask.ask_id)).toMatchObject({ status: 'handled' });
  });

  it('Stop on a call\'s button in the message stops it; Stop all stops every call of its automation still waiting, and '
    + 'the other automation\'s goes at its time', async () => {
    const f = fixture();
    const a1 = await f.keep({ dish: 'dsh_a' });
    const a2 = await f.keep({ dish: 'dsh_a' });
    const b1 = await f.keep({ dish: 'dsh_b' });
    const b2 = await f.keep({ dish: 'dsh_b' });
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.toMessenger()[0]!.asks.map(ask => ask.ask_id)).toEqual([a1, a2, b1, b2].map(f.noticeOf));
    expect(await f.block.submitAnswer({ ask_id: f.noticeOf(b1), option: 'stop', via: 'ui' })).toBe('answered');
    expect(f.done).toEqual([{ what: 'stop', checkpoint_id: b1.checkpoint_id }]);
    expect(await f.block.submitAnswer({ ask_id: f.noticeOf(a2), option: 'stop_all', via: 'ui' })).toBe('answered');
    expect(byCheckpoint(f.done)).toEqual(byCheckpoint([{ what: 'stop', checkpoint_id: b1.checkpoint_id },
      { what: 'stop', checkpoint_id: a1.checkpoint_id }, { what: 'stop', checkpoint_id: a2.checkpoint_id }]));
    f.setClock(at('08:30')); await f.notify.pass();
    expect(f.done.filter(one => one.what === 'go')).toEqual([{ what: 'go', checkpoint_id: b2.checkpoint_id }]);
  });

  it('with no reminder, it is the message\'s only list, numbered from 1, its notice the only button; one says it goes', async () => {
    const f = fixture();
    const call = await f.keep({ name: 'Ana asks about Saturday' });
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(call)]);
    expect(envelope!.lead!.text).toMatch(
      /\n\nWaiting to go\n1\. Reply cp-1 · Ana asks about Saturday\nIt goes at 08:30 unless you stop it\.$/u);
  });

  it(`lists ${String(STREAM_WAITING_MAX)} at most, fewer beside many reminders, as one delivery holds them; it says how many `
    + 'more wait, and those wait for the next message', async () => {
    const f = fixture();
    const calls = [];
    for (let i = 0; i < STREAM_WAITING_MAX + 2; i += 1) calls.push(await f.keep());
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks).toHaveLength(STREAM_WAITING_MAX);
    expect(envelope!.lead!.text).toMatch(/\n10\. Reply cp-10\nThey go at 08:30 unless you stop them\.\nAnd 2 more in Recued\.$/u);
    for (const call of calls.slice(STREAM_WAITING_MAX)) {
      expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null });
    }
    // Beside twelve reminders, a delivery holds eight more.
    const g = fixture();
    for (let i = 0; i < 12; i += 1) await g.put(`Asset ${String(i + 1)}`);
    for (let i = 0; i < 10; i += 1) await g.keep();
    await g.stream();
    g.setClock(at('07:30')); await g.scheduled.tick();
    const [full] = g.toMessenger();
    expect(full!.asks).toHaveLength(20);
    expect(full!.lead!.text).toMatch(/\n\nWaiting to go\n13\. Reply cp-1\n(?:.*\n){6}20\. Reply cp-8\nThey go at 08:30 unless you stop them\.\nAnd 2 more in Recued\.$/u);
  });

  it('"Your week" carries none: what waits goes with "Your day"', async () => {
    const f = fixture();
    const call = await f.keep();
    await f.stream();
    await f.change({ action: 'stream.update', stream: 'weekly', settings: { enabled: true, time: '07:00', weekday: 1, day: 'today',
      agenda: true, coming_up: false } });
    f.setClock(at('07:00')); await f.scheduled.tick();
    expect(f.notified.map(message => message.title)).toEqual(['Your week · Mon 19 Oct to Sun 25 Oct']);
    expect(f.notified[0]!.text).not.toContain('Waiting to go');
    expect(f.envelopes).toEqual([]);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: null });
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.toMessenger()[0]!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(call)]);
  });

  it('a message that reaches the owner only in the app, or does not go, carries none: what waits for it asks instead', async () => {
    const f = fixture();
    expect(await f.scheduled.dayMessageReaches()).toBe(false);
    const call = await f.keep();
    await f.stream({ channels: ['in_app'] });
    expect(await f.scheduled.dayMessageReaches()).toBe(false);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.envelopes).toEqual([]);
    expect(f.notified.map(message => message.title)).toEqual(['Your day · Mon 19 Oct']);
    expect(f.notified[0]!.text).not.toContain('Waiting to go');
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: null });
    await f.notify.pass();
    expect(f.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint_id }]);
    // It reaches the owner on a channel of theirs besides the app, whichever else it goes to; off, it does not.
    for (const [channels, reaches] of [[['telegram'], true], [['in_app', 'telegram'], true], [null, true], [['in_app'], false]] as const) {
      await f.change({ action: 'stream.update', stream: 'daily', settings: { channels } });
      expect(await f.scheduled.dayMessageReaches()).toBe(reaches);
    }
    // Reaching the messenger again, it goes only while it is on. Locked, it still does: the message waits out the lock.
    await f.change({ action: 'stream.update', stream: 'daily', settings: { channels: null } });
    expect(await f.scheduled.dayMessageReaches()).toBe(true);
    f.lock(true);
    expect(await f.scheduled.dayMessageReaches()).toBe(true);
    f.lock(false);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false } });
    expect(await f.scheduled.dayMessageReaches()).toBe(false);
  });

  it('while Recued is locked, what waits for "Your day" waits with it, as the message does: nothing asks instead, and once '
    + 'Recued is unlocked the message carries it', async () => {
    const f = fixture();
    await f.stream();
    const call = await f.keep();
    f.lock(true);
    f.setClock(at('07:30')); await f.scheduled.tick();
    await f.notify.pass();
    expect(f.envelopes).toEqual([]);
    expect(f.done).toEqual([]);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    f.lock(false);
    f.setClock(at('07:31')); await f.scheduled.tick();
    const [envelope, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(envelope!.lead!.text).toContain('Waiting to go');
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: envelope!.asks.at(-1)!.ask_id });
  });

  it('a message the messenger refused reached the owner only in the app: each asks instead, its notice in the message '
    + 'closed', async () => {
    const f = fixture();
    const one = await f.keep();
    const two = await f.keep();
    await f.stream();
    f.refuse(true);
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks).toHaveLength(2);
    expect(byCheckpoint(f.done)).toEqual([{ what: 'ask', checkpoint_id: one.checkpoint_id }, { what: 'ask', checkpoint_id: two.checkpoint_id }]);
    for (const call of [one, two]) expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'asked' });
    for (const ask of envelope!.asks) expect(await f.asks.get(ask.ask_id)).toMatchObject({ status: 'handled' });
  });

  it('one that moved after the message read it has the message built again, without it, at no cost to the day\'s two '
    + 'tries', async () => {
    const f = fixture();
    const one = await f.keep();
    const two = await f.keep();
    await f.stream();
    // While the message reads what waits, the second call's case is taken over, which withdraws it.
    let moved = false;
    f.whileReading(() => { moved = f.automation.moveNotifyItem(two.hold_run_id, ['waiting'], 'withdrawn', null); });
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(moved).toBe(true);
    expect(f.envelopes).toEqual([]);
    expect(f.attempts()).toBe(0);
    expect(f.automation.notifyItem(one.hold_run_id)).toMatchObject({ ask_id: null });
    f.setClock(at('07:31')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(one)]);
    expect(envelope!.lead!.text).toMatch(/\n\nWaiting to go\n1\. Reply cp-1\nIt goes at 08:31 unless you stop it\.$/u);
    expect(f.attempts()).toBe(1);
  });

  it('a message that could not go as it was read, a reminder changed meanwhile, leaves what it carried to the next, which '
    + 'carries it with a new notice', async () => {
    const f = fixture();
    const boiler = await f.put('Boiler'); await f.put('Car');
    const call = await f.keep();
    await f.stream();
    // While the message reads what waits, the owner stops the boiler's reminders in the app.
    f.whileReading(() => {
      f.work.writeAsset({ id: boiler.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, rules: [renew({ muted: true })] } as never, MORNING);
    });
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.envelopes).toEqual([]);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null });
    f.setClock(at('07:31')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks.map(ask => ask.message.title)).toEqual(['Car', 'Goes in 1 hour: reply cp-1']);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: envelope!.asks[1]!.ask_id, due_at: at('08:31') });
  });

  it('a message whose read of what waits failed goes without it: that waits for the next', async () => {
    const f = fixture();
    const call = await f.keep();
    await f.stream();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.db.exec('ALTER TABLE ai_automation_notify_items RENAME TO notify_items_away');
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(warn).toHaveBeenCalledWith('[situations] What waits to go could not be read for the stream', expect.any(Error));
    warn.mockRestore();
    expect(f.notified.map(message => message.title)).toEqual(['Your day · Mon 19 Oct']);
    expect(f.notified[0]!.text).not.toContain('Waiting to go');
    f.db.exec('ALTER TABLE notify_items_away RENAME TO ai_automation_notify_items');
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: null });
  });

  it('says when they go in the owner\'s own time, and its preview says when they would go once it went, keeping nothing', async () => {
    // 09:30 in Berlin is 07:30 UTC; the morning's clock reads 08:00 there.
    const f = fixture({ zone: 'Europe/Berlin' });
    const call = await f.keep();
    await f.stream({ time: '09:30', reminders: false });
    const preview = await f.scheduled.streamPreview('daily');
    expect(preview.text).toMatch(/\n\nWaiting to go\n1\. Reply cp-1\nIt goes at 10:30 unless you stop it\.$/u);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: null });
    expect(await f.block.listUnresolvedAsks()).toEqual([]);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.toMessenger()[0]!.lead!.text).toMatch(/\nIt goes at 10:30 unless you stop it\.$/u);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ due_at: at('08:30') });
  });
});

describe('D-410 slice 10, step 2d — Close the day carries what waits for it (§4.1)', () => {
  const EVENING = { timing: 'close_the_day' } as const;
  /** Close the day at 21:00, its run for today still to come. */
  const closeDay = (f: ReturnType<typeof fixture>): void => { f.scheduled.setCloseDay({ enabled: true, time: '21:00' }); };
  const evenings = (f: ReturnType<typeof fixture>) => f.notified.filter(message => message.title?.startsWith('Close the day') === true);

  it('lists it after its ask under "Waiting to go", numbered from 1, each notice in its one delivery; once it reached the '
    + 'owner, each goes its wait later, and not before', async () => {
    const f = fixture();
    const one = await f.keep({ ...EVENING, name: 'Ana asks about Saturday' });
    const two = await f.keep(EVENING);
    closeDay(f);
    // 06:00: they wait for the evening, with no notice of their own.
    await f.notify.pass();
    expect(f.envelopes).toEqual([]);
    expect(f.done).toEqual([]);
    expect(f.automation.notifyItem(one.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null });
    f.setClock(at('21:00')); await f.scheduled.tick();
    const [envelope, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(envelope!.lead!.title).toBe('Close the day · Mon 19 Oct');
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(one), f.noticeOf(two)]);
    expect(envelope!.lead!.text).toMatch(/^07:00 Run 5 km/u);
    expect(envelope!.lead!.text).toMatch(/\nReply to this with what you did\.\n\nWaiting to go\n1\. Reply cp-1 · Ana asks about Saturday\n2\. Reply cp-2\nThey go at 22:00 unless you stop them\.$/u);
    // The app has it as before.
    expect(evenings(f)).toEqual([expect.objectContaining({ channels: ['in_app'] })]);
    for (const call of [one, two]) expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', due_at: at('22:00') });
    f.setClock(at('21:59')); await f.notify.pass();
    expect(f.done).toEqual([]);
    f.setClock(at('22:00')); await f.notify.pass();
    expect(byCheckpoint(f.done)).toEqual([{ what: 'go', checkpoint_id: 'cp-1' }, { what: 'go', checkpoint_id: 'cp-2' }]);
  });

  it('carries only what waits for it: "Your day" carries what waits for that, and each goes with its own message', async () => {
    const f = fixture();
    const morning = await f.keep();
    const evening = await f.keep(EVENING);
    await f.stream();
    closeDay(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.toMessenger().map(envelope => envelope.asks.map(ask => ask.ask_id))).toEqual([[f.noticeOf(morning)]]);
    expect(f.automation.notifyItem(evening.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    f.setClock(at('21:00')); await f.scheduled.tick();
    const [, closing, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(closing!.lead!.title).toBe('Close the day · Mon 19 Oct');
    expect(closing!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(evening)]);
  });

  it('while it is off, or reaches the owner only in the app, it carries none: what waits for it asks instead', async () => {
    const f = fixture();
    expect(await f.scheduled.closeDayMessageReaches()).toBe(false);
    const call = await f.keep(EVENING);
    await f.notify.pass();
    expect(f.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint_id }]);
    // On, it reaches the owner on a channel of theirs besides the app; once the streams took over, through the daily
    // stream's channels, whether or not that stream is on; locked too, as it waits out the lock.
    closeDay(f);
    expect(await f.scheduled.closeDayMessageReaches()).toBe(true);
    await f.stream({ channels: ['in_app'] });
    expect(await f.scheduled.closeDayMessageReaches()).toBe(false);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { channels: ['in_app', 'telegram'] } });
    expect(await f.scheduled.closeDayMessageReaches()).toBe(true);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false } });
    expect(await f.scheduled.closeDayMessageReaches()).toBe(true);
    f.lock(true);
    expect(await f.scheduled.closeDayMessageReaches()).toBe(true);
    f.lock(false);
    f.scheduled.setCloseDay({ enabled: false });
    expect(await f.scheduled.closeDayMessageReaches()).toBe(false);
    // Reaching only the app, it goes as it always has, listing none.
    const g = fixture();
    const kept = await g.keep(EVENING);
    closeDay(g);
    await g.stream({ channels: ['in_app'] });
    g.setClock(at('21:00')); await g.scheduled.tick();
    expect(g.envelopes).toEqual([]);
    expect(evenings(g)).toHaveLength(1);
    expect(evenings(g)[0]!.text).toMatch(/\nReply to this with what you did\.$/u);
    expect(g.automation.notifyItem(kept.hold_run_id)).toMatchObject({ ask_id: null });
  });

  it('the notice Today\'s "Close the day" opens lists none of it: the turn that closes the day leaves it out', async () => {
    const f = fixture();
    await f.keep(EVENING);
    closeDay(f);
    const notice = await f.scheduled.closeDayNoticeToday();
    expect(notice.title).toBe('Close the day · Mon 19 Oct');
    expect(notice.text).not.toContain('Waiting to go');
  });

  it('one that moved after it read it has it built again, without it, at no cost to the day\'s two tries', async () => {
    const f = fixture();
    const one = await f.keep(EVENING);
    const two = await f.keep(EVENING);
    closeDay(f);
    let moved = false;
    f.whileReading(() => { moved = f.automation.moveNotifyItem(two.hold_run_id, ['waiting'], 'withdrawn', null); });
    f.setClock(at('21:00')); await f.scheduled.tick();
    expect(moved).toBe(true);
    expect(f.envelopes).toEqual([]);
    expect(evenings(f)).toEqual([]);
    expect(f.attempts()).toBe(0);
    f.setClock(at('21:01')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(one)]);
    expect(envelope!.lead!.text).toMatch(/\n\nWaiting to go\n1\. Reply cp-1\nIt goes at 22:01 unless you stop it\.$/u);
    expect(f.attempts()).toBe(1);
  });

  it('one whose read of what waits failed goes without it: that waits for the next', async () => {
    const f = fixture();
    const call = await f.keep(EVENING);
    closeDay(f);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.db.exec('ALTER TABLE ai_automation_notify_items RENAME TO notify_items_away');
    f.setClock(at('21:00')); await f.scheduled.tick();
    expect(warn).toHaveBeenCalledWith('[situations] What waits to go could not be read for Close the day', expect.any(Error));
    warn.mockRestore();
    f.db.exec('ALTER TABLE notify_items_away RENAME TO ai_automation_notify_items');
    expect(evenings(f)).toHaveLength(1);
    expect(evenings(f)[0]!.text).not.toContain('Waiting to go');
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ ask_id: null });
  });
});

describe('D-410 slice 10 — where a stream\'s delivery reaches the owner', () => {
  it('its lead channels: the stream\'s own beyond the app and a Browser Bridge, while Recued is locked too; none once the '
    + 'service stopped, or while it was never bound to the owner\'s asks', async () => {
    const f = fixture();
    expect(await f.reminders.streamLeadChannels(null)).toEqual(['telegram']);
    expect(await f.reminders.streamLeadChannels(['telegram'])).toEqual(['telegram']);
    expect(await f.reminders.streamLeadChannels(['in_app', 'telegram'])).toEqual(['telegram']);
    expect(await f.reminders.streamLeadChannels(['in_app'])).toEqual([]);
    f.lock(true);
    expect(await f.reminders.streamLeadChannels(null)).toEqual(['telegram']);
    f.lock(false);
    expect(await f.unbound.streamLeadChannels(null)).toEqual([]);
    await f.reminders.stop();
    expect(await f.reminders.streamLeadChannels(null)).toEqual([]);
  });
});

describe('D-410 slice 10, step 2d — a short wait decided in quiet hours moves to the next "Your day" (§4.1)', () => {
  const SHORT = { timing: 'short_wait', wait_ms: 10 * 60_000 } as const;

  it('decided at night with "Your day" reaching the owner, it has no notice of its own when quiet hours end: the '
    + 'morning\'s message lists it, and it goes an hour after that message, not ten minutes after quiet hours', async () => {
    const f = fixture();
    await f.stream();
    f.quiet(true);
    const call = await f.keep({ ...SHORT, name: 'Ana asks about Saturday' });
    await f.notify.pass();
    expect(f.envelopes).toEqual([]);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({
      state: 'waiting', timing: 'your_day', wait_ms: HOUR, ask_id: null, due_at: null,
    });
    // Quiet hours end at 07:00: it is still the message's, told of in nothing of its own.
    f.quiet(false);
    f.setClock(at('07:00')); await f.notify.pass();
    expect(f.envelopes).toEqual([]);
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(call)]);
    expect(envelope!.lead!.text).toMatch(
      /\n\nWaiting to go\n1\. Reply cp-1 · Ana asks about Saturday\nIt goes at 08:30 unless you stop it\.$/u);
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', due_at: at('08:30') });
    f.setClock(at('08:29')); await f.notify.pass();
    expect(f.done).toEqual([]);
    f.setClock(at('08:30')); await f.notify.pass();
    expect(f.done).toEqual([{ what: 'go', checkpoint_id: 'cp-1' }]);
  });

  it('with "Your day" off, one decided at night waits for quiet hours to end, and its own notice goes then, its ten '
    + 'minutes counted from it', async () => {
    const f = fixture();
    await f.stream({ enabled: false });
    f.quiet(true);
    const call = await f.keep(SHORT);
    await f.notify.pass();
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({
      state: 'waiting', timing: 'short_wait', wait_ms: 10 * 60_000, ask_id: null, due_at: null,
    });
    f.quiet(false);
    f.setClock(at('07:00')); await f.notify.pass();
    expect(f.automation.notifyItem(call.hold_run_id)).toMatchObject({ state: 'waiting', timing: 'short_wait', due_at: at('07:10') });
    expect(f.automation.notifyItem(call.hold_run_id)!.ask_id).not.toBeNull();
  });
});

describe('D-410 slice 10, step 2d-7 — one that must go by a booking\'s time, and the real "Your day" (§4.1)', () => {
  it('the morning\'s message leaves out one it would let go at or past its booking, and lists the rest; the next look '
    + 'asks it instead', async () => {
    const f = fixture();
    await f.stream();
    const near = await f.keep({ name: 'Ana asks about Saturday', deadline_at: at('08:30') });
    const far = await f.keep({ name: 'Bea asks about Sunday', deadline_at: at('12:00') });
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope, ...more] = f.toMessenger();
    expect(more).toEqual([]);
    expect(envelope!.asks.map(ask => ask.ask_id)).toEqual([f.noticeOf(far)]);
    expect(envelope!.lead!.text).toMatch(
      /\n\nWaiting to go\n1\. Reply cp-2 · Bea asks about Sunday\nIt goes at 08:30 unless you stop it\.$/u);
    expect(f.automation.notifyItem(near.hold_run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    expect(f.done).toEqual([]);
    await f.notify.pass();
    expect(f.done).toEqual([{ what: 'ask', checkpoint_id: 'cp-1' }]);
  });

  it('kept for "Your day" in time, it asks at the next look once the owner moves the message so late it would go past '
    + 'its booking; a short wait decided in quiet hours that the message would make late stays its own, told when quiet '
    + 'hours end', async () => {
    const f = fixture();
    await f.stream({ time: '07:00' });
    const day = await f.keep({ deadline_at: at('08:15') });
    await f.notify.pass();
    expect(f.done).toEqual([]);
    expect(f.automation.notifyItem(day.hold_run_id)).toMatchObject({ state: 'waiting', timing: 'your_day', ask_id: null });
    await f.stream({ time: '07:30' });
    f.setClock(at('06:15')); await f.notify.pass();
    expect(f.done).toEqual([{ what: 'ask', checkpoint_id: 'cp-1' }]);
    // A short wait decided in quiet hours: "Your day" at 07:30 would let it go at 08:30, past its booking at 08:00.
    f.quiet(true);
    const short = await f.keep({ timing: 'short_wait', wait_ms: 10 * 60_000, deadline_at: at('08:00') });
    await f.notify.pass();
    expect(f.automation.notifyItem(short.hold_run_id)).toMatchObject({ state: 'waiting', timing: 'short_wait', ask_id: null });
    f.quiet(false);
    f.setClock(at('07:00')); await f.notify.pass();
    expect(f.automation.notifyItem(short.hold_run_id)).toMatchObject({ state: 'waiting', timing: 'short_wait', due_at: at('07:10') });
    expect(f.done).toEqual([{ what: 'ask', checkpoint_id: 'cp-1' }]);
  });
});

describe('D-410 slice 10, part 3, step 3d — the app\'s notice of each call a message carries opens its case\'s Chat; '
  + 'nothing links beyond the app (§17.1; D-336)', () => {
  it('in the app each notice opens its call\'s Chat by the app\'s own address; the messenger\'s copy links nothing, '
    + 'the message naming the case; a call held in no Chat opens none', async () => {
    const f = fixture();
    const inChat = await f.keep({ name: 'Ana asks about Saturday', chat: 'chat-ana' });
    const noChat = await f.keep();
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [envelope] = f.toMessenger();
    expect(envelope!.asks.map((ask) => [ask.ask_id, ask.message.link_url])).toEqual([
      [f.noticeOf(inChat), undefined], [f.noticeOf(noChat), undefined]]);
    expect(envelope!.lead!.text).toMatch(/\n1\. Reply cp-1 · Ana asks about Saturday\n2\. Reply cp-2\n/u);
    // The app's notice of each: its own address of that Chat.
    const inApp = f.appEvents.flatMap((event) => event.kind === 'notification.ask' && event.reminder === true
      ? [[event.ask_id, event.message.link_url]] : []);
    expect(inApp).toEqual([[f.noticeOf(inChat), '#chat/session/chat-ana'], [f.noticeOf(noChat), undefined]]);
  });
});

describe('D-410 slice 10, part 4 — each message as an automation\'s settings read it (§4.1)', () => {
  /** What the gate asks of each message is both: on, and reaching the owner beyond the app. */
  const gateAgrees = async (f: ReturnType<typeof fixture>): Promise<void> => {
    const day = await f.scheduled.dayMessageState('your_day'); const close = await f.scheduled.dayMessageState('close_the_day');
    expect(day.on && day.reaches).toBe(await f.scheduled.dayMessageReaches());
    expect(close.on && close.reaches).toBe(await f.scheduled.closeDayMessageReaches());
  };

  it('"Your day": off and reaching nothing until the streams take over; turned on as the app turns it on; reaching the '
    + 'owner beyond the app, on or off, by its channels; and its parts that are on', async () => {
    const f = fixture();
    expect(await f.scheduled.dayMessageState('your_day'))
      .toEqual({ on: false, reaches: false, time: '07:30', brings: ['agenda', 'coming_up'] });
    await gateAgrees(f);
    // The streams carry over what the Agenda had; turned off, it still reaches the owner by its channels.
    f.scheduled.takeOverStreams();
    await f.change({ action: 'stream.update', stream: 'daily', settings: {
      enabled: false, time: '07:30', agenda: true, coming_up: true, due_today: false, reminders: false, suggestions: false,
    } });
    expect(await f.scheduled.dayMessageState('your_day'))
      .toEqual({ on: false, reaches: true, time: '07:30', brings: ['agenda', 'coming_up'] });
    await gateAgrees(f);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: true } });
    expect(await f.scheduled.dayMessageState('your_day')).toMatchObject({ on: true, reaches: true });
    await gateAgrees(f);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { channels: ['in_app'] } });
    expect(await f.scheduled.dayMessageState('your_day')).toMatchObject({ on: true, reaches: false });
    await gateAgrees(f);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { channels: ['telegram'], enabled: false, time: '06:45' } });
    expect(await f.scheduled.dayMessageState('your_day')).toMatchObject({ on: false, reaches: true, time: '06:45' });
    await gateAgrees(f);
    // Its parts, as it sends them: AI suggestions only with the Agenda.
    await f.change({ action: 'stream.update', stream: 'daily', settings: {
      agenda: false, coming_up: false, due_today: true, reminders: true, suggestions: true,
    } });
    expect((await f.scheduled.dayMessageState('your_day')).brings).toEqual(['due_today', 'reminders']);
    await f.change({ action: 'stream.update', stream: 'daily', settings: { agenda: true } });
    expect((await f.scheduled.dayMessageState('your_day')).brings).toEqual(['agenda', 'due_today', 'reminders', 'suggestions']);
  });

  it('Close the day: off until turned on as the app turns it on; reaching the owner by every channel set up, then by the '
    + 'daily stream\'s once the streams took over; bringing nothing more', async () => {
    const f = fixture();
    expect(await f.scheduled.dayMessageState('close_the_day')).toEqual({ on: false, reaches: true, time: '21:00', brings: [] });
    await gateAgrees(f);
    await f.change({ action: 'close_day.update', settings: { enabled: true } });
    expect(await f.scheduled.dayMessageState('close_the_day')).toEqual({ on: true, reaches: true, time: '21:00', brings: [] });
    await gateAgrees(f);
    await f.stream({ channels: ['in_app'] });
    expect(await f.scheduled.dayMessageState('close_the_day')).toMatchObject({ on: true, reaches: false });
    await gateAgrees(f);
    f.scheduled.setCloseDay({ enabled: false, time: '22:15' });
    expect(await f.scheduled.dayMessageState('close_the_day')).toEqual({ on: false, reaches: false, time: '22:15', brings: [] });
    await gateAgrees(f);
  });
});

const NONE = { on_its_own: {}, resolved: 0, resolved_unconfirmed: 0, escalated: 0, leads: 0,
  no_answer: 0, follow_up_unsent: 0, errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
  repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, refused: 0, nothing_to_answer: 0 };
const FRONT_DESK: AiAutomationDigestEntry = { name: 'Front desk', counts: { ...NONE, on_its_own: { 4: 3 }, resolved: 2 } };
/** What each automation did, as the AI automation reads it for the message; each read it was asked for, kept. */
const digestOf = (f: ReturnType<typeof fixture>, entries: readonly AiAutomationDigestEntry[] = [FRONT_DESK]) => {
  const reads: Array<[string, number]> = [];
  f.scheduled.bindAutomationDigest({ read: (span, at) => { reads.push([span, at]); return entries; }, any: () => true });
  return reads;
};

describe('D-410 slice 10 — the digest, in "Your day" or "Your week" (§8, §11 Q3)', () => {
  const SAID = 'Your AI automations, the last 24 hours\nFront desk: On its own, it sent outside 3 times. 2 cases resolved.';
  /** "Your day" at 07:30 with no Agenda (its day has one), and no reminder to list: only what else is said in it. */
  const day = (f: ReturnType<typeof fixture>) => f.stream({ agenda: false });
  /** "Your week", Mondays at 07:00, listing its week, likewise. */
  const week = (f: ReturnType<typeof fixture>) => f.change({ action: 'stream.update', stream: 'weekly', settings: {
    enabled: true, time: '07:00', weekday: 1, day: 'today', agenda: false, coming_up: false } });

  it('daily by default: "Your day" says what each automation did in the 24 hours before it, a message of its own when '
    + 'nothing else is in it', async () => {
    const f = fixture();
    const reads = digestOf(f);
    await day(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified.map(message => [message.title, message.text])).toEqual([['Your day · Mon 19 Oct', SAID]]);
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads.map(read => JSON.stringify(read)))).toEqual(new Set([JSON.stringify(['day', at('07:30')])]));
  });

  it('after what waits to go, in the message\'s one delivery', async () => {
    const f = fixture();
    digestOf(f);
    await f.keep();
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.toMessenger()[0]!.lead!.text)
      .toMatch(/\n\nWaiting to go\n1\. Reply cp-1\nIt goes at 08:30 unless you stop it\.\n\nYour AI automations, the last 24 hours\nFront desk: /u);
  });

  it('weekly: "Your week" says what each did in the 7 days before it, and "Your day" says nothing of it', async () => {
    const f = fixture();
    const reads = digestOf(f);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'weekly');
    await day(f);
    await week(f);
    f.setClock(at('07:00')); await f.scheduled.tick();
    expect(f.notified.map(message => [message.title, message.text])).toEqual([['Your week · Mon 19 Oct to Sun 25 Oct',
      'Your AI automations, the last 7 days\nFront desk: On its own, it sent outside 3 times. 2 cases resolved.']]);
    expect(new Set(reads.map(read => JSON.stringify(read)))).toEqual(new Set([JSON.stringify(['week', at('07:00')])]));
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(1);
  });

  it('off: neither says it, and nothing is read for it', async () => {
    const f = fixture();
    const reads = digestOf(f);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'off');
    await day(f);
    await week(f);
    f.setClock(at('07:00')); await f.scheduled.tick();
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('a kept value that is none of its choices is read as daily', async () => {
    const f = fixture();
    digestOf(f);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'digest');
    await day(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified.map(message => message.text)).toEqual([SAID]);
  });

  it('nothing to say, nothing said: a "Your day" with nothing else in it does not go', async () => {
    const f = fixture();
    const reads = digestOf(f, [{ name: 'Front desk', counts: NONE }]);
    await day(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(reads.length).toBeGreaterThan(0);
    expect(f.notified).toEqual([]);
  });

  it('one it could not read goes without it: the rest of the message goes', async () => {
    const f = fixture();
    f.scheduled.bindAutomationDigest({ read: () => { throw new Error('locked'); }, any: () => true });
    await f.keep();
    await f.stream();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(warn).toHaveBeenCalledWith('[situations] What your AI automations did could not be read for the daily stream', expect.any(Error));
    warn.mockRestore();
    const text = f.toMessenger()[0]!.lead!.text;
    expect(text).toContain('Waiting to go');
    expect(text).not.toContain('Your AI automations');
  });

  it('its preview says it as the message would, at its next time, sending nothing', async () => {
    const f = fixture();
    const reads = digestOf(f);
    await day(f);
    expect((await f.scheduled.streamPreview('daily')).text).toBe(SAID);
    expect(reads).toEqual([['day', at('07:30')]]);
    expect(f.notified).toEqual([]);
  });

  it('"Your day" says it brings it while it goes daily, and only on a server whose AI automations compose', async () => {
    const f = fixture();
    await f.stream();
    expect((await f.scheduled.dayMessageState('your_day')).brings).not.toContain('automations');
    digestOf(f);
    expect((await f.scheduled.dayMessageState('your_day')).brings).toEqual(['agenda', 'reminders', 'automations']);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'weekly');
    expect((await f.scheduled.dayMessageState('your_day')).brings).toEqual(['agenda', 'reminders']);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'off');
    expect((await f.scheduled.dayMessageState('your_day')).brings).toEqual(['agenda', 'reminders']);
    expect((await f.scheduled.dayMessageState('close_the_day')).brings).toEqual([]);
  });
});

describe('D-410 slice 10 — the digest in a message of its own, while its stream is off (§8, §17.1)', () => {
  const OWN = 'Front desk: On its own, it sent outside 3 times. 2 cases resolved.';
  /** "Your day" off, at 07:30, to the owner's messenger; "Your week" off. */
  const off = async (f: ReturnType<typeof fixture>) => {
    f.scheduled.takeOverStreams();
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false, time: '07:30', channels: ['telegram'] } });
    await f.change({ action: 'stream.update', stream: 'weekly', settings: { enabled: false } });
  };
  const sent = (f: ReturnType<typeof fixture>) => f.notified.map(message => [message.title, message.text, message.channels, message.ui_link_url]);
  const stateOf = (f: ReturnType<typeof fixture>, id: string) =>
    (f.db.prepare('SELECT state FROM scheduled_situation_runs WHERE id=?').get(id) as { state: string } | undefined)?.state;

  it('daily, with "Your day" off: at its time, a message of its own to that stream\'s channels, opening the automations; '
    + 'once a day', async () => {
    const f = fixture();
    const reads = digestOf(f);
    await off(f);
    f.setClock(at('07:29')); await f.scheduled.tick();
    expect(f.notified).toEqual([]);
    expect(reads).toEqual([]);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(sent(f)).toEqual([['Your AI automations, the last 24 hours', OWN, ['telegram'], '#automation/dishes']]);
    expect(reads).toEqual([['day', at('07:30')]]);
    f.setClock(at('18:00')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(1);
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(2);
    expect(reads.at(-1)).toEqual(['day', at('07:30', '2026-10-20')]);
    // Its runs are its own: the old Coming up message's receipts do not take them.
    expect(f.scheduled.status().last_run).toBeNull();
  });

  it('weekly, with "Your week" off: on its weekday at its time, once that week', async () => {
    const f = fixture();
    const reads = digestOf(f);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'weekly');
    await off(f);
    await f.change({ action: 'stream.update', stream: 'weekly', settings: { enabled: false, time: '07:00', weekday: 1 } });
    f.setClock(at('07:00')); await f.scheduled.tick();
    expect(sent(f)).toEqual([['Your AI automations, the last 7 days', OWN, undefined, '#automation/dishes']]);
    f.setClock(at('07:30')); await f.scheduled.tick();
    f.setClock(at('07:00', '2026-10-20')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(1);
    f.setClock(at('07:00', '2026-10-26')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(2);
    expect(reads).toEqual([['week', at('07:00')], ['week', at('07:00', '2026-10-26')]]);
  });

  it('nothing to say, none that day: what an automation does after it waits for the next', async () => {
    const f = fixture();
    let entries: readonly AiAutomationDigestEntry[] = [{ name: 'Front desk', counts: NONE }];
    const reads: number[] = [];
    f.scheduled.bindAutomationDigest({ read: (_span, read) => { reads.push(read); return entries; }, any: () => true });
    await off(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(reads).toEqual([at('07:30')]);
    entries = [FRONT_DESK];
    f.setClock(at('12:00')); await f.scheduled.tick();
    expect(f.notified).toEqual([]);
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(1);
  });

  it('off, or no AI automation: nothing is read, sent or kept', async () => {
    for (const [choice, any] of [['off', true], ['daily', false]] as const) {
      const f = fixture();
      const reads: number[] = [];
      f.scheduled.bindAutomationDigest({ read: (_span, read) => { reads.push(read); return [FRONT_DESK]; }, any: () => any });
      f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, choice);
      await off(f);
      f.setClock(at('07:30')); await f.scheduled.tick();
      expect(reads).toEqual([]);
      expect(f.notified).toEqual([]);
      expect(f.db.prepare('SELECT count(*) AS n FROM scheduled_situation_runs').get()).toEqual({ n: 0 });
    }
  });

  it('"Your day" turned off after it carried the digest: no second one that day, its own from the next', async () => {
    const f = fixture();
    digestOf(f);
    await f.stream({ agenda: false });
    f.setClock(at('07:30')); await f.scheduled.tick();
    f.setClock(at('10:00'));
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false } });
    f.setClock(at('10:01')); await f.scheduled.tick();
    expect(f.notified.map(message => message.title)).toEqual(['Your day · Mon 19 Oct']);
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.notified.map(message => message.title)).toEqual(['Your day · Mon 19 Oct', 'Your AI automations, the last 24 hours']);
  });

  it('moved to a stream after its time: it starts with the next one', async () => {
    const f = fixture();
    digestOf(f);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'off');
    await off(f);
    f.setClock(at('10:00'));
    await f.change({ action: 'stream.update', stream: 'daily', settings: {}, automations: true });
    f.setClock(at('10:01')); await f.scheduled.tick();
    expect(f.notified).toEqual([]);
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(f.notified.map(message => message.title)).toEqual(['Your AI automations, the last 24 hours']);
  });

  it('quiet hours hold it, and it goes once they end, that day', async () => {
    const f = fixture();
    const reads = digestOf(f);
    await off(f);
    f.quietForMessages(true);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(reads).toEqual([]);
    expect(f.notified).toEqual([]);
    f.quietForMessages(false);
    f.setClock(at('08:00')); await f.scheduled.tick();
    expect(reads).toEqual([['day', at('08:00')]]);
    expect(f.notified).toHaveLength(1);
  });

  it('one whose delivery could not be confirmed is not sent late on another day: it reads uncertain', async () => {
    const f = fixture();
    digestOf(f);
    await off(f);
    f.send.mockRejectedValueOnce(new Error('offline'));
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(stateOf(f, 'ai_automation_digest:2026-10-19')).toBe('sending');
    f.setClock(at('07:30', '2026-10-20')); await f.scheduled.tick();
    expect(stateOf(f, 'ai_automation_digest:2026-10-19')).toBe('uncertain');
    expect(stateOf(f, 'ai_automation_digest:2026-10-20')).toBe('sent');
    expect(f.notified).toHaveLength(1);
  });

  it('one it could not read sends nothing, and the log says for which message', async () => {
    const f = fixture();
    f.scheduled.bindAutomationDigest({ read: () => { throw new Error('locked'); }, any: () => true });
    await off(f);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(warn).toHaveBeenCalledWith('[situations] What your AI automations did could not be read for its own daily message', expect.any(Error));
    warn.mockRestore();
    expect(f.notified).toEqual([]);
  });

  it('whether there is an automation cannot be read: nothing is sent, and Today does not offer it', async () => {
    const f = fixture();
    f.scheduled.bindAutomationDigest({ read: () => [FRONT_DESK], any: () => { throw new Error('locked'); } });
    await off(f);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified).toEqual([]);
    expect(f.scheduled.agendaStatus().streams).not.toHaveProperty('ai_automation_digest');
    expect(warn).toHaveBeenCalledWith('[situations] Whether you have an AI automation could not be read', expect.any(Error));
    warn.mockRestore();
  });
});

describe('D-410 slice 10 — where the digest goes, from Today (§8, §11 Q3, §17.1)', () => {
  const choice = (f: ReturnType<typeof fixture>) => f.scheduled.agendaStatus().streams?.ai_automation_digest;
  const ready = async (f: ReturnType<typeof fixture>) => {
    f.scheduled.takeOverStreams();
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false } });
  };

  it('the streams\' status names it only while the owner has an AI automation', async () => {
    const f = fixture();
    await ready(f);
    expect(f.scheduled.agendaStatus().streams).not.toHaveProperty('ai_automation_digest');
    let any = false;
    f.scheduled.bindAutomationDigest({ read: () => [FRONT_DESK], any: () => any });
    expect(f.scheduled.agendaStatus().streams).not.toHaveProperty('ai_automation_digest');
    any = true;
    expect(choice(f)).toBe('daily');
  });

  it('a stream\'s Save moves it there, turns it off from there, and leaves it with the other stream; one that does not say '
    + 'leaves it', async () => {
    const f = fixture();
    digestOf(f);
    await ready(f);
    await f.change({ action: 'stream.update', stream: 'weekly', settings: {}, automations: true });
    expect(choice(f)).toBe('weekly');
    await f.change({ action: 'stream.update', stream: 'daily', settings: {}, automations: false });
    expect(choice(f)).toBe('weekly');
    await f.change({ action: 'stream.update', stream: 'weekly', settings: {}, automations: false });
    expect(choice(f)).toBe('off');
    await f.change({ action: 'stream.update', stream: 'daily', settings: { time: '08:00' }, automations: true });
    expect(choice(f)).toBe('daily');
    expect(f.scheduled.streamSettings('daily').time).toBe('08:00');
    await f.change({ action: 'stream.update', stream: 'daily', settings: { time: '09:00' } });
    expect(choice(f)).toBe('daily');
    expect(f.store.readSetting(AI_AUTOMATION_DIGEST_SETTING, null)).toBe('daily');
  });

  it('a Save refused changes neither; on a server with no AI automations, saying it is refused', async () => {
    const f = fixture();
    digestOf(f);
    await ready(f);
    const weekly = f.scheduled.streamSettings('weekly').time;
    await expect(f.change({ action: 'stream.update', stream: 'weekly', settings: { reminders: true }, automations: true }))
      .rejects.toThrow('Reminders go with the daily stream');
    await expect(f.change({ action: 'stream.update', stream: 'weekly', settings: { time: '06:00' }, automations: 'yes' }))
      .rejects.toThrow('Say whether it holds what your AI automations did');
    expect(choice(f)).toBe('daily');
    expect(f.scheduled.streamSettings('weekly').time).toBe(weekly);
    const g = fixture();
    await ready(g);
    const daily = g.scheduled.streamSettings('daily').time;
    await expect(g.change({ action: 'stream.update', stream: 'daily', settings: { time: '06:00' }, automations: true }))
      .rejects.toThrow('This server has no AI automations');
    expect(g.scheduled.streamSettings('daily').time).toBe(daily);
    expect(g.store.readSetting(AI_AUTOMATION_DIGEST_SETTING, null)).toBeNull();
  });

  it('the preview counts the automations with a line, and the calls waiting to go', async () => {
    const f = fixture();
    digestOf(f, [FRONT_DESK, { name: 'Sales desk', counts: { ...NONE, leads: 1 } }, { name: 'Quiet one', counts: NONE }]);
    await f.keep();
    await f.stream({ agenda: false });
    expect((await f.scheduled.streamPreview('daily')).counts).toMatchObject({ waiting: 1, automations: 2 });
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'weekly');
    expect((await f.scheduled.streamPreview('daily')).counts).toMatchObject({ waiting: 1, automations: 0 });
  });
});

describe('D-410 slice 10, the digest\'s third step, its second part — under what the automations did, how many of the '
  + 'owner\'s own settings stand apart from Recued\'s proposals (§8; §3.4, 9; §3.8)', () => {
  const LINES = 'Your AI automations, the last 24 hours\nFront desk: On its own, it sent outside 3 times. 2 cases resolved.';
  const SETTINGS = 'You have set one action below Recued\'s proposal and turned off one of Recued\'s checks.';
  const SOME: OwnerSettingsCount = { ranked_below: 1, lifted: 0, checks_off: 1, checks_in_place: 0, checks_added: 0 };
  /** The digest as the AI automation lends it, with the owner's settings as the server counts them; each count kept. */
  const lent = (f: ReturnType<typeof fixture>, settings: () => OwnerSettingsCount,
    entries: readonly AiAutomationDigestEntry[] = [FRONT_DESK]) => {
    const counted: number[] = [];
    f.scheduled.bindAutomationDigest({ read: () => entries, any: () => true,
      settings: () => { counted.push(1); return settings(); } });
    return counted;
  };

  it('"Your day" says it under the automations\' lines, as its preview does, whose count is still the automations\'',
    async () => {
      const f = fixture();
      lent(f, () => SOME, [FRONT_DESK, { name: 'Sales desk', counts: { ...NONE, leads: 1 } }]);
      await f.stream({ agenda: false });
      const preview = await f.scheduled.streamPreview('daily');
      expect(preview.text).toBe(`${LINES}\nSales desk: 1 new lead.\n${SETTINGS}`);
      expect(preview.counts).toMatchObject({ automations: 2 });
      f.setClock(at('07:30')); await f.scheduled.tick();
      expect(f.notified.map(message => message.text)).toEqual([preview.text]);
    });

  it('nothing when every one is as Recued proposes, and nothing without an automation\'s line, whose section it is under',
    async () => {
      const f = fixture();
      lent(f, () => ({ ...SOME, ranked_below: 0, checks_off: 0 }));
      await f.stream({ agenda: false });
      expect((await f.scheduled.streamPreview('daily')).text).toBe(LINES);
      lent(f, () => SOME, [{ name: 'Front desk', counts: NONE }]);
      f.setClock(at('07:30')); await f.scheduled.tick();
      expect(f.notified).toEqual([]);
    });

  it('a count that cannot be read says so, never as none, and costs neither the automations\' lines nor the message; the '
    + 'log says why', async () => {
    const f = fixture();
    const counted = lent(f, () => { throw new Error('the catalog is being reloaded'); });
    await f.stream({ agenda: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(warn).toHaveBeenCalledWith('[situations] The settings you set apart from Recued\'s proposals could not be counted',
      expect.any(Error));
    warn.mockRestore();
    expect(counted.length).toBeGreaterThan(0);
    expect(f.notified.map(message => message.text)).toEqual([`${LINES}\n${OWNER_SETTINGS_WORDS.unreadable}`]);
  });

  it('in a message of its own, while its stream is off, under the automations\' lines too', async () => {
    const f = fixture();
    lent(f, () => SOME);
    f.scheduled.takeOverStreams();
    await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false, time: '07:30', channels: ['telegram'] } });
    await f.change({ action: 'stream.update', stream: 'weekly', settings: { enabled: false } });
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified.map(message => [message.title, message.text])).toEqual([['Your AI automations, the last 24 hours',
      `Front desk: On its own, it sent outside 3 times. 2 cases resolved.\n${SETTINGS}`]]);
  });
});

describe('D-410 slice 10, the digest\'s third step, its third part — its sentences link to the log, filtered to what they '
  + 'count (§8, §17.1)', () => {
  const DESK: AiAutomationDigestEntry = { automation_id: 'dsh_desk', name: 'Front desk',
    counts: { ...NONE, on_its_own: { 4: 3 }, resolved: 2, refused: 1 } };
  /** A contact's birthday today, whose name the Agenda links to the contact (D-338 §11). */
  const BIRTHDAY: SituationFact = { ...RUN, ref: { collection: 'contact', id: 'ilsa', field: 'birthday' }, kind: 'birthday',
    title: 'Ilsa Varga · birthday', people: ['ilsa'], when: { from: at('00:00'), to: at('00:00', '2026-10-20') }, when_day: '2026-10-19',
    act_by: at('00:00'), valid_until: at('00:00', '2026-10-20'), evidence: [{ collection: 'contact', id: 'ilsa', field: 'birthday' }] };
  const ILSA = { text: 'Ilsa Varga', ref: { collection: 'contact', id: 'ilsa' } };
  const linkOf = (automation_id: string, kind: 'on_its_own' | 'refused', span: 'day' | 'week', when: number) =>
    ({ collection: 'ai_automation_log', id: `${automation_id}.${kind}.${span}.${String(when)}` });
  /** Each link found in the text after the one before it, as the app finds them; -1 for one it would not find. */
  const foundIn = (text: string, mentions: ReadonlyArray<{ readonly text: string }>): number[] => {
    let from = 0;
    return mentions.map((mention) => {
      const found = text.indexOf(mention.text, from);
      if (found >= 0) from = found + mention.text.length;
      return found;
    });
  };
  /** `n` automations, each with both of its sentences that link, or one when `one`. */
  const many = (n: number, one = false): AiAutomationDigestEntry[] => Array.from({ length: n }, (_, i) => ({
    automation_id: `dsh_a${String(i)}`, name: `Desk ${String(i)}`, counts: { ...NONE, on_its_own: { 4: 1 }, refused: one ? 0 : 1 } }));

  it('"Your day" links them after the Agenda\'s names, as its text says them, each to what its automation\'s log counted '
    + 'in the 24 hours before it went; Today\'s "What it sent" keeps them', async () => {
    const f = fixture();
    f.setFacts([RUN, BIRTHDAY]);
    digestOf(f, [DESK, { name: 'No dish', counts: { ...NONE, on_its_own: { 4: 1 } } },
      { automation_id: 'dsh_sales', name: 'Sales desk', counts: 'unreadable' }]);
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    const [message] = f.notified;
    expect(message!.text).toContain('Birthday: Ilsa Varga');
    expect(message!.mentions).toEqual([ILSA,
      { text: 'On its own, it sent outside 3 times', ref: linkOf('dsh_desk', 'on_its_own', 'day', at('07:30')) },
      { text: 'It refused 1 call its grid does not allow', ref: linkOf('dsh_desk', 'refused', 'day', at('07:30')) }]);
    expect(foundIn(message!.text!, message!.mentions!).every((found) => found >= 0)).toBe(true);
    expect(f.scheduled.agendaStatus().streams?.daily.last_sent?.mentions).toEqual(message!.mentions);
  });

  it('its links count from the moment its lines were read, though the clock moves on while it reads', async () => {
    const f = fixture();
    const reads: number[] = [];
    f.scheduled.bindAutomationDigest({ read: (_span, when) => { reads.push(when); f.setClock(when + 5_000); return [DESK]; }, any: () => true });
    await f.stream({ agenda: false });
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified).toHaveLength(1);
    const ats = f.notified[0]!.mentions!.map((mention) => mention.ref.id.split('.').at(-1));
    expect(ats).toHaveLength(2);
    for (const when of ats) expect(reads.map(String)).toContain(when);
  });

  it('"Your week" links them to what each counted in the 7 days before it', async () => {
    const f = fixture();
    digestOf(f, [DESK]);
    f.store.writeSetting(AI_AUTOMATION_DIGEST_SETTING, 'weekly');
    await f.stream({ agenda: false });
    await f.change({ action: 'stream.update', stream: 'weekly', settings: {
      enabled: true, time: '07:00', weekday: 1, day: 'today', agenda: false, coming_up: false } });
    f.setClock(at('07:00')); await f.scheduled.tick();
    expect(f.notified.map((message) => message.title)).toEqual(['Your week · Mon 19 Oct to Sun 25 Oct']);
    expect(f.notified.map((message) => message.mentions)).toEqual([[
      { text: 'On its own, it sent outside 3 times', ref: linkOf('dsh_desk', 'on_its_own', 'week', at('07:00')) },
      { text: 'It refused 1 call its grid does not allow', ref: linkOf('dsh_desk', 'refused', 'week', at('07:00')) }]]);
    expect(f.scheduled.agendaStatus().streams?.weekly.last_sent?.mentions).toEqual(f.notified[0]!.mentions);
  });

  it('a message holds 100 links at most, as the app shows them: the digest\'s go in whole or not at all, never costing the '
    + 'Agenda\'s', async () => {
    // 1 of the Agenda's and 99 of the digest's: all of them.
    const f = fixture();
    f.setFacts([RUN, BIRTHDAY]);
    digestOf(f, [...many(49), ...many(1, true).map((entry) => ({ ...entry, automation_id: 'dsh_last', name: 'Last' }))]);
    await f.stream();
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified[0]!.mentions).toHaveLength(100);
    expect(f.notified[0]!.mentions![0]).toEqual(ILSA);
    expect(foundIn(f.notified[0]!.text!, f.notified[0]!.mentions!).every((found) => found >= 0)).toBe(true);
    // 1 and 100: the Agenda's alone; the digest's lines still said.
    const g = fixture();
    g.setFacts([RUN, BIRTHDAY]);
    digestOf(g, many(50));
    await g.stream();
    g.setClock(at('07:30')); await g.scheduled.tick();
    expect(g.notified[0]!.mentions).toEqual([ILSA]);
    expect(g.notified[0]!.text).toContain('Desk 49: On its own, it sent outside once. It refused 1 call its grid does not allow.');
  });

  it('in a message of its own, while its stream is off: its links, and none past 100', async () => {
    const off = async (f: ReturnType<typeof fixture>) => {
      f.scheduled.takeOverStreams();
      await f.change({ action: 'stream.update', stream: 'daily', settings: { enabled: false, time: '07:30', channels: ['telegram'] } });
      await f.change({ action: 'stream.update', stream: 'weekly', settings: { enabled: false } });
    };
    const f = fixture();
    digestOf(f, [DESK]);
    await off(f);
    f.setClock(at('07:30')); await f.scheduled.tick();
    expect(f.notified.map((message) => [message.title, message.mentions])).toEqual([['Your AI automations, the last 24 hours', [
      { text: 'On its own, it sent outside 3 times', ref: linkOf('dsh_desk', 'on_its_own', 'day', at('07:30')) },
      { text: 'It refused 1 call its grid does not allow', ref: linkOf('dsh_desk', 'refused', 'day', at('07:30')) }]]]);
    const text = f.notified[0]!.text!;
    expect(foundIn(text, f.notified[0]!.mentions!)).toEqual([text.indexOf('On its own'), text.indexOf('It refused')]);
    // Exactly 100 go; 101 do not, though the message does.
    const g = fixture();
    digestOf(g, many(50));
    await off(g);
    g.setClock(at('07:30')); await g.scheduled.tick();
    expect(g.notified[0]!.mentions).toHaveLength(100);
    const h = fixture();
    digestOf(h, [...many(50), { automation_id: 'dsh_more', name: 'More', counts: { ...NONE, refused: 1 } }]);
    await off(h);
    h.setClock(at('07:30')); await h.scheduled.tick();
    expect(h.notified).toHaveLength(1);
    expect(h.notified[0]!.mentions).toBeUndefined();
  });
});
