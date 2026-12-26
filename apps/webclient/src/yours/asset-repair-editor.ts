import {
  RpcError, YOURS_REPAIR_NOTE_LIMIT, type FileAttachmentSelection, type Asset, type YoursAssetLoan, type YoursAssetRepairHold, type YoursCommandResult,
  type YoursRepairReview, type YoursRepairSave,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { bookedNames, moveButton, moveTag } from './asset-move-view.js';
import { createDamageFields, type RepairPhotoPicker } from './asset-repair-hold.js';
import { repairBookings, repairChanges, repairDetails } from './asset-repair-view.js';
import { confirmedRepair, type AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  asset: Asset;
  loan?: YoursAssetLoan;
  hold?: YoursAssetRepairHold;
  form: HTMLFormElement;
  files?: RepairPhotoPicker;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  dirty(changed: boolean): void;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountRepairEditor(opts: Options) {
  const { form, asset, hold, active, requests, rpc } = opts;
  form.dataset.yoursRepair = '';
  const heading = form.querySelector('h2')!;
  const doc = form.ownerDocument;
  const abort = new AbortController();
  const body = node(form, 'div', 'repair-body');
  const fields = doc.createElement('div');
  fields.className = 'repair-fields';
  const damage = hold ? undefined : createDamageFields(doc, {
    target: asset, files: opts.files, signal: abort.signal, changed: update, showIcon: true,
  });
  let note: HTMLTextAreaElement;
  if (damage) {
    fields.append(damage.fields);
    note = damage.description;
  } else {
    note = node(node(fields, 'label', '', 'What did you check?'), 'textarea', '');
    note.maxLength = YOURS_REPAIR_NOTE_LIMIT;
    note.rows = 3;
    note.addEventListener('input', update);
  }
  note.placeholder = hold ? 'Describe the repair and your checks' : 'What needs repair?';
  let choice: 'keep' | 'return' | undefined;
  let plan: YoursRepairReview | undefined;
  let changes: string[] = [];
  let save: HTMLButtonElement | undefined;
  let rejectedPhoto: { selection: FileAttachmentSelection; message: string } | undefined;
  let pending: string | undefined;
  let busy = false;
  let reading = 0;

  const focus = (target: HTMLElement) => {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  };
  function update() {
    if (rejectedPhoto && damage?.photo !== rejectedPhoto.selection) {
      rejectedPhoto = undefined;
      body.querySelector('[data-photo-error]')?.remove();
    }
    const text = note.value.trim();
    opts.dirty(!!(text || choice || damage?.photo));
    if (!plan || !save) return;
    const ask = !hold && plan.loan?.can_return;
    const tag = moveTag(plan.asset);
    save.textContent = hold ? `Clear hold on ${tag}` : !ask ? `Pause lending on ${tag}`
      : choice === 'return' ? `Return and hold ${tag}` : choice === 'keep' ? `Hold ${tag} only` : 'Choose a return option';
    save.disabled = !text || !!ask && !choice || !!rejectedPhoto || !!damage?.photo && !plan.can_attach_photo;
  }
  function back() {
    if (!busy && (!(note.value.trim() || choice || damage?.photo) || doc.defaultView?.confirm('Discard your repair draft?'))) opts.close();
  }
  function alert(title: string, words: string[]) {
    const box = node(body, 'div', 'repair-alert');
    box.setAttribute('role', 'status');
    node(box, 'strong', '', title);
    for (const text of words) node(box, 'p', '', text);
    return box;
  }
  function draw(current: YoursRepairReview, warning?: string) {
    save = undefined;
    body.replaceChildren();
    heading.textContent = hold ? 'Return to service' : current.loan?.can_return ? 'Return with damage' : 'Report damage';
    if (changes.length) alert('The repair details changed', changes);
    else if (warning && !rejectedPhoto) alert('Repair not saved', [warning]);
    if (rejectedPhoto) alert('Check the damage photo', [rejectedPhoto.message]).dataset.photoError = '';
    const grid = node(body, 'div', 'repair-grid');
    repairDetails(grid, current, fields, {
      files: opts.files, signal: abort.signal, selected: choice, choose(value) { choice = value; update(); },
    });
    const panel = node(grid, 'div', 'kit-panel');
    repairBookings(panel, current, !!hold);
    if (!current.can_attach_photo && damage?.photo)
      node(panel, 'p', 'repair-alert', 'Photos are unavailable. Remove the photo or try again later.');
    const actions = node(panel, 'div', 'repair-actions');
    moveButton(actions, 'Back', back);
    if (changes.length) moveButton(actions, `Review ${moveTag(current.asset)}`, () => {
      changes = []; draw(current); focus(heading);
    }, true);
    else save = moveButton(actions, '', () => { void send(); }, true);
    update();
  }
  function unavailable(detail: string, retry: boolean) {
    save = undefined;
    body.replaceChildren();
    const box = alert('Couldn’t review repair', [detail]);
    if (retry) moveButton(box, 'Try again', () => { void load(true); }, true);
    moveButton(box, 'Back to Lending', back);
    if (note.value || damage?.photo) body.append(fields);
    focus(box);
  }
  async function load(force = false, warning?: string) {
    if (!active() || pending || busy) return;
    const id = ++reading;
    try {
      const next = (await rpc.read({ asset_id: asset.id, review_repair: true, mark_shown: false })).repair_review;
      if (id !== reading || !active()) return;
      if (!next?.revision || next.asset.id !== asset.id || next.asset.created_at !== asset.created_at)
        return unavailable('This item is unavailable. Refresh the asset and check that the server supports repair reviews.', true);
      if (next.hold?.id !== hold?.id)
        return unavailable(next.hold ? 'A different repair hold is active. Open it from Lending.' : 'This hold has already been cleared.', false);
      const changed = next.revision !== plan?.revision;
      if (!changed && !force && body.querySelector('.repair-grid')) return;
      if (changed) {
        changes = repairChanges(plan ?? opts, next);
        if (plan && (plan.loan?.id !== next.loan?.id || plan.loan?.can_return !== next.loan?.can_return)) choice = undefined;
      }
      plan = next;
      draw(next, warning);
      if (changes.length || force) focus(body);
    } catch (error) {
      if (active() && id === reading) unavailable(classifyRpcError(error).copy, true);
    }
  }
  function waiting(checking: boolean) {
    heading.textContent = 'Check repair';
    body.replaceChildren();
    const box = alert(checking ? 'Still waiting for confirmation' : 'The reply didn’t arrive', [
      bookedNames([plan!.asset]), 'Keep this item out of circulation. Checking confirms the saved change or stops the request if it hasn’t arrived.',
    ]);
    moveButton(box, 'Check repair', () => { void send(); }, true);
    moveButton(box, 'Leave and check later', opts.close);
    focus(box);
  }
  async function send() {
    if (!active() || busy || !plan || changes.length) return;
    if (!pending && (!save || save.disabled || !note.value.trim())) return;
    const request_id = pending ?? `repair:${globalThis.crypto.randomUUID()}`;
    const checking = !!pending;
    const base = { action: 'asset.repair.save', asset_id: asset.id, asset_created_at: asset.created_at,
      request_id, review_revision: plan.revision, note: note.value.trim() } as const;
    const photo = damage?.read()?.photo;
    const command: YoursRepairSave = hold ? { ...base, mode: 'recheck', hold_id: hold.id }
      : plan.loan?.can_return && choice ? { ...base, mode: choice, loan_id: plan.loan.id, photo }
      : { ...base, mode: 'report', photo };
    busy = true;
    reading++;
    let warning = '';
    await opts.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, request_id);
        requests.remember(request_id);
        const result = await rpc.change(command);
        const receipt = result.repair_resolution;
        if (!confirmedRepair(result, request_id, asset) || !receipt || receipt.state === 'stopped' || receipt.mode !== command.mode
          || (hold && receipt.hold_id !== hold.id) || ('loan_id' in command && receipt.loan?.id !== command.loan_id))
          throw new Error('Unconfirmed repair');
        if (active()) requests.forget(request_id);
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        const code = failure.code ?? '';
        if (!checking && ['bad_request', 'resource_changed', 'conflict', 'file_not_found', 'file_selection_changed'].includes(code)) {
          requests.forget(request_id);
          warning = failure.copy;
          if (damage?.photo && (code === 'file_not_found' || code === 'file_selection_changed'
            || error instanceof RpcError && error.details?.field === 'damage_photo')) {
            rejectedPhoto = { selection: damage.photo, message: warning };
          }
        } else pending = request_id;
        return undefined;
      }
    });
    busy = false;
    if (!active()) return;
    if (pending) { opts.dirty(false); waiting(checking); }
    else if (warning) {
      save = undefined;
      body.replaceChildren();
      node(body, 'p', 'yours-muted', 'Checking the repair again…');
      await load(true, warning);
    }
  }

  node(body, 'p', 'yours-muted', 'Checking equipment and reservations…').setAttribute('role', 'status');
  void load();
  return { refresh: () => load(), dispose: () => { reading++; abort.abort(); } };
}
