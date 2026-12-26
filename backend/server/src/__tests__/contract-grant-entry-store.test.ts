/** Grant-foundation slice 3 (D-187 amendment `693b7d03`) — the unified
 *  `contract_grant` store + the store-backed resolver + the `contract.grant.*` rpc
 *  handlers.
 *
 *  Pins the fail-closed grant substrate: three-state read (`true` grant / `false`
 *  explicit revoke / `undefined` no-row), an explicit `false` REVOKE is a stored row
 *  that survives (the boot-reconcile invariant), empty-id guards block the whole-scope
 *  cross-contract bleed, dotted/slashed `entry_key`s key safely without bleeding across
 *  the `.` segment boundary, the transpose `listForEntry`, and the rpc paired-client
 *  gate + validation. */

import Database from 'better-sqlite3';
import {
  collectionGrantEntry, ENRICHMENT_REGISTRY, KERNEL_OP_REGISTRY, primitiveGrantEntry, READABLE_COLLECTIONS, recipeGrantEntry,
  SITUATION_HISTORY_COLLECTIONS, situationHistoryGrantEntry, TIER1_TOOL_NAMES,
} from '@recued/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import {
  createContractGrantEntryStore,
  packsSharing,
  type ContractGrantEntryStore,
} from '../storage/contract-grant-entry-store.js';
import { createGrantEntryResolver } from '../contract-grant-resolve.js';
import {
  handleContractGrantRead,
  handleContractGrantReadByEntry,
  handleContractGrantWrite,
} from '../contract-grant-handler.js';

const NOW = 1_700_000_000_000;
const OWNER = 'user_self';
const DOOR = 'door';
const OP = 'core.mail.send';
const PACK_OP = 'recued-core/hubspot.deal.read';
const TOPIC_ENTRY = 'enrichment.embedding';

let db: Database.Database;
let contractStore: ContractStore;
let store: ContractGrantEntryStore;

beforeEach(() => {
  db = new Database(':memory:');
  contractStore = createContractStore(db, { now: () => NOW });
  store = createContractGrantEntryStore(contractStore);
});

afterEach(() => {
  db.close();
});

describe('contract_grant store — three-state read', () => {
  it('absent ⇒ undefined; grant ⇒ true; revoke ⇒ false', () => {
    expect(store.get(DOOR, OP)).toBeUndefined();
    store.set(DOOR, OP, true, NOW);
    expect(store.get(DOOR, OP)).toBe(true);
    store.set(DOOR, OP, false, NOW);
    expect(store.get(DOOR, OP)).toBe(false);
  });

  it('an explicit false REVOKE is a STORED row (survives — the boot-reconcile invariant)', () => {
    store.set(OWNER, OP, false, NOW);
    // Not absence: it appears in the contract's row set so a reconcile never re-grants it.
    expect(store.listForContract(OWNER)).toEqual([{ entry_key: OP, granted: false, set_at: NOW }]);
    expect(store.get(OWNER, OP)).toBe(false);
  });

  it('clear removes the row (idempotent return)', () => {
    store.set(DOOR, OP, true, NOW);
    expect(store.clear(DOOR, OP)).toBe(true);
    expect(store.get(DOOR, OP)).toBeUndefined();
    expect(store.clear(DOOR, OP)).toBe(false);
  });
});

describe('contract_grant store — empty-id guards (no whole-scope bleed)', () => {
  it('every method refuses an empty id', () => {
    expect(store.get('', OP)).toBeUndefined();
    expect(store.get(DOOR, '')).toBeUndefined();
    expect(() => store.set('', OP, true, NOW)).toThrow(/contract_id_required/);
    expect(() => store.set(DOOR, '', true, NOW)).toThrow(/entry_key_required/);
    expect(store.clear('', OP)).toBe(false);
    expect(store.listForContract('')).toEqual([]);
    expect(store.listForEntry('')).toEqual([]);
  });
});

