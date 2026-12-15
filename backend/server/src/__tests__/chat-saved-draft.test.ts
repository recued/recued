import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { makeChatHandlers } from '../chat-handler.js';

const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'draft-fixture' };
const phone = { client_kind: 'webclient', instance_id: 'phone' } as never;
const laptop = { client_kind: 'webclient', instance_id: 'laptop' } as never;
const target = { session_id: 'conversation' };
const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

const fixture = (path = ':memory:') => {
  const db = new Database(path);
  ensureChatSchema(db);
  const getKey = () => new Uint8Array(32).fill(87);
  const store = createChatStore(db, getKey);
  if (!store.getSession(target.session_id)) store.createSession({ id: target.session_id });
  const emit = vi.fn();
  const raw = createChatOrchestrator({
    chatStore: store, selfSignature: signature, broadcast: { emit },
    registry: { list: () => [], listByTier: () => [], getByName: () => null,
      dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} },
  });
  const orchestrator = withQueuedChatTurns(raw, { db, store, getKey, isPaused: () => true, broadcast: { emit } });
  const rpc = makeChatHandlers({ store, orchestrator, selfSignature: signature, broadcast: { emit } })!.handlers;
  const close = () => { orchestrator.turnQueue!.close(); if (db.open) db.close(); };
  cleanup.push(close);
  return { db, rpc, store, close, emit,
    queue: () => orchestrator.turnQueue!.snapshot(target.session_id),
    save: (text: string, expected_revision: string | null = null, client = phone) =>
      rpc['chat.draft.save']({ ...target, expected_revision, content: { text } }, client),
  };
};

describe('Saved Chat drafts', () => {
  it('keeps the complete draft private and readable after reopening SQLite from another paired client', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-saved-chat-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'chat.db');
    const a = fixture(path);
    const content = { text: '  Prepare a reply for the order.\n', record_context: 'Exact project context',
      reply_to_message_id: 'the-reply-target' };
    const input = { ...target, expected_revision: null, content };
    await expect(a.rpc['chat.draft.save'](input, { instance_id: 'agent', client_kind: 'cli' } as never))
      .rejects.toMatchObject({ code: 'unauthorized' });
    const saved = await a.rpc['chat.draft.save'](input, phone);
    const row = a.db.prepare('SELECT content_encrypted FROM chat_saved_drafts WHERE session_id = ?')
      .get(target.session_id) as { content_encrypted: string };
    expect(saved).toMatchObject({ status: 'applied', draft: { ...target, ...content } });
    expect(row.content_encrypted).not.toContain(content.text.trim());
    expect(Buffer.from(row.content_encrypted, 'base64').toString('utf8')).not.toBe(JSON.stringify(content));
    expect(await a.store.listMessages(target.session_id)).toHaveLength(0);
    expect((await a.queue()).turns).toHaveLength(0);
    a.close();
    const b = fixture(path);
    await expect(b.rpc['chat.draft.get'](target, { instance_id: null, client_kind: 'webclient' } as never))
      .rejects.toMatchObject({ code: 'unauthorized' });
    expect(await b.rpc['chat.draft.get'](target, laptop)).toEqual({ draft: saved.draft });
    b.store.createSession({ id: 'unrelated' });
    expect(await b.rpc['chat.draft.get']({ session_id: 'unrelated' }, laptop)).toEqual({ draft: null });
    b.store.deleteSession(target.session_id);
    b.store.createSession({ id: target.session_id });
    expect(await b.rpc['chat.draft.get'](target, laptop)).toEqual({ draft: null });
  });

  it('guards a saved read-only draft when a client resumes it without the mode', async () => {
    const f = fixture();
    const initial = await f.rpc['chat.draft.save']({
      ...target, expected_revision: null, content: { text: 'Read the customer thread.', read_only: true },
    }, phone);
    const edited = await f.save('Read the updated customer thread.', initial.draft!.revision, laptop);
    expect(edited.draft).toMatchObject({ read_only: true });
    const send = { ...target, message: edited.draft!.text, submission_id: 'submission', picker_state: { current: 'self' },
      saved_draft_revision: edited.draft!.revision };
    await expect(f.rpc['chat.send'](send, laptop)).rejects.toMatchObject({ code: 'bad_request' });
    expect((await f.queue()).turns).toEqual([]);
    expect(await f.rpc['chat.draft.get'](target, laptop)).toEqual({ draft: edited.draft });

    const accepted = await f.rpc['chat.send_read_only'](send, phone);
    const withdrawn = await f.rpc['chat.turn.withdraw']({ ...target, turn_id: accepted.turn_id }, laptop);
    expect(withdrawn).toMatchObject({ read_only: true, message: send.message });
    expect(await f.rpc['chat.draft.get'](target, laptop)).toEqual({ draft: null });
  });

  it('requires the latest revision to replace or discard a draft and reports the conflicting version', async () => {
    const f = fixture();
    const first = await f.save('First device version');
    const revision = first.draft!.revision;
    const edits = await Promise.all([f.save('Phone edit', revision), f.save('Laptop edit', revision, laptop)]);
    const applied = edits.find(edit => edit.status === 'applied')!;
    expect(edits.filter(edit => edit.status === 'applied')).toHaveLength(1);
    expect(edits.find(edit => edit.status === 'conflict')?.draft).toEqual(applied.draft);
    const discard = (expected_revision: string) => f.rpc['chat.draft.discard']({ ...target, expected_revision }, laptop);
    expect(await discard(revision)).toEqual({ status: 'conflict', draft: applied.draft });
    expect(await discard(applied.draft!.revision)).toEqual({ status: 'applied', draft: null });
    expect(await discard(applied.draft!.revision)).toEqual({ status: 'applied', draft: null });
    expect(f.emit).toHaveBeenCalledWith({ kind: 'chat.session_changed', ...target, field: 'composer_draft', value: true });
  });

  it('consumes only an admitted revision and recovers the same send receipt after a duplicate request', async () => {
    const f = fixture();
    const first = await f.save('Draft to send');
    const revision = first.draft!.revision;
    const base = { ...target, message: 'Draft to send', picker_state: { current: 'self' },
      saved_draft_revision: revision, submission_id: 'send-draft' };
    await expect(f.rpc['chat.send']({ ...base, reply_to_message_id: 'missing' }, phone))
      .rejects.toMatchObject({ code: 'not_found' });
    expect(await f.rpc['chat.draft.get'](target, laptop)).toEqual({ draft: first.draft });
    const newer = await f.save('Newer edit', revision, laptop);
    await expect(f.rpc['chat.send'](base, phone)).rejects.toMatchObject({ code: 'conflict' });
    expect((await f.queue()).turns).toHaveLength(0);
    expect(await f.rpc['chat.draft.get'](target, phone)).toEqual({ draft: newer.draft });
    const confirmed = { ...base, message: 'Newer edit', saved_draft_revision: newer.draft!.revision };
    const accepted = await f.rpc['chat.send'](confirmed, laptop);
    expect(await f.rpc['chat.draft.get'](target, phone)).toEqual({ draft: null });
    const next = await f.save('A separate unsent draft');
    expect(await f.rpc['chat.send'](confirmed, laptop)).toMatchObject({ turn_id: accepted.turn_id, disposition: 'replayed' });
    await f.rpc['chat.send']({ ...target, message: 'An unrelated message', submission_id: 'unrelated',
      picker_state: { current: 'self' } }, phone);
    expect(await f.rpc['chat.draft.get'](target, phone)).toEqual({ draft: next.draft });
    expect((await f.queue()).turns.map(turn => turn.message)).toEqual(['Newer edit', 'An unrelated message']);
  });
});
