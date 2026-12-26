/** What an app called under its contract (`app-calls.ts`), read back for that contract's page: over the real audit store and
 *  its indexes, and through the handler the page asks. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { D165_CONTRACT_SCHEMA, isReservedLocalRpc, type ContractCallsView } from '@recued/contracts';
import { createAuditLogStore, type ActivityEntry, type AuditEntry } from '@recued/storage';

import { createAppCalls } from '../app-calls.js';
import { ensureAuditIndexes } from '../audit-indexes.js';
import { cmdAudit } from '../commands/audit.js';
import { makeContractHandlers } from '../contract-handler.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createContractStore } from '../storage/contract-store.js';
import type { WsClient } from '../ws-server.js';

const NOW = Date.UTC(2026, 11, 24, 12);

const setup = () => {
  const db = new Database(':memory:');
  const audit = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_entries'), createSQLiteCollection<ActivityEntry>(db, 'audit_activities'));
  ensureAuditIndexes(db);
  const note = (id: string, more: Partial<ActivityEntry> = {}) => audit.logActivity({ activity_id: id, timestamp: NOW, action: 'mcp_dispatch', target: 'calendar.search',
    detail: 'via=registry,status=ok,elapsed_ms=3', contract_id: 'ct_claude', caller: 'Claude', ...more });
  const contracts = createContractStore(db, { now: () => NOW });
  contracts.seedSchema(D165_CONTRACT_SCHEMA);
  const ask = async (args: unknown, deps: object = { appCalls: createAppCalls(db) }): Promise<ContractCallsView> => {
    const { handlers } = makeContractHandlers({ store: contracts, getManifest: () => null, listManifests: () => [], now: () => NOW, newContractId: () => 'ct_new', broadcast: () => {}, ...deps } as never)!;
    return (handlers as never as Record<string, (args: unknown, client: WsClient) => Promise<ContractCallsView>>)['collection.contract.calls']!(args, {} as WsClient);
  };
  return { db, audit, note, ask };
};

describe("an app's calls, for its contract's page", () => {
  it('lists the calls of one contract, the newest first, each with how it stood', async () => {
    const { note, ask } = setup();
    await note('a', { timestamp: NOW - 3000 });
    await note('b', { timestamp: NOW - 2000, target: 'core.mail.send', detail: 'via=server,status=held,elapsed_ms=8' });
    await note('c', { timestamp: NOW - 1000, target: 'draft-email', detail: 'via=registry,status=failed,elapsed_ms=8' });
    await note('d', { timestamp: NOW - 500, target: 'read-page', detail: 'via=extension,status=returned,elapsed_ms=8' });
    // Another app's, one from before the note named a contract, and a note of something else.
    await note('x', { contract_id: 'ct_cursor' });
    await note('y', { contract_id: undefined });
    await note('z', { action: 'chat_tool_call' });
    expect(await ask({ contract_id: 'ct_claude' })).toEqual({ more: false, calls: [
      { id: 'd', at: NOW - 500, target: 'read-page', outcome: 'ok' },
      { id: 'c', at: NOW - 1000, target: 'draft-email', outcome: 'failed' },
      { id: 'b', at: NOW - 2000, target: 'core.mail.send', outcome: 'held' },
      { id: 'a', at: NOW - 3000, target: 'calendar.search', outcome: 'ok' },
    ] });
    expect(await ask({ contract_id: 'ct_nobody' })).toEqual({ calls: [], more: false });
  });

  it('goes on from the last one shown, twenty at a time, and loses none of the same moment', async () => {
    const { note, ask } = setup();
    for (let i = 0; i < 41; i += 1) await note(`n${String(i).padStart(2, '0')}`);
    const seen: string[] = [];
    let page = await ask({ contract_id: 'ct_claude' });
    for (;;) {
      seen.push(...page.calls.map(({ id }) => id));
      const last = page.calls.at(-1)!;
      if (!page.more) break;
      expect(page.calls).toHaveLength(20);
      page = await ask({ contract_id: 'ct_claude', before: { at: last.at, id: last.id } });
    }
    expect([seen.length, new Set(seen).size, seen[0], seen.at(-1)]).toEqual([41, 41, 'n40', 'n00']);
  });

  it('⛔ seeks its rows: a busy server keeps millions of notes', () => {
    const { db } = setup();
    const plans: string[] = [];
    const spied = { prepare: (sql: string) => { plans.push(...(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('ct_claude', NOW, 'a').map((row) => (row as { detail: string }).detail))); return db.prepare(sql); } };
    createAppCalls(spied as never).list('ct_claude', { at: NOW, id: 'a' });
    expect(plans.join(' | ')).toMatch(/SEARCH audit_activities USING INDEX audit_activities_app_call_idx/u);
    expect(plans.join(' | ')).not.toMatch(/SCAN|TEMP B-TREE/u);
  });

  it('⛔ is the owner’s own page only, and refuses a request it cannot read', async () => {
    const { ask } = setup();
    expect(isReservedLocalRpc('collection.contract.calls')).toBe(true);
    await expect(ask({})).rejects.toMatchObject({ code: 'bad_request' });
    await expect(ask({ contract_id: 'ct_claude', before: { at: 'yesterday', id: 'a' } })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(ask({ contract_id: 'ct_claude', before: { at: NOW } })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(ask({ contract_id: 'ct_claude' }, {})).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('names the app in the terminal too (`recued audit activities`), where every note is printed', async () => {
    const { audit, note } = setup();
    await note('a');
    await note('b', { timestamp: NOW - 1, action: 'install', target: 'draft-email', caller: undefined });
    const lines: string[] = [];
    const print = vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    try { await cmdAudit({ auditLog: audit }, 'activities'); } finally { print.mockRestore(); }
    expect(lines.map((line) => line.replace(/\s+/gu, ' ').trim())).toEqual([
      '2026-12-24T12:00:00 mcp_dispatch calendar.search via=registry,status=ok,elapsed_ms=3 by Claude',
      '2026-12-24T11:59:59 install draft-email via=registry,status=ok,elapsed_ms=3',
    ]);
  });
});
