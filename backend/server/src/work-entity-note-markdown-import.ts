import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { GFM, parser } from '@lezer/markdown';
import { NOTE_MARKDOWN_IMPORT_LIMITS as limits, NOTE_TITLE_MAX, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Note, type NoteMarkdownImportApplyRequest, type NoteMarkdownImportAttachment, type NoteMarkdownImportAttachmentPlan,
  type NoteMarkdownImportItem, type NoteMarkdownImportPreview,
  type NoteMarkdownImportPreviewRequest, type NoteMarkdownImportRelinkRequest,
  type NoteMarkdownImportRequest, type NoteMarkdownImportResult } from '@recued/contracts';
import { noteEditRevision } from './note-edit-revision.js';
import { inboundFileRecordId, isInboundFileRecordId, markdownImportFileSourceId } from './collections/file/inbound-file-collection.js';
import { noteHasLocalHistory } from './storage/note-version-store.js';
import type { NoteWriteInput, WorkEntityStore } from './storage/work-entity-store.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';

const sourceId = RECUED_BUILTIN_SOURCE_ID('note');
const markdown = parser.configure(GFM);
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const validPart = (value: string): boolean => Boolean(value.trim()) && value !== '.' && value !== '..' && !/[\u0000-\u001f\u007f/\\]/u.test(value);
const isMarkdown = (path: string) => /\.md$/iu.test(path);
const validPath = (path: unknown): path is string =>
  typeof path === 'string' && path.length <= limits.path_length && path.split('/').every(validPart);
const validDigest = (digest: unknown): digest is string => typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest);
const noteIdForPath = (folder: string, path: string, collision = 0): string =>
  `note-import-${hash(JSON.stringify(collision ? [folder, path, collision] : [folder, path]))}`;
const badRequest = (message: string): never => { throw new RpcError('bad_request', message, 400); };

const readFiles = (input: NoteMarkdownImportRequest) => {
  if (typeof input?.folder !== 'string' || input.folder.length > limits.path_length || !validPart(input.folder)
    || !Array.isArray(input.files) || !input.files.length || input.files.length > limits.files) {
    return badRequest(`Choose a folder with up to ${limits.files} Markdown files.`);
  }
  const folder = input.folder.normalize('NFC');
  const seen = new Set<string>();
  let bytes = 0;
  const files = input.files.map(file => {
    if (typeof file?.path !== 'string' || file.path.length > limits.path_length || !isMarkdown(file.path)
      || !file.path.split('/').every(validPart) || typeof file.body !== 'string' || file.body.includes('\0')) {
      return badRequest('Choose Markdown text files with valid paths inside the selected folder.');
    }
    const size = Buffer.byteLength(file.body, 'utf8');
    bytes += size;
    if (size > limits.file_bytes || bytes > limits.total_bytes) return badRequest('Choose up to 512 KB of Markdown, with up to 256 KB per file.');
    const path = file.path.normalize('NFC');
    if (seen.has(path)) return badRequest('The selection contains two files with the same Markdown path.');
    seen.add(path);
    return { body: file.body, path, digest: hash(file.body), id: noteIdForPath(folder, path) };
  }).sort((a, b) => a.path.localeCompare(b.path));
  const attachments = new Map<string, NoteMarkdownImportAttachment>();
  const received = input.attachments === undefined ? [] : input.attachments;
  if (!Array.isArray(received)) return badRequest('Review the files linked inside the selected folder.');
  let attachmentBytes = 0;
  for (const file of received) {
    if (!validPath(file?.path) || isMarkdown(file.path) || !validDigest(file.content_hash)
      || !Number.isSafeInteger(file.size) || file.size <= 0) return badRequest('Review the files linked inside the selected folder.');
    const path = file.path.normalize('NFC');
    if (attachments.has(path)) return badRequest('The selection contains two files with the same attachment path.');
    attachmentBytes += Buffer.byteLength(path, 'utf8') + 128;
    if (attachmentBytes > limits.total_bytes) return badRequest('Choose a smaller folder of linked files to review.');
    attachments.set(path, { path, content_hash: file.content_hash, size: file.size });
  }
  return { folder, files, attachments };
};

