import { createHash } from 'node:crypto';
import {
  RpcError, type Asset, type YoursCommandResult, type YoursDeletionCheck, type YoursDeletionResolution,
  type YoursDeletionReview, type YoursDeletionSave, type YoursKitReservationPart,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import type { createAssetLoanStore } from '../storage/asset-loan-store.js';
import type { AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import type { YoursServiceDeps } from './yours-service.js';

const identity = ({ id, created_at, name, serial_number }: Asset): YoursKitReservationPart =>
  ({ id, created_at, name, ...(serial_number && { serial_number }) });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed = () => new RpcError('resource_changed', 'Review the current asset and its linked records before deleting it.', 409);

type Receipt = { subject: string; created: number | null; revision: string | null; deleted: number | null; shared: number | null };

type DeletionDeps = Pick<YoursServiceDeps, 'db' | 'work' | 'occurrences' | 'dispatchers' | 'annotations' | 'fileEvidence'>;

export function createAssetDeletions(deps: DeletionDeps, loans: ReturnType<typeof createAssetLoanStore>,
  occurrences: AssetOccurrenceStore, dayAt: (at: number) => string) {
  const { db, work } = deps;
  // No foreign key to the removed item. A stop must also outlive deletion and ID reuse.
  db.exec(`CREATE TABLE IF NOT EXISTS yours_asset_deletion (
    operation TEXT PRIMARY KEY NOT NULL, subject TEXT NOT NULL, created INTEGER, revision TEXT, deleted INTEGER, shared INTEGER
  )`);
  const find = db.prepare<[string], Receipt>('SELECT * FROM yours_asset_deletion WHERE operation=?');
  const store = db.prepare('INSERT INTO yours_asset_deletion(operation,subject,created,revision,deleted,shared) VALUES (?,?,?,?,?,?)');
  const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

  const plan = (id: string, owner: string, at: number): YoursDeletionReview | undefined => {
    const asset = work.readAsset(id);
    if (!asset || asset.deleted_at != null || asset.sync_state !== 'live' || asset.pending_write) return;
    const source = work.getSource(asset.source_id);
    if (source?.source_kind !== 'builtin' || !source.write_capable) return;
    const today = dayAt(at);
    const lending = loans.deletionLending(asset, today);
    const parent = asset.belongs_to ? work.readAsset(asset.belongs_to) : undefined;
    const children = work.listAssetChildren(id).map(child => ({
      ...loans.equipmentIdentity(child), contract: child.retirement === 'cancel_or_transfer',
      attached: work.listAssetChildren(child.id).map(loans.equipmentIdentity),
    }));
    const tasks = occurrences.byAsset(id).flatMap(row => {
      const task = row.commitment_id && work.readCommitment(row.commitment_id);
      return task && task.lifecycle_state === 'pending' ? [{ id: row.id, task: task.id, title: task.statement, due: task.promised_for_at }] : [];
    });

    // Bind the decision to the actual affected rows, including corrections that
    // don't change a count. Stream histories so large meters stay off the wire.
    const stamp = createHash('sha256');
    const include = (query: string, ...args: string[]) => {
      stamp.update(query);
      let count = 0;
      for (const row of db.prepare(query).iterate(...args)) {
        stamp.update(JSON.stringify(row));
        count++;
      }
      return count;
    };
    const rows = (table: string) => include('SELECT * FROM ' + table + ' WHERE asset_id=? ORDER BY rowid', id);
    const files = new Set<string>();
    const links = deps.annotations?.outboundLinksSync?.('asset', id) ?? [];
    const attachments = links.filter(link => link.role === 'attachment' && link.to_collection === 'file');
    const evidence = deps.fileEvidence;
    const roots = new Set(attachments.map(link => link.to_id));
    if (hasTable('file_attachment_bindings')) {
      const versions = db.prepare<[string], { version_id: string }>(
        "SELECT version_id FROM file_attachment_bindings WHERE kind='asset_evidence' AND owner_id=? ORDER BY version_id").all(id);
      stamp.update(JSON.stringify(versions));
      for (const { version_id } of versions) roots.add(evidence?.rootId(version_id) ?? version_id);
    }
    if (evidence?.configured()) for (const file of roots) {
      try {
        const selection = evidence.selection(file);
        stamp.update(JSON.stringify([file, selection.selection_revision]));
        files.add(selection.filename);
      } catch { /* A stale link does not establish that the file is still in the library. */ }
    }
    const notes = hasTable('annotation') ? include("SELECT * FROM annotation WHERE target_collection='asset' AND target_id=? ORDER BY id", id) : 0;
    const linkCount = hasTable('link') ? include(`SELECT * FROM link WHERE (from_collection='asset' AND from_id=?)
      OR (to_collection='asset' AND to_id=?) ORDER BY id`, id, id) : 0;
    const history = {
      loans: rows('asset_loan'), reservations: rows('asset_loan_reservation'), checks: rows('asset_contents_check'),
      readings: rows('asset_reading_history'), bindings: rows('asset_observation_binding'),
      visits: rows('asset_service_visit'), appointments: rows('asset_service_appointment'), repairs: rows('asset_repair_hold'),
      rules: asset.rules.length, pauses: rows('asset_lending_pause'), blocks: rows('asset_lending_block'),
      attachments: attachments.length, notes, links: Math.max(0, linkCount - attachments.length),
    };
    rows('asset_reading_correction');
    rows('asset_service_visit_correction');
    const visit = history.visits ? deps.occurrences.serviceVisits(asset, 0, !!evidence?.configured())?.visits[0] : undefined;
    const summary = {
      ...lending, children, ...(parent && parent.deleted_at == null && { parent: loans.equipmentIdentity(parent) }),
      history, reminders: tasks.map(task => task.title), ...(visit && { latest_visit: visit }), files: [...files],
    };
    stamp.update(JSON.stringify([owner, asset, tasks, summary]));
    return { ...summary, revision: stamp.digest('hex') };
  };
  const review = db.transaction(plan).deferred;

  async function change(input: YoursDeletionSave | YoursDeletionCheck, owner: string, at: number): Promise<YoursCommandResult> {
    const { request_id, id } = input;
    if (typeof id !== 'string' || !id.trim() || typeof request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(request_id))
      throw new RpcError('bad_request', 'Choose the original deletion request.', 400);
    const operation = digest([owner, request_id]);
    const subject = digest(id);
    let publish: (() => Promise<void>) | undefined;
    const resolution = commitLocalTransaction(db, (): YoursDeletionResolution => {
      const prior = find.get(operation);
      const ref = { request_id, id };
      if (prior && prior.subject !== subject) throw changed();
      if (prior && prior.deleted !== null && prior.created !== null) {
        if (input.action === 'asset.delete.save' &&
          (input.asset_created_at !== prior.created || input.review_revision !== prior.revision)) throw changed();
        const item = work.readAsset(id);
        return { ...ref, state: 'deleted', asset_created_at: prior.created, deleted_at: prior.deleted,
          ...(item && item.created_at === prior.created && item.deleted_at === prior.deleted && { asset: { ...identity(item), ...(prior.shared && { shared_serial: true }) } }) };
      }
      if (input.action === 'asset.delete.resolve') {
        if (!prior) store.run(operation, subject, null, null, null, null);
        return { ...ref, state: 'stopped' };
      }
      if (prior) throw new RpcError('resource_changed', 'This deletion was stopped. Review the asset again.', 409);
      const current = plan(id, owner, at);
      if (!current || current.asset.created_at !== input.asset_created_at || current.revision !== input.review_revision
        || current.loan || current.reservations.length) throw changed();
      store.run(operation, subject, current.asset.created_at, current.revision, at, Number(!!current.asset.shared_serial));
      publish = deps.dispatchers.removeAssetRecord(id, true, at);
      return { ...ref, state: 'deleted', asset_created_at: current.asset.created_at, deleted_at: at, asset: current.asset };
    });
    try { await publish?.(); }
    catch { throw new RpcError('unavailable', 'Check deletion to confirm the saved result.', 503); }
    return { id, deletion_resolution: resolution, message: resolution.state === 'deleted' ? 'Asset deleted.' : 'Deletion stopped.' };
  }
  return { review, change };
}
