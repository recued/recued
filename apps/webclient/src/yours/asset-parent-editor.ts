import type {
  Asset, YoursAssetEditRequest, YoursAssetEditResult, YoursAssetEditReview, YoursCommand, YoursCommandResult,
  YoursParentAsset, YoursParentSettings, YoursReadRequest, YoursSnapshot,
} from '@recued/contracts';
import { yoursParentSettings } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { mountAssetPicker } from './asset-picker.js';
import { bookingDays } from './asset-reservation-calendar.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Parent = YoursParentAsset | null;
type Check = Extract<YoursCommand, { action: 'asset.parent.resolve' }>;

interface ParentEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  snapshot: YoursSnapshot;
  active(): boolean;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  review?(request: YoursAssetEditRequest): Promise<YoursAssetEditResult>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  changed(dirty: boolean): void;
  clear(): void;
  close(): void;
}

export const assetWithSerial = (asset: YoursParentAsset) =>
  asset.serial_number ? `${asset.name} · ${asset.serial_number}` : asset.name;
const describe = (asset: Parent) => asset ? assetWithSerial(asset) : 'No parent';
const same = (a: Parent, b: Parent) => a?.id === b?.id && a?.created_at === b?.created_at &&
  a?.name === b?.name && a?.serial_number === b?.serial_number;
const parentOf = (asset: Asset, snapshot: YoursSnapshot) =>
  snapshot.related_assets.find(row => row.id === asset.belongs_to) ?? null;
const closingTasks = (review: YoursAssetEditReview) =>
  review.tasks.filter(task => task.effect === 'cancelled' || task.effect === 'fulfilled');
const reminder = (s: YoursParentSettings) => s.audience === 'household' ? 'Household' : 'Only you';
const place = (s: YoursParentSettings) => s.places.join(', ') || 'No place set';

function settings(host: HTMLElement, after: YoursParentSettings, before = after, destinations?: string[]) {
  const fact = (label: string, prior: string, next: string, inherited: boolean) => {
    const row = node(host, 'div', 'parent-fact');
    node(row, 'span', 'parent-label', label);
    const value = node(row, 'div', '');
    if (prior !== next) node(value, 'span', 'yours-muted', `${prior} → `);
    node(value, 'strong', '', next);
    if (inherited) node(value, 'span', 'yours-muted', ' · inherited');
  };
  fact('Reminders', reminder(before), reminder(after), after.inherited_audience);
  if (after.audience === 'household' && destinations) {
    node(host, 'p', 'parent-delivery', destinations.length
      ? `Household reminders can go to ${destinations.join(', ')}.`
      : 'Only you receive reminders until a household destination is connected.');
  }
  fact('Place', place(before), place(after), after.inherited_place);
}

function effects(host: HTMLElement, review: YoursAssetEditReview) {
  const { before, after, affected } = review.parent_change!;
  settings(host, after, before, review.destinations);
  if (affected.length) {
    const list = node(host, 'div', 'parent-parts');
    node(list, 'strong', '', `${affected.length} ${affected.length === 1 ? 'part also changes' : 'parts also change'}`);
    for (const row of affected) {
      const fields = [row.audience_changed && 'reminders', row.place_changed && 'place'].filter(Boolean);
      node(list, 'p', '', `${describe(row.asset)} · ${fields.join(' and ')}`);
    }
  }
  for (const task of closingTasks(review)) node(host, 'p', '', `${task.title} will be ${task.effect}.`);
}

