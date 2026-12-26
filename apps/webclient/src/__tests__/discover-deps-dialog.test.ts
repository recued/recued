/** Discover deps box — the recipe install consent dialog. */

import { describe, expect, it, vi } from 'vitest';

import {
  mountRecipeInstallDialog,
  RECIPE_DIALOG_CANCEL_ATTR,
  RECIPE_DIALOG_DEP_ATTR,
  RECIPE_DIALOG_DEP_NOTE_ATTR,
  RECIPE_DIALOG_DEP_TOGGLE_ATTR,
  RECIPE_DIALOG_ERROR_ATTR,
  RECIPE_DIALOG_INSTALL_ATTR,
  RECIPE_DIALOG_STYLES,
  RECIPE_DIALOG_CONNECT_ATTR,
  type MountRecipeInstallDialogOptions,
  type DialogInstallOutcome,
  type PackInstall,
} from '../discover/recipe-install-dialog.js';
import type { NeededPack } from '../discover/pack-choices.js';
import {
  INSTALL_GRANT_ACCESS_OPTION_ATTR,
  INSTALL_GRANT_OWN_NEEDS_ATTR,
  INSTALL_GRANT_PICKER_ATTR,
  INSTALL_GRANT_SCOPE_OPTION_ATTR,
  INSTALL_GRANT_START_NOTE_ATTR,
} from '../settings/install-grant-picker.js';
import {
  INSTALL_CONNECT_ALSO_ATTR,
  INSTALL_CONNECT_CANDIDATE_ATTR,
  INSTALL_CONNECT_CUSTOMIZE_ATTR,
  INSTALL_CONNECT_ENROLL_ATTR,
  INSTALL_CONNECT_NONE_ATTR,
} from '../settings/install-connect-picker.js';
import { INSTALL_RECIPE_ON_ATTR, type InstallPreviewRecipe } from '../settings/install-recipe-list.js';
import type { InstallDependencyPack, InstallPreview } from '../settings/packs-install-dialog.js';
import { PACK_INSTALL_OFFER_REF_ATTR } from '../shell/pack-install-offer.js';
import type { BulkPackManifest, OpKind, OwnerRecipeSwitch, PackContentRef, RiskTier } from '@recued/contracts';

/** A pack whose by-value composition binds a single non-`cli` op → a non-null
 *  grant model → the co-install row renders the {Access × Scope} picker. */
const connManifest = (
  slug: string,
  opRisk: RiskTier = 'read',
  kind: OpKind = 'connection',
): BulkPackManifest => ({
  manifest_version: 2,
  slug,
  publisher: 'recued-core',
  name: slug,
  description: '',
  version: 1,
  recipes: [],
  requires: [],
  tags: [],
  service_kind: 'entity_platform',
  contents: [
    {
      type: 'composition',
      composition: {
        schema_version: 1,
        slug: `${slug}-composition`,
        ingredients: [{ slug: 'vendor', kind }],
        operations: [
          { op: `${slug}.op`, ingredient: 'vendor', risk: opRisk, approval: opRisk === 'read' ? 'never' : 'ask', bind: {} },
        ],
      },
    } as PackContentRef,
  ],
});

const makeEl = (tag: string, onFocus?: (el: any) => void) => {
  const children: any[] = [];
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const el: any = {
    tagName: tag.toUpperCase(),
    textContent: '',
    children,
    attrs,
    listeners,
    parent: null,
    get firstChild() {
      return children[0] ?? null;
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    appendChild: (c: any) => {
      c.parent = el;
      children.push(c);
      return c;
    },
    removeChild: (c: any) => {
      const i = children.indexOf(c);
      if (i >= 0) children.splice(i, 1);
      c.parent = null;
      return c;
    },
    addEventListener: (t: string, fn: (ev: unknown) => void) => {
      const a = listeners.get(t) ?? [];
      a.push(fn);
      listeners.set(t, a);
    },
    removeEventListener: () => {},
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    focus: () => onFocus?.(el),
  };
  return el;
};
const fakeDoc = () => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const doc: any = {
    activeElement: null,
    listeners,
    addEventListener: (type: string, listener: (ev: unknown) => void) => {
      const current = listeners.get(type) ?? [];
      current.push(listener);
      listeners.set(type, current);
    },
    removeEventListener: (type: string, listener: (ev: unknown) => void) => {
      const current = listeners.get(type);
      if (current === undefined) return;
      const index = current.indexOf(listener);
      if (index >= 0) current.splice(index, 1);
    },
    dispatch: (type: string, event: unknown) => {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    },
  };
  doc.createElement = (tag: string) => makeEl(tag, (el) => {
    doc.activeElement = el;
  });
  return doc as Document & { dispatch(type: string, event: unknown): void };
};

const walk = (el: any, pred: (e: any) => boolean, out: any[] = []): any[] => {
  for (const c of el.children ?? []) {
    if (pred(c)) out.push(c);
    walk(c, pred, out);
  }
  return out;
};
const depRows = (host: any) => walk(host, (e) => e.getAttribute?.(RECIPE_DIALOG_DEP_ATTR) !== null);
const installBtn = (host: any) => walk(host, (e) => e.getAttribute?.(RECIPE_DIALOG_INSTALL_ATTR) !== null)[0];
const cancelBtn = (host: any) => walk(host, (e) => e.getAttribute?.(RECIPE_DIALOG_CANCEL_ATTR) !== null)[0];
const dialogBox = (host: any) => walk(host, (e) => e.getAttribute?.('role') === 'dialog')[0];
const depToggles = (host: any) => walk(host, (e) => e.getAttribute?.(RECIPE_DIALOG_DEP_TOGGLE_ATTR) !== null);
const errors = (host: any) => walk(host, (e) => e.getAttribute?.(RECIPE_DIALOG_ERROR_ATTR) !== null);
const pickers = (host: any) => walk(host, (e) => e.getAttribute?.(INSTALL_GRANT_PICKER_ATTR) !== null);
const scopeRadios = (host: any) => walk(host, (e) => e.getAttribute?.(INSTALL_GRANT_SCOPE_OPTION_ATTR) !== null);
const collectText = (host: any): string =>
  [host, ...walk(host, () => true)].map((e) => e.textContent ?? '').join(' ');

const byAttr = (host: any, attr: string) => walk(host, (e) => e.getAttribute?.(attr) != null);
const change = (control: any) => { for (const listener of control.listeners.get('change') ?? []) listener({}); };
const press = (control: any) => { for (const listener of control.listeners.get('click') ?? []) listener({}); };

/** A pack the recipe needs that is not in yet and has nothing to choose. */
const dep = (
  { pack = 'p', requires = [], recipes = [], ...over }: Partial<NeededPack> & Partial<Pick<BulkPackManifest, 'requires' | 'recipes'>>,
): NeededPack => ({
  pack_ref: `recued-core.${pack}`,
  publisher: 'recued-core',
  pack,
  name: pack,
  installed: false,
  choices: {
    manifest: { ...connManifest(pack), contents: [], requires, recipes },
    preview: { resolved: true, will_enable: [], hidden_count: 0 },
  },
  ...over,
});

