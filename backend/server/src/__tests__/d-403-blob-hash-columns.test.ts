/** D-403, 2026-11-28 (the owner: "do these", the storage tables left until after the release) — every table
 *  column that may hold a blob's hash is accounted for.
 *
 *  The space-pressure sweep keeps a blob only if a keep-set reader reads its hash (`collection-blob-refs.ts`,
 *  the cache's, the shared store's, the annotations'), and a backup carries only those. A table that keeps
 *  the only pointer to some bytes under a name no reader knows loses them to the next sweep and leaves them
 *  out of every backup, silently. The inventory of 2026-11-28 found none: each of these is read by a reader,
 *  or is not a pointer to stored bytes. This keeps it so — a new column with a hash-like name fails here
 *  until someone says which. (A pointer under another column name, or inside JSON, is beyond a scan of
 *  table definitions: the inventory traced every caller of the blob store's writes for those.) */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripSourceComments } from './helpers/source-guards.js';
import { collectionTableName } from '../collections/table.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const ROOTS = ['backend/server/src', 'packages'];
const HASH_COLUMN = /(^|_)blob_hash$|^content_hash$|^storage_path$|(^|_)blob_ref$/u;

const READ_BY_COLLECTIONS = 'kept: a `collection_*` table with a `blob_hash` column, which `listCollectionReferencedBlobHashes` reads';
const NOT_A_POINTER = 'not a pointer to stored bytes';

/** `<file> <table> <column>` → why a sweep or a backup is right about it. */
const ACCOUNTED: Record<string, string> = {
  'backend/server/src/collections/table.ts ${tableName} blob_hash': READ_BY_COLLECTIONS,
  'backend/server/src/collections/calendar/calendar-table.ts ${tableName} blob_hash': READ_BY_COLLECTIONS,
  'backend/server/src/preapproval-mail.ts collection_preapproval_blobs blob_hash': `${READ_BY_COLLECTIONS} (a reviewed send's file)`,
  'backend/server/src/storage/file-attachment-lifecycle.ts collection_file_attachment_versions blob_hash': `${READ_BY_COLLECTIONS} (a file's versions)`,
  'backend/server/src/storage/file-attachment-lifecycle.ts collection_file_attachment_versions content_hash':
    `${NOT_A_POINTER}: the version's identity; its bytes, where kept, are its blob_hash`,
  'backend/server/src/storage/file-attachment-lifecycle.ts collection_file_attachment_leases blob_hash': `${READ_BY_COLLECTIONS} (a lease while a file is read or imported)`,
  'backend/server/src/collections/file/inbound-file-collection.ts ${SCAN_FLAGS_TABLE} content_hash':
    `${NOT_A_POINTER}: which scans flagged a file with these bytes; the file's own record keeps them`,
  'backend/server/src/storage/reception-store.ts reception_drop_blob_metadata content_hash':
    'kept: `listCollectionReferencedBlobHashes` reads a drop while its record is the only way to its file',
  'backend/server/src/storage/reception-store.ts reception_drop_blob_metadata storage_path':
    'kept: `listCollectionReferencedBlobHashes` reads a drop while its record is the only way to its file',
  'backend/server/src/storage/reception-store.ts reception_file_download_link blob_hash':
    'kept: the link resolves through a library version that holds the bytes and leases that version during the download',
  'backend/server/src/storage/reception-store.ts reception_file_download_set_member blob_hash':
    'kept: the member resolves through a library version that holds the bytes and leases that version during the download',
  'backend/server/src/storage/sqlite-cache-store.ts cache_entries blob_hash': 'kept: the cache\'s own reader, `listReferencedBlobHashes`',
  'backend/server/src/storage/shared-store.ts ${TABLE} blob_hash': 'kept: `listSharedReferencedBlobHashes`, in the blobs root',
  'backend/server/src/storage/annotation-store.ts ${ANNOTATION_TABLE} blob_hash': 'kept: `listAnnotationReferencedBlobHashes`, in the blobs root',
  'backend/server/src/storage/engagement-store.ts ${ENGAGEMENTS_TABLE} mirror_blob_hash': `${NOT_A_POINTER}: a slot every writer leaves empty`,
  'backend/server/src/storage/enrichment-store.ts ${ENRICHMENT_TABLE} mirror_blob_hash': `${NOT_A_POINTER}: a slot every writer leaves empty`,
  'backend/server/src/storage/document-search-index.ts document_search_entries content_hash':
    `${NOT_A_POINTER}: the text read from a file, keyed by its content; the text is in the row`,
  'backend/server/src/storage/mail-drafts.ts mail_drafts content_hash': `${NOT_A_POINTER}: the hash of the draft's own sealed content, kept in the row`,
  'backend/server/src/storage/preapproval-lifecycle.ts preapproval_resource_identity content_hash': `${NOT_A_POINTER}: the hash of a schedule's or trigger's settings`,
  'backend/server/src/storage/preapproval-repository.ts preapproval_dependencies content_hash': `${NOT_A_POINTER}: the hash of what a reviewed run depends on`,
  'backend/server/src/upload/webclient-upload-service.ts file_version_upload_receipts content_hash':
    `${NOT_A_POINTER}: a finished upload's receipt; the version it made holds the bytes`,
};

