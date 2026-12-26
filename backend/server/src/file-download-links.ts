import { createHash, createHmac } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  FILE_DOWNLOAD_LINK_LIFETIMES, FILE_DOWNLOAD_SET_MAX_FILES, RECEPTION_FILE_DOWNLOAD_PATH,
  RECEPTION_FILE_DOWNLOAD_SET_PATH, RECUED_BUILTIN_SOURCE_ID, RpcError, canonicalizeEmail, isMailboxAddress,
  type ActiveFileDownloadLink, type FileDownloadActivity, type FileDownloadLinkCreated, type FileDownloadLinkCreateRequest,
  type FileDownloadLinkListActiveRequest, type FileDownloadLinkListActiveResult,
  type FileDownloadLinkRevokeRequest, type FileDownloadLinkSummary, type FileDownloadRecipientLinkCreateRequest,
  type FileDownloadSetCreateRequest, type FileDownloadSetCreated, type FileDownloadSetReplaceVersionRequest, type FileDownloadSetSummary,
  type FileDownloadVersionActivity, type FileDownloadVersionSelection,
  type Note, type NoteFilesAddress, type NoteFilesListRequest, type NoteShareCreated, type NoteShareCreateRequest,
  type ActiveNoteShare, type NoteShareComparison, type NoteShareLink, type NoteShareReview, type NoteShareReviewRequest,
  type NoteShareRevokeRequest, type WorkEntityFilesPage,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { isShareableFileVersion, stageLibraryDownload } from './file-download-content.js';