const recipe = { recipe_id: 'deal-risk', name: 'Deal Risk', publisher_id: 'recued-core', version: 3, description: 'Scores a deal.' };

const setup = (over: Partial<MountRecipeInstallDialogOptions> = {}) => {
  const document = fakeDoc();
  const host = document.createElement('div') as any;
  const installPack = vi.fn(async (_install: PackInstall): Promise<DialogInstallOutcome> => ({ ok: true }));
  // As Discover wires it: what the recipe's install asks, then its packs, then the recipe.
  const installRecipe = vi.fn(async (_recipe_id: string, bringInPacks?: () => Promise<boolean>) =>
    (bringInPacks === undefined || await bringInPacks() ? { ok: true } : { ok: false, cancelled: true }));
  const onInstalled = vi.fn();
  const dialog = mountRecipeInstallDialog({
    host: host as unknown as HTMLElement,
    document,
    installPack,
    installRecipe,
    onInstalled,
    ...over,
  });
  return { host, document, dialog, installPack, installRecipe, onInstalled };
};

const deps: NeededPack[] = [
  dep({ pack: 'hubspot', name: 'HubSpot', installed: true, service_kind: 'entity_platform' }),
  dep({ pack: 'salesforce', name: 'Salesforce', requires: ['install_bulk_pack', 'read_connection_salesforce'] }),
  dep({ pack: 'thirdparty', choices: undefined }),
];

