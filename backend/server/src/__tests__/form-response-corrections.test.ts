import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { setupFormCorrections } from './helpers/form-correction-fixture.js';
import { makeReceptionHandlers, type ReceptionRpcDeps } from '../reception-rpc-handler.js';
import { stageDropBlobStream } from '../ports/reception/drop-blob-storage.js';

const token = (url: string | undefined) => new URL(url!).searchParams.get('t')!;

it('accepts one response, compares the original, and only updates reviewed fields', async () => {
  const db = new Database(':memory:');
  try {
    const fixture = await setupFormCorrections(db, () => 'https://reception.example.test');
    const { corrections, responses, original, submissions, source, createInput, now, id } = fixture;
    expect((await corrections.list(id)).fields.map(field => field.name)).toEqual(['reference', 'service', 'other']);
    await expect(corrections.create(createInput(['internal']))).rejects.toMatchObject({ code: 'bad_request' });
    const request = createInput();
    const { handlers } = makeReceptionHandlers({ formCorrections: corrections } as ReceptionRpcDeps)!;
    await expect(handlers['reception.form_correction.create'](request, { instance_id: null } as never))
      .rejects.toMatchObject({ code: 'permission_denied' });
    const prepared = await handlers['reception.form_correction.create'](request, { instance_id: 'paired-owner' } as never);
    expect(await corrections.create(request)).toEqual(prepared);
    const bearer = token(prepared.share_url);
    const submit = (reference: string) => corrections.submit(request.correction_id, bearer, { reference, service: 'express' });
    const page = await corrections.publicForm(request.correction_id, bearer);
    expect(page?.state).toBe('awaiting');
    expect(JSON.stringify(page)).not.toContain(original.reference);
    await expect(corrections.submit(request.correction_id, bearer, { reference: 'ORDER-NEW', service: 'other' })).resolves.toBe('invalid');
    const outcomes = await Promise.all([submit('ORDER-NEW'), submit('ORDER-SECOND')]);
    expect(outcomes.sort()).toEqual(['received', 'saved']);
    expect(responses.findById(id.submission_id)?.values).toEqual(original);

    const opened = await corrections.get(request);
    const replacement = opened.fields[0]?.proposed;
    expect(['ORDER-NEW', 'ORDER-SECOND']).toContain(replacement);
    expect(opened.fields[1]).toMatchObject({ original: 'standard', proposed: 'Express delivery' });
    responses.updateContent(id.submission_id, { values: { ...original, reference: 'Owner edit' }, visitor: {} }, now());
    await expect(corrections.apply({ ...request, review_revision: opened.review_revision! })).rejects.toMatchObject({ code: 'resource_changed' });
    const reviewed = await corrections.get(request);
    expect(reviewed.fields[0]).toMatchObject({ original: original.reference, current: 'Owner edit', proposed: replacement });
    responses.updateContent(id.submission_id, { values: { ...original, reference: 'Owner edit', other: 'New shipping note' }, visitor: {} }, now());
    const apply = () => corrections.apply({ ...request, review_revision: reviewed.review_revision! });
    const result = await apply();
    expect(result.request.state).toBe('applied');
    expect(result.response).toMatchObject({
      values: { reference: replacement, service: 'express', other: 'New shipping note', internal: 'owner-only' },
      origin_actor: 'anonymous',
      visitor: {},
    });
    expect(submissions.findById(id.submission_id)).toEqual(source);
    responses.updateContent(id.submission_id, { values: { ...result.response.values, reference: 'Later owner edit' }, visitor: {} }, now());
    expect((await apply()).response.values.reference).toBe('Later owner edit');
    expect(JSON.stringify(db.prepare('SELECT answer_blob FROM reception_form_correction').all())).not.toContain(replacement!);
  } finally { db.close(); }
});

