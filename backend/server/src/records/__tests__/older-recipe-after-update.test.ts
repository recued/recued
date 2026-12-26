/** A recipe names the version of the pack it was written for (`expected_version`, D-221 §6.4). The pack's own recipes are
 *  replaced with it; the owner's copy of one, a recipe an AI wrote and another pack's are not, so until 2026-12-22 every
 *  update of a pack stopped each of them at its next change, though most updates change nothing a record holds.
 *
 *  Now such a recipe goes on while the records it changes are what they were: the same fields, none of them rewritten by an
 *  update. When an update did change them it still refuses, and says which versions. */
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RecordsAction, RecordsExecutionBinding, RecordsFieldSnapshot, RecordsSchemaSnapshot } from '@recued/contracts';
import { canonicalJson } from '@recued/storage-gate';

import type { RecordsMigrationMapping } from '../migration.js';
import { createRecordsStore, type RecordsStore } from '../store.js';

const OWNER = { publisher: 'recued-core', pack_slug: 'queue-desk' } as const;
const hash = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');
const field = (key: string, slot: RecordsFieldSnapshot['slot'], extra: Partial<RecordsFieldSnapshot> = {}): RecordsFieldSnapshot =>
  ({ key, slot, kind: 'string', required: false, ...extra });
const ID = field('id', 'pk', { kind: 'id', required: true }), NAME = field('name', 's1'), NOTE = field('note', 's2');
const schemaOf = (kinds: Record<string, RecordsFieldSnapshot[]>): RecordsSchemaSnapshot => ({ decimal_scale: 4,
  entities: Object.fromEntries(Object.entries(kinds).map(([kind, fields]) => [kind, { kind, fields: [ID, ...fields] }])) });
const PLAIN = schemaOf({ ticket: [NAME, NOTE], desk: [NAME] });

const artifact = (version: number, schema: RecordsSchemaSnapshot) => {
  const storage_schema_hash = hash(schema), declaration_hash = hash(`declaration ${version}`);
  const binding = (entity: string, action: RecordsAction): RecordsExecutionBinding => ({ kind: 'core.records', action, entity,
    owner: OWNER, pack_version: version, storage_schema_hash, declaration_hash, operation_digest: `${version} ${entity} ${action}` });
  const actions: RecordsAction[] = ['create', 'get', 'update', 'delete', 'upsert'];
  return { version, storage_schema_hash, declaration_hash, artifact_digest: `artifact ${version}`, schema,
    bindings: Object.fromEntries(Object.keys(schema.entities).flatMap((entity) =>
      actions.map((action) => [`${entity}.${action}`, binding(entity, action)]))) };
};