describe('mountRecipeInstallDialog', () => {
  it('opens with a row per dep and defaults selection to the missing packs it can bring in', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, deps);
    expect(dialog.isOpen()).toBe(true);
    expect(depRows(host)).toHaveLength(3);
    // hubspot installed (no checkbox), salesforce missing (checked), thirdparty
    // only from its own page (a link to it) → only salesforce selected.
    expect(dialog.getSelectedPacks()).toEqual(['salesforce']);
  });

  it('with no pack missing says what the recipe does, and lists the packs it uses, if any', () => {
    const { host, dialog } = setup();
    const said = (): string[] => walk(host, (e) => (e.textContent ?? '') !== '').map((e) => e.textContent);
    dialog.open(recipe, []);
    expect(said()).toContain('Scores a deal.');
    expect(said()).not.toContain('This Recipe uses these Packs');
    expect(said().some((text) => text.endsWith('selected'))).toBe(false);
    expect(installBtn(host).textContent).toBe('Install recipe');

    dialog.open(recipe, deps.slice(0, 1));
    expect(said()).toEqual(expect.arrayContaining(['Scores a deal.', 'This Recipe uses these Packs', 'HubSpot']));

    dialog.open(recipe, deps);
    expect(said()).not.toContain('Scores a deal.');
    expect(said()).toContain('1 Pack selected');
  });

  it('names a missing dependency checkbox and gives it a full label target', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, deps);

    const toggle = depToggles(host)[0];
    expect(toggle.getAttribute('aria-label')).toBe('Install Salesforce');
    expect(toggle.parent?.tagName).toBe('LABEL');
    expect(toggle.parent?.className).toBe('recipe-dialog-dep-select');
    expect(toggle.parent?.children[1]?.textContent).toBe('Salesforce');
    expect(RECIPE_DIALOG_STYLES).toContain(
      '.recipe-dialog-dep-select {\n'
        + '  display: inline-flex; flex: 1 1 180px; min-width: 0; max-width: 100%;\n'
        + '  align-items: center; gap: 8px; min-height: 36px;',
    );
  });

  it('contains long recipe and dependency text within the consent dialog', () => {
    expect(RECIPE_DIALOG_STYLES).toContain(
      'box-sizing: border-box; width: 100%; min-width: 0; max-width: 680px;',
    );
    expect(RECIPE_DIALOG_STYLES).toContain(
      '.recipe-dialog-box > * { min-width: 0; max-width: 100%; }',
    );
    expect(RECIPE_DIALOG_STYLES).toContain(
      'letter-spacing: -.02em; overflow-wrap: anywhere;',
    );
    expect(RECIPE_DIALOG_STYLES).toContain(
      'grid-template-columns: repeat(auto-fit, minmax(min(176px, 100%), 1fr));',
    );
    expect(RECIPE_DIALOG_STYLES).toContain(
      '.igp-access-list, .igp-scope-list\n  ) { grid-template-columns: minmax(0, 1fr); }',
    );
  });

  it('opens as a labelled modal, owns initial focus, and restores its opener', () => {
    const { host, document, dialog } = setup();
    const opener = document.createElement('button') as any;
    opener.focus();

    dialog.open(recipe, deps);

    const box = dialogBox(host);
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(box.getAttribute('aria-label')).toBe('Install Deal Risk');
    expect(document.activeElement).toBe(box);
    expect(cancelBtn(host)).toBeDefined();

    dialog.clickCancel();
    expect(dialog.isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('keeps the pending Install command focused and single-flight through failure', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const installRecipe = vi.fn(async () => {
      await gate;
      return { ok: false, message: 'Recipe install unavailable.' };
    });
    const { host, document, dialog } = setup({ installRecipe });
    dialog.open(recipe, []);
    const original = installBtn(host);
    original.focus();

    const pending = dialog.clickInstall();
    const busy = installBtn(host);
    expect(busy).not.toBe(original);
    expect(busy.disabled).not.toBe(true);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.textContent).toBe('Installing…');
    expect(document.activeElement).toBe(busy);

    await dialog.clickInstall();
    expect(installRecipe).toHaveBeenCalledTimes(1);
    release();
    await pending;

    const retry = installBtn(host);
    expect(retry).not.toBe(busy);
    expect(retry.getAttribute('aria-disabled')).toBeNull();
    expect(retry.getAttribute('aria-busy')).toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(errors(host)).toHaveLength(1);
    expect(errors(host)[0].getAttribute('role')).toBe('alert');
    expect(errors(host)[0].textContent).toBe('Recipe install unavailable.');
  });

  it('keeps the changed dependency checkbox focused through its repaint', () => {
    const { host, document, dialog } = setup();
    dialog.open(recipe, deps);
    const original = depToggles(host)[0];
    original.focus();

    for (const listener of original.listeners.get('change') ?? []) listener({});

    const replacement = depToggles(host)[0];
    expect(replacement).not.toBe(original);
    expect(replacement.getAttribute(RECIPE_DIALOG_DEP_TOGGLE_ATTR)).toBe('salesforce');
    expect(document.activeElement).toBe(replacement);
  });

  it('ships a scroll-safe, responsive consent surface', () => {
    expect(RECIPE_DIALOG_STYLES).toContain('max-width: 680px');
    expect(RECIPE_DIALOG_STYLES).toContain('overflow-y: auto');
    expect(RECIPE_DIALOG_STYLES).toContain('@media (max-width: 560px)');
  });

  it('install button label reflects the co-install count', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, deps);
    expect(installBtn(host).textContent).toBe('Install recipe + 1 pack');
    dialog.togglePack('salesforce'); // deselect
    expect(installBtn(host).textContent).toBe('Install recipe');
  });

  it('confirm installs each selected pack (with its requires) THEN the recipe, then closes', async () => {
    const { dialog, installPack, installRecipe, onInstalled } = setup();
    dialog.open(recipe, deps);
    await dialog.clickInstall();
    expect(installPack.mock.calls)
      .toEqual([[{ slug: 'salesforce', granted_permissions: ['install_bulk_pack', 'read_connection_salesforce'] }]]);
    expect(installRecipe.mock.calls).toEqual([['deal-risk', expect.any(Function)]]);
    expect(onInstalled).toHaveBeenCalledWith('deal-risk');
    expect(dialog.isOpen()).toBe(false);
  });

  // D-182, amended 2026-12-23 — what the recipe's install asks comes before the first pack: Cancel used to leave the packs in.
  describe('what the recipe asks', () => {
    /** The install, and everything that happened in order. The recipe's install asks, then does as it is told.
     *  `cancel`: whose question the owner cancels. */
    const press = async (needs: NeededPack[], { cancel = '', without = [] as string[] } = {}) => {
      const happened: string[] = [];
      const { dialog, onInstalled } = setup({
        installPack: async ({ slug }) => {
          if (cancel === slug) return { ok: false, cancelled: true };
          happened.push(slug);
          return { ok: true };
        },
        installRecipe: async (recipe_id, bringInPacks) => {
          happened.push('asks');
          if (cancel === recipe_id) return { ok: false, cancelled: true };
          await bringInPacks?.();
          happened.push(recipe_id);
          return { ok: true };
        },
      });
      dialog.open(recipe, needs);
      without.forEach(dialog.togglePack);
      await dialog.clickInstall();
      return { happened, onInstalled, open: dialog.isOpen(), busy: dialog.isBusy(), error: dialog.getError() };
    };
    const two = [dep({ pack: 'salesforce', recipes: [{ slug: 'other', version: 1 }] }), dep({ pack: 'slack' })];
    const bringsIt = dep({ pack: 'risks', recipes: [{ slug: 'other', version: 1 }, { slug: 'deal-risk', version: 1 }] });

    it('comes first, then every pack, then the recipe', async () => {
      const { happened, open, onInstalled } = await press(two);
      expect(happened).toEqual(['asks', 'salesforce', 'slack', 'deal-risk']);
      expect([open, onInstalled.mock.calls]).toEqual([false, [['deal-risk']]]);
    });

    it('Cancel leaves the packs out, and the dialog open with nothing to say', async () => {
      const { happened, onInstalled, ...dialog } = await press(two, { cancel: 'deal-risk' });
      expect(happened).toEqual(['asks']);
      expect(dialog).toEqual({ open: true, busy: false, error: null });
      expect(onInstalled).not.toHaveBeenCalled();
    });

    // That pack's own install asks about the owner's recipe before it goes in: it goes first, and the recipe's comes after
    // the packs, so the owner is not asked twice.
    it('is asked by the pack that brings the recipe, which goes in first', async () => {
      const { happened, open } = await press([...two, bringsIt]);
      expect(happened).toEqual(['risks', 'salesforce', 'slack', 'asks', 'deal-risk']);
      expect(open).toBe(false);
    });

    it('Cancel at that pack leaves the others out too', async () => {
      const { happened, onInstalled, ...dialog } = await press([...two, bringsIt], { cancel: 'risks' });
      expect(happened).toEqual([]);
      expect(dialog).toEqual({ open: true, busy: false, error: null });
      expect(onInstalled).not.toHaveBeenCalled();
    });

    it('comes first when that pack is left out', async () => {
      const { happened } = await press([...two, bringsIt], { without: ['slack', 'risks'] });
      expect(happened).toEqual(['asks', 'salesforce', 'deal-risk']);
    });
  });

  it('a deselected pack is not co-installed', async () => {
    const { dialog, installPack, installRecipe } = setup();
    dialog.open(recipe, deps);
    dialog.togglePack('salesforce');
    await dialog.clickInstall();
    expect(installPack).not.toHaveBeenCalled();
    expect(installRecipe).toHaveBeenCalledWith('deal-risk');
  });

  it.each([
    ['its own words', { ok: false, message: 'no network' }, 'no network'],
    ['its name', { ok: false }, "Couldn't install Salesforce."],
  ])('a pack that fails stops the install, with %s, and stays open', async (_words, outcome, said) => {
    const installPack = vi.fn(async () => outcome);
    for (const brings of [false, true]) {
      const { dialog, installRecipe, onInstalled } = setup({ installPack });
      dialog.open(recipe, [dep({ pack: 'salesforce', name: 'Salesforce', recipes: brings ? [{ slug: 'deal-risk', version: 1 }] : [] })]);
      await dialog.clickInstall();
      expect(dialog.getError()).toBe(said);
      // One that brings the recipe goes in before the recipe's install is called at all.
      expect(installRecipe).toHaveBeenCalledTimes(brings ? 0 : 1);
      expect(onInstalled).not.toHaveBeenCalled();
      expect(dialog.isOpen()).toBe(true);
      expect(dialog.isBusy()).toBe(false);
    }
  });

  it('a recipe install failure shows an error, stays open', async () => {
    const installRecipe = vi.fn(async () => ({ ok: false, message: 'validator rejected' }));
    const { dialog } = setup({ installRecipe });
    dialog.open(recipe, deps);
    await dialog.clickInstall();
    expect(dialog.getError()).toBe('validator rejected');
    expect(dialog.isOpen()).toBe(true);
  });

  it('a pack that went in before another failed is in: its row says so, and another try leaves it alone', async () => {
    const outcomes: Record<string, Array<{ ok: boolean }>> = { salesforce: [{ ok: true }], slack: [{ ok: false }, { ok: true }] };
    const installPack = vi.fn(async ({ slug }: { slug: string }) => outcomes[slug]!.shift() ?? { ok: false });
    const { host, dialog, onInstalled } = setup({ installPack });
    dialog.open(recipe, [dep({ pack: 'salesforce' }), dep({ pack: 'slack' })]);
    expect(installBtn(host).textContent).toBe('Install recipe + 2 packs');
    await dialog.clickInstall();
    expect(dialog.getError()).toBe("Couldn't install slack.");
    expect(depToggles(host).map((toggle) => toggle.getAttribute(RECIPE_DIALOG_DEP_TOGGLE_ATTR))).toEqual(['slack']);
    expect(collectText(depRows(host)[0])).toContain('installed');
    expect(installBtn(host).textContent).toBe('Install recipe + 1 pack');
    await dialog.clickInstall();
    expect(installPack.mock.calls.map(([{ slug }]) => slug)).toEqual(['salesforce', 'slack', 'slack']);
    expect(onInstalled).toHaveBeenCalledWith('deal-risk');
  });

  // D-410 ruling 17 — Cancel at the warning of what the recipe would let an AI automation's records start: it was never
  // sent, so nothing failed.
  it('a recipe cancelled at the warning shows no error and stays open; Install then installs it', async () => {
    const answers = [{ ok: false, cancelled: true }, { ok: true }];
    const installRecipe = vi.fn(async () => answers.shift()!);
    const { dialog, onInstalled } = setup({ installRecipe });
    dialog.open(recipe, deps);
    await dialog.clickInstall();
    expect(installRecipe).toHaveBeenCalledTimes(1);
    expect(dialog.getError()).toBeNull();
    expect(dialog.isOpen()).toBe(true);
    expect(dialog.isBusy()).toBe(false);
    expect(onInstalled).not.toHaveBeenCalled();
    await dialog.clickInstall();
    expect(installRecipe).toHaveBeenCalledTimes(2);
    expect(onInstalled).toHaveBeenCalledWith('deal-risk');
    expect(dialog.isOpen()).toBe(false);
  });

  // Its install asks what this dialog doesn't: its own page does.
  describe('a needed pack this dialog cannot bring in', () => {
    const away = (pack: string): NeededPack => dep({ pack_ref: `acme.${pack}`, pack, choices: undefined });
    const links = (host: any) => walk(host, (e) => e.getAttribute?.(PACK_INSTALL_OFFER_REF_ATTR) !== null);
    const said = (host: any): string => walk(host, (e) => e.className === 'recipe-dialog-intro')[0].textContent;
    const click = (link: any, how: Record<string, unknown> = {}) => {
      const event = { button: 0, preventDefault: vi.fn(), ...how };
      for (const listener of link.listeners.get('click') ?? []) listener(event);
      return event;
    };

    it('has a link to its page, and the dialog says the recipe cannot run without it', () => {
      const { host, dialog } = setup();
      dialog.open(recipe, [away('attio')]);
      expect(links(host).map((link: any) => [link.tagName, link.textContent, link.getAttribute('href')]))
        .toEqual([['A', 'Get attio', '#packs/attio']]);
      expect(said(host)).toBe('Get attio first: this Recipe can’t run without it.');

      dialog.open(recipe, [away('attio'), away('buffer'), dep({ pack: 'salesforce' })]);
      expect(said(host)).toBe('Get attio and buffer first: this Recipe can’t run without them.');

      dialog.open(recipe, deps.slice(0, 2));
      expect(links(host)).toEqual([]);
      expect(said(host)).toBe('Install this Recipe along with the Packs it needs.');
    });

    it('its link closes the dialog, then opens the page; nothing is installed', () => {
      const seen: string[] = [];
      const { host, dialog, installPack, installRecipe } = setup({
        returnFocus: (id) => { seen.push(`back to ${id}`); },
        openPack: (slug) => { seen.push(`open ${slug}`); },
      });
      dialog.open(recipe, [away('attio')]);
      expect(click(links(host)[0]).preventDefault).toHaveBeenCalledTimes(1);
      expect(seen).toEqual(['back to deal-risk', 'open attio']);
      expect(dialog.isOpen()).toBe(false);
      expect(installPack).not.toHaveBeenCalled();
      expect(installRecipe).not.toHaveBeenCalled();
    });

    it('a click for a new tab is left to the browser', () => {
      const openPack = vi.fn();
      const { host, dialog } = setup({ openPack });
      dialog.open(recipe, [away('attio')]);
      expect(click(links(host)[0], { metaKey: true }).preventDefault).not.toHaveBeenCalled();
      expect(openPack).not.toHaveBeenCalled();
      expect(dialog.isOpen()).toBe(true);
    });

    it('its link does nothing while an install runs', async () => {
      const openPack = vi.fn();
      let done: () => void = () => {};
      const installRecipe = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { done = () => resolve({ ok: true }); }));
      const { host, dialog } = setup({ openPack, installRecipe });
      dialog.open(recipe, [away('attio')]);
      const running = dialog.clickInstall();
      expect(click(links(host)[0]).preventDefault).toHaveBeenCalledTimes(1);
      expect(openPack).not.toHaveBeenCalled();
      expect(dialog.isOpen()).toBe(true);
      done();
      await running;
      expect(dialog.isOpen()).toBe(false);
    });
  });

  it('cancel closes without installing', async () => {
    const { dialog, installPack, installRecipe } = setup();
    dialog.open(recipe, deps);
    dialog.clickCancel();
    expect(dialog.isOpen()).toBe(false);
    expect(installPack).not.toHaveBeenCalled();
    expect(installRecipe).not.toHaveBeenCalled();
  });

  it('open() while an install is in-flight does not clobber the busy dialog', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const installPack = vi.fn(async () => {
      await gate;
      return { ok: true };
    });
    const { dialog } = setup({ installPack });
    dialog.open(recipe, deps); // recipe A, salesforce selected
    const p = dialog.clickInstall(); // busy — awaiting the gated installPack
    expect(dialog.isBusy()).toBe(true);
    // A background card's Install re-enters open() with recipe B while busy.
    dialog.open(
      { recipe_id: 'other', name: 'Other', publisher_id: 'x', version: 1, description: '' },
      [dep({ pack: 'zzz' })],
    );
    // Must NOT clobber A — still A's selection, still busy.
    expect(dialog.getSelectedPacks()).toEqual(['salesforce']);
    expect(dialog.isBusy()).toBe(true);
    release();
    await p;
    expect(dialog.isOpen()).toBe(false); // A completed + closed
  });

  it('dispose removes the dialog from its host', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, deps);
    expect(host.children.length).toBe(1);
    dialog.dispose();
    expect(host.children.length).toBe(0);
  });
});

