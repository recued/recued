/** D-403 — what besides a conversation uses a received file.
 *
 *  The owner, 2026-11-27, after the calendar purge: *"build that"*, one check of everything that uses
 *  a file, so Data → Files can say what a delete would break, and a purge by date can keep every file
 *  something still uses. Until it, a delete looked only at chat attachments (the attachment
 *  lifecycle, `file-attachment-lifecycle.ts`): a dish's file setting, a draft's attachment, a send
 *  not done yet, a link from an email, a contact or a task, a fact read from an email, a Records row,
 *  a recipe's template, a download link and a run waiting for the owner all held file ids nothing
 *  checked, so a delete broke them silently.
 *
 *  Each source reads one kind of record and names each use in the owner's words. A use that is work
 *  in flight (a send not done yet, a run waiting for the owner) blocks a delete; the others are shown
 *  in its preview, for the owner to decide. ⛔ A source that cannot be read (a locked vault) blocks
 *  too: a check that did not run never reads as "nothing else uses it".
 *
 *  Not covered: a chat answer's citations. Reading them decrypts the whole chat history; a deleted
 *  file's citation opens nothing, and breaks nothing else. */
import type Database from 'better-sqlite3';
import {
  actionNameFromId,
  MAIL_FACT_BUILTIN_TYPES,
  resolvePaidDocumentDirectCheckoutClaimConfiguration,
  storageKeyWords,
  tier1CallTitle,
  type Asset,
  type Checkpoint,
  type Dish,
  type DishGroup,
  type FileHeldBy,
} from '@recued/contracts';

import { listCollectionDataTables } from '../collections/table.js';
import type { GatedActionRecord } from '../gated-action-store.js';

/** A received file's id, or one of its attachment versions': `file:` and 32 hex. */
const FILE_ID = /^file:[0-9a-f]{32}$/u;
const MAX_DEPTH = 32;

/** Every received-file id in a JSON value: a string, the items of an array, an object's values and its
 *  keys (an asset keeps its documents' details under their file ids). */
export const fileIdsIn = (value: unknown, found: Set<string> = new Set(), depth = 0): Set<string> => {
  if (depth > MAX_DEPTH) return found;
  if (typeof value === 'string') {
    if (FILE_ID.test(value)) found.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) fileIdsIn(item, found, depth + 1);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (FILE_ID.test(key)) found.add(key);
      fileIdsIn(item, found, depth + 1);
    }
  }
  return found;
};

/** The email a link to a file comes from: a purge of that email's copy leaves its own links out, so
 *  the attachments nothing else uses go with it. */
export interface FileUseEmail { table: string; record_id: string; received_at: number }

export interface FileUseFound { file_id: string; use: FileHeldBy; email?: FileUseEmail }

/** One kind of record that can hold a received file's id. */
export interface FileUsageSource {
  /** What it reads, in the owner's words, for a check that could not run: "mail drafts". */
  readonly what: string;
  readonly kind: FileHeldBy['kind'];
  /** Every file id it holds, each with its use. An id may be an attachment version's. */
  scan(): Iterable<FileUseFound> | Promise<Iterable<FileUseFound>>;
}

export interface FileUsageDeps {
  sources: readonly FileUsageSource[];
  /** An attachment version's id → its file's own (`attachmentLifecycle.rootId`). Absent ⇒ as found. */
  rootId?: (id: string) => string;
  now?: () => number;
  /** How long one read of every source answers: a batch of previews reads them once. */
  ttlMs?: number;
  log?: (message: string, err: unknown) => void;
}

export interface FileUsage {
  /** The uses of one file (by its own id or an attachment version's), blocking first. `fresh` reads
   *  every source again, as a delete does. */
  heldBy(fileId: string, opts?: { fresh?: boolean }): Promise<FileHeldBy[]>;
  /** Every file something uses. Throws when a source cannot be read: a purge keeps what it cannot check.
   *  `ignore` leaves out the links from the emails a purge is about to delete (their attachments go
   *  with them); every other use still counts. */
  usedFileIds(opts?: { ignore?: (email: FileUseEmail) => boolean }): Promise<Set<string>>;
}

