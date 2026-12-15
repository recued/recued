/** D-410 slice 10, the digest's third step, its second part (§8; §3.4, 9; §3.8) — the Packs page asks the server how many
 *  of the owner's own settings stand apart from Recued's proposals (`collection.operation.countOwnerSettings`). It gets
 *  the digest's own count, each setting written through the owner's own rpc as the pack's page writes it. The owner's
 *  alone, from a paired webclient; a pack that cannot be read refuses rather than give a smaller count; a server that
 *  keeps no settings says so. It reads only this server's own store and catalogs, so a pause leaves it open, and it is
 *  never in the MCP catalog. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, SERVER_RPC_METHOD_SET, isReservedLocalRpc,
  type IngredientManifest, type OpTermDeclaration, type OwnerSettingsCount,
} from '@recued/contracts';

import { makeContractHandlers } from '../contract-handler.js';
import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { countOwnerSettings } from '../owner-settings-count.js';
import { PAUSE_LOCAL_METHODS } from '../pause-rpc-local-methods.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { ensureSourceDependencyEntitySchema } from '../storage/source-dependency-entity-store.js';
import type { WsClient } from '../ws-server.js';

const METHOD = 'collection.operation.countOwnerSettings';
const PAY = 'acme/payouts';
/** A Pay out, which asks every time: Recued proposes 5. */
const TRANSFER = `${PAY}.pay`;
const payOut: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
} as OpTermDeclaration;
const payouts = {
  slug: PAY, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    pay: { operation_id: TRANSFER, risk_tier: 'write', approval: 'ask', terms: [payOut] },
    'bill.get': { operation_id: `${PAY}.bill.get`, risk_tier: 'read', approval: 'never' },
  },
} as unknown as IngredientManifest;
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;
const NONE: OwnerSettingsCount = { ranked_below: 0, lifted: 0, checks_off: 0, checks_in_place: 0, checks_added: 0 };

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = () => {
  const world = { unreadable: false };
  const getManifest = (slug: string): IngredientManifest | null => {
    if (world.unreadable) throw new Error('the catalog could not be read');
    return slug === PAY ? payouts : null;
  };
  const db = new Database(':memory:');
  dbs.push(db);
  ensureSourceDependencyEntitySchema(db);
  const store: ContractStore = createContractStore(db, { now: () => 1_764_000_000_000 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const ops = makeContractHandlers({ store, getManifest, listManifests: () => [payouts] } as never);
  const checks = makeOwnerCheckRpcHandlers({ store, getManifest, now: () => 7 });
  if (ops === undefined || ops === null || checks === undefined) throw new Error('no handlers');
  return {
    store, getManifest, world,
    count: (client: WsClient = owner) => checks.handlers[METHOD]({} as never, client),
    rank: (policy: Record<string, unknown>) => ops.handlers['collection.operation.upsertOwnerOverride'](
      { ingredient_id: PAY, operation_id: TRANSFER, policy } as never, undefined as never),
    turnOff: () => checks.handlers['collection.operation.upsertOwnerCheck'](
      { ingredient_id: PAY, operation_id: TRANSFER, check: { check_id: 'payee-off', name: 'No payee check', replaces: ['payee'] },
        confirm: true } as never, owner),
  };
};

describe("D-410 slice 10 — the Packs page's count of the owner's settings apart from Recued's proposals", () => {
  it("answers the owner's client with the digest's own count", async () => {
    const h = harness();
    expect(await h.count()).toEqual(NONE);
    await h.rank({ rank: 3, confirm_rank_below_proposal: true, lift: 'known', lift_on: 'owner_word', confirm_lift: true });
    await h.turnOff();
    const counted = await h.count();
    expect(counted).toEqual({ ...NONE, ranked_below: 1, lifted: 1, checks_off: 1 });
    expect(counted).toEqual(countOwnerSettings({ store: h.store, getManifest: h.getManifest }));
  });

  it("is the owner's alone: a Bridge, or a client the server did not pair, is refused", async () => {
    const h = harness();
    await expect(h.count({ instance_id: 'inst_1', client_kind: 'bridge' } as unknown as WsClient))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(h.count({ client_kind: 'webclient' } as unknown as WsClient)).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('a pack that cannot be read refuses, never a smaller count; a server that keeps no settings says so', async () => {
    const h = harness();
    await h.rank({ rank: 3, confirm_rank_below_proposal: true });
    expect(await h.count()).toEqual({ ...NONE, ranked_below: 1 });
    // Counting without the pack would say less than there is.
    h.world.unreadable = true;
    await expect(h.count()).rejects.toThrow('the catalog could not be read');

    const none = makeOwnerCheckRpcHandlers({ getManifest: () => null });
    await expect(none!.handlers[METHOD]({} as never, owner)).rejects.toMatchObject({ code: 'not_configured' });
  });

  it("is a server method, open while the server is paused (it reads only this server's own store), and never MCP's", () => {
    // The slice names it, so the server routes it.
    expect(makeOwnerCheckRpcHandlers({ getManifest: () => null })!.methods).toContain(METHOD);
    expect(SERVER_RPC_METHOD_SET.has(METHOD)).toBe(true);
    expect(PAUSE_LOCAL_METHODS.has(METHOD)).toBe(true);
    expect(isReservedLocalRpc(METHOD)).toBe(true);
  });
});