export function mountParentEditor(options: ParentEditor) {
  const { form, actions, asset, snapshot, active } = options;
  const { id } = asset;
  const original = parentOf(asset, snapshot);
  let current: Parent = original;
  let savedSettings = yoursParentSettings(asset);
  let child: YoursParentAsset = asset;
  // Undefined means untouched. Null is the owner's explicit removal.
  let draft: Parent | undefined;
  let holds = snapshot.asset_loans?.kit_holds ?? [];
  let review: YoursAssetEditReview | undefined;
  let pending: Check | undefined;
  let resolved: YoursCommandResult['parent_resolution'];
  let changed = false;
  let confirming = false;
  let reading = false;
  let failure = '';
  let generation = 0;

  form.dataset.yoursParent = '';
  const header = node(form, 'div', 'parent-title');
  node(header, 'span', 'parent-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
  const title = form.querySelector('h2')!;
  header.append(title);
  const subject = node(header, 'p', '', describe(asset));
  const card = node(form, 'div', 'parent-card');
  const notice = node(card, 'div', 'parent-notice');
  notice.tabIndex = -1;
  notice.setAttribute('role', 'status');
  const choice = node(card, 'div', 'parent-choice-panel');
  const entry = node(choice, 'div', 'parent-entry');
  const picker = mountAssetPicker(entry, {
    id: 'yours-parent', label: 'Parent asset', value: asset.belongs_to, parentForm: form,
    assets: [...snapshot.assets, ...snapshot.related_assets], classes: snapshot.classes, read: options.read,
    allowed(candidate, known) {
      const assets = new Map(known.map(row => [row.id, row]));
      const seen = new Set([id]);
      for (let row: Asset | undefined = candidate; row; row = row.belongs_to ? assets.get(row.belongs_to) : undefined) {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
      }
      return ['live', 'stale_unreachable'].includes(candidate.sync_state);
    },
    onChange: (selection, hit) => { if (!selection || hit) choose(hit ?? null); },
  });
  const input = entry.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
  const help = node(entry, 'p', 'yours-muted', 'Search by name, serial number or place. Choose the asset this belongs to.');
  help.id = 'yours-parent-help';
  input.setAttribute('aria-describedby', help.id);
  const remove = node(entry, 'button', 'yours-quiet', 'Remove parent');
  remove.type = 'button';
  remove.onclick = () => { picker.setValue(null); choose(null); };
  const pair = node(choice, 'div', 'parent-pair');
  pair.setAttribute('aria-live', 'polite');
  const overview = node(card, 'div', 'parent-overview');
  overview.setAttribute('aria-live', 'polite');
  const kits = node(card, 'div', 'parent-kits');
  const submit = actions.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('[type=button]')!;
  const keep = node(actions, 'button', '', 'Keep current parent');
  keep.type = 'button';
  keep.onclick = options.close;
  const back = node(actions, 'button', '', 'Edit choice');
  back.type = 'button';
  back.onclick = () => { confirming = false; paint(); input.focus(); };
  card.append(actions);

  // The shared picker selects on pointerdown. On touch, the synthesized click
  // can land on a button that moved into the collapsed list's place.
  let picking = false;
  const typing = () => picker.getQuery() !== (picker.getValue()?.label ?? '');
  form.addEventListener('pointerdown', event => {
    const target = event.target as Element;
    picking = !!target.closest('[role=option]') || (submit.contains(target) && !pending && typing());
  }, true);
  form.addEventListener('click', event => {
    if (picking && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); }
    picking = false;
  }, true);
  form.addEventListener('keydown', event => {
    picking = false;
    if (event.target !== input || event.key !== 'Enter' || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    if (typing()) form.requestSubmit();
  });

  function paint() {
    subject.textContent = describe(child);
    const plan = review?.parent_change;
    const dirty = draft !== undefined && draft?.id !== current?.id;
    const share = review?.expands_audience;
    const sensitive = changed || share || !!(review && closingTasks(review).length);
    options.changed(dirty || !!pending);
    entry.hidden = confirming || !!pending;
    remove.hidden = !current || draft === null;
    keep.hidden = !!pending || !(changed || confirming);
    cancel.hidden = confirming || !!resolved;
    back.hidden = !confirming;
    submit.disabled = reading || (!pending && (!plan || !dirty));
    submit.textContent = pending ? failure ? 'Check again' : 'Check parent'
      : confirming ? share ? 'Share and save' : draft ? 'Move asset' : 'Remove parent'
        : dirty && sensitive ? 'Review change' : 'Save parent';

    notice.replaceChildren();
    const explain = (heading: string, detail: string) => {
      node(notice, 'strong', '', heading);
      node(notice, 'p', '', detail);
    };
    if (pending) explain('Did the change save?', 'Check the saved parent before trying again. This also stops the request if it has not saved yet.');
    else if (confirming) explain(share ? 'Share reminders with your household?' : 'Review the change',
      `${describe(child)} ${draft ? `will belong to ${describe(plan!.to)}` : `will be removed from ${describe(current)}`}.`);
    else if (resolved === 'saved') explain('Your change saved.', same(current, draft ?? null)
      ? 'The saved parent still matches your choice.' : 'The parent changed again after your save.');
    else if (resolved === 'stopped') explain('The request was stopped.', 'It cannot change the parent later. Review the current assignment before trying again.');
    else if (changed) explain('The saved details changed.', original
      ? `${describe(asset)} belonged to ${describe(original)} when you opened this page. Check the current details below.`
      : `${describe(asset)} had no parent when you opened this page. Check the current details below.`);
    if (failure) node(notice, 'p', 'parent-error', failure);
    notice.hidden = !notice.childElementCount;

    pair.replaceChildren();
    overview.replaceChildren();
    const slot = (label: string, value: string, selected = false) => {
      const row = node(pair, 'div', selected ? 'parent-slot parent-choice' : 'parent-slot');
      node(row, 'span', 'parent-label', label);
      node(row, 'strong', '', value);
    };
    slot('Current parent', describe(current));
    if (draft !== undefined && (dirty || pending)) {
      const label = pending ? 'Requested parent' : !plan ? 'Your choice' : resolved === 'saved' && !confirming ? 'Your earlier choice' : 'Selected parent';
      slot(label, describe(draft), true);
    }
    node(overview, 'h3', '', pending ? 'Last known settings' : dirty && plan ? 'After saving' : 'Current settings');
    if (reading) node(overview, 'p', 'yours-muted', 'Checking saved details…');
    else if (plan && dirty) effects(overview, review!);
    else settings(overview, savedSettings);

    kits.replaceChildren();
    if (holds.length) {
      node(kits, 'strong', '', 'Existing kit bookings stay in place');
      for (const hold of holds) node(kits, 'p', '', `${hold.kit_name} · ${hold.kind === 'reservation'
        ? bookingDays(hold) : hold.due_on ? `On loan until ${yoursCalendarDate(hold.due_on)}` : 'On loan'}`);
    }
    if (dirty && plan) {
      const note = node(overview, 'div', 'parent-fact');
      node(note, 'span', 'parent-label', 'Kit membership');
      node(note, 'p', '', 'New kit bookings use this assignment. Existing reservations keep their parts.');
    }
    kits.hidden = !kits.childElementCount;
  }

  function choose(next: Parent) {
    options.clear();
    draft = next;
    resolved = undefined;
    review = undefined;
    void load(false);
  }

  // The preview itself reads the current parent. A refresh also needs the
  // latest asset if there is no draft or the proposed parent disappeared.
  async function load(reread: boolean, check?: Check) {
    const version = ++generation;
    const live = () => active() && version === generation;
    const previous = review;
    review = undefined;
    confirming = false;
    reading = true;
    failure = '';
    paint();
    try {
      if (check) {
        const result = await options.change(check);
        if (!live()) return;
        if (!result.parent_resolution) throw new Error('Could not confirm the save.');
        resolved = result.parent_resolution;
      }
      if (reread) {
        const fresh = await options.read({ asset_id: id, mark_shown: false });
        if (!live()) return;
        const row = fresh.assets.find(item => item.id === id);
        if (!row || row.deleted_at != null || row.created_at !== asset.created_at)
          throw new Error('This asset is no longer available. Return to Assets to check it.');
        const parent = parentOf(row, fresh);
        if (row.belongs_to && !parent) throw new Error('The current parent could not be read. Try Refresh.');
        changed ||= !same(current, parent) || !same(child, row) || !!check;
        current = parent;
        child = row;
        savedSettings = yoursParentSettings(row);
        holds = fresh.asset_loans?.kit_holds ?? [];
        if (check) pending = undefined;
        if (draft === undefined && !typing())
          picker.setValue(parent && { id: parent.id, label: parent.name });
      }
      if (draft === undefined || draft?.id === current?.id) return;
      const result = await options.review?.({ id, patch: { belongs_to: draft?.id ?? null } });
      if (!live()) return;
      const plan = result && !result.saved ? result.review : undefined;
      const move = plan?.parent_change;
      if (!move || move.asset.id !== id || move.asset.created_at !== asset.created_at || move.to?.id !== draft?.id)
        throw new Error('The parent change could not be verified. Reload Yours and try again.');
      changed ||= !same(current, move.from) || !same(child, move.asset) || !!previous && previous.revision !== plan.revision;
      current = move.from;
      child = move.asset;
      savedSettings = move.before;
      holds = move.kit_holds;
      if (!same(draft, move.to))
        throw new Error(`${describe(draft)} changed to ${describe(move.to)}. Select the parent again to verify it.`);
      review = plan;
    } catch (cause) {
      if (live()) failure = pending ? 'The save could not be checked. Check again when connected.'
        : cause instanceof Error ? cause.message : 'Could not check this change. Try Refresh.';
    } finally {
      if (live()) { reading = false; paint(); }
    }
  }

  const refresh = async () => {
    if (!pending) await load(true);
  };
  async function save() {
    if (reading) return;
    if (pending) {
      await options.write(async () => { await load(true, pending); return undefined; });
    } else {
      const selected = picker.read(false);
      if (!review || !review.parent_change || draft === undefined || selected !== (draft?.id ?? null) || draft?.id === current?.id) return;
      const { expands_audience, revision } = review;
      const tasks = closingTasks(review).length > 0;
      if (!confirming && (changed || expands_audience || tasks)) {
        confirming = true;
        paint();
        notice.focus();
        return;
      }
      const request_id = `parent:${globalThis.crypto.randomUUID()}`;
      await options.write(async () => {
        try {
          return await options.change({ action: 'asset.edit', id, patch: { belongs_to: selected },
            expected_revision: revision, request_id, ...(expands_audience && { confirm_household: true }),
            ...(tasks && { confirm_tasks: true }) });
        } catch (cause) {
          if (!active()) return;
          const error = classifyRpcError(cause);
          if (error.kind === 'in_doubt' || error.kind === 'unresponsive' || error.kind === 'offline') {
            pending = { action: 'asset.parent.resolve', id, parent_id: selected, request_id };
            confirming = false;
            review = undefined;
          } else if (error.code === 'resource_changed') {
            changed = true;
            await load(true);
          } else throw cause;
        }
      });
    }
    if (!active()) return;
    paint();
    if (!notice.hidden) notice.focus();
  }
  paint();
  return { picker, refresh, save, pending: () => !!pending, needsRefresh: () => changed || !!pending || !!failure };
}
