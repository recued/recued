import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetEvidenceReview, ASSET_DOCUMENT_DETAILS_ATTRIBUTE, type Asset, type AssetAddEvidenceCommand, type AssetAttributeReadingCommand, type ExecutionSource, type RecipeDefinition } from '@recued/contracts';
import { canonicalJsonString, canonicalRecipeDefinition } from '@recued/recipes';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createSituationStore } from '../storage/situation-store.js';
import { createYoursService } from '../situations/yours-service.js';
import { createAnnotationStore } from '../storage/annotation-store.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { makeFileReadRpcHandlers } from '../file-read-rpc-handler.js';
import { createRecipeStore } from '../recipe-store.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
import type { WsClient } from '../ws-server.js';

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
const dispose: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of dispose.splice(0)) await close(); });
const fixture = async () => {
  let time = Date.parse('2026-10-23T12:00:00Z'); let unlocked = true;
  const db = new Database(':memory:'); ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const onAssetChanged = vi.fn(async (_asset: Asset) => {});
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => time, onAssetChanged });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, now: () => time, timeZone: () => 'UTC' });
  const directory = mkdtempSync(join(tmpdir(), 'd325-optional-structure-'));
  const blobs = createBlobStore(join(directory, 'blobs'));
  const bus = createWarehouseEventBus();
  const annotations = createAnnotationStore({ db, blobs, now: () => time });
  const files = createInboundFileCollection({ db, blobs, bus, slug: 'received',
    gate: createStorageGate({ quota: 1_000_000, reservePct: 10, surface: 'collection:file:received' }) });
  const fileEvidence = files.attachmentLifecycle!;
  const registry = createCollectionRegistry(); registry.register(files);
  const readFile = makeFileReadRpcHandlers({ getFileReadDeps: () => ({ registry, blobs }) })!.handlers['data.file.read'];
  const service = createYoursService({ db, work, dispatchers, occurrences, annotations, fileEvidence, situations: createSituationStore(db), now: () => time, isVaultUnlocked: () => unlocked });
  dispose.push(async () => { await service.stop(); bus.dispose(); db.close(); rmSync(directory, { recursive: true, force: true }); });
  const created = await service.command({ action: 'asset.create', input: { name: 'Garden pump', attributes: { length: '  about 25 meters\n測定は概算です  ', colour: 'Blue' } } }, owner);
  const id = created.id!;
  const read = () => work.readAsset(id)!;
  const command = (input: Parameters<typeof service.command>[0]) => service.command(input, owner);
  const copy = (field = 'hose_length'): AssetAttributeReadingCommand => {
    const asset = read();
    return { action: 'asset.record_attribute_reading', id, request_id: 'reading-request-0001', attribute: 'length',
      expected_source: { value: asset.attributes.length as string, source: asset.field_sources['attributes.length'] ?? null }, field,
      expected_target: { exists: Object.hasOwn(asset.readings, field), value: asset.readings[field] ?? null, source: asset.field_sources[`readings.${field}`] ?? null },
      reading: { value: 25, unit: 'm', as_of: time - 60_000 } };
  };
  const saveFile = (content: string) => files.ingest({ bytes: Buffer.from(content), filename: 'Service record.txt',
    mime_type: 'text/plain', origin: 'webclient_upload', source_id: content, scan_status: 'clean' });
  const attach = async (content: string) => {
    const file = await saveFile(content);
    const link = await command({ action: 'file.attach', asset_id: id, record_id: file.record_id,
      selection_revision: fileEvidence.selection(file.record_id).selection_revision });
    return { attachment_id: link.id!, evidence: { collection: 'file' as const, id: file.record_id },
      selection_revision: fileEvidence.selection(file.record_id).selection_revision };
  };
  const replaceFile = async (id: string, content: string) => {
    await files.updateLibraryFile!({ record_id: id, mode: 'replace_current', revision: fileEvidence.preview(id).version_history!.revision },
      { upload_id: content, filename: 'Service record.txt', mime_type: 'text/plain',
        content_hash: await blobs.put(Buffer.from(content)), size_bytes: Buffer.byteLength(content) }, () => {});
    return fileEvidence.selection(id);
  };
  return { db, work, service, dispatchers, occurrences, onAssetChanged, annotations, directory, id, read, command, copy, attach, saveFile, replaceFile, fileEvidence,
    savedFile: (record_id: string) => readFile({ record_id }, { instance_id: 'paired' } as WsClient),
    advance: () => { time += 1000; }, rollback: () => { time -= 120_000; }, seal: () => { unlocked = false; } };
};

