/** D-429 — approval of a replacement names what the owner will lose, including omitted fields. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executionSourceContractId, isEmptiesDetail, type Checkpoint, type ExecutionSource } from '@recued/contracts';
import { recordsCatalogSlug } from '@recued/ingredient-authoring';
import { closeComposedServers, composedServer, type PackByValue } from './helpers/composed-server.js';
import { createMailDraftStore } from '../storage/mail-drafts.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { APP } from './run-question-mail-fixture.js';

/** A made-up workshop that keeps one table of jobs. Its recipe only checks, at install, that this server can hold them. */
const SLUG = 'workshop-jobs';
const canary = { recipe_id: `${SLUG}-require-records-runtime`, version: 1, ttl: 0, chat_exposed: false, variables: {}, prefetch_steps: [],
  metadata: { name: 'Records runtime compatibility canary', description: 'Checks that this server can hold the pack’s records.', author: 'recued-core', supported_platforms: [], recipe_bundle: `recued-core/${SLUG}` },
  steps: [{ id: 'require_runtime', op: 'core.records.require-runtime', args: {} }], output: { render: [] } };
const field = (maps_to: string, field_path: string, type = 'string') => ({ maps_to, field_path: field_path.replace('?', ''), type, ...(field_path.endsWith('?') ? { optional: true } : {}), source_operation: 'job.get' });
const operation = (action: string, risk: string, args: object[]) => ({ op: `job.${action}`, ingredient: `${SLUG}-records`, risk, approval: 'never',
  description: `The ${action} of one job.`, args, bind: { kind: 'core.records', action, entity: 'job' } });
const ID = { key: 'id', type: 'string', required: true, affects_target: true }, VALUES = { key: 'values', type: 'object', required: true };
const pack = { recipes: [canary], manifest: {
  manifest_version: 2, slug: SLUG, publisher: 'recued-core', name: 'Workshop Jobs', description: 'The jobs of a made-up workshop.', version: 1, recipes: [],
  requires: ['install_bulk_pack'], tags: [`pack:${SLUG}`], pack_kind: 'app_pack', service_kind: 'workflow',
  contents: [{ type: 'recipe', slug: canary.recipe_id, version: 1, visible: false }, { type: 'composition', composition: { schema_version: 1, slug: SLUG,
    ingredients: [{ slug: `${SLUG}-records`, kind: 'storage', entities: { job: { fields: [
      field('id', 'pk'), field('title', 's1'), field('contact_name', 's2?'), field('status', 's3'), field('customer_email', 's4?'), field('job_code', 's5'),
      field('last_line', 't1?'), field('archived', 'b1', 'boolean'), field('progress', 'n1', 'number'),
    ] } } }],
    operations: [operation('create', 'write', [{ key: 'id', type: 'string' }, VALUES]), operation('get', 'read', [ID]),
      operation('upsert', 'write', [ID, { key: 'expected_version', type: 'number', required: true }, { key: 'expected_revision', type: 'number' }, VALUES])],
  } }],
} } as unknown as PackByValue;
const owner = { publisher: 'recued-core', pack_slug: pack.manifest.slug };
let server: Awaited<ReturnType<typeof composedServer>>;
beforeAll(async () => {
  server = await composedServer([pack]);
  await server.storage.bootSigningIdentity();
  await server.install(owner.pack_slug);
}, 90_000);
afterAll(closeComposedServers);

const approval = (target: NonNullable<Checkpoint['approved_target']>, input: Record<string, unknown>, source: ExecutionSource = APP) =>
  server.execution.executeDeps.heldCallDetails!({
    checkpoint_id: 'held', run_id: 'run', created_at: 0, recipe_id: 'review',
    approved_target: target, gated_step_id: 'save', step_state: { save: { input } },
  }, 'UTC', source)!;

