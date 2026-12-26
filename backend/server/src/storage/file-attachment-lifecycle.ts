/** Retained attachments share the collection CAS and its backup/GC keepset.
 * File IDs exposed to existing readers name immutable versions; mutable library
 * IDs remain the root for impact previews. No byte access authority is added. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type ChatMessageAttachment, type FileHeldBy, type FileLifecycleMutation, type FileLifecyclePreview, type FileUsage,
  type FileAttachmentSelection, type FileAttachmentListRequest, type FileAttachmentListResult, type ConversationFileListRequest,
  type AssetEvidence, type FileLibraryVersionHistory, type FileOlderVersionScope } from '@recued/contracts';
import type { DataFileRecord } from '../collections/file/inbound-file-collection.js';
import { listConversationFiles } from './conversation-files.js';
import { quoteSqliteIdent } from './collection-blob-refs.js';

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const deleteScopeKey = (scope: FileOlderVersionScope): string[] =>
  scope.kind === 'older' ? ['older'] : ['version', scope.version_id];
const processStarted = Date.now() - Math.round(process.uptime() * 1000);
const exists = (db: Database.Database, table: string): boolean => !!db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
interface VersionRow {
  version_id: string; source_id: string; blob_hash: string | null; content_hash: string;
  record_json: string; state: 'retained' | 'deleted' | 'missing'; legacy: number; scan_status: string;
  library_saved: number;
}
interface LibraryRow {
  record_id: string; received_at: number; modified_at: number; hot_fields: string;
  size_bytes: number; source_id: string; blob_hash: string | null;
}
const libraryRecord = (row: LibraryRow | undefined): DataFileRecord | undefined => {
  if (!row?.blob_hash) return undefined;
  return { ...row, hot_fields: JSON.parse(row.hot_fields), blob_hash: row.blob_hash,
    storage_ref: { kind: 'cas', blob_hash: row.blob_hash } };
};
/** A rename can yield a second exact Chat attachment of the same revision. */
export const fileLibraryVersionKey = (root: string, file: Pick<DataFileRecord, 'received_at' | 'size_bytes'> & {
  hot_fields: Pick<DataFileRecord['hot_fields'], 'library_version_key' | 'content_hash' | 'mime_type'>;
}): string =>
  file.hot_fields.library_version_key ?? hash(JSON.stringify([
    root, file.received_at, file.hot_fields.content_hash, file.hot_fields.mime_type, file.size_bytes,
  ]));
export const fileLibraryVersionId = (key: string, filename: string): string =>
  `file:${hash(JSON.stringify(['library-version', key, filename])).slice(0, 32)}`;
const fileAttachmentVersionId = (source: string, record: DataFileRecord): string => {
  const hot = record.hot_fields;
  const identity = JSON.stringify([source, record.received_at, hot.content_hash, hot.filename, hot.mime_type, hot.size,
    ...(hot.library_version_key ? [hot.library_version_key] : [])]);
  return `file:${hash(`attachment-version:${identity}`).slice(0, 32)}`;
};
interface PreparedFile {
  attachment: ChatMessageAttachment; version: VersionRow;
  /** Original library row identity, rechecked after asynchronous encryption. */
  expected?: string;
  existing?: boolean;
}
export interface PreparedAttachments { files: PreparedFile[]; error?: Error }
/** Internal acknowledgement marker: replay must not cascade into a newer upload. */
export type FileLifecycleResult = FileLifecyclePreview & {
  replayed?: boolean;
  affected_attachments?: Array<{ session_id: string; version_id: string }>;
};

