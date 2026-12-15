/** D-408 slice 4 — a reply watch that prepares the answer in the thread's Chat: once, read-only, with an alert that
 *  links to the Chat once it has answered and names the reply it read. Through the real reply-watch service and
 *  stores, with the Chat faked at its edges (link, send, answered). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationBlock } from '@recued/notification';
import { createMailFollowUpFixture } from './fixtures/mail-follow-up-fixture.js';
import {
  createMailFollowUpReplyPrepareRuntime, createMailFollowUpReplyPrepareStore, MAIL_REPLY_PREPARE_ANSWER_MAX_MS, MAIL_REPLY_PREPARE_MESSAGE,
} from '../mail-follow-up-reply-prepare.js';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

type Fixture = ReturnType<typeof createMailFollowUpFixture>;
/** `before` runs once the watch exists and before the store is made, as an older server's rows would be there. */
const setup = async (prepare = true, before?: (db: Fixture['db'], watchId: string) => void) => {
  const f = createMailFollowUpFixture(); cleanup.push(f.dispose);
  const request = { ...f.request(), ...(prepare ? { prepare_in_chat: true } : {}) };
  const watch = await f.service.start(request, 'paired-owner');
  before?.(f.db, watch.id);
  const preps = createMailFollowUpReplyPrepareStore(f.db);
  const send = vi.fn(async () => ({ turn_id: 'turn-1' }));
  const notify = vi.fn<NotificationBlock['notify']>(async () => {});
  let answered = false, quiet = false, running = true, ownerValid = true, held = false;
  const heldAsked: unknown[] = [];
  const runtime = createMailFollowUpReplyPrepareRuntime({ store: preps, service: f.service, now: f.now, send, notifier: { notify },
    threadHeld: (reply) => { heldAsked.push(reply); return held; },
    auditLog: { async logActivity() {} }, isQuiet: () => quiet, canRun: () => running, getPublicBaseUrl: () => 'https://owner.example.test/',
    validateOwner: async () => { if (!ownerValid) throw new Error('Revoked.'); return () => { if (!ownerValid) throw new Error('Revoked.'); }; },
    threadChat: async () => ({ chat_session_id: 'chat-1', title: 'Acme' }),
    answered: async () => answered });
  return { ...f, request, watch, preps, send, notify, runtime,
    answered: (value: boolean) => { answered = value; }, quiet: (value: boolean) => { quiet = value; },
    running: (value: boolean) => { running = value; }, ownerValid: (value: boolean) => { ownerValid = value; },
    held: (value: boolean) => { held = value; }, heldAsked };
};
const receive = async (f: Awaited<ReturnType<typeof setup>>) => { f.add(); return f.service.check(f.watch.id); };

