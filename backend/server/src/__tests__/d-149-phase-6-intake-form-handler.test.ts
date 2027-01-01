/** D-149 P6 § A.5.3 — intake_form GET + POST integration tests.
 *
 *  Covers:
 *    - Token-less request returns 401.
 *    - Authorized GET renders the form HTML + HTTP headers
 *      (CSP / no-store / X-Frame-Options DENY / Referrer-Policy
 *      no-referrer).
 *    - User-only metadata fields ABSENT from the rendered HTML
 *      (no-leak invariant per spec § A.5.3 line 760).
 *    - Honeypot fields ABSENT from the visitor packet but present in
 *      the rendered HTML (off-screen-positioned via the substrate CSS).
 *    - POST with valid form succeeds + persists a submission row + the
 *      submission_blob is sub_dek-encrypted (round-trips via the
 *      form-pii open helper).
 *    - POST rejects stale / missing form_nonce.
 *    - POST rejects mismatched Origin.
 *    - POST rejects unknown form fields.
 *    - POST tags honeypot-tripped submissions as `'spam'` + still
 *      returns 200 success (no bot signal).
 *    - POST tags email-domain-allowlist failures as `'rejected_domain'`.
 *    - 4xx / 5xx HTML pages still set the closed-list security headers. */

import Database from 'better-sqlite3';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { IntakeFormConfig } from '@recued/contracts';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { createIntakeDraftStore } from '../storage/reception-intake-drafts.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import {
  createReceptionPortHandler,
  type ReceptionPortHandlerDeps,
} from '../ports/reception/handler.js';
import { createVisitorOf } from '../network/visitor.js';
import {
  computeBearerHmac,
  deriveReceptionPepper,
} from '../ports/reception/server-secret-pepper.js';
import { createInMemoryIntakeFormNonceStore } from '../ports/reception/handlers/intake-form.js';
import {
  deriveFormSubmissionPiiKeyFromSubDek,
  openFormSubmissionField,
} from '../ports/reception/form-pii.js';
import type { AuditLogStore } from '@recued/storage';
import { createEncryptedBlobStore } from '../storage/blob-store.js';
import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { collectionTableName } from '../collections/table.js';
import { resolveIntakeFormAttachment } from '../reception-form-attachment.js';
import { composeReceptionRecipeRunnerAdapter } from '../reception-recipe-runner-adapter.js';
import { createIntakeDetails } from '../reception-intake-details.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createFormResponseStore } from '../storage/form-response-store.js';
import { makeFormResponseHandlers } from '../form-response-handler.js';
import { makeReceptionHandlers } from '../reception-rpc-handler.js';
import { createPreviewHashStore } from '../ports/reception/preview-hash.js';

const NOW = 1_700_000_000_000;
const SUB_DEK = new Uint8Array(32).fill(0x6e);
const PEPPER = deriveReceptionPepper(Buffer.alloc(32, 0xa1));
const DAY = 24 * 60 * 60 * 1000;

const fakeAudit = (): AuditLogStore & { calls: Array<unknown> } => {
  const calls: Array<unknown> = [];
  return {
    logActivity: async (input: unknown) => {
      calls.push(input);
      return undefined;
    },
    listActivity: async () => [],
    listAgentAccess: async () => [],
    listProvenanceLinks: async () => [],
    timeline: async () => [],
    bumpInsightSnapshotIfDifferent: async () => null,
    queryRecipeInsight: async () => null,
    calls,
  } as unknown as AuditLogStore & { calls: Array<unknown> };
};

const buildEnv = () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const store = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  const submission = createReceptionFormSubmissionStore(db);
  const formNonce = createInMemoryIntakeFormNonceStore();
  return { db, store, cache, limiter, submission, formNonce };
};

const goodConfig: IntakeFormConfig = {
  display_name: 'Mary Smith',
  instructions: 'Tell me about your project.',
  success_message: 'Got it — thanks!',
  submit_button_label: 'Send',
  form_definition: {
    form_definition_id: 'fd_client_inquiry_v1',
    fields: [
      { name: 'your_name', type: 'text', label: 'Your name', required: true },
      {
        name: 'service_interest',
        type: 'enum',
        label: 'What can I help with?',
        required: true,
        values: ['consulting', 'training', 'other'],
      },
      { name: 'details', type: 'textarea', label: 'Tell me more', required: true },
      // Honeypot — included in form_definition so the substrate's
      // closed-list gate accepts it as a honeypot name; absent from
      // visitor-visible packet.
      { name: 'website', type: 'text', label: 'Website', required: false },
    ],
    user_only_field_names: ['internal_classification', 'reliability_score'],
  },
  submission_processing_rule: {
    target_kind: 'task',
    fields_to_include_in_target: ['your_name', 'service_interest', 'details'],
    fields_to_attach_as_metadata: [],
  },
  anti_spam: {
    honeypot_fields: ['website'],
    rate_limit_per_ip: 5,
    require_proof_of_work: false,
    require_captcha: false,
  },
  required_visitor_fields: { email: 'required' },
};

const insertEndpoint = (
  env: ReturnType<typeof buildEnv>,
  bearer: string,
  config: IntakeFormConfig = goodConfig,
) => {
  const endpoint_id = 'ep-intake-1';
  env.store.create({
    endpoint_id,
    kind: 'intake_form',
    packet_declaration: {
      packet_kind: 'intake_form_packet',
      source_query_ref: {
        kind: 'reception_form_definition',
        form_definition_id: 'fd_client_inquiry_v1',
      },
    },
    bearer_secret_hmac: computeBearerHmac(bearer, PEPPER),
    created_at: NOW - DAY,
    created_by_client_id: 'inst-1',
    expires_at: null,
    long_lived_acknowledged_at: NOW - DAY,
    metadata: config as unknown as Record<string, unknown>,
  });
  env.store.enable(endpoint_id, NOW);
  return endpoint_id;
};

const fakeReq = (
  method: string,
  url: string,
  body?: string,
  headers?: Record<string, string>,
  remoteAddress = '203.0.113.7',
): IncomingMessage => {
  const socket = new Socket();
  Object.defineProperty(socket, 'remoteAddress', { value: remoteAddress });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  Object.assign(req.headers, headers ?? {});
  if (body !== undefined) {
    setImmediate(() => {
      req.emit('data', Buffer.from(body, 'utf8'));
      req.emit('end');
    });
  }
  return req;
};

