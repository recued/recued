import {
  SELLER_DEFAULT_DOOR_ID, SELLER_PROVIDERS, isSellerProviderSource, sellerProviderFor,
  type SellerOverview, type SellerProviderSource, type SellerProviderTierSynchronizeRequest,
  type SellerProviderImportRequest, type SellerProviderImportResponse, type SellerProviderImportReview,
} from '@recued/contracts';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { sellerDetailAddress } from './seller-navigation.js';
import type { SellerProviderTierSynchronizeCaller, SellerStripeSynchronizeCaller } from './seller-page.js';

export const SELLER_PROVIDER_TIER_SYNC_FORM_ATTR = 'data-recued-seller-provider-tier-sync-form';
export const SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR = 'data-recued-seller-provider-tier-sync-field';
export const SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR = 'data-recued-seller-provider-tier-sync-submit';
export const SELLER_PROVIDER_TIER_SYNC_STATUS_ATTR = 'data-recued-seller-provider-tier-sync-status';

export type SellerProviderImportCaller = (request: SellerProviderImportRequest) => Promise<SellerProviderImportResponse>;
type Target = SellerProviderTierSynchronizeRequest;
type Applied = Extract<SellerProviderImportResponse, { phase: 'applied' }>;
export interface ProviderDraft {
  target: Target;
  initial: Target;
  dirty: boolean;
}

interface Options {
  doc: Document;
  parent: HTMLElement;
  heading: HTMLElement | null;
  overview: SellerOverview;
  refresh: HTMLButtonElement;
  provider: SellerProviderSource | null;
  draft: ProviderDraft | null;
  run: SellerProviderImportCaller | undefined;
  sync: SellerProviderTierSynchronizeCaller | undefined;
  stripe: SellerStripeSynchronizeCaller | undefined;
  updated: (overview: SellerOverview) => void;
}

const accessTypes = [
  ['mcp', 'MCP tools'], ['mcp_chat', 'MCP chat'], ['llm_gateway', 'AI access'],
] as const;

// Only for servers that predate review. A failed review must never become a
// direct write. The Stripe-only alias remains the last fallback on old hosts.
async function legacyImport(opts: Options, target: Target) {
  if (opts.sync) {
    try { return await opts.sync(target); }
    catch (error) {
      if (target.provider !== 'stripe' || !opts.stripe || classifyRpcError(error).code !== 'unknown_method') throw error;
    }
  }
  if (!opts.stripe || target.provider !== 'stripe') throw new Error('Update the server to use this provider.');
  const { provider, store_id, ...request } = target;
  const { features_seen, ...result } = await opts.stripe(request);
  return { ...result, records_seen: features_seen };
}