describe('contract_grant store — dotted/slashed entry_key keys safely', () => {
  it('op ids with dots + a slash round-trip and do not bleed', () => {
    store.set(DOOR, OP, true, NOW);
    store.set(DOOR, PACK_OP, false, NOW);
    store.set(DOOR, TOPIC_ENTRY, true, NOW);
    expect(store.get(DOOR, OP)).toBe(true);
    expect(store.get(DOOR, PACK_OP)).toBe(false);
    expect(store.get(DOOR, TOPIC_ENTRY)).toBe(true);
    expect(store.listForContract(DOOR)).toHaveLength(3);
  });

  it('a contract_id prefix does NOT bleed across the . segment boundary', () => {
    store.set('door', OP, true, NOW);
    store.set('doorway', OP, false, NOW);
    expect(store.get('doorway', OP)).toBe(false); // not the 'door' row
    expect(store.listForContract('door')).toEqual([{ entry_key: OP, granted: true, set_at: NOW }]);
  });
});

describe('contract_grant store — listForEntry (transpose / column)', () => {
  it('returns which contracts hold an entry, across contracts, sorted', () => {
    store.set(DOOR, OP, true, NOW);
    store.set(OWNER, OP, false, NOW);
    store.set(DOOR, PACK_OP, true, NOW); // a different entry — excluded
    expect(store.listForEntry(OP)).toEqual([
      { contract_id: DOOR, granted: true, set_at: NOW },
      { contract_id: OWNER, granted: false, set_at: NOW },
    ]);
    expect(store.listForEntry(PACK_OP)).toEqual([{ contract_id: DOOR, granted: true, set_at: NOW }]);
  });
});

describe('contract_grant resolver — explicit ?? authorDefault', () => {
  it('absent falls to authorDefault; an explicit revoke beats a permissive default', () => {
    const resolver = createGrantEntryResolver(store);
    expect(resolver.isGranted(DOOR, OP, true)).toBe(true); // absent → author default
    expect(resolver.isGranted(DOOR, OP, false)).toBe(false);
    store.set(DOOR, OP, false, NOW);
    expect(resolver.isGranted(DOOR, OP, true)).toBe(false); // revoke beats permissive default
    store.set(DOOR, OP, true, NOW);
    expect(resolver.isGranted(DOOR, OP, false)).toBe(true);
  });
});