interface Snapshot {
  at: number;
  uses: Map<string, FileHeldBy[]>;
  /** Each use found, by its file, with the email a link came from. */
  found: Array<{ id: string; email?: FileUseEmail }>;
  failed: FileUsageSource[];
}

export const createFileUsage = (deps: FileUsageDeps): FileUsage => {
  const now = deps.now ?? (() => Date.now());
  const ttlMs = deps.ttlMs ?? 2_000;
  const root = (id: string): string => {
    try { return deps.rootId?.(id) ?? id; } catch { return id; }
  };
  let cached: Snapshot | undefined;
  let building: Promise<Snapshot> | undefined;

  const build = async (): Promise<Snapshot> => {
    const uses = new Map<string, FileHeldBy[]>();
    const all: Snapshot['found'] = [];
    const failed: FileUsageSource[] = [];
    for (const source of deps.sources) {
      let found: Iterable<FileUseFound>;
      try { found = await source.scan(); } catch (err) {
        deps.log?.(`file usage: ${source.what} could not be read`, err);
        failed.push(source);
        continue;
      }
      for (const { file_id, use, email } of found) {
        const id = root(file_id);
        const list = uses.get(id) ?? [];
        if (!list.some((held) => held.kind === use.kind && held.label === use.label && held.blocks === use.blocks)) list.push(use);
        uses.set(id, list);
        all.push({ id, ...(email ? { email } : {}) });
      }
    }
    return { at: now(), uses, found: all, failed };
  };
  const snapshot = async (fresh: boolean): Promise<Snapshot> => {
    if (!fresh && cached && now() - cached.at < ttlMs) return cached;
    if (!fresh && building) return building;
    const run = build();
    building = run;
    try { cached = await run; return cached; } finally { if (building === run) building = undefined; }
  };

  return {
    async heldBy(fileId, opts) {
      const { uses, failed } = await snapshot(opts?.fresh === true);
      const held = [...(uses.get(root(fileId)) ?? [])].sort((a, b) => Number(b.blocks === true) - Number(a.blocks === true));
      return [...failed.map((source): FileHeldBy => ({ kind: source.kind, label: `Could not check ${source.what}`, blocks: true })), ...held];
    },
    async usedFileIds(opts) {
      const { found, failed } = await snapshot(true);
      if (failed.length > 0) throw new Error(`Could not check ${failed.map((source) => source.what).join(', ')}`);
      const ignore = opts?.ignore;
      return new Set(found.filter((use) => !(use.email && ignore?.(use.email))).map((use) => use.id));
    },
  };
};

/** Every row of a list read a page at a time: a store's list stops at its default limit, and a use
 *  past it would read as no use at all. */
const everyRow = <T>(page: (query: { offset: number; limit: number }) => T[], limit = 500): T[] => {
  const rows: T[] = [];
  for (let offset = 0; ; offset += limit) {
    const found = page({ offset, limit });
    rows.push(...found);
    if (found.length < limit) return rows;
  }
};

const hasTable = (db: Database.Database, name: string): boolean =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const quoted = (text: string): string => `"${text.replace(/\s+/gu, ' ').trim().slice(0, 80)}"`;

// ── The sources ──────────────────────────────────────────────────────────────────────────────

