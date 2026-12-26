/** D-247 D15 — the install preview must be REACHED, not merely implemented.
 *
 *  ⛔⛔ THIS FILE EXISTS BECAUSE THE FEATURE SHIPPED DEAD. `packs.install_preview`
 *  had an rpc spec, a server handler, a `props.installPreview`, a renderer and a
 *  risk-scored picker — and no caller anywhere, so nothing ever supplied the
 *  prop. Every unit test around it was green: they all called the pure functions
 *  DIRECTLY. That is the fourth time in D-247 that two correct halves never met.
 *
 *  🔑 So these tests drive `mountPacksPanel` and assert on the DOM the panel
 *  produced. A test that hands `installGrantModelFromManifest` a risk map, or
 *  `renderPacksInstallDialog` an `installPreview`, cannot fail when the wiring
 *  is absent — only a test going THROUGH the panel can. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  PACKS_DIALOG_ATTR,
  PACKS_DIALOG_INSTALL_BTN_ATTR,
  mountPacksPanel,
  type PacksInstallPreviewCaller,
  type PacksInstallCaller,
  type PacksListCaller,
} from '../settings/packs-panel.js';
import { INSTALL_CONNECT_ATTR } from '../settings/install-connect-picker.js';
import { INSTALL_RECIPE_DISCLOSURE_ATTR } from '../settings/install-recipe-list.js';
import {
  PACKS_DIALOG_DEPENDENCIES_ATTR,
  PACKS_DIALOG_DEPENDENCY_INSTALL_ATTR,
  PACKS_DIALOG_DEPENDENCY_ATTR,
  PACKS_DIALOG_DEPENDENCY_NEEDS_ATTR,
  PACKS_DIALOG_PERMISSION_ATTR,
  PACKS_DIALOG_PERMISSION_NEEDED_BY_ATTR,
  PACKS_DIALOG_RECEPTION_OFF_ATTR,
  PACKS_DIALOG_SETTINGS_OFF_ATTR,
  PACKS_DIALOG_SLUG_ATTR,
  PACKS_DIALOG_TRIGGER_OFF_ATTR,
  PACKS_DIALOG_WEBHOOK_OPTION_ATTR,
  PACKS_DIALOG_WEBHOOKS_ATTR,
  PACKS_DIALOG_WEBHOOK_SETUP_ATTR,
  type InstallPreview,
} from '../settings/packs-install-dialog.js';
import {
  INSTALL_GRANT_ACCESS_OPTION_ATTR,
  INSTALL_GRANT_OWN_NEEDS_ATTR,
  INSTALL_GRANT_PICKER_ATTR,
  INSTALL_GRANT_SCOPE_ATTR,
  INSTALL_GRANT_SCOPE_OPTION_ATTR,
} from '../settings/install-grant-picker.js';
import type { BulkPackManifest, PackListEntry } from '@recued/contracts';
import { PACK_VENDOR_PERMISSION_CONSENT_ATTR, PACK_VENDOR_PERMISSION_REVIEW_ATTR, PACK_VENDOR_PERMISSION_REFRESH_ATTR, PACK_VENDOR_PERMISSION_RECONNECT_ATTR, renderPackVendorPermissions } from '../settings/pack-vendor-permissions.js';
import { createPackPermissionRepairContinuity, type PackPermissionRepairRequest } from '../settings/pack-permission-repair.js';

// ──────────────────────────────────────────────────────────────────
// Fake DOM (same shape as the sibling packs-panel suites)
// ──────────────────────────────────────────────────────────────────

interface FakeElement {
  tagName: string;
  textContent: string;
  disabled: boolean;
  checked: boolean;
  className: string;
  id: string;
  type: string;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  removeEventListener(name: string, fn: (ev: unknown) => void): void;
  click(): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const children: FakeElement[] = [];
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    disabled: false,
    checked: false,
    className: '',
    id: '',
    type: '',
    children,
    parent: null,
    attrs,
    listeners,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    appendChild: (next) => {
      children.push(next);
      next.parent = el;
      return next;
    },
    removeChild: (target) => {
      const idx = children.indexOf(target);
      if (idx < 0) throw new Error('removeChild: not a child');
      children.splice(idx, 1);
      target.parent = null;
      return target;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener: (name, fn) => {
      const arr = listeners.get(name) ?? [];
      arr.push(fn);
      listeners.set(name, arr);
    },
    removeEventListener: (name, fn) => {
      const arr = listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    click: () => {
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
    },
  };
  return el;
};

const makeFakeDocument = (): { createElement(tag: string): FakeElement } => ({
  createElement: (tag) => makeFakeElement(tag),
});

const findByAttr = (root: FakeElement, attr: string): FakeElement | null => {
  if (root.hasAttribute(attr)) return root;
  for (const c of root.children) {
    const hit = findByAttr(c, attr);
    if (hit) return hit;
  }
  return null;
};

const findAllByAttr = (root: FakeElement, attr: string): FakeElement[] => {
  const out: FakeElement[] = [];
  const walk = (n: FakeElement): void => {
    if (n.hasAttribute(attr)) out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
};

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

const manifest: BulkPackManifest = {
  manifest_version: 1,
  slug: 'fleet-money',
  publisher: 'recued-core',
  name: 'Fleet Money',
  description: 'A pack for testing.',
  version: 1,
  recipes: [{ slug: 'refund-payment-square', version: 1 }],
  requires: ['install_bulk_pack'],
  tags: ['test'],
};

const entry: PackListEntry = {
  slug: manifest.slug,
  publisher: manifest.publisher,
  name: manifest.name,
  description: manifest.description,
  version: manifest.version,
  pre_install: false,
  installed: false,
  requires: [...manifest.requires],
  recipe_count: manifest.recipes.length,
  recipe_refs: manifest.recipes.map((r) => ({ slug: r.slug, version: r.version })),
  body_visibility_grant_keys: [],
  body_visibility_grant_count: 0,
  manifest,
};

const preview: InstallPreview = {
  resolved: true,
  will_enable: [
    {
      publisher_id: 'recued-core',
      recipe_id: 'refund-payment-square',
      name: 'Refund Square payment',
      grant_class: 'open_adapter',
      top_risk: 'destructive',
      operation_ids: ['refund_payment'],
    },
  ],
  hidden_count: 0,
};

interface Harness {
  host: FakeElement;
  mount: ReturnType<typeof mountPacksPanel>;
  calls: unknown[];
}

const setup = (
  runInstallPreview: PacksInstallPreviewCaller | undefined,
  runInstall?: PacksInstallCaller,
  repairOptions: Pick<import('../settings/packs-panel.js').MountPacksPanelOptions, 'onPermissionRepair' | 'initialPermissionRepairReturn'> = {},
  listedEntry: PackListEntry = entry,
): Harness => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const calls: unknown[] = [];
  const runList: PacksListCaller = async () => ({ packs: [listedEntry] });
  const wrapped: PacksInstallPreviewCaller | undefined =
    runInstallPreview === undefined
      ? undefined
      : (args) => {
          calls.push(args);
          return runInstallPreview(args);
        };
  const mount = mountPacksPanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runList,
    initialSlug: entry.slug,
    runInstall: runInstall ?? (async () => ({ result: { ok: true } as never })),
    ...(wrapped !== undefined ? { runInstallPreview: wrapped } : {}),
    ...(repairOptions.onPermissionRepair ? { onPermissionRepair: repairOptions.onPermissionRepair } : {}),
    ...(repairOptions.initialPermissionRepairReturn ? { initialPermissionRepairReturn: repairOptions.initialPermissionRepairReturn } : {}),
  });
  return { host, mount, calls };
};

/** Open the install dialog and let the panel's async work settle. */
const openDialog = async (h: Harness): Promise<void> => {
  await h.mount.whenLoaded();
  h.mount.clickInstall(entry.slug);
  // The preview fires from the dialog's render, so drain the microtask queue
  // the panel's own `render()` re-entry rides on.
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

it('a service that asks for no key: the dialog waits for the server to say the install connects it', async () => {
  let answer = (_: InstallPreview): void => undefined;
  const requirement = { api_base: 'https://rates.example.com', vendor: 'rates', auth: { type: 'none' as const } };
  const h = setup(() => new Promise((resolve) => { answer = resolve; }), undefined, {}, { ...entry, connection_requirements: [requirement] });
  const section = (): string => {
    const read = (el: FakeElement): string => el.textContent + el.children.map(read).join('');
    return read(findByAttr(h.host, INSTALL_CONNECT_ATTR)!);
  };
  await openDialog(h);
  expect(section()).toBe('Rates connectionChecking its connection…');
  answer({ ...preview, keyless_connections: [{ pack_slug: entry.slug, address: requirement.api_base }] });
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  expect(section()).toContain('Will connect: Rates');
});

describe('vendor permission review is reached before installation', () => {
  const vendorPreview = (fingerprint = 'a'.repeat(64)): InstallPreview => ({ ...preview, vendor_permissions: {
    fingerprint, resolved: true, changes: [{ pack_slug: entry.slug, pack_name: entry.name, slot: 'graph',
      previous_scopes: ['Mail.Read'], required_scopes: ['Mail.Read', 'Mail.Send'], added_scopes: ['Mail.Send'], removed_scopes: [],
      current_connections: ['native'], connections: [{ name: 'native', display_name: 'Work account', authentication: 'direct_oauth',
        coverage: 'missing', granted_scopes: ['Mail.Read'], missing_scopes: ['Mail.Send'] }] }],
  } });
  const consent = (host: FakeElement): FakeElement => findByAttr(host, PACK_VENDOR_PERMISSION_CONSENT_ATTR)!;
  const check = (input: FakeElement): void => { input.checked = true; for (const listener of input.listeners.get('change') ?? []) listener({ target: input }); };
  it('reconnects without installing, and restores exact owner choices with a fresh unconfirmed review', async () => {
    const requests: PackPermissionRepairRequest[] = []; const installs = vi.fn(async () => ({ result: { ok: true } as never }));
    const h = setup(async () => ({ ...vendorPreview(), dependency_requires: [{ permission: 'dependency-action', needed_by: ['Foundation'] }] }), installs,
      { onPermissionRepair: request => { requests.push(request); } });
    await openDialog(h); h.mount.togglePermission('dependency-action');
    findByAttr(h.host, PACK_VENDOR_PERMISSION_RECONNECT_ATTR)!.click();
    expect(requests).toHaveLength(1); expect(installs).not.toHaveBeenCalled();
    expect(requests[0]!.resume.permissions).not.toContain('dependency-action');
    const continuity = createPackPermissionRepairContinuity({ id: () => 'ppr-' + 'a'.repeat(32) });
    const repair = continuity.begin(requests[0]!); continuity.complete(repair.id); h.mount.dispose();
    const returned = setup(async () => ({ ...vendorPreview('b'.repeat(64)), dependency_requires: [{ permission: 'dependency-action', needed_by: ['Foundation'] }] }), installs,
      { initialPermissionRepairReturn: continuity.takeReturn(entry.slug) });
    await returned.mount.whenLoaded(); await vi.waitFor(() => expect(consent(returned.host)).not.toBeNull());
    expect(returned.mount.getDialogPermissions()).not.toContain('dependency-action');
    expect(consent(returned.host).checked).toBe(false); expect(findByAttr(returned.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
    expect(installs).not.toHaveBeenCalled(); returned.mount.dispose();
  });
  it('permits a fresh reconnect after cancel and reopening', async () => {
    const sent: PackPermissionRepairRequest[] = [];
    const initial = setup(async () => vendorPreview(), undefined, { onPermissionRepair: request => sent.push(request) });
    await openDialog(initial); findByAttr(initial.host, PACK_VENDOR_PERMISSION_RECONNECT_ATTR)!.click();
    initial.mount.clickCancelDialog(); initial.mount.clickInstall(entry.slug);
    findByAttr(initial.host, PACK_VENDOR_PERMISSION_RECONNECT_ATTR)!.click(); expect(sent).toHaveLength(2); initial.mount.dispose();
  });
  it('clears verified-return copy after cancel and reopening', async () => {
    const sent: PackPermissionRepairRequest[] = [];
    const initial = setup(async () => vendorPreview(), undefined, { onPermissionRepair: request => sent.push(request) });
    await openDialog(initial); findByAttr(initial.host, PACK_VENDOR_PERMISSION_RECONNECT_ATTR)!.click(); initial.mount.dispose();
    const continuity = createPackPermissionRepairContinuity({ id: () => 'ppr-' + 'b'.repeat(32) });
    const repair = continuity.begin(sent[0]!); continuity.complete(repair.id);
    const returned = setup(async () => vendorPreview(), undefined, { initialPermissionRepairReturn: continuity.takeReturn(entry.slug) });
    await returned.mount.whenLoaded(); await vi.waitFor(() => expect(findByAttr(returned.host, 'data-pack-permission-repair-return')).not.toBeNull());
    returned.mount.clickCancelDialog(); returned.mount.clickInstall(entry.slug);
    expect(findByAttr(returned.host, 'data-pack-permission-repair-return')).toBeNull(); returned.mount.dispose();
  });
  it('returns to an update of an installed pack, keeping the incoming version and current account', async () => {
    const update: PackListEntry = { ...entry, version: 2, installed_any_version: true, current_connection: 'native',
      manifest: { ...entry.manifest!, version: 2 } };
    const sent: PackPermissionRepairRequest[] = [];
    const initial = setup(async () => vendorPreview(), undefined, { onPermissionRepair: request => sent.push(request) }, update);
    await openDialog(initial); findByAttr(initial.host, PACK_VENDOR_PERMISSION_RECONNECT_ATTR)!.click(); initial.mount.dispose();
    expect(sent[0]!.resume).toMatchObject({ also_connections: [], pack: { version: 2, installed_any_version: true, current_connection: 'native' } });
    const continuity = createPackPermissionRepairContinuity({ id: () => 'ppr-' + 'c'.repeat(32) });
    const repair = continuity.begin(sent[0]!);
    const returned = setup(async () => vendorPreview(), undefined, { initialPermissionRepairReturn: continuity.takeReturn(entry.slug) }, update);
    await returned.mount.whenLoaded(); await vi.waitFor(() => expect(findByAttr(returned.host, PACKS_DIALOG_ATTR)).not.toBeNull());
    expect(consent(returned.host).checked).toBe(false); expect(returned.calls).toContainEqual(expect.objectContaining({ manifest: expect.objectContaining({ version: 2 }) }));
    returned.mount.dispose();
  });
  it('shows vendor scope changes and requires explicit reconnect-later consent in the real panel', async () => {
    const installs: unknown[] = []; const h = setup(async () => vendorPreview(), async args => {
      installs.push(args); return { result: { ok: true } as never };
    });
    await openDialog(h); expect(findByAttr(h.host, PACK_VENDOR_PERMISSION_REVIEW_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
    await h.mount.clickConfirmInstall(); expect(installs).toHaveLength(0);
    check(consent(h.host)); expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(false);
    await h.mount.clickConfirmInstall(); expect(installs).toEqual([expect.objectContaining({
      vendor_permission_consent: { fingerprint: 'a'.repeat(64), reconnect_later: true },
    })]); h.mount.dispose();
  });
  it('refreshes recorded permissions and requires a fresh choice after the review changes', async () => {
    let revision = 'a'; const h = setup(async () => vendorPreview(revision.repeat(64)));
    await openDialog(h); check(consent(h.host)); expect(consent(h.host).checked).toBe(true);
    revision = 'b'; findByAttr(h.host, PACK_VENDOR_PERMISSION_REFRESH_ATTR)!.click();
    await vi.waitFor(() => expect(h.calls).toHaveLength(2));
    await vi.waitFor(() => { expect(consent(h.host).checked).toBe(false); expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true); });
    h.mount.dispose();
  });
  it('holds malformed new-server review data while preserving compatibility with older servers', async () => {
    const h = setup(async () => vendorPreview('')); await openDialog(h);
    expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true); expect(consent(h.host)).toBeNull(); h.mount.dispose();
    const old = setup(async () => preview); await openDialog(old);
    expect(findByAttr(old.host, PACK_VENDOR_PERMISSION_REVIEW_ATTR)).toBeNull(); expect(findByAttr(old.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(false); old.mount.dispose();
  });
  it('waits for the preview even when the root manifest has no declared vendor scopes', async () => {
    let answer!: (result: InstallPreview) => void; const installs = vi.fn(async () => ({ result: { ok: true } as never }));
    const h = setup(() => new Promise(resolve => { answer = resolve; }), installs);
    await openDialog(h); expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
    await h.mount.clickConfirmInstall(); expect(installs).not.toHaveBeenCalled();
    answer(vendorPreview()); await vi.waitFor(() => expect(consent(h.host)).not.toBeNull());
    expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true); h.mount.dispose();
  });
  it('holds a transport failure and offers a refresh rather than treating it as an older server', async () => {
    let fail = true; const installs = vi.fn(async () => ({ result: { ok: true } as never }));
    const h = setup(async () => { if (fail) throw new Error('network lost'); return vendorPreview(); }, installs);
    await openDialog(h); expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
    expect(consent(h.host)).toBeNull(); await h.mount.clickConfirmInstall(); expect(installs).not.toHaveBeenCalled();
    fail = false; findByAttr(h.host, PACK_VENDOR_PERMISSION_REFRESH_ATTR)!.click();
    await vi.waitFor(() => expect(consent(h.host)).not.toBeNull()); check(consent(h.host));
    await h.mount.clickConfirmInstall(); expect(installs).toHaveBeenCalledOnce(); h.mount.dispose();
  });
  it('rejects a contradictory claim that recorded grants cover missing scopes', async () => {
    const malformed = vendorPreview(); malformed.vendor_permissions!.changes[0]!.connections[0]!.coverage = 'covered';
    const h = setup(async () => malformed); await openDialog(h);
    expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
    expect(consent(h.host)).toBeNull(); h.mount.dispose();
  });
  it('holds malformed enum data and unresolved reviews that claim known grant coverage', async () => {
    for (const error of ['enum', 'unresolved']) {
      const malformed = vendorPreview();
      if (error === 'enum') malformed.vendor_permissions!.changes[0]!.connections[0]!.authentication = ['broker'] as never;
      else malformed.vendor_permissions!.resolved = false;
      const h = setup(async () => malformed); await openDialog(h);
      expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(true);
      expect(consent(h.host)).toBeNull(); h.mount.dispose();
    }
  });
  it('labels inherited selected accounts separately from existing accounts without forwarding root-only shared choices', () => {
    const p = vendorPreview(); p.vendor_permissions!.changes[0]!.pack_slug = 'dependency';
    p.vendor_permissions!.changes[0]!.uses_selected_connection = true;
    const section = renderPackVendorPermissions({ document: makeFakeDocument() as unknown as Document, preview: p,
      packSlug: entry.slug, chosen: 'selected-broker', also: ['root-shared'], reviewed: false, disabled: false,
      onReview: () => {}, onRefresh: () => {} }) as unknown as FakeElement;
    const textOf = (node: FakeElement): string => node.textContent + node.children.map(textOf).join(' ');
    const text = textOf(section);
    expect(text).toContain('Selected account: selected-broker'); expect(text).toContain('Existing account: Work account');
    expect(text).not.toContain('root-shared');
  });
});

// ──────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────

describe('D-247 D15 — the preview seam is actually called', () => {
  it('⛔ opening the install dialog calls `packs.install_preview` with the manifest', async () => {
    const h = setup(async () => preview);
    await openDialog(h);
    expect(h.mount.getDialogOpenFor()).toBe(entry.slug);
    // The assertion the missing wiring failed: the caller ran at all.
    expect(h.calls).toHaveLength(1);
    expect((h.calls[0] as { manifest: unknown }).manifest).toBe(manifest);
  });

  it('⛔⛔ the resolved preview reaches the DOM as the recipe disclosure', async () => {
    const h = setup(async () => preview);
    await openDialog(h);
    const dialog = findByAttr(h.host, PACKS_DIALOG_ATTR);
    expect(dialog).not.toBeNull();
    const disclosure = findByAttr(dialog!, INSTALL_RECIPE_DISCLOSURE_ATTR);
    // This is the end-to-end proof: server-shaped preview → panel → dialog DOM.
    expect(disclosure).not.toBeNull();
    expect(disclosure!.getAttribute('data-count')).toBe('1');
    const items = findAllByAttr(disclosure!, 'data-recipe');
    expect(items).toHaveLength(1);
    // D10's copy, rendered — the verb before the tier, and the "still asks"
    // clause that keeps ACCESS from reading as approval.
    expect(items[0]!.textContent).toContain('Refund Square payment');
    expect(items[0]!.textContent).toContain('destroy');
    expect(items[0]!.textContent).toContain('each call still asks');
  });

  it('fires ONCE per (slug, manifest) — not on every render', async () => {
    const h = setup(async () => preview);
    await openDialog(h);
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(h.calls).toHaveLength(1);
  });

  it('a REJECTING server renders the pre-D-247 dialog, not an error', async () => {
    // This is the pre-26.8.18 server: it answers `packs.install_preview` with an
    // unknown-method rejection. The dialog must be unharmed.
    const h = setup(async () => {
      throw new Error('unknown method: packs.install_preview');
    });
    await openDialog(h);
    const dialog = findByAttr(h.host, PACKS_DIALOG_ATTR);
    expect(dialog).not.toBeNull();
    expect(findByAttr(dialog!, INSTALL_RECIPE_DISCLOSURE_ATTR)).toBeNull();
    // …and it does not retry forever against a server that will never answer.
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(h.calls).toHaveLength(1);
  });

  it('an UNRESOLVED preview renders nothing rather than a count it cannot verify', async () => {
    const h = setup(async () => ({ resolved: false, will_enable: [], hidden_count: 0 }));
    await openDialog(h);
    const dialog = findByAttr(h.host, PACKS_DIALOG_ATTR);
    expect(findByAttr(dialog!, INSTALL_RECIPE_DISCLOSURE_ATTR)).toBeNull();
  });

  it('a recipe the preview does not list is closed: the dialog offers it at NO tier', async () => {
    // Live drive, 2026-10-07: a pack of trigger-driven recipes (none chat-exposed)
    // offered "Read only — Look at things only" with every recipe under it,
    // though the install writes them closed at any tier and three of them write.
    const h = setup(async () => ({ resolved: true, will_enable: [], hidden_count: 1 }));
    await openDialog(h);
    const dialog = findByAttr(h.host, PACKS_DIALOG_ATTR);
    expect(dialog).not.toBeNull();
    expect(findByAttr(dialog!, INSTALL_GRANT_PICKER_ATTR)).toBeNull();
    expect(h.mount.getDialogAccessTier()).toBeNull();
  });

  it('a listed recipe is offered at its own tier, and Read no longer claims it', async () => {
    const h = setup(async () => preview);
    await openDialog(h);
    const picker = findByAttr(findByAttr(h.host, PACKS_DIALOG_ATTR)!, INSTALL_GRANT_PICKER_ATTR);
    expect(picker).not.toBeNull();
    const textOf = (n: FakeElement): string =>
      [n.textContent ?? '', ...n.children.map(textOf)].join(' ');
    // Each tier is an `li.igp-access-row`: its radio carries the tier, its
    // caption what that tier adds.
    const rows: FakeElement[] = [];
    const walk = (n: FakeElement): void => {
      if (n.className === 'igp-access-row') rows.push(n);
      n.children.forEach(walk);
    };
    walk(picker!);
    const byTier = new Map(rows.map((row) => [
      findByAttr(row, INSTALL_GRANT_ACCESS_OPTION_ATTR)!.getAttribute('data-access'),
      textOf(row),
    ]));
    // `refund-payment-square` is destructive: Full access adds it, Read does not.
    expect([...byTier.keys()]).toEqual(['read', 'all']);
    expect(byTier.get('all')).toContain('Adds: Refund Square payment');
    expect(byTier.get('read')).not.toContain('Adds:');
  });

  // The list above the choice read "reconcile-meeting-outcomes-minutes (v3)": a manifest knows a recipe by its slug alone.
  it('⛔ each recipe is listed by the name the server gives, one no AI may call too; an older server names those it offers', async () => {
    const listed: PackListEntry = {
      ...entry, recipe_count: 2,
      manifest: { ...manifest, recipes: [...manifest.recipes, { slug: 'square-payment-events', version: 2 }] },
    };
    const namesWith = async (answer: InstallPreview): Promise<string[]> => {
      const h = setup(async () => answer, undefined, {}, listed);
      await openDialog(h);
      const rows: FakeElement[] = [];
      const walk = (n: FakeElement): void => {
        if (n.className === 'packs-dialog-list') rows.push(...n.children);
        n.children.forEach(walk);
      };
      walk(findByAttr(h.host, PACKS_DIALOG_ATTR)!);
      return rows.map((row) => row.textContent ?? '');
    };
    expect(await namesWith({ ...preview, recipe_names: [
      { slug: 'refund-payment-square', name: 'Refund Square payment' },
      { slug: 'square-payment-events', name: 'Note a payment that came in' },
    ] })).toEqual(['Refund Square payment', 'Note a payment that came in']);
    expect(await namesWith(preview)).toEqual(['Refund Square payment', 'Square payment events']);
  });

  it('no seam wired ⇒ the dialog still opens (an older host)', async () => {
    const h = setup(undefined);
    await openDialog(h);
    expect(h.mount.getDialogOpenFor()).toBe(entry.slug);
    expect(h.calls).toHaveLength(0);
    const dialog = findByAttr(h.host, PACKS_DIALOG_ATTR);
    expect(dialog).not.toBeNull();
    expect(findByAttr(dialog!, INSTALL_RECIPE_DISCLOSURE_ATTR)).toBeNull();
  });
});

/** Ticks or unticks a checkbox of the drawn dialog, as a person does. */
const tick = (box: FakeElement, on: boolean): void => {
  box.checked = on;
  for (const changed of box.listeners.get('change') ?? []) changed({});
};
/** Step 2's "You". */
const owner = (host: FakeElement): FakeElement =>
  findAllByAttr(host, INSTALL_GRANT_SCOPE_OPTION_ATTR).find((box) => box.getAttribute('data-scope') === 'owner')!;

/** D-247 D15.1 — the list used to say "Installing lets the AI use 11 Recipes" whatever was picked, while at "Read only" the
 *  install leaves the ones that change something off. */
describe('the Recipes the dialog lists follow the level picked', () => {
  type Row = InstallPreview['will_enable'][number];
  const recipe = (recipe_id: string, top_risk: Row['top_risk'], owner_switch?: Row['owner_switch']): Row => ({
    publisher_id: 'recued-core', recipe_id, name: recipe_id, grant_class: 'constraining', top_risk, operation_ids: [],
    ...(owner_switch === undefined ? {} : { owner_switch }),
  });
  const all: readonly Row[] = [
    recipe('look', 'read', { on: true }), recipe('sort', 'write', { on: true }), recipe('merge', 'write', { on: false }),
    recipe('purge', 'destructive', { on: false }),
  ];
  const mounted = async (will_enable: readonly Row[], listed: Partial<PackListEntry> = {}, dependency_packs: InstallPreview['dependency_packs'] = []): Promise<Harness> => {
    const h = setup(async () => ({ resolved: true, will_enable, hidden_count: 0, dependency_packs }), undefined, {}, {
      ...entry, ...listed, manifest: { ...manifest, recipes: will_enable.map(({ recipe_id }) => ({ slug: recipe_id, version: 1 })) },
    });
    await openDialog(h);
    return h;
  };
  const list = (h: Harness): FakeElement => findByAttr(h.host, INSTALL_RECIPE_DISCLOSURE_ATTR)!;
  const heading = (h: Harness): string => list(h).children[0]!.textContent;
  /** Each line as it reads: the word in front, and what follows the Recipe's own sentence. */
  const lines = (h: Harness): string[] => findAllByAttr(list(h), 'data-recipe')
    .map((li) => [li.children[0]!.textContent, li.getAttribute('data-recipe'), li.children[2]?.textContent].filter(Boolean).join(' '));

  it('⛔ says what the owner\'s own AI gets at each level, one line for each Recipe in one order', async () => {
    const h = await mounted(all);
    expect(heading(h)).toBe('At “Read only”, your own AI can use 1 of this Pack’s 4 Recipes:');
    expect(lines(h)).toEqual(['On look', 'Off sort Needs “Read + write”.', 'Off merge Needs “Read + write”.', 'Off purge Needs “Full access”.']);
    h.mount.clickAccessOption('write');
    expect(heading(h)).toBe('At “Read + write”, your own AI can use 3 of this Pack’s 4 Recipes:');
    expect(lines(h)).toEqual(['On look', 'On sort Needs “Read + write”.', 'On merge Needs “Read + write”.', 'Off purge Needs “Full access”.']);
    h.mount.clickAccessOption('all');
    expect(heading(h)).toBe('At “Full access”, your own AI can use all 4 of this Pack’s Recipes:');
  });

  it('⛔ stands under the level choice and above step 2, so a pick moves nothing the owner is looking at', async () => {
    const h = await mounted(all);
    const picker = findByAttr(h.host, INSTALL_GRANT_PICKER_ATTR)!;
    const at = (attr: string): number => picker.children.findIndex((child) => child.hasAttribute(attr));
    expect(at(INSTALL_RECIPE_DISCLOSURE_ATTR)).toBeGreaterThan(picker.children.findIndex((child) => child.className === 'igp-access-list'));
    expect(at(INSTALL_RECIPE_DISCLOSURE_ATTR)).toBe(at(INSTALL_GRANT_SCOPE_ATTR) - 1);
  });

  it('leaves the ones the owner set themselves, and one another Pack of theirs includes, whatever is picked, and says why', async () => {
    const h = await mounted([recipe('look', 'read', { on: false, stays: 'set' }), recipe('sort', 'write', { on: true, stays: 'set' }),
      recipe('merge', 'write', { on: true, stays: 'other_pack' })]);
    const said = ['Off look You turned it off, so it stays off.', 'On sort You turned it on, so it stays on.',
      'On merge Another Pack you have includes it, so it stays on.'];
    expect(heading(h)).toBe('At “Read only”, your own AI can use 2 of this Pack’s 3 Recipes:');
    expect(lines(h)).toEqual(said);
    h.mount.clickAccessOption('write');
    expect(lines(h)).toEqual(said);
  });

  it('gives the owner\'s own AI none while “You” is not ticked', async () => {
    const h = await mounted(all);
    h.mount.clickAccessOption('all');
    tick(owner(h.host), false);
    expect(heading(h)).toBe('Without “You” ticked in step 2, your own AI can use none of this Pack’s 4 Recipes:');
    expect(lines(h).map((line) => line.split(' ')[0])).toEqual(['Off', 'Off', 'Off', 'Off']);
  });

  it('an update says what it turns on or off', async () => {
    const h = await mounted(all, { installed: false, installed_any_version: true, current_access: 'write' });
    expect(lines(h).map((line) => line.split(' Needs')[0])).toEqual(['On look', 'On sort', 'Turns on merge', 'Off purge']);
    h.mount.clickAccessOption('read');
    expect(lines(h).map((line) => line.split(' Needs')[0])).toEqual(['On look', 'Turns off sort', 'Off merge', 'Off purge']);
  });

  it('⛔ one Recipe that a Pack brought in includes too is on when either has it on, and the line and that Pack\'s row say so', async () => {
    const book = (over: object) => ({ pack_slug: 'ledger-book', name: 'Ledger book', needed_by: ['Square'], access_options: ['read', 'write'] as const,
      recipes: [recipe('look', 'read', { on: true }), recipe('sort', 'write', { on: true }), recipe('file', 'write', { on: true })] as never, ...over });
    const row = (h: Harness): string => findByAttr(h.host, PACKS_DIALOG_DEPENDENCY_NEEDS_ATTR)!.textContent;
    // It comes in at “Read + write”, so what it shares with this Pack is on at any level picked here.
    const wide = await mounted(all, {}, [book({ own_needs: 'write' })]);
    expect(heading(wide)).toBe('At “Read only”, your own AI can use 2 of this Pack’s 4 Recipes:');
    expect(lines(wide)).toEqual(['On look', 'On sort Ledger book includes it too, at “Read + write”.', 'Off merge Needs “Read + write”.', 'Off purge Needs “Full access”.']);
    expect(row(wide)).not.toContain('Your own AI');
    tick(owner(wide.host), false);
    expect(lines(wide)).toContain('Off sort Needs “Read + write”.');
    // It comes in at “Read only”, and the level picked here turns on the one they share.
    const narrow = await mounted(all, {}, [book({})]);
    expect(row(narrow)).toBe('Install all gives it Read only. Your own AI can use 1 of its 3 Recipes then.');
    narrow.mount.clickAccessOption('write');
    expect(lines(narrow)).toContain('On sort Needs “Read + write”.');
    expect(row(narrow)).toBe('Install all gives it Read only. Your own AI can use 2 of its 3 Recipes then.');
  });

  it('one Recipe reads as one', async () => {
    const h = await mounted([recipe('sort', 'write', { on: true })]);
    expect(heading(h)).toBe('At “Read only”, your own AI can’t use this Pack’s Recipe:');
    h.mount.clickAccessOption('write');
    expect(heading(h)).toBe('At “Read + write”, your own AI can use this Pack’s Recipe:');
  });

  it('⛔ claims nothing about the level where an older server did not say how the switches stand', async () => {
    const h = await mounted([recipe('look', 'read'), recipe('sort', 'write')]);
    expect(heading(h)).toBe('Installing lets the AI use 2 Recipes:');
    expect(findAllByAttr(list(h), 'data-recipe').map((li) => [li.textContent, li.children.length])).toEqual([
      ['look — a narrower capability than the actions it uses', 0], ['sort — a narrower capability than the actions it uses', 0]]);
  });
});

// ──────────────────────────────────────────────────────────────────
// The composition root
// ──────────────────────────────────────────────────────────────────

/** ⚠ Source-level, deliberately, and for the same reason as
 *  `run-modal-hosts-attach.test.ts`: the defect this closes was a MISSING
 *  forward in a composition root, and every layer below it passed its own tests
 *  without it. The panel tests above prove the panel consumes a seam it is
 *  GIVEN; only this proves the app gives it one. Three layers, so a prop added
 *  to one and forgotten in the next fails here. */
describe('the Access the dialog offers is the Access the install sends', () => {
  /** The dialog builds its Access choices WITH the preview's per-recipe risk; the
   *  panel validated the owner's pick, and resolved what the install sends,
   *  against a model built WITHOUT it — every recipe `read`. So a pack whose
   *  recipe destroys OFFERED "Full access", the click was dropped (the radio
   *  stayed checked, nothing re-rendered), and the install sent `read`: the
   *  owner's choice silently lost, the same shape as an update resetting Access. */
  it('⛔ a recipe that destroys offers Full access — and picking it SENDS Full access', async () => {
    const host = makeFakeElement('div');
    const installs: Array<{ install_scope?: { access?: string } }> = [];
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [entry] }),
      initialSlug: entry.slug,
      runInstall: async (args) => {
        installs.push(args as never);
        return { result: { ok: true } as never };
      },
      runInstallPreview: async () => preview,
    });
    await openDialog({ host, mount, calls: [] });
    const offered = findAllByAttr(host, INSTALL_GRANT_ACCESS_OPTION_ATTR)
      .map((radio) => radio.getAttribute('data-access'));
    expect(offered, 'the dialog offers what the recipe needs').toContain('all');
    mount.clickAccessOption('all');
    expect(mount.getDialogAccessTier()).toBe('all');
    await mount.clickConfirmInstall();
    expect(installs[0]?.install_scope?.access).toBe('all');
  });
});

