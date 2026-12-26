import {
  assetLinkDifference, assetLinkIdentity, type Asset, type AssetLinkIdentity, type AssetLinkReview,
  type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { mountAssetPicker } from './asset-picker.js';
import type { AssetRequests } from './asset-requests.js';
import { yoursNode as node } from './yours-view.js';

interface LinkEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  remove?: AssetLinkIdentity;
  snapshot: YoursSnapshot;
  requests: AssetRequests;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  changed(): void;
}

const reference = (item: AssetLinkIdentity) => `Record ${item.id.slice(-8)}`;
export const assetLinkName = (item: AssetLinkIdentity) => `${item.name} · ${item.serial_number || reference(item)}`;
const same = (a: AssetLinkIdentity, b: AssetLinkIdentity) => a.id === b.id && a.created_at === b.created_at
  && a.name === b.name && a.status === b.status && a.serial_number === b.serial_number && a.place === b.place;

function identity(host: HTMLElement, label: string, record: AssetLinkIdentity) {
  host.replaceChildren();
  node(host, 'p', 'record-caption', label);
  node(host, 'h3', '', record.name);
  node(host, 'span', 'record-number', record.serial_number ? `Serial ${record.serial_number}` : reference(record));
  const status = record.status.charAt(0).toUpperCase() + record.status.slice(1);
  node(host, 'p', 'yours-muted', [status, record.place, record.serial_number && reference(record)].filter(Boolean).join(' · '));
}

