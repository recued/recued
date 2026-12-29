/** D-172 Half-A "open" — `data.file.read` pair-RPC handler.
 *
 *  The webclient Files tab opens / downloads a `data.file` record's bytes. File
 *  CONTENT read is Gateway-gated ONLY for CONTRACTED channels — an AI could
 *  exfiltrate bytes via an `ai-*` `llm.data` file-ref, so THAT path composes the
 *  `(channel × actor × contract_id)` admission in front of the byte read
 *  (D-172 I-4 / A.8; `server-executor.ts` `fileRead`). The OWNER reading their
 *  OWN file over the bearer-gated paired WS is not egress, so this is an
 *  owner-trusted read: a registered-paired-client boundary, no contract / egress
 *  gate — the exact model `data.timeline` uses. Wraps the backend
 *  `handleFileRead` verbatim; the read stays audited (D-120) via its `auditLog`.
 *
 *  This is the FOURTH isolated channel over `handleFileRead`, alongside the
 *  recipe `data-file-read` ingredient, the ai-* multimodal overload, and the
 *  chat orchestrator — same read, separate dispatcher, no shared rpc envelope. */

import type Database from 'better-sqlite3';
import type { DiskRoom } from '@recued/storage-gate';
import { FILE_PREVIEW_MAX_BYTES, RpcError, filePreviewKind, isFileCloudCapture, isFileOlderVersionScope,
  type HandlerSlice, type ServerRpcRegistry, type FileContentReadRequest, type FileContentReadResponse } from '@recued/contracts';
