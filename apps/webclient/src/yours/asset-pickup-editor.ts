import type { Asset, YoursAssetLoanTransferReview, YoursAssetReservation, YoursCommandResult, YoursPickupReview } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { outgoingChanges, showTransfer } from './asset-loan-transfer.js';
import { bookedNames, moveButton } from './asset-move-view.js';
import { pickupChanges, pickupContact, showPickup } from './asset-pickup-view.js';
import { confirmedPickup, type AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

export interface TransferSelection extends Pick<YoursAssetLoanTransferReview, 'outgoing' | 'outgoing_email'> {
  review: NonNullable<YoursRouteOptions['reviewLoanTransfer']>;
}

interface Options {
  transfer?: TransferSelection;
  form: HTMLFormElement;
  asset: Asset;
  reservation: YoursAssetReservation;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountPickupEditor(options: Options) {
  const { form, asset, reservation, rpc, active, requests, close, transfer } = options;
  if (transfer) form.dataset.yoursTransfer = '';
  else form.dataset.yoursPickup = '';
  const kind = transfer ? 'transfer' : 'pickup';
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  const body = node(form, 'div', 'pickup-body');
  let plan: YoursPickupReview | YoursAssetLoanTransferReview | undefined;
  let changes: string[] = [];
  let reading = 0;
  let busy = false;
  let pending: string | undefined;

  const focus = (el: HTMLElement) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start' });
  };
  const notice = (title: string, detail: string) => {
    body.replaceChildren();
    const box = node(body, 'div', 'kit-panel pickup-attention');
    box.setAttribute('role', 'status');
    node(box, 'strong', '', title);
    node(box, 'p', '', detail);
    return box;
  };
  const draw = () => {
    if (!plan) return;
    body.replaceChildren();
    const actions = {
      close,
      accept: () => { changes = []; draw(); focus(heading); },
      save: (parts?: string[]) => { void send(false, parts); },
      retry: () => { void load(true); },
    };
    if ('outgoing' in plan) showTransfer(body, plan, changes, actions);
    else showPickup(body, plan, changes, actions);
  };
  async function load(retry = false, warning = '') {
    if (busy || pending || !active()) return;
    const ticket = ++reading;
    const before = plan;
    try {
      const next = transfer
        ? await transfer.review({ id: asset.id, asset_created_at: asset.created_at, loan_id: transfer.outgoing.id,
          reservation_id: reservation.id, expected_revision: reservation.revision })
        : (await rpc.read({ asset_id: asset.id, review_pickup: reservation.id, mark_shown: false })).pickup_review;
      if (!active() || ticket !== reading) return;
      if (transfer && (!next || typeof next === 'string' || !('outgoing' in next) || next.outgoing?.id !== transfer.outgoing.id
        || !next.asset || !Array.isArray(next.issues))) {
        const box = notice('Transfer unavailable', 'Refresh the asset and check that the server supports transfer review.');
        moveButton(box, 'Back to Lending', close, true);
        focus(box);
        return;
      }
      if (!next || typeof next === 'string') {
        const reason = next === 'cancelled' ? 'This reservation was cancelled.'
          : next === 'checked_out' ? 'This reservation has already been checked out.'
          : next === 'unavailable' ? 'This reservation is no longer on this equipment.'
          : 'Refresh the asset and check that the server supports pickup review.';
        const box = notice('Pickup unavailable', reason);
        moveButton(box, 'Back to Lending', close, true);
        focus(box);
        return;
      }
      if (!next.revision || next.asset.id !== asset.id || next.asset.created_at !== asset.created_at
        || next.reservation.id !== reservation.id) throw new Error('Couldn’t confirm the reserved equipment.');
      if (!retry && !warning && before?.revision === next.revision && body.querySelector('.pickup-grid, .transfer-grid')) return;
      if (!before || before.revision !== next.revision) {
        changes = pickupChanges(before ?? { asset, reservation }, next);
        if (transfer && 'outgoing' in next) {
          changes.push(...outgoingChanges(before && 'outgoing' in before ? before : transfer, next));
          if (before && before.today !== next.today) changes.push('The transfer day changed. Check the new date below.');
          if (before && !changes.length) changes = ['The transfer day, equipment or availability changed.'];
        } else if (before && !changes.length) changes = ['The pickup day, kit contents or availability changed.'];
      }
      if (warning && !changes.length) changes = [warning];
      plan = next;
      draw();
      if (changes.length || retry || warning) focus(body);
    } catch (error) {
      if (!active() || ticket !== reading) return;
      const failure = classifyRpcError(error);
      const changed = !!transfer && failure.code === 'resource_changed';
      const box = notice(changed ? 'Transfer unavailable' : 'Couldn’t review ' + kind, failure.copy);
      if (!changed) moveButton(box, 'Try again', () => { void load(true); }, true);
      moveButton(box, 'Back to Lending', close, changed);
      focus(box);
    }
  }

  const uncertain = (checking: boolean) => {
    if (!plan) return;
    heading.textContent = 'Check ' + kind;
    const box = notice(checking ? 'Still waiting for confirmation' : 'The reply didn’t arrive',
      transfer ? 'Wait before handing over the equipment. Checking confirms a saved transfer or stops the request if it hasn’t arrived.'
        : 'Keep the equipment here. Checking confirms the saved loan or stops the request if it hasn’t arrived.');
    const r = plan.reservation;
    node(box, 'p', 'yours-muted', [bookedNames([plan.asset]), r.borrower.name, pickupContact(r)].join(' · '));
    moveButton(box, 'Check ' + kind, () => { void send(true); }, true);
    moveButton(box, 'Leave and check later', close);
    focus(box);
  };

  async function send(checking: boolean, parts?: string[]) {
    if (!active() || busy || !plan || !!pending !== checking || changes.length || plan.issues.length) return;
    if (!checking && transfer && (!parts || !('outgoing' in plan) || plan.unavailable)) return;
    const request_id = pending ?? `${kind}:${globalThis.crypto.randomUUID()}`;
    const base = { id: asset.id, asset_created_at: asset.created_at,
      reservation_id: reservation.id, expected_revision: plan.reservation.revision, review_revision: plan.revision, request_id };
    reading++;
    busy = true;
    let warning = '';
    await options.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, request_id);
        requests.remember(request_id);
        const result = await rpc.change(transfer
          ? { ...base, action: 'asset.reservation.transfer', loan_id: transfer.outgoing.id, confirmed_parts: parts! }
          : { ...base, action: 'asset.reservation.checkout' });
        const receipt = transfer ? result.transfer_resolution : result.pickup_resolution;
        if (!confirmedPickup(result, request_id, asset, !!transfer) || !receipt || receipt.state === 'stopped'
          || receipt.reservation_id !== reservation.id) throw new Error('Checkout unconfirmed.');
        // The transfer receipt needs a fresh loan snapshot before it can name the current borrower.
        if (!transfer && active()) requests.forget(request_id);
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        const rejected = failure.code === 'resource_changed' || (!transfer && ['bad_request', 'conflict'].includes(failure.code ?? ''));
        if (!checking && rejected) {
          requests.forget(request_id);
          warning = failure.copy;
        } else pending = request_id;
        return undefined;
      }
    });
    busy = false;
    if (!active()) return;
    if (pending) uncertain(checking);
    else if (warning) {
      notice('Checking the reservation again…', warning);
      await load(true, warning);
    }
  }
  node(body, 'p', 'yours-muted', transfer ? 'Checking both borrowers and the equipment…' : 'Checking the borrower and equipment…').setAttribute('role', 'status');
  void load();
  return { refresh: () => load(), dispose: () => { reading++; } };
}