describe('mountRecipeInstallDialog — per-dep grant scope (§7.1/§7.2)', () => {
  /** A Recipe the pack offers to AIs, as the server's preview lists it. */
  const offers = (recipe_id: string, top_risk: RiskTier, owner_switch: OwnerRecipeSwitch = { on: true }): InstallPreviewRecipe => ({
    publisher_id: 'recued-core', recipe_id, name: recipe_id, grant_class: 'open_adapter', top_risk, operation_ids: [], owner_switch,
  });
  const connDep = (slug: string, opRisk: RiskTier = 'read', over: Partial<InstallPreview> = {}, kind?: OpKind) => {
    const preview = { resolved: true, will_enable: [], hidden_count: 0, ...over };
    const recipes = preview.will_enable.map(({ recipe_id }) => ({ slug: recipe_id, version: 1 }));
    const manifest = { ...connManifest(slug, opRisk, kind), requires: ['install_bulk_pack'], recipes };
    return dep({ pack: slug, choices: { manifest, preview } });
  };
  const brought = (pack_slug: string, over: Partial<InstallDependencyPack> = {}): InstallDependencyPack =>
    ({ pack_slug, name: pack_slug, needed_by: [], access_options: ['read', 'write'], ...over });
  const owner = { owner: true, all_customers: false, all_other_contracts: false };
  const tick = (host: any, attr: string, value: string, checked = true) => {
    const control = walk(host, (e) => e.getAttribute?.('data-scope') === value || e.getAttribute?.('data-access') === value)
      .find((e) => e.getAttribute(attr) !== null);
    control.checked = checked;
    for (const listener of control.listeners.get('change')) listener({});
  };
  const said = (host: any, attr: string): string[] => byAttr(host, attr).map((e) => e.textContent);
  /** Each Recipe listed, and whether the owner's own AI gets it. */
  const listed = (host: any) => byAttr(host, INSTALL_RECIPE_ON_ATTR).map((e) => [collectText(e).match(/\w+-\w+/)?.[0], e.getAttribute(INSTALL_RECIPE_ON_ATTR)]);

  it('offers the choice for a pack with something to grant, and none for one without', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, [connDep('salesforce'), connDep('whisper', 'read', {}, 'cli')]);
    expect(pickers(host)).toHaveLength(1);
    expect(scopeRadios(host).map((radio) => radio.getAttribute('data-scope'))).toEqual([
      'owner',
      'all_customers',
      'all_other_contracts',
    ]);
    expect(dialog.getDepGrantModel('salesforce')).not.toBeNull();
    expect(dialog.getDepGrantModel('whisper')).toBeNull();
    expect(said(host, RECIPE_DIALOG_DEP_NOTE_ATTR)).toEqual([]);
  });

  it('keeps the changed dependency grant choice focused through its repaint', () => {
    const { host, document, dialog } = setup();
    dialog.open(recipe, [connDep('salesforce')]);
    const original = scopeRadios(host).find(
      (radio) => radio.getAttribute('data-scope') === 'all_customers',
    );
    original.checked = true;
    original.focus();

    for (const listener of original.listeners.get('change') ?? []) listener({});

    const replacement = scopeRadios(host).find(
      (radio) => radio.getAttribute('data-scope') === 'all_customers',
    );
    expect(replacement).not.toBe(original);
    expect(document.activeElement).toBe(replacement);
    expect(dialog.getDepScope('salesforce')).toBe('all_customers');
  });

  it.each([
    ['owner', owner],
    ['all_customers', { ...owner, all_customers: true }],
    ['all_other_contracts', { ...owner, all_other_contracts: true }],
    ['all_contracts', { owner: true, all_customers: true, all_other_contracts: true }],
  ] as const)('sends who it is for: %s', async (scope, audience) => {
    const { dialog, installPack } = setup();
    dialog.open(recipe, [connDep('salesforce', 'write')]);
    // What is sent when nothing is touched: the owner only, reading only.
    expect([dialog.getDepScope('salesforce'), dialog.getDepAccess('salesforce')]).toEqual(['owner', 'read']);
    if (scope !== 'owner') dialog.setDepScope('salesforce', scope);
    await dialog.clickInstall();
    expect(installPack.mock.calls)
      .toEqual([[{ slug: 'salesforce', granted_permissions: ['install_bulk_pack'], install_scope: { access: 'read', audience } }]]);
  });

  // Owner, D-346 ruling 1: a pack an install brings in starts at what the install needs from it. "Read only" would turn
  // the very recipe being installed off for the owner's own AI.
  it('starts where the owner\'s own AI can use the recipe being installed, and says why', async () => {
    const { host, dialog, installPack } = setup();
    dialog.open(recipe, [connDep('salesforce', 'read', { will_enable: [offers('deal-risk', 'write'), offers('wipe-deals', 'destructive')] })]);
    expect(said(host, INSTALL_GRANT_START_NOTE_ATTR))
      .toEqual(['“Deal Risk” needs “Read + write” before your own AI can use it, so this starts there. Pick another level to change it.']);
    expect(listed(host)).toEqual([['deal-risk', 'true'], ['wipe-deals', 'false']]);
    tick(host, INSTALL_GRANT_ACCESS_OPTION_ATTR, 'read');
    expect(listed(host)).toEqual([['deal-risk', 'false'], ['wipe-deals', 'false']]);
    tick(host, INSTALL_GRANT_ACCESS_OPTION_ATTR, 'all');
    expect(listed(host)).toEqual([['deal-risk', 'true'], ['wipe-deals', 'true']]);
    // Not for the owner: their own AI gets none of it.
    tick(host, INSTALL_GRANT_SCOPE_OPTION_ATTR, 'owner', false);
    expect(listed(host)).toEqual([['deal-risk', 'false'], ['wipe-deals', 'false']]);
    await dialog.clickInstall();
    expect(installPack.mock.calls).toMatchObject([[{ install_scope: { access: 'all', audience: { ...owner, owner: false } } }]]);
  });

  it.each([
    ['the pack has it, and it only reads', [offers('deal-risk', 'read')]],
    ['the pack doesn\'t have it', [offers('wipe-deals', 'destructive')]],
    ['the owner has set its switch, which stays', [offers('deal-risk', 'write', { on: false, stays: 'set' })]],
  ])('starts at Read only when %s', (_when, will_enable) => {
    const { host, dialog } = setup();
    dialog.open(recipe, [connDep('salesforce', 'read', { will_enable })]);
    expect(dialog.getDepAccess('salesforce')).toBe('read');
    expect(said(host, INSTALL_GRANT_START_NOTE_ATTR)).toEqual([]);
  });

  // A step above the level is refused in the owner's own runs only where the pack keeps Records.
  it('says what the pack\'s own recipes need only for a pack that keeps Records', () => {
    const { host, dialog } = setup();
    const preview = { own_needs: 'write' as const, will_enable: [offers('list-deals', 'read')] };
    dialog.open(recipe, [connDep('salesforce', 'write', preview)]);
    expect(said(host, INSTALL_GRANT_OWN_NEEDS_ATTR)).toEqual([]);
    dialog.open(recipe, [connDep('invoices', 'write', preview, 'storage')]);
    expect(said(host, INSTALL_GRANT_OWN_NEEDS_ATTR)).toHaveLength(1);
  });

  // D-346 ruling 1 again, for the packs a needed pack brings in, which this dialog has no row for.
  it('sends each pack a needed one brings in at what it needs, for whoever that one is for', async () => {
    const { host, dialog, installPack } = setup();
    const both = { recipe_id: 'post-entry', top_risk: 'write' as const, owner_switch: { on: true } };
    dialog.open(recipe, [connDep('salesforce', 'read', { will_enable: [offers('post-entry', 'write')], dependency_packs: [
      brought('ledger', { needs: { access: 'write', by: [] }, recipes: [both] }), brought('places'),
      brought('ffmpeg', { access_options: [] }), brought('older', { updates: true }),
    ] })]);
    // A Recipe both have is on: the ledger comes at the level it needs.
    expect(listed(host)).toEqual([['post-entry', 'true']]);
    expect(said(host, RECIPE_DIALOG_DEP_NOTE_ATTR))
      .toEqual(['It also brings in ledger (Read + write), places (Read only), and ffmpeg, for who you tick in step 2.']);
    dialog.setDepScope('salesforce', 'all_customers');
    await dialog.clickInstall();
    const audience = { ...owner, all_customers: true };
    expect(installPack.mock.calls).toMatchObject([[{
      install_scope: { access: 'read', audience },
      dependency_install_scopes: [
        { pack_slug: 'ledger', install_scope: { access: 'write', audience } },
        { pack_slug: 'places', install_scope: { access: 'read', audience } },
      ],
    }]]);
  });

  it('a pack brought in that has a row of its own goes in as its row says, unless it is unticked', async () => {
    const { host, dialog, installPack } = setup();
    dialog.open(recipe, [connDep('quakes', 'read', { dependency_packs: [brought('places')] }), connDep('places', 'write')]);
    dialog.setDepAccess('places', 'write');
    expect(said(host, RECIPE_DIALOG_DEP_NOTE_ATTR)).toEqual([]);
    dialog.togglePack('places');
    expect(said(host, RECIPE_DIALOG_DEP_NOTE_ATTR)).toEqual(['It also brings in places (Read only), for who you tick in step 2.']);
    dialog.togglePack('places');
    await dialog.clickInstall();
    const places = { access: 'write', audience: owner };
    expect(installPack.mock.calls).toMatchObject([
      [{ slug: 'quakes', install_scope: { access: 'read', audience: owner }, dependency_install_scopes: [{ pack_slug: 'places', install_scope: places }] }],
      [{ slug: 'places', install_scope: places }],
    ]);
  });

  // The server refuses an install that chooses for a pack it doesn't bring in: one that is in already, by itself or with
  // another pack. Wise's transfer recipe needs four packs, and each of the last three brings in the first.
  it('chooses for each pack once, whichever brings it in, and not again on another try', async () => {
    const { dialog, installPack } = setup();
    const isIn = new Set<string>();
    let down = true;
    installPack.mockImplementation(async ({ slug, dependency_install_scopes = [] }: PackInstall) => {
      const names = dependency_install_scopes.map(({ pack_slug }) => pack_slug);
      const wrong = names.find((name) => isIn.has(name));
      if (wrong !== undefined) return { ok: false, message: `an Access choice names pack ${wrong}` };
      if (slug === 'transfers' && down) return { ok: false, message: 'no answer' };
      for (const name of [slug, ...names]) isIn.add(name);
      return { ok: true };
    });
    const needs = { dependency_packs: [brought('core'), brought('rates')] };
    dialog.open(recipe, [connDep('core'), connDep('quotes', 'read', needs), connDep('transfers', 'read', needs)]);
    await dialog.clickInstall();
    expect(dialog.getError()).toBe('no answer');
    down = false;
    await dialog.clickInstall();
    expect([dialog.getError(), dialog.isOpen()]).toEqual([null, false]);
    expect(installPack.mock.calls.map(([{ slug, dependency_install_scopes }]: [PackInstall]) =>
      [slug, dependency_install_scopes?.map(({ pack_slug }) => pack_slug)]))
      .toEqual([['core', undefined], ['quotes', ['rates']], ['transfers', undefined], ['transfers', undefined]]);
  });

  it('unchecking a dep hides its choice', () => {
    const { host, dialog } = setup();
    dialog.open(recipe, [connDep('salesforce')]);
    expect(pickers(host)).toHaveLength(1);
    dialog.togglePack('salesforce'); // deselect → not installing → no grant choice
    expect(pickers(host)).toHaveLength(0);
  });

  it('re-opening for another recipe forgets the last one\'s choice', async () => {
    const { dialog, installPack } = setup();
    dialog.open(recipe, [connDep('salesforce', 'write')]);
    dialog.setDepScope('salesforce', 'all_contracts');
    dialog.setDepAccess('salesforce', 'write');
    dialog.clickCancel();
    dialog.open({ recipe_id: 'other', name: 'Other', publisher_id: 'x', version: 1, description: '' }, [connDep('salesforce', 'write')]);
    await dialog.clickInstall();
    expect(installPack.mock.calls).toMatchObject([[{ install_scope: { access: 'read', audience: owner } }]]);
  });
});

