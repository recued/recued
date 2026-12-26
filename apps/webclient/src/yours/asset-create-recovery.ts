import {
  RECUED_BUILTIN_SOURCE_ID, workEntityIdFromIdempotencyKey,
  type Asset, type AssetPatch, type YoursAssetEditRequest, type YoursAssetEditResult, type YoursAssetEditReview,
  type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { changedAssetPatch } from './asset-provenance.js';
import { yoursNode } from './yours-view.js';

type Create = Extract<YoursCommand, { action: 'asset.create' }>;
interface SaveOptions {
  change(command: YoursCommand): Promise<YoursCommandResult>;
  reviewAssetEdit?(request: YoursAssetEditRequest): Promise<YoursAssetEditResult>;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  active(): boolean;
  checkLabel(): void;
  backToChat: boolean;
  holderName(id: string): string;
}

// The first create can still land after an empty read. Reuse its exact payload
// and key, then treat subsequent typing as edits to the one recovered record.
const corrections = (original: Create, current: Create, saved: Asset): AssetPatch => {
  const { idempotency_key: _key, ...draft } = current.input;
  const prior = original.input;
  // A removed optional row no longer appears in the create form. A patch
  // needs an explicit clear. Never clear defaults supplied by the server.
  const withClears = <T>(before?: Record<string, T>, after?: Record<string, T>) => {
    const values: Record<string, T | null> = { ...after };
    for (const field of Object.keys(before ?? {})) if (!Object.hasOwn(values, field)) values[field] = null;
    return values;
  };
  draft.dates = withClears(prior.dates, draft.dates);
  draft.settings = withClears(prior.settings, draft.settings);
  draft.attributes = withClears(prior.attributes, draft.attributes);
  if (prior.audience && !draft.audience) draft.audience = null;
  if (prior.belongs_to && !draft.belongs_to) draft.belongs_to = null;
  return changedAssetPatch(changedAssetPatch(draft, prior), saved);
};

const titles: Record<string, string> = {
  class_id: 'Type', audience: 'Reminder audience', holder_contact: 'Holder', belongs_to: 'Linked passport',
  sphere_override: 'Sphere', anchors: 'Places and identifiers', values: 'Value history',
};
const title = (key: string) => titles[key] ?? key.replaceAll('_', ' ').replace(/^./u, letter => letter.toUpperCase());

export function mountAssetCreateRecovery(form: HTMLFormElement, key: string, options: SaveOptions) {
  const expected = workEntityIdFromIdempotencyKey('asset', key)!;
  const panel = yoursNode(form, 'div', 'yours-save-review');
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'status');
  let original: Create | undefined;
  let seen = false;
  let review: { asset: Asset; patch: AssetPatch; plan?: YoursAssetEditReview } | undefined;
  let intent: 'check' | 'retry' | 'apply' | 'open' = 'check';

  const explain = (heading: string, description: string, focus = true) => {
    panel.hidden = false;
    panel.replaceChildren();
    yoursNode(panel, 'h3', '', heading);
    yoursNode(panel, 'p', '', description);
    if (focus) {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'center' });
    }
  };
  const action = (parent: HTMLElement, text: string, next: typeof intent) => {
    // Enter in an input always checks. Only an explicit activation can send a
    // retry or correction, with the same field validation as a normal save.
    const button = yoursNode(parent, 'button', next === 'apply' || next === 'retry' ? 'yours-primary' : '', text);
    button.type = 'button';
    button.addEventListener('click', () => {
      intent = next;
      try { form.requestSubmit(); } finally { intent = 'check'; }
    });
  };
  const invalidate = () => {
    if (!review) return;
    review = undefined;
    explain('Draft changed', 'Check the saved asset again to review your latest changes.', false);
  };
  form.addEventListener('input', invalidate);
  form.addEventListener('change', invalidate);

  const needsFullEditor = (asset: Asset, patch: AssetPatch) => asset.class_id !== original?.class_id
    || ['class_id', 'status', 'sphere_override'].some(field => Object.hasOwn(patch, field));
  const closing = (plan?: YoursAssetEditReview) => plan?.tasks.filter(t => t.effect === 'fulfilled' || t.effect === 'cancelled') ?? [];
  const present = (asset: Asset, patch: AssetPatch, changed: boolean, plan?: YoursAssetEditReview) => {
    const hasChanges = Object.keys(patch).length > 0;
    const special = needsFullEditor(asset, patch) || plan?.expands_audience;
    review = { asset, patch, plan };
    explain(changed ? 'The saved asset changed' : hasChanges ? 'Review your corrections' : 'Asset saved',
      hasChanges ? 'The original save went through. Your later changes are still in this form.'
        : 'Your asset is on file. No further changes are waiting.');
    if (hasChanges) {
      const list = yoursNode(panel, 'ul', '');
      const describe = (key: string, before: unknown, after: unknown, date = false) => {
        const show = (value: unknown) => {
          if (value == null) return 'Empty';
          if (key === 'holder_contact') return options.holderName(String(value));
          if (key === 'audience') return value === 'household' ? 'Household' : 'Only me';
          if (key === 'name' || key === 'status' || key === 'sphere_override' || key === 'class_id'
            || date) return String(value);
          return 'Provided';
        };
        const from = show(before), to = show(after);
        yoursNode(list, 'li', '', from === to ? `${title(key)} changed` : `${title(key)} · ${from} → ${to}`);
      };
      for (const [field, value] of Object.entries(patch)) {
        if (field === 'dates') {
          for (const [name, day] of Object.entries(patch.dates!)) describe(name, asset.dates[name], day, true);
        } else describe(field, asset[field as keyof Asset], value);
      }
      for (const task of closing(plan)) {
        const due = task.due_on ? ` due ${task.due_on}` : '';
        yoursNode(list, 'li', '', `${task.effect === 'fulfilled' ? 'Mark done' : 'Cancel'} · ${task.title}${due}`);
      }
      if (special) yoursNode(panel, 'p', '', plan?.expands_audience
        ? 'Use Edit asset on the saved record to review who will receive reminders.'
        : 'Use Edit asset on the saved record for changes to type, status or sphere. Check those choices here before continuing.');
    }
    const buttons = yoursNode(panel, 'div', 'yours-actions');
    if (hasChanges && !special) action(buttons, 'Apply corrections', 'apply');
    action(buttons, hasChanges ? 'Keep saved version' : options.backToChat ? 'Return to chat' : 'Open saved asset', 'open');
  };

  const save = async (current: Create): Promise<YoursCommandResult | undefined> => {
    const choice = intent;
    const initial = !original;
    original ??= current;
    if (initial || choice === 'retry') {
      try {
        const result = await options.change(original);
        if (!options.active()) return;
        if (result?.id !== expected || result.failed?.length) throw new Error('Could not confirm this asset.');
        if (initial) return result;
        seen = true;
      } catch (error) {
        if (!options.active()) return;
        const { code } = classifyRpcError(error);
        if (initial && (code === 'bad_request' || code === 'unauthorized' || code === 'forbidden')) {
          original = undefined;
          throw error;
        }
        options.checkLabel();
        explain('Save unconfirmed', 'Your server may have saved this asset. Check the save before trying again. Your edits stay here.');
        return;
      }
    }
    const previous = review;
    review = undefined;
    let saved: Asset | undefined;
    try {
      const { assets } = await options.read({ asset_id: expected, mark_shown: false });
      if (!options.active()) return;
      if (Array.isArray(assets) && !assets.length && !seen) {
        explain('No saved asset found yet', 'The first request may still arrive. Retrying sends the original details once more. You can review later changes separately.');
        action(panel, 'Retry original save', 'retry');
        return;
      }
      saved = assets[0];
      if (!Array.isArray(assets) || assets.length !== 1 || saved?.id !== expected || saved.sync_state !== 'live'
        || saved.source_id !== RECUED_BUILTIN_SOURCE_ID('asset') || saved.deleted_at != null
        || saved.source_extension_blob?.recued_asset_idempotency_key !== key
        || !Number.isFinite(saved.created_at) || !Number.isFinite(saved.updated_at) || !saved.dates || !saved.name) {
        throw new Error('Saved asset unavailable');
      }
    } catch {
      if (options.active()) explain('Could not check the save', 'Your changes are still here. Check again when the asset is available.');
      return;
    }
    seen = true;
    const patch = corrections(original, current, saved);
    // A correction to a recovered date can close a task just like Record a date.
    // Bind the displayed changes to the same review that the server will apply.
    let plan: YoursAssetEditReview | undefined;
    if (patch.dates && !needsFullEditor(saved, patch)) {
      const result = await options.reviewAssetEdit?.({ id: expected, patch }).catch(() => undefined);
      if (!options.active()) return;
      if (!result || result.saved) {
        explain('Could not review the corrections', 'Check the saved asset again when the server is available.');
        return;
      }
      if (result.review.current.some(({ path, value }) => path[0] === 'dates' && value !== (saved!.dates[path[1]!] ?? null))) {
        explain('The saved dates changed', 'Check the saved asset again before applying corrections.');
        return;
      }
      plan = result.review;
    }
    // Equal timestamps are possible. Recheck the actual fields the owner reviewed.
    const stale = !!previous && (saved.updated_at !== previous.asset.updated_at || saved.created_at !== previous.asset.created_at
      || saved.class_id !== previous.asset.class_id || plan?.revision !== previous.plan?.revision
      || JSON.stringify(patch) !== JSON.stringify(previous.patch)
      || Object.keys(patch).some(field => JSON.stringify(saved![field as keyof Asset]) !== JSON.stringify(previous.asset[field as keyof Asset])));
    if (previous && !stale) {
      if (choice === 'open') {
        if (!Object.keys(patch).length || form.ownerDocument.defaultView?.confirm('Discard your later changes and keep the saved asset?')) {
          return { id: expected, message: 'Asset saved.' };
        }
      }
      if (choice === 'apply') {
        try {
          const result = await options.change(plan ? { action: 'asset.edit', id: expected, patch,
            request_id: globalThis.crypto.randomUUID(), expected_revision: plan.revision,
            ...(closing(plan).length ? { confirm_tasks: true } : {}) } : { action: 'asset.update', id: expected, patch });
          if (result?.id === expected && !result.failed?.length) return result;
        } catch (error) {
          if (!options.active()) return;
          explain('Corrections unconfirmed', 'Check the saved version before applying your changes again.');
          throw error;
        }
        explain('Corrections unconfirmed', 'Check the saved version before applying your changes again.');
        return;
      }
    }
    present(saved, patch, stale, plan);
  };
  return { save, pending: () => !!original };
}