describe('D-295 — a webhook pack\'s dialog asks which webhook, and the install sends it', () => {
  /** The install requires one owner-chosen webhook per binding and refused every
   *  call without one; the dialog never asked, so a webhook pack could not be
   *  installed or updated from Settings → Packs at all. */
  const hookManifest = {
    ...manifest,
    slug: 'hook-pack',
    name: 'Hook pack',
    webhook_requirements: [{
      binding: 'deliveries',
      profile_ids: ['generic.static-header-token.v1'],
      required_event_types: ['delivery'],
      decoded_payload_access: 'metadata_only',
      source_truth_policy: 'delivery_payload_allowed',
    }],
  } as BulkPackManifest;
  const planEntry = (over: Record<string, unknown> = {}) => ({
    pack_slug: 'hook-pack',
    pack_name: 'Hook pack',
    binding: 'deliveries',
    vendor: 'generic',
    event_types: ['delivery'],
    candidates: [{ ingress_id: 'in-a', display_name: 'Alpha' }],
    ...over,
  });
  const mountWith = (
    plan: unknown[] | 'pending',
    entryOver: Partial<PackListEntry> = {},
  ) => {
    const host = makeFakeElement('div');
    const installs: Array<Record<string, unknown>> = [];
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [{ ...entry, slug: 'hook-pack', name: 'Hook pack', manifest: hookManifest, ...entryOver }] }),
      initialSlug: 'hook-pack',
      runInstall: async (args) => {
        installs.push(args as Record<string, unknown>);
        return { result: { ok: true } as never };
      },
      runInstallPreview: plan === 'pending'
        ? () => new Promise<InstallPreview>(() => {})
        : async () => ({ resolved: true, will_enable: [], hidden_count: 0, webhook_plan: plan as never }),
    });
    return { host, mount, installs };
  };
  const open = async (h: { mount: ReturnType<typeof mountPacksPanel> }) => {
    await h.mount.whenLoaded();
    h.mount.clickInstall('hook-pack');
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  const radios = (host: FakeElement) => findAllByAttr(host, PACKS_DIALOG_WEBHOOK_OPTION_ATTR);
  const installButton = (host: FakeElement) => findByAttr(host, PACKS_DIALOG_INSTALL_BTN_ATTR)!;
  const change = (el: FakeElement) => { for (const fn of el.listeners.get('change') ?? []) fn({ target: el }); };
  const text = (root: FakeElement): string => root.textContent + root.children.map(text).join('');

  it('⛔ the only webhook that fits is picked, shown, and SENT', async () => {
    const h = mountWith([planEntry()]);
    await open(h);
    expect(radios(h.host).map((radio) => [radio.getAttribute(PACKS_DIALOG_WEBHOOK_OPTION_ATTR), radio.checked]))
      .toEqual([['in-a', true]]);
    expect(installButton(h.host).disabled).toBe(false);
    await h.mount.clickConfirmInstall();
    expect(h.installs[0]?.webhook_bindings).toEqual([{ pack_slug: 'hook-pack', binding: 'deliveries', ingress_id: 'in-a' }]);
  });

  it('two fit: nothing is guessed, and Install waits until the owner chooses', async () => {
    const h = mountWith([planEntry({ candidates: [
      { ingress_id: 'in-a', display_name: 'Alpha' }, { ingress_id: 'in-b', display_name: 'Beta' },
    ] })]);
    await open(h);
    expect(radios(h.host).some((radio) => radio.checked)).toBe(false);
    expect(installButton(h.host).disabled).toBe(true);
    await h.mount.clickConfirmInstall();
    expect(h.installs).toHaveLength(0);
    // Even a click that reaches submit behind the button's back sends nothing.
    installButton(h.host).click();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(h.installs).toHaveLength(0);
    change(radios(h.host).find((radio) => radio.getAttribute(PACKS_DIALOG_WEBHOOK_OPTION_ATTR) === 'in-b')!);
    expect(installButton(h.host).disabled).toBe(false);
    await h.mount.clickConfirmInstall();
    expect(h.installs[0]?.webhook_bindings).toEqual([{ pack_slug: 'hook-pack', binding: 'deliveries', ingress_id: 'in-b' }]);
  });

  it('an update starts at the webhook in use, and says so', async () => {
    const h = mountWith([planEntry({
      candidates: [{ ingress_id: 'in-a', display_name: 'Alpha' }, { ingress_id: 'in-b', display_name: 'Beta' }],
      current: { ingress_id: 'in-b', display_name: 'Beta', fits: true },
    })], { installed: false, installed_any_version: true });
    await open(h);
    const picked = radios(h.host).find((radio) => radio.checked);
    expect(picked?.getAttribute(PACKS_DIALOG_WEBHOOK_OPTION_ATTR)).toBe('in-b');
    expect(text(findByAttr(h.host, PACKS_DIALOG_WEBHOOKS_ATTR)!)).toContain('Beta — in use now');
  });

  it('none fits: it says where to set one up, and Install waits', async () => {
    const h = mountWith([planEntry({ candidates: [] })]);
    await open(h);
    const section = findByAttr(h.host, PACKS_DIALOG_WEBHOOKS_ATTR)!;
    expect(text(section)).toContain('Set one up in Connections → Webhooks');
    // Only a pack set up on its thing's page offers that page (D-339 slice 24).
    expect(findByAttr(section, PACKS_DIALOG_WEBHOOK_SETUP_ATTR)).toBeNull();
    expect(installButton(h.host).disabled).toBe(true);
  });

  it('D-339 slice 24 — none fits Apple Health\'s: Connect Apple Health makes one in one step, the way by hand beside it', async () => {
    const h = mountWith([planEntry({ pack_slug: 'body-signals-apple-health', pack_name: 'Body signals from Apple Health', binding: 'apple_health_body_metrics', candidates: [] })]);
    await open(h);
    const section = findByAttr(h.host, PACKS_DIALOG_WEBHOOKS_ATTR)!;
    const setup = findByAttr(section, PACKS_DIALOG_WEBHOOK_SETUP_ATTR)!;
    expect(setup.tagName).toBe('A');
    expect(setup.getAttribute('href')).toBe('#yours/setup/body-signals-apple-health');
    expect(text(setup)).toBe('Connect Apple Health');
    expect(text(section)).toContain('None of your webhooks can deliver these yet. Connect Apple Health makes one in one step. Or set one up in Connections → Webhooks');
    expect(installButton(h.host).disabled).toBe(true);
  });

  it('while the preview is out, Install waits for it instead of being refused', async () => {
    const h = mountWith('pending');
    await open(h);
    expect(text(findByAttr(h.host, PACKS_DIALOG_WEBHOOKS_ATTR)!)).toContain('Checking your webhooks');
    expect(installButton(h.host).disabled).toBe(true);
    await h.mount.clickConfirmInstall();
    expect(h.installs).toHaveLength(0);
  });
});

