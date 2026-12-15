/** D-410 ruling 23, step 23c — Needs you's stalled workflows on the Automation page (§20.2, §20.8).
 *
 *  The page reads them when it opens and heads Needs you with them, as the missed runs head the page: each counted in
 *  the Needs you filter, with its Close; the quiet period is set below them. An older server, which has no such list,
 *  shows nothing of it. On the webclient's own fake DOM (node env, no jsdom, as every route test here). */
import { describe, expect, it, vi } from 'vitest';
import type { StalledWorkflow } from '@recued/contracts';

import {
  bootstrapAutomationRoute,
  type BootstrapAutomationRouteOptions,
} from '../automation/bootstrap-automation-route.js';
import {
  AUTOMATION_STALLED_ATTR, AUTOMATION_STALLED_CLOSE_ATTR, AUTOMATION_STALLED_ENTRY_ATTR, AUTOMATION_STALLED_QUIET_ATTR,
  AUTOMATION_STALLED_QUIET_SAVE_ATTR,
} from '../automation/stalled-view.js';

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

const stalled = (workflow_id: string, over: Partial<StalledWorkflow> = {}): StalledWorkflow => ({
  workflow_id, record: { kind: 'work', entity: 'task', id: `t-${workflow_id}` }, title: `Rent ${workflow_id}`,
  stall: { at: NOW - 3_600_000, reason: 'refused_by_owner', chain_id: `run-${workflow_id}`, recipe_id: 'pay-bills' }, ...over,
});
const chip = (host: FakeEl, which: string): void => click(host, 'data-recued-automation-chip', which);
const needsYouCount = (html: string): string | undefined =>
  html.match(/chip:needs-you"[\s\S]*?automation-chip-count">(\d+)</)?.[1];

describe('D-410 ruling 23, step 23c — Needs you\'s stalled workflows on the Automation page', () => {
  it('read as the page opens, they head the overview, each counted in Needs you, with its run and Close', async () => {
    const list = vi.fn(async () => ({ workflows: [stalled('wf_1'), stalled('wf_2', { stall: { at: NOW - 60_000, reason: 'done',
      chain_id: 'run-wf_2', recipe_id: 'pay-bills' } })], quiet_after_hours: 24 }));
    const page = mount({ stalledWorkflowsCaller: list, closeWorkflowCaller: vi.fn(async () => ({})) });
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    const html = page.host().innerHTML;
    expect(html).toContain(AUTOMATION_STALLED_ATTR);
    expect(html).toContain(`${AUTOMATION_STALLED_ENTRY_ATTR}="wf_1" data-reason="refused_by_owner"`);
    expect(html).toContain('Task: Rent wf_1');
    expect(html).toMatch(/You declined [^<]+ on /);
    expect(html).toMatch(/Nothing since [^<]+ on /);
    expect(html).toContain(`${AUTOMATION_STALLED_CLOSE_ATTR}="wf_2"`);
    expect(needsYouCount(html)).toBe('2');
    // Before the Recipes list.
    expect(html.indexOf(AUTOMATION_STALLED_ATTR)).toBeLessThan(html.indexOf('automation-load-error') >= 0
      ? html.indexOf('automation-load-error') : html.length);
  });

  it('Close sends it, takes it off at once and reads the list again; a refused Close says why and keeps it', async () => {
    let workflows = [stalled('wf_1'), stalled('wf_2')];
    const list = vi.fn(async () => ({ workflows, quiet_after_hours: 24 }));
    const close = vi.fn(async ({ workflow_id }: { workflow_id: string }) => {
      workflows = workflows.filter((workflow) => workflow.workflow_id !== workflow_id);
      return {};
    });
    const page = mount({ stalledWorkflowsCaller: list, closeWorkflowCaller: close });
    await settle();
    click(page.host(), AUTOMATION_STALLED_CLOSE_ATTR, 'wf_1');
    await settle();
    expect(close).toHaveBeenCalledWith({ workflow_id: 'wf_1' });
    expect(list).toHaveBeenCalledTimes(2);
    expect(page.host().innerHTML).not.toContain(`${AUTOMATION_STALLED_ENTRY_ATTR}="wf_1"`);
    expect(page.host().innerHTML).toContain(`${AUTOMATION_STALLED_ENTRY_ATTR}="wf_2"`);
    close.mockRejectedValueOnce(new Error('This workflow is no longer stalled: something in it moved since.'));
    click(page.host(), AUTOMATION_STALLED_CLOSE_ATTR, 'wf_2');
    await settle();
    expect(page.host().innerHTML).toContain('Could not close it: This workflow is no longer stalled');
    expect(page.host().innerHTML).toContain(`${AUTOMATION_STALLED_ENTRY_ATTR}="wf_2"`);
  });

  it('the quiet period is saved as typed, then read again; a value that is no number of hours is refused before it goes', async () => {
    const list = vi.fn(async () => ({ workflows: [stalled('wf_1')], quiet_after_hours: 24 }));
    const save = vi.fn(async (_hours: number) => ({}));
    const page = mount({ stalledWorkflowsCaller: list, setWorkflowQuietHoursCaller: save });
    await settle();
    let typed = '6';
    (page.host() as unknown as { querySelector: (selector: string) => unknown }).querySelector =
      (selector: string) => (selector.includes(AUTOMATION_STALLED_QUIET_ATTR) ? { value: typed } : null);
    click(page.host(), AUTOMATION_STALLED_QUIET_SAVE_ATTR);
    await settle();
    expect(save).toHaveBeenCalledWith(6);
    expect(list).toHaveBeenCalledTimes(2);
    typed = '1.5';
    click(page.host(), AUTOMATION_STALLED_QUIET_SAVE_ATTR);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(page.host().innerHTML).toContain('Enter a whole number of hours, from 0 to 8760.');
  });

  it('under Needs you with none stalled, it says so and keeps the setting; another filter hides it; an older server shows nothing', async () => {
    const none = mount({ stalledWorkflowsCaller: async () => ({ workflows: [], quiet_after_hours: 12 }) });
    await settle();
    expect(none.host().innerHTML).not.toContain(AUTOMATION_STALLED_ATTR);
    chip(none.host(), 'needs-you');
    await settle();
    expect(none.host().innerHTML).toContain('Nothing is stalled.');
    expect(none.host().innerHTML).toMatch(new RegExp(`value="12"\\s+${AUTOMATION_STALLED_QUIET_ATTR}`));
    const some = mount({ stalledWorkflowsCaller: async () => ({ workflows: [stalled('wf_1')], quiet_after_hours: 24 }) });
    await settle();
    chip(some.host(), 'off');
    await settle();
    expect(some.host().innerHTML).not.toContain(AUTOMATION_STALLED_ATTR);
    const older = mount({ stalledWorkflowsCaller: async () => { throw Object.assign(new Error('unknown method'), { code: 'unknown_method' }); } });
    await settle();
    expect(older.host().innerHTML).not.toContain(AUTOMATION_STALLED_ATTR);
    expect(older.host().innerHTML).not.toContain('Could not read what is stalled');
    // A page given no list shows none.
    const without = mount();
    await settle();
    expect(without.host().innerHTML).not.toContain(AUTOMATION_STALLED_ATTR);
  });
});
