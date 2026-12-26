/** 2026-12-25 — a birthday from the owner's contacts is said once a day: by its own reminder ("Mia Reyes’s birthday is
 *  today."), which is never skipped, and not again by "Due today" in "Your day", which left every other reminder to its own
 *  message and this one not. In "Your day" with the day's reminders in it, the Agenda leaves out what a reminder there says
 *  (D-407 Q9, the owner's ruling). With no reminder of its own, "Your day" says it.
 *
 *  Through the real contacts, occasion clocks, reminder service, notification block, situation sources, query and scheduler.
 *  The messenger records what it was handed. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanonicalEvent, OccasionInput } from '@recued/contracts';
import { createAskDeliveryStore, createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type AskDeliveryEnvelope, type AskDeliveryRecord, type Channel, type NotificationSettings, type PendingAsk } from '@recued/notification';

import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import type { NotificationSendArgs } from '../notification-handler.js';
import { createSituationAccess } from '../situations/access.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createAssetReminderService, type AssetReminderService } from '../situations/asset-reminder-service.js';
import { declaredOccasions } from '../situations/declared-occasions.js';
import { createOccasionClockService } from '../situations/occasion-clock-service.js';
import { createSituationQuery } from '../situations/query.js';
import { createScheduledSituations } from '../situations/scheduled-situations.js';
import { buildSituationSources } from '../situations/sources.js';
import { createContactStore } from '../storage/contact-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
const at = (time: string, day = '2027-01-02') => Date.parse(`${day}T${time}:00Z`);

/** A Saturday morning. `daily` is what "Your day" holds, at 08:00; a new server's is Due today alone. */
const saturday = (daily: Record<string, boolean>) => {
  let clock = at('07:00');
  const now = () => clock; const zone = { timeZone: () => 'UTC', now };
  const db = new Database(':memory:'); ensureWorkEntitySchema(db); const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const contacts = createContactStore(db); const table = createCalendarTable({ db, slug: 'personal' }); const calendars = () => [{ slug: 'personal', table }];
  const history = createProactiveHistoryStore(db, createProactiveProposalStore(db)); const store = createSituationStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now });
  let sender: AssetReminderService | undefined; let holds = (): boolean => false;
  const withdraw = (id: string) => sender?.withdraw(id);
  const occasionClocks = createOccasionClockService({ db, work, dispatchers, ...zone, excludedPerson: () => false, isVaultUnlocked: () => true, withdraw,
    declared: () => declaredOccasions({ contacts, calendars, ...zone }) });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, ...zone, withdraw: async id => withdraw(id) });
  sender = createAssetReminderService({ db, work, dispatchers, occurrences, additionalSubjects: occasionClocks, ...zone, isQuiet: () => false,
    isVaultUnlocked: () => true, log: vi.fn(), heldForStream: () => holds() });
  const messages: string[] = [];
  const messenger: Channel = { name: 'telegram', capability: 'inline', owns_llm_egress: false, deliverNotify: async () => {}, deliverAsk: async () => {},
    closeAsk: async () => {}, withdrawAskDelivery: async () => true, restoreAskDelivery: async () => {},
    deliverAskDelivery: async (envelope: AskDeliveryEnvelope) => {
      messages.push(envelope.lead ? `${envelope.lead.title}\n${envelope.lead.text}` : envelope.asks.map(ask => ask.message.text).join('\n'));
      return { outcome: 'delivered', provider_message_id: `m-${messages.length}` }; } };
  const block = createNotificationBlock({ askStore: createAskStore(createSQLiteCollection<PendingAsk>(db, 'asks')),
    deliveryStore: createAskDeliveryStore(createSQLiteCollection<AskDeliveryRecord>(db, 'deliveries')),
    settingsStore: createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(db, 'settings')),
    channels: [createUiChannel({ busSink: () => {} }), messenger], now, isVaultUnlocked: () => true,
    resolveReminderDestinations: async () => ({ destinations: [{ id: 'ui', channel: 'ui' }, { id: 'owner', channel: 'telegram',
      connection_name: 'private', connection_enrolled_at: 1, recipient: 'owner', expected_sender: 'owner' }], issues: [] }) });
  sender.bind(block);
  const query = createSituationQuery({ now, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }),
    sources: buildSituationSources({ db, work, reminders: createReminderStore(db), contacts, calendars, ...zone }) });
  const scheduled = createScheduledSituations({ db, work, store, query, ...zone, isVaultUnlocked: () => true, isQuiet: () => false, calendars, reminders: sender,
    overview: async () => ({ proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }),
    send: async (message: NotificationSendArgs) => { if (!message.channels || message.channels.includes('telegram')) messages.push(`${message.title}\n${message.text}`);
      return { delivered_to: message.channels ?? ['in_app', 'telegram'] }; } });
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now, isVaultUnlocked: () => true }));
  holds = () => scheduled.holdsReminders();
  scheduled.takeOverStreams();
  scheduled.setStream('daily', { enabled: true, time: '08:00', day: 'today', agenda: false, coming_up: false, due_today: false, reminders: false, ...daily });
  scheduled.setStream('weekly', { enabled: false });
  cleanups.push(async () => { await sender?.stop(); await scheduled.stop(); db.close(); });
  /** What the owner's phone got between seven and nine. */
  const morning = async (): Promise<string[]> => {
    for (const minute of ['07:00', '08:00', '08:01', '09:00']) { clock = at(minute); await sender!.tick(); await scheduled.tick(); }
    return messages;
  };
  const task = (title: string) => work.writeTask({ title, due_at: at('00:00'), source_id: 'recued.task' }, clock);
  return { contacts, table, history, morning, task, now };
};
const mia = (f: ReturnType<typeof saturday>) => f.contacts.upsertManual({ email: 'mia@example.test', name: 'Mia Reyes', birthday: '--01-02' });
const IS_TODAY = 'Mia Reyes’s birthday is today.';

