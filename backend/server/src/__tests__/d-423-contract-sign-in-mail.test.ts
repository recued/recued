/** D-423 — the setting on an app's contract (`sign_in_mail`), and what its page says beside it: a new app starts with "is told
 *  to ask me first", one from before keeps what it had, and the page counts the owner's own sign-in emails
 *  (`sign-in-mail-view.ts`). */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { D165_CONTRACT_SCHEMA, isReservedLocalRpc, signInMailChoice, type CollectionListQuery, type CollectionRecord } from '@recued/contracts';

import { makeContractHandlers } from '../contract-handler.js';
import { createSignInMailPage } from '../sign-in-mail-view.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractStore } from '../storage/contract-store.js';
import type { WsClient } from '../ws-server.js';

const NOW = Date.UTC(2026, 11, 24), DAY = 86_400_000;
const CLIENT = { display_name: 'My browser' } as WsClient;

const contracts = () => {
  const store = createContractStore(new Database(':memory:'), { now: () => NOW });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const broadcast = vi.fn();
  let seq = 0;
  const definitions = createContractDefinitionStore(store);
  const page = vi.fn(async () => ({ reads_mail: true, sign_in_mail: 'ask_first' as const, found: { emails: 14, days: 30 } }));
  const call = async (method: string, args: unknown, deps: object = { signInMail: { view: page } }): Promise<Record<string, unknown>> => {
    const { handlers } = makeContractHandlers({ store, getManifest: () => null, listManifests: () => [], now: () => NOW, newContractId: () => `ct_${String(++seq)}`, broadcast, ...deps })!;
    return (handlers as never as Record<string, (args: unknown, client: WsClient) => Promise<Record<string, unknown>>>)[method]!(args, CLIENT);
  };
  const mint = (more: object = {}) => call('collection.contract.mintContract', { display_name: 'Claude', scope: {}, ...more });
  return { definitions, broadcast, call, mint, page };
};