const fakeRes = () => {
  const bodyChunks: Array<string | Buffer> = [];
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    writeHead(status: number, values: Record<string, string>) {
      res.statusCode = status;
      for (const [name, value] of Object.entries(values)) res.setHeader(name, value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(body?: string | Buffer) {
      if (body !== undefined) bodyChunks.push(body);
    },
    write(body: string | Buffer) {
      bodyChunks.push(body);
    },
    get body(): string {
      return bodyChunks
        .map((c) => (typeof c === 'string' ? c : c.toString('utf8')))
        .join('');
    },
    get status(): number {
      return res.statusCode;
    },
  } as unknown as ServerResponse & { status: number; body: string };
  return res;
};

const buildHandler = (
  env: ReturnType<typeof buildEnv>,
  audit?: AuditLogStore,
  overrides: Partial<ReceptionPortHandlerDeps> = {},
) =>
  createReceptionPortHandler({
    getStore: () => env.store,
    getCache: () => env.cache,
    getRateLimiter: () => env.limiter,
    getPepper: () => PEPPER,
    now: () => NOW,
    getIntakeFormSubmissionStore: () => env.submission,
    getIntakeFormNonceStore: () => env.formNonce,
    getIntakeFormSubmissionPiiKey: () => deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK),
    auditLog: audit ?? fakeAudit(),
    ...overrides,
  });