/** A dish's or a dish group's settings: a `file_ref` setting holds a file id, a `file_ref[]` several. */
export const dishFileUses = (deps: {
  dishes: Pick<{ list(): Dish[] }, 'list'>;
  groups?: Pick<{ list(): DishGroup[] }, 'list'>;
  /** A recipe's name: a recipe's only dish has none of its own. */
  recipeName?: (recipe_id: string) => string | undefined;
}): FileUsageSource => ({
  what: 'dishes', kind: 'dish',
  scan() {
    const found: FileUseFound[] = [];
    for (const dish of deps.dishes.list()) {
      const name = dish.name || deps.recipeName?.(dish.recipe_id) || dish.recipe_id;
      for (const file_id of fileIdsIn(dish.config_overlay)) found.push({ file_id, use: { kind: 'dish', label: `Dish ${quoted(name)}` } });
    }
    for (const group of deps.groups?.list() ?? []) {
      for (const file_id of fileIdsIn(group.config_overlay)) {
        found.push({ file_id, use: { kind: 'dish', label: `Dish group ${quoted(group.name)}` } });
      }
    }
    return found;
  },
});

/** A saved mail draft's attachments. The drafts are encrypted: `get` opens one. */
export const draftFileUses = (deps: {
  db: Database.Database;
  ownerId: string;
  get(draft_id: string): Promise<{ content: { subject?: string; attachments?: readonly string[] } }>;
  log?: (message: string, err: unknown) => void;
}): FileUsageSource => ({
  what: 'mail drafts', kind: 'mail_draft',
  async scan() {
    if (!hasTable(deps.db, 'mail_drafts')) return [];
    const ids = (deps.db.prepare('SELECT draft_id FROM mail_drafts WHERE deleted_at IS NULL AND owner_id = ?')
      .all(deps.ownerId) as Array<{ draft_id: string }>).map((row) => row.draft_id);
    const found: FileUseFound[] = [];
    for (const id of ids) {
      let draft;
      try { draft = await deps.get(id); } catch (err) {
        // A locked vault reads no draft: the whole check did not run. One draft that cannot be read
        // (changed under the read, stored by an older shape) is skipped, said in the log.
        if ((err as { code?: unknown } | null)?.code === 'server_locked') throw err;
        deps.log?.(`file usage: mail draft ${id} could not be read`, err);
        continue;
      }
      const subject = draft.content.subject?.trim() || 'with no subject';
      for (const file_id of fileIdsIn(draft.content.attachments ?? [])) {
        found.push({ file_id, use: { kind: 'mail_draft', label: `Mail draft ${quoted(subject)}` } });
      }
    }
    return found;
  },
});

/** A reply watch's email not sent yet: deleting its attachment fails the send. */
export const replyWatchSendFileUses = (deps: {
  activeIds(): string[];
  /** A stored send: its content is a draft's, whose `attachments` the store keeps under its own index. */
  get(id: string): Promise<{ intent: { subject: string }; content: Readonly<Record<string, unknown>> } | null>;
}): FileUsageSource => ({
  what: 'reply watches', kind: 'mail_send',
  async scan() {
    const found: FileUseFound[] = [];
    for (const id of deps.activeIds()) {
      const send = await deps.get(id);
      if (!send) continue;
      for (const file_id of fileIdsIn(send.content['attachments'] ?? [])) {
        found.push({ file_id, use: { kind: 'mail_send', label: `Reply watch email ${quoted(send.intent.subject || 'with no subject')}, not sent yet`, blocks: true } });
      }
    }
    return found;
  },
});

/** A reviewed send still going out, pinned to the file it attaches (`preapproval-mail.ts`). */
export const reviewedSendFileUses = (deps: { db: Database.Database }): FileUsageSource => ({
  what: 'reviewed sends', kind: 'mail_send',
  scan() {
    if (!hasTable(deps.db, 'preapproval_dependencies') || !hasTable(deps.db, 'preapproval_executions')) return [];
    // As `invalidateDependency` (`preapproval-repository.ts`): the executions a change of the file would stop. And those that nobody
    // can tell the end of, which the owner has to look into.
    const rows = deps.db.prepare(`SELECT DISTINCT d.key FROM preapproval_dependencies d JOIN preapproval_executions e USING(future_ref)
      WHERE d.kind = 'file_source' AND e.state IN ('prepared','active','running','held','in_doubt')
        AND (d.until_phase = 'terminal' OR e.state = 'prepared')`).all() as Array<{ key: string }>;
    return rows.flatMap((row): FileUseFound[] => {
      const file_id = row.key.startsWith('received:') ? row.key.slice('received:'.length) : '';
      return FILE_ID.test(file_id) ? [{ file_id, use: { kind: 'mail_send', label: 'A reviewed send not finished yet', blocks: true } }] : [];
    });
  },
});