describe('D-423 — what an app is told, on its contract', () => {
  it('a new app starts with the line; the owner may start it without', async () => {
    const { mint, definitions } = contracts();
    expect(await mint()).toMatchObject({ sign_in_mail: 'ask_first' });
    expect(await mint({ sign_in_mail: 'may_use' })).toMatchObject({ sign_in_mail: 'may_use' });
    await expect(mint({ sign_in_mail: 'off' })).rejects.toMatchObject({ code: 'bad_request' });
    // What a customer of the owner's agrees to is not about the owner's mail.
    expect(await mint({ grant_kind: 'customer_template' })).not.toHaveProperty('sign_in_mail');
    // The boot gives an old key its row with this store, and says nothing: that app keeps what it had.
    const old = definitions.mint({ minted_by: 'boot', display_name: 'Old app', scope: {} });
    expect([old.sign_in_mail, signInMailChoice(old)]).toEqual([undefined, 'may_use']);
  });

  it('is changed in place, for a contract that still stands, and every open page hears of it', async () => {
    const { mint, call, broadcast, definitions } = contracts();
    const { contract_id } = await mint() as { contract_id: string };
    broadcast.mockClear();
    expect(await call('collection.contract.setSignInMail', { contract_id, sign_in_mail: 'may_use' })).toMatchObject({ contract_id, sign_in_mail: 'may_use' });
    expect(definitions.get(contract_id)).toMatchObject({ display_name: 'Claude', sign_in_mail: 'may_use' });
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ kind: 'contract.contract_definition_changed', op: 'update', contract_id }));
    await expect(call('collection.contract.setSignInMail', { contract_id, sign_in_mail: 'never' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call('collection.contract.setSignInMail', { contract_id: 'gone', sign_in_mail: 'may_use' })).rejects.toMatchObject({ code: 'not_found' });
    const template = await mint({ grant_kind: 'customer_template' }) as { contract_id: string };
    await expect(call('collection.contract.setSignInMail', { contract_id: template.contract_id, sign_in_mail: 'may_use' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('⛔ belongs to the owner’s own page: no app can read or change it', () => {
    expect(['collection.contract.setSignInMail', 'collection.contract.signInMail'].map((method) => isReservedLocalRpc(method))).toEqual([true, true]);
  });

  it('is read with what the page says beside it, and is not there on a server that reads no mail', async () => {
    const { call, page } = contracts();
    expect(await call('collection.contract.signInMail', { contract_id: 'ct_9' })).toEqual({ reads_mail: true, sign_in_mail: 'ask_first', found: { emails: 14, days: 30 } });
    expect(page).toHaveBeenCalledWith('ct_9');
    await expect(call('collection.contract.signInMail', { contract_id: 'ct_9' }, {})).rejects.toMatchObject({ code: 'not_configured' });
    await expect(call('collection.contract.signInMail', { contract_id: 'ct_9' }, { signInMail: { view: async () => null } })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('D-423 — how many such emails came lately', () => {
  const email = (id: string, at: number, subject: string, body_inline: string, direction = 'inbound'): CollectionRecord => ({ record_id: id, source_id: id, received_at: at,
    modified_at: at, size_bytes: 1, body_inline, hot_fields: { subject, from: 'x', direction } });
  const code = (id: string, at: number, direction?: string) => email(id, at, 'Your sign-in code', 'Your sign-in code is 482915.', direction);
  /** As the store lists: newest first, by time and then by id. */
  const mailbox = (slug: string, rows: CollectionRecord[]) => {
    const list = vi.fn((query: CollectionListQuery) => rows
      .filter((row) => row.received_at >= (query.since ?? 0) && (query.before === undefined || row.received_at < query.before.received_at
        || (row.received_at === query.before.received_at && row.record_id < query.before.record_id)))
      .sort((a, b) => b.received_at - a.received_at || (a.record_id < b.record_id ? 1 : -1)).slice(0, query.limit));
    return { platform: 'mail' as const, slug, list };
  };
  const pageOver = (mailboxes: ReturnType<typeof mailbox>[], over: Partial<Parameters<typeof createSignInMailPage>[0]> = {}) => {
    const store = createContractStore(new Database(':memory:')), definitions = createContractDefinitionStore(store);
    const { contract_id } = definitions.mint({ minted_by: 'user:1', display_name: 'Claude', scope: {}, sign_in_mail: 'ask_first' });
    return { contract_id, definitions, page: createSignInMailPage({ contract: (id) => definitions.get(id), mayReadMail: () => true, mailboxes: () => mailboxes, now: () => NOW, ...over }) };
  };

  it('counts what came in, in every mailbox, over 30 days', async () => {
    const work = mailbox('work', [code('a', NOW - DAY), code('sent', NOW - DAY, 'outbound'), email('b', NOW - 2 * DAY, 'Lunch', 'Friday at 12:30?'), code('old', NOW - 31 * DAY)]);
    const home = mailbox('home', [code('c', NOW - 29 * DAY), email('d', NOW - DAY, 'Reset your password', 'Set a new password here: https://login.example/x')]);
    const { page, contract_id } = pageOver([work, home]);
    expect(await page.view(contract_id)).toEqual({ reads_mail: true, sign_in_mail: 'ask_first', found: { emails: 3, days: 30 } });
  });

  it('reads on past the first page of mail, and in a very full mailbox says how many days it counted', async () => {
    const many = Array.from({ length: 450 }, (_, at) => (at % 45 === 0 ? code(`m${String(1_000 + at)}`, NOW - at * 60_000) : email(`m${String(1_000 + at)}`, NOW - at * 60_000, 'Lunch', 'Friday?')));
    const some = pageOver([mailbox('work', many)]);
    expect((await some.page.view(some.contract_id))!.found).toEqual({ emails: 10, days: 30 });
    const full = pageOver([mailbox('work', Array.from({ length: 9_000 }, (_, at) => email(`m${String(10_000 + at)}`, NOW - at * 4 * 60_000, 'Lunch', 'Friday?')))]);
    // 3,000 emails, one every four minutes: eight days.
    expect((await full.page.view(full.contract_id))!.found).toEqual({ emails: 0, days: 8 });
  });

  it('counts once an hour, and again when a mailbox is added', async () => {
    let now = NOW;
    const work = mailbox('work', [code('a', NOW - DAY)]), boxes = [work];
    const { page, contract_id } = pageOver(boxes, { now: () => now });
    await page.view(contract_id); await page.view(contract_id);
    expect(work.list).toHaveBeenCalledTimes(1);
    boxes.push(mailbox('home', [code('b', NOW - DAY)]));
    expect((await page.view(contract_id))!.found!.emails).toBe(2);
    now += 2 * 3_600_000;
    await page.view(contract_id);
    expect(work.list).toHaveBeenCalledTimes(3);
  });

  it('says nothing of mail to a contract that cannot read it, or that ended', async () => {
    const work = mailbox('work', [code('a', NOW - DAY)]);
    const { page, contract_id } = pageOver([work], { mayReadMail: () => false });
    expect(await page.view(contract_id)).toEqual({ reads_mail: false, sign_in_mail: 'ask_first' });
    const ended = pageOver([work]);
    ended.definitions.revoke(ended.contract_id, 'done');
    expect(await ended.page.view(ended.contract_id)).toMatchObject({ reads_mail: false });
    expect(await ended.page.view('nobody')).toBeNull();
    expect(work.list).not.toHaveBeenCalled();
  });

  it('a count that fails costs the page its number, never its line; the next look counts again', async () => {
    const work = mailbox('work', [code('a', NOW - DAY)]);
    work.list.mockImplementationOnce(() => { throw new Error('locked'); });
    const { page, contract_id } = pageOver([work]);
    expect(await page.view(contract_id)).toEqual({ reads_mail: true, sign_in_mail: 'ask_first' });
    expect((await page.view(contract_id))!.found).toEqual({ emails: 1, days: 30 });
    const none = pageOver([]);
    expect(await none.page.view(none.contract_id)).toEqual({ reads_mail: true, sign_in_mail: 'ask_first' });
  });
});
