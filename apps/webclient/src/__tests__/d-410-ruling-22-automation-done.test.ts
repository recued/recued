/** D-410 ruling 22, step 3c — Automation's Done beside Coming up, and the overview's "Waiting on others".
 *
 *  The owner (2026-12-05): "Done next to Logs, first page 7 days, more -> next, ... group one full chain per entry
 *  instead of individual checkpoint, I guess it is the final completed time in this case". The page reads Done when it
 *  opens there and each time its tab is chosen; "Show the 7 days before" reads the next page below; an older server
 *  says to update. The overview counts the actions waiting for a colleague's yes and links to Approvals, where they are
 *  reminded or cancelled. On the webclient's own fake DOM (node env, no jsdom, as every route test here). */
import { describe, expect, it } from 'vitest';
import type { DonePage } from '@recued/contracts';

import {
  AUTOMATION_ROUTE_SUBNAV_ATTR,
  AUTOMATION_VIEW_TOKENS,
  AUTOMATION_WAITING_ON_OTHERS_ATTR,
  bootstrapAutomationRoute,
  type BootstrapAutomationRouteOptions,
} from '../automation/bootstrap-automation-route.js';
import { AUTOMATION_DONE_MORE_ATTR, AUTOMATION_DONE_RETRY_ATTR } from '../automation/done-view.js';
import { serializeShellRoute } from '../shell/route.js';

// ── Fake DOM ────────────────────────────────────────────────────
// Copied from `d-215-automation-dishes-section.test.ts`: the webclient tests run in a node env by deliberate
// discipline (no jsdom), and each file carries its own createElement fake rather than sharing one.

interface FakeEl {
  tagName: string;
  innerHTML: string;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(ev: Event) => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (ev: Event) => void): void;
  removeEventListener(type: string, fn: (ev: Event) => void): void;
}

const makeFakeEl = (tag: string): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    innerHTML: '',
    attrs: new Map(),
    children: [],
    parent: null,
    listeners: new Map(),
    get firstChild() { return el.children[0] ?? null; },
    setAttribute(k, v) { el.attrs.set(k, v); },
    getAttribute(k) { return el.attrs.get(k) ?? null; },
    hasAttribute(k) { return el.attrs.has(k); },
    appendChild(c) { c.parent = el; el.children.push(c); return c; },
    removeChild(c) {
      const idx = el.children.indexOf(c);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      c.parent = null;
      return c;
    },
    addEventListener(type, fn) {
      const arr = el.listeners.get(type) ?? [];
      arr.push(fn);
      el.listeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      const arr = el.listeners.get(type);
      if (arr === undefined) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
  return el;
};

const makeFakeDocument = () => {
  const styleElements: FakeEl[] = [];
  const body = makeFakeEl('body');
  return {
    styleElements,
    body,
    head: {
      querySelector(sel: string) {
        const m = sel.match(/^style\[([\w-]+)\]$/);
        if (m?.[1] === undefined) return null;
        return styleElements.find((style) => style.attrs.has(m[1]!)) ?? null;
      },
      appendChild(el: FakeEl) { styleElements.push(el); return el; },
    },
    createElement: (tag: string) => makeFakeEl(tag),
  };
};

const NOW = 1_700_000_000_000;
const WEEK = 7 * 24 * 3_600_000;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const mount = (overrides: Partial<BootstrapAutomationRouteOptions> = {}) => {
  const doc = makeFakeDocument();
  const root = makeFakeEl('div');
  const route = bootstrapAutomationRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    schedulesListCaller: async () => ({ schedules: [] }),
    triggersListCaller: async () => ({ triggers: [] }),
    autoRunListCaller: async () => ({ entries: [] }),
    watchListCaller: async () => ({ watches: [] }),
    dishesListCaller: async () => ({ dishes: [] }),
    now: () => NOW,
    ...overrides,
  });
  return { root, host: () => root.children[0]!, route };
};

/** A click on an element that carries `attr` (with `value`), through the page's delegated handler. */
const click = (host: FakeEl, attr: string, value = ''): void => {
  const target = {
    closest: (selector: string) => selector.includes(attr)
      ? { getAttribute: (name: string) => name === attr ? value : null, hasAttribute: (name: string) => name === attr }
      : null,
  };
  for (const fn of host.listeners.get('click') ?? []) fn({ target } as unknown as Event);
};

