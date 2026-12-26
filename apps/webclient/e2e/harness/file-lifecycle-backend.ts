import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { dirname, join } from 'node:path';
import { FILE_PREVIEW_MAX_BYTES, remoteFileRecordId, TIER1_TOOL_DESCRIPTORS, type InternalToolRegistry, type ToolEntry, type FileDownloadLinkLifetime, type FileOlderVersionScope, type FilePreviewConverter, type RunAnchorStatus, type RecipeDefinition, type FileLifecycleMutation, type FileVersionRequestChange } from '@recued/contracts';
import { createConnectionStore } from '../../../../backend/server/src/storage/connection-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../../backend/server/src/storage/work-entity-store.js';
import { createFileMetaStore, ensureFileMetaSchema, buildFileMetaSnapshot } from '../../../../backend/server/src/storage/file-meta-store.js';
import { buildRemoteFileByteResolvers } from '../../../../backend/server/src/collections/file/remote-byte-resolvers/index.js';
import { wireFileSourceBoot } from '../../../../backend/server/src/file-source-boot.js';
import type { ChatBroadcastEmitter } from '../../../../backend/server/src/chat-orchestrator.js';
import { createCollectionRegistry } from '../../../../backend/server/src/collections/registry.js';
import { createCloudFileSelections } from '../../../../backend/server/src/cloud-file-attachments.js';
import { createDocumentReadHandler } from '../../../../backend/server/src/document-read-tool.js';
import type { ChatToolHandlerDeps } from '../../../../backend/server/src/chat-tool-handlers.js';
import { createManifestRegistry } from '../../../../backend/server/src/manifest-loader.js';
import { makeFileReadRpcHandlers } from '../../../../backend/server/src/file-read-rpc-handler.js';
import { createFileDownloadLinks } from '../../../../backend/server/src/file-download-links.js';
import { createFileDownloadHandler } from '../../../../backend/server/src/ports/reception/handlers/file-download.js';
import { ensureReceptionSchema } from '../../../../backend/server/src/storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { createReceptionDropBlobStore } from '../../../../backend/server/src/storage/reception-drop-store.js';
import { createFileVersionRequests } from '../../../../backend/server/src/reception-file-version-requests.js';
import { makeUploadHandlers } from '../../../../backend/server/src/upload-handler.js';
import { createWebclientUploadService } from '../../../../backend/server/src/upload/webclient-upload-service.js';
import type { WsClient } from '../../../../backend/server/src/ws-server.js';
import { createQueueFixture } from './chat-queue-backend.js';
import { createLoopbackTlsOptions } from '../helpers/loopback-tls.js';
import { handleFileRead } from '../../../../backend/server/src/collections/file/file-read-handler.js';
import { assertPreviewConversionInput, capturePreviewConversionOutput, recordPreviewConversionRead } from '../../../../backend/server/src/file-preview-conversion-guard.js';
import { allocateRunScratchDir, cleanupRunScratch } from '../../../../backend/server/src/execution/run-scratch.js';
import { takeResumedRunFinisher } from '../../../../backend/server/src/resumed-run-finishers.js';
import { stampExecuteResponseAuditRun, type ExecuteRequest, type ExecuteResponse } from '../../../../backend/server/src/types.js';