/** A fact read from an email (a bill's document, a statement). */
export const mailFactFileUses = (deps: { db: Database.Database }): FileUsageSource => {
  const builtin = new Map<string, string>(MAIL_FACT_BUILTIN_TYPES.map((type) => [type.id, type.name]));
  return {
    what: 'facts read from email', kind: 'mail_fact',
    scan() {
      // A kind the owner made is named as the owner named it.
      const names = new Map(builtin);
      if (hasTable(deps.db, 'mail_fact_type')) {
        for (const row of deps.db.prepare("SELECT type_id, json_extract(spec_blob, '$.name') AS name FROM mail_fact_type")
          .all() as Array<{ type_id: string; name: unknown }>) {
          if (typeof row.name === 'string' && row.name.trim()) names.set(row.type_id, row.name.trim());
        }
      }
      const found: FileUseFound[] = [];
      for (const table of ['mail_fact', 'mail_fact_thing']) {
        if (!hasTable(deps.db, table)) continue;
        const rows = deps.db.prepare(`SELECT type, variables_blob FROM ${table} WHERE variables_blob LIKE '%file:%'`)
          .all() as Array<{ type: string; variables_blob: string }>;
        for (const row of rows) {
          let variables: unknown;
          try { variables = JSON.parse(row.variables_blob); } catch { continue; }
          const label = `${names.get(row.type) ?? storageKeyWords(row.type)} read from an email`;
          for (const file_id of fileIdsIn(variables)) found.push({ file_id, use: { kind: 'mail_fact', label } });
        }
      }
      return found;
    },
  };
};

/** A link to the file: an email's attachment (while Recued holds the email's copy), a contact's, a
 *  task's, a project's, an asset's. */
export const linkFileUses = (deps: {
  db: Database.Database;
  contactName?: (email: string) => string | undefined;
  /** A work entity's title (a task's, a project's, …). */
  entityTitle?: (kind: string, id: string) => string | undefined;
}): FileUsageSource => ({
  what: 'links from email, contacts and your work', kind: 'linked',
  scan() {
    if (!hasTable(deps.db, 'link')) return [];
    const found: FileUseFound[] = [];
    // An email's attachment: only while its copy is here. A purged copy leaves its link behind.
    for (const table of listCollectionDataTables(deps.db, 'mail', { all: true })) {
      const rows = deps.db.prepare(`SELECT l.to_id AS file_id, l.from_id AS from_id, m.received_at AS received_at,
        json_extract(m.hot_fields, '$.subject') AS subject
        FROM link l JOIN ${table} m ON m.record_id = l.from_id WHERE l.from_collection = 'mail' AND l.to_collection = 'file'`)
        .all() as Array<{ file_id: string; from_id: string; received_at: number; subject: unknown }>;
      for (const row of rows) {
        const subject = typeof row.subject === 'string' && row.subject.trim() ? row.subject : 'with no subject';
        found.push({ file_id: row.file_id, use: { kind: 'linked', label: `Email ${quoted(subject)}` },
          email: { table, record_id: row.from_id, received_at: row.received_at } });
      }
    }
    const noteBinding = hasTable(deps.db, 'file_attachment_bindings')
      ? "EXISTS (SELECT 1 FROM file_attachment_bindings b WHERE b.kind='note_file' AND b.owner_id=l.id)" : '0';
    const rows = deps.db.prepare(`SELECT from_collection, from_id, to_id, ${noteBinding} AS note_attachment FROM link l
      WHERE to_collection = 'file' AND from_collection NOT IN ('mail', 'file')`).all() as Array<{
      from_collection: string; from_id: string; to_id: string; note_attachment: number;
    }>;
    for (const row of rows) {
      const label = row.from_collection === 'contact'
        ? `Contact ${deps.contactName?.(row.from_id) || row.from_id}`
        : (() => {
          const title = deps.entityTitle?.(row.from_collection, row.from_id);
          return `${storageKeyWords(row.from_collection)}${title ? ` ${quoted(title)}` : ''}`;
        })();
      found.push({ file_id: row.to_id, use: { kind: row.note_attachment ? 'note_attachment' : 'linked', label } });
    }
    return found.filter((entry) => FILE_ID.test(entry.file_id));
  },
});