export function mountProviderImport(opts: Options) {
  const { doc, refresh } = opts;
  let overview = opts.overview;
  let accounts = overview.provider_import_connections;
  const legacy = accounts === undefined;
  const previous = opts.draft?.target;
  let active = true;
  let pending = false;
  let uncertain = false;
  let review: SellerProviderImportReview | null = null;
  let applied: Applied | null = null;
  const choices = new Map<string, HTMLInputElement>();

  function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', style = '') {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (style) node.className = style;
    parent.appendChild(node);
    return node;
  }
  function clear(el: HTMLElement): void {
    while (el.firstChild) el.removeChild(el.firstChild);
  }
  const panel = add(opts.parent, 'section', '', 'provider-import');
  panel.setAttribute(SELLER_PROVIDER_TIER_SYNC_FORM_ATTR, '');
  const setup = add(panel, 'div', '', 'provider-setup');
  const fields = add(setup, 'div', '', 'provider-fields');
  function field<K extends 'input' | 'select'>(tag: K, name: keyof Target, label: string, wide = false) {
    const wrap = add(fields, 'label', '', wide ? 'seller-form-field provider-wide' : 'seller-form-field');
    add(wrap, 'span', label);
    const input = add(wrap, tag);
    input.setAttribute(SELLER_PROVIDER_TIER_SYNC_FIELD_ATTR, name);
    input.setAttribute('aria-label', label);
    return { wrap, input };
  }
  const provider = field('select', 'provider', 'Provider', true).input;
  for (const spec of SELLER_PROVIDERS) add(provider, 'option', spec.label).value = spec.source;
  provider.value = previous?.provider ?? opts.provider ?? 'stripe';
  const source = () => isSellerProviderSource(provider.value) ? provider.value : 'stripe';
  const spec = () => sellerProviderFor(source());
  const connection = field(legacy ? 'input' : 'select', 'connection_name', 'Connection', true).input;
  if (legacy) (connection as HTMLInputElement).placeholder = 'Name if you have several';
  const { wrap: storeRow, input: store } = field('input', 'store_id', 'Lemon Squeezy store ID', true);
  store.inputMode = 'numeric';
  store.value = previous?.store_id ?? '';
  const category = field('input', 'door_id', 'Category').input;
  category.value = previous?.door_id ?? SELLER_DEFAULT_DOOR_ID;
  const access = field('select', 'door_type', 'Access type').input;
  for (const [key, label] of accessTypes) add(access, 'option', label).value = key;
  access.value = previous?.door_type ?? 'mcp';
  const hint = add(setup, 'p', 'We compare packages by category. Use the one in your payment workflow.', 'provider-caption');
  hint.id = 'seller-import-hint';
  category.setAttribute('aria-describedby', hint.id);
  access.setAttribute('aria-describedby', hint.id);
  if (legacy) add(setup, 'p', 'This server imports immediately. Update it to review changes and protect existing packages.', 'provider-warning');
  const changes = add(panel, 'div', '', 'provider-changes');
  const status = add(panel, 'div', '', 'seller-form-status');
  status.setAttribute(SELLER_PROVIDER_TIER_SYNC_STATUS_ATTR, '');
  status.tabIndex = -1;
  const connect = add(panel, 'a', 'Set up a connection');
  connect.href = '#connections';
  const footer = add(panel, 'div', '', 'seller-form-footer');
  const edit = add(footer, 'button');
  edit.type = 'button';
  const submit = add(footer, 'button', '', 'provider-submit');
  submit.type = 'button';
  submit.setAttribute(SELLER_PROVIDER_TIER_SYNC_SUBMIT_ATTR, '');

  function bindSource(remembered?: string): void {
    storeRow.hidden = !spec().tier_seed_requires_store_id;
    if (legacy) {
      connection.value = remembered ?? '';
      return;
    }
    clear(connection);
    const list = accounts?.[source()] ?? [];
    if (list.length !== 1) add(connection, 'option', list.length ? 'Choose a connection' : 'No ready connection').value = '';
    for (const row of list) {
      const label = row.display_name && row.display_name !== row.name ? `${row.display_name} (${row.name})` : row.name;
      add(connection, 'option', label).value = row.name;
    }
    if (remembered && !list.some(x => x.name === remembered)) {
      const stale = add(connection, 'option', `${remembered} (unavailable)`);
      stale.value = remembered;
      stale.disabled = true;
    }
    connection.value = remembered || (list.length === 1 ? list[0]!.name : '');
  }
  bindSource(previous?.connection_name);

  function target(): Target {
    return {
      provider: source(), door_id: category.value, door_type: access.value as Target['door_type'],
      ...(connection.value ? { connection_name: connection.value } : {}),
      ...(spec().tier_seed_requires_store_id ? { store_id: store.value } : {}),
    };
  }
  let initial = opts.draft?.initial ?? target();
  function draft(): ProviderDraft {
    const values = target();
    return { target: values, initial, dirty: !!review || uncertain || JSON.stringify(values) !== JSON.stringify(initial) };
  }
  function message(text: string, kind: 'info' | 'error' | 'success' = 'info'): void {
    status.textContent = text;
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    status.setAttribute('data-kind', kind);
  }
  function readiness() {
    const entry = overview.readiness.find(row => row.key === spec().readiness_key);
    if (legacy ? !opts.sync && !(source() === 'stripe' && opts.stripe) : !opts.run) {
      return `${spec().label} needs a newer server to bring things in.`;
    }
    if (entry?.state === 'not_wired') return `${spec().label} imports are unavailable on this server.`;
    if (entry?.state !== 'ready') return entry?.detail || `Set up ${spec().label} before importing packages.`;
    if (!legacy && !accounts?.[source()]?.some(row => row.name === connection.value)) {
      return connection.value ? 'This connection is unavailable. Choose another connection.' : 'Choose a connection to continue.';
    }
    return '';
  }
  function syncControls(): void {
    const decision = !!review || !!applied;
    setup.hidden = decision;
    changes.hidden = !decision;
    edit.hidden = !decision;
    edit.textContent = applied ? 'Review another import' : 'Edit import';
    edit.disabled = pending;
    connect.hidden = decision || overview.readiness.find(row => row.key === spec().readiness_key)?.state !== 'needs_setup';
    refresh.disabled = pending;
    for (const el of [provider, connection, store, category, access, ...choices.values()]) el.disabled = pending;
    const count = [...choices.values()].filter(box => box.checked).length;
    const noChanges = review && !count && review.items.every(row =>
      (row.change === 'preserve' && !row.recreate_template) || row.change === 'missing');
    submit.hidden = !!applied || (!!noChanges && !choices.size);
    submit.disabled = pending || uncertain || !!applied || !!noChanges || !!readiness();
    const label = review ? count ? `Apply and deactivate ${count}` : 'Apply changes'
      : legacy ? 'Import without review' : 'Review package changes';
    if (submit.textContent !== label) submit.textContent = label;
    submit.setAttribute('data-deactivate', String(count > 0));
  }

  function showPackages(result: SellerProviderImportReview, done?: Applied, created = new Map<string, string>()): void {
    clear(changes);
    choices.clear();
    const heading = opts.heading ?? add(changes, 'h3');
    heading.textContent = done ? 'Import complete' : 'Review package changes';
    heading.tabIndex = -1;
    const description = [spec().label, result.connection_name, storeRow.hidden ? '' : `Store ${store.value}`,
      `Category ${category.value}`, `${accessTypes.find(([type]) => type === access.value)?.[1]} for new templates`];
    add(changes, 'p', description.filter(Boolean).join(' · '), 'provider-caption');
    const missing = result.items.filter(row => row.change === 'missing');
    if (missing.length && !done) {
      add(changes, 'p', 'Missing packages stay active unless selected. Switching stores or accounts? Check the category.', 'provider-warning');
    }
    if (result.items.some(row => row.change === 'create' || row.recreate_template)) {
      const note = add(changes, 'p', 'New templates start empty. Add permissions in ', 'provider-caption');
      add(note, 'a', 'Contracts').href = '#contracts';
      add(note, 'span', ' before offering access.');
    }
    const list = add(changes, 'ul');
    const changed = result.items.filter(row => row.change !== 'missing');
    for (const row of [...missing, ...changed]) {
      const item = add(list, 'li');
      const tierId = row.tier_id ?? created.get(row.entitlement_key);
      const label = add(item, 'strong');
      if (tierId) {
        const link = add(label, 'a', row.display_name);
        link.href = sellerDetailAddress('tiers', tierId).hash;
      } else label.textContent = row.display_name;
      const count = row.customer_count;
      const customers = `${count} open customer${count === 1 ? '' : 's'}`;
      const state = row.change === 'missing'
        ? !done ? 'Missing from catalog' : tierId && done.orphaned_tier_ids.includes(tierId) ? 'Deactivated' : 'Kept active'
        : row.change === 'create' ? done ? 'Created' : 'New package'
        : row.change === 'reactivate' ? done ? 'Reactivated' : 'Reactivate'
        : row.change === 'update' ? done ? 'Provider ID updated' : 'Update provider ID'
        : row.recreate_template ? 'Existing package' : 'Unchanged';
      add(item, 'span', state, 'provider-outcome').setAttribute('data-change', row.change);
      const grants = row.template_grant_count;
      add(item, 'span', `${row.entitlement_key} · ${customers} · ${grants} template grant${grants === 1 ? '' : 's'}`, 'provider-caption');
      if (row.recreate_template) add(item, 'span', done ? 'Template recreated' : 'Recreate missing or expired template');
      if (!done && row.change === 'missing' && tierId) {
        const choice = add(item, 'label', '', 'provider-choice');
        const box = add(choice, 'input');
        box.type = 'checkbox';
        box.setAttribute('aria-label', `Make ${row.display_name} inactive`);
        const impact = add(choice, 'span', count ? `Make inactive. ${customers} could lose access.` : 'Make inactive');
        impact.id = `seller-import-impact-${choices.size}`;
        box.setAttribute('aria-describedby', impact.id);
        box.addEventListener('change', syncControls);
        choices.set(tierId, box);
      }
    }
    if (!result.items.length) add(changes, 'p', 'No packages found in this catalog or category.');
    else if (!done && result.items.every(row => row.change === 'preserve' && !row.recreate_template)) {
      add(changes, 'p', 'These packages are already up to date.');
    }
    heading.focus?.({ preventScroll: true });
    heading.scrollIntoView?.({ block: 'nearest' });
  }

  function resetReview(): void {
    if (opts.heading) opts.heading.textContent = 'Import packages';
    review = null;
    applied = null;
    choices.clear();
    clear(changes);
  }
  function invalid(el: HTMLInputElement | HTMLSelectElement, text: string): void {
    el.setAttribute('aria-invalid', 'true');
    message(text, 'error');
    el.focus?.();
  }
  function requireRead(): void {
    resetReview();
    uncertain = true;
    message('Recued could not confirm the import. Refresh to check your packages before reviewing again.', 'error');
    refresh.textContent = 'Refresh packages';
  }

  async function submitImport(): Promise<void> {
    if (!active || pending || uncertain || applied || readiness()) return;
    if (!category.value.trim()) return invalid(category, 'Category is required.');
    if (!storeRow.hidden && !/^[0-9]+$/.test(store.value.trim())) return invalid(store, 'Enter the numeric Lemon Squeezy store ID.');
    const request = target();
    const selection: Target = {
      provider: request.provider, door_id: request.door_id.trim(), door_type: request.door_type,
      ...(request.connection_name?.trim() ? { connection_name: request.connection_name.trim() } : {}),
      ...(request.store_id ? { store_id: request.store_id.trim() } : {}),
    };
    const write = !!review || legacy;
    pending = true;
    syncControls();
    message(write ? 'Importing packages…' : 'Reading the catalog…');
    try {
      if (legacy) {
        const affected = new Set(overview.tiers.filter(t => t.active && t.lifecycle_source === selection.provider
          && t.door_id === selection.door_id).map(t => t.tier_id));
        if (overview.customers.some(c => c.access_state !== 'closed' && affected.has(c.tier_id))) {
          message('This category has customers. Update the server to review changes before importing.', 'error');
          return;
        }
        const result = await legacyImport(opts, selection);
        if (!active) return;
        const noun = spec().tier_identity === 'entitlement_feature' ? 'feature' : 'product';
        message(`Synchronized ${result.records_seen} ${spec().label} ${noun}${result.records_seen === 1 ? '' : 's'}: `
          + `${result.created_tier_ids.length} created, ${result.recreated_template_tier_ids.length} templates recreated, `
          + `${result.reactivated_tier_ids.length} reactivated, ${result.orphaned_tier_ids.length} orphaned.`, 'success');
        initial = target();
        overview = result.overview;
        opts.updated(overview);
        return;
      }
      if (!opts.run) return;
      const deactivate = [...choices].filter(([, box]) => box.checked).map(([id]) => id);
      const response = await opts.run(review
        ? { ...selection, phase: 'apply', revision: review.revision, deactivate_tier_ids: deactivate }
        : { ...selection, phase: 'review' });
      if (!active) return;
      if (response.provider !== selection.provider || response.connection_name !== selection.connection_name) {
        if (write) requireRead();
        else message('The server returned a different connection. Refresh and try again.', 'error');
        return;
      }
      if (response.phase === 'review' && !review) {
        review = response;
        message('');
        syncControls();
        showPackages(response);
      } else if (response.phase === 'applied' && review && response.overview
        && response.orphaned_tier_ids.length === deactivate.length
        && deactivate.every(id => response.orphaned_tier_ids.includes(id))) {
        // Confirm the returned package states before claiming that access
        // was kept or removed. A partial receipt needs a fresh read.
        const tiers = new Map(response.overview.tiers
          .filter(t => t.lifecycle_source === selection.provider && t.door_id === selection.door_id)
          .map(t => [t.entitlement_key, t]));
        const created = new Map<string, string>();
        for (const item of review.items) {
          const tier = tiers.get(item.entitlement_key);
          const expectedActive = !item.tier_id || !deactivate.includes(item.tier_id);
          if (!tier || tier.active !== expectedActive
            || (item.tier_id ? item.tier_id !== tier.tier_id : !response.created_tier_ids.includes(tier.tier_id))) {
            requireRead();
            return;
          }
          if (!item.tier_id) created.set(item.entitlement_key, tier.tier_id);
        }
        const reviewed = review;
        initial = target();
        applied = response;
        review = null;
        overview = response.overview;
        opts.updated(overview);
        message('');
        syncControls();
        showPackages(reviewed, response, created);
      } else requireRead();
    } catch (error) {
      if (!active) return;
      const { code } = classifyRpcError(error);
      resetReview();
      if (code === 'conflict') {
        message('The catalog or packages changed, or another import is running. Review the latest changes again.', 'error');
      } else if (code === 'unknown_method') {
        message('This server cannot review package imports. Update the server and refresh.', 'error');
      } else if (write && code !== 'forbidden' && code !== 'bad_request' && code !== 'provider_error') {
        requireRead();
      } else message(humanizeRpcError(error), 'error');
    } finally {
      pending = false;
      if (active) {
        syncControls();
        if (status.getAttribute('role') === 'alert') status.focus?.();
      }
    }
  }

  for (const control of [provider, connection, category, access, store]) {
    control.addEventListener(control === category || control === store || (control === connection && legacy) ? 'input' : 'change', () => {
      if (!active || pending || applied || review) return;
      if (control === provider) {
        store.value = '';
        store.removeAttribute('aria-invalid');
        bindSource();
      }
      control.removeAttribute('aria-invalid');
      if (!uncertain) message(readiness());
      syncControls();
    });
  }
  edit.addEventListener('click', () => {
    if (!active || pending) return;
    if (applied) {
      accounts = overview.provider_import_connections;
      bindSource(connection.value);
    }
    resetReview();
    message(readiness());
    syncControls();
    provider.focus?.();
  });
  submit.addEventListener('click', () => { void submitImport(); });
  message(readiness());
  syncControls();
  return { draft, get pending() { return pending; }, detach: () => { active = false; } };
}
