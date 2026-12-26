/** D-429 — exercise every declared update field against real local writes. A new field that can
 *  erase stored data must be named. A blank that is ignored or refused must stay out. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';
import { emptiesRow } from '../approval-empties.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const KINDS = ['task', 'note', 'project', 'commitment', 'booking', 'asset'] as const;
const DAY = Date.UTC(2027, 0, 14);
type Kind = typeof KINDS[number];
type Row = Record<string, unknown>;
const NEW: Record<Kind, Row> = {
  task: { title: 'Call Mia', body: 'About the room' }, note: { title: 'Room', body: 'Blue' }, project: { title: 'Move', description: 'To the new shop' },
  commitment: { statement: 'Call Mia', direction: 'outbound', derivation: 'user_declared', promised_for_at: DAY },
  booking: { title: 'Haircut', slot_start_at: DAY, slot_end_at: DAY + 3_600_000 }, asset: { name: 'Van', class_id: 'vehicle', source: { kind: 'extracted', ref: 'chat:1' } },
};
const FILL: unknown[] = ['x', 'mia@example.com', DAY, 5, 0.5, ['x'], ['mia@example.com'], { a: 'b' }, [{ kind: 'purchase', amount: '5.00', currency: 'EUR' }], { expires_on: '2027-03-01' }, '2027-03-01', 'personal', 'S-1', { street: 'Oak 4' }, [{ kind: 'url', value: 'https://example.com' }], true];
const BLANKS = ['', null, [], {}] as const;
const empty = (v: unknown): boolean => v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length);

describe.each(KINDS)('%s', (kind) => {
  it('names actual losses, excluding ignored and refused blanks', async () => {
    const slug = `${kind}-update`;
    const manifest = createManifestRegistry().get(slug);
    const keys = Object.keys(manifest?.input ?? {}).filter((key) => key !== 'id' && key !== 'source');
    expect(keys.length).toBeGreaterThan(0);
    const db = new Database(':memory:');
    try {
      ensureWorkEntitySchema(db);
      const store = createWorkEntityStore(db);
      for (const source of KINDS) store.registerSource({
        id: RECUED_BUILTIN_SOURCE_ID(source), top_tier_kind: source, source_kind: 'builtin',
        source_label: source, write_capable: true, registered_at: 1,
      });
      // Exercise inputs as they arrive at the dispatcher, even ones it will reject.
      type Write = (input: Row) => Promise<Record<Kind, Row>>;
      const dispatch = createWorkEntityDispatchers({ store, resolver: createWorkEntityResolver(store) }) as unknown as Record<string, Write>;
      const create = dispatch[`${kind}Create`]!;
      const update = dispatch[`${kind}Update`]!;
      const failures = new Set<string>();
      let nth = 0;
      for (const key of keys) {
        const clear = key.startsWith('clear_');
        const target = key.replace(/^clear_/u, '');
        const fields = clear ? [target, `${target}_id`, `${target}s`, `${target}_ids`].filter((k) => keys.includes(k)) : [key];
        // Some fields accept several shapes. Try them all, always starting from a fresh record.
        for (const blank of clear ? [...BLANKS, true] : BLANKS) {
          for (const fill of FILL) {
            const initial = NEW[kind];
            nth++;
            const created = (await create({ ...initial, ...(initial.title ? { title: `${String(initial.title)} ${nth}` } : {}),
              ...(initial.name ? { name: `Van ${nth}` } : {}) }))[kind];
            const base = { id: created.id, ...(kind === 'asset' ? { source: initial.source } : {}) };
            try {
              for (const field of fields) await update({ ...base, [field]: fill });
            } catch {
              if (clear || empty(created[key])) continue;
            }
            const before = (await update(base).catch(() => undefined))?.[kind] ?? created;
            const args = { ...base, [key]: blank };
            const said = emptiesRow({ slug, args, fields: [], zone: 'UTC', checkpoint: {
              checkpoint_id: 'c', run_id: 'r', step_state: {}, created_at: 0,
            } }).map((row) => row.value).join();
            const after = (await update(args).catch(() => undefined))?.[kind];
            const gone = after ? Object.keys(before).filter((k) => !empty(before[k]) && empty(after[k])) : [];
            if (gone.length === 0 && empty(before[key]) && empty(before[target]) && fields.every((field) => empty(before[field]))) continue;
            if ((gone.length > 0) !== Boolean(said)) {
              failures.add(`${key}=${JSON.stringify(blank)} lost [${gone.join(', ')}], named "${said}"${after ? '' : ' (refused)'}`);
            }
          }
        }
      }
      expect([...failures]).toEqual([]);
    } finally { db.close(); }
  }, 60_000);
});