const homeAssistantCalls = {
  type: 'composition',
  composition: {
    schema_version: 1,
    slug: 'home-calls',
    ingredients: [{ slug: 'home', kind: 'http', http: { base: 'https://home.example.com', connection: 'home' } }],
    operations: [],
  },
} as PackContentRef;

/** A pack that signs in to Home Assistant, and the owner's connections there. */
const signsIn = (candidates: string[], over: Partial<InstallPreview> = {}, pack = 'fleet'): NeededPack => dep({
  pack,
  name: `${pack} - Home Assistant`,
  choices: {
    manifest: { ...connManifest(pack), contents: [homeAssistantCalls] },
    preview: { resolved: true, will_enable: [], hidden_count: 0, ...over },
    connect: {
      requirement: { api_base: 'https://home.example.com', vendor: 'home_assistant', auth: { type: 'bearer' } },
      candidates: candidates.map((name) => ({ name, display_name: `${name} house`, granted_scopes: [] })),
    },
  },
});

describe('mountRecipeInstallDialog — what goes with a pack', () => {
  const sent = async (dialog: ReturnType<typeof setup>['dialog'], installPack: ReturnType<typeof setup>['installPack']) => {
    await dialog.clickInstall();
    return installPack.mock.calls.map(([install]: any) => install);
  };

  // The server refuses an install that grants less, or a pack that changed after the owner looked at it.
  it('the permissions it and the packs it brings in ask for, and which pack the owner looked at', async () => {
    const { host, dialog, installPack } = setup();
    const needs = dep({ pack: 'quakes', requires: ['install_bulk_pack', 'mail_send'] });
    const preview = { ...needs.choices!.preview, dependency_requires: [
      { permission: 'mail_send', needed_by: [] }, { permission: 'notification_send', needed_by: ['places'] },
    ] };
    dialog.open(recipe, [{ ...needs, choices: { ...needs.choices!, preview, review_hash: 'as-shown' } }]);
    expect(collectText(depRows(host)[0])).toContain('It may: Send email · Send notifications');
    expect(await sent(dialog, installPack)).toEqual([{
      slug: 'quakes', granted_permissions: ['install_bulk_pack', 'mail_send', 'notification_send'], expected_manifest_hash: 'as-shown',
    }]);
  });

  it('who publishes it, only when that isn\'t the recipe\'s publisher', () => {
    const { host, dialog } = setup();
    const notes = () => byAttr(host, RECIPE_DIALOG_DEP_NOTE_ATTR).map((note) => note.textContent);
    dialog.open(recipe, [dep({ pack: 'quakes' }), dep({ pack: 'tides', publisher: 'acme' })]);
    expect(notes()).toEqual(['Published by acme.']);
  });

  it('the connections of services that ask for no key, with nothing to choose', async () => {
    const { host, dialog, installPack } = setup();
    const brought = (name: string) => ({ pack_slug: name, name, needed_by: [], access_options: [] });
    dialog.open(recipe, [signsIn([], {
      dependency_packs: [brought('places'), brought('rates'), brought('ffmpeg')],
      keyless_connections: [
        { pack_slug: 'fleet', address: 'https://home.example.com' }, { pack_slug: 'places', address: 'https://places.example.com' },
        { pack_slug: 'rates', address: 'https://rates.example.com' },
      ],
    })]);
    expect(collectText(host)).toContain('Will connect: Home Assistant');
    expect(collectText(host)).toContain('installing sets this up for you, at https://home.example.com.');
    expect(byAttr(host, RECIPE_DIALOG_DEP_NOTE_ATTR).map((note) => note.textContent)).toEqual([
      'It also brings in places, rates, and ffmpeg. Also connects to https://places.example.com, https://rates.example.com, which ask for no key.',
    ]);
    expect((await sent(dialog, installPack))[0]).not.toHaveProperty('chosen_connection');
  });

  it('the first connection that fits, unless the owner picks another one or none', async () => {
    const choose = (host: any, pick: string) => {
      press(byAttr(host, INSTALL_CONNECT_CUSTOMIZE_ATTR)[0]);
      change(pick === '' ? byAttr(host, INSTALL_CONNECT_NONE_ATTR)[0]
        : byAttr(host, INSTALL_CONNECT_CANDIDATE_ATTR).find((radio) => radio.getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR) === pick));
    };
    for (const [pick, chosen] of [[null, 'beach'], ['home', 'home'], ['', undefined]] as const) {
      const { host, dialog, installPack } = setup();
      dialog.open(recipe, [signsIn(['beach', 'home'])]);
      expect(collectText(host)).toContain('Will connect: beach house');
      expect(byAttr(host, INSTALL_CONNECT_ENROLL_ATTR)).toEqual([]);
      if (pick !== null) choose(host, pick);
      // Not what the owner picked for a recipe they left.
      dialog.clickCancel();
      dialog.open({ ...recipe, recipe_id: 'other' }, [signsIn(['beach', 'home'])]);
      expect(collectText(host)).toContain('Will connect: beach house');
      dialog.open(recipe, [signsIn(['beach', 'home'])]);
      if (pick !== null) choose(host, pick);
      expect((await sent(dialog, installPack))[0].chosen_connection).toBe(chosen);
    }
  });

  it('the connections its other packs share, unless the owner unticks one or connects nothing', async () => {
    const shared_connections = [{ connection_name: 'beach', display_name: 'beach house' }, { connection_name: 'cabin', display_name: 'cabin' }];
    const { host, dialog, installPack } = setup();
    const open = () => dialog.open(recipe, [signsIn(['beach'], { shared_connections })]);
    open();
    expect((await sent(dialog, installPack))[0].also_connections).toEqual(['cabin']);
    open();
    change(byAttr(host, INSTALL_CONNECT_ALSO_ATTR)[0]);
    expect((await sent(dialog, installPack))[1]).not.toHaveProperty('also_connections');
    open();
    press(byAttr(host, INSTALL_CONNECT_CUSTOMIZE_ATTR)[0]);
    change(byAttr(host, INSTALL_CONNECT_NONE_ATTR)[0]);
    expect((await sent(dialog, installPack))[2]).not.toHaveProperty('also_connections');
  });

  it('nothing to connect when the owner has none: the row says so, and leads nowhere', async () => {
    const { host, dialog, installPack } = setup();
    dialog.open(recipe, [signsIn([])]);
    expect(collectText(host)).toContain('No Home Assistant connection is set up yet.');
    expect(byAttr(host, INSTALL_CONNECT_ENROLL_ATTR)).toEqual([]);
    expect((await sent(dialog, installPack))[0]).not.toHaveProperty('chosen_connection');
  });

  it('keeps the keyboard where it was: on the pick once the choices open, and on the one changed after', () => {
    const { host, document, dialog } = setup();
    dialog.open(recipe, [signsIn(['beach', 'home']), signsIn(['beach'], {}, 'heat')]);
    const customize = byAttr(host, INSTALL_CONNECT_CUSTOMIZE_ATTR)[1];
    customize.focus();
    press(customize);
    const on = () => document.activeElement as any;
    expect([on().getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR), on().checked]).toEqual(['beach', true]);
    expect(depRows(host)[1].children).toContain(on().parent.parent.parent.parent);
    const none = byAttr(host, INSTALL_CONNECT_NONE_ATTR)[0];
    none.focus();
    change(none);
    expect(on()).not.toBe(none);
    expect([on().getAttribute(INSTALL_CONNECT_NONE_ATTR), on().checked]).toEqual(['', true]);
  });
});