const page = (over: Partial<DonePage> = {}): DonePage => ({
  chains: [{ chain_id: 'run-1', finished_at: NOW - 60_000, outcome: 'done', run: { recipe_id: 'pay-bills', commit_status: 'succeeded' },
    decisions: [{ decision_id: 'd1', chain_id: 'run-1', at: NOW - 70_000, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } }] }],
  from: NOW - WEEK, before: NOW, total: 1, older: true, ...over,
});

describe('D-410 ruling 22, step 3c — Done, beside Coming up', () => {
  it('is the third view, after Coming up, and its tab counts nothing', async () => {
    expect(AUTOMATION_VIEW_TOKENS).toEqual(['all', 'coming-up', 'done']);
    const rig = mount({ executionDoneListCaller: async () => page() });
    await settle();
    const html = rig.host().innerHTML;
    expect(html).toContain(`${AUTOMATION_ROUTE_SUBNAV_ATTR}="done"`);
    expect(html).toMatch(/data-recued-automation-subnav="done"[\s\S]*?>\s*Done\s*<\/button>/);
  });

  it('opening on Done reads its first page and shows each chain, its time, what it was, and who decided', async () => {
    const asked: Array<{ before?: number }> = [];
    const rig = mount({
      initialSection: 'done',
      recipeNamesCaller: async () => ({ recipes: [{ recipe_id: 'pay-bills', name: 'Pay the bill' }] }),
      executionDoneListCaller: async (args) => { asked.push(args); return page(); },
    });
    await settle();
    expect(asked).toEqual([{}]);
    const html = rig.host().innerHTML;
    expect(html).toContain('data-recued-done-chain="run-1"');
    expect(html).toContain('Pay the bill');
    expect(html).toContain('boss@acme.test said yes');
    expect(html).toContain('Show the 7 days before');
  });

  it('a run of a dish with a name says the dish too; one of a recipe\'s only, unnamed dish, the recipe alone', async () => {
    const dish = (dish_id: string, name: string, is_default: boolean) => ({ dish_id, recipe_id: 'pay-bills',
      publisher_id: 'local', name, is_default, config_overlay: {}, enabled: true, created_at: 1 });
    const run = (chain_id: string, dish_id: string) => ({ chain_id, finished_at: NOW - 60_000, outcome: 'done' as const,
      run: { recipe_id: 'pay-bills', dish_id, commit_status: 'succeeded' }, decisions: [] });
    const rig = mount({
      initialSection: 'done',
      recipeNamesCaller: async () => ({ recipes: [{ recipe_id: 'pay-bills', name: 'Pay the bill' }] }),
      dishesListCaller: async () => ({ dishes: [dish('dsh_main', '', true), dish('dsh_weekly', 'Weekly', false)] }),
      executionDoneListCaller: async () => page({ chains: [run('run-w', 'dsh_weekly'), run('run-m', 'dsh_main'), run('run-x', 'dsh_gone')] }),
    });
    await settle();
    const html = rig.host().innerHTML;
    expect(html).toContain('Pay the bill · Weekly');
    expect(html).toContain('Pay the bill · Main');
    // A dish no longer on the page: the recipe alone.
    expect(html).toMatch(/data-recued-done-chain="run-x"[\s\S]*?<p class="automation-done-title">Pay the bill<\/p>/);
  });

  it('"Show the 7 days before" reads the page before the oldest read, below it; with nothing older, no button', async () => {
    const asked: Array<{ before?: number }> = [];
    const rig = mount({
      initialSection: 'done',
      executionDoneListCaller: async (args) => {
        asked.push(args);
        return args.before === undefined ? page()
          : page({ chains: [{ chain_id: 'call-0', finished_at: NOW - WEEK - 5, outcome: 'refused', decisions: [],
            conversation: { channel: 'chat', session_id: 's1' } }], from: NOW - 2 * WEEK, before: NOW - WEEK, older: false });
      },
    });
    await settle();
    click(rig.host(), AUTOMATION_DONE_MORE_ATTR);
    await settle();
    expect(asked).toEqual([{}, { before: NOW - WEEK }]);
    const html = rig.host().innerHTML;
    // Both pages, the newer above: what was read stays.
    expect(html.indexOf('data-recued-done-chain="run-1"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-recued-done-chain="run-1"')).toBeLessThan(html.indexOf('data-recued-done-chain="call-0"'));
    expect(html).toContain('From your chat');
    expect(html).not.toContain('Show the 7 days before');
  });

  it('choosing its tab reads it again, fresh; a failed read offers Retry, and an older server says to update', async () => {
    let calls = 0;
    let fail: Error | null = Object.assign(new Error('no such method'), { code: 'unknown_method' });
    const rig = mount({
      executionDoneListCaller: async () => { calls += 1; if (fail !== null) throw fail; return page(); },
    });
    await settle();
    expect(calls).toBe(0);
    click(rig.host(), AUTOMATION_ROUTE_SUBNAV_ATTR, 'done');
    await settle();
    expect(calls).toBe(1);
    expect(rig.host().innerHTML).toContain('your Recued server is older than Done. Update it to see what finished.');
    fail = new Error('the server is offline');
    click(rig.host(), AUTOMATION_DONE_RETRY_ATTR);
    await settle();
    expect(calls).toBe(2);
    expect(rig.host().innerHTML).toContain('Could not read what finished');
    fail = null;
    click(rig.host(), AUTOMATION_DONE_RETRY_ATTR);
    await settle();
    expect(rig.host().innerHTML).toContain('data-recued-done-chain="run-1"');
    // Away and back: read again.
    click(rig.host(), AUTOMATION_ROUTE_SUBNAV_ATTR, 'coming-up');
    click(rig.host(), AUTOMATION_ROUTE_SUBNAV_ATTR, 'done');
    await settle();
    expect(calls).toBe(4);
  });

  it('a Recipe chosen narrows Done to its runs; a conversation\'s calls belong to no recipe', async () => {
    const rig = mount({
      initialSection: 'done',
      initialRecipeFilter: 'pay-bills',
      executionDoneListCaller: async () => page({ chains: [
        ...page().chains,
        { chain_id: 'run-other', finished_at: NOW - 30_000, outcome: 'done', run: { recipe_id: 'other', commit_status: 'succeeded' }, decisions: [] },
        { chain_id: 'hold-1', finished_at: NOW - 20_000, outcome: 'done', conversation: { channel: 'chat', session_id: 's1' }, decisions: [] },
      ], total: 5 }),
    });
    await settle();
    const html = rig.host().innerHTML;
    expect(html).toContain('data-recued-done-chain="run-1"');
    expect(html).not.toContain('data-recued-done-chain="run-other"');
    expect(html).not.toContain('data-recued-done-chain="hold-1"');
    expect(html).not.toContain('Not shown');
  });

  it('a page that cannot read Done says so', async () => {
    const rig = mount({ initialSection: 'done' });
    await settle();
    expect(rig.host().innerHTML).toContain('Could not read what finished: this page cannot read it here');
  });
});