describe('D-296 — an update names each automation it switches off', () => {
  /** A changed trigger that cannot be carried lands switched off; the owner
   *  must hear it before pressing Update, not find the automation silent. */
  const switchedOff = [
    { recipe_id: 'nudge-mail', name: 'Nudge on mail', reason: 'changed' as const },
    { recipe_id: 'file-intake', name: 'File intake', reason: 'removed' as const },
  ];
  const mountWith = (entryOver: Partial<PackListEntry>) => {
    const host = makeFakeElement('div');
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [{ ...entry, ...entryOver }] }),
      initialSlug: entry.slug,
      runInstall: async () => ({ result: { ok: true } as never }),
      runInstallPreview: async () => ({
        ...preview,
        triggers_switched_off: switchedOff,
        receptions_switched_off: [
          { endpoint_id: 'ep-contact', name: 'Get in touch', reason: 'params_changed' as const },
          { endpoint_id: 'ep-book', name: 'Book a call', reason: 'needs_owner' as const },
        ],
        settings_no_longer_used: [
          { recipe_id: 'import-bank-statement', recipe: 'Import a bank statement', setting: 'Thousands separator' },
          { recipe_id: 'nudge-mail', recipe: 'Nudge on mail', setting: 'Quiet hours' },
          { recipe_id: 'import-bank-statement', recipe: 'Import a bank statement', setting: 'Old currency' },
        ],
      }),
    });
    return { host, mount };
  };
  const text = (root: FakeElement): string => root.textContent + root.children.map(text).join('');

  it('⛔ one line per automation, saying what happens to it', async () => {
    const h = mountWith({ installed: false, installed_any_version: true });
    await openDialog({ ...h, calls: [] });
    const lines = findAllByAttr(h.host, PACKS_DIALOG_TRIGGER_OFF_ATTR);
    expect(lines.map((line) => [line.getAttribute(PACKS_DIALOG_TRIGGER_OFF_ATTR), line.getAttribute('role')]))
      .toEqual([['nudge-mail', 'alert'], ['file-intake', 'alert']]);
    expect(text(lines[0]!)).toBe('⚠ This update switches off “Nudge on mail”, which you have on: '
      + 'what starts it changes. Switch it back on in Automation after updating.');
    expect(text(lines[1]!)).toBe('⚠ This update switches off “File intake”, which you have on: '
      + 'it no longer starts by itself.');
  });

  it('a first install has nothing on to switch off, so it says nothing', async () => {
    const h = mountWith({ installed: false });
    await openDialog({ ...h, calls: [] });
    expect(findByAttr(h.host, PACKS_DIALOG_ATTR)).not.toBeNull();
    expect(findAllByAttr(h.host, PACKS_DIALOG_TRIGGER_OFF_ATTR)).toHaveLength(0);
    expect(findAllByAttr(h.host, PACKS_DIALOG_RECEPTION_OFF_ATTR)).toHaveLength(0);
    expect(findAllByAttr(h.host, PACKS_DIALOG_SETTINGS_OFF_ATTR)).toHaveLength(0);
  });

  it('⛔ D-303 — one line per recipe naming the saved settings the update stops using', async () => {
    const h = mountWith({ installed: false, installed_any_version: true });
    await openDialog({ ...h, calls: [] });
    const lines = findAllByAttr(h.host, PACKS_DIALOG_SETTINGS_OFF_ATTR);
    expect(lines.map((line) => [line.getAttribute(PACKS_DIALOG_SETTINGS_OFF_ATTR), line.getAttribute('role')]))
      .toEqual([['import-bank-statement', 'alert'], ['nudge-mail', 'alert']]);
    expect(text(lines[0]!)).toBe('⚠ This update drops settings you saved in “Import a bank statement”: '
      + '“Thousands separator”, “Old currency” no longer apply.');
    expect(text(lines[1]!)).toBe('⚠ This update drops a setting you saved in “Nudge on mail”: '
      + '“Quiet hours” no longer applies.');
  });

  it('⛔ D-299 — one line per Reception form or link the update stops, saying what to do', async () => {
    const h = mountWith({ installed: false, installed_any_version: true });
    await openDialog({ ...h, calls: [] });
    const lines = findAllByAttr(h.host, PACKS_DIALOG_RECEPTION_OFF_ATTR);
    expect(lines.map((line) => [line.getAttribute(PACKS_DIALOG_RECEPTION_OFF_ATTR), line.getAttribute('role')]))
      .toEqual([['ep-contact', 'alert'], ['ep-book', 'alert']]);
    expect(text(lines[0]!)).toBe('⚠ This update changes the answers “Get in touch” uses: it stops taking '
      + 'submissions until you re-enable it in Reception.');
    expect(text(lines[1]!)).toBe('⚠ This update needs your OK for “Book a call” to keep taking submissions: '
      + 'confirm it in Reception after updating.');
  });
});

