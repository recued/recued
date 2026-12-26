/** Shell-frame Step 4c — the [▶ Run a recipe] command-palette (§D.L1).
 *
 *  Pins:
 *   - the pure model: recipe classification (manual / autorun /
 *     managed-reactive) + the auto-run arm-state + toggle decision;
 *   - the wire: selecting a manual recipe offers Run/Schedule and opens the
 *     shared Run modal on the chosen tab; selecting an auto-run recipe shows
 *     the state-aware toggle and drives `auto_run.update`; a pure
 *     event-trigger recipe offers the Automation deep-link; Close / Escape /
 *     backdrop + dispose tear the palette down.
 *
 *  No jsdom — the ref-picker mounts INERT against the string-rendered fake
 *  host (it bails when its shell isn't found), so selection is driven through
 *  the imperative `selectRecipe` seam.
 */

import { describe, expect, it, vi } from 'vitest';

import type {
  AutoRunStatusEntry,
  RecipeDefinition,
  ServerExecuteResponse,
  ServerRecipeListEntry,
  ServerRecipeFullEntry,
} from '@recued/contracts';

import {
  autoRunStateOf,
  autoRunToggle,
  classifyRecipeAction,
  wireRunPalette,
  RUN_PALETTE_ACTION_ATTR,
  RUN_PALETTE_CLOSE_ATTR,
  RUN_PALETTE_NOT_INSTALLED_ATTR,
  RUN_PALETTE_OVERLAY_ATTR,
  RUN_PALETTE_RETRY_ATTR,
  RUN_PALETTE_RESULT_ATTR,
  RUN_PALETTE_SEARCH_ATTR,
} from '../chat/run-palette.js';

// ── fake DOM ──────────────────────────────────────────────────────

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  innerHTML: string;
  type: string;
  disabled: boolean;
  value: string;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  removeAttribute(k: string): void;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  remove(): void;
  addEventListener(t: string, fn: (ev: unknown) => void): void;
  removeEventListener(t: string, fn: (ev: unknown) => void): void;
  querySelector(sel: string): FakeEl | null;
  querySelectorAll(sel: string): FakeEl[];
  contains(el: FakeEl | null): boolean;
  focus(): void;
  click(): void;
}

const attrOnly = (sel: string): string | null => sel.match(/^\[([\w-]+)\]$/)?.[1] ?? null;

