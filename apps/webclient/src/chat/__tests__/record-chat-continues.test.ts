/** D-408 slice 3 — "Chat about this" on a calendar event, a project, a booking or a commitment reads "Continue in
 *  Chat" once that record's Chat has history (`record_chat.status`, which never links a Chat), as an email's does.
 *  The contact's page is pinned in `d-174-p5-data-route.test.ts`. */
import { describe, expect, it, vi } from 'vitest';
import { recordChatIdentity, type Booking, type CalendarEventSnapshot, type Commitment, type RecordChatRef, type RecordChatRequest,
  type RecordChatStatus, type WorkEntity, type WorkEntityGetRpcResponse } from '@recued/contracts';
import { calendarEventChatRecord, createRecordChatContinuation, readRecordChatContinues } from '../record-chat-continues.js';
import { selectedCalendarEventContext } from '../../calendar/event-context.js';
import { createCalendarEventSurface } from '../../data/calendar-event-surface.js';
import { createWorkRecordChat } from '../../data/commitment-chat.js';
import { createProjectCommunication } from '../../data/project-communication.js';

const linked = (has_messages: boolean): RecordChatStatus => ({ state: 'linked', chat_session_id: 'chat-1', has_messages });
const hold = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const statusOf = (answer: RecordChatStatus | Promise<RecordChatStatus>) => vi.fn(async (_args: RecordChatRequest) => answer);

describe('what counts as a Chat to continue', () => {
  it('only a linked Chat with messages', async () => {
    const record: RecordChatRef = { kind: 'contact', id: 'ct-1' };
    expect(await readRecordChatContinues(statusOf(linked(true)), record)).toBe(true);
    for (const answer of [{ state: 'none' }, linked(false), { state: 'linked', chat_session_id: 'chat-1', has_messages: 'true' },
      { state: 'linked' }, null, 'linked', []] as unknown as RecordChatStatus[]) {
      expect(await readRecordChatContinues(statusOf(answer), record)).toBe(false);
    }
  });

  it('an older server, a failed read, or a caller that throws reads as no', async () => {
    const record: RecordChatRef = { kind: 'project', id: 'p-1' };
    const older = vi.fn(async () => { throw Object.assign(new Error('Unknown method'), { code: 'unknown_method' }); });
    expect(await readRecordChatContinues(older, record)).toBe(false);
    expect(await readRecordChatContinues(() => { throw new Error('closed'); }, record)).toBe(false);
  });

  it('asks the server about the record exactly as named', async () => {
    const status = statusOf(linked(true)), record: RecordChatRef = { kind: 'booking', id: 'b/二?' };
    await readRecordChatContinues(status, record);
    expect(status).toHaveBeenCalledExactlyOnceWith({ record });
  });
});

describe('a reader that shows one record at a time', () => {
  const a: RecordChatRef = { kind: 'commitment', id: 'a' }, b: RecordChatRef = { kind: 'commitment', id: 'b' };

  it('asks once for the record it shows, after rendering, and repaints only on a yes', async () => {
    const status = statusOf(linked(true)), changed = vi.fn();
    const shown = createRecordChatContinuation({ status, changed });
    expect(shown.continues(a)).toBe(false);
    expect(shown.continues(a)).toBe(false);
    expect(status).toHaveBeenCalledOnce();
    await settle();
    expect(changed).toHaveBeenCalledOnce();
    expect(shown.continues(a)).toBe(true);
    expect(status).toHaveBeenCalledOnce();

    const none = createRecordChatContinuation({ status: statusOf({ state: 'none' }), changed });
    none.continues(a); await settle();
    expect(none.continues(a)).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
  });

  it('asks again for another record and after a reset, and drops an answer for a record no longer shown', async () => {
    const first = hold<RecordChatStatus>(), changed = vi.fn();
    const status = vi.fn(async ({ record }: RecordChatRequest) => (record as { id: string }).id === 'a' ? first.promise : { state: 'none' as const });
    const shown = createRecordChatContinuation({ status, changed });
    shown.continues(a);
    shown.continues(b);
    first.resolve(linked(true)); await settle();
    expect(changed).not.toHaveBeenCalled();
    expect(shown.continues(b)).toBe(false);
    expect(status).toHaveBeenCalledTimes(2);

    shown.continues(a);
    expect(status).toHaveBeenCalledTimes(3);
    shown.reset();
    shown.continues(a);
    expect(status).toHaveBeenCalledTimes(4);
  });

  it('asks nothing without a status reader, and repaints nothing once disposed', async () => {
    const changed = vi.fn();
    expect(createRecordChatContinuation({ changed }).continues(a)).toBe(false);
    const held = hold<RecordChatStatus>(), shown = createRecordChatContinuation({ status: vi.fn(() => held.promise), changed });
    shown.continues(a); shown.dispose(); held.resolve(linked(true)); await settle();
    expect(changed).not.toHaveBeenCalled();
    expect(shown.continues(a)).toBe(false);
  });
});