/** An asset's documents, readings, observations and completed services that name the file. */
export const assetFileUses = (deps: { db?: Database.Database; listAssets(query: { offset: number; limit: number }): Asset[] }): FileUsageSource => ({
  what: 'assets', kind: 'asset',
  scan() {
    const found: FileUseFound[] = [];
    for (const asset of everyRow((query) => deps.listAssets(query))) {
      for (const file_id of fileIdsIn([asset.attributes, asset.readings, asset.observations])) {
        found.push({ file_id, use: { kind: 'asset', label: `Asset ${quoted(asset.name)}` } });
      }
    }
    if (deps.db) {
      const receipts = deps.db.prepare(`SELECT DISTINCT visit.receipt_id AS file_id, asset.name
        FROM asset_service_visit visit JOIN data_asset asset ON asset.id=visit.asset_id
        WHERE visit.receipt_id IS NOT NULL AND asset.deleted_at IS NULL`).all() as Array<{ file_id: string; name: string }>;
      for (const { file_id, name } of receipts) found.push({ file_id, use: { kind: 'asset', label: `Service history for ${quoted(name)}` } });
    }
    return found;
  },
});

/** A suggestion still waiting for the owner, made from the file. */
export const suggestionFileUses = (deps: {
  listProposed(query: { offset: number; limit: number }): Array<{ title: string; payload: Record<string, unknown> }>;
}): FileUsageSource => ({
  what: 'suggestions', kind: 'suggestion',
  scan() {
    const found: FileUseFound[] = [];
    for (const proposal of everyRow((query) => deps.listProposed(query))) {
      for (const file_id of fileIdsIn(proposal.payload)) {
        found.push({ file_id, use: { kind: 'suggestion', label: `Suggestion ${quoted(proposal.title)}` } });
      }
    }
    return found;
  },
});

/** A Records row whose text field holds the file's id (a pack's photo id, say). */
export const recordsFileUses = (deps: {
  db: Database.Database;
  packName?: (owner: { publisher: string; pack_slug: string }) => string | null | undefined;
}): FileUsageSource => ({
  what: 'Records', kind: 'record',
  scan() {
    if (!hasTable(deps.db, 'core_records')) return [];
    const columns = (deps.db.prepare('PRAGMA table_info(core_records)').all() as Array<{ name: string }>)
      .map((column) => column.name).filter((name) => /^[st]\d+$/u.test(name));
    if (columns.length === 0) return [];
    const rows = deps.db.prepare(`SELECT publisher, pack_slug, kind, ${columns.join(', ')} FROM core_records
      WHERE ${columns.map((name) => `(${name} >= 'file:' AND ${name} < 'file;')`).join(' OR ')}`)
      .all() as Array<Record<string, unknown> & { publisher: string; pack_slug: string; kind: string }>;
    const found: FileUseFound[] = [];
    for (const row of rows) {
      const pack = deps.packName?.({ publisher: row.publisher, pack_slug: row.pack_slug }) || storageKeyWords(row.pack_slug);
      const label = `Records: ${pack} · ${storageKeyWords(row.kind)}`;
      for (const name of columns) {
        const value = row[name];
        if (typeof value === 'string' && FILE_ID.test(value)) found.push({ file_id: value, use: { kind: 'record', label } });
      }
    }
    return found;
  },
});