describe('Visitor updates on intake receipts', () => {
  const setup = (enabled = true) => {
    const env = buildEnv();
    const responses = createFormResponseStore(env.db);
    const config = enabled ? { ...goodConfig, allow_additional_details: true }
      : { ...goodConfig, visitor_receipt: { enabled: true } };
    const endpointId = insertEndpoint(env, 'goodbearer', config);
    let clock = NOW;
    const now = () => clock;
    const auditLog = fakeAudit();
    const previewStore = createPreviewHashStore();
    const intakeDetails = createIntakeDetails({
      db: env.db, endpoints: env.store, codec: createPreapprovalCodec(() => SUB_DEK), getPepper: () => PEPPER, now,
    });
    const handler = buildHandler(env, auditLog, { now, intakeDetails });
    const { handlers } = makeReceptionHandlers({
      intakeDetails, getStore: () => env.store, getPreviewStore: () => previewStore, getPepper: () => PEPPER,
      getShareBaseUrl: () => 'https://reception.example.test', now, auditLog,
      broadcast: event => { if (event.kind === 'reception.endpoint_changed') env.cache.invalidate(event.endpoint_id); },
    })!;
    const headers = {
      host: 'localhost', origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded',
    };
    const request = async (path: string, values?: URLSearchParams, origin = headers.origin) => {
      const res = fakeRes();
      await handler(fakeReq(values ? 'POST' : 'GET', path, values?.toString(), { ...headers, origin }), res);
      return res;
    };
    const original = async (website = '') => {
      const fields = {
        your_name: 'Visitor One', service_interest: 'consulting', details: 'Original answers',
      };
      const response = await request('/reception/intake/ep-intake-1?t=goodbearer', new URLSearchParams({
        ...fields, visitor_email: 'visitor@example.test', website, t: 'goodbearer',
        form_nonce: env.formNonce.issue(endpointId, now()),
      }));
      expect(response.status, response.body).toBe(200);
      const link = /href="(\/reception\/intake-details\/[^"]+)"/.exec(response.body)?.[1];
      return { response, link, fields, submission_id: link ? new URL(link, headers.origin).pathname.split('/').at(-1)! : '' };
    };
    const begin = async (path: string) => {
      const page = await request(path);
      expect(page.status, page.body).toBe(200);
      const nonce = /name="nonce" value="([^"]+)"/.exec(page.body)?.[1];
      expect(nonce).toBeTruthy();
      return nonce!;
    };
    return {
      ...env, intakeDetails, responses, endpointId, auditLog, handlers, now, request, original, begin,
      advance: (ms: number) => { clock += ms; },
    };
  };

  it('holds one sealed update against its original response and removes it from review only on acknowledgement', async () => {
    const f = setup();
    try {
      const { link, fields, submission_id } = await f.original();
      expect(link).toBeTruthy();
      const original = f.submission.findById(submission_id)!;
      const webclient = { instance_id: 'paired', client_kind: 'webclient' } as never;
      const bridge = { instance_id: 'paired-bridge', client_kind: 'bridge' } as never;
      const { handlers } = f;
      await expect(handlers['reception.intake_details.list']({}, { instance_id: null } as never))
        .rejects.toMatchObject({ code: 'permission_denied' });
      await expect(handlers['reception.intake_details.get']({ submission_id }, bridge))
        .rejects.toMatchObject({ code: 'unauthorized' });
      const nonce = await f.begin(link!);
      const text = 'Please include the east entrance.\nRing <bell> twice.';
      const send = new URLSearchParams({ nonce, text });
      expect((await f.request(link!, send, 'https://other.example.test')).status).toBe(403);
      expect((await f.request(link!, new URLSearchParams({ nonce, text, your_name: 'Replacement' }))).status).toBe(400);
      const results = await Promise.all([f.request(link!, send), f.request(link!, send)]);
      expect(results.map(result => result.status)).toEqual([200, 200]);
      expect(results[0]!.body).toBe(results[1]!.body);
      expect(results[0]!.body).toContain('Details received');
      expect((await f.request(link!, new URLSearchParams({ text: 'Another note' }))).body).toBe(results[0]!.body);
      expect(f.store.readAccessLog({ endpoint_id: '__intake_details__' })).toContainEqual(expect.objectContaining({
        url_path_redacted: '/reception/intake-details/<redacted>', action_taken: 'submit',
      }));
      expect(f.submission.findById(submission_id)).toEqual(original);
      const pending = await handlers['reception.intake_details.list']({}, webclient);
      const summary = pending.notes[0]!;
      expect(pending.notes).toEqual([{
        submission_id, endpoint_id: f.endpointId, form_name: goodConfig.display_name, received_at: f.now(),
        reviewed_at: null, has_form_response: false,
      }]);
      expect(JSON.stringify(f.db.prepare('SELECT note_blob FROM reception_intake_details').all())).not.toContain('east entrance');
      expect((await handlers['reception.intake_details.get']({ submission_id }, webclient)).note?.text).toBe(text);

      f.responses.accept({
        submission_id, endpoint_id: f.endpointId, form_definition_id: goodConfig.form_definition.form_definition_id,
        definition_snapshot: { ...goodConfig.form_definition }, values: fields, visitor: {}, submitted_at: original.submitted_at,
        accepted_at: f.now(), metadata: {},
      });
      const stored = f.responses.findById(submission_id);
      const get = makeFormResponseHandlers({ store: f.responses, intakeDetails: f.intakeDetails })!.handlers['form_response.get'];
      expect((await get({ submission_id }, bridge)).response).toEqual(stored);
      expect((await get({ submission_id }, webclient)).response?.visitor_details).toMatchObject({ text, has_form_response: true });
      const review = () => handlers['reception.intake_details.review']({
        submission_id, received_at: summary.received_at,
      }, webclient);
      f.advance(1);
      expect(await review()).toEqual({ reviewed: true });
      expect(await review()).toEqual({ reviewed: true });
      expect((await handlers['reception.intake_details.list']({}, webclient)).notes).toEqual([]);
      expect((await get({ submission_id }, webclient)).response?.visitor_details).toMatchObject({ text, reviewed_at: f.now() });
      expect(f.responses.findById(submission_id)).toEqual(stored);

      f.db.prepare('DELETE FROM reception_form_submission WHERE submission_id=?').run(submission_id);
      expect((await get({ submission_id }, webclient)).response?.visitor_details?.text).toBe(text);
      f.db.prepare('DELETE FROM form_response WHERE submission_id=?').run(submission_id);
      expect(await f.intakeDetails.get({ submission_id })).toBeNull();
      expect((await f.request(link!)).status).toBe(404);
    } finally { f.db.close(); }
  });

  it('keeps existing receipts and suppresses filtered or expired updates', async () => {
    const optOut = setup(false);
    try {
      const plain = await optOut.original();
      expect(plain.response.body).toContain('Your receipt');
      expect(plain.link).toBeUndefined();
      const { auditLog, handlers } = optOut;
      const set = (allow_additional_details: boolean) => handlers['reception.endpoint.set_intake_details'](
        { endpoint_id: optOut.endpointId, allow_additional_details },
        { instance_id: 'paired', client_kind: 'webclient' } as never,
      );
      const metadata = optOut.store.findById(optOut.endpointId)?.metadata;
      expect(await set(true)).toEqual({ ok: true });
      const offered = await optOut.original();
      expect(offered.link).toBeTruthy();
      expect(await set(false)).toEqual({ ok: true });
      expect(optOut.store.findById(optOut.endpointId)).toMatchObject({ enabled: true, metadata });
      expect((await optOut.request(offered.link!)).status).toBe(404);
      expect(await set(false)).toEqual({ ok: true });
      expect(auditLog.calls.filter(call => (call as { action: string }).action === 'endpoint.intake_details_updated')).toHaveLength(2);
    } finally { optOut.db.close(); }

    const f = setup();
    try {
      const spam = await f.original('honeypot');
      const ordinary = await f.original();
      expect(f.submission.findById(spam.submission_id)?.processing_outcome).toBe('spam');
      const spamNonce = await f.begin(spam.link!);
      const ordinaryNonce = await f.begin(ordinary.link!);
      const response = await f.request(spam.link!, new URLSearchParams({ nonce: spamNonce, text: 'Do not retain this' }));
      expect(response.status).toBe(200);
      expect(response.body).toContain('Details received');
      expect(response.getHeader('referrer-policy')).toBe('no-referrer');
      expect((await f.request(spam.link!)).body).toBe(response.body);
      expect(await f.intakeDetails.get({ submission_id: spam.submission_id })).toBeNull();
      const mismatched = ordinary.link!.split('?')[0] + '?' + spam.link!.split('?')[1];
      expect((await f.request(mismatched)).status).toBe(404);
      f.store.disable(f.endpointId, f.now());
      expect((await f.request(ordinary.link!)).status).toBe(404);
      f.store.enable(f.endpointId, f.now());
      f.advance(7 * DAY);
      expect((await f.request(ordinary.link!, new URLSearchParams({ nonce: ordinaryNonce, text: 'Too late' }))).status).toBe(404);
      expect(f.intakeDetails.list({}).notes).toEqual([]);
    } finally { f.db.close(); }
  });
});