it('keeps the exact receipt when a service visit is corrected after the library file is replaced', async () => {
  const f = await fixture();
  const { id: asset_id } = await f.command({ action: 'asset.create', class_id: 'boiler', input: {
    name: 'Kitchen boiler', dates: { last_serviced_on: '2026-08-13' },
  } });
  const read = () => f.service.snapshot({ asset_id: asset_id! });
  expect((await read()).occurrences).toHaveLength(0);
  const file = await f.saveFile('Original service receipt');
  const receipt = f.fileEvidence.selection(file.record_id);
  const input = { action: 'asset.service.log', asset_id: asset_id!, request_id: 'service:boiler-visit',
    serviced_on: '2026-10-21', work_performed: 'Cleaned burner', receipt } as const;
  await f.command(input);
  const current = await f.replaceFile(file.record_id, 'New library version');
  const stale = { ...input, request_id: 'service:stale-receipt', serviced_on: '2026-10-22' };
  await expect(f.command(stale)).rejects.toThrow('The file changed');
  await f.command(input);
  const saved = await read();
  const exact = saved.asset_service_visits?.visits[0]?.receipt;
  expect(saved.asset_service_visits).toMatchObject({ next_due: [{ due_on: '2027-10-21' }],
    visits: [{ work_performed: 'Cleaned burner', receipt: { filename: 'Service record.txt' } }] });
  expect(exact?.file_id).not.toBe(current.file_id);
  const correction = { asset_id: asset_id!, visit_id: input.request_id, expected_revision: 1, request_id: 'service:boiler-corrected',
    serviced_on: '2026-10-20', work_performed: 'Cleaned burner and replaced seals' };
  const review = f.service.serviceCorrectionReview(correction);
  await f.command({ action: 'asset.service.correct', ...correction, review_revision: review.revision });
  expect((await read()).asset_service_visits).toMatchObject({
    next_due: [{ due_on: '2027-10-20' }], visits: [{ serviced_on: correction.serviced_on, receipt: exact }],
  });
  expect(Buffer.from((await f.savedFile(exact!.file_id)).bytes_b64, 'base64').toString()).toBe('Original service receipt');
  expect(f.fileEvidence.preview(file.record_id, { kind: 'version', version_id: exact!.file_id })).toMatchObject({ retained_as_evidence: true });
  await f.command({ action: 'asset.delete', id: asset_id!, confirmed: true });
  expect(f.fileEvidence.preview(file.record_id).retained_as_evidence).toBeUndefined();
});