describe('D-247 D15 — the seam is wired end to end', () => {
  const SRC = resolve(import.meta.dirname, '..');
  const read = (rel: string): string => readFileSync(resolve(SRC, rel), 'utf-8');

  it('webclient-bootstrap builds the caller off the rpc', () => {
    const src = read('webclient-bootstrap.ts');
    expect(src).toContain("rpcConn.call('packs.install_preview', args)");
    // …and hands it to the packs route. A built-but-unpassed caller is exactly
    // the shape of the bug.
    expect(src).toMatch(/\{\s*packsInstallPreviewCaller\s*\}/);
  });

  it('the packs route forwards it into the panel', () => {
    const src = read('packs/bootstrap-packs-route.ts');
    expect(src).toContain('runInstallPreview: opts.packsInstallPreviewCaller');
  });

  it('the panel passes it to the dialog', () => {
    const src = read('settings/packs-panel.ts');
    // Word-boundary, not a bare substring: `toContain('ensureInstallPreview(')`
    // stays green against a mutation that renames the call `XensureInstallPreview(`.
    expect(src).toMatch(/\bensureInstallPreview\(pack\.slug, pack\.manifest\)/);
    expect(src).toMatch(/\binstallPreview !== undefined \? \{ installPreview \}/);
  });
});

// ══════════════════════════════════════════════════════════════════
// D-305 — the dialog asks for what the packs it brings in need
// ══════════════════════════════════════════════════════════════════