describe('a calendar event', () => {
  const snapshot = (sourceId = 'event'): CalendarEventSnapshot => ({
    event: { record_id: `cal:local:${sourceId}`, source_id: sourceId, calendar_id: 'local', summary: 'Planning', updated_at: 1, description: '',
      location: '', start_at: Date.parse('2026-10-28T16:00:00Z'), end_at: Date.parse('2026-10-28T17:00:00Z'), timezone: 'UTC',
      is_all_day: false, status: 'confirmed', is_recurring: false },
    record: { record_id: `cal:local:${sourceId}`, source_id: sourceId, received_at: 1, modified_at: 1, size_bytes: 0, hot_fields: {} },
    resource_version: 'v1', incarnation: 'calendar-1', editable: false,
  });
  const chatLabel = (html: string): string => html.match(/<button[^>]*data-action="calendar-event-chat"[^>]*>([^<]*)<\/button>/u)?.[1] ?? '(none)';
  const setup = (status: (args: RecordChatRequest) => Promise<RecordChatStatus>, ask = true) => {
    const render = vi.fn();
    const surface = createCalendarEventSurface({ callers: { get: async ref => snapshot(ref.source_id) }, actionAttr: 'data-action', render,
      onSaved: vi.fn(), ...(ask ? { onAsk: vi.fn() } : {}), chatStatus: status });
    return { surface, render, open: (sourceId = 'event') => surface.open({ slug: 'local', source_id: sourceId }, `cal:local:${sourceId}`) };
  };

  it('says "Continue in Chat" once its Chat has history, asking about the same event the button opens', async () => {
    const status = statusOf(linked(true)), f = setup(status);
    await f.open();
    expect(chatLabel(f.surface.render())).toBe('Chat about this');
    const context = selectedCalendarEventContext({ slug: 'local', source_id: 'event' }, snapshot())!;
    expect(status).toHaveBeenCalledExactlyOnceWith({ record: calendarEventChatRecord(context) });
    expect(status.mock.calls[0]![0].record).toEqual({ kind: 'calendar_event', slug: 'local', record_id: 'cal:local:event', incarnation: 'calendar-1' });
    const painted = f.render.mock.calls.length;
    await settle();
    expect(f.render.mock.calls.length).toBe(painted + 1);
    expect(chatLabel(f.surface.render())).toBe('Continue in Chat');
    expect(status).toHaveBeenCalledOnce();
    await f.open();
    expect(chatLabel(f.surface.render())).toBe('Chat about this');
    expect(status).toHaveBeenCalledTimes(2);
    await settle();
    expect(chatLabel(f.surface.render())).toBe('Continue in Chat');
  });

  it('keeps "Chat about this" for no Chat, an empty one, and an older server, without repainting', async () => {
    for (const status of [statusOf({ state: 'none' }), statusOf(linked(false)),
      vi.fn(async () => { throw Object.assign(new Error('Unknown method'), { code: 'unknown_method' }); })]) {
      const f = setup(status);
      await f.open(); f.surface.render();
      const painted = f.render.mock.calls.length;
      await settle();
      expect(f.render.mock.calls.length).toBe(painted);
      expect(chatLabel(f.surface.render())).toBe('Chat about this');
    }
  });

  it('drops a late answer for an event no longer open, and asks nothing where it offers no Chat', async () => {
    const first = hold<RecordChatStatus>();
    const status = vi.fn(async ({ record }: RecordChatRequest) => (record as { record_id: string }).record_id === 'cal:local:event' ? first.promise : { state: 'none' as const });
    const f = setup(status);
    await f.open(); f.surface.render();
    await f.open('other'); f.surface.render();
    first.resolve(linked(true)); await settle();
    expect(chatLabel(f.surface.render())).toBe('Chat about this');

    const quiet = statusOf(linked(true)), g = setup(quiet, false);
    await g.open();
    expect(chatLabel(g.surface.render())).toBe('(none)');
    expect(quiet).not.toHaveBeenCalled();
  });

  it('names an event of a calendar connected again apart from the same event before it', () => {
    const before = calendarEventChatRecord({ slug: 'local', recordId: 'cal:local:event', incarnation: 'calendar-1' });
    const after = calendarEventChatRecord({ slug: 'local', recordId: 'cal:local:event', incarnation: 'calendar-2' });
    expect(recordChatIdentity(before)).not.toBe(recordChatIdentity(after));
    expect(calendarEventChatRecord({ slug: 'local', recordId: 'cal:local:event' })).toEqual({ kind: 'calendar_event', slug: 'local', record_id: 'cal:local:event' });
  });
});

