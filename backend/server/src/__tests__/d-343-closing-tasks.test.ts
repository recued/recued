/** D-343 §10.43 (2026-12-07; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — the
 *  owner's open tasks an evening close lists beside the day's own, for a record of one they did on a day it was not due
 *  to cite (its record as done ticks it off), are the owner's alone, and none while the owner's switch for reading tasks
 *  is off: a record citing one would then be refused (`episode.record`).
 *
 *  ⛔ REAL contract stores, as `d-325-situation-read-switches.test.ts`: a checker that answers every op with yes cannot
 *  see a switch that is off. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { D165_CONTRACT_SCHEMA, OWNER_CONTRACT_ID, type ExecutionSource } from '@recued/contracts';

import { createSituationAccess } from '../situations/access.js';
import { createSituationQuery } from '../situations/query.js';
import { situationSourceAccess } from '../situations/sources.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';

const NOW = 1_700_000_000_000;
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'chat-1' };

const dbs: Database.Database[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

/** The real contract stores, an AI app's agreement, and the production situation access over the scheduler's open tasks. */
const rig = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const contracts = createContractStore(db, { now: () => NOW });
  contracts.seedSchema(D165_CONTRACT_SCHEMA);
  const definitions = createContractDefinitionStore(contracts, { now: () => NOW, newId: () => 'ct_app' });
  const grants = createContractGrantEntryStore(contracts);
  const agreement = definitions.mint({ minted_by: 'owner', display_name: 'An AI app', scope: {}, key_authority: 'contract' });
  const app: ExecutionSource = {
    channel: 'mcp', actor: 'contracted_user', contract_id: agreement.contract_id,
    mcp_token_id: 'key-1', agent_id: 'app', tool_call_id: 'call-1',
  };
  const days: Array<string | undefined> = [];
  const asked: string[][] = [];
  const access = createSituationAccess({
    contracts, now: () => NOW, isVaultUnlocked: () => true,
    query: createSituationQuery({ sources: [], now: () => NOW, sourceForCollection: situationSourceAccess }),
    closingTasks: (day) => {
      days.push(day);
      return [{ id: 'task-1', name: 'Listen to a Spanish podcast', private: false, due: '2026-12-13' },
        { id: 'task-2', name: 'Practise the speech', private: true }];
    },
    // 2026-12-13 (D-342 §77) — how a pursuit the close listed was ended: Spanish, let go.
    endedPursuits: (ids) => {
      asked.push([...ids]);
      return ids.filter((id) => id === 'p-es').map((id) => ({ id, ended_as: 'let_go' as const }));
    },
  });
  const set = (contract_id: string, entries: Record<string, boolean>): void => {
    for (const [entry, granted] of Object.entries(entries)) grants.set(contract_id, entry, granted, NOW);
  };
  return { access, app, appContract: agreement.contract_id, set, days, asked };
};

describe('D-343 §10.43 — the open tasks a close lists for its record to cite', () => {
  it('are the owner\'s, each with the ref a record cites, the day it is due and whether it is private', () => {
    const r = rig();
    expect(r.access.closingTasks(owner, '2026-12-12')).toEqual([
      { title: 'Listen to a Spanish podcast', ref: { collection: 'task', id: 'task-1' }, private: false, due: '2026-12-13' },
      { title: 'Practise the speech', ref: { collection: 'task', id: 'task-2' }, private: true }]);
    expect(r.days).toEqual(['2026-12-12']);
  });

  it('are none while the owner\'s switch for reading tasks, or for reading work, is off', () => {
    const r = rig();
    r.set(OWNER_CONTRACT_ID, { 'data.task': false });
    expect(r.access.closingTasks(owner, '2026-12-12')).toEqual([]);
    r.set(OWNER_CONTRACT_ID, { 'data.task': true, 'core.work-entity.read': false });
    expect(r.access.closingTasks(owner, '2026-12-12')).toEqual([]);
    r.set(OWNER_CONTRACT_ID, { 'core.work-entity.read': true });
    expect(r.access.closingTasks(owner, '2026-12-12')).toHaveLength(2);
  });

  it('are none for an AI app, whatever it may read of tasks', () => {
    const r = rig();
    r.set(r.appContract, { 'core.situation.read': true, 'core.work-entity.read': true, 'data.task': true });
    expect(r.access.closingTasks(r.app, '2026-12-12')).toEqual([]);
    expect(r.days).toEqual([]);
  });
});

// 2026-12-13 (D-342 §77; the owner: "do #3") — a close keeps a pursuit it listed once the owner ends it while it is open,
//   marked with how it ended; that is read as the close's other reads are.
describe('D-342 §77 — how a pursuit a close listed was ended', () => {
  it('is the owner\'s to read, by the pursuit\'s ref, and none for an AI app, whatever it may read', () => {
    const r = rig();
    expect(r.access.endedPursuits(owner, ['p-es', 'p-run'])).toEqual([{ ref: { collection: 'asset', id: 'p-es' }, ended_as: 'let_go' }]);
    r.set(r.appContract, { 'core.situation.read': true, 'core.work-entity.read': true, 'data.asset': true });
    expect(r.access.endedPursuits(r.app, ['p-es'])).toEqual([]);
    // Nothing to ask about: nothing read.
    expect(r.access.endedPursuits(owner, [])).toEqual([]);
    expect(r.asked).toEqual([['p-es', 'p-run']]);
  });
});