describe('D-305 — an install asks for what the packs it brings in need', () => {
  /** Found driving a live server: Personal CRM's dialog offered only its own
   *  permissions, its foundation needs `notification_send`, and the install was
   *  refused with nothing on screen able to grant it. */
  const crm: BulkPackManifest = {
    ...manifest,
    slug: 'personal-crm',
    name: 'Personal CRM',
    dependencies: [{ type: 'pack', slug: 'personal-crm-foundation', min_version: 1 }],
  };
  const crmEntry: PackListEntry = { ...entry, slug: crm.slug, name: crm.name, manifest: crm };
  const needs = [{ permission: 'notification_send', needed_by: ['Personal CRM Foundation'] }];
  const mountWith = (runInstallPreview: PacksInstallPreviewCaller) => {
    const host = makeFakeElement('div');
    const installs: Array<{ granted_permissions: readonly string[] }> = [];
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [crmEntry] }),
      initialSlug: crmEntry.slug,
      runInstall: async (args) => { installs.push(args); return { result: { ok: true } as never }; },
      runInstallPreview,
    });
    return { host, mount, installs };
  };
  const drain = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

  it('⛔ the dependency\'s permission is offered, checked, naming the pack that needs it — and sent', async () => {
    const h = mountWith(async () => ({ ...preview, dependency_requires: needs }));
    await h.mount.whenLoaded();
    h.mount.clickInstall(crmEntry.slug);
    await drain();
    const box = findAllByAttr(h.host, PACKS_DIALOG_PERMISSION_ATTR)
      .find((el) => el.getAttribute(PACKS_DIALOG_PERMISSION_ATTR) === 'notification_send');
    expect(box?.checked).toBe(true);
    const note = findByAttr(h.host, PACKS_DIALOG_PERMISSION_NEEDED_BY_ATTR);
    expect(note?.textContent).toBe(' (needed by Personal CRM Foundation, which installs with it)');
    await h.mount.clickConfirmInstall();
    expect(h.installs).toHaveLength(1);
    expect(h.installs[0]!.granted_permissions).toContain('notification_send');
  });

  it('⛔ until the preview says, Install waits — the install would refuse', async () => {
    let answer!: (value: InstallPreview) => void;
    const h = mountWith(() => new Promise((resolve) => { answer = resolve; }));
    await h.mount.whenLoaded();
    h.mount.clickInstall(crmEntry.slug);
    await drain();
    const install = findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!;
    expect(install.disabled).toBe(true);
    expect(install.getAttribute('aria-describedby')).toBe('packs-dialog-permissions-checking');
    await h.mount.clickConfirmInstall();
    expect(h.installs).toHaveLength(0);
    // It lands after the dialog opened (the dialog is what asks): the permission
    // joins the selection then, checked.
    answer({ ...preview, dependency_requires: needs });
    await drain();
    expect(h.mount.getDialogPermissions().has('notification_send')).toBe(true);
    expect(findByAttr(h.host, PACKS_DIALOG_INSTALL_BTN_ATTR)!.disabled).toBe(false);
  });

  it('reopened with the preview already in hand, it starts checked again', async () => {
    const h = mountWith(async () => ({ ...preview, dependency_requires: needs }));
    await h.mount.whenLoaded();
    h.mount.clickInstall(crmEntry.slug);
    await drain();
    h.mount.togglePermission('notification_send');
    h.mount.clickCancelDialog();
    h.mount.clickInstall(crmEntry.slug);
    await drain();
    expect(h.mount.getDialogPermissions().has('notification_send')).toBe(true);
  });

  it('the owner can still untick it', async () => {
    const h = mountWith(async () => ({ ...preview, dependency_requires: needs }));
    await h.mount.whenLoaded();
    h.mount.clickInstall(crmEntry.slug);
    await drain();
    expect(h.mount.togglePermission('notification_send')).toBe(false);
    await h.mount.clickConfirmInstall();
    expect(h.installs[0]!.granted_permissions).not.toContain('notification_send');
  });
});