export const createFileLifecycleFixture = async (broadcast: ChatBroadcastEmitter, messenger = false, cloud = false,
  options: NonNullable<Parameters<typeof createQueueFixture>[3]> & { connectedPdf?: boolean; recipientDownloads?: boolean } = {},
) => {
  let readDocument: ReturnType<typeof createDocumentReadHandler> | undefined;
  const tools: ToolEntry[] = [{ ...TIER1_TOOL_DESCRIPTORS['document.read'], tier: 1 }];
  const registryForPdf: InternalToolRegistry = {
    list: () => tools, listByTier: () => tools, getByName: name => tools.find(tool => tool.name === name) ?? null,
    dispatch: async (name, args, ctx) => name === 'document.read' && readDocument
      ? readDocument(args, ctx) : { ok: true, result: { status: 'unavailable' } },
    subscribeRefresh: () => () => {},
  };
  const f = createQueueFixture(broadcast, messenger, true, options.connectedPdf ? {
    ...options, registry: registryForPdf,
    modelResponse: packet => {
      const calls = (packet.prior_tool_calls ?? []) as Array<{ tool_name: string; result?: { body?: string; source_ref?: string } }>;
      const read = calls.find(call => call.tool_name === 'document.read');
      return read ? { response: read.result?.body && read.result.source_ref
        ? `${read.result.body} [Supplier price list](${read.result.source_ref})` : 'The PDF could not be read.',
        events: [], tool_calls: [] }
        : { response: '', events: [], tool_calls: [{ tool: 'document.read', args: { file_ref: remoteFileRecordId('google.work.file', 'one') } }] };
    },
  } : options);
  await f.addBlockedAttachment(); f.allowAttachment();
  const registry = createCollectionRegistry(); registry.register(f.files!);
  const cloudSource = cloud ? (() => {
    ensureWorkEntitySchema(f.db); ensureFileMetaSchema(f.db);
    const connections = createConnectionStore(f.db); const sources = createWorkEntityStore(f.db); const meta = createFileMetaStore(f.db);
    connections.upsert({ kind: 'api', name: 'work', display_name: 'Work drive', config_json: '{"vendor":"google"}',
      auth_ciphertext: 'encrypted-test', enrolled_at: 1, updated_at: 1 });
    wireFileSourceBoot({ connectionStore: connections, store: sources });
    let downloads = 0; let beforeFetch: (() => Promise<void>) | undefined;
    let response: { bytes: string | Buffer; mime: string } | undefined;
    const add = (id: string, filename: string, extra = {}) => meta.upsert({ scope: 'google.work.file', target_id: id,
      meta: buildFileMetaSnapshot({ provider: 'google', remote_id: id, filename, path: `/Clients/${filename}`,
        revision: 'v1', mime_type: 'application/pdf', ...extra }, Date.now()), now: Date.now() });
    add('one', 'Cloud report.pdf');
    const remote = { fileMetaStore: meta, resolveConnection: async () => ({ auth: { type: 'bearer' as const, token: 'mock' }, config: {} }),
      byteResolvers: buildRemoteFileByteResolvers({ fetchImpl: async url => {
        downloads++; await beforeFetch?.();
        const exportMime = new URL(url).searchParams.get('mimeType');
        return new Response(response ? new Uint8Array(Buffer.from(response.bytes)) : exportMime ? 'native-document-export' : '%PDF-cloud-attachment',
          { headers: { 'Content-Type': response?.mime ?? exportMime ?? 'application/pdf' } });
      } }) };
    return { deps: { db: f.db, connections, sources }, remote, add, connections,
      downloads: () => downloads, beforeFetch: (fn: () => Promise<void>) => { beforeFetch = fn; },
      respond: (bytes: string | Buffer, mime: string) => { response = { bytes, mime }; } };
  })() : undefined;
  const readDeps = () => ({ registry, blobs: f.blobs!, ...(cloudSource ? { remote: cloudSource.remote } : {}) });
  let pendingConversion: { request: Pick<ExecuteRequest, 'recipe' | 'config'>; run: string } | undefined;
  const conversionControl = {
    readers: [] as FilePreviewConverter[], mode: 'ready' as 'ready' | 'hold' | 'failure', text: '# Converted workbook\nStored values',
    ocrPdf: undefined as Buffer | undefined,
    runs: 0, input: undefined as Buffer | undefined, state: 'awaiting_approval' as RunAnchorStatus,
    async approve() {
      if (!pendingConversion) throw new Error('No conversion is waiting.');
      const { request, run } = pendingConversion; pendingConversion = undefined;
      let response: ExecuteResponse;
      try { response = await completeConversion(request, run); conversionControl.state = 'succeeded'; }
      catch { response = conversionResult(run, false); conversionControl.state = 'failed'; }
      const finisher = takeResumedRunFinisher(run);
      if (!finisher) throw new Error('The conversion finisher was lost.');
      await finisher.finish(response);
    },
    refuse() { conversionControl.state = 'cancelled'; },
  };
  const conversionResult = (run: string, success = true, held = false): ExecuteResponse => stampExecuteResponseAuditRun({
    recipe_id: 'fixture-preview', recipe_hash: 'fixture', success, ...(held ? { awaiting_approval: true } : {}),
    output: { render: success ? [{ type: 'summary', data: { bytes_b64: Buffer.from(conversionControl.text).toString('base64'),
      size_bytes: Buffer.byteLength(conversionControl.text) } }] : [], sidebar: [] },
    steps: [], errors: success || held ? [] : [{ message: 'private-adapter-diagnostic' }], duration_ms: 1,
  }, run);
  const completeConversion = async (request: Pick<ExecuteRequest, 'recipe' | 'config'>, run: string): Promise<ExecuteResponse> => {
    const raw = request.config?.source;
    const id = typeof raw === 'string' ? raw : raw !== null && typeof raw === 'object' && 'record_id' in raw ? String(raw.record_id) : '';
    const recipe = request.recipe as RecipeDefinition;
    const maxBytes = assertPreviewConversionInput(recipe.recipe_id, id) ?? FILE_PREVIEW_MAX_BYTES;
    const source = await handleFileRead(readDeps(), { record_id: id }, undefined, { maxBytes });
    assertPreviewConversionInput(recipe.recipe_id, id);
    conversionControl.input = Buffer.from(source.bytes_b64, 'base64');
    recordPreviewConversionRead(recipe.recipe_id, id, createHash('sha256').update(conversionControl.input).digest('hex'), conversionControl.input);
    if (recipe.steps.some(step => 'op' in step && step.op === 'recued-core.ocrmypdf.pdf.ocr_searchable')) {
      if (!conversionControl.ocrPdf) throw new Error('No OCR output was seeded.');
      const path = join(allocateRunScratchDir(run), 'ocr.pdf');
      try {
        writeFileSync(path, conversionControl.ocrPdf);
        capturePreviewConversionOutput(recipe.recipe_id, { backing: 'temp', path, filename: 'ocr.pdf', mime_type: 'application/pdf' }, run);
      } finally { cleanupRunScratch(run); }
    }
    return conversionResult(run);
  };
  if (options.connectedPdf && cloudSource) {
    const selections = createCloudFileSelections(cloudSource.deps, () => cloudSource.remote);
    const manifests = createManifestRegistry('/nonexistent');
    manifests.register({ slug: 'fixture-pdftotext', name: 'PDFToText', author: 'recued-core', kind: 'connection',
      version: 1, description: 'Convert PDF', category: 'data', risk_tier: 'read', input: {}, output: {},
      operations: { 'pdf.to_text': { operation_id: 'pdf.to_text', description: 'Read text', risk_tier: 'read' } } } as never);
    readDocument = createDocumentReadHandler({
      selectConnectedPdf: record_id => selections.get({ record_id }),
      getExecutorConfig: () => ({ manifests }) as ReturnType<ChatToolHandlerDeps['getExecutorConfig']>,
      documentPacks: () => [{ segments: ['pdftotext'], value: { publisher: 'recued-core', ingredient_ids: ['fixture-pdftotext'] } }],
      getCollectionRegistry: () => registry,
      getExecuteRecipe: () => request => completeConversion(request, 'connected-pdf-fixture-' + randomUUID()),
    });
  }
  ensureReceptionSchema(f.db);
  const endpoints = createPublicEndpointRegistryStore(f.db);
  const drops = createReceptionDropBlobStore(f.db);
  const requests = createFileVersionRequests({ db: f.db, endpoints, drops, files: f.files!, now: Date.now })!;
  let shareBaseUrl = 'https://downloads.example.test';
  let downloadServer: Server | HttpsServer | undefined;
  const deliveredCodes: Array<{ email: string; sender: string; code: string }> = [];
  const downloadLinks = createFileDownloadLinks({
    db: f.db, blobs: f.blobs!, getFiles: () => f.files?.attachmentLifecycle,
    getPepper: () => Buffer.alloc(32, 4), now: Date.now,
    getShareBaseUrl: () => shareBaseUrl, auditLog: { logActivity: async () => {} },
    ...(options.recipientDownloads ? { recipientMailer: {
      senderIdentity: slug => slug === 'work' ? 'work-mailbox' : null,
      sendCode: async ({ email, sender }, code, beforeDispatch) => {
        beforeDispatch();
        deliveredCodes.push({ email, sender, code });
      },
    } } : {}),
  });
  const handlers = makeFileReadRpcHandlers({ getFileReadDeps: readDeps, downloadLinks, versionArrived: requests.hasArrived,
    conversions: { readers: () => conversionControl.readers.map(converter => ({ converter, fingerprint: 'fixture-reader-v1' })),
      ocrReader: () => conversionControl.ocrPdf && 'fixture-ocr',
      runStatus: async () => conversionControl.state,
      execute: async request => {
        conversionControl.runs++;
        const run = 'preview-fixture-' + randomUUID();
        if (conversionControl.mode === 'failure') return conversionResult(run, false);
        if (conversionControl.mode === 'hold') { conversionControl.state = 'awaiting_approval'; pendingConversion = { request, run }; return conversionResult(run, false, true); }
        return completeConversion(request, run);
      },
    },
    ...(cloudSource ? { cloudAttachments: cloudSource.deps } : {}),
    changed: (session_id, file_id, deleted) => {
      broadcast.emit({ kind: 'chat.session_changed', session_id, field: 'attachments', value: { file_id, deleted } });
      broadcast.emit({ kind: 'chat.session_changed', session_id, field: 'queue', value: true });
    },
  })!.handlers;
  /** ⛔ NOT `{ instance_id } as WsClient`. `requireRegisteredClient` reads only
   *  `instance_id`, but the cast silenced FOUR missing required fields at the same
   *  time, so the compiler stopped checking this object at all — `check:object-casts`
   *  flags exactly that (TS1360). Declared in full instead: the fixture is
   *  in-process, so there is no socket to hold and the realm is nominal.
   *
   *  ⚠ `instance_id` is non-null ON PURPOSE, and this is NOT the live clients-map
   *  value. `ws-server.ts` keeps a webclient's map entry null — it is the registered-
   *  EXTENSION marker, and populating it there would mis-route bridge-only frames —
   *  and resolves `token_instance_id` into a shallow copy at rpc dispatch. So this is
   *  the shape a handler actually receives for a PAIRED webclient. */
  const client: WsClient = {
    ws: null,
    realm: 'e2e',
    instance_id: 'paired-test',
    token_instance_id: 'paired-test',
    client_kind: 'webclient',
    display_name: 'file-lifecycle-e2e',
    connected_at: 0,
  };
  const upload = createWebclientUploadService({ db: f.db, blobs: f.blobs!,
    uploadsRoot: join(dirname(f.blobs!.root), 'version-uploads'), inboundFileCollection: f.files! });
  const uploadHandlers = makeUploadHandlers({ service: upload })!.handlers;
  const fileId = f.files!.list({ platform: 'file', slug: 'received', limit: 10 })[0]!.record_id;
  return { ...f, fileId, cloudSource, previewConversion: conversionControl,
    async receiveRequestedVersion(endpointId: string, text: string) {
      if (!requests.canReceive(endpointId)) throw new Error('Expected a waiting version request.');
      const bytes = Buffer.from(text);
      const hash = await f.blobs!.put(bytes);
      const uploaded_at = Date.now();
      const drop = drops.insert({ blob_id: randomUUID(), endpoint_id: endpointId, uploaded_at, source_ip_hash: null,
        visitor_email_encrypted: null, visitor_name_encrypted: null, visitor_description_encrypted: null,
        filename_sanitized: 'Revision.txt', mime_type_reported: 'text/plain', mime_type_detected: 'text/plain',
        content_hash: hash, storage_path: hash, size_bytes: bytes.length, scan_status: 'clean', processing_outcome: 'pending' });
      requests.stage(drop, uploaded_at);
    },
    uploadFrame: (frame: Uint8Array) => upload.handleChunkFrame('paired-test', frame),
    deliveredCodes,
    async serveDownloads() {
      const handle = createFileDownloadHandler(downloadLinks, { isPaused: () => false, retryAfterSeconds: () => undefined });
      const respond: RequestListener = (req, res) => { void handle(req, res).catch(() => res.destroy()); };
      let server: Server | HttpsServer;
      if (options.recipientDownloads) {
        // The recipient verification cookie is Secure. WebKit requires HTTPS even on loopback.
        server = createHttpsServer(createLoopbackTlsOptions(dirname(f.blobs!.root)), respond);
      } else {
        server = createServer(respond);
      }
      downloadServer = server;
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No download listener was assigned.');
      const scheme = options.recipientDownloads ? 'https' : 'http';
      shareBaseUrl = `${scheme}://127.0.0.1:${address.port}`;
    },
    close() {
      downloadServer?.closeAllConnections();
      downloadServer?.close();
      if (pendingConversion) {
        const finisher = takeResumedRunFinisher(pendingConversion.run);
        if (finisher) void finisher.finish(conversionResult(pendingConversion.run, false)).catch(() => {});
        pendingConversion = undefined;
      }
      f.close();
    },
    async rpc(method: string, args: Record<string, unknown>): Promise<unknown> {
      if (method === 'collection.mail.list') return { instances: [
        { slug: 'work', account_email: 'work@example.test', auth_state: 'healthy', send_capable: true },
        { slug: 'readonly', account_email: 'readonly@example.test', auth_state: 'healthy', send_capable: false },
      ] };
      if (method === 'reception.file_version_request.get') return requests.get(String(args.record_id));
      if (method === 'reception.file_version_request.change') {
        const input = args as unknown as FileVersionRequestChange;
        if (input.action === 'create') {
          const { share_url_once } = requests.mint(input.record_id, input.revision, {
            actor: 'paired-test', baseUrl: 'https://uploads.example.test', pepper: Buffer.alloc(32, 5),
          }, input.sender_name);
          return { view: requests.get(input.record_id), share_url_once };
        }
        if (input.action === 'accept') await requests.accept(input);
        else if (input.action === 'decline') requests.decline(input.record_id, input.endpoint_id);
        else throw new Error('Unexpected version request action.');
        return { view: requests.get(input.record_id) };
      }
      if (method === 'data.file.attachments.preview') return handlers[method]({ record_id: String(args.record_id),
        ...(typeof args.metadata_only === 'boolean' ? { metadata_only: args.metadata_only } : {}),
        ...(typeof args.selection_revision === 'string' ? { selection_revision: args.selection_revision } : {}) }, client);
      if (method === 'data.file.attachments.convert') return handlers[method](args as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.attachments.ocr') return handlers[method](args as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.attachments.sources') return handlers[method](undefined, client);
      if (method === 'data.file.attachments.remote.list') return handlers[method]({ ...args, source_id: String(args.source_id) }, client);
      if (method === 'data.file.attachments.remote.get') return handlers[method]({ record_id: String(args.record_id) }, client);
      if (method === 'data.file.attachments.import') return handlers[method]({ record_id: String(args.record_id),
        selection_revision: String(args.selection_revision), import_id: String(args.import_id) }, client);
      if (method === 'data.file.attachments.cloud_update') return handlers[method](args as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.attachments.list') return handlers[method](args, client);
      if (method === 'data.file.attachments.conversation') return handlers[method]({ ...args, session_id: String(args.session_id) }, client);
      if (method === 'data.file.attachments.get') return handlers[method]({ record_id: String(args.record_id) }, client);
      if (method === 'data.file.read') return handlers[method]({ ...args, record_id: String(args.record_id) }, client);
      if (method === 'data.file.usage') return handlers[method]({
        record_id: String(args.record_id),
        ...(args.delete_scope === undefined ? {} : { delete_scope: args.delete_scope as FileOlderVersionScope }),
      }, client);
      if (method === 'data.file.versions.restore') return handlers[method](args as unknown as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.versions.text') return handlers[method](args as unknown as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.download_links.list') return handlers[method]({ record_id: String(args.record_id) }, client);
      if (method === 'data.file.download_links.list_active') return handlers[method](args, client);
      if (method === 'data.file.download_links.create') return handlers[method]({
        record_id: String(args.record_id), version_id: String(args.version_id),
        selection_revision: String(args.selection_revision), request_id: String(args.request_id),
        lifetime: args.lifetime as FileDownloadLinkLifetime,
      }, client);
      if (method === 'data.file.download_links.create_recipient')
        return handlers[method](args as unknown as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.download_links.revoke') return handlers[method]({ record_id: String(args.record_id), link_id: String(args.link_id) }, client);
      if (method === 'data.file.download_links.create_set') return handlers[method](args as unknown as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.download_links.revoke_set') return handlers[method]({ link_id: String(args.link_id) }, client);
      if (method === 'data.file.download_links.replace_set_version') return handlers[method](args as unknown as Parameters<typeof handlers[typeof method]>[0], client);
      if (method === 'data.file.rename') return handlers[method]({ record_id: String(args.record_id), revision: String(args.revision), filename: String(args.filename) }, client);
      if (method === 'data.file.mutate') return handlers[method]({ record_id: String(args.record_id), revision: String(args.revision),
        action: args.action as FileLifecycleMutation['action'], ...(args.delete_scope ? { delete_scope: args.delete_scope as FileLifecycleMutation['delete_scope'] } : {}) }, client);
      if (Object.hasOwn(uploadHandlers, method)) {
        const handle = uploadHandlers[method as keyof typeof uploadHandlers] as (input: never, context: WsClient) => Promise<unknown>;
        return handle(args as never, client);
      }
      if (method === 'collection.listInstances') return { instances: [{ platform: 'file', slug: 'received', adapter_type: 'received',
        auth_state: 'healthy', last_synced_at: Date.now(), caps: { read: 'yes', write: 'no', delete: 'no', watch: 'none', mirror: 'full', auth: 'none', path_style: 'posix' } }] };
      if (method === 'collection.list') return { records: f.files!.list({ platform: 'file', slug: 'received', limit: 100,
        ...(args.filters ? { filters: args.filters as Record<string, unknown> } : {}) }) };
      if (method === 'collection.get') return { record: f.files!.get(String(args.record_id)) };
      return f.rpc(method, args);
    },
  };
};