describe('mountRecipeInstallDialog — the services still to connect, once the recipe is in', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** The server's answer: each pack's sign-in, with no connection. */
  const unset = (...packs: string[]) => vi.fn(async () => ({
    signins: packs.map((pack_slug) => ({
      slot: pack_slug,
      ...(pack_slug === 'fleet' ? { vendor: 'home_assistant', label: 'Home Assistant' } : { label: pack_slug }),
      connections: [],
      rows: [{ pack_slug, pack_name: pack_slug, members: [], cells: {} }],
    })),
  }));
  const links = (host: any) => byAttr(host, RECIPE_DIALOG_CONNECT_ATTR).map((link) => [link.textContent, link.getAttribute('href')]);
  const run = async (needs: NeededPack[], over: Partial<MountRecipeInstallDialogOptions>) => {
    const mount = setup(over);
    mount.dialog.open(recipe, needs);
    await mount.dialog.clickInstall();
    await settle();
    return mount;
  };

  it('are offered, each with its form', async () => {
    const { host, dialog, onInstalled } = await run([signsIn([]), dep({ pack: 'stripe', installed: true, choices: undefined })], { listSignIns: unset('fleet', 'stripe') });
    expect(onInstalled).toHaveBeenCalledWith('deal-risk');
    expect(dialogBox(host).getAttribute('aria-label')).toBe('Deal Risk is installed');
    expect(collectText(host)).toContain('Connect Home Assistant and Stripe before you use it.');
    expect(links(host)).toEqual([
      ['Connect Home Assistant', '#connections/others/enroll/home_assistant/pack/fleet/fleet'],
      ['Connect Stripe', '#connections/others/enroll/stripe/pack/stripe/stripe'],
    ]);
    expect([dialog.isOpen(), installBtn(host)]).toEqual([true, undefined]);
  });

  it('count the packs that a needed one brought in', async () => {
    const { manifest, preview } = dep({ pack: 'quakes' }).choices!;
    const places = { pack_slug: 'places', name: 'Places', needed_by: ['quakes'], access_options: [] };
    const brings = dep({ pack: 'quakes', choices: { manifest, preview: { ...preview, dependency_packs: [places] } } });
    const { host } = await run([brings], { listSignIns: unset('places') });
    expect(links(host).map(([text]) => text)).toEqual(['Connect Places']);
  });

  it.each([
    ['every pack has its connection', { needs: [signsIn(['beach'])], listSignIns: unset() }],
    ['the pack names no connection, though the server lists it', { needs: [dep({ pack: 'open-data' })], listSignIns: unset('open-data') }],
    ['the owner has one and left it for later', { needs: [signsIn(['beach'])], listSignIns: unset('fleet'), later: true }],
    ['the pack stayed out', { needs: [dep({ pack: 'stripe', choices: undefined })], listSignIns: unset('stripe') }],
    ['the server can\'t say', { needs: [signsIn([])], listSignIns: vi.fn(async () => { throw new Error('no answer'); }) }],
    ['the page has no way to ask', { needs: [signsIn([])], listSignIns: undefined }],
  ])('are not when %s: the dialog is gone', async (_when, { needs, listSignIns, later }: any) => {
    const { host, dialog } = setup(listSignIns === undefined ? {} : { listSignIns });
    dialog.open(recipe, needs);
    if (later === true) {
      press(byAttr(host, INSTALL_CONNECT_CUSTOMIZE_ATTR)[0]);
      change(byAttr(host, INSTALL_CONNECT_NONE_ATTR)[0]);
    }
    await dialog.clickInstall();
    await settle();
    expect(dialog.isOpen()).toBe(false);
    expect(links(host)).toEqual([]);
  });

  it('can be left for later, by the button or Escape, and the recipe\'s card has the focus back', async () => {
    for (const leave of ['button', 'Escape']) {
      const returnFocus = vi.fn();
      const { host, document, dialog } = await run([signsIn([])], { listSignIns: unset('fleet'), returnFocus });
      expect(cancelBtn(host).textContent).toBe('Later');
      expect(document.activeElement === dialogBox(host) || walk(dialogBox(host), (e) => e === document.activeElement).length === 1).toBe(true);
      returnFocus.mockClear();
      if (leave === 'button') press(cancelBtn(host));
      else document.dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
      expect(dialog.isOpen()).toBe(false);
      expect(returnFocus.mock.calls).toEqual([['deal-risk']]);
    }
  });

  it('come after what the new programs may do, and not over a recipe opened since', async () => {
    let done: () => void = () => {};
    const programAccess = {
      snapshot: async () => new Set<string>(),
      openForNewTools: vi.fn(() => new Promise<void>((resolve) => { done = resolve; })),
    };
    for (const another of [false, true]) {
      const { host, dialog } = await run([signsIn([])], { listSignIns: unset('fleet'), programAccess });
      expect(programAccess.openForNewTools).toHaveBeenCalled();
      expect(dialog.isOpen()).toBe(false);
      if (another) dialog.open({ ...recipe, recipe_id: 'other', name: 'Other' }, [dep({ pack: 'slack' })]);
      done();
      await settle();
      expect(dialogBox(host).getAttribute('aria-label')).toBe(another ? 'Install Other' : 'Deal Risk is installed');
    }
  });

  it('are forgotten when the page is left meanwhile', async () => {
    let answer: (value: any) => void = () => {};
    const { host, dialog } = setup({ listSignIns: () => new Promise((resolve) => { answer = resolve; }) });
    dialog.open(recipe, [signsIn([])]);
    const running = dialog.clickInstall();
    await settle();
    expect(dialog.isBusy()).toBe(true);
    dialog.dispose();
    answer(await unset('fleet')());
    await running;
    await settle();
    expect(host.children).toEqual([]);
  });
});