type ReadStore = Pick<WorkEntityStore, 'getSource' | 'readNote' | 'listMarkdownImportOrigins'>;
type ImportDeps = Pick<WorkEntityCrudRpcDeps, 'store' | 'dispatchers' | 'now' | 'noteFiles'>;
type ImportFiles = NonNullable<ImportDeps['noteFiles']>;
type Files = ReturnType<typeof readFiles>;
type AttachedFile = NoteMarkdownImportAttachment & { version_id: string };
type Origin = { folder: string; path: string; digest: string; attachments?: AttachedFile[] };
type FileChoice = NoteMarkdownImportAttachment & { id: string };
type UpdateCandidate = { prior: Note; body: string; origin: Origin };
const updateToken = ({ prior, body, origin }: UpdateCandidate): string =>
  hash(JSON.stringify([noteEditRevision(prior), origin.digest, hash(body)]));
const changedReview = () => new RpcError('resource_changed', 'The import changed. Review the folder again before saving.', 409);

const originOf = (note: Note | null): Origin | undefined => {
  if (note?.source_id !== sourceId || !note.id.startsWith('note-import-')) return undefined;
  const saved = note.source_extension_blob?.markdown_import;
  if (!saved || typeof saved !== 'object' || !('folder' in saved) || typeof saved.folder !== 'string'
    || !('path' in saved) || typeof saved.path !== 'string' || !('digest' in saved) || typeof saved.digest !== 'string') return undefined;
  const attachments = 'attachments' in saved && Array.isArray(saved.attachments)
    ? saved.attachments.filter((file): file is AttachedFile => validPath(file?.path)
      && validDigest(file.content_hash) && Number.isSafeInteger(file.size) && isInboundFileRecordId(file.version_id))
    : [];
  return { folder: saved.folder, path: saved.path, digest: saved.digest, ...(attachments.length ? { attachments } : {}) };
};

const sourceMatch = (note: Note, origin: Origin): 'imported' | 'changed' | 'unavailable' => {
  const saved = originOf(note);
  if (!noteHasLocalHistory(note) || saved?.folder !== origin.folder || saved.path !== origin.path) return 'unavailable';
  return saved.digest === origin.digest ? 'imported' : 'changed';
};

// A relinked note can still use the ID originally derived from its old path.
// A later file at that old path gets its own deterministic ID.
const readPathNote = (store: ReadStore, folder: string, file: Files['files'][number]) => {
  let id = file.id;
  for (let collision = 1; ; collision++) {
    const current = store.readNote(id);
    const saved = originOf(current);
    if (saved?.folder !== folder || saved.path === file.path) return { id, current };
    id = noteIdForPath(folder, file.path, collision);
  }
};