describe('replacing a saved record', () => {
  it('previews an installed Records upsert without committing it, then names exactly the losses in the stored job', async () => {
    const slug = await recordsCatalogSlug(owner);
    const catalog = server.execution.executorConfig.manifests.get(slug)!;
    const target = { ingredient_slug: slug, operation_id: catalog.operations!['job.upsert']!.operation_id };
    const values = { title: 'Bicycle', status: 'open', job_code: 'BIKE-1', progress: 12, archived: false };
    const id = 'job1';
    const input = { id, values: { ...values, progress: 50 }, expected_version: pack.manifest.version, expected_revision: 0 };
    await server.write(owner, 'job.create', { id, values: { ...values, contact_name: 'Paola',
      customer_email: 'paola@example.org', last_line: 'Call before delivery' } });
    const rows = approval(target, input);
    expect(rows[0]).toMatchObject({ label: 'Empties',
      value: 'Contact name (now: Paola), Customer email (now: paola@example.org), and Last line (now: Call before delivery)' });
    expect(approval(target, { ...input, values: { ...input.values, contact_name: '' } }).some(row => row.label === 'Empty')).toBe(false);
    expect(approval(target, { id: 'new', values, expected_version: pack.manifest.version }).some(isEmptiesDetail)).toBe(false);
    expect(await server.write(owner, 'job.get', { id })).toMatchObject({ record: { contact_name: 'Paola', progress: 12 } });
    await server.write(owner, 'job.upsert', input);
    expect(await server.write(owner, 'job.get', { id })).toMatchObject({ record: {
      progress: 50, contact_name: null, customer_email: null, last_line: null,
    } });
  });

  it('uses the caller’s draft, skips old blanks and falls back to explicit clears when the caller cannot read it', async () => {
    const store = createMailDraftStore(server.storage.db!, createPreapprovalCodec(() => new Uint8Array(32).fill(17)));
    const principal = { owner_id: 'local', contract_id: executionSourceContractId(APP) ?? null, validate() {} };
    const content = { sender_mail_instance: 'work', to: ['lee@example.org'], subject: 'Schedule', body: 'Please review.' };
    const saved = await store.create({ idempotency_key: 'first', content: {
      ...content, cc: ['cc@example.org'], bcc: ['private@example.org'], attachments: ['file:report'],
    } }, principal);
    const target = { ingredient_slug: 'mail-draft-update' };
    const args = { draft_id: saved.draft_id, expected_revision: saved.revision, content: { ...content, body: 'Ready.' } };
    server.execution.executeDeps.mailDraftForApproval = (id, revision, meta) =>
      store.contentForUpdate(id, revision, { ...principal, contract_id: executionSourceContractId(meta.execution_source!) ?? null });
    expect(approval(target, args)[0]).toMatchObject({ label: 'Empties',
      value: 'CC (now: cc@example.org), BCC (now: private@example.org), and Attachments (now: file:report)' });
    const cleared = approval(target, { ...args, content: { ...args.content, cc: [] } });
    expect(cleared[0]?.value).toMatch(/^CC \(now: cc@example\.org\)/u);
    expect(cleared.some((row) => row.label === 'Empty')).toBe(false);
    const other = { ...APP, contract_id: 'another' } as ExecutionSource;
    expect(approval(target, { ...args, content: { ...content, cc: [] } }, other).find(isEmptiesDetail)?.value).toBe('CC');
    expect(JSON.stringify(approval(target, args, other))).not.toContain('private@example.org');
    const updated = await store.update(args, principal);
    expect(updated.content).not.toHaveProperty('cc');
    expect(updated.content).not.toHaveProperty('bcc');
    expect(updated.content).not.toHaveProperty('attachments');
    expect(approval(target, { ...args, expected_revision: updated.revision, content: { ...content, cc: [] } }).some(isEmptiesDetail)).toBe(false);
  });

  it('distinguishes a nested replacement from a patch of unrelated fields and never shows a secret value', async () => {
    const store = server.app.sharedStoreRef!;
    const by = { author_id: 'test' };
    const key = 'data.shared.card';
    const value = { note: 'Call', phone: '111', tags: ['vip'], previous: { slot: 'morning', room: '4' },
      visits: 0, leader: false, spare: 'A', code: 'B', api_key: 'never-publish' };
    await store.write('card', value, by);
    const patch = { ingredient_slug: 'shared-patch' };
    const args = { key, set: { previous: { room: '12' } } };
    expect(approval(patch, args)[0]).toMatchObject({ label: 'Empties', value: 'Previous slot (now: morning)' });
    expect(approval(patch, { key, set: { note: 'Come in' } }).some(isEmptiesDetail)).toBe(false);
    expect(approval(patch, { key, set: {}, unset: ['phone'] })[0]).toMatchObject({ label: 'Empties', value: 'Phone (now: 111)' });
    const write = { ingredient_slug: 'shared-write' };
    expect(approval(write, { key: 'data.shared.new', value: { phone: '' } }).some(isEmptiesDetail)).toBe(false);
    // 2026-12-26 — what is there now, unless the name beside it says that it is a secret.
    await store.write('door', { name: 'Door password', value: 'made-up-1', codes: [{ name: 'Alarm password', value: 'made-up-2' }], floor: '2' }, by);
    expect(approval(write, { key: 'data.shared.door', value: { name: 'Door password' } }).find(isEmptiesDetail)?.value)
      .toBe('Value (now: Hidden: this looks like a secret), Codes (now: [{"name":"Alarm password","value":"Hidden: this looks like a secret"}]), and Floor (now: 2)');
    const line = approval(write, { key, value: {} }).find(isEmptiesDetail)?.value;
    expect(line).toMatch(/Phone \(now: 111\).*Visits \(now: 0\), and 3 more$/u);
    expect(line?.match(/\(now: /gu)).toHaveLength(5);
    expect(approval(write, { key, value: { ...value, api_key: '' } }).some(isEmptiesDetail)).toBe(false);
    await store.patch('card', args, by);
    expect((await store.read('card'))?.value).toEqual({ ...value, previous: { room: '12' } });
    await store.compareAndSet('revised', null, { revision: 0, name: 'Lee', account: { phone: '111', password: 'private' } }, by);
    const cas = { key: 'data.shared.revised', expected_revision: 0, value: { revision: 1, name: 'Lee' } };
    const casRows = approval({ ingredient_slug: 'shared-compare-and-set' }, cas);
    expect(casRows.find(isEmptiesDetail)?.value).toContain('Account (now:');
    expect(JSON.stringify(casRows)).not.toContain('private');
    await store.compareAndSet('revised', 0, cas.value, by);
    expect((await store.read('revised'))?.value).toEqual(cas.value);
  });
});
