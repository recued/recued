/** D-343 slice 4 (§3.1, §3.2; rulings 3, 5, 19, 20 and 21) — Close the day: an evening message
 *  beside the Agenda that lists the whole day, the pursuits the owner asked about in the evening,
 *  and one line that asks what they did; and Today's "Close the day", a conversation holding it.
 *
 *  Through the real scheduler, its gated read, the Yours service and its rpc handlers, the asset
 *  store a pursuit lives in, and the chat store the conversation is kept in. Only the calendar
 *  (two events) and the send are stand-ins. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { D165_CONTRACT_SCHEMA, PURSUIT_CLASS_ID, type Asset, type ExecutionSource, type SituationFact } from '@recued/contracts';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { situationSourceAccess } from '../situations/sources.js';
import type { WsClient } from '../ws-server.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { CLOSE_DAY_ASK, CLOSE_DAY_NOTHING_ON, createScheduledSituations } from '../situations/scheduled-situations.js';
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
import { APP_DAY_SESSION_ID, createNoticeConversationOpener } from '../chat-notices.js';
import { createEmailCloseDay } from '../email-close-day.js';
import { createChatTurnQueueStore } from '../storage/chat-turn-queue-store.js';
import type { NotificationSendArgs } from '../notification-handler.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createClosingRecords } from '../situations/closing-records.js';

// Monday 19 October 2026, 20:00 UTC (the server's zone is UTC).
const EVENING = Date.parse('2026-10-19T20:00:00Z');
const at = (time: string, day = '2026-10-19') => Date.parse(`${day}T${time}:00Z`);
const event = (id: string, title: string, from: number, to: number): SituationFact => ({ ref: { collection: 'calendar', id }, title,
  kind: 'calendar', basis: 'declared', when: { from, to }, act_by: from, valid_until: to, people: [], subjects: [], related: [],
  evidence: [{ collection: 'calendar', id }], updated_at: EVENING - 86_400_000, consequence: 'routine' });
const paired = { instance_id: 'wc_1', client_kind: 'webclient', user_id: 'owner', client_token_id: 'paired' } as unknown as WsClient;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

const fixture = (options: { events?: SituationFact[]; quiet?: (at: number) => boolean; quietEnd?: (minute: number) => number | null;
  opener?: boolean; deliveredTo?: string[] } = {}) => {
  let clock = EVENING;
  const db = new Database(':memory:'); ensureWorkEntitySchema(db); ensureChatSchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  // The morning's run is over by the evening; the dinner is still to come.
  const events = options.events ?? [event('work:run', 'Run 5 km', at('07:00'), at('07:45')), event('work:dinner', 'Dinner with Sam', at('21:30'), at('23:00'))];
  const query = createSituationQuery({ now: () => clock, sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }),
    sources: [{ id: 'calendar', collection: 'calendar', verb_op: 'core.work-entity.read', read: vi.fn(() => events) }] });
  const sent: NotificationSendArgs[] = [];
  const send = vi.fn(async (message: NotificationSendArgs) => { sent.push(message); return { delivered_to: options.deliveredTo ?? ['telegram'] }; });
  const store = createSituationStore(db);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => clock });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC', now: () => clock });
  const chat = createChatStore(db);
  const opener = createNoticeConversationOpener({ chatStore: chat, signature: { server_kind: 'recued', version: '1', instance_id: 'd343' }, now: () => clock });
  const yours = createYoursService({ db, work, dispatchers, occurrences, situations: store, now: () => clock, timeZone: () => 'UTC',
    isVaultUnlocked: () => true, ...(options.opener === false ? {} : { openNoticeConversation: opener }) });
  // As `compose-collection-context.ts` composes them: Today's overview is the Yours service's.
  const scheduled = createScheduledSituations({ db, work, store, query, timeZone: () => 'UTC', isVaultUnlocked: () => true,
    isQuiet: options.quiet ?? (() => false), ...(options.quietEnd ? { quietEnd: options.quietEnd } : {}), now: () => clock, send,
    overview: () => yours.overview(), ...(options.opener === false ? {} : { recordAppNotice: () => opener.record }) });
  scheduled.bindAccess(createSituationAccess({ contracts: createContractStore(db), query, now: () => clock, isVaultUnlocked: () => true }));
  yours.bindScheduled(scheduled);
  cleanups.push(async () => { await yours.stop(); await scheduled.stop(); db.close(); });
  const handlers = makeYoursHandlers(yours)!.handlers;
  const change = (input: unknown) => handlers['yours.change']!(input as never, paired) as Promise<import('@recued/contracts').YoursCommandResult>;
  const status = async () => (await handlers['yours.agenda']!(undefined, paired) as import('@recued/contracts').SituationAgendaStatus).close_day!;
  const pursuit = (name: string, settings: Record<string, unknown>, patch: Partial<Asset> = {}) => work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner' }, name, class_id: PURSUIT_CLASS_ID, settings, ...patch } as never, EVENING - 86_400_000);
  const closing = () => sent.filter(message => message.title?.startsWith('Close the day'));
  return { db, work, chat, yours, scheduled, handlers, change, status, pursuit, closing, sent, setClock: (value: number) => { clock = value; } };
};

describe('D-343 slice 4 — Close the day, beside the Agenda', () => {
  it('reports unresolved email handoffs through its owner RPC and retries or marks reviewed without repeating an admitted turn', async () => {
    const f = fixture(); const journal = createChatTurnQueueStore(f.db);
    f.db.exec(`CREATE TABLE email_close_day_replies(rfc_message_id TEXT PRIMARY KEY,session_id TEXT,created_at INTEGER NOT NULL);
      INSERT INTO email_close_day_replies VALUES('earlier-reply',NULL,1);`);
    let refuse = true;
    const opener = createNoticeConversationOpener({ chatStore: f.chat, signature: { server_kind: 'recued', version: '1', instance_id: 'd343' } });
    const emails = createEmailCloseDay({ db: f.db, openNoticeConversation: () => opener, readReply: async () => null,
      queue: () => ({ routing: () => undefined, submit: async (...args) => {
        if (refuse) throw new Error('injected admission refusal'); return journal.admit(...args);
      } }) });
    cleanups.push(() => emails.stop()); f.yours.bindEmailCloseDay(emails);
    const reply = { title: 'Your day · Mon 19 Oct', text: 'Did the run.', quoted: '', rfc_message_id: 'new-reply', source: { slug: 'alerts', record_id: 'alerts:1' } };
    expect(await emails(reply)).toBe('pending');
    const pending = (await f.status()).email_replies!;
    const current = pending.find(row => row.reason === 'retry')!;
    const earlier = pending.find(row => row.reason === 'unknown')!;
    expect(current).toMatchObject({ retry_available: true, session_id: expect.any(String) });
    await expect(f.handlers['yours.change']!({ action: 'close_day.retry_reply', id: current.id }, {} as WsClient)).rejects.toThrow('paired webclient');
    expect(f.db.prepare('SELECT count(*) AS n FROM chat_turn_queue').get()).toEqual({ n: 0 });
    refuse = false;
    expect(await f.change({ action: 'close_day.retry_reply', id: current.id })).toEqual({ message: 'Your reply has been handed to Chat.' });
    await f.change({ action: 'close_day.retry_reply', id: current.id });
    await f.change({ action: 'close_day.review_reply', id: earlier.id });
    expect((await f.status()).email_replies).toEqual([]);
    expect(f.db.prepare('SELECT count(*) AS n FROM chat_turn_queue').get()).toEqual({ n: 1 });
    expect(await emails(reply)).toBe('seen');
  });

  it('is off until the owner turns it on, at 21:00, and the Agenda names it', async () => {
    const f = fixture();
    expect(await f.status()).toMatchObject({ settings: { enabled: false, time: '21:00' }, last_run: null, last_sent: null, pending: 0, uncertain: 0 });
    expect((await f.status()).next_at).toBeUndefined();
    expect(await f.change({ action: 'close_day.update', settings: { enabled: true } })).toEqual({ message: 'Close the day saved.' });
    expect(await f.status()).toMatchObject({ settings: { enabled: true, time: '21:00' }, next_at: at('21:00'), time_zone: 'UTC' });
    await expect(f.change({ action: 'close_day.update', settings: { time: '9pm' } })).rejects.toThrow('Choose a valid time to close the day');
    await f.scheduled.tick();
    expect(f.closing()).toEqual([]);
  });

  it('lists the whole day, what is over included, the pursuits asked about in the evening, and asks', async () => {
    const f = fixture();
    f.pursuit('Learn Spanish', { evening: true });
    f.pursuit('Run a marathon', { evening: true, sensitive: true });
    f.pursuit('Read more', {});
    f.pursuit('Write a novel', { evening: true }, { status: 'retired' });
    expect(await f.change({ action: 'close_day.send_now' })).toEqual({ message: 'Sent. Reply to it with what you did.' });
    expect(f.closing()).toEqual([{ title: 'Close the day · Mon 19 Oct', ui_link_url: '#today',
      text: `07:00 Run 5 km\n21:30 Dinner with Sam\n\nPursuits: Learn Spanish and a pursuit in Yours\n\n${CLOSE_DAY_ASK}`,
      // In the app the name a pursuit is listed by opens it; a private one is not named, so not linked.
      mentions: [{ text: 'Learn Spanish', ref: { collection: 'asset', id: expect.any(String) } }] }]);
    // The Agenda at this hour leaves the run out: it is over, and a forward list drops what is.
    await f.change({ action: 'agenda.send_now' });
    expect(f.sent.find(message => message.title === 'Agenda · Mon 19 Oct')?.text).toBe('21:30 Dinner with Sam');
  });

  it('still asks on a day with nothing on (ruling 21)', async () => {
    const f = fixture({ events: [] });
    await f.change({ action: 'close_day.send_now' });
    expect(f.closing()).toEqual([{ title: 'Close the day · Mon 19 Oct', text: `${CLOSE_DAY_NOTHING_ON}\n\n${CLOSE_DAY_ASK}`, ui_link_url: '#today' }]);
  });

  it('goes once at its time, keyed by the day it closes, and is not caught up when turned on late', async () => {
    const f = fixture();
    f.setClock(at('22:00'));
    await f.change({ action: 'close_day.update', settings: { enabled: true } });
    await f.scheduled.tick();
    expect(f.closing()).toEqual([]);
    expect((await f.status()).next_at).toBe(at('21:00', '2026-10-20'));
    f.setClock(at('20:59', '2026-10-20')); await f.scheduled.tick();
    expect(f.closing()).toEqual([]);
    f.setClock(at('21:00', '2026-10-20')); await f.scheduled.tick(); await f.scheduled.tick();
    expect(f.closing().map(message => message.title)).toEqual(['Close the day · Tue 20 Oct']);
    expect(f.db.prepare("SELECT id, mode, state FROM scheduled_situation_runs WHERE mode LIKE 'close_day%'").all())
      .toEqual([{ id: 'close_day:2026-10-20', mode: 'close_day', state: 'sent' }]);
    expect(await f.status()).toMatchObject({ last_sent: { mode: 'close_day', text: expect.stringContaining(CLOSE_DAY_ASK) } });
  });

  it('carried past midnight by quiet hours, goes the next morning about the day before', async () => {
    // Quiet from 20:00 to 07:00: 21:00 falls inside, so it waits for 07:00.
    const quiet = (instant: number) => { const hour = new Date(instant).getUTCHours(); return hour >= 20 || hour < 7; };
    const f = fixture({ quiet, quietEnd: minute => (minute >= 20 * 60 || minute < 7 * 60 ? 7 * 60 : null) });
    f.setClock(at('12:00'));
    await f.change({ action: 'close_day.update', settings: { enabled: true } });
    f.setClock(at('21:00')); await f.scheduled.tick();
    expect(f.closing()).toEqual([]);
    f.setClock(at('07:00', '2026-10-20')); await f.scheduled.tick();
    expect(f.closing().map(message => message.title)).toEqual(['Close the day · Mon 19 Oct']);
    expect(f.db.prepare("SELECT id FROM scheduled_situation_runs WHERE mode='close_day'").all()).toEqual([{ id: 'close_day:2026-10-19' }]);
  });

  it('keeps its own receipts: the Agenda and Coming up neither show its runs nor spend its sends', async () => {
    const f = fixture();
    await f.change({ action: 'close_day.send_now' });
    const agenda = await f.handlers['yours.agenda']!(undefined, paired) as import('@recued/contracts').SituationAgendaStatus;
    expect(agenda.last_run).toBeNull();
    expect((await f.handlers['yours.delivery']!(undefined, paired) as import('@recued/contracts').SituationDeliveryStatus).last_run).toBeNull();
    expect(agenda.close_day).toMatchObject({ last_run: { mode: 'close_day_manual', state: 'sent' } });
    // Two scheduled evening sends a day at most, counted apart from the Digest's two and the Agenda's.
    f.db.prepare(`INSERT INTO scheduled_situation_attempts(run_id,day,at,mode,outcome) VALUES('w','2026-10-19',?,'overview','delivered'),
      ('x','2026-10-19',?,'day_of','delivered'),('y','2026-10-19',?,'agenda','delivered'),('z','2026-10-19',?,'agenda','delivered')`)
      .run(EVENING, EVENING, EVENING, EVENING);
    f.setClock(at('12:00')); await f.change({ action: 'close_day.update', settings: { enabled: true } });
    f.setClock(at('21:00')); await f.scheduled.tick();
    expect(f.closing().map(message => message.title)).toEqual(['Close the day · Mon 19 Oct', 'Close the day · Mon 19 Oct']);
  });
});

describe('2026-11-30 — How often: the evening asks as often as each pursuit says', () => {
  // The owner: "yea build how often, it is a better way for user to see what to expect from model". Daily asks every
  // evening, as Ask me in the evening always did; weekly and monthly ask once that has passed since the later of the
  // owner's last session and the last evening that asked.
  const DAY = 86_400_000;
  const evening = (f: ReturnType<typeof fixture>) => f.closing().at(-1)!.text.split('\n').find(line => /^Pursuits?: /u.test(line)) ?? '(none)';
  it('asks a daily one every evening, a weekly one once a week and not after a session, a monthly one once a month', async () => {
    const f = fixture();
    const piano = f.pursuit('Practise piano', { evening: true, how_often: 'daily' });
    const spanish = f.pursuit('Learn Spanish', { evening: true });
    f.pursuit('Paint', { evening: true, how_often: 'monthly' });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    // Never asked and never done: each is asked the first evening.
    expect(await send(0)).toBe('Pursuits: Learn Spanish, Paint and Practise piano');
    // The next evenings, the daily one only; a week on, the weekly one again.
    expect(await send(1)).toBe('Pursuit: Practise piano');
    expect(await send(6)).toBe('Pursuit: Practise piano');
    expect(await send(7)).toBe('Pursuits: Learn Spanish and Practise piano');
    // The owner records Spanish on day 9: a week after that session, not after the ask, it is asked again.
    const ref = { collection: 'asset', id: spanish.id };
    f.setClock(EVENING + 9 * DAY);
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Spanish lesson', when: { from: EVENING + 9 * DAY - 3_600_000,
      to: EVENING + 9 * DAY - 1_800_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, EVENING + 9 * DAY);
    expect(await send(14)).toBe('Pursuit: Practise piano');
    // A daily one is asked every evening, a session that day recorded or not.
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Piano', when: { from: EVENING + 16 * DAY - 3_600_000,
      to: EVENING + 16 * DAY - 1_800_000 }, people: [], subjects: [{ collection: 'asset', id: piano.id }], evidence: [{ collection: 'asset', id: piano.id }],
      basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, EVENING + 16 * DAY - 1_800_000);
    expect(await send(16)).toBe('Pursuits: Learn Spanish and Practise piano');
    // The monthly one a month after it was asked, not a day before; Spanish, asked on day 29, not again on day 30.
    expect(await send(29)).toBe('Pursuits: Learn Spanish and Practise piano');
    expect(await send(30)).toBe('Pursuits: Paint and Practise piano');
  });
  it('does not count a session recorded skipped as done', async () => {
    const f = fixture();
    const spanish = f.pursuit('Learn Spanish', { evening: true });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    expect(await send(0)).toBe('Pursuit: Learn Spanish');
    // Skipped on day 5: not a session, so a week after the ask it is asked again.
    const ref = { collection: 'asset', id: spanish.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Spanish lesson', when: { from: EVENING + 5 * DAY - 3_600_000,
      to: EVENING + 5 * DAY - 1_800_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome: 'skipped' } as never, EVENING + 5 * DAY);
    expect(await send(7)).toBe('Pursuit: Learn Spanish');
  });
  // 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend
  //   or every x day?") — and only on its Days of week: a daily one each of them, another on the first of them once due.
  it('asks only on its Days of week: a daily one each of them, a weekly one on the first of them once due (2026-12-05)', async () => {
    const f = fixture();
    f.pursuit('Long run', { evening: true, how_often: 'daily', days: ['sat', 'sun'] });
    const spanish = f.pursuit('Learn Spanish', { evening: true, days: ['tue', 'thu'] });
    // Every day, so each evening's notice has a line of pursuits.
    f.pursuit('Read more', { evening: true, how_often: 'daily' });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    // Monday the 19th: neither.
    expect(await send(0)).toBe('Pursuit: Read more');
    // Tuesday: Spanish, never asked before; Thursday, two days on: not again within its week.
    expect(await send(1)).toBe('Pursuits: Learn Spanish and Read more');
    expect(await send(3)).toBe('Pursuit: Read more');
    // Saturday and Sunday: the long run each evening.
    expect(await send(5)).toBe('Pursuits: Long run and Read more');
    expect(await send(6)).toBe('Pursuits: Long run and Read more');
    // A week after the Tuesday is Tuesday the 27th: Spanish again, and the long run not on a weekday.
    expect(await send(7)).toBe('Pursuit: Read more');
    expect(await send(8)).toBe('Pursuits: Learn Spanish and Read more');
    // A reply to Saturday's notice on Monday still asks what Saturday's asked.
    expect(f.scheduled.closingPursuits('2026-10-24').filter(pursuit => pursuit.evening).map(pursuit => pursuit.name)).toEqual(['Long run', 'Read more']);
    // Asked on Tuesday the 27th and then moved to Wednesdays: a reply to that evening's notice still asks what it asked.
    f.work.writeAsset({ id: spanish.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, settings: { days: ['wed'] } } as never, EVENING + 8 * DAY);
    expect(f.scheduled.closingPursuits('2026-10-27').find(pursuit => pursuit.name === 'Learn Spanish')?.evening).toBe(true);
    expect(f.scheduled.closingPursuits('2026-10-29').find(pursuit => pursuit.name === 'Learn Spanish')?.evening).toBe(false);
  });
  // 2026-12-08 (D-342 §47; the owner: "as long as user is able to take it off") — How often Off: never asked, though Ask me in
  //   the evening is on; back on, asked again; an evening that asked keeps, for a reply, what it asked.
  it('never asks one whose How often is Off, and asks it again once it is back on (2026-12-08)', async () => {
    const f = fixture();
    const piano = f.pursuit('Practise piano', { evening: true, how_often: 'off' });
    f.pursuit('Read more', { evening: true, how_often: 'daily' });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    const turn = (how: string, at: number) => f.work.writeAsset({ id: piano.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      settings: { how_often: how } } as never, at);
    expect(await send(0)).toBe('Pursuit: Read more');
    expect(await send(1)).toBe('Pursuit: Read more');
    turn('daily', EVENING + 2 * DAY - 3_600_000);
    expect(await send(2)).toBe('Pursuits: Practise piano and Read more');
    // Asked on Wednesday the 21st, then turned Off: a reply to that evening's notice still asks what it asked; the next evening not.
    turn('off', EVENING + 2 * DAY + 60_000);
    expect(f.scheduled.closingPursuits('2026-10-21').find(pursuit => pursuit.name === 'Practise piano')?.evening).toBe(true);
    expect(await send(3)).toBe('Pursuit: Read more');
  });
  it('lists for a reply what that evening asked: a weekly one asked that day is asked about all of it, and cited on the next', async () => {
    const f = fixture();
    f.pursuit('Learn Spanish', { evening: true });
    f.pursuit('Read more', {});
    await f.change({ action: 'close_day.send_now' });
    const asked = (day: string) => f.scheduled.closingPursuits(day).map(pursuit => [pursuit.name, pursuit.evening]);
    expect(asked('2026-10-19')).toEqual([['Learn Spanish', true], ['Read more', false]]);
    // The next day's close cites it: that evening did not ask.
    f.setClock(EVENING + DAY);
    expect(asked('2026-10-20')).toEqual([['Learn Spanish', false], ['Read more', false]]);
    // A reply to the first evening's notice, a day late, still asks what it asked.
    expect(asked('2026-10-19')).toEqual([['Learn Spanish', true], ['Read more', false]]);
  });
  // 2026-12-05 (the owner: "go ahead with 1 and 2", of a teen's "Become a lawyer" set in grade 10) — a session on a part is
  //   one on every pursuit above it (`pursuitPartsCounted`).
  it('counts a session on a part as one on the pursuit it is part of: a weekly one is not asked while its parts are worked on', async () => {
    const f = fixture();
    const lawyer = f.pursuit('Become a lawyer', { evening: true });
    const debate = f.pursuit('Debate club', {}, { belongs_to: lawyer.id });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    expect(await send(0)).toBe('Pursuit: Become a lawyer');
    // Debate practice on day 5: a week after it, not after the ask, the lawyer is asked again.
    const ref = { collection: 'asset', id: debate.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Debate practice', when: { from: EVENING + 5 * DAY - 3_600_000,
      to: EVENING + 5 * DAY - 1_800_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1',
      storage_reason: 'owner_record', sensitive: [], outcome: 'done' } as never, EVENING + 5 * DAY);
    expect(await send(7)).toBe('(none)');
    expect(await send(12)).toBe('Pursuit: Become a lawyer');
  });
  // 2026-12-06 (D-342 §35; the owner: "a completed tasks contribute to the pursuit") — a task done for a pursuit, or for a
  //   part of it, is a session on it; one made and not done is not.
  it('counts a task done for a part as a session on the pursuit, and not one still to do', async () => {
    const f = fixture();
    const lawyer = f.pursuit('Become a lawyer', { evening: true });
    const debate = f.pursuit('Debate club', {}, { belongs_to: lawyer.id });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    const dispatchers = createWorkEntityDispatchers({ store: f.work, resolver: createWorkEntityResolver(f.work), now: () => EVENING + DAY });
    expect(await send(0)).toBe('Pursuit: Become a lawyer');
    const { task } = await dispatchers.taskCreate({ title: 'Prepare the motion', pursuit_ids: [debate.id] });
    expect(await send(7)).toBe('Pursuit: Become a lawyer');
    // Done on day 8: a week after it, not after the ask of day 7, the lawyer is asked again.
    await dispatchers.taskMarkDone({ id: task.id, completed_at: EVENING + 8 * DAY - 7_200_000 });
    expect(await send(14)).toBe('(none)');
    expect(await send(15)).toBe('Pursuit: Become a lawyer');
  });
});

describe('2026-12-02 — a pursuit\'s target number in the close\'s line', () => {
  it('reads its progress against the number it works toward, and marks it', async () => {
    const f = fixture();
    f.pursuit('Run a half marathon', { evening: true }, { attributes: { target: '21.1 km', where_i_am: 'Long run 20 km' },
      readings: { progress: { value: 20, unit: 'km', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    f.pursuit('Read more', { evening: true });
    expect(f.scheduled.closingPursuits('2026-10-19').map(pursuit => [pursuit.name, pursuit.progress, pursuit.has_target])).toEqual([
      ['Read more', undefined, undefined], ['Run a half marathon', 'progress 20 km; target 21.1 km; where I am: Long run 20 km', true]]);
  });
  // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped, and user may want
  //   to keep the pursuit even after the goal is reached") — a target reached says so, and is not marked to be asked about.
  it('says a target is reached, in what both measure, and marks nothing to ask about', async () => {
    const f = fixture();
    f.pursuit('Read 12 books', { evening: true }, { attributes: { target: '12 books' },
      readings: { progress: { value: 13, unit: 'books', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    f.pursuit('Practise piano', { evening: true }, { attributes: { target: '30 hours' },
      readings: { progress: { value: 1800, unit: 'minutes', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    f.pursuit('Learn Spanish', { evening: true }, { attributes: { target: '20 units' },
      readings: { progress: { value: 19, unit: 'units', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    expect(f.scheduled.closingPursuits('2026-10-19').map(pursuit => [pursuit.name, pursuit.progress, pursuit.has_target])).toEqual([
      ['Learn Spanish', 'progress 19 units; target 20 units', true], ['Practise piano', 'progress 1800 minutes; target 30 hours, reached', undefined],
      ['Read 12 books', 'progress 13 books; target 12 books, reached', undefined]]);
    // A best that comes down: 10.5 s first, 9.6 s now, against 9.65 s. Read from its first number, it is reached; read from
    //   its latest alone, 9.65 would lie above it and it would not be.
    const sprint = f.pursuit('Run 100 m in 9.65 s', { evening: true }, { attributes: { target: '9.65 s', target_kind: 'best' },
      readings: { progress: { value: 10.5, unit: 's', as_of: EVENING - 40 * 86_400_000, evidence: [] } } } as never);
    f.work.writeAsset({ id: sprint.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      readings: { progress: { value: 9.6, unit: 's', as_of: EVENING - 86_400_000, evidence: [] } } } as never, EVENING - 86_400_000);
    expect(f.scheduled.closingPursuits('2026-10-19').find(pursuit => pursuit.name === 'Run 100 m in 9.65 s'))
      .toMatchObject({ progress: 'best 9.6 s, lower is better; target 9.65 s, reached' });
    expect(f.scheduled.closingPursuits('2026-10-19').find(pursuit => pursuit.name === 'Run 100 m in 9.65 s')?.has_target).toBeUndefined();
    // 2026-12-11 (D-342 §56 slice 4) — named a best, with the way it gets better; a lift goes up, and one not reached is asked
    //   about as any target. One with no target to read its way by: its best alone.
    const lift = f.pursuit('Deadlift 100 kg', { evening: true }, { attributes: { target: '100 kg', target_kind: 'best' },
      readings: { progress: { value: 80, unit: 'kg', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    const swim = f.pursuit('Swim faster', { evening: true }, { attributes: { target_kind: 'best' },
      readings: { progress: { value: 40, unit: 's', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    const line = (id: string) => f.scheduled.closingPursuits('2026-10-19').find(pursuit => pursuit.id === id);
    expect(line(lift.id)).toMatchObject({ progress: 'best 80 kg, higher is better; target 100 kg', has_target: true });
    expect(line(swim.id)).toMatchObject({ progress: 'best 40 s' });
  });
  // 2026-12-04 (the owner: "marathon runners don't train on the accumulative target … 21.1km every few days or every week as
  //   a routine training practice, so it is not an add-up to the sum math") — the year time-lapse asked "Have you reached
  //   what you were working toward?" after a 21.1 km long run, three weeks before the race.
  it('names a target date still to come instead of the number, and marks nothing: the race is what is reached', async () => {
    const f = fixture();
    f.pursuit('Run a half marathon', { evening: true }, { dates: { target_on: '2026-10-25' }, attributes: { target: '21.1 km', where_i_am: '21.1 km every week' },
      readings: { progress: { value: 21.1, unit: 'km', as_of: EVENING - 86_400_000, evidence: [] } } } as never);
    const half = (day: string) => f.scheduled.closingPursuits(day).find(pursuit => pursuit.name === 'Run a half marathon')!;
    expect(half('2026-10-19')).toMatchObject({ progress: 'progress 21.1 km; target date 2026-10-25, asked about then; where I am: 21.1 km every week' });
    expect(half('2026-10-19').has_target).toBeUndefined();
    expect(half('2026-10-24').has_target).toBeUndefined();
    // On the day and after it, the evening asks how it went (its `past_date`), and the number is the number again.
    //   2026-12-11 (D-342 §56 slice 2) — 21.1 of 21.1 km says it is reached, so no number is asked about as reaching it:
    //   the race's own question is how it went.
    expect(half('2026-10-25')).toMatchObject({ progress: 'progress 21.1 km; target 21.1 km, reached; where I am: 21.1 km every week', past_date: '2026-10-25' });
    expect(half('2026-10-25').has_target).toBeUndefined();
    // A date with no number: the date alone.
    f.pursuit('Sit the B1 exam', { evening: true }, { dates: { target_on: '2026-11-30' } } as never);
    expect(f.scheduled.closingPursuits('2026-10-19').find(pursuit => pursuit.name === 'Sit the B1 exam')).toMatchObject({ progress: 'target date 2026-11-30, asked about then' });
  });
});

// 2026-12-13 (D-342 §77; the owner: "do #3") — a close keeps a pursuit it listed once the owner ends it while the close is
//   open, marked with how it ended: `closingPursuits` lists only the pursuits still worked toward.
describe('2026-12-13 (D-342 §77) — how a pursuit a close listed was ended, for the close\'s notes after', () => {
  it('names the pursuits ended as reached or let go, and none still worked toward, deleted, shelved without an ending or not a pursuit', async () => {
    const f = fixture();
    const spanish = f.pursuit('Learn Spanish', { evening: true }, { status: 'retired', attributes: { ended_as: 'let_go' } } as never);
    const race = f.pursuit('Run a half marathon', {}, { status: 'retired', attributes: { ended_as: 'reached' } } as never);
    // Worked toward again after an ending the owner took back in Yours: its old `ended_as` says nothing now.
    const piano = f.pursuit('Learn piano', { evening: true }, { attributes: { ended_as: 'reached' } } as never);
    const novel = f.pursuit('Write a novel', {}, { status: 'retired', attributes: { ended_as: 'let_go' } } as never);
    f.work.deleteAsset(novel.id, { tombstone: true, now: EVENING });
    const shelved = f.pursuit('Learn chess', {}, { status: 'retired' } as never);
    const bike = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Road bike', status: 'retired',
      attributes: { ended_as: 'let_go' } } as never, EVENING - 86_400_000);
    expect(f.scheduled.endedPursuits([piano.id, spanish.id, novel.id, shelved.id, bike.id, 'no-such-asset', race.id])).toEqual([
      { id: spanish.id, ended_as: 'let_go' }, { id: race.id, ended_as: 'reached' }]);
    // The close's own read lists only the one still worked toward.
    expect(f.scheduled.closingPursuits('2026-10-19').map(pursuit => pursuit.name)).toEqual(['Learn piano']);
    expect(f.scheduled.endedPursuits([])).toEqual([]);
  });
});

describe('2026-12-02 (the year time-lapse) — the evening asks once how a pursuit went, its target date come', () => {
  // The half marathon's race, 11 April, stayed an active pursuit for eight months after it, a long run offered most
  // weeks; one morning in 33 mentioned the date, and nothing asked.
  const DAY = 86_400_000;
  const dateLines = (f: ReturnType<typeof fixture>) => f.closing().at(-1)!.text.split('\n').filter(line => line.includes('its target date'));
  it('asks on the evening the date comes or the first after, once, of any pursuit still worked toward; a new date once it comes', async () => {
    const f = fixture();
    // The race went by a week ago, unasked; Paint, private, is due today; Spanish, not asked about in the evening,
    // tomorrow; Read more has no date.
    const half = f.pursuit('Run a half marathon', { evening: true }, { dates: { target_on: '2026-10-11' } } as never);
    f.pursuit('Paint', { sensitive: true }, { dates: { target_on: '2026-10-19' } } as never);
    const spanish = f.pursuit('Learn Spanish', {}, { dates: { target_on: '2026-10-20' } } as never);
    f.pursuit('Read more', { evening: true });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return dateLines(f); };
    expect(await send(0)).toEqual(['Run a half marathon: its target date was Sun 11 Oct. How did it go?',
      'A pursuit in Yours: its target date is today. How did it go?']);
    expect(f.closing().at(-1)!.text.endsWith(`A pursuit in Yours: its target date is today. How did it go?\n\n${CLOSE_DAY_ASK}`)).toBe(true);
    // A reply to that evening's notice, a day late too, asks about each, by its date.
    f.setClock(EVENING + DAY);
    const dated = (day: string) => f.scheduled.closingPursuits(day).filter(pursuit => pursuit.past_date !== undefined)
      .map(pursuit => [pursuit.name, pursuit.evening, pursuit.past_date]);
    expect(dated('2026-10-19')).toEqual([['Paint', true, '2026-10-19'], ['Run a half marathon', true, '2026-10-11']]);
    // The next evening asks Spanish, whose date it is, though not asked about in the evening, and neither of the others.
    expect(await send(1)).toEqual(['Learn Spanish: its target date is today. How did it go?']);
    expect(dated('2026-10-20')).toEqual([['Learn Spanish', true, '2026-10-20']]);
    expect(f.scheduled.closingPursuits('2026-10-20').find(pursuit => pursuit.id === spanish.id)?.evening).toBe(true);
    expect(await send(2)).toEqual([]);
    // The owner gives the race a new date: asked about once that one comes, and once only.
    f.work.writeAsset({ id: half.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, dates: { target_on: '2026-10-25' } } as never,
      EVENING + 2 * DAY);
    expect(await send(5)).toEqual([]);
    expect(await send(6)).toEqual(['Run a half marathon: its target date is today. How did it go?']);
    expect(await send(7)).toEqual([]);
  });
});

describe('2026-12-08 — no evening question for a pursuit the owner said no to until a day (D-342 §51)', () => {
  const DAY = 86_400_000;
  const evening = (f: ReturnType<typeof fixture>) => f.closing().at(-1)!.text.split('\n').find(line => /^Pursuits?: /u.test(line)) ?? '(none)';
  it('asks nothing of it until the day its no names, then asks', async () => {
    const f = fixture();
    const piano = f.pursuit('Practise piano', { evening: true, how_often: 'daily' });
    f.pursuit('Read more', { evening: true, how_often: 'daily' });
    const ref = { collection: 'asset', id: piano.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Piano', when: { from: EVENING - 3_600_000, to: EVENING - 1_800_000 },
      people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [],
      outcome: 'skipped', declined: true, reason: 'moving house', until: '2026-10-22' } as never, EVENING);
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    expect(await send(0)).toBe('Pursuit: Read more');
    expect(await send(2)).toBe('Pursuit: Read more');
    expect(await send(3)).toBe('Pursuits: Practise piano and Read more');
  });
  // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — and asks of it again once the owner ends the pause before
  //   its day, from Yours.
  it('asks of it again once the owner ends the pause before its day', async () => {
    const f = fixture();
    const piano = f.pursuit('Practise piano', { evening: true, how_often: 'daily' });
    f.pursuit('Read more', { evening: true, how_often: 'daily' });
    const ref = { collection: 'asset', id: piano.id };
    createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)).saveEpisode({ title: 'Piano', when: { from: EVENING - 3_600_000, to: EVENING - 1_800_000 },
      people: [], subjects: [ref], evidence: [ref], basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [],
      outcome: 'skipped', declined: true, reason: 'moving house', until: '2026-10-22' } as never, EVENING);
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return evening(f); };
    expect(await send(0)).toBe('Pursuit: Read more');
    f.setClock(EVENING + DAY - 3_600_000);
    await f.change({ action: 'asset.update', id: piano.id, patch: { settings: { pause_lifted_at: EVENING + DAY - 3_600_000 } } });
    expect(await send(1)).toBe('Pursuits: Practise piano and Read more');
  });
});

describe('2026-12-08 — no target-date question for a pursuit whose How often is Off (D-342 §47)', () => {
  // The owner: "as long as user is able to take it off". Its page says no evening question: none, not even its date's.
  const DAY = 86_400_000;
  const dateLines = (f: ReturnType<typeof fixture>) => f.closing().at(-1)!.text.split('\n').filter(line => line.includes('its target date'));
  it('asks nothing of an Off pursuit whose date has come; once it is back on, asks; an evening that asked keeps it for a reply', async () => {
    const f = fixture();
    const half = f.pursuit('Run a half marathon', { how_often: 'off' }, { dates: { target_on: '2026-10-11' } } as never);
    f.pursuit('Read more', { evening: true });
    const send = async (days: number) => { f.setClock(EVENING + days * DAY); await f.change({ action: 'close_day.send_now' }); return dateLines(f); };
    const turn = (how: string, at: number) => f.work.writeAsset({ id: half.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
      settings: { how_often: how } } as never, at);
    expect(await send(0)).toEqual([]);
    expect(f.scheduled.closingPursuits('2026-10-19').find(pursuit => pursuit.id === half.id)?.past_date).toBeUndefined();
    turn('weekly', EVENING + DAY - 3_600_000);
    expect(await send(1)).toEqual(['Run a half marathon: its target date was Sun 11 Oct. How did it go?']);
    // Asked on Tuesday the 20th, then turned Off: a reply to that evening's notice still asks it.
    turn('off', EVENING + DAY + 60_000);
    expect(f.scheduled.closingPursuits('2026-10-20').find(pursuit => pursuit.id === half.id)?.past_date).toBe('2026-10-11');
  });
});

describe('2026-11-30 — what a pursuit\'s page and a day\'s record read of the evening\'s asks', () => {
  // The owner: "it is a better way for user to see what to expect from model". And the season drive's day 2: "Strength
  // session done, no run today", a close that asked about two meetings, and a record that left the run out.
  const DAY = 86_400_000;
  it('says on a pursuit\'s page which evening asks next, the evening notices agreeing; every evening for a daily one; none while Close the day is off', async () => {
    const f = fixture();
    await f.change({ action: 'close_day.update', settings: { enabled: true } });
    const spanish = f.pursuit('Learn Spanish', { evening: true });
    const piano = f.pursuit('Practise piano', { evening: true, how_often: 'daily' });
    const read = f.pursuit('Read more', {});
    const page = async (id: string) => (await f.yours.snapshot({ asset_id: id })).pursuit_schedule?.evening;
    // Never asked and never done: this evening.
    expect(await page(spanish.id)).toEqual({ from: '2026-10-19' });
    expect(await page(piano.id)).toEqual({ every_evening: true });
    expect(await page(read.id)).toBeUndefined();
    await f.change({ action: 'close_day.send_now' });
    // Asked this evening: the next a week on, and the notices ask it then and not the evening before.
    expect(await page(spanish.id)).toEqual({ from: '2026-10-26', last_on: '2026-10-19' });
    const asks = (days: number) => { f.setClock(EVENING + days * DAY); return f.scheduled.eveningPursuits().map(pursuit => pursuit.name); };
    expect(asks(6)).toEqual(['Practise piano']);
    expect(asks(7)).toEqual(['Learn Spanish', 'Practise piano']);
    await f.change({ action: 'close_day.update', settings: { enabled: false } });
    expect(await page(spanish.id)).toEqual({ off: 'close_day_off' });
  });
  it('tells a record of a day which pursuits that day\'s evening asked about, as the notice listed them', async () => {
    const f = fixture();
    const spanish = f.pursuit('Learn Spanish', { evening: true });
    const guitar = f.pursuit('Learn guitar', { evening: true, sensitive: true });
    f.pursuit('Read more', {});
    const closing = createClosingRecords({ db: f.db, history: createProactiveHistoryStore(f.db, createProactiveProposalStore(f.db)), work: f.work,
      calendars: () => [], timeZone: () => 'UTC', now: () => EVENING });
    const asked = (day: string) => closing.asked(day).map(row => [row.name, row.private, row.ref.id]).sort();
    // Before the notice goes, the evening has asked nothing.
    expect(asked('2026-10-19')).toEqual([]);
    await f.change({ action: 'close_day.send_now' });
    expect(asked('2026-10-19')).toEqual([['Learn Spanish', false, spanish.id], ['Learn guitar', true, guitar.id]].sort());
    // The next evening has not asked yet.
    expect(asked('2026-10-20')).toEqual([]);
  });
});

describe('D-343 slice 4 — what retention keeps of it', () => {
  it('keeps its last run and its last sent one, as the Agenda\'s and the Digest\'s are kept', async () => {
    const f = fixture();
    await f.change({ action: 'close_day.send_now' });
    f.db.prepare("UPDATE scheduled_situation_runs SET at=1 WHERE mode='close_day_manual'").run();
    f.scheduled.prune(EVENING);
    expect(await f.status()).toMatchObject({ last_run: { mode: 'close_day_manual', state: 'sent' }, last_sent: { mode: 'close_day_manual' } });
    // A second, older and superseded, goes.
    f.db.prepare("INSERT INTO scheduled_situation_runs(id,mode,day,at,state) VALUES('close_day:2026-10-01','close_day','2026-10-01',0,'superseded')").run();
    f.scheduled.prune(EVENING);
    expect(f.db.prepare("SELECT id FROM scheduled_situation_runs WHERE mode LIKE 'close_day%'").all()).toEqual([{ id: expect.stringMatching(/^close_day_manual:/u) }]);
  });
});

describe('D-343 slice 4 — Today\'s "Close the day" (ruling 20)', () => {
  it('opens the app\'s "Your day" conversation at today\'s evening notice, for the app\'s reply to quote', async () => {
    const f = fixture();
    f.pursuit('Learn Spanish', { evening: true });
    const result = await f.change({ action: 'close_day.open' });
    const title = 'Close the day · Mon 19 Oct';
    const text = `07:00 Run 5 km\n21:30 Dinner with Sam\n\nPursuit: Learn Spanish\n\n${CLOSE_DAY_ASK}`;
    expect(result).toEqual({ message: 'Your day is ready to close.', conversation: { session_id: APP_DAY_SESSION_ID, message_id: expect.stringMatching(/^notice:/u), title, text } });
    const { session_id, message_id } = result.conversation!;
    expect(f.chat.getSession(session_id)).toMatchObject({ id: APP_DAY_SESSION_ID, title: 'Your day' });
    expect(await f.chat.listMessages(session_id)).toEqual([expect.objectContaining({ id: message_id, role: 'notice', content: text,
      notice: { vendor: 'app', title } })]);
    // Nothing went to a channel: the conversation is the app's own.
    expect(f.sent).toEqual([]);
    // Pressed again, it is the same notice, not a second one.
    expect((await f.change({ action: 'close_day.open' })).conversation).toMatchObject({ session_id, message_id });
    expect(await f.chat.listMessages(session_id)).toHaveLength(1);
  });

  it('keeps the evening notice that went out in "Your day", and the button opens that one', async () => {
    const f = fixture();
    await f.change({ action: 'close_day.send_now' });
    const [kept] = await f.chat.listMessages(APP_DAY_SESSION_ID);
    expect(kept).toMatchObject({ role: 'notice', notice: { vendor: 'app', title: 'Close the day · Mon 19 Oct' } });
    expect(kept!.content).toBe(f.closing()[0]!.text);
    expect((await f.change({ action: 'close_day.open' })).conversation).toMatchObject({ session_id: APP_DAY_SESSION_ID, message_id: kept!.id });
    expect(await f.chat.listMessages(APP_DAY_SESSION_ID)).toHaveLength(1);
    // The day changed since it went (the 2026-11-15 drive: a task ticked off in a close on Telegram):
    // the button still opens today's one notice, not a second with the new lines.
    f.setClock(EVENING + 60_000);
    f.pursuit('Read more books', { evening: true });
    expect((await f.change({ action: 'close_day.open' })).conversation).toMatchObject({ session_id: APP_DAY_SESSION_ID, message_id: kept!.id });
    expect(await f.chat.listMessages(APP_DAY_SESSION_ID)).toHaveLength(1);
  });

  it('keeps the Agenda that went out there too, and nothing that went nowhere', async () => {
    const f = fixture();
    await f.change({ action: 'agenda.send_now' });
    expect((await f.chat.listMessages(APP_DAY_SESSION_ID)).map(message => message.notice?.title)).toEqual(['Agenda · Mon 19 Oct']);
    const nowhere = fixture({ deliveredTo: [] });
    await nowhere.change({ action: 'close_day.send_now' }).catch(() => undefined);
    expect(nowhere.chat.getSession(APP_DAY_SESSION_ID)).toBeNull();
  });

  it('is offered by Today only where the server can open it', async () => {
    const able = fixture();
    expect(await able.handlers['yours.today']!({ now: EVENING, before: EVENING + 86_400_000 } as never, paired)).toMatchObject({ close_day: true });
    const unable = fixture({ opener: false });
    expect(await unable.handlers['yours.today']!({ now: EVENING, before: EVENING + 86_400_000 } as never, paired)).not.toHaveProperty('close_day');
    await expect(unable.change({ action: 'close_day.open' })).rejects.toThrow('Close the day is unavailable on this server');
  });
});

describe('D-343 slice 4 — the pursuits a reply to the evening notice lists', () => {
  it('are the owner\'s alone: an AI app, even one that reads assets, is given none', () => {
    const db = new Database(':memory:');
    cleanups.push(() => { db.close(); });
    const contracts = createContractStore(db, { now: () => EVENING });
    contracts.seedSchema(D165_CONTRACT_SCHEMA);
    const agreement = createContractDefinitionStore(contracts, { now: () => EVENING, newId: () => 'ct_app' })
      .mint({ minted_by: 'owner', display_name: 'An AI app', scope: {}, key_authority: 'contract' });
    const grants = createContractGrantEntryStore(contracts);
    for (const entry of ['core.situation.read', 'core.work-entity.read', 'data.asset']) grants.set(agreement.contract_id, entry, true, EVENING);
    const query = createSituationQuery({ now: () => EVENING, sources: [], sourceForCollection: situationSourceAccess });
    const access = createSituationAccess({ contracts, query, now: () => EVENING, isVaultUnlocked: () => true,
      eveningPursuits: () => [{ id: 'p1', name: 'Learn Spanish', private: false }, { id: 'p2', name: 'Run a marathon', private: true }] });
    const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'chat-1' };
    const app: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', contract_id: agreement.contract_id,
      mcp_token_id: 'key-1', agent_id: 'app', tool_call_id: 'call-1' };
    expect(access.eveningPursuits(owner)).toEqual([{ title: 'Learn Spanish', ref: { collection: 'asset', id: 'p1' }, private: false },
      { title: 'Run a marathon', ref: { collection: 'asset', id: 'p2' }, private: true }]);
    expect(access.eveningPursuits(app)).toEqual([]);
  });
});
