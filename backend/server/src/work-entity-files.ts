import type Database from 'better-sqlite3';
import {
  RpcError,
  type Link,
  type Note,
  type NoteAppendAttachment,
  type NoteVersionPreview,
  type Project,
  type NoteFilesAddress,
  type ProjectFilesAddress,
  type WorkEntityFileAttachment,
  type WorkEntityFileAttachRequest,
  type WorkEntityFileDetachRequest,
  type WorkEntityFilesListRequest,
  type WorkEntityFilesPage,
} from '@recued/contracts';
import { ATTACHMENT_LINK_ROLE } from './collections/file/attach-file.js';
import { isInboundFileRecordId, isOriginalInboundFile } from './collections/file/inbound-file-collection.js';
import { LINK_TABLE, type AnnotationStore } from './storage/annotation-store.js';
import type { FileAttachmentLifecycle } from './storage/file-attachment-lifecycle.js';
import type { NoteVersionFileReference, NoteVersionFiles } from './storage/note-version-store.js';
import { NOTE_TABLE, PROJECT_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

const PAGE_SIZE = 40;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 512 && id.trim() === id;
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const editable = (entity: Note | Project): boolean => entity.sync_state === 'live' && !entity.pending_write;

interface FileDeps {
  db: Database.Database;
  links: AnnotationStore;
  files: FileAttachmentLifecycle;
}

const createWorkEntityFiles = <Address>(deps: FileDeps, owner: {
  kind: 'project' | 'note';
  read(id: string): Note | Project | null;
  address(args: Address): { id?: string; created_at?: number };
  bindNoteVersionFiles?(files: NoteVersionFiles): void;
}) => {
  const { db, files } = deps;
  const { kind } = owner;
  const table = kind === 'project' ? PROJECT_TABLE : NOTE_TABLE;
  const binding = kind === 'project' ? 'project_file' : 'note_file';
  const { outboundLinksSync, linkSync, deleteLinkSync } = deps.links;
  if (!outboundLinksSync || !linkSync || !deleteLinkSync) return undefined;

  // Hard deletes and generic unlinks release the same retained version as
  // detaching it from the reader. Recoverably deleted notes keep their links.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS release_${binding}_after_unlink
    AFTER DELETE ON ${LINK_TABLE}
    WHEN OLD.from_collection='${kind}' AND OLD.to_collection='file' AND OLD.role='attachment'
    BEGIN
      DELETE FROM file_attachment_bindings WHERE kind='${binding}' AND owner_id=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS release_attachments_after_${kind}_delete
    AFTER DELETE ON ${table}
    BEGIN
      DELETE FROM ${LINK_TABLE}
        WHERE from_collection='${kind}' AND from_id=OLD.id AND to_collection='file' AND role='attachment';
    END;
  `);

  const requireOwner = (args: Address, write = false): Note | Project => {
    const { id, created_at } = owner.address(args);
    if (!validId(id) || !timestamp(created_at)) {
      throw new RpcError('bad_request', `Open a ${kind} to manage its files.`, 400);
    }
    const entity = owner.read(id);
    if (!entity || entity.created_at !== created_at || entity.deleted_at != null) {
      throw new RpcError('not_found', `This ${kind} is no longer available.`, 404);
    }
    if (write && !editable(entity)) {
      throw new RpcError('resource_changed', `Refresh the ${kind} before changing its files.`, 409);
    }
    return entity;
  };

  const attachments = (id: string): Link[] =>
    outboundLinksSync(kind, id)
      .filter(link => link.role === ATTACHMENT_LINK_ROLE && link.to_collection === 'file' && isInboundFileRecordId(link.to_id));

  const availableSelection = (id: string) => {
    try { return files.selection(id); }
    catch (error) {
      if (error instanceof RpcError && (error.code === 'file_not_found' || error.code === 'bad_request')) return undefined;
      throw error;
    }
  };

  const describe = (link: Link): WorkEntityFileAttachment => {
    const base = { link_id: link._id, attached_at: link.created_at };
    const version = files.getVersion(link.to_id);
    const record = version ?? files.getLibraryFile(link.to_id);
    if (!record) return { ...base,
      filename: files.describe({ file_id: link.to_id, media_class: 'document' }).filename ?? 'Unavailable file' };
    const named = { ...base, filename: record.hot_fields.filename };
    // Earlier Reception and mail links identify their immutable original
    // upload. An arbitrary older link to a mutable library row has no version
    // proof and must not silently open whatever was uploaded most recently.
    if (!version && !isOriginalInboundFile(record)) return named;
    const selection = availableSelection(link.to_id);
    return selection ? { ...named, file: { record_id: selection.file_id, selection_revision: selection.selection_revision } } : named;
  };

  const list = (args: Address & WorkEntityFilesListRequest): WorkEntityFilesPage => {
    const entity = requireOwner(args);
    const before = args.before;
    if (before !== undefined && (!timestamp(before?.attached_at) || !validId(before.link_id))) {
      throw new RpcError('bad_request', `Choose a valid page of ${kind} files.`, 400);
    }
    const page = attachments(entity.id).filter(link => !before || link.created_at < before.attached_at
      || link.created_at === before.attached_at && link._id.localeCompare(before.link_id) > 0)
      .sort((a, b) => b.created_at - a.created_at || a._id.localeCompare(b._id))
      .slice(0, PAGE_SIZE + 1);
    const visible = page.slice(0, PAGE_SIZE).map(describe);
    const last = visible.at(-1);
    return { attachments: visible, can_edit: editable(entity), ...(page.length > PAGE_SIZE && last
      ? { next_cursor: { attached_at: last.attached_at, link_id: last.link_id } } : {}) };
  };

  const attach = db.transaction((args: Address & WorkEntityFileAttachRequest): WorkEntityFileAttachment => {
    const entity = requireOwner(args, true);
    if (!isInboundFileRecordId(args.file_id) || typeof args.selection_revision !== 'string'
      || !/^[0-9a-f]{64}$/.test(args.selection_revision)) {
      throw new RpcError('bad_request', 'Choose a saved file to attach.', 400);
    }
    const selection = files.selection(args.file_id);
    if (selection.selection_revision !== args.selection_revision) {
      throw new RpcError('resource_changed', 'The file changed. Choose it again before attaching it.', 409);
    }
    const prior = attachments(entity.id);
    const source = files.getLibraryFile(args.file_id);
    const existingOriginal = source && isOriginalInboundFile(source) && prior.find(link => link.to_id === args.file_id);
    if (existingOriginal) return describe(existingOriginal);

    return bindAttachment(entity, files.prepare([selection]), prior);
  });

  const bindAttachment = (entity: Note | Project, prepared: ReturnType<FileAttachmentLifecycle['prepare']>, prior = attachments(entity.id)): WorkEntityFileAttachment => {
    if (prepared.error) throw prepared.error;
    const versionId = prepared.files[0]?.attachment.file_id;
    if (!versionId) throw new RpcError('not_configured', 'Saved file versions are unavailable.', 503);
    const link = prior.find(row => row.to_id === versionId) ?? linkSync({
      from_collection: kind,
      from_id: entity.id,
      to_collection: 'file',
      to_id: versionId,
      role: ATTACHMENT_LINK_ROLE,
      authored_by_recipe_id: `recued/${kind}-file`,
      origin_actor: 'user_self',
      origin_surface: 'client_rpc',
    });
    files.bind(binding, link._id, '', prepared);
    return describe(link);
  };

  if (owner.bindNoteVersionFiles) {
    const pinnedFiles = (id: string) => attachments(id).sort((a, b) => a._id.localeCompare(b._id)).flatMap(link => {
      const file_id = link.to_id;
      const version = files.getVersion(file_id);
      const original = version ? undefined : files.getLibraryFile(file_id);
      const record = version ?? (original && isOriginalInboundFile(original) ? original : undefined);
      let reference: NoteVersionFileReference;
      if (record) {
        const selected = availableSelection(file_id);
        reference = { file_id, filename: record.hot_fields.filename, version_saved_at: selected?.version_saved_at,
          ...(selected?.source_file_id && selected.library_version_key ? {
            library: { source_id: selected.source_file_id, key: selected.library_version_key, content_hash: record.hot_fields.content_hash },
          } : {}) };
      } else {
        const prior = files.describe({ file_id, media_class: 'document' });
        if (!prior.source_file_id) return [];
        reference = { file_id, filename: prior.filename ?? 'Unavailable file' };
      }
      return [{ link, reference }];
    });
    owner.bindNoteVersionFiles({
      snapshot: id => pinnedFiles(id).map(({ reference }) => reference),
      plan(note, saved) {
        const current = pinnedFiles(note.id);
        const byFile = new Map(current.map(({ link }) => [link.to_id, link]));
        const kept = new Set<string>();
        const added = new Map<string, ReturnType<FileAttachmentLifecycle['prepare']>>();
        const changes: NonNullable<NoteVersionPreview['attachment_changes']> = [];
        for (const ref of saved) {
          // The attachment's alias can be released when it is removed. The
          // library lookup can still prove the same retained version and bytes.
          const record = files.getVersion(ref.file_id) ?? (ref.file_id === ref.library?.source_id ? files.getLibraryFile(ref.file_id) : undefined);
          const selected = record && availableSelection(record.record_id);
          const matches = !ref.library || (record?.hot_fields.content_hash === ref.library.content_hash
            && selected?.source_file_id === ref.library.source_id && selected.library_version_key === ref.library.key);
          const prepared = selected && matches ? files.prepare([selected]) : ref.library && files.prepareFileVersionReference({
            ...ref.library, version_id: ref.file_id, filename: ref.filename,
          });
          const target = prepared && !prepared.error ? prepared.files[0]?.attachment.file_id : undefined;
          if (!prepared || !target) {
            const existing = byFile.get(ref.file_id);
            if (existing) kept.add(existing._id);
            changes.push({ filename: ref.filename, version_saved_at: ref.version_saved_at, state: 'unavailable' });
            continue;
          }
          const existing = byFile.get(target) ?? byFile.get(ref.file_id);
          if (existing) kept.add(existing._id);
          else if (!added.has(target)) {
            added.set(target, prepared);
            changes.push({ filename: ref.filename, version_saved_at: ref.version_saved_at, state: 'add' });
          }
        }
        const removed = current.filter(({ link }) => !kept.has(link._id));
        for (const { reference } of removed) {
          changes.push({ filename: reference.filename, version_saved_at: reference.version_saved_at, state: 'remove' });
        }
        return {
          changes,
          revision: [current.map(({ link, reference }) => [link._id, reference]), [...added.keys()], changes],
          apply() {
            for (const prepared of added.values()) bindAttachment(note, prepared);
            for (const { link } of removed) deleteLinkSync(link._id);
          },
        };
      },
    });
  }

  // Folder import resolves the version before it writes the Markdown link.
  // The caller binds it to the written note inside the same transaction.
  const prepareImportedFile = (id: string) => {
    const prepared = files.prepare([files.selection(id)]);
    if (prepared.error) throw prepared.error;
    const versionId = prepared.files[0]?.attachment.file_id;
    if (!versionId) throw new RpcError('not_configured', 'Saved file versions are unavailable.', 503);
    return {
      versionId,
      attach(args: Address) { bindAttachment(requireOwner(args, true), prepared); },
    };
  };

  const planAppendFiles = (source: Address, destination: Address) => {
    const target = requireOwner(destination, true);
    const readCopies = (id: string) => attachments(id)
      .sort((a, b) => b.created_at - a.created_at || a._id.localeCompare(b._id))
      .map(link => {
        const attachment = describe(link);
        const file = attachment.file;
        const prepared = file && files.prepare([{
          file_id: file.record_id, selection_revision: file.selection_revision, media_class: 'document',
        }]);
        return { attachment, prepared, versionId: prepared?.files[0]?.attachment.file_id };
      });
    const from = readCopies(requireOwner(source).id);
    const to = readCopies(target.id);
    const targetVersions = new Set(to.flatMap(copy => copy.versionId ? [copy.versionId] : []));
    const options: NoteAppendAttachment[] = from.map(({ attachment, versionId }) => ({
      link_id: attachment.link_id, filename: attachment.filename, attached_at: attachment.attached_at,
      state: !versionId ? 'unavailable' : targetVersions.has(versionId) ? 'already_attached' : 'available',
    }));
    return {
      options,
      // Include link identities and exact selections in the review, including
      // attachments that will be reused on the destination.
      snapshot: [from, to].map(list => list.map(({ attachment, versionId }) => [attachment, versionId ?? null])),
      attach(selected: readonly string[]) {
        const byLink = new Map(from.map(copy => [copy.attachment.link_id, copy]));
        for (const id of selected) {
          const copy = byLink.get(id);
          if (!copy?.prepared || !copy.versionId) {
            throw new RpcError('bad_request', 'Choose available files attached to the source note.', 400);
          }
          if (targetVersions.has(copy.versionId)) continue;
          bindAttachment(target, copy.prepared);
          targetVersions.add(copy.versionId);
        }
      },
    };
  };

  const detach = db.transaction((args: Address & WorkEntityFileDetachRequest): { removed: boolean } => {
    const entity = requireOwner(args, true);
    if (!validId(args.link_id)) throw new RpcError('bad_request', `Choose a ${kind} attachment.`, 400);
    const link = attachments(entity.id).find(row => row._id === args.link_id);
    return { removed: !!link && deleteLinkSync(link._id) };
  });

  return { list, attach: attach.immediate, detach: detach.immediate,
    findImportCopy: files.findImportCopy, prepareImportedFile, planAppendFiles };
};

export const createProjectFiles = (deps: FileDeps & { store: Pick<WorkEntityStore, 'readProject'> }) =>
  createWorkEntityFiles<ProjectFilesAddress>(deps, {
    kind: 'project', read: id => deps.store.readProject(id),
    address: args => ({ id: args?.project_id, created_at: args?.project_created_at }),
  });
export const createNoteFiles = (deps: FileDeps & { store: Pick<WorkEntityStore, 'readNote' | 'bindNoteVersionFiles'> }) =>
  createWorkEntityFiles<NoteFilesAddress>(deps, {
    kind: 'note', read: id => deps.store.readNote(id),
    address: args => ({ id: args?.note_id, created_at: args?.note_created_at }),
    bindNoteVersionFiles: files => deps.store.bindNoteVersionFiles(files),
  });

export type ProjectFiles = NonNullable<ReturnType<typeof createProjectFiles>>;
export type NoteFiles = NonNullable<ReturnType<typeof createNoteFiles>>;