describe('a birthday from your contacts', () => {
  it('⛔ comes in one message, not in its reminder and again under "Due today"', async () => {
    const f = saturday({ due_today: true }); mia(f);
    expect(await f.morning()).toEqual([IS_TODAY]);
  });

  it('is left out of a "Due today" that has something of its own to say', async () => {
    const f = saturday({ due_today: true }); mia(f); f.task('Pick up the dry cleaning');
    expect(await f.morning()).toEqual([IS_TODAY, 'Your day · Sat 2 Jan\nDue today\nPick up the dry cleaning · Sat 2 Jan']);
  });

  it('⛔ whose reminder is switched off is said by "Due today"', async () => {
    const f = saturday({ due_today: true }); mia(f);
    const [birthday] = declaredOccasions({ contacts: f.contacts, calendars: () => [], timeZone: () => 'UTC', now: f.now });
    f.history.saveOccasion({ ...birthday!, source_pinned: true, muted: true } as OccasionInput, f.now());
    expect(await f.morning()).toEqual(['Your day · Sat 2 Jan\nDue today\nMia Reyes · birthday · Sat 2 Jan']);
  });

  it('⛔ is said once in "Your day" that carries the reminders: by its reminder, not by the Agenda too', async () => {
    const f = saturday({ agenda: true, reminders: true }); mia(f); f.task('Pick up the cake');
    expect(await f.morning()).toEqual([
      `Your day · Sat 2 Jan\nAgenda\nDue · Pick up the cake\n\nReminders\n1. Mia Reyes · birthday\n${IS_TODAY}`]);
  });

  it('stays in the Agenda, the whole day\'s list, beside a reminder that went on its own', async () => {
    const f = saturday({ agenda: true }); mia(f); f.task('Pick up the cake');
    expect(await f.morning()).toEqual([IS_TODAY, 'Your day · Sat 2 Jan\nAgenda\nBirthday: Mia Reyes\nDue · Pick up the cake']);
  });
});

describe('another yearly date', () => {
  const event = (summary: string): CanonicalEvent => ({ source_id: 'yearly', ical_uid: 'uid-yearly', calendar_id: 'primary', summary, start_at: at('00:00'),
    end_at: at('00:00', '2027-01-03'), timezone: 'UTC', is_all_day: true, status: 'confirmed', recurrence_rule: 'RRULE:FREQ=YEARLY', created_at: 0, updated_at: 0 });
  it('kept in the calendar is told by its reminder, not by "Due today" too', async () => {
    const f = saturday({ due_today: true }); f.table.upsert({ size_bytes: 0, event: event('Mum’s birthday') });
    expect(await f.morning()).toEqual(['Mum’s birthday is today.']);
  });
  it('of your own is said once in "Your day" that carries the reminders', async () => {
    const f = saturday({ agenda: true, reminders: true });
    f.history.saveOccasion({ title: 'The day we met', month_day: '01-02', people: [], muted: false, rules: [], sphere: 'personal' }, f.now());
    expect(await f.morning()).toEqual(['Your day · Sat 2 Jan\nReminders\n1. The day we met\nThe day we met is today.']);
  });
});