/** A recipe whose paid document is made from the file (`metadata.paid_document_direct_checkout`). */
export const recipeTemplateFileUses = (deps: { ids(): string[]; get(id: string): unknown }): FileUsageSource => ({
  what: 'recipes', kind: 'recipe',
  scan() {
    const found: FileUseFound[] = [];
    for (const id of deps.ids()) {
      const recipe = deps.get(id);
      const resolved = resolvePaidDocumentDirectCheckoutClaimConfiguration(recipe);
      if (resolved.kind !== 'configured') continue;
      const name = (recipe as { metadata?: { name?: unknown } } | null)?.metadata?.name;
      const label = `Recipe ${quoted(typeof name === 'string' && name ? name : id)}: its document template`;
      for (const file_id of fileIdsIn(resolved.configuration.template_file_ref)) found.push({ file_id, use: { kind: 'recipe', label } });
    }
    return found;
  },
});

/** A download link someone may still open. */
export const downloadLinkFileUses = (deps: { db: Database.Database; now?: () => number }): FileUsageSource => ({
  what: 'download links', kind: 'download_link',
  scan() {
    if (!hasTable(deps.db, 'reception_file_download_link')) return [];
    const sets = hasTable(deps.db, 'reception_file_download_set_member')
      ? `UNION ALL SELECT member.record_id FROM reception_file_download_set_member AS member
        JOIN reception_file_download_set AS grant ON grant.link_id = member.link_id
        WHERE grant.revoked_at IS NULL AND grant.expires_at > @now`
      : '';
    const rows = deps.db.prepare(`SELECT record_id FROM reception_file_download_link
      WHERE revoked_at IS NULL AND expires_at > @now ${sets}`).all({ now: (deps.now ?? Date.now)() }) as Array<{ record_id: string }>;
    return rows.filter((row) => FILE_ID.test(row.record_id)).map((row) => ({ file_id: row.record_id,
      use: { kind: 'download_link' as const, label: 'A download link someone can still open' } }));
  },
});

/** A run paused for the owner's approval whose saved state names the file (a drop awaiting review, say):
 *  approving it after the file is gone would fail. */
export const pausedRunFileUses = (deps: {
  gated: { list(): Promise<GatedActionRecord[]> };
  checkpoints: { get(checkpoint_id: string): Promise<Checkpoint | null> };
  recipeName?: (recipe_id: string) => string | undefined;
}): FileUsageSource => ({
  what: 'runs waiting for your approval', kind: 'paused_run',
  async scan() {
    const found: FileUseFound[] = [];
    for (const record of await deps.gated.list()) {
      if (record.status !== 'awaiting_approval' || typeof record.current_checkpoint_id !== 'string') continue;
      const checkpoint = await deps.checkpoints.get(record.current_checkpoint_id);
      if (!checkpoint) continue;
      // A held AI action keeps its frozen arguments on `raw_op`, its step state empty.
      const held = checkpoint.raw_op;
      const operation = (held?.tier1_tool !== undefined ? tier1CallTitle(held.tier1_tool, held.op_args)
        : actionNameFromId(held?.op_id ?? record.operation_id ?? '')) ?? held?.operation ?? record.operation_id;
      const name = (record.recipe_id && deps.recipeName?.(record.recipe_id)) || record.recipe_id;
      const label = name ? `A run of ${quoted(name)} waiting for your approval`
        : `An action waiting for your approval${operation ? ` (${operation})` : ''}`;
      for (const file_id of fileIdsIn([checkpoint.step_state, checkpoint.trigger_state, checkpoint.arg_overrides,
        checkpoint.raw_op?.op_args, checkpoint.recipe_snapshot])) {
        found.push({ file_id, use: { kind: 'paused_run', label, blocks: true } });
      }
    }
    return found;
  },
});
