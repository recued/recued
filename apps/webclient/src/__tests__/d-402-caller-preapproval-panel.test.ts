/** D-402 slice F4d (§7.9, rulings 4 and 12) — "what runs without asking" on the owner's pages
 *  (`contracts/caller-preapproval-panel.ts`): one card per caller and recipe, by name; **Stop allowing** asks
 *  once more, ends everything that caller may do with that recipe (`stopAllowing`), and says what it
 *  ended; an AI app's page ends them all at once. A recipe's page and an app's page list only their own.
 *  Nothing to list, or a server from before it: the section is hidden. The route mounts (Contracts, a
 *  recipe's page, an AI app's contract page) are checked in a real browser. */

import { describe, expect, it, vi } from 'vitest';
import type { CallerPreapprovalView, PreapprovalCaller, StopAllowingResult, TriggerPreapprovalView } from '@recued/contracts';

import {
  CALLER_PREAPPROVAL_LIVE_REFRESH_MS,
  CALLER_PREAPPROVAL_PANEL_BROADCAST_KINDS,
  CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR,
  CALLER_PREAPPROVAL_PANEL_END_ALL_ATTR,
  CALLER_PREAPPROVAL_PANEL_END_ATTR,
  CALLER_PREAPPROVAL_PANEL_ERROR_ATTR,
  CALLER_PREAPPROVAL_PANEL_NOTE_ATTR,
  CALLER_PREAPPROVAL_PANEL_ROW_ATTR,
  CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR,
  mountCallerPreapprovalPanel,
} from '../contracts/caller-preapproval-panel.js';
import { WEBCLIENT_DEFAULT_SUBSCRIPTIONS } from '../realtime/subscriber.js';

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  tabIndex: number;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  hidden: boolean;
  listeners: Map<string, Array<() => void>>;
  readonly firstChild: FakeEl | null;
  remove(): void;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  contains(other: FakeEl | null): boolean;
  addEventListener(type: string, fn: () => void): void;
  focus(): void;
  click(): void;
}

const fakeDocument = () => {
  const doc = { activeElement: null as FakeEl | null, body: null as unknown as FakeEl, createElement: (tag: string) => element(tag) };
  const element = (tag: string): FakeEl => {
    const el: FakeEl = {
      tagName: tag.toUpperCase(), className: '', textContent: '', type: '', tabIndex: 0, attrs: new Map(), children: [],
      parent: null, hidden: false, listeners: new Map(),
      get firstChild() { return el.children[0] ?? null; },
      remove() { el.parent?.removeChild(el); },
      setAttribute(k, v) { el.attrs.set(k, v); },
      getAttribute(k) { return el.attrs.get(k) ?? null; },
      appendChild(c) { el.children.push(c); c.parent = el; return c; },
      removeChild(c) {
        el.children.splice(el.children.indexOf(c), 1);
        c.parent = null;
        // As a browser does: focus inside a removed node falls to <body>.
        if (doc.activeElement !== null && (c === doc.activeElement || c.contains(doc.activeElement))) doc.activeElement = doc.body;
        return c;
      },
      contains(other) {
        for (let at = other; at !== null; at = at.parent) if (at === el) return true;
        return false;
      },
      addEventListener(type, fn) { el.listeners.set(type, [...(el.listeners.get(type) ?? []), fn]); },
      focus() { doc.activeElement = el; },
      click() { for (const fn of el.listeners.get('click') ?? []) fn(); },
    };
    return el;
  };
  doc.body = element('body');
  return doc;
};

const all = (root: FakeEl, attr: string, value?: string): FakeEl[] => [
  ...(root.attrs.has(attr) && (value === undefined || root.attrs.get(attr) === value) ? [root] : []),
  ...root.children.flatMap((c) => all(c, attr, value)),
];
const one = (root: FakeEl, attr: string, value?: string): FakeEl => {
  const found = all(root, attr, value);
  if (found.length !== 1) throw new Error(`expected one [${attr}${value !== undefined ? `=${value}` : ''}], found ${found.length}`);
  return found[0]!;
};
const text = (root: FakeEl): string => [root.textContent, ...root.children.map(text)].join(' ').replace(/\s+/gu, ' ').trim();
const tick = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