describe('D-410 ruling 22, step 3c — the overview\'s "Waiting on others"', () => {
  it('counts the actions waiting for a colleague\'s yes and links to Approvals; none, or a failed read, shows no chip', async () => {
    const waiting = mount({ personWaitsListCaller: async () => ({ waits: [{}, {}] }) });
    await settle();
    const html = waiting.host().innerHTML;
    expect(html).toContain(`href="${serializeShellRoute('approvals')}"`);
    expect(html).toContain(`${AUTOMATION_WAITING_ON_OTHERS_ATTR}="2">Waiting on others <span class="automation-chip-count">2</span></a>`);
    // Beside the filters, outside their group.
    expect(html).toMatch(/<div class="automation-chips-row">\s*<div class="automation-chips" role="group"[\s\S]*?<\/div><a class="automation-chip automation-chip--link"/);
    const none = mount({ personWaitsListCaller: async () => ({ waits: [] }) });
    await settle();
    expect(none.host().innerHTML).not.toContain(AUTOMATION_WAITING_ON_OTHERS_ATTR);
    expect(none.host().innerHTML).not.toContain('automation-chips-row');
    const failing = mount({ personWaitsListCaller: async () => { throw new Error('offline'); } });
    await settle();
    expect(failing.host().innerHTML).not.toContain(AUTOMATION_WAITING_ON_OTHERS_ATTR);
  });
});