describe('preparing a reply in the thread\'s Chat', () => {
  it('starts one turn with the reply attached, then alerts with the Chat\'s link once it has answered, after quiet hours', async () => {
    const f = await setup(); const replied = await receive(f);
    await f.runtime.tick();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send).toHaveBeenCalledWith({ session_id: 'chat-1', title: 'Acme', message: MAIL_REPLY_PREPARE_MESSAGE, reply: replied.reply_ref });
    expect(f.notify).not.toHaveBeenCalled();
    await f.runtime.tick();
    expect(f.send).toHaveBeenCalledTimes(1);
    f.answered(true); f.quiet(true);
    await f.runtime.tick();
    expect(f.notify).not.toHaveBeenCalled();
    f.quiet(false);
    await f.runtime.tick(); await f.runtime.tick();
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(f.notify.mock.calls[0]![0]).toMatchObject({ title: 'Reply ready to review', link_url: 'https://owner.example.test/#chat/session/chat-1' });
    // The reply the turn read, by its ids only, so the owner's Telegram or Slack reply to the alert reads it (slice 7b).
    expect(f.notify.mock.calls[0]![0].mail_ref).toEqual({ slug: replied.reply_ref!.slug, record_id: replied.reply_ref!.record_id });
    expect(f.notify.mock.calls[0]![2]).toMatchObject({ ui_link_url: '#chat/session/chat-1' });
    expect(f.preps.get(f.watch.id)).toMatchObject({ state: 'notified', chat_session_id: 'chat-1', turn_id: 'turn-1' });
  });

  it('upgrades a 26.11.28 table to a new one\'s columns, and a preparation it kept alerts naming no reply', async () => {
    // The table as 26.11.28 made it, holding an answered preparation whose alert has not gone out.
    const f = await setup(true, (db, watchId) => {
      db.exec(`CREATE TABLE mail_follow_up_reply_preparations (
        watch_id TEXT PRIMARY KEY REFERENCES mail_follow_ups(id) ON DELETE CASCADE,
        reply_key TEXT NOT NULL, state TEXT NOT NULL, chat_session_id TEXT, turn_id TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      )`);
      db.prepare(`INSERT INTO mail_follow_up_reply_preparations (watch_id,reply_key,state,chat_session_id,turn_id,created_at,updated_at)
        VALUES (?,'26.11.28-key','answered','chat-1','turn-1',0,0)`).run(watchId);
    });
    const columns = (db: Fixture['db']) =>
      (db.prepare('PRAGMA table_info(mail_follow_up_reply_preparations)').all() as { name: string; type: string }[])
        .map(column => `${column.name} ${column.type}`);
    expect(columns(f.db)).toEqual(columns((await setup()).db));
    await receive(f);
    await f.runtime.tick();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(f.notify.mock.calls[0]![0]).toMatchObject({ title: 'Reply ready to review', link_url: 'https://owner.example.test/#chat/session/chat-1' });
    expect(f.notify.mock.calls[0]![0]).not.toHaveProperty('mail_ref');
    expect(f.preps.get(f.watch.id)).toMatchObject({ state: 'notified', reply_slug: null, reply_record_id: null });
  });

  it('does nothing for a watch not set to prepare, while paused, or once the owner who turned it on is revoked', async () => {
    const off = await setup(false); await receive(off);
    await off.runtime.tick(); expect(off.send).not.toHaveBeenCalled();

    const f = await setup(); await receive(f);
    f.running(false); await f.runtime.tick();
    f.running(true); f.ownerValid(false); await f.runtime.tick();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.preps.get(f.watch.id)).toBeUndefined();
    f.ownerValid(true); await f.runtime.tick();
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('D-410 slice 3 — stands down for a reply whose thread an AI automation works: no turn, no alert, not later either', async () => {
    const f = await setup(); const replied = await receive(f);
    f.held(true);
    await f.runtime.tick();
    expect(f.heldAsked).toEqual([replied.reply_ref]);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.preps.get(f.watch.id)).toMatchObject({ state: 'skipped' });
    // The automation answers this reply; the watch's preparation of it does not start once the thread is free.
    f.held(false); f.answered(true);
    await f.runtime.tick(); await f.runtime.tick();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('never retries a turn that failed to start, and gives up an answer that never comes', async () => {
    const f = await setup(); await receive(f);
    f.send.mockRejectedValueOnce(new Error('Queue full.'));
    await f.runtime.tick(); await f.runtime.tick();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.preps.get(f.watch.id)).toMatchObject({ state: 'failed' });

    const g = await setup(); await receive(g);
    await g.runtime.tick();
    g.time(g.now() + MAIL_REPLY_PREPARE_ANSWER_MAX_MS + 1);
    await g.runtime.tick();
    expect(g.preps.get(g.watch.id)).toMatchObject({ state: 'failed' });
    g.answered(true); await g.runtime.tick();
    expect(g.notify).not.toHaveBeenCalled();
  });

  it('keeps the preference with the paired owner who set it, and keeps earlier save requests\' keys', async () => {
    const f = await setup(false);
    // The same request with the option is a different save; without it, the same watch.
    await expect(f.service.start({ ...f.request, prepare_in_chat: true }, 'paired-owner')).rejects.toMatchObject({ code: 'conflict' });
    expect(await f.service.start(f.request, 'paired-owner')).toEqual(f.watch);
    const on = await f.service.setReplyPreparation({ id: f.watch.id, expected_revision: f.watch.revision, enabled: true }, () => {}, 'phone-owner');
    expect(on).toMatchObject({ prepare_in_chat: true, revision: f.watch.revision + 1 });
    expect(await f.store.get(f.watch.id)).toMatchObject({ owner_token_id: 'paired-owner', reply_preparation_owner_token_id: 'phone-owner' });
    expect(f.db.prepare('SELECT prepare_in_chat FROM mail_follow_ups WHERE id=?').get(f.watch.id)).toEqual({ prepare_in_chat: 1 });
    expect(JSON.stringify(f.db.prepare('SELECT * FROM mail_follow_ups').get())).not.toContain('phone-owner');
    await expect(f.service.setReplyPreparation({ id: f.watch.id, expected_revision: 0, enabled: false })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