describe('contract.grant rpc handlers', () => {
  const PAIRED = { instance_id: 'inst-1' };

  it('write requires a paired client (D-121)', () => {
    expect(() =>
      handleContractGrantWrite({ store, now: () => NOW }, { contract_id: DOOR, entry_key: OP, granted: true }, undefined),
    ).toThrow(/paired client/);
  });

  it('write true/false/null persists / revokes / clears; false SURVIVES as a stored row', () => {
    const deps = { store, now: () => NOW };
    expect(handleContractGrantWrite(deps, { contract_id: DOOR, entry_key: OP, granted: true }, PAIRED)).toEqual({
      ok: true,
      granted: true,
    });
    expect(store.get(DOOR, OP)).toBe(true);

    // false must persist as an explicit revoke row (codex no-ship guard).
    expect(handleContractGrantWrite(deps, { contract_id: DOOR, entry_key: OP, granted: false }, PAIRED)).toEqual({
      ok: true,
      granted: false,
    });
    expect(store.get(DOOR, OP)).toBe(false);

    expect(handleContractGrantWrite(deps, { contract_id: DOOR, entry_key: OP, granted: null }, PAIRED)).toEqual({
      ok: true,
      granted: null,
    });
    expect(store.get(DOOR, OP)).toBeUndefined();
  });

  // D-247 D15.1 — an install of a pack follows the level picked for it, and leaves what the owner set themselves.
  it('marks one of the owner\'s own recipe switches as set by hand, and nothing else', () => {
    const deps = { store, now: () => NOW };
    const RECIPE = recipeGrantEntry('recued-core', 'sort-csv-rows');
    for (const [contract_id, entry_key, granted] of [[OWNER, RECIPE, false], [OWNER, OP, true], [DOOR, RECIPE, true]] as const) {
      handleContractGrantWrite(deps, { contract_id, entry_key, granted }, PAIRED);
    }
    expect(store.getRow(OWNER, RECIPE)).toEqual({ granted: false, set_at: NOW, decided_by: 'hand' });
    expect(store.getRow(OWNER, OP)).toEqual({ granted: true, set_at: NOW });
    expect(store.getRow(DOOR, RECIPE)).toEqual({ granted: true, set_at: NOW });
  });

  it('write rejects bad args', () => {
    const deps = { store, now: () => NOW };
    expect(() => handleContractGrantWrite(deps, { entry_key: OP, granted: true }, PAIRED)).toThrow(/contract_id/);
    expect(() => handleContractGrantWrite(deps, { contract_id: DOOR, granted: true }, PAIRED)).toThrow(/entry_key/);
    expect(() =>
      handleContractGrantWrite(deps, { contract_id: DOOR, entry_key: OP, granted: 'yes' }, PAIRED),
    ).toThrow(/boolean or null/);
  });

  // 2026-12-24 — `collection.file` for `data.file` was answered "ok", also when turned off, and changed nothing.
  it('refuses a name that cannot exist, on and off alike, and names the one meant', () => {
    const write = (entry_key: string, granted: boolean) =>
      () => handleContractGrantWrite({ store, now: () => NOW }, { contract_id: DOOR, entry_key, granted }, PAIRED);
    for (const granted of [true, false]) {
      expect(write('collection.file', granted))
        .toThrow('There is no switch called "collection.file", so nothing changed. The one for it is "data.file".');
      expect(write('file', granted)).toThrow(/ The one for it is "data\.file"\.$/u);
      expect(write('mail.search', granted)).toThrow(/ The one for it is "primitive\.mail\.search"\.$/u);
      for (const name of ['data.files', 'enrichment.nothing', 'core.mail.sned', 'primitive.mail.serch', 'files']) {
        expect(write(name, granted)).toThrow(new RegExp(`^There is no switch called "${name}", so nothing changed\\.$`, 'u'));
      }
    }
    expect(store.listForContract(DOOR)).toEqual([]);
  });

  it('writes every name Recued ships, and one only a pack, a recipe or a peer can have', () => {
    const write = (entry_key: string, granted: boolean | null) =>
      handleContractGrantWrite({ store, now: () => NOW }, { contract_id: DOOR, entry_key, granted }, PAIRED);
    const names = [
      ...READABLE_COLLECTIONS.map(collectionGrantEntry), ...SITUATION_HISTORY_COLLECTIONS.map(situationHistoryGrantEntry),
      ...Object.keys(ENRICHMENT_REGISTRY).map((topic) => `enrichment.${topic}`), ...KERNEL_OP_REGISTRY.map((each) => each.op),
      ...TIER1_TOOL_NAMES.map(primitiveGrantEntry),
      'recued-core/hubspot.deal.read', 'recued-core.quote-pipeline.quote.create', 'ingredient.mine_0a1b2c3d',
      recipeGrantEntry('recued-core', 'sort-csv-rows'), 'peer.label.prices',
    ];
    for (const name of names) expect([name, write(name, true)]).toEqual([name, { ok: true, granted: true }]);
    // A name an update dropped: the row it left can be turned off, and any row can be cleared.
    store.set(DOOR, 'core.dropped.read', true, NOW);
    expect(write('core.dropped.read', false)).toEqual({ ok: true, granted: false });
    expect(write('core.never.was', null)).toEqual({ ok: true, granted: null });
  });

  it('read returns the contract row; read_by_entry returns the entry column', () => {
    const deps = { store, now: () => NOW };
    store.set(DOOR, OP, true, NOW);
    store.set(OWNER, OP, false, NOW);
    expect(handleContractGrantRead(deps, { contract_id: DOOR })).toEqual({
      grants: [{ entry_key: OP, granted: true, set_at: NOW }],
    });
    expect(handleContractGrantReadByEntry(deps, { entry_key: OP })).toEqual({
      contracts: [
        { contract_id: DOOR, granted: true, set_at: NOW },
        { contract_id: OWNER, granted: false, set_at: NOW },
      ],
    });
    expect(() => handleContractGrantRead(deps, {})).toThrow(/contract_id/);
    expect(() => handleContractGrantReadByEntry(deps, {})).toThrow(/entry_key/);
  });
});

