import type { Asset, YoursCommandResult, YoursDeletionReview } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { showDeletion } from './asset-deletion-view.js';
import { bookedNames, moveButton } from './asset-move-view.js';
import { confirmedDeletion, type assetDeletionRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  asset: Asset;
  form: HTMLFormElement;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: ReturnType<typeof assetDeletionRequests>;
  active(): boolean;
  close(): void;
  pending(): void;
  edit(asset: Asset): void;
  returnLoan(asset: Asset, plan: YoursDeletionReview): void;
  manage(reservation: string): void;
  kit(id: string): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

function changesSince(asset: Asset, previous: YoursDeletionReview | undefined, next: YoursDeletionReview, refused: boolean) {
  const before = previous?.asset ?? asset;
  const changes: string[] = [];
  if (before.name !== next.asset.name || before.serial_number !== next.asset.serial_number
      || (previous && previous.asset.shared_serial !== next.asset.shared_serial))
    changes.push(`${bookedNames([before])} is now ${bookedNames([next.asset])}.`);
  if (previous && previous.revision !== next.revision) {
    if (next.loan && previous.loan?.id !== next.loan.id) changes.push('A new loan opened during review.');
    if (JSON.stringify(previous.reservations) !== JSON.stringify(next.reservations)) changes.push('The reservations changed.');
    if (JSON.stringify(previous.children) !== JSON.stringify(next.children)) changes.push('The linked assets changed.');
    if (JSON.stringify(previous.history) !== JSON.stringify(next.history)) changes.push('The asset history changed.');
    if (!changes.length) changes.push('The asset or its linked records changed.');
  }
  if (refused && !changes.length) changes.push('The earlier review expired. Check the current details.');
  return changes;
}

export function mountDeletionEditor(options: Options) {
  const { asset, form, active, rpc, requests } = options;
  const { id } = asset;
  form.dataset.yoursDelete = '';
  const heading = form.querySelector('h2')!;
  const top = node(form, 'div', 'return-top');
  top.append(heading);
  moveButton(top, 'Back to asset', options.close);
  const body = node(form, 'div', 'pickup-body');
  let review: YoursDeletionReview | undefined;
  let changes: string[] = [];
  let busy = false;
  let reading = 0;
  let refused = false;

  const focus = () => {
    heading.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'start' });
  };
  function notice(title: string, detail: string, retry = false) {
    body.replaceChildren();
    const box = node(body, 'div', 'kit-panel pickup-attention');
    box.setAttribute('role', 'status');
    node(box, 'strong', '', title);
    node(box, 'p', '', detail);
    if (retry) moveButton(box, 'Try again', () => { void load(); }, true);
  }
  function draw(item: Asset, next: YoursDeletionReview) {
    body.replaceChildren();
    showDeletion(body, next, changes, {
      ...options, edit: () => options.edit(item), returnLoan: () => options.returnLoan(item, next),
      accept: () => { changes = []; draw(item, next); focus(); },
      save: () => { void save(next); },
    });
  }
  async function load() {
    if (!active() || busy || requests.read(id)) return;
    const ticket = ++reading;
    try {
      const snapshot = await rpc.read({ asset_id: id, review_deletion: true, mark_shown: false });
      if (!active() || ticket !== reading) return;
      const item = snapshot.assets.find(row => row.id === id);
      const next = snapshot.deletion_review;
      if (!item || item.created_at !== asset.created_at) {
        notice('Original asset unavailable', `${bookedNames([asset])} is no longer here. This review made no changes.`);
        focus();
        return;
      }
      if (!next?.revision || next.asset?.id !== id || next.asset.created_at !== asset.created_at
        || !Array.isArray(next.reservations) || !Array.isArray(next.children) || !next.history) {
        notice('Deletion unavailable', 'Check that this asset is editable and the server supports deletion review.', true);
        return;
      }
      if (!refused && review?.revision === next.revision && body.querySelector('.transfer-grid')) return;
      if (refused || review?.revision !== next.revision) changes = changesSince(asset, review, next, refused);
      refused = false;
      review = next;
      draw(item, next);
      if (changes.length) focus();
    } catch (error) {
      if (!active() || ticket !== reading) return;
      notice('Couldn’t review deletion', classifyRpcError(error).copy, true);
    }
  }
  async function save(plan: YoursDeletionReview) {
    if (!active() || busy || review !== plan || changes.length || plan.loan || plan.reservations.length || requests.read(id)) return;
    const request_id = 'delete:' + globalThis.crypto.randomUUID();
    busy = true;
    reading++;
    await options.write(async () => {
      requests.remember(id, request_id);
      try {
        const result = await rpc.change({ action: 'asset.delete.save', id, asset_created_at: asset.created_at,
          request_id, review_revision: plan.revision });
        if (confirmedDeletion(result, id, request_id, asset.created_at)) return result;
      } catch (error) {
        if (classifyRpcError(error).code === 'resource_changed') {
          requests.forget(id, request_id);
          refused = true;
        }
      }
      return undefined;
    });
    busy = false;
    if (!active()) return;
    if (refused) {
      notice('Checking the asset again…', 'Nothing was deleted by this request.');
      await load();
    } else if (requests.read(id)) options.pending();
  }
  node(body, 'p', 'yours-muted', 'Checking loans, bookings and linked records…').setAttribute('role', 'status');
  void load();
  return { refresh: load, dispose: () => { reading++; } };
}