// ══════════════════════════════════════════════════════════════════
// D-310, as D-346 C (ruling 1) reshaped it — the dialog lists the packs it
// brings in: Install all, at what the actions need, or each one's own Install…
// ══════════════════════════════════════════════════════════════════

describe('D-346 C — the packs an install brings in: Install all, or each in its own dialog', () => {
  /** Driven live (D-310): Month-end closer brought Ledger book in at its authored
   *  read defaults, and every booking was refused `operation_not_granted`. D-310
   *  then asked what each may do inside this dialog: 24 choices for Codex Issue
   *  Pipeline, in a panel 3,705 px tall. The owner (D-346 ruling 1): install each,
   *  or install all together. */
  const closer: BulkPackManifest = {
    ...manifest,
    slug: 'month-end-closer',
    name: 'Month-end closer',
    dependencies: [
      { type: 'pack', slug: 'ledger-book', min_version: 2 },
      { type: 'pack', slug: 'statement-import', min_version: 1 },
    ],
  };
  const closerEntry: PackListEntry = { ...entry, slug: closer.slug, name: closer.name, manifest: closer };
  const ledger = {
    pack_slug: 'ledger-book',
    name: 'Ledger book',
    needed_by: ['Month-end closer'],
    access_options: ['read', 'write', 'all'] as const,
    needs: { access: 'write' as const, by: ['Month-end closer'] },
  };
  const statements = {
    pack_slug: 'statement-import',
    name: 'Bank statement import',
    needed_by: ['Month-end closer'],
    access_options: ['read', 'write', 'all'] as const,
  };
  const withPacks = (packs: unknown[]): InstallPreview =>
    ({ ...preview, dependency_packs: packs as never });
  const mountWith = (runInstallPreview: PacksInstallPreviewCaller) => {
    const host = makeFakeElement('div');
    const installs: Array<Record<string, unknown>> = [];
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [closerEntry] }),
      initialSlug: closerEntry.slug,
      runInstall: async (args) => { installs.push(args as Record<string, unknown>); return { result: { ok: true } as never }; },
      runInstallPreview,
    });
    return { host, mount, installs };
  };
  const drain = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  const open = async (h: { mount: ReturnType<typeof mountPacksPanel> }): Promise<void> => {
    await h.mount.whenLoaded();
    h.mount.clickInstall(closerEntry.slug);
    await drain();
  };
  const text = (root: FakeElement): string => root.textContent + root.children.map(text).join('');
  const row = (host: FakeElement, slug: string): FakeElement | undefined =>
    findAllByAttr(host, PACKS_DIALOG_DEPENDENCY_ATTR).find((el) => el.getAttribute(PACKS_DIALOG_DEPENDENCY_ATTR) === slug);
  const rows = (host: FakeElement): Array<string | null> =>
    findAllByAttr(host, PACKS_DIALOG_DEPENDENCY_ATTR).map((el) => el.getAttribute(PACKS_DIALOG_DEPENDENCY_ATTR));
  const ownInstall = (host: FakeElement, slug: string): FakeElement | undefined =>
    findAllByAttr(host, PACKS_DIALOG_DEPENDENCY_INSTALL_ATTR)
      .find((el) => el.getAttribute(PACKS_DIALOG_DEPENDENCY_INSTALL_ATTR) === slug);
  const needsLine = (host: FakeElement, slug: string): string | undefined =>
    findAllByAttr(host, PACKS_DIALOG_DEPENDENCY_NEEDS_ATTR)
      .find((el) => el.getAttribute(PACKS_DIALOG_DEPENDENCY_NEEDS_ATTR) === slug)?.textContent;
  const installLabel = (host: FakeElement): string | undefined => findByAttr(host, PACKS_DIALOG_INSTALL_BTN_ATTR)?.textContent;
  const dialogSlug = (host: FakeElement): string | null | undefined =>
    findByAttr(host, PACKS_DIALOG_ATTR)?.getAttribute(PACKS_DIALOG_SLUG_ATTR);

  it('⛔ lists each pack it brings in with what Install all gives it, and its own Install…', async () => {
    const h = mountWith(async () => withPacks([ledger, statements]));
    await open(h);
    const section = findByAttr(h.host, PACKS_DIALOG_DEPENDENCIES_ATTR)!;
    expect(text(section)).toContain('Month-end closer needs 2 Packs that are not installed');
    expect(text(row(h.host, 'ledger-book')!)).toContain('Ledger book');
    expect(text(row(h.host, 'ledger-book')!)).toContain('Needed by Month-end closer.');
    expect(needsLine(h.host, 'ledger-book'))
      .toBe('Month-end closer adds and changes things in it. Install all gives it Read + write.');
    expect(needsLine(h.host, 'statement-import')).toBe('Install all gives it Read only.');
    // No choice of Access inside this dialog any more: each pack has its own.
    expect(findAllByAttr(h.host, 'data-recued-packs-dialog-dependency-access')).toEqual([]);
    expect(ownInstall(h.host, 'ledger-book')?.textContent).toBe('Install…');
    expect(ownInstall(h.host, 'statement-import')?.textContent).toBe('Install…');
    expect(installLabel(h.host)).toBe('Install all 2 and Month-end closer');
  });

  it('says which of them the install connects by itself, and where to', async () => {
    const h = mountWith(async () => ({
      ...withPacks([ledger, statements]), keyless_connections: [{ pack_slug: 'statement-import', address: 'https://rates.example.com' }],
    }));
    await open(h);
    expect(text(row(h.host, 'statement-import')!)).toContain('Also connects to https://rates.example.com, which asks for no key.');
    expect(text(row(h.host, 'ledger-book')!)).not.toContain('Also connects');
  });

  it('⛔ Install all sends each at what the actions need, with the pack\'s own audience', async () => {
    const h = mountWith(async () => withPacks([ledger, statements]));
    await open(h);
    await h.mount.clickConfirmInstall();
    const audience = { owner: true, all_customers: false, all_other_contracts: false };
    expect(h.installs[0]?.dependency_install_scopes).toEqual([
      { pack_slug: 'ledger-book', install_scope: { access: 'write', audience } },
      { pack_slug: 'statement-import', install_scope: { access: 'read', audience } },
    ]);
  });

  it('one pack brought in: the button names it', async () => {
    const h = mountWith(async () => withPacks([ledger]));
    await open(h);
    expect(text(findByAttr(h.host, PACKS_DIALOG_DEPENDENCIES_ATTR)!)).toContain('Month-end closer needs 1 Pack that is not installed');
    expect(installLabel(h.host)).toBe('Install Ledger book and Month-end closer');
  });

  it('who may use them follows the pack\'s own audience', async () => {
    const h = mountWith(async () => withPacks([ledger]));
    await open(h);
    h.mount.clickScopeOption('all_customers');
    await h.mount.clickConfirmInstall();
    const sent = h.installs[0]?.dependency_install_scopes as Array<{ install_scope: { audience: unknown } }>;
    expect(sent[0]?.install_scope.audience).toEqual(h.installs[0]?.install_scope
      && (h.installs[0].install_scope as { audience: unknown }).audience);
    expect((sent[0]?.install_scope.audience as { all_customers: boolean }).all_customers).toBe(true);
  });

  it('⛔ a server that predates D-310 lists none, so none is asked and none is sent', async () => {
    const h = mountWith(async () => preview);
    await open(h);
    expect(findByAttr(h.host, PACKS_DIALOG_DEPENDENCIES_ATTR)).toBeNull();
    expect(installLabel(h.host)).toBe('Install');
    await h.mount.clickConfirmInstall();
    expect(h.installs).toHaveLength(1);
    expect(h.installs[0]).not.toHaveProperty('dependency_install_scopes');
  });

  it('a pack the install only updates has no Install…; one with nothing to grant has one; neither is sent', async () => {
    const h = mountWith(async () => withPacks([
      { ...ledger, updates: true },
      { ...statements, access_options: [] },
    ]));
    await open(h);
    expect(text(row(h.host, 'ledger-book')!)).toContain('Installed already. This updates it for Month-end closer.');
    expect(ownInstall(h.host, 'ledger-book')).toBeUndefined();
    expect(text(row(h.host, 'statement-import')!)).toContain('Nothing to choose for it.');
    expect(ownInstall(h.host, 'statement-import')).toBeDefined();
    await h.mount.clickConfirmInstall();
    expect(h.installs[0]).not.toHaveProperty('dependency_install_scopes');
  });

  it('Install all never gives a tier the pack does not offer, and says those steps will be refused', async () => {
    const h = mountWith(async () => withPacks([{ ...statements, access_options: ['read', 'write'], needs: { access: 'all', by: ['Month-end closer'] } }]));
    await open(h);
    expect(h.mount.getDialogDependencyScopes()?.[0]?.install_scope.access).toBe('write');
    expect(needsLine(h.host, 'statement-import')).toBe('Month-end closer deletes things in it or changes its settings. '
      + 'Install all gives it Read + write, the most it offers, so those steps will be refused.');
  });

  // D-310 REV 2 — what a pack's OWN workflows need, which nothing else in the
  // install may say: Seller Quote Request, brought in by Seller Quote Payment
  // Events, had its own opening and pricing of requests refused at Read.
  const quotes = {
    pack_slug: 'seller-quote-request',
    name: 'Seller Quote Request',
    needed_by: ['Month-end closer'],
    access_options: ['read', 'write', 'all'] as const,
    own_needs: 'write' as const,
  };

  it('⛔ REV 2 — a pack whose own workflows write is given what they need, and the row says why', async () => {
    const h = mountWith(async () => withPacks([quotes]));
    await open(h);
    expect(needsLine(h.host, 'seller-quote-request'))
      .toBe('Some of its own workflows add and change things. Install all gives it Read + write.');
    expect(h.mount.getDialogDependencyScopes()?.[0]?.install_scope.access).toBe('write');
  });

  it('REV 2 — both at once: names both, and gives the higher of the two', async () => {
    const h = mountWith(async () => withPacks([{ ...ledger, own_needs: 'all' }]));
    await open(h);
    expect(needsLine(h.host, 'ledger-book')).toBe('Month-end closer adds and changes things in it. '
      + 'Some of its own workflows delete things or change settings. Install all gives it Full access.');
    expect(h.mount.getDialogDependencyScopes()?.[0]?.install_scope.access).toBe('all');
  });

  /** Three packs on the panel; an install flips its pack to installed, and the
   *  closer's preview lists only what is still not installed. */
  const mountFlow = () => {
    const host = makeFakeElement('div');
    const installs: Array<Record<string, unknown>> = [];
    const selected: Array<string | null> = [];
    const installed = new Set<string>();
    const asEntry = (pack: { pack_slug: string; name: string }): PackListEntry => ({
      ...entry, slug: pack.pack_slug, name: pack.name, manifest: { ...manifest, slug: pack.pack_slug, name: pack.name },
    });
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [closerEntry, asEntry(ledger), asEntry(statements)]
        .map((pack) => ({ ...pack, installed: installed.has(pack.slug) })) }),
      initialSlug: closerEntry.slug,
      onSelectSlug: (slug) => { selected.push(slug); },
      runInstall: async (args) => {
        installs.push(args as Record<string, unknown>);
        installed.add((args as { manifest: { slug: string } }).manifest.slug);
        return { result: { ok: true } as never };
      },
      runInstallPreview: async (args) => ((args as { manifest: { slug: string } }).manifest.slug === closer.slug
        ? withPacks([ledger, statements].filter((pack) => !installed.has(pack.pack_slug)))
        : preview),
    });
    return { host, mount, installs, selected };
  };

  it('⛔ Install… opens that pack\'s own dialog on its page; its install brings this one back, asked again, without it', async () => {
    const h = mountFlow();
    await open(h);
    expect(rows(h.host)).toEqual(['ledger-book', 'statement-import']);
    h.mount.clickInstallDependency('ledger-book');
    await drain();
    expect(h.selected.at(-1)).toBe('ledger-book');
    expect(dialogSlug(h.host)).toBe('ledger-book');
    await h.mount.clickConfirmInstall();
    await drain();
    expect(h.installs.map((args) => (args.manifest as { slug: string }).slug)).toEqual(['ledger-book']);
    // Ledger book went in at its own dialog's choice; the closer's dialog is back.
    expect(h.installs[0]).not.toHaveProperty('dependency_install_scopes');
    expect(h.selected.at(-1)).toBe(closer.slug);
    expect(dialogSlug(h.host)).toBe(closer.slug);
    expect(rows(h.host)).toEqual(['statement-import']);
    expect(installLabel(h.host)).toBe('Install Bank statement import and Month-end closer');
  });

  it('cancelled, its dialog goes back to the one it left; any other dialog ending forgets it', async () => {
    const h = mountFlow();
    await open(h);
    h.mount.clickInstallDependency('ledger-book');
    await drain();
    expect(dialogSlug(h.host)).toBe('ledger-book');
    h.mount.clickCancelDialog();
    await drain();
    expect(dialogSlug(h.host)).toBe(closer.slug);
    expect(rows(h.host)).toEqual(['ledger-book', 'statement-import']);
    // The closer's own dialog, cancelled: nothing to go back to.
    h.mount.clickCancelDialog();
    await drain();
    expect(findByAttr(h.host, PACKS_DIALOG_ATTR)).toBeNull();
  });

  // D-346 — an update whose new version brings a pack in: its button and its list
  // say what the update does, in the button's own verb. The list said "Install all"
  // while the button said "Update".
  it('an update that brings packs in says so: the button, the list and each row', async () => {
    const updating: PackListEntry = { ...closerEntry, installed: false, installed_any_version: true };
    const mountUpdate = (packs: unknown[]) => {
      const host = makeFakeElement('div');
      const mount = mountPacksPanel({
        host: host as unknown as HTMLElement,
        document: makeFakeDocument() as unknown as Document,
        runList: async () => ({ packs: [updating] }),
        initialSlug: updating.slug,
        runInstall: async () => ({ result: { ok: true } as never }),
        runInstallPreview: async () => withPacks(packs),
      });
      return { host, mount };
    };
    const one = mountUpdate([ledger]);
    await open(one);
    expect(installLabel(one.host)).toBe('Update and install Ledger book');
    expect(text(findByAttr(one.host, PACKS_DIALOG_DEPENDENCIES_ATTR)!)).toContain('Update brings it in with what the actions need');
    expect(needsLine(one.host, 'ledger-book'))
      .toBe('Month-end closer adds and changes things in it. Update gives it Read + write.');
    const two = mountUpdate([ledger, statements]);
    await open(two);
    expect(installLabel(two.host)).toBe('Update and install all 2');
    expect(needsLine(two.host, 'statement-import')).toBe('Update gives it Read only.');
  });

  /** A chain: the closer needs Ledger book, and Ledger book needs Bank statement
   *  import. Each preview lists what is still not installed below it. */
  const mountChain = () => {
    const host = makeFakeElement('div');
    const installs: Array<Record<string, unknown>> = [];
    const selected: Array<string | null> = [];
    const installed = new Set<string>();
    const statementsForLedger = { ...statements, needed_by: ['Ledger book'] };
    const asEntry = (pack: { pack_slug: string; name: string }): PackListEntry => ({
      ...entry, slug: pack.pack_slug, name: pack.name, manifest: { ...manifest, slug: pack.pack_slug, name: pack.name },
    });
    const missing = (packs: Array<{ pack_slug: string }>) => packs.filter((pack) => !installed.has(pack.pack_slug));
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      runList: async () => ({ packs: [closerEntry, asEntry(ledger), asEntry(statements)]
        .map((pack) => ({ ...pack, installed: installed.has(pack.slug) })) }),
      initialSlug: closerEntry.slug,
      onSelectSlug: (slug) => { selected.push(slug); },
      runInstall: async (args) => {
        installs.push(args as Record<string, unknown>);
        installed.add((args as { manifest: { slug: string } }).manifest.slug);
        return { result: { ok: true } as never };
      },
      runInstallPreview: async (args) => {
        const slug = (args as { manifest: { slug: string } }).manifest.slug;
        if (slug === closer.slug) return withPacks(missing([ledger, statementsForLedger]));
        if (slug === ledger.pack_slug) return withPacks(missing([statementsForLedger]));
        return preview;
      },
    });
    return { host, mount, installs, selected };
  };

  it('⛔ a chain: an Install… inside an Install… comes back through each dialog it left, innermost first', async () => {
    const h = mountChain();
    await open(h);
    expect(rows(h.host)).toEqual(['ledger-book', 'statement-import']);
    h.mount.clickInstallDependency('ledger-book');
    await drain();
    expect(dialogSlug(h.host)).toBe('ledger-book');
    expect(rows(h.host)).toEqual(['statement-import']);
    h.mount.clickInstallDependency('statement-import');
    await drain();
    expect(dialogSlug(h.host)).toBe('statement-import');
    await h.mount.clickConfirmInstall();
    await drain();
    // Back to Ledger book, which now brings nothing in.
    expect(dialogSlug(h.host)).toBe('ledger-book');
    expect(rows(h.host)).toEqual([]);
    await h.mount.clickConfirmInstall();
    await drain();
    // ⛔ And on to the closer: one slot of the way back forgot it here.
    expect(dialogSlug(h.host)).toBe(closer.slug);
    expect(h.selected.at(-1)).toBe(closer.slug);
    expect(rows(h.host)).toEqual([]);
    expect(h.installs.map((args) => (args.manifest as { slug: string }).slug)).toEqual(['statement-import', 'ledger-book']);
  });

  const ownLine = (host: FakeElement): string | undefined => findByAttr(host, INSTALL_GRANT_OWN_NEEDS_ATTR)?.textContent;
  /** The Access choices' hints, in order (Read first). Scope's hints are
   *  `igp-scope-hint` and say "This is what we suggest." of "You", rightly. */
  const accessHints = (root: FakeElement): string[] => [
    ...(root.className === 'igp-access-hint' ? [root.textContent] : []),
    ...root.children.flatMap(accessHints),
  ];
  const readHint = (host: FakeElement): string | undefined =>
    accessHints(findByAttr(host, INSTALL_GRANT_PICKER_ATTR)!)[0];

  it('⛔ REV 2 — the pack\'s own picker says it too, and stops suggesting the tier that refuses them', async () => {
    const h = mountWith(async () => ({ ...preview, own_needs: 'all' }));
    await open(h);
    expect(ownLine(h.host))
      .toBe('Some of this Pack’s own workflows delete things or change settings. Choose Full access, or those steps will be refused.');
    expect(readHint(h.host)).toBe('Look at things only. Safe, and running it twice changes nothing.');
    h.mount.clickAccessOption('all');
    expect(ownLine(h.host)).toBe('Some of this Pack’s own workflows delete things or change settings.');
  });

  it('REV 2 — a server that predates it sends no `own_needs`: no note, and Read is still suggested', async () => {
    const looks = { ...preview, will_enable: [{ ...preview.will_enable[0]!, grant_class: 'read_adapter' as const, top_risk: 'read' as const }] };
    const h = mountWith(async () => looks);
    await open(h);
    expect(ownLine(h.host)).toBeUndefined();
    expect(readHint(h.host)).toBe('Look at things only. Safe, and running it twice changes nothing. This is what we suggest.');
  });

  // D-247 D15.1 — nor is it suggested where it leaves some of the Pack's Recipes off for the owner's own AI.
  it('⛔ Read is not suggested for a Pack whose Recipes it leaves off', async () => {
    const h = mountWith(async () => preview);
    await open(h);
    expect(ownLine(h.host)).toBeUndefined();
    expect(readHint(h.host)).toBe('Look at things only. Safe, and running it twice changes nothing.');
  });

  /** D-247 D15.1 — nobody picks a level for a Pack brought in here, so its row says what its Recipes get at the one it has. */
  it('⛔ the row of a Pack brought in says how many of its Recipes the owner\'s own AI gets', async () => {
    const recipes = (pack: string, ...risks: Array<'read' | 'write' | 'destructive'>) =>
      risks.map((top_risk, at) => ({ recipe_id: `${pack}-${at}`, top_risk, owner_switch: { on: true } }));
    const h = mountWith(async () => withPacks([
      { ...statements, recipes: recipes('statements', 'read', 'read', 'write', 'destructive') }, { ...ledger, recipes: recipes('ledger', 'read', 'write') },
    ]));
    await open(h);
    expect(needsLine(h.host, 'statement-import')).toBe('Install all gives it Read only. Your own AI can use 2 of its 4 Recipes then.');
    // Read + write covers both of Ledger book's, so there is nothing to add.
    expect(needsLine(h.host, 'ledger-book')).toBe('Month-end closer adds and changes things in it. Install all gives it Read + write.');
    // The owner left themselves out in step 2, for the Packs it brings in as for this one.
    tick(owner(h.host), false);
    expect(needsLine(h.host, 'ledger-book')).toBe('Month-end closer adds and changes things in it. Install all gives it Read + write. '
      + 'Your own AI can use none of its 2 Recipes, since “You” is not ticked in step 2.');
  });
});