const OWNER: PreapprovalCaller = { kind: 'owner_chat' };
const CLAUDE: PreapprovalCaller = { kind: 'ai_app', contract_id: 'k-claude' };
const NONE: StopAllowingResult = { preapprovals: 0, site_passes: 0, session_grants: 0, delegations: 0, write_rules: 0 };

const row = (over: Partial<CallerPreapprovalView>): CallerPreapprovalView => ({
  id: 'p1', caller: OWNER, recipe_id: 'file-bill', recipe_sha256: 'a'.repeat(64), uses: 0, created_at: 1,
  state: 'live', recipe_name: 'File the water bill', caller_name: 'your chats',
  ...over,
});

/** Your chats: an "Always" for the bill (used twice, and an earlier version's, used once), and this
 *  run's "Yes" for the notes. Claude Desktop: an "Always" for the bill and for the notes. An ended one. */
const ROWS: CallerPreapprovalView[] = [
  row({ id: 'p1', uses: 2 }),
  row({ id: 'p2', uses: 1, recipe_sha256: 'b'.repeat(64), state: 'outdated' }),
  row({ id: 'p3', recipe_id: 'add-note', recipe_name: 'Add a note', run_id: 'run-1' }),
  row({ id: 'p4', caller: CLAUDE, caller_name: 'Claude Desktop', uses: 5 }),
  row({ id: 'p5', caller: CLAUDE, caller_name: 'Claude Desktop', recipe_id: 'add-note', recipe_name: 'Add a note', uses: 0 }),
  row({ id: 'p6', caller: CLAUDE, caller_name: 'Claude Desktop', recipe_id: 'old-recipe', recipe_name: 'Gone', state: 'revoked', revoked_at: 2 }),
];

const mount = (options: { rows?: CallerPreapprovalView[]; only?: { recipe_id?: string; contract_id?: string }; endAll?: boolean;
  list?: () => Promise<{ preapprovals: CallerPreapprovalView[] }>;
  stop?: (args: { caller: PreapprovalCaller; recipe_id: string }) => Promise<{ ended: StopAllowingResult }>;
  subscribe?: (kind: string, listener: (event: { holder: string }) => void) => () => void } = {}) => {
  const doc = fakeDocument();
  const host = doc.createElement('section');
  doc.body.appendChild(host);
  let rows = options.rows ?? ROWS;
  const list = vi.fn(options.list ?? (async () => ({ preapprovals: rows })));
  // As the server does: everything that caller held for the recipe ends.
  const stopAllowing = vi.fn(options.stop ?? (async (args: { caller: PreapprovalCaller; recipe_id: string }) => {
    const ending = rows.filter((one) => one.recipe_id === args.recipe_id && one.state !== 'revoked'
      && one.caller.kind === args.caller.kind && (one.caller.kind === 'owner_chat' || (args.caller.kind === 'ai_app' && one.caller.contract_id === args.caller.contract_id)));
    rows = rows.map((one) => (ending.includes(one) ? { ...one, state: 'revoked' as const, revoked_at: 3 } : one));
    return { ended: { ...NONE, preapprovals: ending.length, site_passes: args.recipe_id === 'file-bill' ? 2 : 0 } };
  }));
  const onEnded = vi.fn();
  const panel = mountCallerPreapprovalPanel({
    host: host as unknown as HTMLElement, document: doc as unknown as Document, callers: { list, stopAllowing }, onEnded,
    heading: 'Recipes that run without asking',
    ...(options.only !== undefined ? { only: options.only } : {}), ...(options.endAll !== undefined ? { endAll: options.endAll } : {}),
    ...(options.subscribe !== undefined ? { subscribe: options.subscribe as never } : {}),
  });
  return { doc, host, panel, list, stopAllowing, onEnded };
};