import type { WsClient } from './ws-server.js';
import { handleFileRead, type FileReadDeps } from './collections/file/file-read-handler.js';
import { createCloudFileAttachments, type CloudFileAttachmentDeps } from './cloud-file-attachments.js';
import { acceptsAttachmentVersion, type InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { parseWatchedFileRecordId } from './collections/file/watched-folder-collection.js';
import { createFolderFileAttachments, watchedFileSelection } from './folder-file-attachments.js';
import { previewFile, type PreviewSelection } from './file-preview.js';
import { createFilePreviewConversions, type FilePreviewConversionDeps } from './file-preview-conversion.js';
import { createFileSearchablePdfJobs } from './file-searchable-pdf.js';
import type { FileUsage } from './storage/file-usage.js';
import type { FileDownloadLinks } from './file-download-links.js';
import type { FileRecipeBatches } from './file-recipe-batches.js';
import { readFileVersionText } from './file-version-text.js';

export interface FileReadRpcDeps {
  /** Lazy resolver for the shared file-read deps (collection registry + blob
   *  store + auditLog). Undefined when the inbound file collection isn't wired
   *  (dbless boot / no blob store) — the handler then returns `not_configured`. */
  getFileReadDeps: () => FileReadDeps | undefined;
  cloudAttachments?: CloudFileAttachmentDeps;
  /** D-106 follow-up — where a watched folder's file is brought into Chat as a
   *  copy; its import receipts live in this database. */
  folderAttachments?: { db: Database.Database; instances?: import('./collections/instance-store.js').CollectionInstanceStore };
  conversions?: FilePreviewConversionDeps;
  diskRoom?: () => DiskRoom;
  downloadLinks?: FileDownloadLinks;
  recipeBatches?: FileRecipeBatches;
  changed?: (session: string, file: string, deleted: boolean) => void;
  deleted?: (file: string) => void;
  /** D-403 — what besides a conversation uses a file (`storage/file-usage.ts`): named in the usage
   *  preview, and a delete is refused while one is work in flight. Absent ⇒ conversations only. */
  fileUsage?: Pick<FileUsage, 'heldBy'>;
  /** A new version of this file, sent through a request link, waits for the owner's look (`FileVersionRequests.hasArrived`). */
  versionArrived?: (record_id: string) => boolean;
}

/** Require a registered paired client. The owner-trusted read runs WITHOUT the
 *  contract / egress gate, so that trust MUST be anchored to an actual
 *  registered-local-UI boundary — an unregistered / pre-register WS caller is
 *  rejected before any bytes are read. Mirrors `timeline-rpc-handler.ts`. */
const requireRegisteredClient = (client: WsClient): void => {
  if (!client.instance_id) {
    throw new RpcError(
      'unauthorized',
      'data.file.read requires a registered paired client',
      401,
    );
  }
};

export const handleDataFileRead = async (
  deps: FileReadRpcDeps,
  args: FileContentReadRequest,
): Promise<FileContentReadResponse> => {
  if (typeof args.record_id !== 'string' || args.record_id.length === 0) {
    throw new RpcError('bad_request', 'data.file.read: record_id is required');
  }
  const fileReadDeps = deps.getFileReadDeps();
  if (fileReadDeps === undefined) {
    throw new RpcError(
      'not_configured',
      'data.file.read: the inbound file collection is not wired',
      503,
    );
  }
  return handleFileRead(fileReadDeps, args);
};

type FileReadRpcMethods = 'data.file.attachments.preview' | 'data.file.attachments.convert' | 'data.file.attachments.ocr' | 'data.file.attachments.sources' | 'data.file.attachments.remote.list' | 'data.file.attachments.remote.get' | 'data.file.attachments.import' | 'data.file.read' | 'data.file.usage' | 'data.file.rename' | 'data.file.mutate' | 'data.file.versions.restore' | 'data.file.attachments.list' | 'data.file.attachments.get' | 'data.file.attachments.conversation'
  | 'data.file.attachments.cloud_update' | 'data.file.versions.text' | 'data.file.download_links.list' | 'data.file.download_links.list_active'
  | 'data.file.download_links.create' | 'data.file.download_links.create_recipient' | 'data.file.download_links.revoke'
  | 'data.file.download_links.create_set' | 'data.file.download_links.revoke_set' | 'data.file.download_links.replace_set_version'
  | 'data.file.recipe_batch.list' | 'data.file.recipe_batch.preview' | 'data.file.recipe_batch.start' | 'data.file.recipe_batch.stop';

export const makeFileReadRpcHandlers = (
  deps: FileReadRpcDeps | undefined,
):
  | HandlerSlice<ServerRpcRegistry, FileReadRpcMethods, WsClient>
  | undefined => {
  if (!deps) return undefined;
  let cloud: ReturnType<typeof createCloudFileAttachments> | undefined;
  const cloudFiles = () => {
    if (!deps.cloudAttachments) throw new RpcError('not_configured', 'Connected file sources are unavailable.', 503);
    return cloud ??= createCloudFileAttachments(deps.cloudAttachments, deps.getFileReadDeps);
  };
  let folder: ReturnType<typeof createFolderFileAttachments> | undefined;
  const folderFiles = () => {
    if (!deps.folderAttachments) throw new RpcError('not_configured', 'Watched folders cannot be brought into Chat here.', 503);
    return folder ??= createFolderFileAttachments(deps.folderAttachments.db, deps.getFileReadDeps, deps.folderAttachments.instances);
  };
  /** A file in a folder Recued watches is brought into Chat the way a connected
   *  source's file is, over the same two calls, by its own importer. */
  const watchedId = (args: unknown): boolean => {
    const id = (args as { record_id?: unknown } | null | undefined)?.record_id;
    return typeof id === 'string' && parseWatchedFileRecordId(id) !== null;
  };
  const retainedFiles = (): InboundFileCollection => {
    const files = deps.getFileReadDeps()?.registry.get('file', 'received') as InboundFileCollection | undefined;
    if (!files?.attachmentLifecycle || !files.mutateLifecycle) throw new RpcError('not_configured', 'Retained file lifecycle is unavailable.', 503);
    return files;
  };
  const requireFileId = (id: unknown): string => {
    if (typeof id !== 'string' || !/^file:[0-9a-f]{32}$/.test(id)) throw new RpcError('bad_request', 'Choose a retained file.', 400);
    return id;
  };
  const select = (id: string): PreviewSelection => {
    if (id.startsWith('file:remote:')) {
      const selected = cloudFiles().get({ record_id: id });
      const source = cloudFiles().sources().sources.find(source => source.source_id === selected.source_id);
      return { ...selected, modified_at: selected.mtime,
        ...(source ? { origin: { label: source.label, ...(selected.path ? { path: selected.path } : {}) } } : {}) };
    }
    if (parseWatchedFileRecordId(id) !== null) {
      const selected = watchedFileSelection(deps.getFileReadDeps()!.registry, id);
      return { ...selected, modified_at: selected.mtime, origin: { label: 'Watched folder', path: selected.path } };
    }
    const files = retainedFiles();
    const selected = files.attachmentLifecycle!.selection(requireFileId(id));
    const record = files.attachmentLifecycle!.getVersion(id) ?? files.get(id);
    const capture = record?.hot_fields.cloud_capture;
    const origin = record?.hot_fields.origin;
    const labels: Record<string, string> = { webclient_upload: 'Uploaded to Recued', watched_folder: 'Copied from a watched folder',
      mail_attachment: 'Email attachment', mail_attachment_version: 'Added from an email attachment',
      reception_drop_version: 'Version received through Reception',
      connection_download: 'Downloaded from a connection', tool_output: 'Made by Recued',
      messenger_media: 'Messenger attachment', reception_drop: 'Received through Reception',
      browser_download: 'Saved from a web page', http_download: 'Downloaded from a web address' };
    return { ...selected, ...(record ? { created_at: record.received_at, modified_at: record.modified_at,
      content_hash: record.hot_fields.content_hash } : {}),
      ...(isFileCloudCapture(capture) ? { origin: { label: capture.source_label, source_filename: capture.filename,
        ...(capture.path ? { path: capture.path } : {}), captured_at: capture.captured_at, saved_copy: true } }
        : typeof origin === 'string' && Object.hasOwn(labels, origin) ? { origin: { label: labels[origin]! } } : {}) };
  };
  const conversions = deps.conversions ? createFilePreviewConversions(deps.conversions, select) : undefined;
  const pdfOcr = deps.conversions && createFileSearchablePdfJobs({
    ...deps.conversions,
    source(id) {
      const files = deps.getFileReadDeps()?.registry.get('file', 'received') as InboundFileCollection | undefined;
      const lifecycle = files?.attachmentLifecycle;
      if (!files?.updateLibraryFile || !lifecycle || lifecycle.rootId(id) !== id) return;
      const record = files.get(id);
      if (!record || !acceptsAttachmentVersion(record) || record.hot_fields.scan_status === 'flagged'
        || record.size_bytes <= 0 || record.size_bytes > FILE_PREVIEW_MAX_BYTES
        || filePreviewKind(record.hot_fields.mime_type, record.hot_fields.filename) !== 'pdf') return;
      const { filename, selection_revision } = lifecycle.selection(id);
      return { filename, selection_revision, content_hash: record.hot_fields.content_hash, versionRevision: () => {
        const history = lifecycle.preview(id).version_history;
        if (!history) throw new RpcError('resource_changed', 'The selected PDF is no longer in your library.', 409);
        return history.revision;
      } };
    },
    async save({ id, jobId, revision, filename, artifact }) {
      const read = deps.getFileReadDeps();
      const files = retainedFiles();
      if (!read || !files.updateLibraryFile) throw new RpcError('not_configured', 'File versions are unavailable.', 503);
      const disk = deps.diskRoom?.();
      if (disk && (disk.level === 'full' || (disk.headroom !== null && artifact.bytes.length > disk.headroom))) {
        throw new RpcError('insufficient_disk', 'Your server needs more free space to save the searchable PDF.', 507);
      }
      const release = files.attachmentLifecycle!.leaseBlob(id, artifact.hash);
      try {
        if (await read.blobs.put(artifact.bytes) !== artifact.hash) throw new Error('The searchable PDF failed its storage check.');
        await files.updateLibraryFile({ record_id: id, revision, mode: 'add_version' },
          { upload_id: jobId, filename, mime_type: 'application/pdf', content_hash: artifact.hash,
            size_bytes: artifact.bytes.length, origin: 'tool_output' }, () => {});
        return files.attachmentLifecycle!.selection(id);
      } finally { release(); }
    },
  });
  const downloadLinks = (client: WsClient): FileDownloadLinks => {
    requireRegisteredClient(client);
    if (!deps.downloadLinks) throw new RpcError('not_configured', 'Download links are unavailable on this server.', 503);
    return deps.downloadLinks;
  };
  const recipeBatches = (client: WsClient) => {
    const instance = client.token_instance_id ?? client.instance_id;
    if (!client.instance_id || client.client_kind !== 'webclient' || !client.client_token_id || !instance)
      throw new RpcError('unauthorized', 'Open file recipe batches in your paired webclient.', 403);
    const batches = deps.recipeBatches;
    if (!batches) throw new RpcError('not_configured', 'File recipe batches are unavailable on this server.', 503);
    const actor = { token_id: client.client_token_id, instance_id: instance };
    batches.requireActor(actor);
    return { batches, actor };
  };
  return {
    methods: [
      'data.file.recipe_batch.list', 'data.file.recipe_batch.preview', 'data.file.recipe_batch.start', 'data.file.recipe_batch.stop',
      'data.file.attachments.preview', 'data.file.attachments.convert', 'data.file.attachments.ocr', 'data.file.attachments.sources',
      'data.file.attachments.remote.list', 'data.file.attachments.remote.get', 'data.file.attachments.import', 'data.file.attachments.cloud_update',
      'data.file.read', 'data.file.usage', 'data.file.rename', 'data.file.mutate', 'data.file.versions.restore', 'data.file.versions.text',
      'data.file.attachments.list', 'data.file.attachments.get', 'data.file.attachments.conversation',
      'data.file.download_links.list', 'data.file.download_links.list_active',
      'data.file.download_links.create', 'data.file.download_links.create_recipient', 'data.file.download_links.revoke',
      'data.file.download_links.create_set', 'data.file.download_links.revoke_set', 'data.file.download_links.replace_set_version',
    ],
    handlers: {
      'data.file.recipe_batch.list': async (args, client) => {
        const { batches } = recipeBatches(client);
        const id = args?.include_batch_id;
        if (id !== undefined && (typeof id !== 'string' || id.length > 200))
          throw new RpcError('bad_request', 'Choose a file recipe batch.', 400);
        return { batches: batches.list(id) };
      },
      'data.file.recipe_batch.preview': async (args, client) => recipeBatches(client).batches.preview(args?.file_ids),
      'data.file.recipe_batch.start': async (args, client) => {
        const { batches, actor } = recipeBatches(client);
        return batches.start(args, actor);
      },
      'data.file.recipe_batch.stop': async (args, client) => recipeBatches(client).batches.stopBatch(args?.batch_id),
      'data.file.download_links.list': async (args, client) =>
        downloadLinks(client).list(requireFileId(args?.record_id)),
      'data.file.download_links.list_active': async (args, client) => {
        if (args?.include_notes && client.client_kind !== 'webclient')
          throw new RpcError('unauthorized', 'Review shared notes in the paired web app.', 401);
        return downloadLinks(client).listActive(args);
      },
      'data.file.download_links.create': async (args, client) => downloadLinks(client).create(args),
      'data.file.download_links.create_recipient': async (args, client) => downloadLinks(client).createRecipient(args),
      'data.file.download_links.revoke': async (args, client) => downloadLinks(client).revoke(args),
      'data.file.download_links.create_set': async (args, client) => downloadLinks(client).createSet(args),
      'data.file.download_links.revoke_set': async (args, client) => downloadLinks(client).revokeSet(args),
      'data.file.download_links.replace_set_version': async (args, client) => downloadLinks(client).replaceSetVersion(args),
      'data.file.attachments.preview': async (args, client) => {
        requireRegisteredClient(client);
        const read = deps.getFileReadDeps();
        if (!read) throw new RpcError('not_configured', 'File previews are unavailable.', 503);
        const result = await previewFile(read, args, select);
        const conversion = conversions?.availability(select(args.record_id));
        const canMakeSearchable = client.client_kind === 'webclient' && result.content?.kind === 'pdf' && result.selection_revision
          && pdfOcr?.availability(result.record_id, result.selection_revision);
        return { ...result, ...(conversion ? { conversion } : {}), ...(canMakeSearchable ? { can_make_searchable: true } : {}) };
      },
      'data.file.attachments.convert': async (args, client) => {
        requireRegisteredClient(client);
        if (!conversions) throw new RpcError('not_configured', 'Preview conversion is unavailable on this server.', 503);
        return conversions.call(args, client);
      },
      'data.file.attachments.ocr': async (args, client) => {
        if (!pdfOcr) throw new RpcError('not_configured', 'PDF OCR is unavailable on this server.', 503);
        return pdfOcr.call(args, client);
      },
      'data.file.attachments.sources': async (_args, client) => {
        requireRegisteredClient(client); return cloudFiles().sources();
      },
      'data.file.attachments.remote.list': async (args, client) => {
        requireRegisteredClient(client); return cloudFiles().list(args);
      },
      'data.file.attachments.remote.get': async (args, client) => {
        requireRegisteredClient(client);
        return watchedId(args) ? folderFiles().get(args) : cloudFiles().get(args);
      },
      'data.file.attachments.import': async (args, client) => {
        requireRegisteredClient(client);
        return watchedId(args) ? folderFiles().importFile(args) : cloudFiles().importFile(args);
      },
      'data.file.attachments.cloud_update': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        return cloudFiles().updateFromOriginal(args, client.client_token_id ?? client.instance_id!);
      },
      'data.file.attachments.conversation': async (args, client) => {
        requireRegisteredClient(client);
        return retainedFiles().attachmentLifecycle!.conversationFiles(args);
      },
      'data.file.attachments.list': async (args, client) => {
        requireRegisteredClient(client);
        return retainedFiles().attachmentLifecycle!.listSelections(args ?? {});
      },
      'data.file.attachments.get': async (args, client) => {
        requireRegisteredClient(client);
        return retainedFiles().attachmentLifecycle!.selection(requireFileId(args.record_id));
      },
      'data.file.usage': async (args, client) => {
        requireRegisteredClient(client);
        const id = requireFileId(args?.record_id);
        if (args.delete_scope !== undefined && !isFileOlderVersionScope(args.delete_scope))
          throw new RpcError('bad_request', 'Choose which older versions to review.', 400);
        const lifecycle = retainedFiles().attachmentLifecycle!;
        const usage = lifecycle.preview(id, args.delete_scope);
        if (usage.version_history && deps.downloadLinks?.recipientLinksSupported)
          usage.version_history.recipient_links_supported = true;
        const current = usage.version_history ? lifecycle.getLibraryFile(id) : undefined;
        const preview = current && acceptsAttachmentVersion(current) ? {
          ...usage, can_request_version: true as const,
          ...(args.delete_scope === undefined && deps.versionArrived?.(id) ? { version_arrived: true as const } : {}),
          ...(deps.cloudAttachments && retainedFiles().updateLibraryFile && isFileCloudCapture(current.hot_fields.cloud_capture)
            ? { can_check_original: true as const } : {}),
        } : usage;
        // D-403 — what else uses the whole file. A delete of older versions only is not asked about it.
        if (!deps.fileUsage || args.delete_scope !== undefined) return preview;
        // Note attachments come from the exact versions in the lifecycle
        // preview. The link scan still keeps them in the purge inventory.
        const linked = await deps.fileUsage.heldBy(preview.record_id);
        const held_by = [...linked.filter(held => held.kind !== 'note_attachment'), ...(preview.held_by ?? [])];
        return held_by.length === 0 ? preview
          : { ...preview, held_by, ...(held_by.some((held) => held.blocks) ? { in_use: true } : {}) };
      },
      'data.file.versions.restore': async (args, client) => {
        requireRegisteredClient(client);
        requireFileId(args?.record_id); requireFileId(args?.version_id);
        if (typeof args.revision !== 'string' || !/^[a-f0-9]{64}$/.test(args.revision))
          throw new RpcError('bad_request', 'Review the current file before restoring an older version.', 400);
        const files = retainedFiles();
        if (!files.restoreLibraryVersion) throw new RpcError('not_configured', 'Restoring library versions is unavailable.', 503);
        return files.restoreLibraryVersion(args);
      },
      'data.file.versions.text': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind === 'bridge') throw new RpcError('unauthorized', 'Version comparison requires the paired web app.', 401);
        requireFileId(args?.record_id);
        const read = deps.getFileReadDeps();
        if (!read) throw new RpcError('not_configured', 'File version reading is unavailable.', 503);
        return readFileVersionText(args, { read, files: retainedFiles().attachmentLifecycle!, conversions }, client);
      },
      'data.file.rename': async (args, client) => {
        requireRegisteredClient(client);
        requireFileId(args?.record_id);
        if (typeof args.filename !== 'string' || !args.revision || typeof args.revision !== 'string') {
          throw new RpcError('bad_request', 'Enter a filename and review the current saved file.', 400);
        }
        const files = retainedFiles();
        if (!files.renameLifecycle) throw new RpcError('not_configured', 'Saved file rename is unavailable.', 503);
        const { replayed, ...result } = files.renameLifecycle(args);
        // A retry acknowledges the current state, not an obsolete cached name.
        if (replayed) return files.attachmentLifecycle!.preview(args.record_id);
        await deps.getFileReadDeps()?.auditLog?.logActivity({ activity_id: '', timestamp: Date.now(),
          action: 'collection_record_updated', target: result.record_id,
          detail: JSON.stringify({ operation: 'rename' }) })
          .catch(() => { console.error('File rename audit write failed after commit.'); });
        return result;
      },
      'data.file.mutate': async (args, client) => {
        requireRegisteredClient(client);
        requireFileId(args?.record_id);
        if (!args.revision || typeof args.revision !== 'string' || !['archive', 'restore', 'delete'].includes(args.action)
          || (args.delete_scope !== undefined && (args.action !== 'delete' || !isFileOlderVersionScope(args.delete_scope)))) {
          throw new RpcError('bad_request', 'Review the file usage and choose an action.', 400);
        }
        const files = retainedFiles();
        // D-403 — read again as the delete runs: a send not done yet, a run waiting for the owner, or a
        // check that could not run, and the file stays.
        if (args.action === 'delete' && !args.delete_scope && deps.fileUsage) {
          const blocking = (await deps.fileUsage.heldBy(args.record_id, { fresh: true })).find((held) => held.blocks);
          if (blocking) {
            throw new RpcError('bad_request', blocking.label.startsWith('Could not check')
              ? `${blocking.label}, so the file was not deleted. Try again in a moment.`
              : `The file was not deleted while this still needs it: ${blocking.label}.`, 409);
          }
        }
        const { replayed, affected_attachments, ...result } = files.mutateLifecycle!(args);
        if (replayed) return result;
        if (args.action === 'delete' && !args.delete_scope) {
          try { deps.deleted?.(result.record_id); } catch { console.error('File deletion cascade failed after commit.'); }
        }
        const changes = affected_attachments ?? files.attachmentLifecycle!.sessions(result.record_id)
          .map(session_id => ({ session_id, version_id: result.record_id }));
        for (const { session_id, version_id } of changes) {
          try { deps.changed?.(session_id, version_id, args.action === 'delete'); }
          catch { console.error('File lifecycle notification failed after commit.'); }
        }
        await deps.getFileReadDeps()?.auditLog?.logActivity({ activity_id: '', timestamp: Date.now(),
          action: args.action === 'delete' && !args.delete_scope ? 'collection_record_deleted' : 'collection_record_updated', target: result.record_id,
          detail: JSON.stringify(args.delete_scope ? { operation: 'delete_versions', scope: args.delete_scope }
            : { operation: args.action, message_count: result.message_count, queued_count: result.queued_count }) })
          .catch(() => { console.error('File lifecycle audit write failed after commit.'); });
        return result;
      },
      'data.file.read': async (args, client) => {
        requireRegisteredClient(client);
        return handleDataFileRead(deps, args);
      },
    },
  };
};