/** D-182 §7.1 — a pack a recipe brings in that runs a program on the server asks
 *  which of its actions to allow, as an install from Packs does. Before, a
 *  recipe installed from Discover left those actions off with no dialog, and its
 *  first run was refused "… is switched off" (found 2026-11-08). */
describe('mountRecipeInstallDialog — program access after the install', () => {
  const programs = (snapshot: ReadonlySet<string> | null = new Set(['rg:old'])) => ({
    snapshot: vi.fn(async () => snapshot),
    openForNewTools: vi.fn(async () => undefined),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('reads the program actions when it opens with packs to bring in, and asks about the new ones once installed', async () => {
    const programAccess = programs();
    const { dialog, onInstalled } = setup({ programAccess });
    dialog.open(recipe, deps);
    expect(programAccess.snapshot).toHaveBeenCalledTimes(1);
    await dialog.clickInstall();
    await settle();
    expect(onInstalled).toHaveBeenCalledWith('deal-risk');
    expect(dialog.isOpen()).toBe(false);
    expect(programAccess.openForNewTools).toHaveBeenCalledTimes(1);
    expect(programAccess.openForNewTools).toHaveBeenCalledWith(new Set(['rg:old']));
  });

  it('asks nothing after a failed step, and a retry still diffs from before the first pack', async () => {
    const programAccess = programs();
    const installRecipe = vi.fn()
      .mockResolvedValueOnce({ ok: false, message: 'validator rejected' })
      .mockResolvedValueOnce({ ok: true });
    const { dialog } = setup({ programAccess, installRecipe });
    dialog.open(recipe, deps);
    await dialog.clickInstall();
    await settle();
    expect(programAccess.openForNewTools).not.toHaveBeenCalled();
    await dialog.clickInstall();
    await settle();
    expect(programAccess.snapshot).toHaveBeenCalledTimes(1);
    expect(programAccess.openForNewTools).toHaveBeenCalledWith(new Set(['rg:old']));
  });

  it('asks nothing on cancel, and reads nothing when there is no pack to bring in', async () => {
    const programAccess = programs();
    const { dialog } = setup({ programAccess });
    dialog.open(recipe, deps);
    dialog.clickCancel();
    await settle();
    expect(programAccess.openForNewTools).not.toHaveBeenCalled();
    dialog.open(recipe, [dep({ pack: 'hubspot', name: 'HubSpot', installed: true })]);
    expect(programAccess.snapshot).toHaveBeenCalledTimes(1);
  });

  it('opens nothing when the program actions could not be read before', async () => {
    const programAccess = programs(null);
    const { dialog } = setup({ programAccess });
    dialog.open(recipe, deps);
    await dialog.clickInstall();
    await settle();
    expect(programAccess.openForNewTools).not.toHaveBeenCalled();
  });
});