describe('D-402 slice F4d — what runs without asking, and ending it', () => {
  it('one card per caller and recipe, by name; ended ones are gone; what is left of each, or why it covers nothing', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    const cards = all(m.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR);
    expect(cards.map((card) => card.getAttribute(CALLER_PREAPPROVAL_PANEL_ROW_ATTR))).toEqual(
      ['owner_chat|file-bill', 'owner_chat|add-note', 'ai_app:k-claude|file-bill', 'ai_app:k-claude|add-note']);
    expect(cards.map(text)).toEqual([
      'File the water bill Your chats run it without asking Every time, until you stop allowing it · used 2 times Stop allowing',
      'Add a note Your chats run it without asking This run only: it ends with the run Stop allowing',
      'File the water bill Claude Desktop runs it without asking Every time, until you stop allowing it · used 5 times Stop allowing',
      'Add a note Claude Desktop runs it without asking Every time, until you stop allowing it Stop allowing',
    ]);
    expect(text(m.host)).not.toContain('Gone');
    // Only an earlier version left: it says so.
    const old = mount({ rows: [row({ state: 'outdated' })] });
    await old.panel.whenLoaded();
    expect(text(one(old.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR))).toContain('Not in use: the recipe changed since, so it asks again');
  });

  it('"Stop allowing" asks once more, then ends everything that caller may do with the recipe, and says what it ended', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    one(m.host, CALLER_PREAPPROVAL_PANEL_END_ATTR, 'owner_chat|file-bill').click();
    expect(m.stopAllowing).not.toHaveBeenCalled();
    const confirm = one(m.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'owner_chat|file-bill');
    expect(m.doc.activeElement).toBe(confirm);
    confirm.click();
    await tick();
    expect(m.stopAllowing).toHaveBeenCalledTimes(1);
    expect(m.stopAllowing).toHaveBeenCalledWith({ caller: OWNER, recipe_id: 'file-bill' });
    expect(text(one(m.host, CALLER_PREAPPROVAL_PANEL_NOTE_ATTR)))
      .toBe('Ended 2 standing approvals and 2 site passes. It asks again from now on.');
    expect(m.onEnded).toHaveBeenCalledWith({ ...NONE, preapprovals: 2, site_passes: 2 });
    // Your chats' card for it is gone; Claude Desktop's is not.
    expect(all(m.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR).map((card) => card.getAttribute(CALLER_PREAPPROVAL_PANEL_ROW_ATTR)))
      .toEqual(['owner_chat|add-note', 'ai_app:k-claude|file-bill', 'ai_app:k-claude|add-note']);
  });

  it('a recipe\'s page lists who runs it; an app\'s page lists its recipes, and "Stop allowing all" ends each', async () => {
    const recipe = mount({ only: { recipe_id: 'file-bill' } });
    await recipe.panel.whenLoaded();
    expect(all(recipe.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR).map(text)).toEqual([
      'Your chats Every time, until you stop allowing it · used 2 times Stop allowing',
      'Claude Desktop Every time, until you stop allowing it · used 5 times Stop allowing',
    ]);
    expect(all(recipe.host, CALLER_PREAPPROVAL_PANEL_END_ALL_ATTR)).toEqual([]);

    const app = mount({ only: { contract_id: 'k-claude' }, endAll: true });
    await app.panel.whenLoaded();
    expect(all(app.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR).map(text)).toEqual([
      'File the water bill Every time, until you stop allowing it · used 5 times Stop allowing',
      'Add a note Every time, until you stop allowing it Stop allowing',
    ]);
    one(app.host, CALLER_PREAPPROVAL_PANEL_END_ALL_ATTR).click();
    expect(app.stopAllowing).not.toHaveBeenCalled();
    one(app.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'all').click();
    await tick();
    expect(app.stopAllowing.mock.calls.map(([args]) => args)).toEqual([
      { caller: CLAUDE, recipe_id: 'file-bill' }, { caller: CLAUDE, recipe_id: 'add-note' }]);
    expect(text(one(app.host, CALLER_PREAPPROVAL_PANEL_NOTE_ATTR)))
      .toBe('Ended 2 standing approvals and 2 site passes. They ask again from now on.');
    expect(all(app.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR)).toEqual([]);
    // What it said stays until the owner moves on.
    expect(app.host.hidden).toBe(false);
  });

  it('a refusal says why and claims nothing; nothing to list, or a server from before it: hidden', async () => {
    const refused = mount({ stop: async () => { throw new Error('collection.contract.stopAllowing: the store is busy'); } });
    await refused.panel.whenLoaded();
    one(refused.host, CALLER_PREAPPROVAL_PANEL_END_ATTR, 'owner_chat|file-bill').click();
    one(refused.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'owner_chat|file-bill').click();
    await tick();
    expect(text(one(refused.host, CALLER_PREAPPROVAL_PANEL_ERROR_ATTR))).toBe('Recued could not end it: the store is busy');
    expect(all(refused.host, CALLER_PREAPPROVAL_PANEL_NOTE_ATTR)).toEqual([]);
    expect(refused.onEnded).not.toHaveBeenCalled();
    // The owner can try again from where they were.
    expect(refused.doc.activeElement).toBe(one(refused.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'owner_chat|file-bill'));

    const empty = mount({ rows: [] });
    expect(empty.host.hidden).toBe(true);
    await empty.panel.whenLoaded();
    expect(empty.host.hidden).toBe(true);
    const otherRecipe = mount({ only: { recipe_id: 'nothing-here' } });
    await otherRecipe.panel.whenLoaded();
    expect(otherRecipe.host.hidden).toBe(true);

    const old = mount({ list: async () => { throw Object.assign(new Error('collection.contract.listCallerPreapprovals: unknown method'), { code: 'unknown_method' }); } });
    await old.panel.whenLoaded();
    expect(old.host.hidden).toBe(true);
    expect(old.host.children).toEqual([]);
  });

  it('F5 — reads again on a change to a caller\'s anywhere, once for a burst; a trigger\'s reads nothing; disposed, it stops', async () => {
    vi.useFakeTimers();
    try {
      let listener: ((event: { holder: string }) => void) | undefined;
      const unsubscribe = vi.fn();
      const subscribe = vi.fn((_kind: string, fn: (event: { holder: string }) => void) => { listener = fn; return unsubscribe; });
      const m = mount({ subscribe });
      await m.panel.whenLoaded();
      expect(subscribe.mock.calls.map(([kind]) => kind)).toEqual(['contract.preapproval_changed']);
      expect(m.list).toHaveBeenCalledTimes(1);
      // A run's writes each spend a use: one read for all of them.
      listener!({ holder: 'caller' });
      listener!({ holder: 'caller' });
      listener!({ holder: 'caller' });
      expect(m.list).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS);
      expect(m.list).toHaveBeenCalledTimes(2);
      listener!({ holder: 'trigger' });
      await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS);
      expect(m.list).toHaveBeenCalledTimes(2);
      listener!({ holder: 'caller' });
      m.panel.dispose();
      await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS);
      expect(m.list).toHaveBeenCalledTimes(2);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('F5 — the kinds it reads again on are ones the web client names (one it does not name never arrives)', () => {
    for (const kind of CALLER_PREAPPROVAL_PANEL_BROADCAST_KINDS) expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain(kind);
  });
});

