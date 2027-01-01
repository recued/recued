/** D-437 — a long file lets everybody else in after every 100 lines, and its check still says exactly what the import then does. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RecordsExecutionBinding, RecordsImportResult, RecordsPackRef, RecordsSchemaSnapshot } from '@recued/contracts';

import { createRecordsStore, type RecordsStore } from '../store.js';

const OWNER: RecordsPackRef = { publisher: 'verified', pack_slug: 'office' };
const bind = (action: 'import' | 'create', entity: string): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity, owner: OWNER, pack_version: 1,
  storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: `${action}:${entity}`,
});
const id = { key: 'id', slot: 'pk', kind: 'id', required: true } as const;
const schema: RecordsSchemaSnapshot = { decimal_scale: 4, entities: {
  note: { kind: 'note', fields: [id, { key: 'day', slot: 's1', kind: 'string', required: true }, { key: 'text', slot: 's2', kind: 'string', required: true }, { key: 'size', slot: 'n1', kind: 'number', required: false }] },
  // Its name makes it the same one.
  label: { kind: 'label', fields: [id, { key: 'name', slot: 's1', kind: 'string', required: true }, { key: 'color', slot: 's2', kind: 'string', required: true }] },
  place: { kind: 'place', fields: [id, { key: 'name', slot: 's1', kind: 'string', required: true }, { key: 'part_of', slot: 'r1', kind: 'ref', required: false, references: 'place' }] },
  // An older pack's: the reference may name any kind.
  area: { kind: 'area', fields: [id, { key: 'name', slot: 's1', kind: 'string', required: true }, { key: 'part_of', slot: 'r1', kind: 'ref', required: false }] },
} };
const NOTES = { columns: [{ column: 'Day', field: 'day' }, { column: 'Text', field: 'text' }, { column: 'Size', field: 'size' }], numeric_fields: ['size'], dedup_on: ['day', 'text'] };
const LABELS = { columns: [{ column: 'Name', field: 'name' }, { column: 'Color', field: 'color' }], on_conflict: 'overwrite' };
const PLACES = { columns: [{ column: 'Name', field: 'name' }, { column: 'Part of', field: 'part_of' }], dedup_on: ['name'] };

let db: Database.Database, store: RecordsStore;
const open = () => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  store = createRecordsStore(db);
  store.installNamespace({ owner: OWNER, version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), artifact_digest: 'x', schema,
    bindings: { notes: bind('import', 'note'), labels: bind('import', 'label'), places: bind('import', 'place'), areas: bind('import', 'area'), label: { ...bind('create', 'label'), natural_key: ['name'] } } });
};
beforeEach(open);
afterEach(() => { db.close(); });

const bring = (entity: string, lines: readonly string[], spec: unknown, more: { dry_run?: boolean; signal?: AbortSignal } = {}) => store.execute({
  binding: bind('import', entity), principal: 'owner', ...(more.signal ? { signal: more.signal } : {}),
  args: { csv: lines.join('\n'), spec, ...(more.dry_run === undefined ? {} : { dry_run: more.dry_run }) },
}) as Promise<RecordsImportResult>;
const kept = () => (db.prepare('SELECT count(*) AS n FROM core_records').get() as { n: number }).n;
/** What so many notes take, in a store of their own. */
const bytesOf = async (count: number): Promise<number> => {
  await bring('note', notes(count), NOTES);
  const { payload_bytes } = store.getNamespace(OWNER)!.quota;
  db.close();
  open();
  return payload_bytes;
};
const notes = (count: number) => ['Day,Text,Size', ...Array.from({ length: count }, (_, n) => `Monday,note ${n},${n}`)];

/** What somebody else sees each time they get a turn, until `work` is done. */
const meanwhile = async (work: () => Promise<unknown>): Promise<number[]> => {
  const seen: number[] = [];
  let going = true;
  const others = (async () => { while (going) { await new Promise((resolve) => { setImmediate(resolve); }); seen.push(kept()); } })();
  await work();
  going = false;
  await others;
  return seen;
};