describe('contract_grant store — D-247 D15.1 what decided a switch', () => {
  it('keeps it with the row, and a later write replaces it', () => {
    const levels = { 'csv-toolkit': 'read', 'my-files': 'none' } as const;
    expect(store.setIfAbsent(OWNER, OP, true, NOW, levels)).toBe(true);
    expect(store.getRow(OWNER, OP)).toEqual({ granted: true, set_at: NOW, decided_by: levels });
    expect(store.listForContract(OWNER)).toEqual([{ entry_key: OP, granted: true, set_at: NOW, decided_by: levels }]);
    store.set(OWNER, OP, false, NOW + 1, undefined, 'hand');
    expect(store.getRow(OWNER, OP)).toEqual({ granted: false, set_at: NOW + 1, decided_by: 'hand' });
    store.set(OWNER, OP, true, NOW + 2);
    expect(store.getRow(OWNER, OP)).toEqual({ granted: true, set_at: NOW + 2 });
  });

  it('reads no row as none, and what it does not know as nothing said', () => {
    expect(store.getRow(OWNER, OP)).toBeUndefined();
    for (const unknown of ['somebody', 'read', { 'csv-toolkit': 'most' }, ['read'], 7]) {
      store.set(OWNER, OP, true, NOW, undefined, unknown as never);
      expect(store.getRow(OWNER, OP), JSON.stringify(unknown)).toEqual({ granted: true, set_at: NOW });
    }
  });
});

