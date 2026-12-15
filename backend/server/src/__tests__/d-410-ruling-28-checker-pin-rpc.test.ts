/** D-410 ruling 28 — `collection.mail.checker_pin.get` / `.set`: each mailbox read over IMAP and its pinned checker, as
 *  the owner's screen reads and changes them. Only an IMAP mailbox has a pin (Gmail's and Microsoft's checkers are
 *  known); exactly one of `start` and `forget`; owner-only, as an MCP reserved prefix. */
import Database from 'better-sqlite3';
import { MCP_RESERVED_RPC_PREFIXES } from '@recued/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCollectionHandlers } from '../collections/collection-handler.js';
import type { CollectionRegistry } from '../collections/registry.js';
import { createMailCheckerPinStore } from '../storage/mail-checker-pin-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const box = (slug: string, kind: 'imap' | 'gmail', accountEmail: string) => ({ platform: 'mail', slug, accountEmail, provider: { kind } });

const harness = (opts: { pins?: boolean } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const pins = createMailCheckerPinStore(db, () => 5_000);
  const boxes = [box('shop', 'imap', 'Shop@Owner.example'), box('work', 'gmail', 'me@owner.example'), box('bare', 'imap', '')];
  const slice = makeCollectionHandlers({
    registry: { list: () => boxes, get: () => undefined } as unknown as CollectionRegistry,
    ...(opts.pins === false ? {} : { mailCheckerPins: pins }),
  })!;
  const call = (method: string, args?: unknown): Promise<unknown> =>
    (slice.handlers as unknown as Record<string, (args: unknown, client: unknown) => Promise<unknown>>)[method]!(args, undefined);
  return { pins, slice, call };
};

describe('D-410 ruling 28 — an IMAP mailbox\'s pinned checker, over the rpc', () => {
  it('lists the IMAP mailboxes alone, each unpinned until the owner pins it', async () => {
    const { call, slice } = harness();
    expect(slice.methods).toEqual(expect.arrayContaining(['collection.mail.checker_pin.get', 'collection.mail.checker_pin.set']));
    expect(await call('collection.mail.checker_pin.get')).toEqual({ mailboxes: [
      { slug: 'shop', address: 'shop@owner.example', pin: { state: 'unpinned' } },
      { slug: 'bare', address: '', pin: { state: 'unpinned' } },
    ] });
  });

  it('start gives a code to send; forget drops the pin', async () => {
    const { call, pins } = harness();
    const started = await call('collection.mail.checker_pin.set', { slug: 'shop', start: true }) as { pin: { state: string; code: string } };
    expect(started).toMatchObject({ slug: 'shop', address: 'shop@owner.example', pin: { state: 'waiting' } });
    expect(started.pin.code).toMatch(/^\d{6}$/u);
    expect(pins.get('shop@owner.example')).toEqual(started.pin);
    expect(await call('collection.mail.checker_pin.set', { slug: 'shop', forget: true }))
      .toEqual({ slug: 'shop', address: 'shop@owner.example', pin: { state: 'unpinned' } });
  });

  it('refuses a mailbox that is not read over IMAP, one with no address, and anything but one of start and forget', async () => {
    const { call } = harness();
    await expect(call('collection.mail.checker_pin.set', { slug: 'work', start: true })).rejects.toMatchObject({ code: 'not_found' });
    await expect(call('collection.mail.checker_pin.set', { slug: 'nope', start: true })).rejects.toMatchObject({ code: 'not_found' });
    await expect(call('collection.mail.checker_pin.set', { slug: 'bare', start: true }))
      .rejects.toMatchObject({ code: 'failed_precondition' });
    for (const args of [{ slug: 'shop' }, { slug: 'shop', start: true, forget: true }, { start: true }, undefined]) {
      await expect(call('collection.mail.checker_pin.set', args)).rejects.toMatchObject({ code: 'bad_request' });
    }
  });

  it('without its store it says so; and no agent may reach it', async () => {
    const { call } = harness({ pins: false });
    await expect(call('collection.mail.checker_pin.get')).rejects.toMatchObject({ code: 'not_configured' });
    expect(MCP_RESERVED_RPC_PREFIXES).toContain('collection.mail.checker_pin.');
  });
});