describe('Reception form attachments', () => {
  const path = '/reception/intake/ep-intake-1?t=goodbearer';
  const pdf = '%PDF-1.7\nReceipt attachment';
  const receivedFiles = { platform: 'file', slug: 'received', limit: 10 } as const;
  const configure = (required: boolean) => {
    const env = buildEnv();
    const scratchRoot = mkdtempSync(join(tmpdir(), 'intake-attachment-'));
    const config: IntakeFormConfig = {
      ...goodConfig,
      form_definition: { ...goodConfig.form_definition, fields: [
        ...goodConfig.form_definition.fields, { name: 'damage_photo', label: 'Evidence', type: 'file', required },
      ] },
      submission_processing_rule: { ...goodConfig.submission_processing_rule, fields_to_attach_as_metadata: ['damage_photo'] },
      anti_spam: { ...goodConfig.anti_spam, rate_limit_per_ip: 1 },
    };
    insertEndpoint(env, 'goodbearer', config);
    const blobs = createEncryptedBlobStore(join(scratchRoot, 'cas'), () => SUB_DEK);
    const files = createInboundFileCollection({
      db: env.db, blobs, slug: 'received', bus: createWarehouseEventBus(),
      gate: createStorageGate({ quota: 16 * 1024 * 1024, reservePct: 0, surface: 'collection:file:received' }),
    });
    const audit = fakeAudit();
    const binding = {
      version: 1 as const, form_definition_id: config.form_definition.form_definition_id, recipe_id: 'review-evidence',
      recipe_version: 1, pair_revision: `d200-pair-v1-${'a'.repeat(64)}` as const,
    };
    const run = vi.fn(async ({ submission }: { submission: Record<string, unknown> }) => {
      const file = await files.readBytes(String(submission.damage_photo));
      expect(file.bytes.toString()).toBe(pdf);
      return { kind: 'completed' as const, output: { render: [], sidebar: [] } };
    });
    const runViaDoor = composeReceptionRecipeRunnerAdapter({
      runner: { run }, submissionStore: env.submission,
      getFormSubmissionPiiKey: () => deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK),
    });
    const overrides: Partial<ReceptionPortHandlerDeps> = {
      intakeAttachmentStorage: { db: env.db, blobs, scratchRoot, files },
      ...(required ? {
        resolveIntakeFormRecipePair: () => ({ kind: 'ready', binding, renders_response: false, uses_ai: false }),
        coordinateIntakeFormPairedRun: async input => {
          const outcome = await runViaDoor(input);
          return outcome.kind === 'no_door' ? { kind: 'refused' } : outcome;
        },
      } : {}),
    };
    return {
      ...env, blobs, files, audit, run, scratchRoot, handler: buildHandler(env, audit, overrides),
      restart: () => {
        const freshNonces = createInMemoryIntakeFormNonceStore();
        return buildHandler(env, audit, { ...overrides, getIntakeFormNonceStore: () => freshNonces });
      },
      close: () => { env.db.close(); rmSync(scratchRoot, { recursive: true, force: true }); },
    };
  };

  const open = async (handler: ReturnType<typeof buildHandler>) => {
    const res = fakeRes();
    await handler(fakeReq('GET', path), res);
    expect(res.status, res.body).toBe(200);
    const nonce = /name="form_nonce" value="([^"]+)"/.exec(res.body)?.[1];
    expect(nonce).toBeTruthy();
    return { nonce: nonce!, html: res.body };
  };
  const send = async (
    handler: ReturnType<typeof buildHandler>, nonce: string, upload: Blob | string | null, details = 'Package came torn',
  ) => {
    const data = new FormData();
    data.append('form_nonce', nonce);
    data.append('your_name', 'Visitor One');
    data.append('service_interest', 'other');
    data.append('details', details);
    data.append('visitor_email', 'visitor@example.test');
    if (upload instanceof Blob) data.append('damage_photo', upload, 'evidence.pdf');
    else if (upload === null) data.append('damage_photo', new Blob([], { type: 'application/octet-stream' }), 'blank-upload');
    else data.append('damage_photo', upload);
    const wire = new Request('http://localhost' + path, { method: 'POST', body: data });
    const req = fakeReq('POST', path, undefined, {
      host: 'localhost', origin: 'http://localhost', 'content-type': wire.headers.get('content-type')!,
    });
    // Native forms send filename="" for an empty file input. Undici would
    // omit the filename parameter for an empty name, so use a fixture name.
    const bytes = upload === null
      ? Buffer.from((await wire.text()).replace('filename="blank-upload"', 'filename=""'))
      : Buffer.from(await wire.arrayBuffer());
    const res = fakeRes();
    const handling = handler(req, res);
    setImmediate(() => {
      // Split across delimiters as a real network body can.
      for (let offset = 0; offset < bytes.length; offset += 53) req.push(bytes.subarray(offset, offset + 53));
      req.push(null);
    });
    await handling;
    return res;
  };
  const uploadPdf = () => new Blob([pdf], { type: 'application/pdf' });

  it('keeps one file and one response across concurrent posts and a retry with fresh nonce state', async () => {
    const f = configure(true);
    try {
      const { nonce, html } = await open(f.handler);
      expect(html).toContain('enctype="multipart/form-data"');
      expect(html).toMatch(/name="damage_photo" type="file"[^>]+ required/);
      const posts = await Promise.all([send(f.handler, nonce, uploadPdf()), send(f.handler, nonce, uploadPdf())]);
      expect(posts.map(post => post.status)).toEqual([200, 200]);
      expect(posts.filter(post => post.body.includes('We already received this submission.'))).toHaveLength(1);
      const rows = f.submission.listPendingForEndpoint('ep-intake-1');
      expect(rows).toHaveLength(1);
      const file = resolveIntakeFormAttachment(rows[0]!, f.files);
      expect(file).toMatchObject({ filename: 'evidence.pdf', mime_type: 'application/pdf', scan_status: 'unscanned' });
      expect(await f.files.readBytes(file!.file_id)).toMatchObject({ bytes: Buffer.from(pdf) });
      expect(f.run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        submission_id: rows[0]!.submission_id, submission: expect.objectContaining({ damage_photo: file!.file_id }),
      }));
      expect((await send(f.restart(), nonce, uploadPdf())).body).toContain('We already received this submission.');
      expect((await send(f.restart(), nonce, uploadPdf(), 'Changed answers')).status).toBe(409);
      expect(f.files.list(receivedFiles)).toHaveLength(1);
      expect(f.run).toHaveBeenCalledOnce();
      const [libraryFile] = f.files.list(receivedFiles);
      const revision = f.files.attachmentLifecycle!.preview(libraryFile!.record_id).version_history!.revision;
      const nextBytes = Buffer.from('%PDF-1.7\nOwner added a newer version');
      await f.files.updateLibraryFile!({ record_id: libraryFile!.record_id, revision, mode: 'add_version' }, {
        upload_id: 'new-library-version', filename: 'later.pdf', mime_type: 'application/pdf',
        content_hash: await f.blobs.put(nextBytes), size_bytes: nextBytes.length,
      }, () => {});
      expect(await f.files.readBytes(libraryFile!.record_id)).toMatchObject({ bytes: nextBytes });
      expect(await f.files.readBytes(file!.file_id)).toMatchObject({ bytes: Buffer.from(pdf) });
      expect(resolveIntakeFormAttachment(rows[0]!, f.files)?.file_id).toBe(file!.file_id);
      expect(readdirSync(join(f.scratchRoot, '_tmp'))).toEqual([]);
    } finally {
      f.close();
    }
  });

  it('supports blank optional attachments and refuses caller-chosen file references', async () => {
    const f = configure(false);
    try {
      const { nonce } = await open(f.handler);
      expect((await send(f.handler, nonce, 'file:' + 'a'.repeat(32))).status).toBe(400);
      expect(f.submission.listPendingForEndpoint('ep-intake-1')).toHaveLength(0);
      expect((await send(f.handler, nonce, null)).status).toBe(200);
      const [row] = f.submission.listPendingForEndpoint('ep-intake-1');
      expect(row?.metadata.intake_attachment).toBeUndefined();
      expect(f.files.list(receivedFiles)).toHaveLength(0);
    } finally {
      f.close();
    }
  });

  it('refuses a missing required file and a mismatched file type before paired execution', async () => {
    const f = configure(true);
    try {
      const { nonce } = await open(f.handler);
      expect((await send(f.handler, nonce, null)).status).toBe(400);
      expect((await send(f.handler, nonce, new Blob(['text'], { type: 'application/pdf' }))).status).toBe(415);
      expect(f.submission.listPendingForEndpoint('ep-intake-1')).toHaveLength(0);
      expect(f.run).not.toHaveBeenCalled();
      expect(f.files.list(receivedFiles)).toHaveLength(0);
      expect(readdirSync(join(f.scratchRoot, '_tmp'))).toEqual([]);
    } finally {
      f.close();
    }
  });

  it('rolls back the response when the file record fails to publish and accepts the same retry', async () => {
    const f = configure(true);
    try {
      const { nonce } = await open(f.handler);
      f.db.exec(`CREATE TRIGGER refuse_intake_file BEFORE INSERT ON "${collectionTableName('file', 'received')}"
        BEGIN SELECT RAISE(ABORT, 'fixture storage refused'); END;`);
      expect((await send(f.handler, nonce, uploadPdf())).status).toBe(503);
      expect(f.submission.listPendingForEndpoint('ep-intake-1')).toHaveLength(0);
      expect(f.files.list(receivedFiles)).toHaveLength(0);
      expect(f.run).not.toHaveBeenCalled();
      f.db.exec('DROP TRIGGER refuse_intake_file');
      expect((await send(f.handler, nonce, uploadPdf())).status).toBe(200);
      expect(f.files.list(receivedFiles)).toHaveLength(1);
      expect(f.run).toHaveBeenCalledOnce();
    } finally {
      f.close();
    }
  });
});