// ══════════════════════════════════════════════════════════════════
// D-311 — a pack resolved from the marketplace previews from the marketplace
// ══════════════════════════════════════════════════════════════════

describe('D-311 — a marketplace pack\'s preview resolves from the marketplace', () => {
  /** On a deployed server the Packs list is the marketplace catalog; a pack not
   *  in the roster is resolved (`packs.resolveBySlug`) and installs by slug. Its
   *  preview was sent the manifest alone, so the server looked its recipes and
   *  the packs it brings in up among the bundled packs — the foundation packs
   *  only there — and the dialog listed nothing it brings in. */
  const book: BulkPackManifest = {
    ...manifest,
    slug: 'invoice-book',
    name: 'Invoice Book',
    dependencies: [{ type: 'pack', slug: 'billable-hours', min_version: 1 }],
  };
  const hours = {
    pack_slug: 'billable-hours',
    name: 'Billable Hours',
    needed_by: ['Invoice Book'],
    access_options: ['read', 'write', 'all'] as const,
    needs: { access: 'all' as const, by: ['Invoice Book'] },
  };
  const mountMarketplace = () => {
    const host = makeFakeElement('div');
    const previews: Array<Record<string, unknown>> = [];
    const bySlug: Array<Record<string, unknown>> = [];
    const mount = mountPacksPanel({
      host: host as unknown as HTMLElement,
      document: makeFakeDocument() as unknown as Document,
      // The roster (a deployed server's) does not carry Invoice Book.
      runList: async () => ({ packs: [entry] }),
      initialSlug: 'invoice-book',
      onSelectSlug: () => undefined,
      runResolvePack: async () => ({ manifest: book }),
      runInstall: async () => ({ result: { ok: true } as never }),
      runInstallBySlug: async (args) => { bySlug.push(args as Record<string, unknown>); return { result: { ok: true } as never }; },
      runInstallPreview: async (args) => {
        previews.push(args as Record<string, unknown>);
        return { ...preview, dependency_packs: [hours] as never };
      },
    });
    return { host, mount, previews, bySlug };
  };
  const drain = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

  it('⛔ the preview asks for the marketplace, and the install sends each pack\'s Access', async () => {
    const h = mountMarketplace();
    await h.mount.whenLoaded();
    await drain();
    h.mount.clickInstall('invoice-book');
    await drain();
    expect(h.previews).toHaveLength(1);
    expect(h.previews[0]).toEqual({ manifest: book, marketplace: true });
    expect(findByAttr(h.host, PACKS_DIALOG_DEPENDENCY_ATTR)?.getAttribute(PACKS_DIALOG_DEPENDENCY_ATTR))
      .toBe('billable-hours');
    await h.mount.clickConfirmInstall();
    expect(h.bySlug).toHaveLength(1);
    expect(h.bySlug[0]).toMatchObject({
      slug: 'invoice-book',
      dependency_install_scopes: [{ pack_slug: 'billable-hours', install_scope: { access: 'all' } }],
    });
  });

  it('a pack the roster carries previews as before, without the flag', async () => {
    const calls: unknown[] = [];
    const h = setup(async (args) => { calls.push(args); return preview; });
    await openDialog(h);
    expect(calls).toEqual([{ manifest }]);
  });
});