const sourceFiles = (): string[] => ROOTS.flatMap((root) => (readdirSync(join(repo, root), { recursive: true }) as string[])
  .map((path) => join(root, path))
  .filter((path) => path.endsWith('.ts') && !path.endsWith('.d.ts') && !path.endsWith('.test.ts')
    && !/(^|\/)(__tests__|node_modules|dist)\//u.test(path)));

/** Each `CREATE TABLE` in one file's source and its columns whose names may hold a blob's hash. */
const hashColumnsIn = (file: string, source: string): string[] => {
  const src = stripSourceComments(source);
  const found: string[] = [];
  const create = /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"]?[\w${}.]+[`"]?)\s*\(/giu;
  for (let match = create.exec(src); match; match = create.exec(src)) {
    let depth = 1;
    let at = create.lastIndex;
    while (at < src.length && depth > 0) { if (src[at] === '(') depth += 1; else if (src[at] === ')') depth -= 1; at += 1; }
    const columns: string[] = [];
    let level = 0;
    let current = '';
    // An SQL comment between two columns would otherwise hide the second.
    for (const ch of src.slice(create.lastIndex, at - 1).replace(/--[^\n]*/gu, '')) {
      if (ch === '(') level += 1;
      if (ch === ')') level -= 1;
      if (ch === ',' && level === 0) { columns.push(current); current = ''; } else current += ch;
    }
    columns.push(current);
    for (const column of columns) {
      const name = column.trim().split(/\s+/u)[0]?.replace(/[`"]/gu, '');
      if (name && HASH_COLUMN.test(name)) found.push(`${file} ${match[1]!.replace(/[`"]/gu, '')} ${name}`);
    }
  }
  return found;
};
const hashColumns = (): string[] =>
  [...new Set(sourceFiles().flatMap((file) => hashColumnsIn(file, readFileSync(join(repo, file), 'utf8'))))].sort();

describe('every column that may hold a blob\'s hash', () => {
  it('⛔ is read by a keep-set reader, or is not a pointer to stored bytes', () => {
    const found = hashColumns();
    const unaccounted = found.filter((key) => !(key in ACCOUNTED));
    expect(unaccounted, 'A new column may hold a blob\'s hash. If it points at bytes in a swept root (cache_blobs, blobs), a '
      + 'keep-set reader must read it: name the table `collection_*` with a `blob_hash` column, or add it to '
      + '`listCollectionReferencedBlobHashes`. Otherwise the space-pressure sweep deletes the bytes and every backup leaves them '
      + 'out. Then say which, here.').toEqual([]);
    // And nothing listed here has gone: a stale entry would let its name come back unasked.
    expect(Object.keys(ACCOUNTED).filter((key) => !found.includes(key))).toEqual([]);
  });

  it('the collection tables made under a variable name are `collection_*`, as the reader reads them', () => {
    expect(collectionTableName('mail', 'work')).toMatch(/^collection_/u);
    expect(collectionTableName('file', 'received')).toMatch(/^collection_/u);
    const calendar = readFileSync(join(repo, 'backend/server/src/collections/calendar/calendar-table.ts'), 'utf8');
    expect(calendar).toMatch(/const tableName = assertIdent\(`collection_calendar_\$\{hash\}`\)/u);
  });

  it('the scan sees a table nobody told it about, and only the columns that may hold a hash', () => {
    const added = "db.exec(`\n  CREATE TABLE IF NOT EXISTS link_files (\n    id TEXT PRIMARY KEY, -- blob_hash TEXT in a comment\n"
      + "    blob_hash TEXT NOT NULL, size INTEGER, CHECK (size > 0)\n  );\n  CREATE TABLE IF NOT EXISTS ${LINKS} (ref TEXT, content_hash TEXT)`);";
    expect(hashColumnsIn('new-feature.ts', added)).toEqual(['new-feature.ts link_files blob_hash', 'new-feature.ts ${LINKS} content_hash']);
  });
});