describe('Reception intake drafts', () => {
  const path = '/reception/intake/ep-intake-1?t=goodbearer';

  const configure = () => {
    const env = buildEnv();
    const endpointId = insertEndpoint(env, 'goodbearer');
    let beforeKeyRead: (() => void) | undefined;
    const drafts = createIntakeDraftStore(env.db, () => {
      const action = beforeKeyRead;
      beforeKeyRead = undefined;
      action?.();
      return deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
    });
    const audit = fakeAudit();
    let now = NOW;
    let nonces = createInMemoryIntakeFormNonceStore();
    const handler = buildHandler(env, audit, {
      intakeFormDrafts: drafts, now: () => now, getIntakeFormNonceStore: () => nonces,
    });
    const get = async (url: string) => {
      const res = fakeRes();
      await handler(fakeReq('GET', url), res);
      return res;
    };
    const open = async (url: string) => {
      const res = await get(url);
      expect(res.status, res.body).toBe(200);
      return { nonce: /name="form_nonce" value="([^"]+)"/.exec(res.body)![1]!, html: res.body };
    };
    const post = async (url: string, data: Record<string, string>) => {
      const res = fakeRes();
      await handler(fakeReq('POST', url, new URLSearchParams(data).toString(), {
        host: 'localhost', origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded',
      }), res);
      return res;
    };
    const save = (url: string, nonce: string, details: string) =>
      post(`${url}&save_draft=1`, { form_nonce: nonce, details });
    const resumeLink = (html: string): string =>
      /href="([^"]+)">Resume your form/.exec(html)![1]!.replaceAll('&amp;', '&');

    return {
      ...env, endpointId, audit, get, open, post, save, resumeLink,
      advance: (ms: number) => { now += ms; },
      restart: () => { nonces = createInMemoryIntakeFormNonceStore(); },
      prune: () => drafts.prune(now),
      onNextDraftKeyRead: (action: () => void) => { beforeKeyRead = action; },
    };
  };

  it('preserves the same link across edits and protects the latest answers until the original expiry', async () => {
    const f = configure();
    try {
      const { nonce } = await f.open(path);
      const saved = await f.save(path, nonce, 'Initial answers');
      expect(saved.status).toBe(200);
      const link = f.resumeLink(saved.body);
      expect(f.resumeLink((await f.save(path, nonce, 'Initial answers')).body)).toBe(link);

      f.restart();
      f.advance(60 * 60_000);
      const [first, other] = await Promise.all([f.open(link), f.open(link)]);
      expect(first.html).toContain('Initial answers');
      const edited = await f.save(link, first.nonce, 'Revised answers');
      expect(edited.status).toBe(200);
      expect(f.resumeLink(edited.body)).toBe(link);
      expect((await f.save(link, other.nonce, 'Old tab answers')).status).toBe(409);
      expect((await f.open(link)).html).toContain('Revised answers');
      expect(f.audit.calls).toHaveLength(0);
      expect(f.submission.listPendingForEndpoint(f.endpointId)).toHaveLength(0);

      f.advance(DAY - 60 * 60_000);
      expect((await f.get(link)).status).toBe(410);
      expect(f.prune()).toBe(1);
      expect((await f.get(path)).status).toBe(200);
    } finally {
      f.db.close();
    }
  });

  it('preserves a text draft through validation errors and replays a completed submission only once', async () => {
    const f = configure();
    try {
      const { nonce } = await f.open(path);
      const link = f.resumeLink((await f.save(path, nonce, 'My private request')).body);
      const resumed = await f.open(link);
      const data = {
        form_nonce: resumed.nonce, details: 'My private request', your_name: 'Test visitor',
        service_interest: 'consulting', visitor_email: 'visitor@example.test',
      };
      expect((await f.post(path, data)).status).toBe(409);
      expect((await f.post(link, { ...data, your_name: '' })).status).toBe(400);
      expect((await f.post(link, data)).status).toBe(200);
      const retry = await f.post(link, data);
      expect(retry.status).toBe(200);
      expect(retry.body).toContain('We already received this submission.');
      expect((await f.get(link)).status).toBe(410);
      expect(f.audit.calls).toHaveLength(1);
      expect(f.submission.listPendingForEndpoint(f.endpointId)).toHaveLength(1);
    } finally {
      f.db.close();
    }
  });

  it('withholds answers when the form link rotates during a resume', async () => {
    const f = configure();
    try {
      const { nonce } = await f.open(path);
      const answer = 'Private answer before rotation';
      const link = f.resumeLink((await f.save(path, nonce, answer)).body);
      f.onNextDraftKeyRead(() => {
        f.store.rotateToken({
          endpoint_id: f.endpointId, new_bearer_secret_hmac: computeBearerHmac('newbearer', PEPPER), now: NOW,
        });
        f.cache.invalidate(f.endpointId);
      });
      const denied = await f.get(link);
      expect(denied.status).toBe(410);
      expect(denied.body).not.toContain(answer);
      expect((await f.get(link.replace('goodbearer', 'newbearer'))).status).toBe(410);
      expect((await f.get(path.replace('goodbearer', 'newbearer'))).status).toBe(200);
    } finally {
      f.db.close();
    }
  });
});

