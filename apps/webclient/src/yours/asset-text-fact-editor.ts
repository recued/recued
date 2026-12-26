import {
  ASSET_CHAT_CONVERSATION, ASSET_EXPECTED_PATTERNS, ASSET_IDENTIFYING_FIELD_NOTE, BODY_CLASS_ID, BODY_RANGES_SETTING, PURSUIT_CLASS_ID,
  assetFactBasis, assetFactDestinations, assetFactPath, assetFactValue, isAssetDate, isFactKey, isScalarFact,
  type Asset, type AssetFactEditGroup, type AssetPatch, type YoursAssetEditRequest, type YoursAssetEditResult,
  type YoursAssetEditReview, type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import type { AssetRequests } from './asset-requests.js';
import { yoursChoice, yoursDisclosure, yoursInput, yoursNode as node } from './yours-view.js';
import { bodySettingName } from './body-setting-words.js';
import { factKey, factName } from './fact-words.js';
import { clearYoursFieldErrors, yoursFieldError } from './yours-field-errors.js';
import { yoursCalendarDate } from './yours-dates.js';

interface FactEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  field?: string;
  group: AssetFactEditGroup;
  requests: AssetRequests;
  review?(request: YoursAssetEditRequest): Promise<YoursAssetEditResult>;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  changed(): void;
  close(refresh: boolean): void;
  date(asset: Asset, field: string, draft?: string): void;
  label(button: HTMLButtonElement, text: string): void;
  target(path: string): void;
}

const typeOf = (value: unknown) => typeof value === 'number' ? 'Number' : typeof value === 'boolean' ? 'Boolean' : 'Text';
const words = (value: unknown) => value === undefined ? 'Not set' : value === null ? 'Unknown' : value === '' ? 'Empty text' : String(value);
const editable = (group: AssetFactEditGroup, key: string, value: unknown) => isFactKey(key) && (group === 'identity'
  || (isScalarFact(value) && !(group === 'settings' && ['nationality', 'valid_for', ASSET_CHAT_CONVERSATION, ASSET_EXPECTED_PATTERNS, BODY_RANGES_SETTING].includes(key))));
export const factRole = (path: string, value: unknown) => path.startsWith('dates.') ? 'Calendar date'
  : path.startsWith('settings.') ? 'Setting' : path.startsWith('attributes.') ? value === null || !isScalarFact(value) ? 'Fact' : `${typeOf(value)} fact`
  : path === 'holder_contact' ? 'Contact' : 'Identifying field';
/** A field's name here is its name on the page: a Body's settings have their own (D-339 §3.1). */
const bodySetting = (asset: Asset, group: AssetFactEditGroup | 'dates') => group === 'settings' && asset.class_id === BODY_CLASS_ID;
const fieldName = (asset: Asset, group: AssetFactEditGroup | 'dates', key: string) => bodySetting(asset, group) ? bodySettingName(key) : factName(key);
const closes = (task: YoursAssetEditReview['tasks'][number]) => task.effect === 'fulfilled' || task.effect === 'cancelled';