describe('D-409 ruling 12 — a recipe\'s page lists its automations\' "Always allow" too', () => {
  const trigger = (over: Partial<TriggerPreapprovalView>): TriggerPreapprovalView => ({
    id: 'tp1', trigger: { kind: 'schedule', schedule_id: 'sch_1' }, recipe_id: 'file-bill', recipe_sha256: 'a'.repeat(64),
    writes: ['save-bill'], max_per_run: 1, uses: 4, created_at: 1, state: 'live', ai_steps: [],
    recipe_name: 'File the water bill', write_labels: ['Save the bill'], description: 'unused here',
    ...over,
  });
  /** Its schedule's (used 4 times), its auto-run's (its AI writes), its webhook's for an earlier version, an
   *  ended one, and another recipe's. */
  const TRIGGERS: TriggerPreapprovalView[] = [
    trigger({}),
    trigger({ id: 'tp2', trigger: { kind: 'auto_run', dish_id: 'dish_1' }, ai_steps: ['draft'], uses: 0 }),
    trigger({ id: 'tp3', trigger: { kind: 'webhook', ingress_id: 'whi_1' }, state: 'outdated' }),
    trigger({ id: 'tp4', state: 'revoked', revoked_at: 2 }),
    trigger({ id: 'tp5', recipe_id: 'add-note', recipe_name: 'Add a note' }),
  ];
  const mountWith = (options: { only?: { recipe_id?: string; contract_id?: string }; rows?: CallerPreapprovalView[];
    listTriggers?: () => Promise<{ preapprovals: TriggerPreapprovalView[] }>;
    revokeTrigger?: (args: { id: string }) => Promise<{ preapproval: TriggerPreapprovalView }>;
    subscribe?: (kind: string, listener: (event: { holder: string }) => void) => () => void } = {}) => {
    const doc = fakeDocument();
    const host = doc.createElement('section');
    doc.body.appendChild(host);
    let triggers = TRIGGERS;
    const list = vi.fn(async () => ({ preapprovals: options.rows ?? ROWS }));
    const stopAllowing = vi.fn(async () => ({ ended: NONE }));
    const listTriggers = vi.fn(options.listTriggers ?? (async () => ({ preapprovals: triggers })));
    // As the server does: ended, it lists as revoked.
    const revokeTrigger = vi.fn(options.revokeTrigger ?? (async ({ id }: { id: string }) => {
      triggers = triggers.map((one) => (one.id === id ? { ...one, state: 'revoked' as const, revoked_at: 3 } : one));
      return { preapproval: triggers.find((one) => one.id === id)! };
    }));
    const panel = mountCallerPreapprovalPanel({
      host: host as unknown as HTMLElement, document: doc as unknown as Document,
      callers: { list, stopAllowing, listTriggers, revokeTrigger },
      intro: 'Who or what may run this recipe without asking you.',
      ...(options.only !== undefined ? { only: options.only } : {}),
      ...(options.subscribe !== undefined ? { subscribe: options.subscribe as never } : {}),
    });
    return { doc, host, panel, list, listTriggers, revokeTrigger };
  };
  const ids = (root: FakeEl, attr: string): Array<string | null> => all(root, attr).map((card) => card.getAttribute(attr));

  it('lists each automation that runs it without asking, before your chats and AI apps: when, what, what is left', async () => {
    const m = mountWith({ only: { recipe_id: 'file-bill' } });
    await m.panel.whenLoaded();
    expect(ids(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR)).toEqual(['tp1', 'tp2', 'tp3']);
    expect(all(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR).map(text)).toEqual([
      'When its schedule runs it Without asking: Save the bill Once a run · used 4 times · until you turn it off Turn off Always allow',
      'When it runs on its own Without asking: Save the bill Its AI decides what it writes. Once a run · not used yet · '
        + 'until you turn it off Turn off Always allow',
      'When its webhook runs it Without asking: Save the bill Not in use: the recipe changed since, or is gone. Turn off Always allow',
    ]);
    expect(ids(m.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR)).toEqual(['owner_chat|file-bill', 'ai_app:k-claude|file-bill']);
    const order = (card: FakeEl): number => m.host.children[0]!.children.indexOf(card);
    expect(order(all(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR)[2]!))
      .toBeLessThan(order(all(m.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR)[0]!));
  });

  it('D-409 slice 4 — an automation\'s card says whom its writes reach, before its AI', async () => {
    const m = mountWith({ only: { recipe_id: 'file-bill' }, listTriggers: async () => ({ preapprovals: [
      trigger({ id: 'tp2', trigger: { kind: 'auto_run', dish_id: 'dish_1' }, ai_steps: ['draft'], uses: 0, write_labels: ['Send an email'],
        reach: [{ label: 'Send an email', recipients: { sources: ['found', 'settings'], fixed: [] } }] }),
    ] }) });
    await m.panel.whenLoaded();
    expect(text(one(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR, 'tp2'))).toContain('Without asking: Send an email '
      + 'Who it reaches: the people it looks up and the people in its settings. Its AI decides what it writes.');
  });

  it('"Turn off Always allow" asks once more, saying what it does, then turns that one off, says so, and its card is gone', async () => {
    const m = mountWith({ only: { recipe_id: 'file-bill' } });
    await m.panel.whenLoaded();
    one(m.host, CALLER_PREAPPROVAL_PANEL_END_ATTR, 'trigger:tp1').click();
    expect(m.revokeTrigger).not.toHaveBeenCalled();
    expect(text(one(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR, 'tp1')))
      .toContain('Its schedule keeps running it. From now on it asks you before these changes. Turn off Always allow Cancel');
    const confirm = one(m.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'trigger:tp1');
    expect(m.doc.activeElement).toBe(confirm);
    confirm.click();
    await tick();
    expect(m.revokeTrigger).toHaveBeenCalledTimes(1);
    expect(m.revokeTrigger).toHaveBeenCalledWith({ id: 'tp1' });
    expect(text(one(m.host, CALLER_PREAPPROVAL_PANEL_NOTE_ATTR)))
      .toBe('Always allow is off. Its schedule keeps running it, and asks you before these changes.');
    expect(ids(m.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR)).toEqual(['tp2', 'tp3']);
  });

  it('a refused end says why; Contracts and an AI app\'s page list none; a server from before them lists the rest', async () => {
    const refused = mountWith({ only: { recipe_id: 'file-bill' },
      revokeTrigger: async () => { throw new Error('collection.contract.revokeTriggerPreapproval: the store is busy'); } });
    await refused.panel.whenLoaded();
    one(refused.host, CALLER_PREAPPROVAL_PANEL_END_ATTR, 'trigger:tp1').click();
    one(refused.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'trigger:tp1').click();
    await tick();
    expect(text(one(refused.host, CALLER_PREAPPROVAL_PANEL_ERROR_ATTR))).toBe('Recued could not end it: the store is busy');
    expect(refused.doc.activeElement).toBe(one(refused.host, CALLER_PREAPPROVAL_PANEL_CONFIRM_ATTR, 'trigger:tp1'));

    for (const only of [undefined, { contract_id: 'k-claude' }]) {
      const elsewhere = mountWith(only === undefined ? {} : { only });
      await elsewhere.panel.whenLoaded();
      expect(elsewhere.listTriggers).not.toHaveBeenCalled();
      expect(all(elsewhere.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR)).toEqual([]);
    }

    const old = mountWith({ only: { recipe_id: 'file-bill' }, listTriggers: async () => {
      throw Object.assign(new Error('collection.contract.listTriggerPreapprovals: unknown method'), { code: 'unknown_method' });
    } });
    await old.panel.whenLoaded();
    expect(old.host.hidden).toBe(false);
    expect(all(old.host, CALLER_PREAPPROVAL_PANEL_TRIGGER_ROW_ATTR)).toEqual([]);
    expect(ids(old.host, CALLER_PREAPPROVAL_PANEL_ROW_ATTR)).toEqual(['owner_chat|file-bill', 'ai_app:k-claude|file-bill']);
  });

  it('with only its automations the section shows; a change to a trigger\'s reads again on a recipe\'s page', async () => {
    vi.useFakeTimers();
    try {
      let listener: ((event: { holder: string }) => void) | undefined;
      const subscribe = vi.fn((_kind: string, fn: (event: { holder: string }) => void) => { listener = fn; return () => undefined; });
      const m = mountWith({ only: { recipe_id: 'file-bill' }, rows: [], subscribe });
      await m.panel.whenLoaded();
      expect(m.host.hidden).toBe(false);
      expect(text(m.host)).toContain('Who or what may run this recipe without asking you.');
      expect(m.listTriggers).toHaveBeenCalledTimes(1);
      listener!({ holder: 'trigger' });
      await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS);
      expect(m.listTriggers).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