describe('contract_grant store — D-182 §7.2 source_pack provenance', () => {
  const PACK = 'recued-core.acme-crm';
  const OTHER_PACK = 'recued-core.other';

  it('set stamps source_pack; listForContract + listForEntry surface it (absent when omitted)', () => {
    store.set(DOOR, OP, true, NOW, PACK);
    store.set(DOOR, PACK_OP, true, NOW); // no source_pack (a mint-fold / owner row)
    expect(store.listForContract(DOOR)).toEqual([
      { entry_key: OP, granted: true, set_at: NOW, source_pack: PACK },
      { entry_key: PACK_OP, granted: true, set_at: NOW },
    ]);
    expect(store.listForEntry(OP)).toEqual([
      { contract_id: DOOR, granted: true, set_at: NOW, source_pack: PACK },
    ]);
  });

  it('clearForSourcePack removes ONLY the pack’s stamped rows — mint-fold / owner / other-pack rows survive (isolation)', () => {
    // A door with: a fan-out row (PACK), its OWN mint-fold row (no source_pack),
    // and a row from a DIFFERENT pack. Plus an owner row (no source_pack).
    store.set(DOOR, OP, true, NOW, PACK);
    store.set(DOOR, PACK_OP, true, NOW); // door's own scope grant — must survive
    store.set(DOOR, TOPIC_ENTRY, true, NOW, OTHER_PACK); // another pack — must survive
    store.set(OWNER, OP, true, NOW); // owner row — must survive

    expect(store.clearForSourcePack(PACK)).toBe(1); // exactly the one PACK-stamped row

    expect(store.get(DOOR, OP)).toBeUndefined(); // the fan-out row is gone
    expect(store.get(DOOR, PACK_OP)).toBe(true); // the mint-fold row SURVIVES
    expect(store.get(DOOR, TOPIC_ENTRY)).toBe(true); // the other pack SURVIVES
    expect(store.get(OWNER, OP)).toBe(true); // the owner row SURVIVES
  });

  it('clearForSourcePack across contracts drops every row of this pack + returns the count', () => {
    const DOOR_B = 'door-b';
    store.set(DOOR, OP, true, NOW, PACK);
    store.set(DOOR, PACK_OP, true, NOW, PACK);
    store.set(DOOR_B, OP, true, NOW, PACK);
    expect(store.clearForSourcePack(PACK)).toBe(3);
    expect(store.listForContract(DOOR)).toEqual([]);
    expect(store.listForContract(DOOR_B)).toEqual([]);
  });

  it('an entry two packs share stays until the last of them goes, whichever goes first', () => {
    const packs = () => packsSharing(store.getRow(DOOR, OP));
    for (const first of [PACK, OTHER_PACK]) {
      const second = first === PACK ? OTHER_PACK : PACK;
      expect(store.setForSourcePack(DOOR, OP, true, NOW, first)).toBe(true);
      expect(store.setForSourcePack(DOOR, OP, true, NOW + 1, second)).toBe(true);
      expect(store.setForSourcePack(DOOR, OP, true, NOW + 2, first)).toBe(true); // again, as an update does
      expect(packs()).toEqual([first, second]);
      expect(store.clearForSourcePack(first)).toBe(0); // no entry gone
      expect(store.listForContract(DOOR)).toEqual([{ entry_key: OP, granted: true, set_at: NOW + 2, source_pack: second }]);
      expect(store.clearForSourcePack(second)).toBe(1);
      expect(store.getRow(DOOR, OP)).toBeUndefined();
    }
  });

  it('three packs, and one that turns it off', () => {
    for (const pack of ['a', 'b', 'c']) store.setForSourcePack(DOOR, OP, true, NOW, pack);
    expect(store.getRow(DOOR, OP)).toEqual({ granted: true, set_at: NOW, source_pack: 'a', other_packs: ['b', 'c'] });
    store.clearForSourcePack('b');
    expect(packsSharing(store.getRow(DOOR, OP))).toEqual(['a', 'c']);
    // Off is that pack's own word: none of the others said it.
    store.setForSourcePack(DOOR, OP, false, NOW, 'b');
    expect(store.getRow(DOOR, OP)).toEqual({ granted: false, set_at: NOW, source_pack: 'b' });
  });

  it('what the owner or a door set is no pack\'s: a share leaves it, and setting one drops the packs', () => {
    store.set(DOOR, OP, false, NOW);
    expect(store.setForSourcePack(DOOR, OP, true, NOW, PACK)).toBe(false);
    expect(packsSharing(store.getRow(DOOR, OP))).toEqual([]);
    for (const pack of [PACK, OTHER_PACK]) store.setForSourcePack(DOOR, PACK_OP, true, NOW, pack);
    store.set(DOOR, PACK_OP, true, NOW + 1);
    expect(store.clearForSourcePack(PACK) + store.clearForSourcePack(OTHER_PACK)).toBe(0);
    expect(store.getRow(DOOR, PACK_OP)).toEqual({ granted: true, set_at: NOW + 1 });
  });

  it('copyContract copies each row whole, the packs that share it included, and leaves the first as it was', () => {
    for (const pack of [PACK, OTHER_PACK]) store.setForSourcePack(DOOR, OP, true, NOW, pack);
    store.set(DOOR, TOPIC_ENTRY, false, NOW - 5);
    const rows = store.listForContract(DOOR);
    store.copyContract(DOOR, 'door-new');
    expect(store.listForContract('door-new')).toEqual(rows);
    expect(store.listForContract(DOOR)).toEqual(rows);
    expect(() => store.copyContract(DOOR, '')).toThrow('contract_grant_contract_id_required');
  });

  it('clearForSourcePack("") is a no-op — an empty stamp never degenerates into a whole-scope wipe', () => {
    store.set(DOOR, OP, true, NOW, PACK);
    store.set(OWNER, PACK_OP, true, NOW); // no source_pack
    expect(store.clearForSourcePack('')).toBe(0);
    expect(store.get(DOOR, OP)).toBe(true);
    expect(store.get(OWNER, PACK_OP)).toBe(true);
  });
});