export const mountAssetTextFactEditor = (options: FactEditor) => {
  const { form, actions, active, requests } = options;
  let { asset, group, field } = options;
  let customKey = false;
  let latest: Asset | undefined;
  let decision: YoursAssetEditReview | undefined;
  let pending: string | undefined;
  let notice = '';
  let reading = 0;
  let writing = false;
  let original = field ? assetFactValue(asset, group, field) : undefined;

  form.dataset.yoursTextFact = '';
  const heading = form.querySelector('h2')!;
  const grid = node(form, 'div', 'text-fact-grid');
  const context = node(grid, 'div', 'text-fact-card');
  const identity = node(context, 'div', 'text-fact-identity');
  node(identity, 'span', 'text-fact-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
  const title = node(identity, 'h3', '');
  const serial = node(identity, 'span', 'text-fact-number');
  const saved = node(context, 'div', 'text-fact-saved');
  const body = node(grid, 'div', 'text-fact-card');
  const name = yoursInput(body, 'Fact name', 'fact-name', field ? fieldName(asset, group, field) : '', changed);
  name.required = true;
  name.placeholder = 'e.g. Case location';
  const match = node(body, 'div', 'text-fact-match');
  match.setAttribute('aria-live', 'polite');
  const kind = yoursChoice(body, 'Value type', 'fact-type', [['Text', 'Text'], ['Number', 'Number'], ['Boolean', 'Boolean']], typeOf(original), changed);
  const entry = node(node(body, 'label', '', 'Value'), 'textarea', '');
  entry.name = 'fact-value'; entry.dataset.yoursFocus = entry.name;
  entry.value = String(original ?? '');
  entry.addEventListener('input', changed);
  let displayed = entry.value;
  const convert = node(body, 'div', 'text-fact-match');
  const details = yoursDisclosure(body, 'Field key');
  const keyInput = yoursInput(details, 'Field key', 'fact-key', field ?? '', () => { customKey = !!keyInput.value; changed(); });
  const note = node(details, 'small', '');
  const privacy = node(body, 'small', 'yours-muted');
  const feedback = node(body, 'div', 'text-fact-feedback');
  feedback.tabIndex = -1; feedback.setAttribute('aria-live', 'polite');
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  actions.append(submit); body.append(actions);

  const action = (parent: HTMLElement, label: string, click: () => void) => {
    const button = node(parent, 'button', '', label);
    button.type = 'button';
    button.addEventListener('click', () => { if (!writing && active()) click(); });
  };
  const key = () => field ?? (customKey ? keyInput.value.trim() : factKey(name.value));
  const rounded = () => kind.value === 'Number' && Number.isInteger(Number(entry.value)) && !Number.isSafeInteger(Number(entry.value));
  const renderSaved = (other: Asset) => {
    const destination = !field && latest ? assetFactDestinations(other, key())[0] ?? group : group;
    const value = destination === 'dates' ? other.dates[key()] : assetFactValue(other, destination, key());
    const path = destination === 'dates' ? `dates.${key()}` : assetFactPath(destination, key());
    const source = other.field_sources[path];
    saved.hidden = !field && !latest;
    saved.replaceChildren();
    if (saved.hidden) return;
    node(saved, 'div', 'text-fact-caption', latest ? 'Saved now' : 'Saved value');
    node(saved, 'strong', 'text-fact-value', isScalarFact(value) || value === undefined ? words(value) : 'Structured value');
    const origin = other.inherited_fields?.[path] ? 'Inherited' : source?.kind === 'owner' ? 'Entered by owner' : source && factName(source.kind);
    node(saved, 'small', 'yours-muted', [factRole(path, value), origin, source && new Date(source.at).toLocaleDateString()].filter(Boolean).join(' · '));
  };

  // A match is a choice, never permission to update a different field.
  const select = (destination: AssetFactEditGroup, target: string, preserve = false) => {
    const value = assetFactValue(asset, destination, target);
    field = target; group = destination;
    name.value = fieldName(asset, destination, target); keyInput.value = target;
    if (!preserve && !entry.value) {
      original = value;
      entry.value = String(value ?? ''); displayed = entry.value;
      kind.value = typeOf(value);
    }
    if (group === 'identity') kind.value = 'Text';
    changed(); entry.focus();
  };
  const destinations = () => field ? [] : assetFactDestinations(asset, key());
  const showMatches = () => {
    const target = key();
    const matches = destinations();
    match.replaceChildren();
    match.hidden = !matches.length || !!pending || !!latest;
    if (match.hidden) return;
    for (const destination of matches) {
      const label = fieldName(asset, destination, target);
      const date = destination === 'dates';
      const value = date ? asset.dates[target] : assetFactValue(asset, destination, target);
      node(match, 'strong', '', value === undefined ? `${label} identifies this asset` : `${label} already exists`);
      const allowed = date ? !(asset.class_id === PURSUIT_CLASS_ID && target === 'target_on') : editable(destination, target, value);
      if (!allowed) { node(match, 'p', '', 'Use the controls for this field on the asset page.'); continue; }
      const role = date ? 'Calendar date' : factRole(assetFactPath(destination, target), value);
      node(match, 'p', 'text-fact-value', `${date && isAssetDate(value) ? yoursCalendarDate(value) : words(value)} · ${role}`);
      if (date) {
        action(match, 'Record date', () => {
          const draft = entry.value.trim();
          if (draft && !isAssetDate(draft)) {
            try { yoursFieldError(entry, 'Enter a date as YYYY-MM-DD or clear the value to start with the saved date.'); } catch { return; }
          }
          options.date(asset, target, draft || undefined);
        });
      } else {
        const label = destination === 'identity' ? `Edit ${factName(target).toLowerCase()}` : destination === 'settings' ? 'Edit setting' : 'Edit saved fact';
        action(match, label, () => select(destination, target));
      }
    }
    node(match, 'small', '', 'Use the field above or choose a different name.');
  };

  function changed() {
    if (pending || writing) return;
    reading++; decision = undefined; notice = '';
    if (!field && !customKey) keyInput.value = key();
    options.changed();
    paint();
  }

  function paint() {
    const current = latest ?? asset;
    title.textContent = current.name;
    serial.textContent = (current.serial_number ? `Serial ${current.serial_number}` : `Record ${current.id.slice(-8)}`) + ` · ${factName(current.status)}`;
    renderSaved(current);
    heading.textContent = !field ? 'Add fact' : bodySetting(asset, group) ? 'Edit setting' : `Edit ${factName(field).toLowerCase()}`;
    name.readOnly = keyInput.readOnly = !!field || !!latest || !!pending;
    entry.readOnly = !!pending;
    kind.disabled = !!pending;
    kind.parentElement!.hidden = group === 'identity';
    note.textContent = field ? 'This key belongs to the saved field.' : customKey ? `Shown as ${factName(key())}.` : 'Generated from the name. Rules and connected apps use this key.';
    privacy.textContent = group === 'identity' ? ASSET_IDENTIFYING_FIELD_NOTE : 'Connected AI apps can read this value exactly as entered.';
    showMatches();
    convert.replaceChildren();
    convert.hidden = !!pending || !rounded();
    if (!convert.hidden) {
      node(convert, 'p', '', 'This number may lose digits. Save it as text to keep the exact value.');
      action(convert, 'Use text', () => { kind.value = 'Text'; clearYoursFieldErrors(form); changed(); entry.focus(); });
    }
    feedback.replaceChildren();
    if (pending) {
      node(feedback, 'strong', '', 'Save unconfirmed');
      node(feedback, 'p', '', 'Check the original request. If it hasn’t arrived, the check will stop it before you can save again.');
    } else if (latest) {
      node(feedback, 'strong', '', 'This field changed elsewhere.');
      node(feedback, 'p', 'text-fact-value', `Saved now · ${saved.querySelector('strong')!.textContent}`);
      node(feedback, 'p', 'text-fact-value', `Your draft · ${words(entry.value)}`);
      action(feedback, 'Keep saved value', () => options.close(true));
      if (!field || editable(group, field, assetFactValue(latest, group, field))) {
        action(feedback, 'Review my draft', () => {
          asset = latest!; latest = undefined;
          // An addition may now have several matches. Require a destination choice.
          const matches = destinations();
          if (matches.length === 1 && matches[0] === 'attributes' && editable('attributes', key(), assetFactValue(asset, 'attributes', key())))
            select('attributes', key(), true);
          else { changed(); entry.focus(); }
        });
      }
    } else if (decision) {
      node(feedback, 'strong', '', 'Review tasks before saving');
      for (const task of decision.tasks.filter(closes))
        node(feedback, 'p', '', `“${task.title}” will be ${task.effect === 'fulfilled' ? 'marked done' : 'cancelled'}.`);
    }
    if (notice) node(feedback, 'p', '', notice);
    feedback.hidden = !feedback.childElementCount;
    options.label(cancel, pending ? 'Leave' : 'Cancel');
    options.label(submit, pending ? 'Check save' : decision ? 'Save and close tasks'
      : group === 'identity' ? `Save ${factName(key()).toLowerCase()}` : group === 'settings' ? 'Save setting' : 'Save fact');
    submit.disabled = !!latest || !match.hidden || !convert.hidden;
  }

  const refresh = async (force = false) => {
    if (!active() || pending || !force && (writing || !field)) return;
    const generation = ++reading;
    try {
      const state = await options.read({ asset_id: asset.id, mark_shown: false });
      if (generation !== reading || !active()) return;
      const next = state.assets.find(item => item.id === asset.id && item.created_at === asset.created_at);
      if (!next) throw new Error('This asset is no longer available. Reopen it before editing.');
      if (force || latest || JSON.stringify(assetFactBasis(next, group, key())) !== JSON.stringify(assetFactBasis(asset, group, key()))) {
        latest = next; decision = undefined; notice = '';
      }
    } catch (error) {
      if (generation !== reading || !active()) return;
      notice = classifyRpcError(error).copy || 'The saved value could not be checked. Reconnect and try again.';
    }
    if (!writing && (latest || notice)) paint();
  };

  const read = (): YoursAssetEditRequest | undefined => {
    const target = key();
    if (!name.value.trim() || !isFactKey(target)) yoursFieldError(customKey ? keyInput : name,
      'Choose another name or enter a short field key such as hose_length.');
    if (destinations().length) yoursFieldError(name, 'Use the saved field or choose a different name.');
    const old = assetFactValue(asset, group, target);
    // Textareas normalize CRLF. Leaving the original display alone must also
    // leave the underlying source and line endings alone.
    if (field && old !== undefined && old === original && entry.value === displayed && kind.value === typeOf(original)) return;
    const raw = entry.value;
    const clean = raw.trim();
    if (group === 'identity' && (!clean || /[\r\n]/u.test(clean))) yoursFieldError(entry, 'Enter a value on one line.');
    if (kind.value === 'Boolean' && !/^(true|false)$/iu.test(clean)) yoursFieldError(entry, 'Use true or false.');
    if (kind.value === 'Number' && (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(clean)
      || !Number.isFinite(Number(clean)) || rounded())) yoursFieldError(entry, 'Enter a number or choose Text to keep the exact value.');
    const next = group === 'identity' ? clean : kind.value === 'Number' ? Number(clean) : kind.value === 'Boolean' ? clean.toLowerCase() === 'true' : raw;
    if (field && (old === next || old === null && next === '')) return;
    const patch: AssetPatch = group === 'identity' ? { [target]: next } : { [group]: { [target]: next } };
    return { id: asset.id, patch, fact_field: { group, name: target, created_at: asset.created_at, create: !field } };
  };

  const send = async (request: YoursAssetEditRequest) => {
    if (!options.review) throw new Error('Reconnect to review this fact.');
    const target = request.fact_field!.name;
    let attempt: string | undefined;
    try {
      const result = await options.review(request);
      if (!active()) return;
      if (result.saved || !result.review.fact_basis || !result.review.revision)
        throw new Error('The server could not verify this field. Reload the asset and try again.');
      const plan = result.review;
      if (JSON.stringify(plan.fact_basis) !== JSON.stringify(assetFactBasis(asset, group, target))) {
        await refresh(true);
        return;
      }
      const confirm = plan.tasks.some(closes);
      if (confirm && decision?.revision !== plan.revision) { decision = plan; return; }
      decision = undefined;
      attempt = `fact:${globalThis.crypto.randomUUID()}`;
      options.target(assetFactPath(group, target));
      requests.remember(attempt);
      const saved = await options.change({ action: 'asset.edit', ...request, request_id: attempt,
        expected_revision: plan.revision, ...(confirm ? { confirm_tasks: true } : {}) });
      if (saved?.id !== asset.id || saved.fact_resolution !== 'saved' || saved.failed?.length) throw new Error('Unconfirmed save.');
      requests.forget(attempt);
      return saved;
    } catch (error) {
      const { code, kind, connectionCaused } = classifyRpcError(error);
      if (attempt && (connectionCaused || kind === 'cancelled' || !code || code.toLowerCase() === 'unavailable')) {
        pending = attempt;
        return;
      }
      if (attempt) requests.forget(attempt);
      if (code === 'resource_changed') { await refresh(true); return; }
      throw error;
    }
  };
  const check = async (id: string) => {
    const result = await requests.check(options.change, id);
    pending = undefined;
    if (result.fact_resolution === 'saved') return result;
    notice = 'The request was stopped. Your draft is ready to review and save.';
  };
  const save = async () => {
    if (writing || latest || !active()) return;
    const request = pending ? undefined : read();
    if (!pending && !request) { options.close(asset !== options.asset); return; }
    writing = true; reading++; notice = '';
    try {
      await options.write(() => pending ? check(pending) : send(request!));
    } finally {
      writing = false;
      if (active()) {
        paint();
        if (pending || decision) {
          submit.focus({ preventScroll: true });
          actions.scrollIntoView({ block: 'nearest' });
        } else if (!feedback.hidden) feedback.focus();
      }
    }
  };
  paint();
  return { save, refresh: () => refresh(), pending: () => !!pending };
};