describe('a commitment, a booking and a project', () => {
  const commitment: Commitment & { _kind: 'commitment' } = { _kind: 'commitment', id: 'promise/二?', source_id: 'recued.commitment',
    statement: 'Send the proposal', direction: 'outbound', promised_at: 100, lifecycle_state: 'pending', due_status: 'no_deadline',
    expiry_policy: 'indefinite', derivation: 'user_declared', state_changed_at: 100, lifecycle_changed_at: 100, due_status_changed_at: 100,
    created_at: 100, updated_at: 100, last_seen_at: 100, sync_state: 'live', conflict_policy: 'recued_wins', blocks_task_ids: [], blocks_project_ids: [] };
  const booking: Booking & { _kind: 'booking' } = { _kind: 'booking', id: 'consult/二?', title: 'Consultation', source_id: 'recued.booking',
    lifecycle_state: 'confirmed', state_changed_at: 100, created_at: 100, updated_at: 100, last_seen_at: 100, sync_state: 'live', conflict_policy: 'recued_wins' };
  const project: Extract<WorkEntity, { _kind: 'project' }> = { _kind: 'project', id: 'p/二?', title: 'Release', state: 'active', related_contact_ids: [],
    source_id: 'recued.project', created_at: 1, updated_at: 1, last_seen_at: 1, last_activity_at: 1, conflict_policy: 'recued_wins', sync_state: 'live' };
  const href = 'https://app.test/recued/#data';

  for (const entity of [commitment, booking, project]) {
    it(`a ${entity._kind}: asks about the record the button opens, then continues`, async () => {
      const status = statusOf(linked(true)), open = vi.fn(), changed = vi.fn();
      const get = vi.fn(async (): Promise<WorkEntityGetRpcResponse> => ({ entity }));
      const chat = createWorkRecordChat({ get, open, status, beforeLeave: () => true, changed, href: () => href });
      expect(chat.view(entity)).toMatchObject({ available: true, continues: false });
      await settle();
      expect(changed).toHaveBeenCalledOnce();
      expect(chat.view(entity).continues).toBe(true);
      expect(status).toHaveBeenCalledExactlyOnceWith({ record: { kind: entity._kind, id: entity.id } });
      await chat.ask(entity, () => true);
      expect(open.mock.calls[0]![0].reference.target).toMatchObject({ tab: entity._kind, id: entity.id });
      chat.reset();
      expect(chat.view(entity).continues).toBe(false);
      expect(status).toHaveBeenCalledTimes(2);
    });
  }

  it('asks nothing for a record it offers no Chat for, nor without the status reader', async () => {
    const status = statusOf(linked(true));
    const chat = createWorkRecordChat({ get: vi.fn(), open: vi.fn(), status, beforeLeave: () => true, changed: vi.fn(), href: () => href });
    expect(chat.view({ ...commitment, deleted_at: 200 })).toMatchObject({ available: false, continues: false });
    const unopenable = createWorkRecordChat({ get: vi.fn(), status, beforeLeave: () => true, changed: vi.fn(), href: () => href });
    expect(unopenable.view(booking)).toMatchObject({ available: false, continues: false });
    expect(status).not.toHaveBeenCalled();
    const older = createWorkRecordChat({ get: vi.fn(), open: vi.fn(), beforeLeave: () => true, changed: vi.fn(), href: () => href });
    expect(older.view(booking)).toMatchObject({ available: true, continues: false });
  });

  it('the project page passes its reader to its Chat button', async () => {
    const status = statusOf(linked(true)), changed = vi.fn();
    const model = createProjectCommunication({ project: () => project, active: () => true, blocked: () => false, beforeLeave: () => true,
      get: vi.fn(async () => ({ entity: project })), openMail: vi.fn(), openChat: vi.fn(), chatStatus: status,
      href: () => href, changed, focus: vi.fn(), focused: () => false });
    expect(model.view().chat).toMatchObject({ available: true, continues: false });
    await settle();
    expect(changed).toHaveBeenCalledOnce();
    expect(model.view().chat.continues).toBe(true);
    expect(status).toHaveBeenCalledExactlyOnceWith({ record: { kind: 'project', id: project.id } });
  });
});
