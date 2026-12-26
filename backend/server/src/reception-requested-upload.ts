import type Database from 'better-sqlite3';
import { DROP_LINK_DISPLAY_NAME_MAX, RpcError, validateDropLinkConfig, type DropLinkConfig, type EndpointSummary } from '@recued/contracts';
import type { InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { generateBearerSecret, generateEndpointId } from './ports/reception/token-primitives.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { DropBlobStore, DropBlobSummary } from './storage/reception-drop-store.js';

export interface RequestedUploadEndpointOptions {
  actor: string;
  pepper: Buffer;
  checkEnable?: (endpoint: EndpointSummary, now: number) => void;
}

export const oneLine = (value: string, max: number): string => value.trim().replace(/\s+/g, ' ').slice(0, max);

/** The name an owner typed for a link that asks for files, as its page shows it; '' when they left it empty. */
export const typedSender = (value: unknown): string => {
  if (typeof value !== 'string') throw new RpcError('bad_request', 'Write your name as text.', 400);
  return oneLine(value, DROP_LINK_DISPLAY_NAME_MAX);
};

/** Who asks, as the person who sends a file reads it: the name typed for the last link that asks for files, else the
 *  Reception page's. A reminder's own link carries the name it was given, and no owner typed that one. */
export const createKnownSender = (db: Database.Database, endpoints: PublicEndpointRegistryStore) => {
  const lastTyped = db.prepare(`
    SELECT json_extract(e.metadata_blob,'$.sender_name') FROM public_endpoint_registry e
    LEFT JOIN reception_document_checklists c USING(endpoint_id)
    WHERE e.kind='drop_link' AND json_extract(e.metadata_blob,'$.sender_name') IS NOT NULL AND c.reminder_id IS NULL
    ORDER BY e.created_at DESC LIMIT 1
  `).pluck();
  return (): string | undefined => (lastTyped.get() as string | undefined)
    || oneLine(endpoints.loadReceptionPageConfigForSettings()?.display_overrides.display_name ?? '', DROP_LINK_DISPLAY_NAME_MAX) || undefined;
};

/** What a link that asks for files keeps: an upload link's own settings, and who asks, as its page says it. */
export interface RequestedUploadConfig extends DropLinkConfig { readonly sender_name?: string }

/** The caller joins endpoint minting and the target binding in one transaction. */
export const makeRequestedUploadEndpoint = (endpoints: PublicEndpointRegistryStore, config: RequestedUploadConfig,
  purpose: string, expires_at: number, now: number, options: RequestedUploadEndpointOptions) => {
  const invalid = validateDropLinkConfig(config)[0];
  if (invalid) throw new RpcError('bad_request', invalid.detail, 400);
  const endpoint_id = generateEndpointId();
  const bearer_secret = generateBearerSecret();
  const created = endpoints.create({
    endpoint_id, kind: 'drop_link',
    packet_declaration: { packet_kind: 'drop_link_packet',
      source_query_ref: { kind: 'reception_drop_config', drop_config_id: purpose } },
    bearer_secret_hmac: computeBearerHmac(bearer_secret, options.pepper),
    created_at: now, created_by_client_id: options.actor, expires_at, long_lived_acknowledged_at: null,
    metadata: { ...config },
  });
  options.checkEnable?.(created, now);
  if (endpoints.enable(endpoint_id, now) !== 'enabled') throw new Error('Unable to enable the requested upload link.');
  return { endpoint_id, bearer_secret };
};

/** Publish the review copy and its receipt pointer together. */
export const stageRequestedUpload = (db: Database.Database, drops: DropBlobStore,
  files: Pick<InboundFileCollection, 'ingestStored'>, upload: DropBlobSummary, now: number, archive?: true): void => {
  if (drops.findById(upload.blob_id)?.processing_outcome !== 'pending') return;
  files.ingestStored({
    storage_ref: { kind: 'cas', blob_hash: upload.storage_path },
    filename: upload.filename_sanitized, mime_type: upload.mime_type_detected || upload.mime_type_reported,
    content_hash: upload.content_hash, size_bytes: upload.size_bytes,
    origin: 'reception_drop', source_id: upload.blob_id, document_request_upload: true, now,
    ...(archive ? { archive_on_ingest: true as const } : {}),
    ...(upload.scan_status !== null ? { scan_status: upload.scan_status } : {}),
  }, publish => db.transaction(() => {
    const file = publish();
    if (drops.markProcessed({ blob_id: upload.blob_id, outcome: 'processed',
      data_file_entity_id: file.record_id }) !== 'updated') throw new Error('The upload receipt is unavailable.');
    return file;
  }).immediate());
};
