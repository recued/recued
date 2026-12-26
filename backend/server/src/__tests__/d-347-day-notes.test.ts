/** D-347 §17 (2026-12-24) — "Your day" keeps what a turn leaves by its day, and a later day's turn opens without what is of
 *  a day already recorded. The owner: "go with your recommendations", to evenings that still opened with the notes of three
 *  recorded years (13.1 KB, "Record the day in one episode.record call with day 2027-01-16" among them).
 *
 *  The rule (`chat-day-notes.ts`) over the real chat store, then turns through the REAL orchestrator and store, the model
 *  alone a stub. */
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatPriorToolCall, InternalToolRegistry, ToolEntry } from '@recued/contracts';

import { chatNotesOf, DAY_NOTES_LOOK_ON_DAYS, type DayNotesTurn } from '../chat-day-notes.js';
import { recordAnswerInBrief } from '../chat-no-model-answers.js';
import { APP_DAY_SESSION_ID } from '../chat-notices.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages, parseStoredBrief } from '../chat-rolling-brief.js';
import { UNLEARNED_BUDGET_TOKENS } from '../chat-turn-carry.js';
import { createChatStore, ensureChatSchema, type ChatStore } from '../storage/chat-store.js';

const at = (iso: string): number => Date.parse(iso);
const NOTE = { intent: 'Close the day', constraints: ['Record the day in one episode.record call with day 2026-10-31.'], pending: [],
  findings: ['The record of 31 October holds a 12.1 km run.'], completed: [] };
const read = (day: string, extra: Partial<ChatPriorToolCall> = {}): ChatPriorToolCall => ({ tool_name: 'fixture.lookup', tier: 1, args: {},
  status: 'ok', result: { of: day }, started_at: at(`${day}T18:00:00Z`), completed_at: at(`${day}T18:00:01Z`), ...extra });
const storeOf = (...sessions: string[]): { db: Database.Database; store: ChatStore } => {
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db); store.setRollingBriefEnabled(true);
  for (const id of sessions) store.createSession({ id });
  return { db, store };
};
const evening = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };

describe('D-347 §17 — "Your day" keeps a note, and a raw result, by its day', () => {
  const D = APP_DAY_SESSION_ID;
  const turn = (iso: string, recorded: readonly string[], extra: Partial<DayNotesTurn> = {}): DayNotesTurn =>
    ({ now: at(iso), time_zone: 'Europe/Dublin', recorded: (day) => recorded.includes(day), ...extra });
  const saved = async (day?: string, savedAt = at('2026-10-31T21:00:00Z')) => {
    const f = storeOf(D); await f.store.writeSessionBrief(D, JSON.stringify(day === undefined ? NOTE : { ...NOTE, day }), savedAt);
    return f.store;
  };

  it('a later day\'s turn opens without a recorded day\'s note, which goes; with one of a day never recorded, as before', async () => {
    const store = await saved('2026-10-31');
    expect(await chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', [])).readSessionBrief(D)).toContain('12.1 km');
    expect(await chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', ['2026-10-31'])).readSessionBrief(D)).toBeNull();
    expect(await store.readSessionBrief(D)).toBeNull();
    // Its own day never recorded, a later one before this turn's is: over too.
    expect(await chatNotesOf(await saved('2026-10-31'), D, turn('2026-11-07T20:00:00Z', ['2026-11-04'])).readSessionBrief(D)).toBeNull();
  });

  it('today\'s stays for tonight, and once today is recorded for the rest of the evening; tomorrow opens without it', async () => {
    const store = await saved('2026-11-07');
    for (const recorded of [[], ['2026-11-07'], ['2026-11-07', '2026-11-08']])
      expect(await chatNotesOf(store, D, turn('2026-11-07T21:00:00Z', recorded)).readSessionBrief(D), String(recorded)).toContain('12.1 km');
    expect(await chatNotesOf(store, D, turn('2026-11-08T08:00:00Z', ['2026-11-07'])).readSessionBrief(D)).toBeNull();
  });

  it('a note is saved with the day its turn is about: a close\'s that ends its days, after midnight too, and today otherwise', async () => {
    const { store } = storeOf(D);
    const day = async (t: DayNotesTurn) => {
      store.deleteSessionBrief(D);
      const notes = chatNotesOf(store, D, t); await notes.readSessionBrief(D); await notes.writeSessionBrief(D, JSON.stringify(NOTE));
      return (JSON.parse((await store.readSessionBrief(D))!) as { day: string }).day;
    };
    expect(await day(turn('2026-11-07T12:00:00Z', []))).toBe('2026-11-07');
    expect(await day(turn('2026-11-07T21:00:00Z', [], { closing: { quote: evening, said_until: at('2026-11-08T00:00:00Z') } }))).toBe('2026-11-07');
    expect(await day(turn('2026-11-08T00:40:00Z', [], { closing: { quote: evening, said_until: at('2026-11-08T00:00:00Z') } }))).toBe('2026-11-07');
    // On the owner's clock: 23:30 in UTC on the 7th is the 8th in Auckland.
    expect(await day(turn('2026-11-07T23:30:00Z', [], { time_zone: 'Pacific/Auckland' }))).toBe('2026-11-08');
    // A reply to the morning's notice ends no day (no `said_until`): today's.
    expect(await day(turn('2026-11-08T08:00:00Z', [], { closing: { quote: { ...evening, title: 'Agenda · Sat 7 Nov' } } }))).toBe('2026-11-08');
  });

  it('a close of yesterday that opened with this morning\'s note leaves it today\'s, for tonight', async () => {
    const store = await saved('2026-11-08');
    const late = chatNotesOf(store, D, turn('2026-11-08T14:00:00Z', ['2026-11-07'], { closing: { quote: evening, said_until: at('2026-11-08T00:00:00Z') } }));
    expect(await late.readSessionBrief(D)).toContain('12.1 km');
    await late.writeSessionBrief(D, JSON.stringify(NOTE));
    expect(await chatNotesOf(store, D, turn('2026-11-08T21:00:00Z', ['2026-11-07'])).readSessionBrief(D)).toContain('12.1 km');
    expect(await chatNotesOf(store, D, turn('2026-11-09T21:00:00Z', ['2026-11-07', '2026-11-08'])).readSessionBrief(D)).toBeNull();
  });

  it('a close opens with what is of its own days: a week closed on Sunday keeps Wednesday\'s, though it is recorded', async () => {
    const store = await saved('2026-11-04');
    const week = { closing: { quote: { title: 'Close the day · 2 to 8 Nov', from: '2026-11-02', to: '2026-11-08' }, said_until: at('2026-11-09T00:00:00Z') } };
    expect(await chatNotesOf(store, D, turn('2026-11-08T21:00:00Z', ['2026-11-04'], week)).readSessionBrief(D)).toContain('12.1 km');
    expect(await chatNotesOf(store, D, turn('2026-11-08T21:00:00Z', ['2026-11-04'])).readSessionBrief(D)).toBeNull();
  });

  it('a turn that carries an earlier one on opens with all that one left, whatever its day', async () => {
    const store = await saved('2026-10-31');
    await store.writeSessionCarry!(D, JSON.stringify([read('2026-10-31')]));
    const notes = chatNotesOf(store, D, turn('2026-11-07T08:00:00Z', ['2026-10-31'], { carries_on: true }));
    expect(await notes.readSessionBrief(D)).toContain('12.1 km');
    expect(await notes.readSessionCarry!(D)).toContain('2026-10-31');
  });

  it('a note with no day of its own is of the day it was saved on, and a record that cannot be read ends nothing', async () => {
    for (const day of [undefined, 'Saturday']) {
      const store = await saved(day);
      expect(await chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', ['2026-11-07'])).readSessionBrief(D)).toContain('12.1 km');
      expect(await chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', ['2026-10-31'])).readSessionBrief(D), String(day)).toBeNull();
    }
    const store = await saved('2026-10-31');
    expect(await chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', [], { recorded: () => { throw new Error('locked'); } })).readSessionBrief(D)).toContain('12.1 km');
    // Two months with nothing recorded after it: what comes later ends it no more.
    const far = new Date(at('2026-10-31T00:00:00Z') + (DAY_NOTES_LOOK_ON_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    expect(await chatNotesOf(store, D, turn('2027-02-01T20:00:00Z', [far])).readSessionBrief(D)).toContain('12.1 km');
    const last = new Date(at('2026-10-31T00:00:00Z') + DAY_NOTES_LOOK_ON_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(await chatNotesOf(store, D, turn('2027-02-01T20:00:00Z', [last])).readSessionBrief(D)).toBeNull();
  });

  it('raw results go by the day each was read: an over day\'s leave the store, the rest ride on', async () => {
    const { store } = storeOf(D);
    await store.writeSessionCarry!(D, JSON.stringify([read('2026-10-31'), read('2026-11-07')]));
    const notes = chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', ['2026-10-31']));
    expect(JSON.parse((await notes.readSessionCarry!(D))!)).toEqual([read('2026-11-07')]);
    expect(JSON.parse((await store.readSessionCarry!(D))!)).toEqual([read('2026-11-07')]);
    expect(await chatNotesOf(store, D, turn('2026-11-08T20:00:00Z', ['2026-11-07'])).readSessionCarry!(D)).toBeNull();
    expect(await store.readSessionCarry!(D)).toBeNull();
    // Said on a day that is over, or not.
    expect([at('2026-10-31T19:00:00Z'), at('2026-11-07T19:00:00Z')].map((ms) => notes.overAt!(ms))).toEqual([true, false]);
  });

  it('any other conversation keeps its notes as they are: the chat store itself', async () => {
    const { store } = storeOf('telegram-owner');
    expect(chatNotesOf(store, 'telegram-owner', turn('2026-11-07T20:00:00Z', ['2026-10-31']))).toBe(store);
  });

  it('an answer given without a model starts a note of today\'s, not one more line on a day that is over', async () => {
    const store = await saved('2026-10-31');
    const notes = () => chatNotesOf(store, D, turn('2026-11-07T20:00:00Z', ['2026-10-31']));
    await recordAnswerInBrief(notes(), D, 'You have two people to answer.', 'Who is waiting on me?');
    const kept = JSON.parse((await store.readSessionBrief(D))!) as Record<string, unknown>;
    expect(kept).toEqual({ intent: 'Who is waiting on me?', constraints: [], findings: ['You have two people to answer.'], pending: [], completed: [], day: '2026-11-07' });
    // A note reads without its day, as any note does.
    expect(parseStoredBrief(kept)).not.toHaveProperty('day');
  });
});

describe('D-347 §17 — through the real orchestrator and chat store', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });
  const LOOKUP: ToolEntry = { name: 'fixture.lookup', tier: 1, picker_target: 'self', classification: 'read', summary: 'Looks up',
    args_schema: { type: 'object', properties: {} } } as never;

  const conversation = (sid: string, recorded: Set<string>) => {
    const { db, store } = storeOf(sid);
    let clock = at('2026-11-07T20:00:00Z'); let id = 0; let result: unknown = { note: 'The levy is 318 units.' };
    const registry: InternalToolRegistry = { list: () => [LOOKUP], listByTier: () => [LOOKUP], getByName: (name) => (name === LOOKUP.name ? LOOKUP : null),
      subscribeRefresh: () => () => {}, dispatch: async () => ({ ok: true, result }) };
    const packets: Array<Record<string, unknown>> = [];
    const orchestratorOf = () => createChatOrchestrator({ chatStore: store, registry, mintId: () => `id-${String(++id)}`, now: () => (clock += 1),
      serverTimeZone: () => 'Europe/Dublin', selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'local' }, broadcast: { emit: () => {} },
      getClosingRecords: () => ({ recorded: (day: string) => (recorded.has(day) ? [{}] : []) }) as never,
      executeAiCall: async (_manifest, input) => {
        const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
        if ('tool_results_since' in packet) return { body: { intent: 'Close the day', constraints: ['Keep it short'], pending: [], findings: ['Folded today.'], completed: [] } };
        packets.push(packet);
        const looks = String(packet.user_message).includes('Look it up')
          && !((packet.prior_tool_calls ?? []) as ChatPriorToolCall[]).some((call) => call.tool_name === LOOKUP.name);
        return { body: { response: looks ? '' : 'Done.', events: [], tool_calls: looks ? [{ tool: LOOKUP.name, args: {} }] : [] } };
      } });
    let orchestrator = orchestratorOf();
    return { db, store, packets, recorded,
      at: (iso: string) => { clock = at(iso); }, gives: (value: unknown) => { result = value; },
      restart: () => { __clearUnfoldedUserMessages(); __clearSessionBriefs(); orchestrator = orchestratorOf(); },
      send: async (message: string, extra: Record<string, unknown> = {}) => {
        await orchestrator.runTurn({ session_id: sid, message, picker_state: { current: 'self' }, ...extra } as never);
        return packets.at(-1)!;
      } };
  };
  const saidThen = async (store: ChatStore, sid: string) => {
    await store.writeSessionBrief(sid, JSON.stringify(NOTE), at('2026-10-31T21:00:00Z'));
    await store.writeSessionCarry!(sid, JSON.stringify([read('2026-10-31')]), at('2026-10-31T21:00:00Z'));
    // The last three of a conversation's messages always open a turn (`chat_tail`): these two are before them.
    for (const [n, text] of ['Ran 12.1 km round the park.', 'Paid the plumber 274.50.', 'Yes.', 'That is all.', 'Good night.'].entries()) await store.appendMessage({ id: `then-${String(n)}`, session_id: sid, role: 'user',
      content: text, target_server: 'self', picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 't' } },
      model_used: { provider: 'local', model_id: 'test' }, ts: at('2026-10-31T20:30:00Z') + n } as never);
    store.markStatementsFolded!(sid);
  };
  const close = (message: string, day = 'Sat 7 Nov') =>
    ({ model_message: JSON.stringify({ reply_to: { message_id: 'n', role: 'notice', text: `Close the day · ${day}\n1. Big shop` }, message }) });

  it('an evening in "Your day" opens with nothing of a recorded day: no note, no raw result, and after a restart none of its messages', async () => {
    const c = conversation(APP_DAY_SESSION_ID, new Set(['2026-10-31'])); await saidThen(c.store, APP_DAY_SESSION_ID);
    const packet = await c.send('Big shop done.', close('Big shop done.'));
    expect(packet.prior_tool_calls ?? []).toEqual([]);
    expect(JSON.stringify(packet)).not.toContain('12.1 km round'); expect(JSON.stringify(packet)).not.toContain('Paid the plumber 274.50');
    expect(packet.pending_user_statements ?? []).toEqual([]);
    expect(await c.store.readSessionBrief(APP_DAY_SESSION_ID)).toBeNull();
    c.db.close();
  });

  it('the same evening in a messenger\'s conversation, or with that day never recorded, opens with them, as before', async () => {
    for (const [sid, recorded] of [['telegram-owner', ['2026-10-31']], [APP_DAY_SESSION_ID, []]] as const) {
      __clearSessionBriefs(); __clearUnfoldedUserMessages();
      const c = conversation(sid, new Set(recorded)); await saidThen(c.store, sid);
      const packet = await c.send('Big shop done.', close('Big shop done.'));
      const opened = packet.prior_tool_calls as Array<{ tool_name: string; result: unknown }>;
      expect(opened.map((call) => call.tool_name), sid).toEqual(['context.brief', 'fixture.lookup']);
      expect(opened[0]!.result, sid).toMatchObject({ constraints: NOTE.constraints, findings: NOTE.findings });
      // The one with a figure no note carries is given again after the restart; the 12.1 km the note has is not. 2026-12-24
      //   (§18) — not once its day is recorded, in any conversation: an evening leaves its day's figures to the record.
      if (recorded.length > 0) expect(packet.pending_user_statements, sid).toBeUndefined();
      else expect(JSON.stringify(packet.pending_user_statements), sid).toContain('Paid the plumber 274.50');
      c.db.close();
    }
  });

  it('a close\'s own note rides on that evening, never says its day to the model, and is gone the next, recorded', async () => {
    const c = conversation(APP_DAY_SESSION_ID, new Set());
    c.gives({ note: 'A long read.', text: 'x'.repeat(2 * UNLEARNED_BUDGET_TOKENS) });
    // Closed after midnight: the fold runs, and its note is of the 7th.
    c.at('2026-11-08T00:30:00Z');
    await c.send('Look it up, then record it.', close('Look it up, then record it.'));
    await expect.poll(async () => c.store.readSessionBrief(APP_DAY_SESSION_ID)).toContain('Folded today.');
    expect(JSON.parse((await c.store.readSessionBrief(APP_DAY_SESSION_ID))!)).toMatchObject({ day: '2026-11-07' });
    c.recorded.add('2026-11-07');
    const later = await c.send('And one more thing.', close('And one more thing.'));
    const [note] = later.prior_tool_calls as Array<{ tool_name: string; result: Record<string, unknown> }>;
    expect(note).toMatchObject({ tool_name: 'context.brief', result: { findings: ['Folded today.'] } });
    expect(note!.result).not.toHaveProperty('day');
    c.at('2026-11-08T20:00:00Z');
    expect((await c.send('Big shop done.', close('Big shop done.', 'Sun 8 Nov'))).prior_tool_calls ?? []).toEqual([]);
    c.db.close();
  });

  it('a call held in the evening and answered the next morning carries that evening on: it opens with its note', async () => {
    const c = conversation(APP_DAY_SESSION_ID, new Set(['2026-11-07']));
    await c.store.writeSessionBrief(APP_DAY_SESSION_ID, JSON.stringify({ ...NOTE, day: '2026-11-07' }));
    c.at('2026-11-08T08:00:00Z');
    const held = [{ ...read('2026-11-08'), tool_name: 'work.update' }];
    const packet = await c.send('Approved: Move the plumber.', { held_results: held });
    expect((packet.prior_tool_calls as Array<{ tool_name: string }>).map((call) => call.tool_name)).toContain('context.brief');
    c.db.close();
  });
});