export const createFileAttachmentLifecycle = (db: Database.Database, now = Date.now) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_attachment_sources (slug TEXT PRIMARY KEY, table_name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS collection_file_attachment_versions (
      version_id TEXT PRIMARY KEY, source_id TEXT NOT NULL, blob_hash TEXT, content_hash TEXT NOT NULL,
      record_json TEXT NOT NULL, state TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0, scan_status TEXT NOT NULL,
      library_saved INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS file_attachment_version_source ON collection_file_attachment_versions(source_id);
    CREATE INDEX IF NOT EXISTS file_attachment_version_blob ON collection_file_attachment_versions(blob_hash);
    CREATE TABLE IF NOT EXISTS file_attachment_bindings (
      kind TEXT NOT NULL, owner_id TEXT NOT NULL, session_id TEXT NOT NULL, version_id TEXT NOT NULL
        REFERENCES collection_file_attachment_versions(version_id),
      PRIMARY KEY(kind, owner_id, version_id)
    );
    CREATE INDEX IF NOT EXISTS file_attachment_binding_version ON file_attachment_bindings(version_id);
    CREATE INDEX IF NOT EXISTS file_attachment_binding_session ON file_attachment_bindings(session_id);
    CREATE TABLE IF NOT EXISTS collection_file_attachment_leases (
      token TEXT PRIMARY KEY, source_id TEXT NOT NULL, blob_hash TEXT NOT NULL,
      pid INTEGER NOT NULL, started_at INTEGER NOT NULL, version_key TEXT
    );
    CREATE TABLE IF NOT EXISTS file_attachment_delete_permits (source_id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS file_lifecycle_receipts (request_id TEXT PRIMARY KEY, result TEXT NOT NULL);
  `);
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('collection_file_attachment_versions') WHERE name='library_saved'").get()) {
      db.exec(`ALTER TABLE collection_file_attachment_versions ADD COLUMN library_saved INTEGER NOT NULL DEFAULT 0;
        DROP TRIGGER IF EXISTS file_attachment_release;`);
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('collection_file_attachment_leases') WHERE name='version_key'").get()) {
      db.exec('ALTER TABLE collection_file_attachment_leases ADD COLUMN version_key TEXT');
    }
    db.exec(`CREATE TRIGGER IF NOT EXISTS file_attachment_release AFTER DELETE ON file_attachment_bindings BEGIN
      DELETE FROM collection_file_attachment_versions WHERE version_id = OLD.version_id AND library_saved = 0
        AND NOT EXISTS (SELECT 1 FROM file_attachment_bindings WHERE version_id = OLD.version_id);
    END;`);
  }).immediate();
  if (exists(db, 'chat_messages')) db.exec(`CREATE TRIGGER IF NOT EXISTS chat_attachment_release
    AFTER DELETE ON chat_messages BEGIN DELETE FROM file_attachment_bindings WHERE kind='message' AND owner_id=OLD.message_id; END;`);
  if (exists(db, 'chat_sessions')) db.exec(`CREATE TRIGGER IF NOT EXISTS chat_attachment_session_release
    BEFORE DELETE ON chat_sessions BEGIN DELETE FROM file_attachment_bindings WHERE session_id=OLD.session_id; END;`);
  if (exists(db, 'chat_turn_queue')) db.exec(`CREATE TRIGGER IF NOT EXISTS chat_attachment_queue_release
    AFTER DELETE ON chat_turn_queue BEGIN DELETE FROM file_attachment_bindings WHERE kind='queue' AND owner_id=OLD.turn_id; END;`);

  const sourceTable = (): string | undefined => (db.prepare('SELECT table_name FROM file_attachment_sources WHERE slug=?')
    .get('received') as { table_name: string } | undefined)?.table_name;
  const configured = (): boolean => !!sourceTable();
  const version = (id: string): VersionRow | undefined => db.prepare(
    'SELECT * FROM collection_file_attachment_versions WHERE version_id=?').get(id) as VersionRow | undefined;
  const library = (id: string): DataFileRecord | undefined => {
    const table = sourceTable(); if (!table) return undefined;
    return libraryRecord(db.prepare(`SELECT * FROM ${quoteSqliteIdent(table)} WHERE record_id=?`).get(id) as LibraryRow | undefined);
  };
  const rootId = (id: string): string => version(id)?.source_id ?? id;
  const versionsFor = (root: string): VersionRow[] => db.prepare(
    'SELECT * FROM collection_file_attachment_versions WHERE source_id=? ORDER BY version_id',
  ).all(root) as VersionRow[];
  const snapshotRecord = (row: VersionRow): DataFileRecord => {
    const record = JSON.parse(row.record_json) as DataFileRecord;
    return { ...record, hot_fields: { ...record.hot_fields, scan_status: row.scan_status as DataFileRecord['hot_fields']['scan_status'] } };
  };
  const versionKey = (row: VersionRow): string => fileLibraryVersionKey(row.source_id, snapshotRecord(row));
  const libraryRevision = (file: DataFileRecord): string => hash(JSON.stringify(file));
  const selectionFor = (record: DataFileRecord, source = record.record_id): FileAttachmentSelection => {
    const hot = record.hot_fields;
    if (record.storage_ref.kind !== 'cas' || record.storage_ref.blob_hash !== hot.content_hash) {
      throw new RpcError('bad_request', 'This file is not retained locally.', 409);
    }
    return { file_id: record.record_id, media_class: hot.media_class, filename: hot.filename,
      mime_type: hot.mime_type, size: hot.size,
      source_file_id: source, library_version_key: fileLibraryVersionKey(source, record),
      version_saved_at: hot.library_version_at ?? record.received_at,
      ...(hot.origin === 'tool_output' ? { made_here: true as const } : {}),
      selection_revision: hash(JSON.stringify([record.record_id, record.received_at, hot.content_hash, hot.filename, hot.mime_type, hot.size,
        ...(hot.library_version_key ? [hot.library_version_key] : [])])) };
  };
  const selection = (id: string): FileAttachmentSelection => {
    const row = version(id);
    const record = row ? getVersion(id) : library(id);
    if (!record) throw new RpcError('file_not_found', 'This file is no longer available. Choose another file.', 409);
    return selectionFor(record, row?.source_id);
  };
  const selectLibraryVersion = (source: string, id: string, revision: string): DataFileRecord => {
    const current = library(source);
    const older = id === source ? undefined : version(id);
    const record = id === source ? current
      : older?.source_id === source && older.state === 'retained' && older.blob_hash ? snapshotRecord(older) : undefined;
    if (!current || !record || selectionFor(record).selection_revision !== revision)
      throw new RpcError('resource_changed', 'The selected file version changed. Reopen File management and try again.', 409);
    return record;
  };
  const findLibraryVersion = (source: string, key: string, blobHash: string): DataFileRecord | undefined => {
    const current = library(source);
    if (!current) return undefined;
    if (current.blob_hash === blobHash && fileLibraryVersionKey(source, current) === key) return current;
    const rows = db.prepare(`SELECT * FROM collection_file_attachment_versions
      WHERE source_id=? AND blob_hash=? AND state='retained'`).all(source, blobHash) as VersionRow[];
    return rows.map(snapshotRecord).find(record => fileLibraryVersionKey(source, record) === key);
  };
  const listRecipeOutputs = (runId: string): FileAttachmentSelection[] => {
    const table = sourceTable();
    if (!table) return [];
    // file.persist uses run_id:step_id:content_hash as source_id. The range
    // uses the source_id index and keeps unrelated or replaced files out.
    return (db.prepare(`SELECT * FROM ${quoteSqliteIdent(table)}
      WHERE source_id>=? AND source_id<? AND json_extract(hot_fields,'$.origin')='tool_output'
      ORDER BY source_id LIMIT 20`).all(`${runId}:`, `${runId};`) as LibraryRow[]).flatMap(row => {
        const file = libraryRecord(row);
        return file && row.source_id.endsWith(`:${file.hot_fields.content_hash}`)
          && file.hot_fields.scan_status !== 'flagged' && file.blob_hash === file.hot_fields.content_hash ? [selectionFor(file)] : [];
      });
  };
  const listSelections = (args: FileAttachmentListRequest): FileAttachmentListResult => {
    if (!args || typeof args !== 'object' || Array.isArray(args)
      || (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200))
      || (args.archived !== undefined && typeof args.archived !== 'boolean')
      || (args.version_destinations !== undefined && (args.version_destinations !== true || args.archived === true))
      || (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100))) {
      throw new RpcError('bad_request', 'Invalid file search.', 400);
    }
    const query = (args.query ?? '').trim(); const archived = args.archived === true;
    const limit = args.limit ?? 30;
    const scope = hash(JSON.stringify(args.version_destinations ? [query, archived, 'version-destinations'] : [query, archived]));
    let after: { time: number; id: string } | undefined;
    if (args.cursor !== undefined) {
      try {
        if (typeof args.cursor !== 'string' || args.cursor.length > 500) throw new Error();
        const cursor = JSON.parse(Buffer.from(args.cursor, 'base64url').toString()) as { scope: string; time: number; id: string };
        if (cursor.scope !== scope || !Number.isSafeInteger(cursor.time) || !/^file:[0-9a-f]{32}$/.test(cursor.id)) throw new Error();
        after = cursor;
      } catch { throw new RpcError('bad_request', 'File search changed. Search again.', 400); }
    }
    const table = sourceTable(); if (!table) throw new RpcError('not_configured', 'Retained files are unavailable.', 503);
    // Filter before limiting: older matching files must remain discoverable.
    const rows = db.prepare(`SELECT record_id,source_id,received_at,modified_at,hot_fields,size_bytes,blob_hash FROM ${quoteSqliteIdent(table)}
      WHERE blob_hash IS NOT NULL AND COALESCE(json_extract(hot_fields,'$.archived'),0)=?
        AND instr(lower(json_extract(hot_fields,'$.filename')),lower(?))>0
        ${args.version_destinations ? "AND json_extract(hot_fields,'$.origin') NOT IN ('mail_attachment','reception_drop')" : ''}
        ${after ? 'AND (modified_at < ? OR (modified_at = ? AND record_id > ?))' : ''}
      ORDER BY modified_at DESC,record_id ASC LIMIT ?`).all(
      archived ? 1 : 0, query, ...(after ? [after.time, after.time, after.id] : []), limit + 1,
    ) as LibraryRow[];
    const page = rows.slice(0, limit); const last = page.at(-1);
    return { files: page.map(row => {
      const record = libraryRecord(row);
      if (!record) throw new RpcError('file_not_found', 'This file is no longer available. Choose another file.', 409);
      return selectionFor(record);
    }),
      ...(rows.length > limit && last ? { next_cursor: Buffer.from(JSON.stringify({ scope, time: last.modified_at, id: last.record_id })).toString('base64url') } : {}) };
  };
  const preparedOne = (attachment: ChatMessageAttachment, legacy: boolean): PreparedFile => {
    if (!legacy && attachment.selection_revision !== undefined
      && (typeof attachment.selection_revision !== 'string' || !/^[0-9a-f]{64}$/.test(attachment.selection_revision)
        || selection(attachment.file_id).selection_revision !== attachment.selection_revision)) {
      throw new RpcError('bad_request', 'The selected file changed. Remove it and choose it again before sending.', 409);
    }
    const found = version(attachment.file_id);
    if (found) {
      if (attachment.content_hash !== undefined && attachment.content_hash !== found.content_hash) throw new RpcError('bad_request', 'The output file changed before delivery.', 409);
      if (found.state !== 'retained' && !legacy) throw new RpcError('file_not_found', 'The attached file was deleted. Remove it before sending.', 409);
      return { attachment: { file_id: found.version_id, media_class: attachment.media_class, ...(legacy || attachment.legacy_capture ? { legacy_capture: true } : {}) }, version: found, existing: true };
    }
    const record = library(attachment.file_id);
    if (!record && !legacy) throw new RpcError('file_not_found', 'The attached file is unavailable. Remove it before sending.', 409);
    const snapshot = record ?? { record_id: attachment.file_id, received_at: 0, modified_at: 0, size_bytes: 0,
      source_id: attachment.file_id, hot_fields: { filename: 'Attachment', mime_type: 'application/octet-stream',
        size: 0, content_hash: '', origin: 'webclient_upload', media_class: attachment.media_class, scan_status: 'unscanned' },
      storage_ref: { kind: 'cas', blob_hash: '' } } as DataFileRecord;
    const hot = snapshot.hot_fields;
    if (attachment.content_hash !== undefined && attachment.content_hash !== hot.content_hash) throw new RpcError('bad_request', 'The output file changed before delivery.', 409);
    if (record && (record.storage_ref.kind !== 'cas' || hot.content_hash !== record.storage_ref.blob_hash)) throw new RpcError('bad_request', 'Attachment content identity is inconsistent.', 409);
    const version_id = fileAttachmentVersionId(attachment.file_id, snapshot);
    const prior = version(version_id);
    if (prior?.state === 'deleted' && !legacy) throw new RpcError('file_not_found', 'The attached version was permanently deleted.', 409);
    return { attachment: { file_id: version_id, media_class: attachment.media_class, ...(legacy ? { legacy_capture: true } : {}) },
      ...(record ? { expected: JSON.stringify(record) } : {}),
      version: prior ?? { version_id, source_id: attachment.file_id, blob_hash: record?.storage_ref.kind === 'cas' ? record.storage_ref.blob_hash : null,
        content_hash: hot.content_hash, record_json: JSON.stringify({ ...snapshot, record_id: version_id }),
        state: record ? 'retained' : 'missing', legacy: legacy ? 1 : 0, scan_status: hot.scan_status, library_saved: 0 } };
  };
  const prepare = (attachments: readonly ChatMessageAttachment[], legacy = false): PreparedAttachments => {
    if (!configured()) return attachments.some(file => file.selection_revision !== undefined)
      ? { files: [], error: new RpcError('not_configured', 'Retained files are unavailable.', 503) } : { files: [] };
    try { return { files: attachments.map(attachment => preparedOne(attachment, legacy)) }; }
    catch (error) { return { files: [], error: error instanceof Error ? error : new Error('Attachment unavailable.') }; }
  };
  // Notes can link to an attachment ID in Markdown. Recreate a released ID
  // only from the same retained edition, inside the transaction that binds it.
  const prepareFileVersionReference = ({ version_id, source_id, key, content_hash, filename }: {
    version_id: string; source_id: string; key: string; content_hash: string; filename: string;
  }): PreparedAttachments | undefined => {
    if (version(version_id)) return undefined;
    const record = findLibraryVersion(source_id, key, content_hash);
    if (!record || record.hot_fields.content_hash !== content_hash
      || record.storage_ref.kind !== 'cas' || record.storage_ref.blob_hash !== content_hash) return undefined;
    const snapshot = { ...record, record_id: version_id,
      hot_fields: { ...record.hot_fields, filename, library_version_key: key } };
    const unkeyed = { ...snapshot, hot_fields: { ...snapshot.hot_fields, library_version_key: undefined } };
    if (version_id !== fileLibraryVersionId(key, filename) && version_id !== fileAttachmentVersionId(source_id, snapshot)
      && version_id !== fileAttachmentVersionId(source_id, unkeyed)) return undefined;
    return { files: [{
      attachment: { file_id: version_id, media_class: snapshot.hot_fields.media_class },
      version: { version_id, source_id, blob_hash: content_hash, content_hash, record_json: JSON.stringify(snapshot),
        state: 'retained', legacy: 0, scan_status: snapshot.hot_fields.scan_status, library_saved: 0 },
    }] };
  };
  const bind = (kind: 'queue' | 'message' | 'asset_evidence' | 'project_file' | 'note_file' | 'task_completion' | 'document_intake' | 'mail_attachment' | 'file_recipe_batch',
    owner: string, session: string, prepared: PreparedAttachments): void => {
    if (prepared.error) throw prepared.error;
    for (const file of prepared.files) {
      const v = file.version;
      if (file.expected !== undefined && JSON.stringify(library(v.source_id)) !== file.expected) {
        throw new RpcError('bad_request', 'The attachment changed while accepting the message. Try again.', 409);
      }
      const current = version(v.version_id);
      if (file.existing && !current) throw new RpcError('file_not_found', 'The retained attachment was released before acceptance.', 409);
      if (current && current.state !== v.state) throw new RpcError('file_not_found', 'The attachment was deleted while accepting the message.', 409);
      db.prepare(`INSERT OR IGNORE INTO collection_file_attachment_versions
        (version_id, source_id, blob_hash, content_hash, record_json, state, legacy, scan_status)
        VALUES (@version_id,@source_id,@blob_hash,@content_hash,@record_json,@state,@legacy,@scan_status)`).run(v);
      db.prepare('INSERT OR IGNORE INTO file_attachment_bindings VALUES (?,?,?,?)').run(kind, owner, session, v.version_id);
    }
  };
  // A composer may pass this ID to a draft, scheduled send or approval. Keep
  // one binding per version so the ID survives library replacement and retries.
  const retainForMail = (attachments: readonly ChatMessageAttachment[]): FileAttachmentSelection[] => db.transaction(() => {
    const prepared = prepare(attachments);
    if (prepared.error) throw prepared.error;
    if (prepared.files.length !== attachments.length)
      throw new RpcError('not_configured', 'Saved files are unavailable.', 503);
    return prepared.files.map(file => {
      bind('mail_attachment', file.version.version_id, '', { files: [file] });
      return selection(file.version.version_id);
    });
  }).immediate();
  // Called in the asset transaction so a rejected citation leaves no retained version behind.
  // Ownership stays with the asset so readings in its history can open their original files.
  const retainEvidence = (assetId: string, id: string, revision: string): AssetEvidence => {
    const selected = selection(id);
    if (selected.selection_revision !== revision) {
      throw new RpcError('resource_changed', 'The file changed. Reopen the evidence editor and review the file again.', 409);
    }
    const file = preparedOne({ file_id: id, media_class: selected.media_class }, false);
    bind('asset_evidence', assetId, '', { files: [file] });
    return { collection: 'file', id: file.version.version_id,
      file_version: { source_id: file.version.source_id, key: versionKey(file.version) } };
  };
  const getVersion = (id: string): DataFileRecord | null => {
    const v = version(id); if (!v || v.state !== 'retained' || !v.blob_hash) return null;
    return snapshotRecord(v);
  };
  const describe = (attachment: ChatMessageAttachment): ChatMessageAttachment => {
    const v = version(attachment.file_id); if (!v) return attachment;
    const record = JSON.parse(v.record_json) as DataFileRecord;
    return { ...attachment, filename: record.hot_fields.filename, mime_type: record.hot_fields.mime_type,
      size: record.hot_fields.size, source_file_id: v.source_id, content_hash: v.content_hash,
      availability: v.state === 'retained' ? 'available' : v.state, ...(v.legacy ? { legacy_capture: true } : {}) };
  };
  const migrateMessages = (sessionId?: string): void => {
    if (!configured() || !exists(db, 'chat_messages')) return;
    db.transaction(() => {
      const rows = db.prepare(`SELECT message_id, session_id, attachments_blob FROM chat_messages m
        WHERE attachments_blob IS NOT NULL AND NOT EXISTS
          (SELECT 1 FROM file_attachment_bindings b WHERE b.kind='message' AND b.owner_id=m.message_id)
          ${sessionId === undefined ? '' : 'AND m.session_id=?'}`).all(...(sessionId === undefined ? [] : [sessionId])) as
        Array<{ message_id: string; session_id: string; attachments_blob: string }>;
      for (const row of rows) {
        const files = JSON.parse(row.attachments_blob) as ChatMessageAttachment[];
        if (!Array.isArray(files) || !files.every(f => f && typeof f.file_id === 'string' && typeof f.media_class === 'string')) continue;
        const prepared = prepare(files, true); bind('message', row.message_id, row.session_id, prepared);
        if (prepared.files.length) db.prepare('UPDATE chat_messages SET attachments_blob=? WHERE message_id=?')
          .run(JSON.stringify(prepared.files.map(f => f.attachment)), row.message_id);
      }
    }).immediate();
  };
  const reapLeases = (): void => {
    const leases = db.prepare('SELECT token,pid,started_at FROM collection_file_attachment_leases').all() as
      Array<{ token: string; pid: number; started_at: number }>;
    for (const lease of leases) {
      let alive = true;
      if (lease.pid === process.pid) alive = Math.abs(lease.started_at - processStarted) < 2000;
      else try { process.kill(lease.pid, 0); } catch (error) { alive = (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
      if (!alive) db.prepare('DELETE FROM collection_file_attachment_leases WHERE token=?').run(lease.token);
    }
  };
  const lease = (id: string, expectedHash?: string): (() => void) => db.transaction(() => {
    const file = getVersion(id) ?? library(id);
    if (!file || file.storage_ref.kind !== 'cas') throw new RpcError('file_not_found', 'Retained file unavailable.', 404);
    if (expectedHash && file.storage_ref.blob_hash !== expectedHash) throw new RpcError('bad_request', 'File changed before the read. Try again.', 409);
    const root = rootId(id);
    return leaseBlob(root, file.storage_ref.blob_hash, fileLibraryVersionKey(root, file));
  }).immediate();
  /** Protect bytes being imported before their library row is published. */
  const leaseBlob = (sourceId: string, blobHash: string, versionKey?: string): (() => void) => {
    const token = randomUUID();
    db.prepare('INSERT INTO collection_file_attachment_leases (token,source_id,blob_hash,pid,started_at,version_key) VALUES (?,?,?,?,?,?)')
      .run(token, sourceId, blobHash, process.pid, Math.round(processStarted), versionKey ?? null);
    return () => { if (db.open) db.prepare('DELETE FROM collection_file_attachment_leases WHERE token=?').run(token); };
  };
  const usages = (source: string, ids: string | null = null): FileUsage[] => {
    const bindings = db.prepare(`SELECT b.* FROM file_attachment_bindings b JOIN collection_file_attachment_versions v
      ON v.version_id=b.version_id WHERE v.source_id=? AND (? IS NULL OR v.version_id IN (SELECT value FROM json_each(?)))
      ORDER BY b.session_id,b.kind,b.owner_id,b.version_id`).all(source, ids, ids) as
      Array<{ kind: string; owner_id: string; session_id: string }>;
    const seen = new Set<string>(); const result: FileUsage[] = [];
    for (const b of bindings) {
      const key = `${b.kind}:${b.owner_id}`; if (seen.has(key)) continue; seen.add(key);
      if (b.kind === 'message') {
        const active = exists(db, 'chat_turn_queue') ? db.prepare(`SELECT q.status FROM chat_messages m
          JOIN chat_turn_queue q ON q.turn_id=m.turn_id WHERE m.message_id=? AND q.status IN ('running','cancelling')`).get(b.owner_id) as { status: string } | undefined : undefined;
        result.push({ session_id: b.session_id, message_id: b.owner_id, state: active?.status ?? 'retained' });
      }
      else if (b.kind === 'queue' && exists(db, 'chat_turn_queue')) {
        const row = db.prepare('SELECT status FROM chat_turn_queue WHERE turn_id=?').get(b.owner_id) as { status: string } | undefined;
        if (row) result.push({ session_id: b.session_id, turn_id: b.owner_id, state: row.status });
      }
    }
    return result;
  };
  const ensureHistoryIndexed = (): void => {
    migrateMessages();
    if (exists(db, 'chat_turn_queue') && (db.prepare('PRAGMA table_info(chat_turn_queue)').all() as Array<{ name: string }>).some(c => c.name === 'attachments_indexed')
      && db.prepare('SELECT 1 FROM chat_turn_queue WHERE attachments_indexed=0 LIMIT 1').get()) {
      throw new RpcError('not_configured', 'Attachment history is still being indexed. Unlock the vault and try again shortly.', 503);
    }
  };
  const noteUses = (links: readonly { owner_id: string }[]): FileHeldBy[] => {
    if (!links.length || !exists(db, 'data_note') || !exists(db, 'link')) return [];
    const notes = db.prepare(`SELECT DISTINCT n.id, n.title, n.deleted_at FROM data_note n
      JOIN link l ON l.from_id=n.id AND l.from_collection='note'
      WHERE l.id IN (SELECT value FROM json_each(?)) ORDER BY n.title,n.id`).all(
      JSON.stringify(links.map(link => link.owner_id)),
    ) as Array<{ id: string; title: string | null; deleted_at: number | null }>;
    return notes.map(note => ({
      kind: 'note_attachment',
      label: `${note.deleted_at === null ? 'Note' : 'Deleted note'} "${note.title?.trim() || 'Untitled note'}"`,
      ...(note.deleted_at === null ? { note_id: note.id } : {}),
    }));
  };
  const retained = (row: VersionRow): boolean => row.state === 'retained' && !!row.blob_hash;
  const olderRows = (current: DataFileRecord, versions: VersionRow[]): VersionRow[] => {
    const key = fileLibraryVersionKey(current.record_id, current);
    return versions.filter(row => retained(row) && versionKey(row) !== key);
  };
  const scopedRows = (current: DataFileRecord | undefined, versions: VersionRow[], scope?: FileOlderVersionScope): VersionRow[] => {
    if (!scope) return versions.filter(retained);
    if (!current) throw new RpcError('file_not_found', 'The library file is unavailable.', 404);
    const older = olderRows(current, versions);
    const chosen = scope.kind === 'version' ? older.find(row => row.version_id === scope.version_id) : undefined;
    const rows = scope.kind === 'older' ? older : chosen ? older.filter(row => versionKey(row) === versionKey(chosen)) : [];
    if (!rows.length) throw new RpcError('resource_changed', 'The older versions changed. Review the file again.', 409);
    return rows;
  };
  const history = (current: DataFileRecord, versions: VersionRow[]): FileLibraryVersionHistory => {
    const older = olderRows(current, versions).map(row => ({ row, record: snapshotRecord(row), key: versionKey(row) }));
    older.sort((a, b) => b.row.library_saved - a.row.library_saved || b.record.modified_at - a.record.modified_at);
    const grouped = new Map<string, FileLibraryVersionHistory['older'][number]>();
    for (const { row, record, key } of older) {
      if (!grouped.has(key)) grouped.set(key, { ...selectionFor(record, row.source_id), version_key: key,
        content_hash: record.hot_fields.content_hash,
        saved_at: record.hot_fields.library_version_at ?? record.received_at, can_restore: row.library_saved === 1 });
    }
    return { revision: libraryRevision(current), current_version_key: fileLibraryVersionKey(current.record_id, current), current: selectionFor(current),
      current_content_hash: current.hot_fields.content_hash,
      older: [...grouped.values()].sort((a, b) => b.saved_at - a.saved_at || a.file_id.localeCompare(b.file_id)) };
  };
  const preview = (id: string, scope?: FileOlderVersionScope): FileLifecyclePreview => {
    ensureHistoryIndexed(); reapLeases();
    const source = rootId(id); const current = library(source);
    if (scope && source !== id) throw new RpcError('bad_request', 'Choose the library file to review its versions.', 400);
    const versions = versionsFor(source);
    if (!current && !versions.length) throw new RpcError('file_not_found', 'File no longer available.', 404);
    const affected = scopedRows(current, versions, scope);
    const ids = JSON.stringify(affected.map(row => row.version_id));
    const users = usages(source, ids);
    const holds = affected.length ? db.prepare(`SELECT kind,owner_id,version_id FROM file_attachment_bindings
      WHERE kind IN ('asset_evidence','project_file','note_file','task_completion','document_intake','mail_attachment','file_recipe_batch')
        AND version_id IN (SELECT value FROM json_each(?))
      ORDER BY kind,owner_id,version_id`).all(ids) as Array<{ kind: string; owner_id: string; version_id: string }> : [];
    const evidence = holds.filter(row => row.kind === 'asset_evidence').map(({ owner_id, version_id }) => ({ owner_id, version_id }));
    const projectFiles = holds.filter(row => row.kind === 'project_file');
    const noteFiles = holds.filter(row => row.kind === 'note_file');
    const notes = noteUses(noteFiles);
    const taskCompletions = holds.filter(row => row.kind === 'task_completion');
    const checklistItems = holds.filter(row => row.kind === 'document_intake');
    const mailAttachments = holds.filter(row => row.kind === 'mail_attachment');
    const recipeBatches = holds.filter(row => row.kind === 'file_recipe_batch');
    const deliveries = exists(db, 'chat_deliveries') ? db.prepare(`SELECT DISTINCT d.delivery_id,d.state FROM chat_deliveries d
      JOIN file_attachment_bindings b ON b.kind='message' AND b.owner_id=d.message_id
      JOIN collection_file_attachment_versions v ON v.version_id=b.version_id WHERE v.source_id=? AND d.state NOT IN ('sent','skipped')
      AND (? IS NULL OR v.version_id IN (SELECT value FROM json_each(?)))
      ORDER BY d.delivery_id`).all(source, ids, ids) as Array<{ delivery_id: string; state: string }> : [];
    const keys = new Set(affected.map(versionKey));
    const blobs = new Set(affected.map(row => row.blob_hash));
    const leases = (db.prepare('SELECT token,version_key,blob_hash FROM collection_file_attachment_leases WHERE source_id=? ORDER BY token')
      .all(source) as Array<{ token: string; version_key: string | null; blob_hash: string }>)
      .filter(row => !scope || (row.version_key ? keys.has(row.version_key) : blobs.has(row.blob_hash)))
      .map(({ token }) => ({ token }));
    const revisionParts: unknown[] = scope ? [source, current, affected, users, deliveries, leases, deleteScopeKey(scope)]
      : [source, current, versions, users, deliveries, leases];
    if (evidence.length) revisionParts.push(evidence);
    if (projectFiles.length) revisionParts.push(projectFiles);
    if (noteFiles.length) revisionParts.push(noteFiles);
    if (taskCompletions.length) revisionParts.push(taskCompletions);
    if (checklistItems.length) revisionParts.push(checklistItems);
    if (mailAttachments.length) revisionParts.push(mailAttachments);
    if (recipeBatches.length) revisionParts.push(recipeBatches);
    const revision = hash(JSON.stringify(revisionParts));
    const snapshot = current ?? (versions[0] ? JSON.parse(versions[0].record_json) as DataFileRecord : undefined);
    const version_history = current && id === source && !scope ? history(current, versions) : undefined;
    return { record_id: source, filename: snapshot?.hot_fields.filename ?? 'File', revision,
      ...(snapshot?.hot_fields.cloud_capture ? { cloud_capture: snapshot.hot_fields.cloud_capture } : {}),
      archived: !current || current.hot_fields.archived === 1, deleted: !current && versions.every(v => v.state !== 'retained'),
      can_restore: current?.hot_fields.archived === 1, can_rename: !!current && id === source,
      ...(current ? { modified_at: current.modified_at } : {}),
      ...(evidence.length ? { retained_as_evidence: true as const } : {}),
      ...(mailAttachments.length ? { retained_for_mail: true as const } : {}),
      ...(projectFiles.length ? { project_attachment_count: projectFiles.length } : {}),
      ...(noteFiles.length ? { note_attachment_count: noteFiles.length } : {}),
      ...(notes.length || recipeBatches.length ? { held_by: [
        ...notes, ...recipeBatches.map((): FileHeldBy => ({ kind: 'recipe', label: 'File recipe batch', blocks: true })),
      ] } : {}),
      ...(taskCompletions.length ? { task_completion_attachment_count: taskCompletions.length } : {}),
      ...(checklistItems.length ? { document_checklist_attachment_count: checklistItems.length } : {}),
      ...(version_history ? { version_history, version_count: 1 + version_history.older.length } : {}),
      ...(scope ? { delete_scope: scope, version_count: keys.size, delete_version_keys: [...keys] } : {}),
      message_count: users.filter(u => u.message_id).length, conversation_count: new Set(users.map(u => u.session_id)).size,
      queued_count: users.filter(u => u.state === 'queued').length, delivery_count: deliveries.length,
      in_use: leases.length > 0 || recipeBatches.length > 0 || users.some(u => u.state === 'running' || u.state === 'cancelling') || deliveries.some(d => d.state === 'sending'),
      usages: users.slice(0, 100), usages_truncated: users.length > 100 };
  };
  const requireLibraryRevision = (id: string, revision: string): DataFileRecord => {
    const current = library(id);
    if (!current) throw new RpcError('file_not_found', 'The library file is unavailable.', 404);
    if (libraryRevision(current) !== revision)
      throw new RpcError('resource_changed', 'The current file changed. Review it before updating.', 409);
    return current;
  };
  const keepVersion = (current: DataFileRecord): string => {
    const key = fileLibraryVersionKey(current.record_id, current);
    const id = fileLibraryVersionId(key, current.hot_fields.filename);
    const record: DataFileRecord = { ...current, record_id: id, hot_fields: { ...current.hot_fields, library_version_key: key } };
    db.prepare(`INSERT INTO collection_file_attachment_versions
      (version_id,source_id,blob_hash,content_hash,record_json,state,scan_status,library_saved)
      VALUES (?,?,?,?,?,'retained',?,1) ON CONFLICT(version_id) DO UPDATE SET library_saved=1
      WHERE state='retained'`).run(id, current.record_id, current.hot_fields.content_hash,
      current.hot_fields.content_hash, JSON.stringify(record), current.hot_fields.scan_status);
    return id;
  };
  const releaseLibraryCopy = (current: DataFileRecord): void => {
    const key = fileLibraryVersionKey(current.record_id, current);
    const ids = versionsFor(current.record_id).filter(row => row.library_saved && versionKey(row) === key).map(row => row.version_id);
    for (const id of ids) {
      db.prepare('UPDATE collection_file_attachment_versions SET library_saved=0 WHERE version_id=?').run(id);
      db.prepare(`DELETE FROM collection_file_attachment_versions WHERE version_id=?
        AND NOT EXISTS (SELECT 1 FROM file_attachment_bindings WHERE version_id=?)`).run(id, id);
    }
  };
  const sharedInActiveSet = (current: DataFileRecord): boolean =>
    exists(db, 'reception_file_download_set_member') && !!db.prepare(`SELECT 1
      FROM reception_file_download_set_member AS member
      JOIN reception_file_download_set AS grant ON grant.link_id=member.link_id
      WHERE member.record_id=? AND member.version_key=? AND member.blob_hash=?
        AND grant.revoked_at IS NULL AND grant.expires_at>?
      LIMIT 1`).get(current.record_id, fileLibraryVersionKey(current.record_id, current), current.blob_hash, now());
  const changeLibrary = (id: string, revision: string,
    choice: 'add_version' | 'replace_current' | { restore: string },
    apply: (current: DataFileRecord, target?: DataFileRecord) => void): FileLifecyclePreview => db.transaction(() => {
    const current = requireLibraryRevision(id, revision);
    ensureHistoryIndexed();
    let target: DataFileRecord | undefined;
    if (typeof choice === 'object') {
      const saved = scopedRows(current, versionsFor(id), { kind: 'version', version_id: choice.restore })
        .find(row => row.version_id === choice.restore && row.library_saved);
      if (!saved) throw new RpcError('resource_changed', 'Choose an older version saved in history.', 409);
      target = snapshotRecord(saved);
    }
    // A live shared set depends on this exact version. Keep it in the
    // owner's version history, where it can still be deleted explicitly.
    if (choice === 'replace_current' && !sharedInActiveSet(current)) releaseLibraryCopy(current);
    else keepVersion(current);
    apply(current, target);
    return preview(id);
  }).immediate();
  const assertDelete = (id: string): void => {
    migrateMessages();
    if (exists(db, 'chat_turn_queue') && (db.prepare('PRAGMA table_info(chat_turn_queue)').all() as Array<{ name: string }>).some(c => c.name === 'attachments_indexed')
      && db.prepare('SELECT 1 FROM chat_turn_queue WHERE attachments_indexed=0 LIMIT 1').get()) {
      throw new RpcError('bad_request', 'Attachment history is still being indexed. Try again shortly.', 409);
    }
    const source = rootId(id);
    if (version(id) || db.prepare('SELECT 1 FROM collection_file_attachment_versions WHERE source_id=? LIMIT 1').get(source)) {
      throw new RpcError('bad_request', 'A file version is retained. Review its usage in Data → Files before deleting.', 409);
    }
    reapLeases();
    if (db.prepare('SELECT 1 FROM collection_file_attachment_leases WHERE source_id=? LIMIT 1').get(source)) {
      throw new RpcError('bad_request', 'File currently in use. Try again after the operation finishes.', 409);
    }
  };
  const mutate = (id: string, action: FileLifecycleMutation['action'] | 'rename', revision: string, apply: (id: string) => void, filename?: string,
    scope?: FileOlderVersionScope): FileLifecycleResult => db.transaction(() => {
    if (scope && action !== 'delete') throw new RpcError('bad_request', 'Choose which older versions to delete.', 400);
    // Preserve lifecycle receipt identities; rename also binds the requested name.
    const request = hash(JSON.stringify(action === 'rename' ? [id, action, revision, filename]
      : scope ? [id, action, revision, deleteScopeKey(scope)] : [id, action, revision]));
    const receipt = db.prepare('SELECT result FROM file_lifecycle_receipts WHERE request_id=?').get(request) as { result: string } | undefined;
    if (receipt) return { ...JSON.parse(receipt.result) as FileLifecyclePreview, replayed: true };
    const before = preview(id, scope);
    if (before.revision !== revision) throw new RpcError('bad_request', action === 'rename'
      ? 'The saved file changed. Review its current name and usage before saving again.'
      : 'File usage changed. Review the updated impact before confirming again.', 409);
    if (action === 'rename' && !before.can_rename) throw new RpcError('bad_request', 'Only a saved library file can be renamed.', 409);
    if (action === 'restore' && !before.can_restore) {
      throw new RpcError('bad_request', before.deleted ? 'This file was permanently deleted and cannot be restored.'
        : !before.archived ? 'This file is already in your library.' : 'This file is no longer stored in the library and cannot be restored.', 409);
    }
    if (action === 'delete' && before.in_use) throw new RpcError('bad_request', 'File currently in use. Try again after the operation finishes.', 409);
    if (!scope) {
      db.prepare('INSERT INTO file_attachment_delete_permits VALUES (?)').run(before.record_id);
      try { apply(before.record_id); } finally { db.prepare('DELETE FROM file_attachment_delete_permits WHERE source_id=?').run(before.record_id); }
    }
    let affected_attachments: FileLifecycleResult['affected_attachments'];
    if (action === 'delete') {
      const ids = scope ? JSON.stringify(scopedRows(library(id), versionsFor(id), scope).map(row => row.version_id)) : null;
      if (scope) affected_attachments = db.prepare(`SELECT DISTINCT session_id,version_id FROM file_attachment_bindings
        WHERE kind IN ('queue','message') AND version_id IN (SELECT value FROM json_each(?))`).all(ids) as NonNullable<FileLifecycleResult['affected_attachments']>;
      db.prepare(`UPDATE collection_file_attachment_versions SET blob_hash=NULL,state='deleted',library_saved=0
        WHERE source_id=? AND (? IS NULL OR version_id IN (SELECT value FROM json_each(?)))`).run(before.record_id, ids, ids);
      if (exists(db, 'chat_turn_queue')) {
        const queued = db.prepare(`SELECT DISTINCT q.turn_id,q.session_id FROM chat_turn_queue q
          JOIN file_attachment_bindings b ON b.kind='queue' AND b.owner_id=q.turn_id
          JOIN collection_file_attachment_versions v ON v.version_id=b.version_id WHERE v.source_id=? AND q.status='queued'
          AND (? IS NULL OR v.version_id IN (SELECT value FROM json_each(?)))`).all(before.record_id, ids, ids) as Array<{ turn_id: string; session_id: string }>;
        for (const q of queued) {
          db.prepare("UPDATE chat_turn_queue SET status='failed',failure_reason='attachment_deleted' WHERE turn_id=?").run(q.turn_id);
          db.prepare('UPDATE chat_queue_revisions SET revision=revision+1 WHERE session_id=?').run(q.session_id);
        }
      }
      db.prepare(`DELETE FROM collection_file_attachment_versions WHERE source_id=? AND state='deleted'
        AND NOT EXISTS (SELECT 1 FROM file_attachment_bindings b WHERE b.version_id=collection_file_attachment_versions.version_id)`).run(before.record_id);
    }
    const result = action === 'delete' && !scope
      ? { ...before, archived: true, deleted: true, can_restore: false, can_rename: false, revision: '',
        usages: [], usages_truncated: false, version_history: undefined, retained_as_evidence: undefined, retained_for_mail: undefined,
        held_by: undefined, project_attachment_count: undefined, note_attachment_count: undefined,
        task_completion_attachment_count: undefined, document_checklist_attachment_count: undefined }
      : { ...preview(before.record_id), ...(affected_attachments ? { affected_attachments } : {}) };
    db.prepare('INSERT INTO file_lifecycle_receipts VALUES (?,?)').run(request, JSON.stringify(result));
    return result;
  }).immediate();
  const register = (slug: string, table: string): void => {
    db.prepare('INSERT INTO file_attachment_sources VALUES (?,?) ON CONFLICT(slug) DO UPDATE SET table_name=excluded.table_name').run(slug, table);
    if (slug !== 'received') return;
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${quoteSqliteIdent(`${table}_attachment_delete_guard`)} BEFORE DELETE ON ${quoteSqliteIdent(table)}
      WHEN NOT EXISTS (SELECT 1 FROM file_attachment_delete_permits WHERE source_id=OLD.record_id) AND (
        EXISTS (SELECT 1 FROM collection_file_attachment_versions WHERE source_id=OLD.record_id) OR
        EXISTS (SELECT 1 FROM collection_file_attachment_leases WHERE source_id=OLD.record_id))
      BEGIN SELECT RAISE(ABORT,'File retained or currently in use. Review its usage before deleting.'); END;`);
    if (exists(db, 'chat_turn_queue') && (db.prepare('PRAGMA table_info(chat_turn_queue)').all() as Array<{ name: string }>).some(c => c.name === 'attachments_indexed')) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${quoteSqliteIdent(`${table}_attachment_index_guard`)} BEFORE DELETE ON ${quoteSqliteIdent(table)}
        WHEN EXISTS (SELECT 1 FROM chat_turn_queue WHERE attachments_indexed=0)
        BEGIN SELECT RAISE(ABORT,'Attachment history is still being indexed.'); END;`);
    }
    migrateMessages();
  };
  const sessions = (id: string): string[] => [...new Set(usages(rootId(id)).map(u => u.session_id))];
  const resolveSnapshot = (id: string, blob: string, filename: string, mime: string, size: number): string | undefined => {
    // An explicit version can never follow a newer upload after purge/release.
    const exact = version(id); if (exact) return exact.state === 'retained' ? id : undefined;
    const rows = db.prepare("SELECT version_id,record_json FROM collection_file_attachment_versions WHERE source_id=? AND blob_hash=? AND state='retained'")
      .all(rootId(id), blob) as Array<{ version_id: string; record_json: string }>;
    return rows.find(row => { const record = JSON.parse(row.record_json) as DataFileRecord;
      return record.hot_fields.filename === filename && record.hot_fields.mime_type === mime && record.hot_fields.size === size;
    })?.version_id;
  };
  const findImportCopy = (id: string, blob: string, size: number): string | undefined => {
    const current = getVersion(id) ?? library(id);
    if (current?.storage_ref.kind === 'cas' && current.storage_ref.blob_hash === blob && current.hot_fields.size === size) return id;
    const copies = versionsFor(id);
    return copies.find(row => row.state === 'retained' && row.blob_hash === blob
      && snapshotRecord(row).hot_fields.size === size)?.version_id;
  };
  const registered = sourceTable(); if (registered) register('received', registered);
  const copyMessageBindings = (sourceSession: string, sourceMessage: string, session: string, message: string): void => {
    db.prepare(`INSERT INTO file_attachment_bindings (kind,owner_id,session_id,version_id)
      SELECT 'message', ?, ?, version_id FROM file_attachment_bindings
      WHERE kind='message' AND session_id=? AND owner_id=?`).run(message, session, sourceSession, sourceMessage);
  };
  return { configured, prepare, bind, retainEvidence, retainForMail, getVersion, describe, version, rootId, migrateMessages, lease, sessions, resolveSnapshot, copyMessageBindings,
    getLibraryFile: library, findImportCopy, prepareFileVersionReference,
    preview, assertDelete, mutate, register, selection, selectLibraryVersion, findLibraryVersion, listSelections, listRecipeOutputs, leaseBlob, changeLibrary, keepVersion, requireLibraryRevision,
    conversationFiles: (args: ConversationFileListRequest) => listConversationFiles(db, args, {
      prepare: () => migrateMessages(args.session_id), archived: id => library(id)?.hot_fields.archived === 1,
    }) };
};
export type FileAttachmentLifecycle = ReturnType<typeof createFileAttachmentLifecycle>;