const makeEl = (tag: string, onFocus: (el: FakeEl) => void): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    type: '',
    disabled: false,
    value: '',
    attrs: new Map(),
    children: [],
    parent: null,
    listeners: new Map(),
    get firstChild() {
      return el.children[0] ?? null;
    },
    setAttribute: (k, v) => el.attrs.set(k, v),
    getAttribute: (k) => el.attrs.get(k) ?? null,
    hasAttribute: (k) => el.attrs.has(k),
    removeAttribute: (k) => el.attrs.delete(k),
    appendChild: (c) => {
      c.parent = el;
      el.children.push(c);
      return c;
    },
    removeChild: (c) => {
      const i = el.children.indexOf(c);
      if (i < 0) throw new Error('removeChild: not a child');
      el.children.splice(i, 1);
      c.parent = null;
      return c;
    },
    remove: () => {
      if (el.parent === null) return;
      const i = el.parent.children.indexOf(el);
      if (i >= 0) el.parent.children.splice(i, 1);
      el.parent = null;
    },
    addEventListener: (t, fn) => {
      const list = el.listeners.get(t) ?? [];
      list.push(fn);
      el.listeners.set(t, list);
    },
    removeEventListener: (t, fn) => {
      const list = el.listeners.get(t);
      if (list === undefined) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    // Only `[attr]` selectors are supported; an `[attr="v"]` selector (the
    // ref-picker's shell lookup) returns null → the ref-picker bails inert.
    querySelector: (sel) => el.querySelectorAll(sel)[0] ?? null,
    querySelectorAll: (sel) => {
      const attr = attrOnly(sel);
      if (attr === null) return [];
      const out: FakeEl[] = [];
      const walk = (n: FakeEl): void => {
        for (const c of n.children) {
          if (c.attrs.has(attr)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    contains: (candidate) => {
      let current = candidate;
      while (current !== null) {
        if (current === el) return true;
        current = current.parent;
      }
      return false;
    },
    focus: () => {
      if (!el.disabled) onFocus(el);
    },
    click: () => {
      if (el.disabled) return;
      for (const fn of [...(el.listeners.get('click') ?? [])]) fn({ target: el });
    },
  };
  return el;
};

interface FakeDoc {
  body: FakeEl;
  readonly activeElement: FakeEl | null;
  head: { querySelector(sel: string): FakeEl | null; appendChild(el: FakeEl): FakeEl };
  styles: FakeEl[];
  createElement(tag: string): FakeEl;
  addEventListener(t: string, fn: (ev: unknown) => void): void;
  removeEventListener(t: string, fn: (ev: unknown) => void): void;
  fireKeydown(key: string, isComposing?: boolean): void;
}

const makeDoc = (): FakeDoc => {
  const styles: FakeEl[] = [];
  const keydown: Array<(ev: unknown) => void> = [];
  let activeElement: FakeEl | null = null;
  const createElement = (tag: string): FakeEl => makeEl(tag, (el) => {
    activeElement = el;
  });
  return {
    body: createElement('body'),
    get activeElement() {
      return activeElement;
    },
    styles,
    head: {
      querySelector(sel) {
        const attr = sel.match(/^style\[([\w-]+)\]$/)?.[1];
        if (attr === undefined) return null;
        return styles.find((s) => s.attrs.has(attr)) ?? null;
      },
      appendChild(el) {
        styles.push(el);
        return el;
      },
    },
    createElement,
    addEventListener: (t, fn) => {
      if (t === 'keydown') keydown.push(fn);
    },
    removeEventListener: (t, fn) => {
      if (t !== 'keydown') return;
      const i = keydown.indexOf(fn);
      if (i >= 0) keydown.splice(i, 1);
    },
    fireKeydown(key, isComposing = false) {
      for (const fn of [...keydown]) fn({ key, isComposing });
    },
  };
};

const collectByAttr = (root: FakeEl, attr: string): FakeEl[] => {
  const out: FakeEl[] = [];
  const walk = (n: FakeEl): void => {
    if (n.attrs.has(attr)) out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
};

const allText = (root: FakeEl): string =>
  [root.textContent, ...root.children.map(allText)].join(' ');

const tick = async (n = 8): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

// ── fixtures ──────────────────────────────────────────────────────

const recipeEntry = (
  recipe_id: string,
  name: string,
  defOverrides: Partial<RecipeDefinition> = {},
): ServerRecipeListEntry => ({
  recipe_id,
  publisher_id: 'recued-core',
  version: 1,
  recipe_hash: `hash-${recipe_id}`,
  recipe: {
    recipe_id,
    version: 1,
    ttl: 0,
    metadata: {
      name,
      description: '',
      author: 'recued-core',
      supported_platforms: [],
      tags: [],
    },
    variables: {},
    prefetch_steps: [],
    steps: [],
    output: { sidebar: [] },
    requires: [],
    ...defOverrides,
  },
  source: 'pair-sync',
  installed_at: 1_700_000_000_000,
});

const MANUAL = recipeEntry('manual-1', 'Daily brief');
const fullRecipe = (entry: ServerRecipeListEntry, steps: RecipeDefinition['steps'] = []): ServerRecipeFullEntry => ({
  ...entry, recipe: { ...entry.recipe, steps, prefetch_steps: [] },
});
const AUTORUN = recipeEntry('autorun-1', 'Watch pipeline', {
  auto_run: { interval_ms: 60_000 },
} as unknown as Partial<RecipeDefinition>);
const TRIGGERED = recipeEntry('trigger-1', 'On new mail', {
  event_triggers: [{ pattern: 'data.mail.**.created' }],
} as unknown as Partial<RecipeDefinition>);

const executeResponse = (): ServerExecuteResponse => ({
  recipe_id: 'manual-1',
  recipe_hash: 'hash-manual-1',
  success: true,
  output: { render: [], sidebar: [] },
  steps: [],
  errors: [],
  duration_ms: 5,
});

const autoRunEntry = (
  recipe_id: string,
  over: Partial<AutoRunStatusEntry> = {},
): AutoRunStatusEntry => ({
  recipe_id,
  publisher_id: 'recued-core',
  // D-319 — a timer that runs is a dish's (a recipe nobody switched on lists
  // as one row with no dish, and that row runs nothing).
  dish_id: 'dsh_main',
  dish_name: '',
  recipe_name: null,
  interval_ms: 60_000,
  dynamic: false,
  enabled: true,
  auto_disabled: false,
  consecutive_failures: 0,
  last_failure_at: null,
  last_failure_reason: null,
  next_run_at: null,
  last_started_at: null,
  last_finished_at: null,
  config_overlay: {},
  variables: {},
  ...over,
});

// ── pure model ────────────────────────────────────────────────────

describe('run-palette model', () => {
  it('classifyRecipeAction: manual / autorun / managed-reactive', () => {
    expect(classifyRecipeAction({})).toBe('manual');
    expect(classifyRecipeAction({ auto_run: { interval_ms: 1 } })).toBe('autorun');
    expect(classifyRecipeAction({ event_triggers: [{}] })).toBe('managed-reactive');
    expect(classifyRecipeAction({ trigger_steps: [{}] })).toBe('managed-reactive');
    // auto_run wins over a coincident trigger list.
    expect(classifyRecipeAction({ auto_run: {}, event_triggers: [{}] })).toBe('autorun');
    expect(classifyRecipeAction({ event_triggers: [] })).toBe('manual');
  });

  it('autoRunStateOf maps the entry to an arm state', () => {
    expect(autoRunStateOf(undefined)).toBe('off');
    expect(autoRunStateOf(autoRunEntry('x'))).toBe('armed');
    expect(autoRunStateOf(autoRunEntry('x', { enabled: false }))).toBe('paused');
    expect(autoRunStateOf(autoRunEntry('x', { auto_disabled: true }))).toBe('tripped');
  });

  it('autoRunToggle picks the right label + next enabled', () => {
    expect(autoRunToggle('armed')).toEqual({ label: 'Pause', nextEnabled: false });
    expect(autoRunToggle('tripped')).toEqual({ label: 'Re-arm', nextEnabled: true });
    expect(autoRunToggle('paused')).toEqual({ label: 'Arm', nextEnabled: true });
    expect(autoRunToggle('off')).toEqual({ label: 'Arm', nextEnabled: true });
  });
});

// ── wire ──────────────────────────────────────────────────────────

const mount = (
  over: Partial<Parameters<typeof wireRunPalette>[0]> = {},
) => {
  const doc = makeDoc();
  const recipeList = vi.fn(async () => ({
    recipes: [MANUAL, AUTORUN, TRIGGERED],
  }));
  const handle = wireRunPalette({
    document: doc as unknown as Document,
    recipeList,
    automationHref: (id) => `#automation/${id}`,
    ...over,
  });
  doc.body.appendChild(handle.element as unknown as FakeEl);
  return { doc, handle, recipeList };
};

describe('run-palette wire', () => {
  it('loads connection choices once before prefilling an API record and selects its source account', async () => {
    const entry = recipeEntry('manual-1', 'API follow-up', { variables: {
      person: { label: 'Contact', type: 'text', page_binding: { kind: 'contact', field: 'id', platform: 'hubspot' } },
    } });
    const recipeConnections = vi.fn(async () => ({ slots: [{ slot: 'crm', variables: [], connections: [
      { connection_name: 'sales', connection_revision: 'a'.repeat(64), display_name: 'Sales', is_default: false },
      { connection_name: 'personal', display_name: 'Personal', is_default: true },
    ] }] }));
    const execute = vi.fn(async () => executeResponse());
    const { doc, handle } = mount({ recipeList: async () => ({ recipes: [entry] }), recipeConnections, execute,
      pageContext: () => ({ label: 'Ana', objects: [{ kind: 'contact', id: '42', label: 'Ana', values: {},
        origin: 'api', apiSource: { kind: 'api', platform: 'hubspot', connection_name: 'sales', connection_revision: 'a'.repeat(64), entity: 'contact' } }] }) });
    await tick(); handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    await tick();
    const modal = doc.body.children.find(child => child.className === 'run-modal-overlay-root')!;
    expect(modal.innerHTML).toContain('value="42"');
    expect(modal.innerHTML).toContain('<option value="sales" selected>');
    expect(recipeConnections).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    handle.destroy();
  });

  it('does not open a stale API form after its connection read finishes', async () => {
    let resolve!: (value: { slots: [] }) => void;
    const recipeConnections = vi.fn(() => new Promise<{ slots: [] }>(done => { resolve = done; }));
    const { doc, handle } = mount({ recipeConnections,
      pageContext: () => ({ label: 'Ana', objects: [{ kind: 'contact', id: '42', label: 'Ana', values: {},
        apiSource: { kind: 'api', platform: 'hubspot', connection_name: 'sales', entity: 'contact' } }] }) });
    await tick(); handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    await tick(); handle.selectRecipe('autorun-1');
    resolve({ slots: [] }); await tick();
    expect(doc.body.children.filter(child => child.className === 'run-modal-overlay-root')).toHaveLength(0);
    handle.destroy();
  });

  it('injects contained mobile chrome with usable picker and action targets', () => {
    const { doc, handle } = mount();
    const styles = doc.styles[0]?.textContent ?? '';
    expect(styles).toContain(
      `[${RUN_PALETTE_OVERLAY_ATTR}] .run-palette-panel {\n  box-sizing: border-box;`,
    );
    expect(styles).toContain(
      `[${RUN_PALETTE_CLOSE_ATTR}] {\n  margin-left: auto;\n  appearance: none;\n  min-height: 36px;`,
    );
    expect(styles).toContain(
      `[${RUN_PALETTE_ACTION_ATTR}] {\n  appearance: none;\n  min-width: 36px;\n  min-height: 36px;`,
    );
    expect(styles).toContain(
      `[${RUN_PALETTE_OVERLAY_ATTR}] .ref-picker-input {\n  min-height: 36px;`,
    );
    expect(styles).toContain(
      `[${RUN_PALETTE_OVERLAY_ATTR}] .ref-picker-clear {\n  right: 0;\n  width: 36px;\n  height: 36px;`,
    );
    handle.destroy();
  });

  /** The panel must not clip, because the recipe picker's dropdown is inside it.
   *
   *  ⛔ .ref-picker-results is position:absolute, so it adds NOTHING to the
   *  panel's height and EVERYTHING to its overflow. Under overflow:auto the
   *  panel sat at its natural 150px and turned the escaping list into a SECOND
   *  scrollbar — and clipped a 270px dropdown to roughly one visible option.
   *  Measured in real Chromium against the injected stylesheet: panel 150px
   *  tall, scrollHeight 370, list bottom 427 against panel bottom 206.
   *
   *  ⚠ AND THE OVERFLOW WAS DOING A REAL JOB, so it is moved rather than
   *  deleted: it kept a long panel reachable once max-height binds. The actions
   *  row inherits it. Asserting only "the panel does not scroll" would pass a
   *  patch that dropped reachability entirely, which is why both halves are
   *  pinned here.
   *
   *  🔑 THE SHARP EDGE IS THAT A SCROLLING PANEL ALSO MOVES ON KEYBOARD NAV.
   *  ref-picker/wire.ts calls scrollIntoView on the active option, and that
   *  walks EVERY scrollable ancestor — so Down-arrow dragged the panel 221px
   *  while the list moved 296px, sliding the input out from under the caret.
   *  Restoring overflow on the panel brings that back, silently. */
  it('⛔ the panel does not clip or scroll the picker dropdown', () => {
    const { doc, handle } = mount();
    const styles = doc.styles[0]?.textContent ?? '';
    const rule = (selector: string): string => {
      const at = styles.indexOf(selector + ' {');
      expect(at, 'no rule for ' + selector).toBeGreaterThan(-1);
      return styles.slice(at, styles.indexOf('}', at) + 1);
    };
    const panel = rule(`[${RUN_PALETTE_OVERLAY_ATTR}] .run-palette-panel`);
    // The whole defect in one assertion: an absolutely-positioned child cannot
    // grow this box, so anything but `visible` clips the dropdown.
    expect(panel).toMatch(/overflow:\s*visible/);
    expect(panel).not.toMatch(/overflow:\s*(auto|scroll|hidden|clip)/);
    // Rows pinned so the ACTIONS row is the one that gives, never the header
    // or the search field the dropdown hangs off.
    expect(panel).toMatch(/grid-template-rows:\s*auto auto minmax\(0, 1fr\)/);
    expect(panel).toMatch(/max-height:\s*calc\(100vh - 80px\)/);
    // ...and the scroller it replaced has to exist somewhere, or a long
    // result becomes unreachable instead of merely ugly.
    expect(rule(`[${RUN_PALETTE_OVERLAY_ATTR}] .run-palette-actions`))
      .toMatch(/overflow:\s*auto/);
    // The dropdown keeps its own scroller — that one is intended.
    expect(rule('.ref-picker-results')).toMatch(/overflow-y:\s*auto/);
    handle.destroy();
  });

  it('selecting a manual recipe offers Run + Schedule and opens the Run modal', async () => {
    const execute = vi.fn(async () => executeResponse());
    const { doc, handle } = mount({ execute });
    await tick();
    handle.selectRecipe('manual-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const actions = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR);
    const labels = actions.map((a) => a.textContent);
    expect(labels).toContain('Run');
    expect(labels).toContain('Schedule');

    actions.find((a) => a.textContent === 'Run')!.click();
    // The shared Run modal mounts (its own root carries this class).
    const runModalRoots = doc.body.children.filter(
      (c) => c.className === 'run-modal-overlay-root',
    );
    expect(runModalRoots).toHaveLength(1);
    expect(runModalRoots[0]!.innerHTML).toContain('Daily brief');
    handle.destroy();
  });

  it('captures the opener record, prefills its arguments, and still waits for Run', async () => {
    const values = { name: '<Alice>', email: 'alice@example.test' };
    const entry = recipeEntry('manual-1', 'Customer follow-up', {
      variables: { customer_id: null, customer_email: { label: 'Email', type: 'text' } },
    });
    const execute = vi.fn(async () => executeResponse());
    const pageContext = vi.fn(() => ({ label: 'Customer', objects: [
      { kind: 'customer', id: 'customer-1', label: '<Alice>', values },
    ] }));
    const { doc, handle } = mount({ recipeList: async () => ({ recipes: [entry] }), pageContext, execute });
    values.email = 'changed@example.test';
    await tick();
    handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    const modal = doc.body.children.find(child => child.className === 'run-modal-overlay-root')!;
    expect(modal.innerHTML).toContain('customer-1');
    expect(modal.innerHTML).toContain('alice@example.test');
    expect(modal.innerHTML).not.toContain('changed@example.test');
    expect(modal.innerHTML).toContain('Prefilled from &lt;Alice&gt;');
    expect(execute).not.toHaveBeenCalled();
    expect(pageContext).toHaveBeenCalledTimes(1);
    handle.destroy();
  });

  it('does not carry the current record into a Schedule form', async () => {
    const entry = recipeEntry('manual-1', 'Customer follow-up', { variables: { customer_id: null } });
    const { doc, handle } = mount({
      recipeList: async () => ({ recipes: [entry] }),
      pageContext: () => ({ label: 'Alice', objects: [{ kind: 'customer', id: 'customer-1', label: 'Alice', values: {} }] }),
      schedulesList: async () => ({ schedules: [] }),
    });
    await tick();
    handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Schedule')!.click();
    const modal = doc.body.children.find(child => child.className === 'run-modal-overlay-root')!;
    expect(modal.innerHTML).not.toContain('data-recued-run-prefill-source');
    expect(modal.innerHTML).not.toContain('customer-1');
    handle.destroy();
  });

  it('loads the selected body before deriving targets referenced only by its steps', async () => {
    const recipeGet = vi.fn(async () => ({ recipe: fullRecipe(MANUAL, [
      { id: 'read', type: 'transform', transform: 'identity', input: '{{context.customer_id}}' },
    ]) }));
    const execute = vi.fn(async () => executeResponse());
    const { doc, handle } = mount({ recipeGet, execute,
      pageContext: () => ({ label: 'Alice', objects: [{ kind: 'customer', id: 'customer-1', label: 'Alice', values: {} }] }),
    });
    await tick();
    handle.selectRecipe('manual-1');
    expect(recipeGet).not.toHaveBeenCalled();
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    await tick();
    const modal = doc.body.children.find(child => child.className === 'run-modal-overlay-root')!;
    expect(recipeGet).toHaveBeenCalledWith({ recipe_id: 'manual-1' });
    expect(modal.innerHTML).toContain('data-recued-run-modal-target="customer_id"');
    expect(modal.innerHTML).toContain('value="customer-1"');
    expect(execute).not.toHaveBeenCalled();
    handle.destroy();
  });

  it('reports a failed body read and permits retry without executing', async () => {
    const recipeGet = vi.fn().mockRejectedValueOnce(new Error('Recipe temporarily unavailable'))
      .mockResolvedValue({ recipe: fullRecipe(MANUAL) });
    const { doc, handle } = mount({ recipeGet });
    await tick(); handle.selectRecipe('manual-1');
    const pressRun = () => collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    pressRun(); await tick();
    expect(allText(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!)).toContain('Recipe temporarily unavailable');
    expect(doc.body.children.filter(child => child.className === 'run-modal-overlay-root')).toHaveLength(0);
    pressRun(); await tick();
    expect(recipeGet).toHaveBeenCalledTimes(2);
    expect(doc.body.children.filter(child => child.className === 'run-modal-overlay-root')).toHaveLength(1);
    handle.destroy();
  });

  it.each(['closed', 'selection changed'] as const)('ignores a late body read when the palette is %s', async (reason) => {
    let resolve!: (response: { recipe: ServerRecipeFullEntry }) => void;
    const recipeGet = vi.fn(() => new Promise<{ recipe: ServerRecipeFullEntry }>(done => { resolve = done; }));
    const { doc, handle } = mount({ recipeGet });
    await tick(); handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    if (reason === 'closed') handle.destroy();
    else handle.selectRecipe('autorun-1');
    resolve({ recipe: fullRecipe(MANUAL) }); await tick();
    expect(doc.body.children.filter(child => child.className === 'run-modal-overlay-root')).toHaveLength(0);
    handle.destroy();
  });

  it('refuses a recipe that changed between inventory and the body read', async () => {
    const changed = { ...fullRecipe(MANUAL), recipe_hash: 'changed-hash' };
    const { doc, handle } = mount({ recipeGet: async () => ({ recipe: changed }) });
    await tick(); handle.selectRecipe('manual-1');
    collectByAttr(doc.body, RUN_PALETTE_ACTION_ATTR).find(action => action.textContent === 'Run')!.click();
    await tick();
    expect(allText(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!)).toContain('changed or is no longer available');
    expect(doc.body.children.filter(child => child.className === 'run-modal-overlay-root')).toHaveLength(0);
    handle.destroy();
  });

  it('D-320 — the Run modal it opens reads the recipe\'s Connection lines', async () => {
    const recipeConnections = vi.fn(async (_args: { recipe_id: string }) => ({
      slots: [{
        slot: 'hubspot',
        variables: [],
        connections: [
          { connection_name: 'hubspot-key', display_name: 'Service Key', is_default: true },
          { connection_name: 'hubspot-app', display_name: 'Sales app', is_default: false },
        ],
      }],
    }));
    const { doc, handle } = mount({ execute: vi.fn(async () => executeResponse()), recipeConnections });
    await tick();
    handle.selectRecipe('manual-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR).find((a) => a.textContent === 'Run')!.click();
    await tick();
    expect(recipeConnections).toHaveBeenCalledWith({ recipe_id: 'manual-1' });
    const runModalRoot = doc.body.children.find((c) => c.className === 'run-modal-overlay-root')!;
    expect(runModalRoot.innerHTML).toContain('data-recued-run-modal-connection');
    expect(runModalRoot.innerHTML).toContain('Sales app');
    handle.destroy();
  });

  it.each([true, false])('the Run modal it opens lists the owner\'s projects where the host can (%s)', async (can) => {
    const recipe = recipeEntry('manual-1', 'Mail the briefing', { variables: { project_ref: { label: 'Project', type: 'string' } } as never });
    const { doc, handle } = mount({
      recipeList: vi.fn(async () => ({ recipes: [{ ...recipe, project_settings: [{ key: 'project_ref', many: false }] }] })),
      execute: vi.fn(async () => executeResponse()),
      ...(can ? { projects: { list: async () => ({ projects: [], total: 0 }) } } : {}),
    });
    await tick();
    handle.selectRecipe('manual-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR).find((a) => a.textContent === 'Run')!.click();
    await tick();
    const { innerHTML } = doc.body.children.find((c) => c.className === 'run-modal-overlay-root')!;
    expect(innerHTML).toContain('data-var-key="project_ref"');
    expect(innerHTML.includes('data-recued-project-variable="project_ref"')).toBe(can);
    handle.destroy();
  });

  it('selecting an armed auto-run recipe offers Pause and drives auto_run.update', async () => {
    const autoRunUpdate = vi.fn(async () => ({}));
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      autoRunUpdate,
    });
    await tick();
    handle.selectRecipe('autorun-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const toggle = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(toggle.textContent).toBe('Pause'); // armed → Pause
    toggle.click();
    await tick();
    expect(autoRunUpdate).toHaveBeenCalledWith({
      recipe_id: 'autorun-1',
      enabled: false,
    });
    handle.destroy();
  });

  it('guards duplicate auto-run updates while the first mutation is pending', async () => {
    let resolveUpdate!: () => void;
    const updatePending = new Promise<void>((resolve) => {
      resolveUpdate = resolve;
    });
    const autoRunUpdate = vi.fn(async () => updatePending);
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      autoRunUpdate,
    });
    await tick();
    handle.selectRecipe('autorun-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const toggle = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(handle.hasInFlightWork()).toBe(false);
    toggle.focus();
    toggle.click();
    toggle.click();

    expect(autoRunUpdate).toHaveBeenCalledTimes(1);
    expect(handle.hasInFlightWork()).toBe(true);
    expect(
      collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.disabled,
    ).toBe(true);
    const close = collectByAttr(overlay, RUN_PALETTE_CLOSE_ATTR)[0]!;
    expect(close.getAttribute('aria-disabled')).toBe('true');
    expect(close.disabled).toBe(false);
    doc.fireKeydown('Escape');
    close.click();
    overlay.click();
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(1);
    resolveUpdate();
    await tick();
    expect(handle.hasInFlightWork()).toBe(false);
    const restored = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(restored).not.toBe(toggle);
    expect(doc.activeElement).toBe(restored);
    expect(close.getAttribute('aria-disabled')).toBeNull();
    handle.destroy();
  });

  it('does not reclaim auto-run focus after the user moves within the palette', async () => {
    let resolveUpdate!: () => void;
    const updatePending = new Promise<void>((resolve) => {
      resolveUpdate = resolve;
    });
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      autoRunUpdate: vi.fn(async () => updatePending),
    });
    await tick();
    handle.selectRecipe('autorun-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const toggle = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    toggle.focus();
    toggle.click();
    const close = collectByAttr(overlay, RUN_PALETTE_CLOSE_ATTR)[0]!;
    close.focus();

    resolveUpdate();
    await tick();
    expect(doc.activeElement).toBe(close);
    handle.destroy();
  });

  it('keeps a pending auto-run write owned through the Automation link', async () => {
    let resolveUpdate!: () => void;
    const updatePending = new Promise<void>((resolve) => {
      resolveUpdate = resolve;
    });
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      autoRunUpdate: vi.fn(async () => updatePending),
    });
    await tick();
    handle.selectRecipe('autorun-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.click();
    expect(handle.hasInFlightWork()).toBe(true);
    handle.selectRecipe('trigger-1');
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.click();

    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(1);
    expect(handle.hasInFlightWork()).toBe(true);
    resolveUpdate();
    await tick();

    expect(handle.hasInFlightWork()).toBe(false);
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.click();
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(0);
  });

  it('reports an auto-run update failure without dismissing the action', async () => {
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      autoRunUpdate: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    await tick();
    handle.selectRecipe('autorun-1');

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const toggle = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    toggle.focus();
    toggle.click();
    await tick();

    const result = collectByAttr(overlay, RUN_PALETTE_RESULT_ATTR)[0]!;
    expect(result.getAttribute('role')).toBe('status');
    expect(result.textContent).toContain('Recued could not change that');
    expect(doc.activeElement).toBe(
      collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0],
    );
    handle.destroy();
  });

  it('a tripped auto-run recipe offers Re-arm', async () => {
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({
        entries: [autoRunEntry('autorun-1', { auto_disabled: true })],
      })),
      autoRunUpdate: vi.fn(async () => ({})),
    });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.textContent).toBe('Re-arm');
    handle.destroy();
  });

  it('D-319 §5.5 — a recipe nobody switched on offers Switch on…, and it opens the switch-on form', async () => {
    const autoRunUpdate = vi.fn(async () => ({}));
    let closeForm!: (notice: string | null) => void;
    const form = { destroy: vi.fn() };
    const switchOn = vi.fn(async (_entry: ServerRecipeListEntry, onClosed: (notice: string | null) => void) => {
      closeForm = onClosed;
      return form;
    });
    const autoRunList = vi.fn(async () => ({
      entries: [autoRunEntry('autorun-1', { dish_id: null, dish_name: null, enabled: false })],
    }));
    const { doc, handle } = mount({ autoRunList, autoRunUpdate, switchOn });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(allText(overlay)).toContain('Not switched on');
    const action = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(action.textContent).toBe('Switch on…');

    action.click();
    await tick();
    expect(switchOn).toHaveBeenCalledTimes(1);
    expect(switchOn.mock.calls[0]![0].recipe_id).toBe('autorun-1');
    // Its settings first: no timer is started bare.
    expect(autoRunUpdate).not.toHaveBeenCalled();
    // The form owns Escape while it is open.
    doc.fireKeydown('Escape');
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(1);

    // Switched on: the palette reads the timer again and shows it.
    autoRunList.mockResolvedValue({ entries: [autoRunEntry('autorun-1')] });
    const reads = autoRunList.mock.calls.length;
    closeForm(null);
    await tick();
    expect(autoRunList.mock.calls.length).toBeGreaterThan(reads);
    expect(collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.textContent).toBe('Pause');
    doc.fireKeydown('Escape');
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(0);
    handle.destroy();
  });

  it('closing the palette closes the switch-on form over it', async () => {
    const form = { destroy: vi.fn() };
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1', { dish_id: null, enabled: false })] })),
      switchOn: vi.fn(async () => form),
    });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.click();
    await tick();
    handle.destroy();
    expect(form.destroy).toHaveBeenCalledTimes(1);
  });

  it('a read that fails before the form opens says so, and Switch on… stays', async () => {
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1', { dish_id: null, enabled: false })] })),
      switchOn: vi.fn(async () => { throw new Error('offline'); }),
    });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.click();
    await tick();
    expect(collectByAttr(overlay, RUN_PALETTE_RESULT_ATTR)[0]!.textContent)
      .toBe('Recued could not read this Recipe’s settings. Try again.');
    expect(collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.textContent).toBe('Switch on…');
    handle.destroy();
  });

  it('with no switch-on host, a recipe nobody switched on is sent to Automation — never armed bare', async () => {
    const autoRunUpdate = vi.fn(async () => ({}));
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1', { dish_id: null, enabled: false })] })),
      autoRunUpdate,
    });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const link = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(link.textContent).toBe('Switch on in Automation →');
    expect(link.getAttribute('href')).toBe('#automation/autorun-1');
    expect(autoRunUpdate).not.toHaveBeenCalled();
    handle.destroy();
  });

  it('a pure event-trigger recipe offers the Automation deep-link', async () => {
    const { doc, handle } = mount();
    await tick();
    handle.selectRecipe('trigger-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const link = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!;
    expect(link.textContent).toContain('Automation');
    // Deep-links to THIS recipe's rules (recipes-route parity).
    expect(link.getAttribute('href')).toBe('#automation/trigger-1');
    handle.destroy();
  });

  it('D-319 — a recipe the server only ships offers Packs, not Switch on: nothing of it starts on its own', async () => {
    const shippedTimer = { ...AUTORUN, recipe_id: 'shipped-timer', source: 'bundled' as const };
    const shippedTrigger = { ...TRIGGERED, recipe_id: 'shipped-trigger', source: 'bundled' as const };
    const shippedManual = { ...MANUAL, recipe_id: 'shipped-manual', source: 'bundled' as const };
    const switchOn = vi.fn(async () => ({ destroy: vi.fn() }));
    const autoRunUpdate = vi.fn(async () => ({}));
    const { doc, handle } = mount({
      recipeList: vi.fn(async () => ({ recipes: [shippedTimer, shippedTrigger, shippedManual] })),
      autoRunList: vi.fn(async () => ({ entries: [] })),
      autoRunUpdate,
      switchOn,
      packsHref: '#packs',
    });
    await tick();
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    for (const id of ['shipped-timer', 'shipped-trigger']) {
      handle.selectRecipe(id);
      expect(collectByAttr(overlay, RUN_PALETTE_NOT_INSTALLED_ATTR)[0]!.textContent)
        .toBe('Its pack is not installed, so it does not start on its own.');
      const actions = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR);
      expect(actions.map((action) => action.textContent)).toEqual(['Install it from Packs →']);
      expect(actions[0]!.getAttribute('href')).toBe('#packs');
    }
    expect(switchOn).not.toHaveBeenCalled();
    expect(autoRunUpdate).not.toHaveBeenCalled();
    // One the owner runs still runs.
    handle.selectRecipe('shipped-manual');
    expect(collectByAttr(overlay, RUN_PALETTE_NOT_INSTALLED_ATTR)).toHaveLength(0);
    expect(collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR).map((action) => action.textContent))
      .toEqual(['Run', 'Schedule']);
    handle.destroy();
  });

  it('the auto-run toggle is disabled when no update caller is wired', async () => {
    const { doc, handle } = mount({
      autoRunList: vi.fn(async () => ({ entries: [autoRunEntry('autorun-1')] })),
      // no autoRunUpdate
    });
    await tick();
    handle.selectRecipe('autorun-1');
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR)[0]!.disabled).toBe(true);
    handle.destroy();
  });

  it('Close / Escape / dispose tear the palette down (and fire onClose once)', async () => {
    const onClose = vi.fn();
    const { doc, handle } = mount({ onClose });
    await tick();
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(1);
    collectByAttr(doc.body, RUN_PALETTE_CLOSE_ATTR)[0]!.click();
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(1);
    handle.destroy(); // idempotent
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the palette', async () => {
    const { doc, handle } = mount();
    await tick();
    doc.fireKeydown('Escape');
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(0);
    handle.destroy();
  });

  it('leaves a composing Escape to the active IME', async () => {
    const { doc, handle } = mount();
    await tick();
    doc.fireKeydown('Escape', true);
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(1);

    doc.fireKeydown('Escape');
    expect(collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)).toHaveLength(0);
    handle.destroy();
  });

  it('shows a hint before any recipe is selected', async () => {
    const { doc, handle } = mount();
    await tick();
    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(allText(overlay)).toContain('Find a Recipe');
    handle.destroy();
  });

  it('turns an empty recipe inventory into a starter-pack recovery path', async () => {
    const { doc, handle } = mount({
      recipeList: vi.fn(async () => ({ recipes: [] })),
      packsHref: '#packs',
    });
    await tick();

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(allText(overlay)).toContain('You have no Recipes yet.');
    expect(collectByAttr(overlay, RUN_PALETTE_SEARCH_ATTR)[0]!.innerHTML).toBe('');
    const browse = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR).find(
      (action) => action.getAttribute('href') === '#packs',
    );
    expect(browse?.textContent).toContain('Look through starter Packs');
    handle.destroy();
  });

  it('offers an in-place retry after the recipe inventory fails to load', async () => {
    const recipeList = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ recipes: [MANUAL] });
    const { doc, handle } = mount({ recipeList });
    await tick();

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(allText(overlay)).toContain('Recued could not load your Recipes.');
    const retry = collectByAttr(overlay, RUN_PALETTE_ACTION_ATTR).find(
      (action) => action.textContent === 'Try again',
    )!;
    retry.click();
    await tick();

    expect(recipeList).toHaveBeenCalledTimes(2);
    expect(allText(overlay)).toContain('Find a Recipe');
    expect(collectByAttr(overlay, RUN_PALETTE_SEARCH_ATTR)[0]!.innerHTML)
      .toContain('data-ref-picker');
    handle.destroy();
  });

  it('keeps the inventory retry visible and single-flight while it settles', async () => {
    let resolveRetry!: (value: { recipes: ServerRecipeListEntry[] }) => void;
    const retryPending = new Promise<{ recipes: ServerRecipeListEntry[] }>(
      (resolve) => { resolveRetry = resolve; },
    );
    const recipeList = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => retryPending);
    const { doc, handle } = mount({ recipeList });
    await tick();

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    expect(collectByAttr(overlay, 'role').some(
      (element) => element.getAttribute('role') === 'alert',
    )).toBe(true);
    const retry = collectByAttr(overlay, RUN_PALETTE_RETRY_ATTR)[0]!;
    retry.focus();
    retry.click();
    retry.click();

    expect(recipeList).toHaveBeenCalledTimes(2);
    const retrying = collectByAttr(overlay, RUN_PALETTE_RETRY_ATTR)[0]!;
    expect(retrying).toBeDefined();
    expect(retrying.textContent).toBe('Trying again…');
    expect(retrying.getAttribute('aria-disabled')).toBe('true');
    expect(retrying.getAttribute('aria-busy')).toBe('true');
    expect(retrying.disabled).toBe(false);
    expect(doc.activeElement).toBe(retrying);

    resolveRetry({ recipes: [MANUAL] });
    await tick();
    expect(recipeList).toHaveBeenCalledTimes(2);
    expect(collectByAttr(overlay, RUN_PALETTE_SEARCH_ATTR)[0]!.innerHTML)
      .toContain('data-ref-picker');
    handle.destroy();
  });

  it('returns a rejected inventory retry to its alert action', async () => {
    const recipeList = vi.fn(async () => { throw new Error('offline'); });
    const { doc, handle } = mount({ recipeList });
    await tick();

    const overlay = collectByAttr(doc.body, RUN_PALETTE_OVERLAY_ATTR)[0]!;
    const retry = collectByAttr(overlay, RUN_PALETTE_RETRY_ATTR)[0]!;
    retry.focus();
    retry.click();
    await tick();

    const restored = collectByAttr(overlay, RUN_PALETTE_RETRY_ATTR)[0]!;
    expect(recipeList).toHaveBeenCalledTimes(2);
    expect(restored.textContent).toBe('Try again');
    expect(restored.getAttribute('aria-disabled')).toBeNull();
    expect(doc.activeElement).toBe(restored);
    expect(collectByAttr(overlay, 'role').some(
      (element) => element.getAttribute('role') === 'alert',
    )).toBe(true);
    handle.destroy();
  });
});