// ────────────────────────────────────────────────────────────────
// GET tests
// ────────────────────────────────────────────────────────────────

describe('D-149 P6 § A.5.3 — GET /reception/intake/<id>', () => {
  it('returns 401 when no token is supplied', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/intake/ep-intake-1'), res);
    expect(res.status).toBe(401);
  });

  it('returns 200 with intake form HTML for a valid token', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.getHeader('content-type')).toBe('text/html; charset=utf-8');
    expect(res.getHeader('cache-control')).toBe('no-store');
    expect(res.getHeader('x-frame-options')).toBe('DENY');
    expect(res.getHeader('referrer-policy')).toBe('no-referrer');
    expect(res.body).toContain('Send Mary Smith a message');
    expect(res.body).toContain("script-src 'none'");
    expect(res.body).toContain('action="/reception/intake/ep-intake-1?t=');
  });

  it('fails a ready paid pair closed when its claim adapter is not composed', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const binding = {
      version: 1 as const,
      form_definition_id: goodConfig.form_definition.form_definition_id,
      recipe_id: 'paid-recipe',
      recipe_version: 1,
      pair_revision: `d200-pair-v1-${'a'.repeat(64)}` as const,
    };
    const withoutClaim = buildHandler(env, undefined, {
      resolveIntakeFormRecipePair: () => ({ kind: 'ready', binding, renders_response: false, uses_ai: false }),
    });
    const blocked = fakeRes();
    await withoutClaim(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      blocked,
    );
    expect(blocked.status).toBe(503);

    const withClaim = buildHandler(env, undefined, {
      resolveIntakeFormRecipePair: () => ({ kind: 'ready', binding, renders_response: false, uses_ai: false }),
      coordinateIntakeFormPairedRun: async () => ({ kind: 'refused' }),
    });
    const live = fakeRes();
    await withClaim(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      live,
    );
    expect(live.status).toBe(200);
  });

  it('strips user_only fields from rendered HTML (no-leak invariant)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).not.toContain('internal_classification');
    expect(res.body).not.toContain('reliability_score');
  });

  it('renders the configured visitor-visible fields', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).toContain('name="your_name"');
    expect(res.body).toContain('name="service_interest"');
    expect(res.body).toContain('name="details"');
    expect(res.body).toContain('value="consulting"');
  });

  /** A choice box with labels: the visitor reads the label, the form sends the value. */
  const labelledConfig = (): IntakeFormConfig => ({
    ...goodConfig,
    form_definition: {
      ...goodConfig.form_definition,
      fields: goodConfig.form_definition.fields.map((field) => field.name === 'service_interest'
        ? { ...field, value_labels: { consulting: 'Consulting', training: 'Training & workshops' } }
        : field),
    },
  });

  it('shows each choice by its label and sends its stored value', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', labelledConfig());
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).toContain('<option value="consulting">Consulting</option>');
    expect(res.body).toContain('<option value="training">Training &amp; workshops</option>');
    // A value without a label shows as itself.
    expect(res.body).toContain('<option value="other">other</option>');
  });

  it('echoes a choice back to the visitor by its label, and stores the value', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer', { ...labelledConfig(), visitor_receipt: { enabled: true } });
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<dt>What can I help with?</dt><dd>Consulting</dd>');
    expect(res.body).not.toContain('<dd>consulting</dd>');
    const row = env.submission.listPendingForEndpoint('ep-intake-1')[0]!;
    const decrypted = await openFormSubmissionField({
      key: deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK),
      endpoint_id: 'ep-intake-1',
      submission_id: row.submission_id,
      field: 'submission_blob',
      ciphertext: row.submission_blob_encrypted,
    });
    expect((JSON.parse(decrypted!) as { fields: Record<string, unknown> }).fields.service_interest).toBe('consulting');
  });

  it('renders honeypot field but tagged off-screen + tabindex=-1', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).toContain('rcp-honeypot');
    expect(res.body).toContain('aria-hidden="true"');
    expect(res.body).toContain('tabindex="-1"');
    expect(res.body).toContain('name="website"');
  });

  it('renders the visitor_email field when required', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).toContain('name="visitor_email"');
  });

  it('omits the visitor_email field when required_visitor_fields.email === omit', async () => {
    const env = buildEnv();
    const cfg = { ...goodConfig, required_visitor_fields: { email: 'omit' as const } };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.body).not.toContain('name="visitor_email"');
  });

  it('renders placeholder when registry metadata is corrupt', async () => {
    const env = buildEnv();
    env.store.create({
      endpoint_id: 'ep-bad',
      kind: 'intake_form',
      packet_declaration: {
        packet_kind: 'intake_form_packet',
        source_query_ref: {
        kind: 'reception_form_definition',
        form_definition_id: 'fd_client_inquiry_v1',
      },
      },
      bearer_secret_hmac: computeBearerHmac('badcfg', PEPPER),
      created_at: NOW - DAY,
      created_by_client_id: 'inst-1',
      expires_at: null,
      long_lived_acknowledged_at: NOW - DAY,
      metadata: { not_a_config: true } as unknown as Record<string, unknown>,
    });
    env.store.enable('ep-bad', NOW);
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/intake/ep-bad?t=badcfg'), res);
    expect(res.status).toBe(503);
    expect(res.body).toContain('not currently accepting');
  });
});

