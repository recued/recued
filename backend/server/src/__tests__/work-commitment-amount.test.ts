/** `work.read` and `work.search` give a commitment its amount, as they give a booking's.
 *
 *  ⛔ Found live (2026-11-27, D-406's `records` drive): asked "How much is this for?" about a commitment saved with
 *  900.00 EUR, the model answered that it "does not specify an amount", 4 of 4. The read gave a booking
 *  `monetary_amount` and `monetary_currency`, and a commitment neither (`projectItem`, `work-entity-read-tools.ts`).
 *
 *  Through the real handlers over a real work store. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createReadGrantChecker } from '../read-grant-checker.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const disposals: Array<() => void> = [];
afterEach(() => { disposals.splice(0).forEach(close => close()); });

type Item = { id: string; monetary_amount?: string; monetary_currency?: string };

const fixture = () => {
  const db = new Database(':memory:'); disposals.push(() => db.close());
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const deposit = work.writeCommitment({ source_id: 'recued.commitment', statement: 'Pay the studio deposit', direction: 'outbound',
    derivation: 'user_declared', promised_at: NOW, monetary_value: { amount: '900.00', currency: 'EUR' } }, NOW);
  const call = work.writeCommitment({ source_id: 'recued.commitment', statement: 'Call the studio about the deposit', direction: 'outbound',
    derivation: 'user_declared', promised_at: NOW }, NOW);
  const dentist = work.writeBooking({ source_id: 'recued.booking', title: 'Dentist', lifecycle_state: 'confirmed',
    monetary_value: { amount: '120.00', currency: 'EUR' } }, NOW);
  const checker = createReadGrantChecker({ isGranted: () => true }, 'owner');
  const deps: ChatToolHandlerDeps = { getCollectionRegistry: () => undefined, getContactStore: () => undefined,
    getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
    getRecipeStore: () => { throw new Error('Unexpected recipe'); }, getExecutorConfig: () => { throw new Error('Unexpected execution'); },
    getExecuteRecipe: () => undefined, getWorkEntityResolver: () => createWorkEntityResolver(work),
    getReadGrantResolver: () => ({ resolveForSource: () => checker, resolveForContract: () => checker }),
    getOpAdmissionGate: () => ({ isOpGranted: () => true, isFrozenByPause: () => false, isOwnerRecipeGranted: () => false, isOwnerGoverned: () => true }),
    now: () => NOW };
  const handlers = buildChatTier1Handlers(deps) as Record<string, (args: unknown, ctx: unknown) => Promise<{ ok: boolean; result: Record<string, unknown> }>>;
  // The owner's own chat, as the orchestrator dispatches it.
  const execution_source = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
  const ctx = { channel: 'internal_function_call', session_id: 'S', turn_id: 'T', execution_source };
  const read = async (kind: string, id: string): Promise<Item> => {
    const r = await handlers['work.read']!({ kind, id }, ctx);
    expect(r.ok).toBe(true);
    return r.result.entity as Item;
  };
  const search = async (kind: string, query: string): Promise<Item[]> => {
    const r = await handlers['work.search']!({ kind, query }, ctx);
    expect(r.ok).toBe(true);
    return r.result.entities as Item[];
  };
  return { deposit, call, dentist, read, search };
};

describe('work.read / work.search — a commitment\'s amount', () => {
  it('reads a commitment\'s amount and currency, as a booking\'s', async () => {
    const f = fixture();
    expect(await f.read('commitment', f.deposit.id)).toMatchObject({ monetary_amount: '900.00', monetary_currency: 'EUR' });
    expect(await f.read('booking', f.dentist.id)).toMatchObject({ monetary_amount: '120.00', monetary_currency: 'EUR' });
  });

  it('a search row carries it too, and a commitment saved with none carries neither field', async () => {
    const f = fixture();
    const rows = await f.search('commitment', 'deposit');
    // A row's id is qualified (`we1:commitment:<source>:local:<id>`); the local id ends it.
    const row = (id: string) => rows.find(candidate => candidate.id.endsWith(`:${id}`));
    expect(rows).toHaveLength(2);
    expect(row(f.deposit.id)).toMatchObject({ monetary_amount: '900.00', monetary_currency: 'EUR' });
    const bare = row(f.call.id)!;
    expect('monetary_amount' in bare || 'monetary_currency' in bare).toBe(false);
    expect('monetary_amount' in await f.read('commitment', f.call.id)).toBe(false);
  });
});