describe('a long file', () => {
  it('lets everybody else in after every 100 lines, and so does its check, which nobody sees anything of', async () => {
    const check = await meanwhile(() => bring('note', notes(350), NOTES, { dry_run: true }));
    expect(check.length).toBeGreaterThanOrEqual(3);
    expect(new Set(check)).toEqual(new Set([0]));
    expect(await meanwhile(() => bring('note', notes(350), NOTES))).toEqual(expect.arrayContaining([100, 200, 300]));
    expect(kept()).toBe(350);
  });

  it.each([['import', false, 100], ['check', true, 0]] as const)('ends its %s when the run is stopped, and says how far it came', async (_name, dry_run, stays) => {
    const run = new AbortController();
    const going = bring('note', notes(350), NOTES, { dry_run, signal: run.signal });
    run.abort();
    expect(await going).toMatchObject({ rows_read: 350, written: 100, failed: 0, not_attempted: 250, halted_reason: 'The run was stopped.' });
    expect(kept()).toBe(stays);
    // The next import brings the rest.
    expect(await bring('note', notes(350), NOTES)).toMatchObject({ written: 350 - stays, replayed: stays, not_attempted: 0 });
  });

  it('meets a record as somebody has changed it in the meantime', async () => {
    const going = bring('note', notes(350), NOTES);
    db.prepare("UPDATE core_records SET n1 = 99 WHERE s2 = 'note 7'").run();
    expect(await going).toMatchObject({ written: 350 });
    expect(await bring('note', notes(350), NOTES)).toMatchObject({ replayed: 349, failed: 1 });
  });
});

it('ends a check when the pack’s records are deleted meanwhile', async () => {
  const going = bring('note', notes(350), NOTES, { dry_run: true });
  store.purgeNamespace(OWNER, `${OWNER.publisher}/${OWNER.pack_slug}`);
  await expect(going).rejects.toMatchObject({ code: 'records_not_found' });
});

describe('its check says what the import then does', () => {
  /** The first line is the one that the last belongs to, and all others belong to a record that is there. */
  const oneInAnother = (entity: 'place' | 'area') => async (): Promise<[string, readonly string[], unknown]> => {
    const world = () => bring(entity, ['Name', 'World'], { columns: [{ column: 'Name', field: 'name' }], dedup_on: ['name'] });
    const ref = (name: string) => `${entity}/${(db.prepare('SELECT pk FROM core_records WHERE s1 = ?').get(name) as { pk: string }).pk}`;
    await world();
    const top = ref('World');
    await bring(entity, ['Name,Part of', `Spain,${top}`], PLACES);
    const spain = ref('Spain');
    db.close();
    open();
    await world();
    return [entity, ['Name,Part of', `Spain,${top}`, ...Array.from({ length: 149 }, (_, n) => `Town ${n},${top}`), `Seville,${spain}`], PLACES];
  };
  const cases: Array<[string, () => Promise<Partial<RecordsImportResult>>, () => Promise<[string, readonly string[], unknown]>]> = [
    ['with records that are there already and one that was changed', async () => ({ written: 200, replayed: 149, failed: 1 }), async () => {
      await bring('note', notes(150), NOTES);
      db.prepare("UPDATE core_records SET n1 = 99 WHERE s2 = 'note 120'").run();
      return ['note', notes(350), NOTES];
    }],
    ['when the pack has room for some of it', async () => ({ written: 250, failed: 1, not_attempted: 99 }), async () => {
      store.setQuota(OWNER, { row_limit: 250 });
      return ['note', notes(350), NOTES];
    }],
    ['when the pack has room for so many bytes', async () => ({ failed: 1 }), async () => {
      const byte_limit = await bytesOf(250);
      store.setQuota(OWNER, { byte_limit });
      return ['note', notes(350), NOTES];
    }],
    ['when the owner’s limit for all packs leaves room for some of it', async () => ({ written: 250, failed: 1, not_attempted: 99 }), async () => {
      store.setGlobalQuota({ row_limit: 250 });
      return ['note', notes(350), NOTES];
    }],
    ['when the owner’s limit for all packs is in bytes', async () => ({ failed: 1 }), async () => {
      const byte_limit = await bytesOf(250);
      store.setGlobalQuota({ byte_limit });
      return ['note', notes(350), NOTES];
    }],
    ['with a name that comes again far below', async () => ({ written: 150, updated: 1 }), async () =>
      ['label', ['Name,Color', ...Array.from({ length: 150 }, (_, n) => `Label ${n},red`), 'Label 3,blue'], LABELS]],
    ['with a line that belongs to one far above', async () => ({ written: 151, failed: 0 }), oneInAnother('place')],
    ['with such a line of an older pack', async () => ({ written: 151, failed: 0 }), oneInAnother('area')],
  ];
  it.each(cases)('%s', async (_name, expected, prepare) => {
    const [entity, lines, spec] = await prepare();
    const before = kept();
    const { dry_run, preview_sample, ...check } = await bring(entity, lines, spec, { dry_run: true });
    expect(dry_run).toBe(true);
    expect(preview_sample).toHaveLength(10);
    expect(kept()).toBe(before);
    expect(check).toMatchObject(await expected());
    expect(await bring(entity, lines, spec)).toEqual(check);
    expect(store.auditAccounting(OWNER).coherent).toBe(true);
  });
});