it('honors expiry, revocation and pause on visitor links', async () => {
  const db = new Database(':memory:');
  try {
    const { corrections, createInput, advance, setPaused } = await setupFormCorrections(db, () => 'https://reception.example.test');
    const request = createInput();
    const opened = await corrections.create(request);
    const bearer = token(opened.share_url);
    setPaused(true);
    expect(await corrections.submit(request.correction_id, bearer, { reference: 'replacement', service: 'express' })).toBe('closed');
    setPaused(false);
    expect(corrections.cancelAll()).toBe(1);
    expect(await corrections.publicForm(request.correction_id, bearer)).toBeNull();
    expect((await corrections.get(request)).request.state).toBe('cancelled');
    const expiring = createInput();
    const prepared = await corrections.create(expiring);
    advance(prepared.request.expires_at - prepared.request.created_at);
    expect(await corrections.publicForm(expiring.correction_id, token(prepared.share_url))).toBeNull();
    expect((await corrections.get(expiring)).request.state).toBe('expired');
  } finally { db.close(); }
});

it('retains one replacement per link and binds review to the current attachment on that response', async () => {
  const db = new Database(':memory:');
  const scratch = mkdtempSync(join(tmpdir(), 'recued-form-correction-'));
  try {
    const f = await setupFormCorrections(db, () => 'https://reception.example.test', scratch);
    const { corrections, createInput, responses, original, id, attachmentStorage, submissions, source } = f;
    const files = attachmentStorage!.files;
    const first = createInput(['certificate']);
    const other = createInput(['certificate']);
    expect((await corrections.list(id)).fields).toContainEqual({ name: 'certificate', label: 'Insurance certificate', attachment: true });
    const firstToken = token((await corrections.create(first)).share_url);
    const otherToken = token((await corrections.create(other)).share_url);
    await expect(corrections.submit(first.correction_id, firstToken, { certificate: original.certificate! })).resolves.toBe('invalid');
    const upload = async (request: typeof first, bearer: string, filename: string) => {
      const blob = await stageDropBlobStream(Readable.from([Buffer.from(filename)]), { drop_blobs_root: scratch, size_cap_bytes: 1024 });
      try {
        return await corrections.submit(request.correction_id, bearer, {}, { filename, mimeType: 'text/plain', blob });
      } finally { await blob.dispose(); }
    };
    const outcomes = await Promise.all([
      upload(first, firstToken, 'first-proposal.txt'),
      upload(first, firstToken, 'concurrent-proposal.txt'),
    ]);
    expect(outcomes.sort()).toEqual(['received', 'saved']);
    expect(files.list({ platform: 'file', slug: 'received' })).toHaveLength(2);
    expect(responses.findById(id.submission_id)?.values).toEqual(original);
    const firstView = await corrections.get(first);
    const firstFile = firstView.fields[0]?.files?.proposed;
    expect(firstFile?.file_id).toBeTruthy();

    await expect(upload(other, otherToken, 'renewed-certificate.txt')).resolves.toBe('saved');
    const otherView = await corrections.get(other);
    const applyOther = () => corrections.apply({ ...other, review_revision: otherView.review_revision! });
    const applied = await applyOther();
    expect(applied.response.values.certificate).toBe(otherView.fields[0]?.files?.proposed?.file_id);
    expect(await applyOther()).toEqual(applied);
    await expect(corrections.apply({ ...first, review_revision: firstView.review_revision! })).rejects.toMatchObject({ code: 'resource_changed' });
    expect((await corrections.get(first)).fields[0]?.files?.current?.filename).toBe('renewed-certificate.txt');
    expect((await corrections.get(other)).fields[0]?.files?.original?.filename).toBe('certificate-2026.txt');
    expect((await files.readBytes(original.certificate!)).bytes.toString()).toBe('Coverage expires in 2026.');
    expect((await files.readBytes(applied.response.values.certificate as string)).bytes.toString()).toBe('renewed-certificate.txt');
    expect(submissions.findById(id.submission_id)).toEqual(source);
  } finally {
    db.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