describe('a recipe written for an earlier version of a pack', () => {
  let db: Database.Database, store: RecordsStore, at: ReturnType<typeof artifact>;
  const open = (): void => { store = createRecordsStore(db, { now: (() => { let t = 1_900_000_000_000; return () => t++; })() }); };
  const install = (version: number, schema = PLAIN): void => { at = artifact(version, schema); store.installNamespace({ owner: OWNER, ...at }); };
  beforeEach(() => { db = new Database(':memory:'); db.pragma('foreign_keys = ON'); open(); });
  afterEach(() => { db.close(); });

  const run = (operation: string, args: Record<string, unknown>) =>
    store.execute({ binding: at.bindings[operation]!, args, principal: 'user_self' }) as { record: Record<string, unknown> & { _record: { revision: number } } };
  /** The pack's update, over rows the owner has. `rewrites`: what it does to each kind's rows. */
  const update = (version: number, schema = PLAIN, rewrites: Record<string, RecordsMigrationMapping[]> = {}): void => {
    const from = at, to = artifact(version, schema), migration_id = `to ${version}`, recipe_digest = 'c'.repeat(64);
    const step = <S extends { id: string; op: string; args: object }>(s: S) => ({ ...s, args_hash: hash(s.args) });
    const versions = { from_v: from.version, new_v: version };
    const transforms = Object.entries(rewrites).flatMap(([kind, field_mapping]) => [
      step({ id: `rewrite-${kind}`, op: 'core.records.migrate' as const, args: { kind, ...versions, field_mapping } }),
      step({ id: `verify-${kind}`, op: 'core.records.verify-migration' as const, args: { kind, ...versions } })]);
    const finalizer = step({ id: 'sweep', op: 'core.records.finalize-migration' as const, args: versions });
    const steps = [...transforms, finalizer];
    const required_steps = steps.map(({ id, op, args_hash }) => ({ recipe_digest, step_id: id, args_hash, op }));
    const { lock_generation } = store.beginMigration({ owner: OWNER, migration_id, plan_digest: hash(required_steps),
      from_version: from.version, target_version: version, target_storage_schema_hash: to.storage_schema_hash,
      target_declaration_hash: to.declaration_hash, target_artifact_digest: to.artifact_digest, target_schema: schema,
      route_schemas: { [from.version]: from.schema, [version]: schema }, target_bindings: to.bindings,
      artifact_pins: { [from.version]: from.artifact_digest, [version]: to.artifact_digest },
      target_subscriber_digest: hash([]), target_subscribers: [], required_steps,
      ordered_steps: steps.map((s) => ({ recipe_digest, step: s })), expected_state_generation: store.getNamespace(OWNER)!.state_generation });
    const locked = { owner: OWNER, migration_id, lock_generation, recipe_digest, batch_size: 100 };
    for (const s of transforms) {
      if (s.op === 'core.records.migrate') store.runMigrationTransform({ ...locked, step: s });
      else store.runMigrationVerify({ ...locked, step: s });
    }
    store.runMigrationFinalizer({ ...locked, step: finalizer, required_receipts: required_steps.slice(0, -1).map(({ op: _op, ...receipt }) => receipt) });
    store.promoteMigration({ owner: OWNER, migration_id, lock_generation,
      finalizer: { recipe_digest, step_id: finalizer.id, args_hash: finalizer.args_hash } });
    at = to;
  };
  const revision = (entity: string, id: string): number => run(`${entity}.get`, { id }).record._record.revision;
  /** What the owner's copy does: reads the record, then changes it, naming the version it was written for. */
  const copyWrites = (version: number, name: string, entity = 'ticket') =>
    run(`${entity}.update`, { id: 'A1', expected_version: version, expected_revision: revision(entity, 'A1'), set: { name }, unset: [] }).record.name;
  const start = (version = 1): void => { install(version); for (const kind of ['ticket', 'desk']) run(`${kind}.create`, { id: 'A1', values: { name: 'Ada' } }); };

  it('goes on when the update changed nothing about records, as most do', () => {
    start(7); update(8); update(9);
    expect([copyWrites(7, 'Ben'), copyWrites(8, 'Cy'), copyWrites(9, 'Di')]).toEqual(['Ben', 'Cy', 'Di']);
    run('ticket.upsert', { id: 'A2', expected_version: 7, values: { name: 'Eve' } });
    run('ticket.delete', { id: 'A2', expected_version: 7, expected_revision: 0 });
    expect(run('ticket.get', { id: 'A2' }).record).toBeNull();
  });

  it('and when it added a field or a kind of record', () => {
    start(); update(2, schemaOf({ ticket: [NAME, NOTE, field('mood', 's3')], desk: [NAME], visit: [NAME] }));
    expect(copyWrites(1, 'Ben')).toBe('Ben');
  });

  it('and when it filled a new field on the rows that were there, as Invoice Book 10 did', () => {
    const owed = schemaOf({ ticket: [NAME, NOTE, field('credited', 's3', { required: true })], desk: [NAME] });
    start(); update(2, owed, { ticket: [{ op: 'default', to: 'credited', value: 'nothing' }] });
    expect(copyWrites(1, 'Ben')).toBe('Ben');
    expect(run('ticket.get', { id: 'A1' }).record).toMatchObject({ name: 'Ben', credited: 'nothing' });
    // Setting anew what the rows already held is a rewrite.
    update(3, owed, { ticket: [{ op: 'default', to: 'note', value: 'x' }] });
    expect(() => copyWrites(2, 'Cy')).toThrow(/written for version 2 of these records.*version 3/);
  });

  it('⛔ and one that saves the whole record leaves alone a field it cannot know', () => {
    start(); update(2, schemaOf({ ticket: [NAME, NOTE, field('mood', 's3')], desk: [NAME] }));
    run('ticket.update', { id: 'A1', expected_version: 2, expected_revision: 0, set: { mood: 'calm', note: 'by the window' }, unset: [] });
    const save = (expected_version: number, values: object) => {
      const { _record, ...kept } = run('ticket.upsert', { id: 'A1', expected_version, expected_revision: revision('ticket', 'A1'), values }).record;
      return kept;
    };
    // It knows `note` and leaves it out, so `note` is emptied, as ever.
    expect(save(1, { name: 'Ben' })).toEqual({ id: 'A1', name: 'Ben', note: null, mood: 'calm' });
    expect(save(1, { name: 'Ben', mood: 'cross' })).toMatchObject({ mood: 'cross' });
    expect(save(2, { name: 'Cy' })).toMatchObject({ mood: null });
  });

  it('⛔ but still never writes over a change it has not seen', () => {
    start(); const seen = revision('ticket', 'A1'); copyWrites(1, 'Ben'); update(2);
    expect(() => run('ticket.update', { id: 'A1', expected_version: 1, expected_revision: seen, set: { name: 'Cy' }, unset: [] }))
      .toThrow('stale Records version/revision');
  });

  const REFUSED = /written for version 1 of these records.*version 2/;
  it.each<[string, RecordsSchemaSnapshot, Record<string, RecordsMigrationMapping[]>]>([
    ['renamed a field', schemaOf({ ticket: [field('title', 's1'), NOTE], desk: [NAME] }), { ticket: [{ op: 'copy', from: 'name', to: 'title' }, { op: 'copy', from: 'note', to: 'note' }] as never }],
    ['rewrote what a field holds, its name unchanged', PLAIN, { ticket: [{ op: 'copy', from: 'name', to: 'name' }, { op: 'copy', from: 'note', to: 'note' }] as never }],
  ])('⛔ is refused when the update %s, and only for those records', (_what, schema, rewrites) => {
    start(); update(2, schema, rewrites);
    expect(() => run('ticket.update', { id: 'A1', expected_version: 1, expected_revision: revision('ticket', 'A1'), set: { note: 'x' }, unset: [] })).toThrow(REFUSED);
    expect(() => run('ticket.delete', { id: 'A1', expected_version: 1, expected_revision: revision('ticket', 'A1') })).toThrow(REFUSED);
    expect(() => run('ticket.upsert', { id: 'A9', expected_version: 1, values: { note: 'x' } })).toThrow(REFUSED);
    expect(copyWrites(1, 'Front', 'desk')).toBe('Front');
    // One written for the version that changed them goes on from there.
    update(3, schema);
    expect(run('ticket.update', { id: 'A1', expected_version: 2, expected_revision: revision('ticket', 'A1'), set: { note: 'y' }, unset: [] }).record.note).toBe('y');
    expect(() => run('ticket.delete', { id: 'A1', expected_version: 1, expected_revision: revision('ticket', 'A1') })).toThrow(/version 1 of these records.*version 3/);
  });

  it('⛔ is refused when nobody saw the update: one made before this was remembered, or a version not installed yet', () => {
    start(8);
    expect(() => copyWrites(7, 'Ben')).toThrow(/written for version 7 of these records.*version 8/);
    expect(() => copyWrites(9, 'Ben')).toThrow(/written for version 9 of these records.*version 8/);
  });

  it('an install from before this was remembered still knows its last update', () => {
    start(1); update(2, schemaOf({ ticket: [field('title', 's1')], desk: [NAME] }), { ticket: [{ op: 'copy', from: 'name', to: 'title' }] as never }); update(3);
    db.exec('ALTER TABLE core_record_namespaces DROP COLUMN kinds_since_json'); open();
    expect(copyWrites(2, 'Front', 'desk')).toBe('Front');
    // What the update before that one did is no longer on file.
    expect(() => copyWrites(1, 'Front', 'desk')).toThrow(/written for version 1 of these records.*version 3/);
  });

  it('remembers across a restart and an empty pack\'s update, and forgets with the pack\'s data', () => {
    install(1); install(2); start(3); open();
    expect(copyWrites(1, 'Ben')).toBe('Ben');
    store.orphanNamespace(OWNER); store.purgeNamespace(OWNER, `${OWNER.publisher}/${OWNER.pack_slug}`);
    start(3);
    expect(() => copyWrites(1, 'Cy')).toThrow(/written for version 1 of these records.*version 3/);
  });
});