// ────────────────────────────────────────────────────────────────
// POST tests
// ────────────────────────────────────────────────────────────────

describe('D-149 P6 § A.5.3 — POST /reception/intake/<id>', () => {
  it('rejects POST when Origin header is missing', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(403);
  });

  it('rejects POST when form_nonce is stale (already consumed)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    env.formNonce.consume('ep-intake-1', nonce, NOW); // burn
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(res.body).toContain('reload the page');
  });

  it('rejects POST with unknown form field', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello&surprise=extra`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(res.body).toContain('unknown field');
  });

  it('persists a clean submission + returns 200 success', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const audit = fakeAudit();
    const handler = buildHandler(env, audit);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('Submission received');
    const rows = env.submission.listPendingForEndpoint('ep-intake-1');
    expect(rows.length).toBe(1);
    expect(rows[0]!.processing_outcome).toBe('pending');
    expect(rows[0]!.form_definition_id).toBe('fd_client_inquiry_v1');
    expect(rows[0]!.visitor_email_encrypted).not.toBeNull();
    expect(rows[0]!.metadata.definition_snapshot).toEqual(goodConfig.form_definition);
    expect((audit.calls as Array<{ action: string }>).some((c) => c.action === 'form_submission.received'))
      .toBe(true);
  });

  it('D-207 — tells the owner, through the port, when a paired form turns the visitor away', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const binding = {
      version: 1 as const,
      form_definition_id: goodConfig.form_definition.form_definition_id,
      recipe_id: 'show-order-checkout-link',
      recipe_version: 1,
      pair_revision: `d200-pair-v1-${'a'.repeat(64)}` as const,
    };
    const refusal = {
      reason: 'no_checkout_link',
      offer_id: 'client-kit',
      recipe_id: 'show-order-checkout-link',
    } as const;
    const told: unknown[] = [];
    const handler = buildHandler(env, undefined, {
      resolveIntakeFormRecipePair: () => ({ kind: 'ready', binding, renders_response: true, uses_ai: false }),
      coordinateIntakeFormPairedRun: async () => ({ kind: 'refused', refusal }),
      noticeIntakeFormTurnedAway: (event) => { told.push(event); },
    });
    const nonce = env.formNonce.issue('ep-intake-1', NOW, binding);
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer',
        `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`,
        { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded' }),
      res,
    );

    expect(res.status).toBe(503);
    expect(told).toEqual([expect.objectContaining({
      endpoint_id: 'ep-intake-1',
      form_name: goodConfig.display_name,
      at: NOW,
      refusal,
    })]);
  });

  it('round-trips submission_blob via the AEAD key (decrypt matches plaintext)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello%20world`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    const row = env.submission.listPendingForEndpoint('ep-intake-1')[0]!;
    const key = deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
    const decrypted = await openFormSubmissionField({
      key,
      endpoint_id: 'ep-intake-1',
      submission_id: row.submission_id,
      field: 'submission_blob',
      ciphertext: row.submission_blob_encrypted,
    });
    expect(decrypted).not.toBeNull();
    const parsed = JSON.parse(decrypted!) as { fields: Record<string, unknown> };
    expect(parsed.fields.your_name).toBe('Q');
    expect(parsed.fields.service_interest).toBe('consulting');
    expect(parsed.fields.details).toBe('hello world');

    const decryptedEmail = await openFormSubmissionField({
      key,
      endpoint_id: 'ep-intake-1',
      submission_id: row.submission_id,
      field: 'visitor_email',
      ciphertext: row.visitor_email_encrypted,
    });
    expect(decryptedEmail).toBe('v@example.com');
  });

  it('returns 200 success but marks submission spam when honeypot is tripped', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello&website=spamlink`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('Submission received');
    const row = env.submission.listPendingForEndpoint('ep-intake-1');
    expect(row.length).toBe(0); // not pending — already terminal
    const rowMeta = env.db
      .prepare('SELECT submission_id FROM reception_form_submission')
      .get() as { submission_id: string };
    const all = env.submission.findById(rowMeta.submission_id);
    expect(all?.processing_outcome).toBe('spam');
    expect((all?.metadata as { honeypots_tripped?: string[] }).honeypots_tripped).toEqual([
      'website',
    ]);
  });

  it('tags submission rejected_domain when email outside allowlist', async () => {
    const env = buildEnv();
    const cfg: IntakeFormConfig = {
      ...goodConfig,
      anti_spam: { ...goodConfig.anti_spam, known_domain_allowlist: ['client.com'] },
    };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40bad.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const submissionRow = env.db
      .prepare(
        'SELECT submission_id, processing_outcome FROM reception_form_submission LIMIT 1',
      )
      .get() as { submission_id: string; processing_outcome: string };
    expect(submissionRow.processing_outcome).toBe('rejected_domain');
  });

  it('drops visitor_email at the parse boundary when required_visitor_fields.email === omit (Codex P2 #2)', async () => {
    const env = buildEnv();
    const cfg: IntakeFormConfig = {
      ...goodConfig,
      required_visitor_fields: { email: 'omit' },
    };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    // A crafted POST that includes `visitor_email` for an omit-mode
    // form must NOT persist the email — neither in the dedicated
    // ciphertext column nor in the submission_blob payload.
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=leak%40bad.com&your_name=Q&service_interest=consulting&details=hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    const row = env.submission.listPendingForEndpoint('ep-intake-1')[0]!;
    expect(row.visitor_email_encrypted).toBeNull();
    const key = deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
    const decrypted = await openFormSubmissionField({
      key,
      endpoint_id: 'ep-intake-1',
      submission_id: row.submission_id,
      field: 'submission_blob',
      ciphertext: row.submission_blob_encrypted,
    });
    expect(decrypted).not.toBeNull();
    const parsed = JSON.parse(decrypted!) as { visitor_email?: string };
    expect(parsed.visitor_email).toBeUndefined();
  });

  it('enforces the per-form anti_spam.rate_limit_per_ip rolling window (Codex P2 #1)', async () => {
    const env = buildEnv();
    const cfg: IntakeFormConfig = {
      ...goodConfig,
      anti_spam: { ...goodConfig.anti_spam, rate_limit_per_ip: 2 },
    };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env, undefined, { visitorOf: createVisitorOf(() => 'own network') });

    const submitOnce = async (
      n: number,
      remoteAddress = '203.0.113.7',
    ): Promise<{ status: number; body: string; retryAfter: string | undefined }> => {
      const nonce = env.formNonce.issue('ep-intake-1', NOW);
      const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v${n}%40example.com&your_name=Q${n}&service_interest=consulting&details=hello`;
      const res = fakeRes();
      await handler(
        fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
          host: 'localhost',
          origin: 'http://localhost',
          'content-type': 'application/x-www-form-urlencoded',
        }, remoteAddress),
        res,
      );
      const retryAfter = res.getHeader('Retry-After');
      return {
        status: res.status,
        body: res.body,
        retryAfter: typeof retryAfter === 'string' ? retryAfter : undefined,
      };
    };

    expect((await submitOnce(1)).status).toBe(200);
    expect((await submitOnce(2)).status).toBe(200);
    // Third submission from the SAME source within the rolling hour is denied.
    const blocked = await submitOnce(3);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toContain('hourly submission limit');
    expect(blocked.retryAfter).toBe('3600');

    // A different source still owns its own allowance. The old endpoint-wide
    // count returned 429 here, letting one actor deny the form to everyone.
    expect((await submitOnce(4, '198.51.100.24')).status).toBe(200);

    const sourceHashes = env.submission
      .listPendingForEndpoint('ep-intake-1')
      .map((row) => row.source_ip_hash);
    expect(sourceHashes).not.toContain(null);
    expect(new Set(sourceHashes).size).toBe(2);

    // A proxy that names nobody brings everybody who fills in the form.
    for (let n = 5; n <= 9; n += 1) expect((await submitOnce(n, '127.0.0.1')).status, `submission ${n}`).toBe(200);
  });

  it('does not let the pre-verification envelope override a valid 60/hour form setting', async () => {
    const env = buildEnv();
    const cfg: IntakeFormConfig = {
      ...goodConfig,
      anti_spam: { ...goodConfig.anti_spam, rate_limit_per_ip: 60 },
    };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env);

    for (let n = 1; n <= 11; n += 1) {
      const nonce = env.formNonce.issue('ep-intake-1', NOW);
      const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v${n}%40example.com&your_name=Q${n}&service_interest=consulting&details=hello`;
      const res = fakeRes();
      await handler(
        fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
          host: 'localhost',
          origin: 'http://localhost',
          'content-type': 'application/x-www-form-urlencoded',
        }),
        res,
      );
      expect(res.status, `submission ${n}`).toBe(200);
    }
  });

  it('atomically reserves the final per-source slot across concurrent submissions', async () => {
    const env = buildEnv();
    const cfg: IntakeFormConfig = {
      ...goodConfig,
      anti_spam: { ...goodConfig.anti_spam, rate_limit_per_ip: 1 },
    };
    insertEndpoint(env, 'goodbearer', cfg);
    const handler = buildHandler(env);

    const submit = async (n: number): Promise<number> => {
      const nonce = env.formNonce.issue('ep-intake-1', NOW);
      const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v${n}%40example.com&your_name=Q${n}&service_interest=consulting&details=hello`;
      const res = fakeRes();
      await handler(
        fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
          host: 'localhost',
          origin: 'http://localhost',
          'content-type': 'application/x-www-form-urlencoded',
        }),
        res,
      );
      return res.status;
    };

    expect((await Promise.all([submit(1), submit(2)])).sort()).toEqual([200, 429]);
    expect(env.submission.listPendingForEndpoint('ep-intake-1')).toHaveLength(1);
  });

  it('rejects POST when a required visitor field is missing', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-intake-1', NOW);
    // Omit `details` which is required
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
  });

  it('rejects PUT / DELETE / etc. with 405', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('PUT', '/reception/intake/ep-intake-1?t=goodbearer', '', {
        host: 'localhost',
        origin: 'http://localhost',
      }),
      res,
    );
    expect(res.status).toBe(405);
    expect(res.getHeader('allow')).toBe('GET, POST');
  });

  it('rejects requests with additional path segments with 404', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1/extra?t=goodbearer', undefined, {
        host: 'localhost',
      }),
      res,
    );
    expect(res.status).toBe(404);
  });
});

