/** D-408 slice 8 — which replies ask for the owner's answer, and the Chat's switch. Over the real mail-work service,
 *  its store and a real mail table: a reply counts when it is incoming, addressed to the mailbox (To, not only Cc),
 *  from someone else, carries no automatic-reply, list or delivery-report marks, and arrived after the last one
 *  handled; the switch is the owner's, from a paired webclient, for a Chat that follows email. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { CollectionRecord } from '@recued/contracts';

import { createCollectionTable } from '../collections/table.js';
import { createMailThreadReplyPrepareStore } from '../mail-thread-reply-prepare.js';
import { makeMailWorkRpcHandlers } from '../mail-work-rpc-handler.js';
import { createMailWorkService } from '../mail-work-service.js';
import { createMailWorkStore } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import type { WsClient } from '../ws-server.js';

const record = (record_id: string, received_at: number, hot: Record<string, unknown>): CollectionRecord => ({
  record_id, source_id: `src-${record_id}`, received_at, modified_at: received_at, size_bytes: 40,
  hot_fields: { subject: 'Lease renewal', thread_id: 'T', direction: 'inbound', from: 'Anna Keller <anna@example.com>',
    to: ['Owner <owner@example.com>'], cc: [], reply_automation: 'v1:unmarked', ...hot },
  body_inline: `Body of ${record_id}`,
});

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

const fixture = async () => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  const table = createCollectionTable({ db, platform: 'mail', slug: 'gmail' });
  const gmail = { ...table, platform: 'mail' as const, slug: 'gmail', findReplyOriginal: () => null };
  const mailboxes = { get: (platform: string, slug: string) => platform === 'mail' && slug === 'gmail' ? gmail : undefined,
    list: () => [gmail] };
  const replyPrepare = createMailThreadReplyPrepareStore(db, () => 1_000);
  const service = createMailWorkService({
    store: createMailWorkStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(12))), registry: mailboxes,
    mailboxIncarnation: slug => `enrolled:${slug}`, body: async row => row.body_inline ?? null,
    mailboxAddress: slug => (slug === 'gmail' ? 'owner@example.com' : null), replyPrepare,
  });
  table.upsert(record('sent', 1, { direction: 'outbound', from: 'owner@example.com', to: ['anna@example.com'],
    rfc_message_id: 'sent@example.test' }));
  const link = await service.threadChat({ email: { slug: 'gmail', record_id: 'sent' } });
  if (link.state !== 'ready') throw new Error('Expected a linked Chat');
  return { table, service, replyPrepare, chat: link.chat_session_id };
};

describe('D-408 slice 8 — the replies that ask for the owner', () => {
  it('are incoming, addressed to the mailbox, from someone else, unmarked and newer; newest first', async () => {
    const f = await fixture();
    for (const row of [
      record('personal', 30, {}),
      record('second', 40, { to: ['owner@example.com', 'bob@example.com'] }),
      record('cc-only', 50, { to: ['bob@example.com'], cc: ['owner@example.com'] }),
      record('automatic', 51, { reply_automation: 'v1:automatic' }),
      record('list', 52, { reply_automation: 'v1:unknown' }),
      record('unclassified', 53, { reply_automation: undefined }),
      record('from-owner', 54, { from: 'Owner <owner@example.com>' }),
      record('outgoing', 55, { direction: 'outbound' }),
      record('earlier', 8, {}),
      record('other-thread', 56, { thread_id: 'U' }),
    ]) f.table.upsert(row);
    const replies = await f.service.newRepliesForChat(f.chat, 10);
    expect(replies.map(reply => reply.record_id)).toEqual(['second', 'personal']);
    expect(replies[0]).toEqual({ slug: 'gmail', record_id: 'second', source_id: 'src-second', received_at: 40,
      incarnation: 'enrolled:gmail' });
    expect(await f.service.newRepliesForChat(f.chat, 40)).toEqual([]);
    expect(await f.service.newRepliesForChat('no-such-chat', 0)).toEqual([]);
  });
});

describe('D-408 slice 8 — the Chat\'s switch', () => {
  it('turns on for a Chat that follows email, shows in its header, and turns off', async () => {
    const f = await fixture();
    await expect(f.service.setReplyPrepare({ session_id: f.chat, enabled: true }, 'token-1'))
      .resolves.toEqual({ enabled: true, today: 0, limit: 3 });
    expect(f.replyPrepare.get(f.chat)).toMatchObject({ enabled_by: 'token-1' });
    await expect(f.service.chatThreads({ session_id: f.chat })).resolves.toMatchObject({
      reply_prepare: { enabled: true, today: 0, limit: 3 } });
    await expect(f.service.setReplyPrepare({ session_id: f.chat, enabled: false }, 'token-1'))
      .resolves.toEqual({ enabled: false, today: 0, limit: 3 });
    expect(f.replyPrepare.get(f.chat)).toBeUndefined();
  });

  it('⛔ refuses a Chat that follows no email, and an answer that is not yes or no', async () => {
    const f = await fixture();
    await expect(f.service.setReplyPrepare({ session_id: 'plain-chat', enabled: true }, 'token-1'))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(f.service.setReplyPrepare({ session_id: f.chat, enabled: 'yes' } as never, 'token-1'))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect(f.replyPrepare.list()).toEqual([]);
  });

  it('⛔ is the paired owner\'s: the call needs a paired webclient\'s token, which it keeps', async () => {
    const f = await fixture();
    const set = makeMailWorkRpcHandlers(f.service)!.handlers['mail.work.reply_prepare.set'];
    const paired = { instance_id: 'browser-1', client_kind: 'webclient', client_token_id: 'token-7' } as WsClient;
    await expect(set({ session_id: f.chat, enabled: true }, { ...paired, client_kind: 'bridge' } as WsClient))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(set({ session_id: f.chat, enabled: true }, { ...paired, client_token_id: undefined } as WsClient))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(set({ session_id: f.chat, enabled: true }, paired)).resolves.toMatchObject({ enabled: true });
    expect(f.replyPrepare.get(f.chat)).toMatchObject({ enabled_by: 'token-7' });
  });
});