import {
  createReceptionRecipientAccess, openReceptionRecipient, sealReceptionRecipient,
  type ReceptionRecipient, type ReceptionRecipientMailer,
} from './reception-recipient-verification.js';
import type { StagedPlaintext } from './collections/file/staged-plaintext.js';
import type { DataFileRecord } from './collections/file/inbound-file-collection.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateEndpointId, verifyBearerSecret } from './ports/reception/token-primitives.js';
import type { BlobStore } from './storage/blob-store.js';
import { fileLibraryVersionKey, type FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';
import { NOTE_TABLE } from './storage/work-entity-store.js';

type PinnedFile = Pick<FileDownloadLinkSummary, 'filename' | 'version_saved_at'> & {
  record_id: string;
  version_key: string;
  blob_hash: string;
};

type LinkGrant = Pick<FileDownloadLinkSummary, 'link_id' | 'created_at' | 'expires_at'> & {
  input_hash: string;
  bearer_hmac: Buffer;
  revoked_at: number | null;
};

type SharedNote = NoteFilesAddress & { title: string; body: string };
type SetPayload = { files: FileDownloadVersionSelection[]; note?: SharedNote };

type LinkRow = LinkGrant & PinnedFile & FileDownloadActivity & {
  recipient_sealed: string | null;
  recipient_verified_at: number | null;
};
type SetMember = PinnedFile & { file_index: number; revision: string; revision_at: number | null };
type SetDownloadActivity = FileDownloadVersionActivity & Pick<SetMember, 'file_index' | 'version_key'>;
type ListEntry = Pick<LinkGrant, 'link_id' | 'expires_at'> & { kind: 'file' | 'set' | 'note' };

const FILE_ID = /^file:[a-f0-9]{32}$/;
const REVISION = /^[a-f0-9]{64}$/;
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const LINK_ID = /^[A-Za-z0-9_-]{22}$/;
const BEARER = /^[A-Za-z0-9_-]{43}$/;

const isFileId = (value: unknown): value is string => typeof value === 'string' && FILE_ID.test(value);
const validRevision = (value: unknown): boolean => typeof value === 'string' && REVISION.test(value);
const validVersion = (input: FileDownloadVersionSelection | undefined): input is FileDownloadVersionSelection =>
  !!input && isFileId(input.record_id) && isFileId(input.version_id) && validRevision(input.selection_revision);
const validCreate = (input: Pick<FileDownloadLinkCreateRequest, 'request_id' | 'lifetime'>): boolean =>
  typeof input.request_id === 'string' && REQUEST_ID.test(input.request_id)
  && typeof input.lifetime === 'string' && Object.hasOwn(FILE_DOWNLOAD_LINK_LIFETIMES, input.lifetime);

const validNoteAddress = (input: NoteFilesAddress): boolean =>
  !!input && typeof input.note_id === 'string' && input.note_id.length > 0 && input.note_id.length <= 512
  && input.note_id.trim() === input.note_id && Number.isSafeInteger(input.note_created_at) && input.note_created_at >= 0;

// An older server only accepts a bare bearer. It cannot verify this bound
// value if the database is opened by older code after a rollback.
const recipientBearer = (bearer: string): string => `recipient:${bearer}`;

const secureShareBase = (base: string): boolean => {
  const url = new URL(base);
  return url.protocol === 'https:' || (url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
};

const downloadActivity = (row?: FileDownloadActivity): FileDownloadActivity => ({
  completed_count: row?.completed_count ?? 0,
  last_completed_at: row?.last_completed_at ?? null,
});

/** Derive the original bearer for an idempotent create retry. Keep its verifier
 * in the row so changing the server key invalidates existing links. */
const bearerFor = (id: string, pepper: Buffer, kind: 'file' | 'set' = 'file'): string =>
  createHmac('sha256', pepper)
    .update(kind === 'file' ? 'reception:file-download:v1\0' : 'reception:file-download-set:v1\0')
    .update(id).digest('base64url');

export const createFileDownloadLinks = (deps: {
  db: Database.Database;
  blobs: BlobStore;
  getFiles: () => FileAttachmentLifecycle | undefined;
  getPepper: () => Buffer;
  getShareBaseUrl: () => string;
  now: () => number;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notes?: { read(id: string): Note | null; listFiles(input: NoteFilesListRequest): WorkEntityFilesPage };
  recipientMailer?: ReceptionRecipientMailer;
}) => {
  const { db, blobs, getFiles, getPepper, getShareBaseUrl, now, notes, recipientMailer } = deps;
  const recipientAccess = createReceptionRecipientAccess(db, getPepper, now);
  const recipientEmail = (row: LinkRow): string | null => {
    try {
      return openReceptionRecipient(row.link_id, row.recipient_sealed!, getPepper()).email;
    } catch {
      return null;
    }
  };
  const summary = (row: LinkRow): FileDownloadLinkSummary => ({
    link_id: row.link_id,
    filename: row.filename,
    version_saved_at: row.version_saved_at,
    created_at: row.created_at,
    expires_at: row.expires_at,
    ...(row.recipient_sealed !== null ? {
      recipient_email: recipientEmail(row), recipient_verified_at: row.recipient_verified_at,
    } : {}),
  });
  if (notes) {
    // Deleting the original ends its shares. Restoring a note calls for a new link.
    const removeShares = `DELETE FROM reception_file_download_set WHERE link_id IN (
      SELECT link_id FROM reception_note_share WHERE note_id=OLD.id AND note_created_at=OLD.created_at
    );`;
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS reception_shared_note_trash AFTER UPDATE OF deleted_at ON ${NOTE_TABLE}
      WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
      BEGIN ${removeShares} END;
      CREATE TRIGGER IF NOT EXISTS reception_shared_note_delete AFTER DELETE ON ${NOTE_TABLE}
      BEGIN ${removeShares} END;
    `);
  }
  const byRequest = db.prepare('SELECT * FROM reception_file_download_link WHERE request_id=?');
  const byId = db.prepare('SELECT * FROM reception_file_download_link WHERE link_id=?');
  const activeForFile = db.prepare(`SELECT * FROM reception_file_download_link
    WHERE record_id=? AND revoked_at IS NULL AND expires_at>?
    ORDER BY created_at DESC, link_id ASC`);
  const activeInLibrary = db.prepare(`SELECT link_id, expires_at, 'file' AS kind
    FROM reception_file_download_link
    WHERE revoked_at IS NULL AND expires_at>@now AND (expires_at, link_id) > (@expires_at, @link_id)
    UNION ALL
    SELECT link_id, expires_at, 'set' AS kind
    FROM reception_file_download_set AS grant
    WHERE @include_sets=1 AND revoked_at IS NULL AND expires_at>@now AND (expires_at, link_id) > (@expires_at, @link_id)
      AND NOT EXISTS (SELECT 1 FROM reception_note_share note WHERE note.link_id=grant.link_id)
    UNION ALL
    SELECT grant.link_id, grant.expires_at, 'note' AS kind
    FROM reception_file_download_set AS grant JOIN reception_note_share note ON note.link_id=grant.link_id
    WHERE @include_notes=1 AND grant.revoked_at IS NULL AND grant.expires_at>@now
      AND (grant.expires_at, grant.link_id) > (@expires_at, @link_id)
    ORDER BY expires_at, link_id LIMIT @limit`);
  const insert = db.prepare(`INSERT INTO reception_file_download_link
    (link_id, request_id, input_hash, record_id, version_key, blob_hash, filename, version_saved_at,
      bearer_hmac, created_at, expires_at, recipient_sealed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const markRevoked = db.prepare(`UPDATE reception_file_download_link SET revoked_at=COALESCE(revoked_at,?)
    WHERE link_id=? AND record_id=? RETURNING *`);
  const revokeActive = db.prepare(`UPDATE reception_file_download_link SET revoked_at=?
    WHERE revoked_at IS NULL AND expires_at>?`);
  const completeSingle = db.prepare(`UPDATE reception_file_download_link
    SET completed_count=completed_count+1, last_completed_at=MAX(COALESCE(last_completed_at, @at), @at)
    WHERE link_id=@link_id AND version_key=@version_key`);
  const setByRequest = db.prepare('SELECT * FROM reception_file_download_set WHERE request_id=?');
  const setById = db.prepare('SELECT * FROM reception_file_download_set WHERE link_id=?');
  const insertSet = db.prepare(`INSERT INTO reception_file_download_set
    (link_id, request_id, input_hash, bearer_hmac, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const byNoteShare = db.prepare<[string], Pick<SharedNote, 'title' | 'body'>>(
    'SELECT title, body FROM reception_note_share WHERE link_id=?');
  const ownerNoteShare = db.prepare<[string], SharedNote & { created_at: number }>(`
    SELECT note.note_id, note.note_created_at, note.title, note.body, grant.created_at
    FROM reception_note_share note JOIN reception_file_download_set grant ON grant.link_id=note.link_id
    WHERE note.link_id=?`);
  const noteShareLinks = db.prepare<{ note_id: string; note_created_at: number; now: number }, NoteShareLink>(`
    SELECT grant.link_id, note.title, grant.created_at, grant.expires_at
    FROM reception_note_share note JOIN reception_file_download_set grant ON grant.link_id=note.link_id
    WHERE note.note_id=@note_id AND note.note_created_at=@note_created_at
      AND grant.revoked_at IS NULL AND grant.expires_at>@now
    ORDER BY grant.created_at DESC, grant.link_id`);
  const insertNoteShare = db.prepare(`INSERT INTO reception_note_share(link_id,note_id,note_created_at,title,body) VALUES(?,?,?,?,?)`);
  const markNoteRevoked = db.prepare(`UPDATE reception_file_download_set AS grant SET revoked_at=COALESCE(revoked_at,@now)
    WHERE link_id=@link_id AND EXISTS (
      SELECT 1 FROM reception_note_share note WHERE note.link_id=grant.link_id
        AND note.note_id=@note_id AND note.note_created_at=@note_created_at
    ) RETURNING *`);
  const insertMember = db.prepare(`INSERT INTO reception_file_download_set_member
    (link_id, file_index, record_id, version_key, blob_hash, filename, version_saved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const membersBySet = db.prepare(`SELECT * FROM reception_file_download_set_member
    WHERE link_id=? ORDER BY file_index`);
  const memberByIndex = db.prepare(`SELECT * FROM reception_file_download_set_member WHERE link_id=? AND file_index=?`);
  const replaceMember = db.prepare(`UPDATE reception_file_download_set_member
    SET version_key=@version_key, blob_hash=@blob_hash, filename=@filename, version_saved_at=@version_saved_at,
      revision=@revision, revision_at=@revision_at
    WHERE link_id=@link_id AND file_index=@file_index AND revision=@expected_revision`);
  const markSetRevoked = db.prepare(`UPDATE reception_file_download_set AS grant SET revoked_at=COALESCE(revoked_at,?)
    WHERE link_id=? AND NOT EXISTS (SELECT 1 FROM reception_note_share note WHERE note.link_id=grant.link_id) RETURNING *`);
  const revokeActiveSets = db.prepare(`UPDATE reception_file_download_set SET revoked_at=?
    WHERE revoked_at IS NULL AND expires_at>?`);
  const recordSetDownload = db.prepare(`INSERT INTO reception_file_download_set_activity
    (link_id, file_index, version_key, filename, version_saved_at, completed_count, last_completed_at)
    VALUES (@link_id, @file_index, @version_key, @filename, @version_saved_at, 1, @at)
    ON CONFLICT(link_id, file_index, version_key) DO UPDATE SET
      completed_count=completed_count+1, last_completed_at=MAX(last_completed_at, excluded.last_completed_at)`);
  const setDownloadActivity = db.prepare(`SELECT file_index, version_key, filename, version_saved_at, completed_count, last_completed_at
    FROM reception_file_download_set_activity WHERE link_id=? ORDER BY file_index, version_saved_at DESC, version_key`);

  const recordMutation = (action: 'endpoint.created' | 'endpoint.revoked' | 'endpoint.file_version_replaced', row: LinkGrant, timestamp: number,
    detail: string, revision?: string) =>
    deps.auditLog.logActivity({
      activity_id: `${action}-file-download-${row.link_id}${revision ? `-${revision}` : ''}`,
      timestamp,
      action,
      target: row.link_id,
      detail,
      reserve: true,
    });

  const isActive = <Row extends LinkGrant>(row: Row | undefined): row is Row =>
    !!row && row.revoked_at === null && row.expires_at > now();

  const loadVersion = (row: PinnedFile): DataFileRecord | undefined =>
    getFiles()?.findLibraryVersion(row.record_id, row.version_key, row.blob_hash);
  const versionAvailable = (row: PinnedFile): boolean => isShareableFileVersion(loadVersion(row));
  const versionStatus = (row: PinnedFile, version: DataFileRecord | undefined): ActiveFileDownloadLink['version_status'] => {
    if (!isShareableFileVersion(version)) return 'unavailable';
    return version.record_id === row.record_id ? 'current' : 'older';
  };
  const pinVersion = (input: FileDownloadVersionSelection, preserveNoteAttachment = false): PinnedFile => {
    const files = getFiles();
    if (!files) throw new RpcError('not_configured', 'Saved file versions are unavailable.', 503);
    const selected = files.selectLibraryVersion(input.record_id, input.version_id, input.selection_revision);
    if (!isShareableFileVersion(selected) || selected.storage_ref.kind !== 'cas')
      throw new RpcError('bad_request', 'This file version cannot be shared while it is awaiting a scan or flagged.', 409);
    const version_key = fileLibraryVersionKey(input.record_id, selected);
    // A detached note attachment can lose its retained alias. An older shared
    // copy also needs a saved library version so its link still finds the bytes.
    if (preserveNoteAttachment && input.version_id !== input.record_id) {
      const current = files.getLibraryFile(input.record_id);
      if (current && fileLibraryVersionKey(input.record_id, current) !== version_key)
        files.keepVersion({ ...selected, record_id: input.record_id });
    }
    return {
      record_id: input.record_id,
      version_key,
      blob_hash: selected.storage_ref.blob_hash,
      filename: selected.hot_fields.filename,
      version_saved_at: selected.hot_fields.library_version_at ?? selected.received_at,
    };
  };
  const setMembers = (id: string): SetMember[] => membersBySet.all(id) as SetMember[];
  const setSummary = (row: LinkGrant, members: SetMember[]): FileDownloadSetSummary => {
    const byMember = new Map<number, SetDownloadActivity[]>();
    for (const activity of setDownloadActivity.all(row.link_id) as SetDownloadActivity[]) {
      const history = byMember.get(activity.file_index) ?? [];
      history.push(activity);
      byMember.set(activity.file_index, history);
    }
    return {
      link_id: row.link_id,
      created_at: row.created_at,
      expires_at: row.expires_at,
      files: members.map(file => {
        const history = byMember.get(file.file_index) ?? [];
        const earlier = history.filter(activity => activity.version_key !== file.version_key)
          .map(activity => ({
            ...downloadActivity(activity), filename: activity.filename, version_saved_at: activity.version_saved_at,
          }));
        return {
          record_id: file.record_id, filename: file.filename, version_saved_at: file.version_saved_at,
          version_status: versionStatus(file, loadVersion(file)),
          member: { file_index: file.file_index, revision: file.revision, version_key: file.version_key },
          download_activity: downloadActivity(history.find(activity => activity.version_key === file.version_key)),
          ...(earlier.length ? { earlier_download_activity: earlier } : {}),
        };
      }),
    };
  };
  const fetchAuthorized = <Row extends LinkGrant>(lookup: Database.Statement, id: string, bearer: string): Row | undefined => {
    if (!LINK_ID.test(id) || !BEARER.test(bearer)) return undefined;
    const row = lookup.get(id) as Row | undefined;
    if (!isActive(row)) return undefined;
    const submitted_secret = 'recipient_sealed' in row && row.recipient_sealed !== null ? recipientBearer(bearer) : bearer;
    return verifyBearerSecret({ submitted_secret, stored_hmac: row.bearer_hmac, pepper: getPepper() }) ? row : undefined;
  };
  const recipientGrant = (id: string, bearer: string): (LinkRow & { recipient_sealed: string }) | undefined => {
    const row = fetchAuthorized<LinkRow>(byId, id, bearer);
    return row && row.recipient_sealed !== null && versionAvailable(row)
      ? { ...row, recipient_sealed: row.recipient_sealed } : undefined;
  };
  const shareUrl = (base: string, path: string, id: string, bearer: string): string =>
    `${base.replace(/\/+$/, '')}${path}/${id}?t=${bearer}`;
  const fileAuditDetail = (row: LinkRow): string => `File download link for ${row.record_id} version ${row.version_key}`;

  const create = db.transaction((input: FileDownloadLinkCreateRequest, pepper: Buffer, recipient?: ReceptionRecipient) => {
    const selection = [input.record_id, input.version_id, input.selection_revision, input.lifetime];
    const inputHash = recipient
      ? createHmac('sha256', pepper).update('reception:file-download-recipient-request:v1\0')
        .update(JSON.stringify([selection, recipient])).digest('hex')
      : createHash('sha256').update(JSON.stringify(selection)).digest('hex');
    const base = getShareBaseUrl();
    if (recipient && !secureShareBase(base))
      throw new RpcError('not_configured', 'Specific recipient links require an HTTPS Reception address.', 503);
    const existing = byRequest.get(input.request_id) as LinkRow | undefined;
    if (existing) {
      if (existing.input_hash !== inputHash || !isActive(existing) || !versionAvailable(existing))
        throw new RpcError('resource_changed', 'That download link request has changed or ended. Start a new link.', 409);
      const bearer = bearerFor(existing.link_id, pepper);
      const submitted_secret = recipient ? recipientBearer(bearer) : bearer;
      if (!verifyBearerSecret({ submitted_secret, stored_hmac: existing.bearer_hmac, pepper }))
        throw new RpcError('resource_changed', 'The previous link is unavailable. Start a new link.', 409);
      return { row: existing, bearer, base };
    }
    const pinned = pinVersion(input);
    const linkId = generateEndpointId();
    const bearer = bearerFor(linkId, pepper);
    const createdAt = now();
    const row: LinkRow = {
      link_id: linkId,
      ...pinned,
      input_hash: inputHash,
      bearer_hmac: computeBearerHmac(recipient ? recipientBearer(bearer) : bearer, pepper),
      created_at: createdAt,
      expires_at: createdAt + FILE_DOWNLOAD_LINK_LIFETIMES[input.lifetime],
      revoked_at: null,
      completed_count: 0,
      last_completed_at: null,
      recipient_sealed: recipient ? sealReceptionRecipient(linkId, recipient, pepper) : null,
      recipient_verified_at: null,
    };
    insert.run(row.link_id, input.request_id, row.input_hash, row.record_id, row.version_key, row.blob_hash,
      row.filename, row.version_saved_at, row.bearer_hmac, row.created_at, row.expires_at, row.recipient_sealed);
    return { row, bearer, base };
  }).immediate;

  const createSet = db.transaction((
    input: Pick<FileDownloadSetCreateRequest, 'request_id' | 'lifetime'>,
    pepper: Buffer, inputHash: string, payload: () => SetPayload,
  ) => {
    const existing = setByRequest.get(input.request_id) as LinkGrant | undefined;
    if (existing) {
      const members = setMembers(existing.link_id);
      const bearer = bearerFor(existing.link_id, pepper, 'set');
      if (existing.input_hash !== inputHash || !isActive(existing) || members.some(member => member.revision || !versionAvailable(member))
        || !verifyBearerSecret({ submitted_secret: bearer, stored_hmac: existing.bearer_hmac, pepper }))
        throw new RpcError('resource_changed', 'That download link request has changed or ended. Start a new link.', 409);
      return { row: existing, members, bearer, base: getShareBaseUrl() };
    }
    const { files, note } = payload();
    const members = files.map((file, index): SetMember => ({
      ...pinVersion(file, !!note), file_index: index, revision: '', revision_at: null,
    }));
    const base = getShareBaseUrl();
    const linkId = generateEndpointId();
    const bearer = bearerFor(linkId, pepper, 'set');
    const createdAt = now();
    const row: LinkGrant = {
      link_id: linkId,
      input_hash: inputHash,
      bearer_hmac: computeBearerHmac(bearer, pepper),
      created_at: createdAt,
      expires_at: createdAt + FILE_DOWNLOAD_LINK_LIFETIMES[input.lifetime],
      revoked_at: null,
    };
    insertSet.run(linkId, input.request_id, inputHash, row.bearer_hmac, createdAt, row.expires_at);
    if (note) insertNoteShare.run(linkId, note.note_id, note.note_created_at, note.title, note.body);
    for (const member of members)
      insertMember.run(linkId, member.file_index, member.record_id, member.version_key, member.blob_hash, member.filename, member.version_saved_at);
    return { row, members, bearer, base };
  }).immediate;

  const replaceSetVersion = db.transaction((input: FileDownloadSetReplaceVersionRequest, pepper: Buffer) => {
    const row = setById.get(input.link_id) as LinkGrant | undefined;
    if (!isActive(row) || byNoteShare.get(row.link_id) || !verifyBearerSecret({
      submitted_secret: bearerFor(row.link_id, pepper, 'set'), stored_hmac: row.bearer_hmac, pepper,
    })) throw new RpcError('not_found', 'This shared link is no longer available.', 404);
    const member = memberByIndex.get(input.link_id, input.file_index) as SetMember | undefined;
    if (!member || member.record_id !== input.record_id) {
      throw new RpcError('resource_changed', 'Review the current shared file before replacing its version.', 409);
    }
    // A reply can be lost after commit. The request deterministically names
    // this replacement without reusing a prior member's download target.
    const revision = createHash('sha256').update(JSON.stringify([
      'replace-shared-version', input.link_id, input.file_index, input.expected_revision, input.request_id,
      input.record_id, input.version_id, input.selection_revision,
    ])).digest('base64url').slice(0, 22);
    if (member.revision === revision && member.revision_at !== null) {
      return { row, revision, changedAt: member.revision_at, versionKey: member.version_key, link: setSummary(row, setMembers(row.link_id)) };
    }
    if (member.revision !== input.expected_revision) {
      throw new RpcError('resource_changed', 'The shared version changed. Reopen Active download links and review it again.', 409);
    }

    const pinned = pinVersion(input);
    if (pinned.version_key === member.version_key && pinned.blob_hash === member.blob_hash) {
      throw new RpcError('bad_request', 'Choose a different saved version of this file.', 400);
    }
    const changedAt = now();
    const result = replaceMember.run({ ...pinned, link_id: row.link_id, file_index: member.file_index,
      expected_revision: input.expected_revision, revision, revision_at: changedAt });
    if (result.changes !== 1) throw new RpcError('resource_changed', 'The shared version changed. Review it again.', 409);
    return { row, revision, changedAt, versionKey: pinned.version_key, link: setSummary(row, setMembers(row.link_id)) };
  }).immediate;

  const planNote = (input: NoteFilesAddress) => {
    if (!notes) throw new RpcError('not_configured', 'Note sharing is unavailable on this server.', 503);
    if (!validNoteAddress(input)) throw new RpcError('bad_request', 'Open a saved note to share it.', 400);
    const { note_id, note_created_at } = input;
    const current = notes.read(note_id);
    if (!current || current.created_at !== note_created_at || current.deleted_at != null
      || current.source_id !== RECUED_BUILTIN_SOURCE_ID('note') || current.connection_id !== undefined
      || current.sync_state !== 'live' || current.pending_write)
      throw new RpcError('not_found', 'This saved note is no longer available to share.', 404);

    const note: SharedNote = { note_id, note_created_at, title: current.title?.trim() || 'Untitled note', body: current.body };
    const candidates: Array<{ display: NoteShareReview['attachments'][number]; selection?: FileDownloadVersionSelection }> = [];
    const versions = new Map<string, Set<string>>();
    const files = getFiles();
    let before: NoteFilesListRequest['before'];
    do {
      const page = notes.listFiles({ note_id, note_created_at, before });
      for (const attachment of page.attachments) {
        const display = { link_id: attachment.link_id, filename: attachment.filename, available: false };
        if (attachment.file && files) {
          const selection = { record_id: files.rootId(attachment.file.record_id), version_id: attachment.file.record_id,
            selection_revision: attachment.file.selection_revision };
          try {
            const pinned = pinVersion(selection);
            const keys = versions.get(pinned.record_id) ?? new Set<string>();
            keys.add(pinned.version_key);
            versions.set(pinned.record_id, keys);
            candidates.push({ display: { ...display, filename: pinned.filename, version_saved_at: pinned.version_saved_at,
              available: true }, selection });
            continue;
          } catch (error) {
            if (!(error instanceof RpcError) || !['resource_changed', 'bad_request'].includes(error.code)) throw error;
          }
        }
        candidates.push({ display });
      }
      before = page.next_cursor;
    } while (before !== undefined);
    const revision = createHash('sha256').update(JSON.stringify([note, current.updated_at, candidates])).digest('hex');
    return { note, candidates, revision, versions, incomplete: candidates.some(item => !item.selection) };
  };
  type Plan = ReturnType<typeof planNote>;
  const compareFiles = (id: string, plan?: Plan): NoteShareComparison['files'] => setMembers(id).map(file => {
    const keys = plan?.versions.get(file.record_id);
    const library = getFiles()?.getLibraryFile(file.record_id);
    const version_status = versionStatus(file, loadVersion(file));
    return {
      filename: file.filename, version_saved_at: file.version_saved_at,
      version_status,
      ...(version_status === 'older' && library && { older_version: { record_id: file.record_id, version_key: file.version_key } }),
      attachment: keys?.has(file.version_key) ? 'same' : !plan || plan.incomplete ? 'unverified'
        : keys ? 'replaced' : 'detached',
      ...(library && { library_filename: library.hot_fields.filename,
        library_saved_at: library.hot_fields.library_version_at ?? library.received_at }),
    };
  });
  const reviewNote = db.transaction((input: NoteShareReviewRequest): NoteShareReview => {
    const plan = planNote(input);
    const { note, candidates, revision } = plan;
    const active_links = noteShareLinks.all({ note_id: note.note_id, note_created_at: note.note_created_at, now: now() });
    const result: NoteShareReview = { title: note.title, body: note.body, revision, can_compare: true,
      attachments: candidates.map(candidate => candidate.display), active_links };
    if (input.compare_link_id !== undefined) {
      // Match the exact note incarnation before reading a published body.
      const link = active_links.find(row => row.link_id === input.compare_link_id);
      if (!link) throw new RpcError('not_found', 'This copy has expired or been revoked. Refresh the list.', 404);
      result.comparison = { link, body: byNoteShare.get(link.link_id)!.body, files: compareFiles(link.link_id, plan) };
    }
    return result;
  }).deferred;

  const revokeAll = db.transaction((time: number): number =>
    revokeActive.run(time, time).changes + revokeActiveSets.run(time, time).changes).immediate;

  const createLink = async (input: FileDownloadLinkCreateRequest, recipient?: ReceptionRecipient): Promise<FileDownloadLinkCreated> => {
    if (!validVersion(input) || !validCreate(input))
      throw new RpcError('bad_request', 'Choose a file version and a link expiry.', 400);
    const { row, bearer, base } = create(input, getPepper(), recipient);
    await recordMutation('endpoint.created', row, row.created_at, fileAuditDetail(row));
    return { link: summary(row), share_url: shareUrl(base, RECEPTION_FILE_DOWNLOAD_PATH, row.link_id, bearer) };
  };

  return {
    noteSharingAvailable: !!notes,
    recipientLinksSupported: !!recipientMailer,
    reviewNote,
    async shareNote(input: NoteShareCreateRequest): Promise<NoteShareCreated> {
      if (!validNoteAddress(input) || !validCreate(input) || !validRevision(input.expected_revision)
        || !Array.isArray(input.attachment_ids) || input.attachment_ids.length > FILE_DOWNLOAD_SET_MAX_FILES
        || !Array.from(input.attachment_ids).every(id => typeof id === 'string' && id.length > 0 && id.length <= 512)
        || new Set(input.attachment_ids).size !== input.attachment_ids.length)
        throw new RpcError('bad_request', 'Review the note, its attachments, and the link expiry before sharing.', 400);
      const selected = [...input.attachment_ids].sort();
      const inputHash = createHash('sha256').update(JSON.stringify([
        'note-share', input.note_id, input.note_created_at, input.expected_revision, selected, input.lifetime,
      ])).digest('hex');
      const { row, bearer, base } = createSet(input, getPepper(), inputHash, () => {
        const plan = planNote(input);
        if (plan.revision !== input.expected_revision)
          throw new RpcError('resource_changed', 'The note or its files changed. Review the copy again.', 409);
        const files = plan.candidates.flatMap(({ display, selection }) =>
          selection && selected.includes(display.link_id) ? [selection] : []);
        if (files.length !== selected.length)
          throw new RpcError('bad_request', 'Choose files available in this note’s preview.', 400);
        return { files, note: plan.note };
      });
      const { title } = byNoteShare.get(row.link_id)!;
      await recordMutation('endpoint.created', row, row.created_at, 'Read-only note share link');
      return { link: { link_id: row.link_id, title, created_at: row.created_at, expires_at: row.expires_at },
        share_url: shareUrl(base, RECEPTION_FILE_DOWNLOAD_SET_PATH, row.link_id, bearer) };
    },
    async revokeNote(input: NoteShareRevokeRequest): Promise<{ revoked: true }> {
      if (!validNoteAddress(input) || typeof input.link_id !== 'string' || !LINK_ID.test(input.link_id))
        throw new RpcError('bad_request', 'Choose a shared copy to revoke.', 400);
      const row = markNoteRevoked.get({ now: now(), link_id: input.link_id, note_id: input.note_id,
        note_created_at: input.note_created_at }) as (LinkGrant & { revoked_at: number }) | undefined;
      if (!row) throw new RpcError('not_found', 'This shared copy is no longer available.', 404);
      await recordMutation('endpoint.revoked', row, row.revoked_at, 'Read-only note share link');
      return { revoked: true };
    },
    create: createLink,
    async createRecipient(input: FileDownloadRecipientLinkCreateRequest): Promise<FileDownloadLinkCreated> {
      const email = typeof input?.recipient_email === 'string' ? input.recipient_email.trim() : '';
      if (!isMailboxAddress(email) || typeof input.sender !== 'string' || input.sender.length > 128)
        throw new RpcError('bad_request', 'Enter one recipient email address and choose a sending mailbox.', 400);
      const sender_identity = recipientMailer?.senderIdentity(input.sender);
      if (!sender_identity)
        throw new RpcError('not_configured', 'Choose a connected mailbox that can send email.', 503);
      return createLink(input, { email: canonicalizeEmail(email), sender: input.sender, sender_identity });
    },
    async createSet(input: FileDownloadSetCreateRequest): Promise<FileDownloadSetCreated> {
      if (!input || !validCreate(input) || !Array.isArray(input.files)
        || input.files.length < 2 || input.files.length > FILE_DOWNLOAD_SET_MAX_FILES)
        throw new RpcError('bad_request', `Choose 2 to ${FILE_DOWNLOAD_SET_MAX_FILES} files and a link expiry.`, 400);
      if (!Array.from(input.files).every(validVersion) || new Set(input.files.map(file => file.record_id)).size !== input.files.length)
        throw new RpcError('bad_request', 'Choose a saved version of each file. Each file can appear once.', 400);
      const inputHash = createHash('sha256').update(JSON.stringify([
        input.files.map(file => [file.record_id, file.version_id, file.selection_revision]), input.lifetime,
      ])).digest('hex');
      const { row, members, bearer, base } = createSet(input, getPepper(), inputHash, () => ({ files: input.files }));
      await recordMutation('endpoint.created', row, row.created_at, `Download link for ${members.length} saved files`);
      return { link: setSummary(row, members), share_url: shareUrl(base, RECEPTION_FILE_DOWNLOAD_SET_PATH, row.link_id, bearer) };
    },
    async replaceSetVersion(input: FileDownloadSetReplaceVersionRequest): Promise<FileDownloadSetSummary> {
      if (!validVersion(input) || typeof input.link_id !== 'string' || !LINK_ID.test(input.link_id)
        || !Number.isInteger(input.file_index) || input.file_index < 0 || input.file_index >= FILE_DOWNLOAD_SET_MAX_FILES
        || typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)
        || typeof input.expected_revision !== 'string' || (input.expected_revision !== '' && !LINK_ID.test(input.expected_revision))) {
        throw new RpcError('bad_request', 'Choose a shared file and the saved version to publish.', 400);
      }
      const { row, link, revision, changedAt, versionKey } = replaceSetVersion(input, getPepper());
      await recordMutation('endpoint.file_version_replaced', row, changedAt, `Shared file ${input.record_id} replaced with version ${versionKey}`, revision);
      return link;
    },
    list(recordId: string): FileDownloadLinkSummary[] {
      if (!isFileId(recordId)) throw new RpcError('bad_request', 'Choose a saved file.', 400);
      getPepper();
      return (activeForFile.all(recordId, now()) as LinkRow[]).filter(row => loadVersion(row) !== undefined)
        .map(row => ({ ...summary(row), download_activity: downloadActivity(row) }));
    },
    listActive: db.transaction((input: FileDownloadLinkListActiveRequest): FileDownloadLinkListActiveResult => {
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new RpcError('bad_request', 'Choose a page of download links.', 400);
      const { cursor, limit = 50, include_sets, include_notes } = input;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100
        || (include_sets !== undefined && include_sets !== true)
        || (include_notes !== undefined && include_notes !== true)
        || (cursor !== undefined && (!cursor || !Number.isSafeInteger(cursor.expires_at) || cursor.expires_at < 1
          || typeof cursor.link_id !== 'string' || !LINK_ID.test(cursor.link_id))))
        throw new RpcError('bad_request', 'Choose a page of download links.', 400);
      getPepper();
      const files = getFiles();
      if (!files?.configured()) throw new RpcError('not_configured', 'Saved file versions are unavailable.', 503);
      const timestamp = now();
      const rows = activeInLibrary.all({
        now: timestamp, expires_at: cursor?.expires_at ?? timestamp, link_id: cursor?.link_id ?? '', limit: limit + 1,
        include_sets: include_sets === true ? 1 : 0,
        include_notes: include_notes === true && notes ? 1 : 0,
      }) as ListEntry[];
      const links: ActiveFileDownloadLink[] = [];
      const sets: FileDownloadSetSummary[] = [];
      const copies: ActiveNoteShare[] = [];
      const plans = new Map<string, Plan | undefined>();
      const page = rows.slice(0, limit);
      for (const entry of page) {
        if (entry.kind === 'note') {
          const saved = ownerNoteShare.get(entry.link_id)!;
          const { note_id, note_created_at, title, created_at } = saved;
          const identity = JSON.stringify([note_id, note_created_at]);
          if (!plans.has(identity)) {
            try { plans.set(identity, planNote({ note_id, note_created_at })); }
            catch (cause) {
              if (!(cause instanceof RpcError) || cause.code !== 'not_found') throw cause;
              plans.set(identity, undefined);
            }
          }
          const plan = plans.get(identity);
          const members = compareFiles(entry.link_id, plan);
          copies.push({ note_id, note_created_at, title, created_at, link_id: entry.link_id, expires_at: entry.expires_at,
            text_status: !plan ? 'unavailable' : plan.note.title === title && plan.note.body === saved.body ? 'same' : 'changed',
            file_count: members.length,
            files_to_review: members.filter(file => file.attachment !== 'same' || file.version_status !== 'current').length });
          continue;
        }
        if (entry.kind === 'set') {
          const grant = setById.get(entry.link_id) as LinkGrant;
          sets.push(setSummary(grant, setMembers(grant.link_id)));
          continue;
        }
        const row = byId.get(entry.link_id) as LinkRow;
        const file = files.getLibraryFile(row.record_id);
        const version_status = versionStatus(row, loadVersion(row));
        links.push({
          ...summary(row),
          record_id: row.record_id,
          current_filename: file?.hot_fields.filename ?? null,
          version_status, ...(version_status === 'older' && { version_key: row.version_key }),
          download_activity: downloadActivity(row),
        });
      }
      const last = page.at(-1);
      const next_cursor = rows.length > limit && last ? { expires_at: last.expires_at, link_id: last.link_id } : undefined;
      return { links, ...(sets.length && { sets }), ...(include_notes && notes && { notes: copies }), ...(next_cursor && { next_cursor }) };
    }).deferred,
    async revoke(input: FileDownloadLinkRevokeRequest): Promise<{ revoked: true }> {
      if (!input || !isFileId(input.record_id) || typeof input.link_id !== 'string' || !LINK_ID.test(input.link_id))
        throw new RpcError('bad_request', 'Choose a download link.', 400);
      const row = markRevoked.get(now(), input.link_id, input.record_id) as (LinkRow & { revoked_at: number }) | undefined;
      if (!row)
        throw new RpcError('not_found', 'This download link could not be found.', 404);
      await recordMutation('endpoint.revoked', row, row.revoked_at, fileAuditDetail(row));
      return { revoked: true };
    },
    async revokeSet(input: { link_id: string }): Promise<{ revoked: true }> {
      if (!input || typeof input.link_id !== 'string' || !LINK_ID.test(input.link_id))
        throw new RpcError('bad_request', 'Choose a download link.', 400);
      const row = markSetRevoked.get(now(), input.link_id) as (LinkGrant & { revoked_at: number }) | undefined;
      if (!row) throw new RpcError('not_found', 'This download link could not be found.', 404);
      await recordMutation('endpoint.revoked', row, row.revoked_at, 'Download link for a set of saved files');
      return { revoked: true };
    },
    revokeAll(): number {
      return revokeAll(now());
    },
    authorize(id: string, bearer: string, browser?: string): LinkRow | undefined {
      const row = fetchAuthorized<LinkRow>(byId, id, bearer);
      return row && (row.recipient_sealed === null || recipientAccess.authorized(id, browser)) ? row : undefined;
    },
    recipientState(id: string, bearer: string, browser: string): { waiting: boolean } | undefined {
      return recipientGrant(id, bearer) ? { waiting: recipientAccess.waiting(id, browser) } : undefined;
    },
    async requestRecipientCode(id: string, bearer: string, browser: string, isPaused: () => boolean) {
      const grant = recipientGrant(id, bearer);
      if (!grant || !recipientMailer || isPaused()) return undefined;
      const recipient = openReceptionRecipient(id, grant.recipient_sealed, getPepper());
      if (recipientMailer.senderIdentity(recipient.sender) !== recipient.sender_identity) return undefined;
      const issued = recipientAccess.issue(grant, browser);
      if (!issued || 'retryAfter' in issued) return issued;
      try {
        await recipientMailer.sendCode(recipient, issued.code, () => {
          if (isPaused() || !recipientGrant(id, bearer) || !recipientAccess.canDispatch(id, browser, issued.code)
            || recipientMailer.senderIdentity(recipient.sender) !== recipient.sender_identity)
            throw new RpcError('resource_changed', 'This download code is no longer available.', 409);
        });
        return { deliveryConfirmed: true };
      } catch {
        // A provider may deliver before reporting an error. Keep the reserved
        // code usable for the browser that requested it until it expires.
        return { deliveryConfirmed: false };
      }
    },
    verifyRecipientCode(id: string, bearer: string, browser: string, code: string) {
      const grant = recipientGrant(id, bearer);
      return grant ? recipientAccess.verify(grant, browser, code) : undefined;
    },
    authorizeSet(id: string, bearer: string): boolean {
      return !!fetchAuthorized(setById, id, bearer);
    },
    sharedNote: (id: string) => byNoteShare.get(id),
    setMembers,
    setMember: (id: string, index: number) => memberByIndex.get(id, index) as SetMember | undefined,
    recordCompletedDownload(id: string, file: LinkRow | SetMember): void {
      const at = now();
      if ('file_index' in file) {
        // The response holds the member snapshot it streamed. A replacement can
        // change the member's current version while those bytes are in flight.
        recordSetDownload.run({ link_id: id, file_index: file.file_index, version_key: file.version_key,
          filename: file.filename, version_saved_at: file.version_saved_at, at });
      } else {
        completeSingle.run({ link_id: id, version_key: file.version_key, at });
      }
    },
    versionAvailable,
    async prepare(row: PinnedFile): Promise<{ file: StagedPlaintext; dispose(): Promise<void> } | null> {
      const files = getFiles();
      const file = files ? await stageLibraryDownload(db, blobs, files, row) : null;
      return file ? { file, dispose: () => file.dispose() } : null;
    },
  };
};

export type FileDownloadLinks = ReturnType<typeof createFileDownloadLinks>;