describe('optional attribute reading copies', () => {
  it('reconciles a rule immediately after the copy and does not duplicate its occurrence on retry', async () => {
    const f = await fixture();
    f.onAssetChanged.mockImplementation(async asset => { await f.occurrences.reconcileAsset(asset.id); });
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: null } } });
    await f.command({ action: 'rule.save', asset_id: f.id, rule: { id: 'inspect_hose', title: 'Inspect hose', enabled: true, muted: false, pinned: true,
      consequence: 'routine', expiry_policy: 'strict_expire', when: { kind: 'objective', field: 'hose_length', target: 20, unit: 'm', direction: 'rising', mode: 'condition', lead_days: 0 },
      reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [], on_day: true } } });
    const input = f.copy();
    const preview = async (draft: AssetAttributeReadingCommand) => (await f.service.snapshot({
      asset_id: f.id, attribute_reading_review: draft }, 'owner')).attribute_reading_review!;
    expect((await preview({ ...input, reading: { ...input.reading, value: 15 } })).tasks).toEqual([]);
    const review = await preview(input);
    expect(review.tasks).toEqual([{ rule_id: 'inspect_hose', title: 'Inspect hose', effect: 'opens' }]);
    expect((await f.service.snapshot({ asset_id: f.id })).occurrences).toEqual([]);
    input.review_revision = review.revision;
    await f.service.command(input, owner, 'webclient');
    const first = (await f.service.snapshot({ asset_id: f.id })).occurrences;
    expect(first).toHaveLength(1); expect(first[0]).toMatchObject({ rule_id: 'inspect_hose', question: false });
    await f.command(input);
    expect((await f.service.snapshot({ asset_id: f.id })).occurrences.map(row => row.id)).toEqual(first.map(row => row.id));
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(1);
  });

  it('checks the original outcome after a lost reply and blocks reusing the ID on another field or value', async () => {
    const f = await fixture(); const draft = f.copy();
    const preview = await f.service.snapshot({ asset_id: f.id, attribute_reading_review: draft }, 'owner');
    const input = { ...draft, review_revision: preview.attribute_reading_review!.revision };
    f.onAssetChanged.mockRejectedValueOnce(new Error('interrupted'));
    await expect(f.service.command(input, owner, 'webclient')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(f.command(f.copy('another_field'))).rejects.toThrow(/already used/);
    await expect(f.command({ ...input, reading: { ...input.reading, value: 21 } })).rejects.toThrow(/already used/);
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: {
      hose_length: { ...input.reading, value: 28, as_of: input.reading.as_of + 1000, evidence: [] },
    } } });
    const check = { action: 'asset.attribute_reading.resolve', id: f.id, request_id: input.request_id, asset_created_at: f.read().created_at } as const;
    const result = await f.command(check);
    expect(result.attribute_reading_resolution).toEqual({ status: 'saved', field: 'hose_length', reading: input.reading });
    expect(await f.command(check)).toEqual(result);
    expect(f.read().readings.hose_length?.value).toBe(28);
    expect(f.work.assetReadingHistory(f.id, 'another_field')).toEqual([]);
  });

  it('stops a delayed request on check without allowing a stale or foreign check to take it', async () => {
    const f = await fixture(); const input = f.copy();
    const check = { action: 'asset.attribute_reading.resolve', id: f.id, request_id: input.request_id, asset_created_at: f.read().created_at } as const;
    await expect(f.command({ ...check, asset_created_at: check.asset_created_at - 1 })).rejects.toThrow('no longer available');
    await f.service.command(check, { ...owner, user_id: 'another' });
    await f.command(input);
    const delayed = { ...f.copy('width'), request_id: 'reading-request-late' };
    const stop = { ...check, request_id: delayed.request_id };
    expect((await f.command(stop)).attribute_reading_resolution).toEqual({ status: 'stopped' });
    await expect(f.command(delayed)).rejects.toThrow('stopped');
    expect((await f.command(stop)).attribute_reading_resolution).toEqual({ status: 'stopped' });
    expect(f.work.assetReadingHistory(f.id, 'width')).toEqual([]);
  });

  it('rejects a cached paired editor and a changed asset or draft after review', async () => {
    const f = await fixture(); const input = f.copy();
    const paired = (copy: AssetAttributeReadingCommand) => f.service.command(copy, owner, 'webclient');
    await expect(paired(input)).rejects.toThrow(/review/);
    const review = await f.service.snapshot({ asset_id: f.id, attribute_reading_review: input }, 'owner');
    input.review_revision = review.attribute_reading_review!.revision;
    await expect(paired({ ...input, field: 'width' })).rejects.toThrow(/changed/);
    await f.command({ action: 'asset.update', id: f.id, patch: { name: 'Other pump', serial_number: 'FP-315' } });
    await expect(paired(input)).rejects.toThrow(/changed/);
    expect(f.read().readings).toEqual({});
  });

  it('keeps typed height and weight off the owner-priority path on a Body', async () => {
    const f = await fixture();
    const body = f.work.writeAsset({ id: 'my-body', name: 'Body', source_id: 'recued.asset', class_id: 'body',
      source: { kind: 'owner', ref: 'paired-owner' }, attributes: { note: 'Paper note' } });
    for (const [field, unit] of [['height', 'cm'], ['weight', 'kg']] as const) {
      await expect(f.command({ ...f.copy(field), attribute: 'note', id: body.id,
        expected_source: { value: 'Paper note', source: body.field_sources['attributes.note'] ?? null },
        expected_target: { exists: Object.hasOwn(body.readings, field), value: null, source: null },
        reading: { value: 75, unit, as_of: f.copy().reading.as_of } })).rejects.toThrow('measurement form');
      expect(f.work.assetReadingHistory(body.id, field)).toEqual([]);
    }
  });

  it('registers context only for a paired owner and preserves the vault boundary', async () => {
    const f = await fixture(); const handlers = makeYoursHandlers(f.service)!;
    const paired = { instance_id: 'paired', client_kind: 'webclient', user_id: 'owner' } as WsClient;
    const input = { root: { kind: 'field' as const, asset_id: f.id, group: 'attributes' as const, field: 'length' } };
    expect(handlers.methods).toContain('yours.context');
    await expect(handlers.handlers['yours.context'](input, paired)).resolves.toMatchObject({ root: input.root, completeness: 'complete' });
    await expect(handlers.handlers['yours.context'](input, { ...paired, client_kind: 'bridge' } as WsClient)).rejects.toThrow('paired webclient');
    f.seal(); await expect(handlers.handlers['yours.context'](input, paired)).rejects.toThrow('Unlock');
  });

  it('keeps descriptive text independent and invokes no copy operation for a plain edit', async () => {
    const f = await fixture(); const copy = vi.spyOn(f.work, 'recordAttributeReading');
    await f.command({ action: 'asset.update', id: f.id, patch: { attributes: { length: '25 meters' } } });
    expect(f.read().attributes.length).toBe('25 meters'); expect(f.read().readings).toEqual({});
    expect(f.read().rules).toEqual([]); expect(f.work.listAssetObservationBindings(f.id)).toEqual([]); expect(copy).not.toHaveBeenCalled();
  });

  it('records the confirmed reading with an exact historical text receipt, preserving the note and its authority', async () => {
    const f = await fixture(); const before = f.read(); const input = f.copy();
    await f.command(input); const after = f.read();
    expect(after.attributes).toEqual(before.attributes); expect(after.field_sources['attributes.length']).toEqual(before.field_sources['attributes.length']);
    expect(after.readings.hose_length).toEqual({ ...input.reading, evidence: [{ collection: 'asset', id: f.id, field: 'attributes.length', value: before.attributes.length }] });
    expect(after.field_sources['readings.hose_length']).toMatchObject({ kind: 'owner', ref: 'paired-owner', revision: expect.stringMatching(/^attribute:[a-f0-9]{64}$/u) });
    expect(after.rules).toEqual([]); expect(f.work.listAssetObservationBindings(f.id)).toEqual([]);
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(1);
  });

  it('fills a reviewed unknown field and recognizes identical retries without a second sample or row update', async () => {
    const f = await fixture(); await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: null } } });
    const input = f.copy(); await f.command(input); const after = f.read();
    const changes = () => (f.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
    const before = changes(); f.advance(); await f.command(input);
    expect(changes()).toBe(before); expect(f.read()).toEqual(after); expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(1);
    f.rollback(); await f.command(input); expect(f.read()).toEqual(after);
  });

  it('checks a changed text value and receipt inside the canonical transaction', async () => {
    const f = await fixture(); const input = f.copy(); const current = f.work.readAsset.bind(f.work);
    vi.spyOn(f.work, 'readAsset').mockImplementationOnce(id => {
      const prior = current(id); f.advance(); f.work.writeAsset({ id: f.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'another-owner' }, attributes: { length: '26 meters' } }); return prior;
    });
    await expect(f.command(input)).rejects.toThrow('text or its source changed');
    expect(f.read().attributes.length).toBe('26 meters'); expect(f.read().readings).toEqual({}); expect(f.work.assetReadingHistory(f.id, 'hose_length')).toEqual([]);
  });

  it('rejects an equal string with a newer source receipt but permits an unrelated attribute edit', async () => {
    const f = await fixture(); const input = f.copy(); f.advance();
    f.work.writeAsset({ id: f.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'another-owner' }, attributes: { length: input.expected_source.value } });
    await expect(f.command(input)).rejects.toThrow('text or its source changed');
    const reviewed = f.copy(); await f.command({ action: 'asset.update', id: f.id, patch: { attributes: { colour: 'Green' } } });
    await f.command(reviewed); expect(f.read().attributes.colour).toBe('Green');
  });

  it('rejects a target changed or cleared after review, including changes within the same clock tick', async () => {
    const f = await fixture(); await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: { value: 24, unit: 'm', as_of: Date.parse('2026-10-23T11:00:00Z'), evidence: [] } } } });
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: null } } }); const input = f.copy();
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: null } } });
    await expect(f.command(input)).rejects.toThrow('reading field changed');
    const reviewed = f.copy(); await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: { value: 26, unit: 'm', as_of: input.reading.as_of, evidence: [] } } } });
    await expect(f.command(reviewed)).rejects.toThrow('reading field changed'); expect(f.read().readings.hose_length?.value).toBe(26);
  });

  it('never overwrites an intervening observation on replay and keeps the original note independent', async () => {
    const f = await fixture(); const input = f.copy(); await f.command(input);
    await f.command({ action: 'asset.update', id: f.id, patch: { attributes: { length: '27 meters' } } });
    await f.command(input); expect(f.read().attributes.length).toBe('27 meters'); expect(f.read().readings.hose_length?.value).toBe(25);
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: { value: 28, unit: 'm', as_of: input.reading.as_of + 1000, evidence: [] } } } });
    await expect(f.command(input)).rejects.toThrow(/changed/u); expect(f.read().readings.hose_length?.value).toBe(28);
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(2);
  });

  it('can finish reconciliation after a lost post-commit result without duplicating the canonical reading', async () => {
    const f = await fixture(); const input = f.copy(); f.onAssetChanged.mockRejectedValueOnce(new Error('lost post-commit result'));
    await expect(f.command(input)).rejects.toThrow('lost post-commit result');
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(1);
    await f.command(input); expect(f.work.assetReadingHistory(f.id, 'hose_length')).toHaveLength(1);
  });

  for (const change of [
    (input: AssetAttributeReadingCommand) => { input.reading.as_of = Date.parse('2100-01-01'); },
    (input: AssetAttributeReadingCommand) => { input.reading.unit = ''; },
    (input: AssetAttributeReadingCommand) => { input.reading.value = NaN; },
    (input: AssetAttributeReadingCommand) => { input.attribute = ASSET_DOCUMENT_DETAILS_ATTRIBUTE; },
    (input: AssetAttributeReadingCommand) => { input.field = 'constructor'; },
    (input: AssetAttributeReadingCommand) => { input.request_id = ''; },
    (input: AssetAttributeReadingCommand) => { input.expected_target.exists = true; },
  ]) it(`rejects an invalid or unreviewed copy (${change.toString()}) without changing canonical state`, async () => {
    const f = await fixture(); const before = f.read(); const input = f.copy(); change(input);
    await expect(f.command(input)).rejects.toThrow(); expect(f.read()).toEqual(before); expect(f.work.assetReadingHistory(f.id, 'hose_length')).toEqual([]);
  });

  it('requires the authenticated owner, an unlocked vault, and an active asset', async () => {
    const f = await fixture(); const input = f.copy();
    await expect(f.service.command(input, { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call', mcp_token_id: 'scoped', contract_id: 'scoped' })).rejects.toThrow('owner');
    await f.command({ action: 'asset.update', id: f.id, patch: { status: 'retired' }, confirm_retirement: true });
    await expect(f.command(input)).rejects.toThrow('active local asset');
    f.seal(); await expect(f.command(input)).rejects.toThrow(/Unlock/u);
  });

  const evidenceDraft = async () => {
    const f = await fixture();
    await f.command(f.copy());
    const file = await f.attach('Outdoor hose · 25 m');
    const asset = f.read();
    const path = 'readings.hose_length';
    const request_id = 'evidence-request-001';
    const draft = { action: 'asset.add_evidence', id: f.id, path, request_id, ...file,
      reviewed: assetEvidenceReview(asset, file.evidence.id),
      expected: { value: asset.readings.hose_length!, source: asset.field_sources[path]! } } satisfies AssetAddEvidenceCommand;
    const check = { action: 'asset.evidence.resolve', id: f.id, request_id, asset_created_at: asset.created_at } as const;
    return { f, draft, check };
  };

  it('checks the reviewed document and asset inside the evidence save, including cached paired forms', async () => {
    const { f, draft, check } = await evidenceDraft();
    const save = (input: AssetAddEvidenceCommand) => f.service.command(input, owner, 'webclient');
    await expect(save({ ...draft, request_id: undefined, reviewed: undefined })).rejects.toMatchObject({ code: 'resource_changed' });
    await f.command({ action: 'file.details', asset_id: f.id, record_id: draft.evidence.id, link_id: draft.attachment_id,
      expected_details: {}, details: { purpose: 'Old test', revision: 'C' } });
    await expect(save(draft)).rejects.toThrow('document details changed');
    const current = { ...draft, reviewed: assetEvidenceReview(f.read(), draft.evidence.id) };
    await f.command({ action: 'asset.update', id: f.id, patch: { serial_number: 'FP-372' } });
    await expect(save(current)).rejects.toThrow('asset or document');
    expect(f.fileEvidence.preview(draft.evidence.id).retained_as_evidence).toBeUndefined();
    expect((await f.command(check)).evidence_resolution).toEqual({ status: 'stopped' });
  });

  it('keeps the original cited version through a lost reply, a replacement and a retry', async () => {
    const { f, draft, check } = await evidenceDraft();
    await f.service.command(check, { ...owner, user_id: 'another' });
    f.onAssetChanged.mockRejectedValueOnce(new Error('interrupted'));
    await expect(f.service.command(draft, owner, 'webclient')).rejects.toMatchObject({ code: 'unavailable' });
    const cited = f.read().readings.hose_length!.evidence.at(-1)!;
    const current = await f.replaceFile(draft.evidence.id, 'Corrected report');
    const replacement = { ...draft, replace_evidence: cited, selection_revision: current.selection_revision,
      expected: { ...draft.expected, value: f.read().readings.hose_length! } };
    await expect(f.command(replacement)).rejects.toThrow('already used');
    const updated = await f.command({ ...replacement, request_id: 'evidence-request-002' });
    expect(updated.evidence_resolution).toMatchObject({ status: 'saved', replaced: true });
    const original = await f.command(check);
    expect(original.evidence_resolution).toEqual({ status: 'saved', path: draft.path, as_of: draft.expected.value.as_of,
      version_id: cited.id, replaced: false });
    expect(await f.command(draft)).toEqual(original);
    expect(f.read().readings.hose_length!.evidence.at(-1)!.id).not.toBe(cited.id);
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toEqual([f.read().readings.hose_length]);
  });

  it('stops late delivery and rolls back a retained file and receipt if the observation comparison fails', async () => {
    const { f, draft, check } = await evidenceDraft();
    await expect(f.command({ ...check, asset_created_at: check.asset_created_at - 1 })).rejects.toThrow('asset changed');
    const other = await f.attach('Second report');
    await f.command({ ...draft, ...other, request_id: 'evidence-request-003' });
    await expect(f.command(draft)).rejects.toThrow('observation changed');
    expect(f.fileEvidence.preview(draft.evidence.id).retained_as_evidence).toBeUndefined();
    expect((await f.command(check)).evidence_resolution).toEqual({ status: 'stopped' });
    await expect(f.command({ ...draft, expected: { ...draft.expected, value: f.read().readings.hose_length! } })).rejects.toThrow('stopped');
    expect(f.read().readings.hose_length!.evidence.at(-1)!.file_version?.source_id).toBe(other.evidence.id);
  });

  it('adds file evidence without reclaiming an automatic observation or changing its source and time', async () => {
    const f = await fixture();
    f.work.writeAsset({ id: f.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'paired-owner' }, readings: { pressure: null } });
    f.work.bindAssetObservations({ id: 'device', asset_id: f.id, actor_ref: 'device', source_ref: 'device:pressure', fields: ['readings.pressure'], enabled: true });
    f.work.writeAssetObservations({ binding_id: 'device', actor_ref: 'device', readings: { pressure: { value: 2, unit: 'bar', as_of: Date.parse('2026-10-23T11:00:00Z'), evidence: [] } } });
    const file = await f.attach('pressure log');
    const before = f.read(); const input: AssetAddEvidenceCommand = { action: 'asset.add_evidence', id: f.id, path: 'readings.pressure',
      expected: { value: before.readings.pressure!, source: before.field_sources['readings.pressure']! }, ...file };
    await f.command(input); const after = f.read();
    expect(after.field_sources).toEqual(before.field_sources); expect(after.automatic_updates).toEqual(before.automatic_updates);
    const citation = after.readings.pressure!.evidence[0]!;
    expect(citation).toMatchObject({ collection: 'file', file_version: { source_id: file.evidence.id } });
    expect(citation.id).not.toBe(file.evidence.id);
    expect(after.readings.pressure).toEqual({ ...before.readings.pressure, evidence: [citation] });
    expect(f.work.listAssetObservationBindings(f.id)[0]?.enabled).toBe(true);
    const changes = (f.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n; await f.command(input);
    expect((f.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes);
    expect(f.work.assetReadingHistory(f.id, 'pressure')).toHaveLength(1);
    f.work.writeAssetObservations({ binding_id: 'device', actor_ref: 'device', readings: { pressure: { value: 3, unit: 'bar', as_of: Date.parse('2026-10-23T11:01:00Z'), evidence: [] } } });
    expect(f.read().readings.pressure?.value).toBe(3);
    await expect(f.command(input)).rejects.toThrow('observation changed');
  });

  it('checks attachment membership inside the write and preserves manual handoffs when adding a citation', async () => {
    const f = await fixture(); const input = f.copy(); await f.command(input);
    const prior = f.read(); await f.command({ action: 'asset.automatic_updates', id: f.id, path: 'readings.hose_length', expected: { value: prior.readings.hose_length!, source: prior.field_sources['readings.hose_length']! } });
    const before = f.read(); const file = await f.attach('hose length log');
    const citation: AssetAddEvidenceCommand = { action: 'asset.add_evidence', id: f.id, path: 'readings.hose_length',
      expected: { value: before.readings.hose_length!, source: before.field_sources['readings.hose_length']! }, ...file };
    await expect(f.command({ ...citation, attachment_id: 'another-assets-link' })).rejects.toThrow('no longer attached');
    await f.command(citation); expect(f.read().automatic_updates).toEqual(before.automatic_updates); expect(f.read().field_sources).toEqual(before.field_sources);
    await f.annotations.deleteLink(file.attachment_id); await expect(f.command(citation)).rejects.toThrow('no longer attached');
  });

  it('keeps the exact cited bytes readable through replacement and changes the citation only on confirmation', async () => {
    const f = await fixture(); await f.command(f.copy());
    const path = 'readings.hose_length';
    const reading = () => f.read().readings.hose_length!;
    const before = reading(); const source = f.read().field_sources[path]!;
    const file = await f.attach('v1 document bytes');
    const add: AssetAddEvidenceCommand = { action: 'asset.add_evidence', id: f.id, path, expected: { value: before, source }, ...file };
    await f.command(add);
    const cited = reading().evidence.at(-1)!;
    const current = await f.replaceFile(file.evidence.id, 'v2 document bytes');
    const preview = async (id: string) => Buffer.from((await f.savedFile(id)).bytes_b64, 'base64').toString('utf8');
    expect(await preview(cited.id)).toBe('v1 document bytes');
    expect(await preview(current.file_id)).toBe('v2 document bytes');
    expect(reading().evidence).toContainEqual(cited);
    expect(f.fileEvidence.selection(cited.id).library_version_key).toBe(cited.file_version?.key);
    expect(current.library_version_key).not.toBe(cited.file_version?.key);
    expect(f.fileEvidence.preview(current.file_id, { kind: 'version', version_id: cited.id })).toMatchObject({ retained_as_evidence: true });

    const confirm = { ...add, expected: { value: reading(), source }, replace_evidence: cited };
    await expect(f.command(confirm)).rejects.toMatchObject({ code: 'resource_changed' });
    const other = await f.attach('unrelated document');
    await expect(f.command({ ...confirm, ...other })).rejects.toThrow('same supporting file');
    const confirmed = { ...confirm, selection_revision: current.selection_revision };
    await f.command(confirmed);
    const updated = reading().evidence.at(-1)!;
    expect(updated.id).not.toBe(cited.id);
    expect(await preview(updated.id)).toBe('v2 document bytes');
    expect(reading()).toEqual({ ...before, evidence: [...before.evidence, updated] });
    expect(f.read().field_sources[path]).toEqual(source);
    expect(f.work.assetReadingHistory(f.id, 'hose_length')).toEqual([reading()]);
    await f.command(confirmed);
    expect(reading().evidence).toEqual([...before.evidence, updated]);

    await f.command({ action: 'asset.delete', id: f.id, confirmed: true });
    expect(f.fileEvidence.getVersion(cited.id)).toBeNull();
    expect(f.fileEvidence.getVersion(updated.id)).toBeNull();
    expect(await preview(current.file_id)).toBe('v2 document bytes');
  });

  it('confirms a legacy condition citation to the reviewed current file', async () => {
    const f = await fixture(); const file = await f.attach('current inspection');
    const path = 'observations.inspected';
    const legacy = { ...file.evidence, field: 'checklist', value: 'passed' };
    await f.command({ action: 'asset.update', id: f.id, patch: {
      observations: { inspected: { active: true, as_of: Date.now(), certainty: 'confirmed', source: 'owner', evidence: [legacy] } },
    } });
    const asset = f.read(); const condition = asset.observations.inspected!;
    await f.command({ action: 'asset.add_evidence', id: f.id, path, expected: { value: condition, source: asset.field_sources[path]! },
      ...file, replace_evidence: legacy });
    const citation = f.read().observations.inspected!.evidence[0]!;
    expect(citation).toMatchObject({ field: 'checklist', value: 'passed', file_version: { source_id: legacy.id } });
    expect(citation.id).not.toBe(legacy.id);
    expect(f.read().observations.inspected).toEqual({ ...condition, evidence: [citation] });
  });

  it('does not enroll a recipe version that changed after the owner reviewed it', async () => {
    const f = await fixture(); const recipes = createRecipeStore(f.directory, f.db); f.service.bindRecipes(recipes);
    const recipe = JSON.parse(readFileSync('community/recipes/record-asset-evidence-paperless.json', 'utf8')) as RecipeDefinition;
    const digest = (value: RecipeDefinition) => createHash('sha256').update(canonicalJsonString(canonicalRecipeDefinition(value))).digest('hex');
    recipes.save(recipe, 'fixture', 'bundled', Date.now());
    await f.command({ action: 'asset.update', id: f.id, patch: { readings: { hose_length: null } } });
    const expected_recipe_hash = digest(recipe); recipe.metadata.description += ' Updated after review.'; recipes.save(recipe, 'fixture', 'bundled', Date.now() + 1);
    await expect(f.command({ action: 'binding.save', asset_id: f.id, recipe_id: recipe.recipe_id, fields: ['readings.hose_length'], expected_recipe_hash })).rejects.toThrow('changed while you were reviewing');
    expect(f.work.listAssetObservationBindings(f.id)).toEqual([]);
    await f.command({ action: 'binding.save', asset_id: f.id, recipe_id: recipe.recipe_id, fields: ['readings.hose_length'], expected_recipe_hash: digest(recipe) });
    expect(f.work.listAssetObservationBindings(f.id)[0]).toMatchObject({ enabled: true, fields: ['readings.hose_length'], recipe_hash: digest(recipe) });
  });
});