export function mountAssetLinkEditor(options: LinkEditor) {
  const { form, actions, asset, remove, snapshot, requests, active } = options;
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const initial = assetLinkIdentity(asset);
  let target = remove;
  let review: AssetLinkReview | undefined;
  let pending: string | undefined;
  let reading = false;
  let generation = 0;
  let message = '';
  let needsReview = false;

  form.dataset.yoursAssetLinks = '';
  const header = node(form, 'header', 'record-heading');
  node(header, 'span', 'record-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
  const title = form.querySelector('h2')!;
  title.tabIndex = -1;
  header.append(title);
  const description = node(header, 'p', 'yours-muted');
  const stage = node(header, 'span', 'record-stage');
  const grid = node(form, 'div', 'record-grid');
  const source = node(grid, 'div', 'record-card');
  const current = node(source, 'div', 'record-identity');
  identity(current, 'Current record', initial);
  node(source, 'p', 'record-history', 'Both records keep their own history, loans and reminders. Parts and contracts stay where they are.');
  const panel = node(grid, 'div', 'record-card');
  const notice = node(panel, 'p', 'record-alert');
  notice.tabIndex = -1;
  notice.setAttribute('role', 'status');
  const entry = node(panel, 'div', 'record-entry');
  const hint = (candidate: Asset) => {
    const kind = snapshot.asset_links?.find(link => link.record.id === candidate.id)?.kind;
    const link = kind === 'merged' ? 'Merge history' : kind ? 'Already linked' : undefined;
    const relation = candidate.id === asset.belongs_to ? 'Current parent' : candidate.belongs_to !== asset.id
      ? undefined : candidate.retirement === 'part' ? 'Part of this asset' : 'Contract for this asset';
    return [link, relation].filter(Boolean).join(' · ');
  };
  const picker = !remove ? mountAssetPicker(entry, {
    id: 'same-thing', label: 'Other record', explicitChoice: true, parentForm: form,
    assets: snapshot.assets, classes: snapshot.classes, read: options.read, hint,
    allowed: candidate => candidate.id !== asset.id,
    onChange: (_selection, candidate) => {
      ++generation;
      reading = false;
      target = candidate && assetLinkIdentity(candidate);
      message = '';
      options.changed();
      paint();
    },
    onInput: () => { options.changed(); },
  }) : undefined;
  const chosen = node(entry, 'p', 'record-chosen');
  chosen.setAttribute('role', 'status');
  const comparison = node(panel, 'div', 'record-identity');
  const outcome = node(panel, 'p', 'record-outcome');
  const confirmation = node(panel, 'label', 'record-confirm');
  const checkbox = node(confirmation, 'input', '');
  checkbox.type = 'checkbox';
  checkbox.onchange = () => { options.changed(); paintActions(); };
  node(confirmation, 'span', '', 'I checked the different serial numbers. These records describe the same item.');
  const changeChoice = node(actions, 'button', '', 'Change choice');
  changeChoice.type = 'button';
  changeChoice.onclick = () => {
    ++generation;
    reading = needsReview = false;
    message = '';
    target = review = undefined;
    picker?.setValue(null);
    paint();
    entry.querySelector('input')?.focus();
  };
  actions.append(submit);
  panel.append(actions);

  const validChoice = () => !!target && picker?.getValue()?.id === target.id && picker.getQuery() === target.name;
  const blocked = () => !!review && review.kind !== (remove ? 'linked' : 'unlinked');
  function paintActions() {
    const choosing = !remove && !review;
    submit.textContent = pending ? 'Check link' : reading ? 'Checking…' : choosing ? 'Review link'
      : needsReview || !review ? 'Review again' : remove ? 'Remove link' : 'Link records';
    submit.hidden = !pending && blocked();
    submit.disabled = reading || (!pending && (blocked() || (choosing && !validChoice()) || (!confirmation.hidden && !checkbox.checked)));
    cancel.textContent = pending ? 'Leave' : 'Cancel';
    changeChoice.hidden = !!remove || choosing || !!pending;
  }
  function paint() {
    const choosing = !remove && !review;
    title.textContent = pending ? 'Check this link' : remove ? 'Remove the link?' : choosing ? 'Link records' : 'Review link';
    description.textContent = pending ? 'Check what happened before making another change.'
      : remove ? 'Only the connection between these two records will be removed.'
      : choosing ? 'Choose another record for the same item. You’ll review both before linking.'
      : 'Check both records before linking them.';
    stage.textContent = pending ? 'Unconfirmed' : remove ? 'Review' : choosing ? '1 of 2 · Choose' : '2 of 2 · Review';
    notice.hidden = !message;
    notice.textContent = message;
    entry.hidden = !choosing;
    chosen.textContent = target ? `Chosen · ${assetLinkName(target)}${target.place ? ' · ' + target.place : ''}` : 'Choose a record from the matches.';
    identity(current, 'Current record', review?.asset ?? initial);
    comparison.hidden = choosing;
    if (!choosing && target) identity(comparison, 'Other record', review?.other ?? target);
    const different = !!review && !remove && assetLinkDifference(review);
    confirmation.hidden = !different || !!pending || needsReview || blocked();
    if (confirmation.hidden) checkbox.checked = false;
    outcome.hidden = choosing || !review;
    outcome.classList.toggle('record-caution', different && !pending && !blocked());
    if (review) {
      const text = pending ? 'Checking confirms the saved change or stops the request if it hasn’t arrived.'
        : review.kind === 'merged' ? 'These records share merge history. It cannot be removed.'
        : blocked() ? remove ? 'This link no longer exists.' : 'These records are already linked.'
        : remove ? 'Both records will still be available.'
        : different ? 'These serial numbers differ.'
        : review.asset.serial_number && review.other.serial_number ? 'The serial numbers match.'
        : 'A serial number is missing. Check the record references and locations.';
      const relation = review.relationship;
      outcome.textContent = relation && !pending ? `${text} The other record will stay a ${relation} of this asset.` : text;
    }
    paintActions();
  }
  function focus(node: HTMLElement) {
    node.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'start' });
  }

  async function load(background = false, reason = '') {
    if (!target || pending || reading || !active()) return;
    const selected = target;
    const version = ++generation;
    reading = true;
    paintActions();
    try {
      const snapshot = await options.read({ asset_id: asset.id, review_asset_link: selected.id, mark_shown: false });
      if (!active() || version !== generation) return;
      const next = snapshot.asset_link_review;
      if (!next || !next.revision || next.asset.id !== asset.id || next.other.id !== selected.id
        || next.asset.created_at !== asset.created_at || next.other.created_at !== selected.created_at) {
        message = 'These records could not be verified. Reopen the asset with an updated server.';
        needsReview = true;
        return;
      }
      if (background && next.revision === review?.revision) return;
      const changed = review ? next.revision !== review.revision : !same(next.asset, initial) || !same(next.other, selected);
      needsReview = changed || !!reason;
      message = reason || (changed ? 'A record or link changed. Review the latest details again.' : '');
      checkbox.checked = false;
      review = next;
      target = next.other;
    } catch (cause) {
      if (!active() || version !== generation) return;
      message = classifyRpcError(cause).copy;
      needsReview = true;
    } finally {
      if (active() && version === generation) {
        reading = false;
        paint();
        if (!background) focus(message ? notice : title);
      }
    }
  }

  async function save() {
    if (reading || !active() || submit.disabled || submit.hidden) return;
    if (pending) {
      const request = pending;
      await options.write(async () => {
        try {
          const result = await requests.check(options.change, request);
          if (result.link_resolution !== 'stopped') return result;
          pending = undefined;
        } catch {
          message = 'The link could not be checked. Try again when connected.';
        }
      });
      if (!active()) return;
      if (!pending) return load(false, 'The original request was stopped. It made no changes. Review again before saving.');
    } else if (!review || needsReview) {
      if (!remove && !review && !validChoice()) return;
      return load();
    } else {
      const request_id = `link:${globalThis.crypto.randomUUID()}`;
      const command: YoursCommand = { action: 'asset.record_link', asset_id: asset.id, other_id: review.other.id,
        operation: remove ? 'remove' : 'link', expected_revision: review.revision, request_id,
        ...(checkbox.checked ? { confirmed_difference: true } : {}) };
      let stale = false;
      await options.write(async () => {
        requests.remember(request_id);
        try {
          const result = await options.change(command);
          if (result.id !== asset.id || result.link_resolution !== (remove ? 'removed' : 'linked'))
            throw new Error('Missing link confirmation.');
          requests.forget(request_id);
          return result;
        } catch (cause) {
          const error = classifyRpcError(cause);
          if (error.connectionCaused || error.kind === 'cancelled' || error.code === 'unavailable' || !error.code) {
            pending = request_id;
            options.changed();
            message = remove ? 'Removal unconfirmed. The link may have been removed.' : 'Link unconfirmed. The link may have been saved.';
          } else {
            requests.forget(request_id);
            stale = error.code === 'resource_changed';
            message = error.copy;
          }
        }
      });
      if (!active()) return;
      if (stale) return load(false, 'A record or link changed. Review the latest details again.');
    }
    paint();
    focus(notice);
  }

  paint();
  if (remove) void load();
  return { picker, save, pending: () => !!pending, refresh: async () => {
    if (review || remove) await load(true);
  } };
}