// ────────────────────────────────────────────────────────────────
// Deps-absent fallback (503 stub) — mirrors the P5 scheduling
// dispatcher's degraded posture
// ────────────────────────────────────────────────────────────────

describe('D-149 P6 § A.5.3 — degraded posture', () => {
  it('falls back to 503 stub when intake_form deps are absent (GET)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      // Intake-form deps deliberately omitted — the dispatcher falls
      // through to the kind-registry 503 stub for GET.
      auditLog: fakeAudit(),
    });
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/intake/ep-intake-1?t=goodbearer'),
      res,
    );
    expect(res.status).toBe(503);
    expect(res.body).toContain('not_implemented');
  });

  it('falls back to 503 not_configured when intake_form deps are absent (POST)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = createReceptionPortHandler({
      getStore: () => env.store,
      getCache: () => env.cache,
      getRateLimiter: () => env.limiter,
      getPepper: () => PEPPER,
      now: () => NOW,
      auditLog: fakeAudit(),
    });
    const res = fakeRes();
    const nonce = 'irrelevant';
    const body = `t=goodbearer&form_nonce=${nonce}&visitor_email=v%40example.com&your_name=Q&service_interest=consulting&details=hello`;
    await handler(
      fakeReq('POST', '/reception/intake/ep-intake-1?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(503);
    expect(res.body).toContain('not_configured');
  });
});