const relativeMarkdownLink = (raw: string): { path: string; exactFile: boolean } | null => {
  const href = (raw.startsWith('<') ? raw.slice(1, -1) : raw).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/gu, '$1');
  if (/^(?:[a-z][a-z0-9+.\-]*:|[/#?])/iu.test(href)) return null;
  const path = href.split(/[?#]/u, 1)[0]!;
  try {
    const decoded = decodeURIComponent(path);
    return { path: decoded.normalize('NFC'), exactFile: path.length === href.length && !/^[\\/]/u.test(decoded) };
  } catch { return { path, exactFile: false }; }
};

const localLinks = (file: Files['files'][number]) => {
  const links: Array<{ from: number; to: number; imageStart?: number; raw: string; path?: string; markdown: boolean }> = [];
  markdown.parse(file.body).iterate({ enter(node) {
    const image = node.name === 'Image';
    if (!image && node.name !== 'Link' && node.name !== 'LinkReference') return;
    const url = node.node.getChild('URL');
    if (!url) return;
    const raw = file.body.slice(url.from, url.to);
    const ref = relativeMarkdownLink(raw);
    if (!ref) return;
    if (image && isMarkdown(ref.path)) return false;
    const path = posix.normalize(posix.join(posix.dirname(file.path), ref.path));
    links.push({ from: url.from, to: url.to, raw, ...(image ? { imageStart: node.from } : {}),
      ...(ref.exactFile && validPath(path) ? { path } : {}), markdown: isMarkdown(ref.path) });
    return false;
  } });
  return links;
};

/** Edit parsed destinations, turning linked images into links to the saved file. */
const linkNotes = (file: Files['files'][number], links: ReturnType<typeof localLinks>, targets: ReadonlyMap<string, string>,
  choices: ReadonlyMap<string, FileChoice>, versions?: ReadonlyMap<string, string>) => {
  const edits: Array<{ from: number; to: number; text: string }> = [];
  const unresolved = new Set<string>();
  const attachmentPaths = new Set<string>();
  let linked_count = 0;
  let unresolvedCount = 0;
  for (const { from, to, raw, path, markdown: isNote, imageStart } of links) {
    if (path && isNote && imageStart === undefined) {
      const id = targets.get(path);
      if (id) {
        edits.push({ from, to, text: `#data/note/${encodeURIComponent(id)}` });
        linked_count++;
        continue;
      }
    }
    if (path && !isNote && choices.has(path)) {
      attachmentPaths.add(path);
      const version = versions?.get(path);
      if (version) {
        if (imageStart !== undefined) edits.push({ from: imageStart, to: imageStart + 1, text: '' });
        edits.push({ from, to, text: `#data/files/record/received/${encodeURIComponent(version)}` });
      }
      continue;
    }
    unresolvedCount++;
    if (unresolved.size < 8) unresolved.add(raw.length > 240 ? `${raw.slice(0, 240)}…` : raw);
  }
  const parts: string[] = [];
  let start = 0;
  for (const { from, to, text } of edits) {
    parts.push(file.body.slice(start, from), text);
    start = to;
  }
  parts.push(file.body.slice(start));
  return { body: parts.join(''), linked_count, unresolved_count: unresolvedCount, unresolved_links: [...unresolved],
    ...(attachmentPaths.size ? { attachment_paths: [...attachmentPaths] } : {}) };
};

const planImport = (store: ReadStore, { folder, files, attachments }: Files, noteFiles?: ImportFiles) => {
  const source = store.getSource(sourceId);
  if (source?.source_kind !== 'builtin' || source.top_tier_kind !== 'note' || !source.write_capable || source.sync_posture === 'read_through') {
    throw new RpcError('forbidden', 'Notes on this server are unavailable for import.', 403);
  }
  const bindings = store.listMarkdownImportOrigins(folder);
  const byPath = new Map<string, typeof bindings>();
  const missingByDigest = new Map<string, typeof bindings>();
  const incomingPaths = new Set(files.map(file => file.path));
  const digestCounts = new Map<string, number>();
  const scan = new Map(files.map(file => [file.path, localLinks(file)]));
  const filePaths = [...new Set([...scan.values()].flatMap(links => links.flatMap(link => !link.markdown && link.path ? [link.path] : [])))].sort();
  if (attachments.size && !noteFiles) throw new RpcError('not_configured', 'Linked file imports are unavailable on this server.', 503);
  const localFiles = new Map<string, FileChoice>();
  const filePlans: NoteMarkdownImportAttachmentPlan[] = [];
  if (noteFiles) for (const path of filePaths) {
    const file = attachments.get(path);
    if (!file) continue;
    const upload = { key: hash(JSON.stringify([folder, path])), content_hash: file.content_hash };
    const id = inboundFileRecordId('webclient_upload', markdownImportFileSourceId(upload.key, upload.content_hash));
    localFiles.set(path, { ...file, id });
    filePlans.push({ ...file, upload, saved: !!noteFiles.findImportCopy(id, file.content_hash, file.size) });
  }
  for (const file of files) digestCounts.set(file.digest, (digestCounts.get(file.digest) ?? 0) + 1);
  for (const binding of bindings) {
    const pathOwners = byPath.get(binding.path) ?? [];
    pathOwners.push(binding);
    byPath.set(binding.path, pathOwners);
    if (!incomingPaths.has(binding.path)) {
      const missing = missingByDigest.get(binding.digest) ?? [];
      missing.push(binding);
      missingByDigest.set(binding.digest, missing);
    }
  }

  const rows = files.map(file => {
    const owners = byPath.get(file.path);
    const { id, current } = owners
      ? { id: owners[0]!.id, current: owners.length === 1 ? store.readNote(owners[0]!.id) : null }
      : readPathNote(store, folder, file);
    const origin = { folder, path: file.path, digest: file.digest };
    let state: NoteMarkdownImportItem['state'] = current ? sourceMatch(current, origin)
      : owners ? 'unavailable' : file.body.trim() ? 'new' : 'empty';
    const links = scan.get(file.path)!;
    const previous = new Map(originOf(current)?.attachments?.map(attachment => [attachment.path, attachment]));
    const choices = new Map<string, FileChoice>();
    for (const { path, markdown: isNote } of links) {
      if (!path || isNote || choices.has(path)) continue;
      const incoming = localFiles.get(path);
      const saved = previous.get(path);
      if (incoming) {
        if (state === 'imported' && (incoming.content_hash !== saved?.content_hash
          || !noteFiles?.findImportCopy(saved.version_id, saved.content_hash, saved.size))) state = 'changed';
        choices.set(path, incoming);
      } else if (saved && noteFiles?.findImportCopy(saved.version_id, saved.content_hash, saved.size)) {
        choices.set(path, { path, content_hash: saved.content_hash, size: saved.size, id: saved.version_id });
      }
    }
    const matches = state === 'new' && digestCounts.get(file.digest) === 1 ? missingByDigest.get(file.digest) : undefined;
    const match = matches?.length === 1 && byPath.get(matches[0]!.path)?.length === 1 ? matches[0] : undefined;
    const existing = match ? store.readNote(match.id) : null;
    const relink = existing && match && noteHasLocalHistory(existing) ? { note: existing, from_path: match.path } : undefined;
    const filenameTitle = posix.basename(file.path).slice(0, -3).trim().slice(0, NOTE_TITLE_MAX) || 'Untitled note';
    const title = state === 'imported' || state === 'changed' ? current?.title || filenameTitle : filenameTitle;
    return { id, file, current, state, origin, title, relink, links, choices };
  });
  const targets = new Map(rows.filter(({ state }) => state === 'new' || state === 'imported' || state === 'changed')
    .map(({ file, id }) => [file.path, id]));
  const inputs: Array<NoteWriteInput & { id: string }> = [];
  const candidates = new Map<string, UpdateCandidate>();
  const notes = rows.map(({ id, file, current, state, origin, title, relink, links: local, choices }): NoteMarkdownImportItem => {
    const item = { path: file.path, title, state, ...(current && targets.has(file.path) ? { note_id: current.id } : {}) };
    if (state === 'new') {
      const { body, ...links } = linkNotes(file, local, targets, choices);
      inputs.push({ id, source_id: sourceId, title, body, source_extension_blob: { markdown_import: origin } });
      return {
        ...item, excerpt: file.body.slice(0, 240), ...links,
        ...(relink ? { relink: { note_id: relink.note.id, title: relink.note.title || 'Untitled note', from_path: relink.from_path } } : {}),
      };
    }
    if (state === 'changed' && current && file.body.trim()) {
      const { body, ...links } = linkNotes(file, local, targets, choices);
      candidates.set(file.path, { prior: current, body, origin });
      return { ...item, can_update: true, ...links };
    }
    return { ...item, linked_count: 0, unresolved_count: 0, unresolved_links: [] };
  });
  const revision = hash(JSON.stringify([
    folder, notes, rows.map(row => [
      row.id, row.file.digest, row.current?.created_at, row.relink ? noteEditRevision(row.relink.note) : undefined,
    ]), inputs.map(row => hash(row.body)), filePlans.map(({ path, content_hash, size }) => [path, content_hash, size]),
  ]));
  return { preview: { folder, notes, revision, ...(noteFiles ? { attachment_paths: filePaths, attachments: filePlans } : {}) }, inputs, candidates, targets, rows };
};

export const previewNoteMarkdownImport = (store: WorkEntityStore, input: NoteMarkdownImportPreviewRequest, noteFiles?: ImportFiles): NoteMarkdownImportPreview => {
  const files = readFiles(input);
  const path = input.compare_path;
  if (path !== undefined && (typeof path !== 'string' || path.length > limits.path_length)) return badRequest('Choose a changed Markdown file to compare.');
  return store.readSnapshot(() => {
    const { preview, candidates } = planImport(store, files, noteFiles);
    const candidate = path === undefined ? undefined : candidates.get(path.normalize('NFC'));
    if (!candidate) return preview;
    return { ...preview, comparison: {
      path: candidate.origin.path,
      saved_markdown: candidate.prior.body,
      incoming_markdown: candidate.body,
      review_token: updateToken(candidate),
    } };
  });
};

const readUpdates = (updates: NoteMarkdownImportApplyRequest['updates']): ReadonlyMap<string, string> => {
  const selected = new Map<string, string>();
  if (updates === undefined) return selected;
  if (!Array.isArray(updates) || updates.length > limits.files) return badRequest('Choose which reviewed notes to update.');
  for (const update of updates) {
    if (typeof update?.path !== 'string' || update.path.length > limits.path_length
      || typeof update.review_token !== 'string' || !/^[a-f0-9]{64}$/u.test(update.review_token)) {
      return badRequest('Review each changed file before selecting its update.');
    }
    const path = update.path.normalize('NFC');
    if (selected.has(path)) return badRequest('Select each note update once.');
    selected.set(path, update.review_token);
  }
  return selected;
};

export const applyNoteMarkdownImport = (deps: ImportDeps,
  input: NoteMarkdownImportApplyRequest): NoteMarkdownImportResult => {
  if (typeof input?.revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.revision)) return badRequest('Review the folder before importing it.');
  const files = readFiles(input);
  const selected = readUpdates(input.updates);
  const { notes: created, updated, result } = deps.store.writeImportedNotes(() => {
    const { preview, inputs, candidates, targets, rows } = planImport(deps.store, files, deps.noteFiles);
    const byPath = new Map(preview.notes.map(note => [note.path, note]));
    const byId = new Map(rows.map(row => [row.id, row]));
    const accepted: UpdateCandidate[] = [];
    for (const [path, token] of selected) {
      if (byPath.get(path)?.state === 'imported') continue;
      const candidate = candidates.get(path);
      if (!candidate || token !== updateToken(candidate)) throw changedReview();
      accepted.push(candidate);
    }
    // A finished batch can be checked again after a lost response. If there is
    // anything to write, require a review of the exact current plan.
    if ((inputs.length || accepted.length) && input.revision !== preview.revision) throw changedReview();
    type Prepared = ReturnType<ImportFiles['prepareImportedFile']>;
    const prepared = new Map<string, Prepared>();
    const forNote = new Map<string, Prepared[]>();
    const materialize = (id: string) => {
      const row = byId.get(id)!;
      const versions = new Map<string, string>();
      const attachments: AttachedFile[] = [];
      const bindings: Prepared[] = [];
      for (const { id: fileId, path, content_hash, size } of row.choices.values()) {
        const copy = deps.noteFiles?.findImportCopy(fileId, content_hash, size);
        if (!copy) throw new RpcError('file_not_found', 'A linked file has not been saved. Review the folder again.', 409);
        let file = prepared.get(copy);
        if (!file) {
          file = deps.noteFiles!.prepareImportedFile(copy);
          prepared.set(copy, file);
        }
        versions.set(path, file.versionId);
        attachments.push({ path, content_hash, size, version_id: file.versionId });
        bindings.push(file);
      }
      if (bindings.length) forNote.set(id, bindings);
      return { body: linkNotes(row.file, row.links, targets, row.choices, versions).body,
        origin: { ...row.origin, ...(attachments.length ? { attachments } : {}) } };
    };
    const writes = inputs.map(input => {
      const { body, origin } = materialize(input.id);
      return { ...input, body, source_extension_blob: { markdown_import: origin } };
    });
    const updates = accepted.map(({ prior }) => {
      const { body, origin } = materialize(prior.id);
      return { prior, body, source_extension_blob: { ...prior.source_extension_blob, markdown_import: origin } };
    });
    const notes = preview.notes.map((note): NoteMarkdownImportItem => {
      if (note.state !== 'new' && !(note.state === 'changed' && selected.has(note.path))) return note;
      const { relink: _relink, ...saved } = note;
      return { ...saved, state: 'imported', note_id: targets.get(note.path)!, can_update: undefined };
    });
    return {
      inputs: writes, updates,
      afterWrite: (written: readonly Note[]) => {
        for (const note of written) for (const file of forNote.get(note.id) ?? []) {
          file.attach({ note_id: note.id, note_created_at: note.created_at });
        }
      },
      result: { folder: files.folder, notes, created_count: writes.length, updated_count: updates.length,
        ...(prepared.size ? { attached_file_count: new Set([...prepared.values()].map(file => file.versionId)).size } : {}) },
    };
  }, deps.now?.());
  for (const note of created) deps.dispatchers.ownerNoteWritten(note);
  for (const { prior, note } of updated) deps.dispatchers.ownerNoteWritten(note, prior);
  return result;
};

export const relinkNoteMarkdownImport = (deps: ImportDeps,
  input: NoteMarkdownImportRelinkRequest): NoteMarkdownImportPreview => {
  if (typeof input?.revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.revision)
    || typeof input.path !== 'string' || input.path.length > limits.path_length
    || typeof input.note_id !== 'string' || !/^note-import-[a-f0-9]{64}$/u.test(input.note_id)) {
    return badRequest('Review the renamed Markdown file before linking it to a note.');
  }
  const files = readFiles(input);
  const path = input.path.normalize('NFC');
  const { updated } = deps.store.writeImportedNotes(() => {
    const { preview, rows } = planImport(deps.store, files, deps.noteFiles);
    const row = rows.find(item => item.file.path === path);
    // The exact association also confirms a previous attempt whose reply was lost.
    if (row?.current?.id === input.note_id && originOf(row.current)?.digest === row.file.digest
      && (row.state === 'imported' || row.state === 'changed')) {
      return { inputs: [], updates: [], result: undefined };
    }
    if (preview.revision !== input.revision || row?.relink?.note.id !== input.note_id) throw changedReview();
    const prior = row.relink.note;
    const attachments = originOf(prior)?.attachments;
    return {
      inputs: [], result: undefined,
      updates: [{ prior, body: prior.body, source_extension_blob: { ...prior.source_extension_blob,
        markdown_import: { ...row.origin, ...(attachments ? { attachments } : {}) } } }],
    };
  }, deps.now?.());
  for (const { prior, note } of updated) deps.dispatchers.ownerNoteWritten(note, prior);
  return deps.store.readSnapshot(() => planImport(deps.store, files, deps.noteFiles).preview);
};
