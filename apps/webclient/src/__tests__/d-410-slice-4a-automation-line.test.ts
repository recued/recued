/** D-410 slice 4a, part 2 — an AI automation on the Automation page: its dish's line carries where its AI runs, its
 *  own pause, and Switch over / Switch back (§1.2, §15.5, §17.1; rulings 14 and 15).
 *
 *  The page in the one list, on the webclient's own fake DOM (node env, no jsdom, as every route test here). What
 *  each control SENDS is the assertion: `dishes.update` with the dish's whole `ai_automation`, as the server keeps
 *  it, with one field moved. The block's markup in each state is `automation/__tests__/ai-automation-line.test.ts`. */

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Dish, DishAiAutomation, EventTrigger, TriggerPreapprovalView } from '@recued/contracts';
// D-410 slice 12b, its fourth part — its invoice reminders.
import { AI_AUTOMATION_GETTING_PAID_WORDS, type AiAutomationReminderMailboxes } from '@recued/contracts';
import { e } from '@recued/ui-shared';

import {
  bootstrapAutomationRoute,
  type BootstrapAutomationRouteOptions,
} from '../automation/bootstrap-automation-route.js';
import {
  AI_AUTOMATION_ACTIONS,
  AI_AUTOMATION_ANSWERS_ATTR,
  AI_AUTOMATION_DISCOUNT_LIMIT_ATTR,
  AI_AUTOMATION_DISCOUNT_LIMIT_INVALID,
  AI_AUTOMATION_BOOKING_APP_ATTR,
  AI_AUTOMATION_HIRING_ATTR, AI_AUTOMATION_INTERVIEW_APP_ATTR, AI_AUTOMATION_INTERVIEW_TYPE_ATTR,
  AI_AUTOMATION_BOOKING_NOTICE_ATTR,
  AI_AUTOMATION_BOOKING_TYPE_ATTR,
  AI_AUTOMATION_LEAD_CRM_ATTR,
  AI_AUTOMATION_LEAD_EMAILS_ATTR,
  AI_AUTOMATION_LEAD_NEED_ATTR,
  AI_AUTOMATION_PLAYBOOK_ATTR,
  AI_AUTOMATION_FOLLOWS_UP_ATTR,
  AI_AUTOMATION_HANDLES_ERRANDS_ATTR,
  AI_AUTOMATION_REMINDS_INVOICES_ATTR,
  type AiAutomationModelChoice,
} from '../automation/ai-automation-line.js';
import { AI_AUTOMATION_PRICE_FIELD_ATTR, AI_AUTOMATION_PRICE_KEY_ATTR } from '../automation/ai-automation-price.js';

/** D-410 slice 4b — each AI automation log the page makes, and what the page asks of it. The log's own behaviour is
 *  `automation/__tests__/ai-automation-log.test.ts`'s; this fake DOM cannot hold its elements, nor a slot to place it
 *  in, so the page's placing it shows here as its host said to be on the page. */
interface LogPanelRecord {
  readonly dish_id: string;
  readonly review: unknown;
  readonly read: unknown;
  /** D-410 slice 10 — what a digest counted, which it shows alone, when the page was asked for that. */
  readonly counted: unknown;
  readonly calls: string[];
  readonly host: { isConnected: boolean; remove(): void; contains(): boolean };
}
const logPanels: LogPanelRecord[] = [];
vi.mock('../automation/ai-automation-log.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../automation/ai-automation-log.js')>();
  return {
    ...actual,
    mountAiAutomationLogPanel: (options: { dish_id: string; read: unknown; counted?: unknown; review?: unknown }) => {
      const calls: string[] = [];
      const record = {
        dish_id: options.dish_id, read: options.read, counted: options.counted, review: options.review, calls,
        host: { isConnected: false, remove: () => undefined, contains: () => false },
        changed: () => { calls.push('changed'); },
        refresh: () => { calls.push('refresh'); },
        focusHeading: () => { calls.push('focusHeading'); },
        dispose: () => { calls.push('dispose'); },
      };
      logPanels.push(record);
      return record;
    },
  };
});

/** D-410 slice 4b — each What it does the page makes, and what the page asks of it. Its own behaviour is
 *  `automation/__tests__/ai-automation-what-it-does.test.ts`'s. */
interface WhatPanelRecord {
  readonly dish_id: string;
  readonly read: unknown;
  readonly lineHref: string | undefined;
  readonly calls: string[];
}
const whatPanels: WhatPanelRecord[] = [];
vi.mock('../automation/ai-automation-what-it-does.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../automation/ai-automation-what-it-does.js')>();
  return {
    ...actual,
    mountAiAutomationWhatPanel: (options: { dish_id: string; read: unknown; lineHref?: string }) => {
      const calls: string[] = [];
      const record = {
        dish_id: options.dish_id, read: options.read, lineHref: options.lineHref, calls,
        host: { isConnected: false, remove: () => undefined, contains: () => false },
        changed: () => { calls.push('changed'); },
        refresh: () => { calls.push('refresh'); },
        dispose: () => { calls.push('dispose'); },
      };
      whatPanels.push(record);
      return record;
    },
  };
});

/** D-410 slice 7, part 3 — each panel of what an automation has learned the page makes, and what the page asks of it.
 *  Its own behaviour is `automation/__tests__/ai-automation-learned.test.ts`'s. */
interface LearnedPanelRecord {
  readonly automation_id: string | undefined;
  readonly read: unknown;
  readonly end: unknown;
  readonly onEnded: (() => void) | undefined;
  readonly calls: string[];
}
const learnedPanels: LearnedPanelRecord[] = [];
vi.mock('../automation/ai-automation-learned.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../automation/ai-automation-learned.js')>();
  return {
    ...actual,
    mountAiAutomationLearnedPanel: (options: { automation_id?: string; read: unknown; end: unknown; onEnded?: () => void }) => {
      const calls: string[] = [];
      const record = {
        automation_id: options.automation_id, read: options.read, end: options.end, onEnded: options.onEnded, calls,
        host: { isConnected: false, remove: () => undefined, contains: () => false },
        changed: () => { calls.push('changed'); },
        refresh: () => { calls.push('refresh'); },
        hasInFlightWork: () => false,
        dispose: () => { calls.push('dispose'); },
      };
      learnedPanels.push(record);
      return record;
    },
  };
});

/** D-410 slice 9 (ruling 27) — each settings panel the page makes, and what the page asks of it. Its own behaviour is
 *  `automation/__tests__/ai-automation-settings.test.ts`'s. */
interface SettingsPanelRecord {
  readonly dish_id: string;
  readonly called: string;
  readonly settings: unknown;
  readonly readPresets: unknown;
  readonly save: ((change: unknown) => Promise<void>) | undefined;
  readonly calls: Array<string | ['update', unknown]>;
  readonly host: { isConnected: boolean };
  /** Slice 9's other half, its last part — whether the page holds it, as it last said. */
  held: boolean;
  /** D-410 part 5d, step 4c — everything the page handed it. */
  readonly options: Record<string, unknown>;
}
const settingsPanels: SettingsPanelRecord[] = [];
vi.mock('../automation/ai-automation-settings.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../automation/ai-automation-settings.js')>();
  return {
    ...actual,
    mountAiAutomationSettingsPanel: (options: { dish_id: string; called: string; settings: unknown; readPresets?: unknown; save?: (change: unknown) => Promise<void> }) => {
      const calls: Array<string | ['update', unknown]> = [];
      const record = {
        dish_id: options.dish_id, called: options.called, settings: options.settings, readPresets: options.readPresets,
        save: options.save, calls, options: options as unknown as Record<string, unknown>,
        host: { isConnected: false, remove: () => undefined, contains: () => false },
        update: (next: unknown) => { calls.push(['update', next]); },
        changed: () => { calls.push('changed'); },
        refresh: () => { calls.push('refresh'); },
        focusHeading: () => { calls.push('focusHeading'); },
        hasInFlightWork: () => false,
        dispose: () => { calls.push('dispose'); },
        // Slice 9's other half, its last part — whether the page holds it, as it last said.
        held: false,
        hold: (on: boolean) => { record.held = on; },
      };
      settingsPanels.push(record);
      return record;
    },
  };
});

/** What the page hands the shared dish form when it makes a dish (its own Switch on and Add dish). */
const formArgs: Array<Record<string, unknown>> = [];
vi.mock('../recipes/dish-form.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../recipes/dish-form.js')>();
  return {
    ...actual,
    openDishForm: (args: Record<string, unknown>) => {
      formArgs.push(args);
      return { element: {} as HTMLElement, hasInFlightWork: () => false, destroy: () => undefined };
    },
  };
});

// ── Fake DOM (copied, as each route test carries its own) ─────────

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
  // The document's own listeners (a press anywhere, D-410 part 5b): dispatched by hand, like the host's.
  const events = makeFakeEl('#document');
  return {
    styleElements,
    body,
    listeners: events.listeners,
    addEventListener: (type: string, fn: (ev: Event) => void) => events.addEventListener(type, fn),
    removeEventListener: (type: string, fn: (ev: Event) => void) => events.removeEventListener(type, fn),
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
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

// ── The automation ───────────────────────────────────────────────

const DECLARING = {
  recipe_id: 'support-desk', publisher_id: 'recued-core', version: 1,
  recipe_hash: 'h', source: 'pair-sync' as const, installed_at: NOW - 1_000,
  recipe: {
    recipe_id: 'support-desk', version: 1, ttl: 60,
    metadata: { name: 'Support desk', description: 'd', author: 'a', supported_platforms: [], ai_automation: { version: 1 } },
    variables: {}, prefetch_steps: [], steps: [], output: { sidebar: [] },
  },
};
const PLAIN = {
  ...DECLARING,
  recipe_id: 'daily-brief',
  recipe: { ...DECLARING.recipe, recipe_id: 'daily-brief', metadata: { ...DECLARING.recipe.metadata, name: 'Daily brief', ai_automation: undefined } },
};

const SETTINGS = {
  switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', important: ['@vip.example'],
} as DishAiAutomation;

const dish = (over: Partial<Dish> = {}): Dish => ({
  dish_id: 'dsh_desk', recipe_id: 'support-desk', publisher_id: 'recued-core', name: '', is_default: true,
  config_overlay: {}, enabled: true, created_at: NOW - 10_000, ai_automation: SETTINGS, ...over,
});

const trigger = (over: Partial<EventTrigger> = {}): EventTrigger => ({
  trigger_id: 'trg_desk', recipe_id: 'support-desk', publisher_id: 'recued-core', pattern: 'data.mail.**', enabled: true,
  origin: 'user', created_at: NOW - 10_000, last_fired_at: null, last_error: null, dish_id: 'dsh_desk', ...over,
} as EventTrigger);

const MODELS: AiAutomationModelChoice[] = [
  { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
  { id: 'free_pool', label: 'Free pool', goesTo: "Customers' emails go to whichever free provider in your pool answers." },
];

const preapproval = (over: Partial<TriggerPreapprovalView> = {}): TriggerPreapprovalView => ({
  id: 'tpa_1', trigger: { kind: 'event_trigger', trigger_id: 'trg_desk' }, recipe_id: 'support-desk', recipe_sha256: 'h',
  writes: ['*'], max_per_run: 1, uses: 2, created_at: 1, state: 'live', recipe_name: 'Support desk',
  write_labels: ['Add a task'], ai_steps: [], description: 'Adds a task without asking, once a run.', ...over,
} as TriggerPreapprovalView);

let updates: Array<Record<string, unknown>>;
let listed: Dish[];

const mount = (over: Partial<BootstrapAutomationRouteOptions> = {}) => {
  const doc = makeFakeDocument();
  const root = makeFakeEl('div');
  const models = vi.fn(async () => MODELS);
  const choices = vi.fn(async (_args: unknown) => ({
    recipes: [{ recipe_id: 'support-desk', recipe_name: 'Support desk', ai_steps: [], writes: [], preapprovals: [preapproval()] }],
  }));
  const route = bootstrapAutomationRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    schedulesListCaller: async () => ({ schedules: [] }),
    triggersListCaller: async () => ({ triggers: [trigger()] }),
    autoRunListCaller: async () => ({ entries: [] }),
    watchListCaller: async () => ({ watches: [] }),
    dishesListCaller: async () => ({ dishes: listed }),
    dishesUpdateCaller: async (args) => {
      updates.push(args as Record<string, unknown>);
      return { dish: listed[0]! };
    },
    recipeEntriesCaller: async () => ({ recipes: [DECLARING, PLAIN] } as never),
    aiAutomationModels: models,
    preapprovalChoicesCaller: choices as never,
    now: () => NOW,
    initialSection: 'all',
    ...over,
  });
  const host = root.children[0]!;
  const click = (action: string, ruleId: string): void => {
    const target = {
      closest: (selector: string) => selector.includes('data-recued-automation-action')
        ? { getAttribute: (name: string) => name === 'data-recued-automation-action' ? action : name === 'data-rule-id' ? ruleId : null }
        : null,
    };
    for (const fn of host.listeners.get('click') ?? []) fn({ target } as unknown as Event);
  };
  const choose = (dish_id: string, value: string): void => {
    const target = {
      value,
      hasAttribute: (name: string) => name === 'data-recued-ai-automation-model',
      getAttribute: (name: string) => (name === 'data-recued-ai-automation-model' ? dish_id : null),
    };
    for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
  };
  return { host, root, route, models, choices, click, choose, doc: doc as ReturnType<typeof makeFakeDocument> & { activeElement?: unknown } };
};

/** D-410 slice 9's other half, its last part (ruling 27) — the page on a dish's own page, where what it answers is,
 *  after its settings. */
const onItsPage = (over: Partial<BootstrapAutomationRouteOptions> = {}) =>
  mount({ initialSection: 'dishes', initialDetailId: 'dsh_desk', ...over });

beforeEach(() => {
  updates = [];
  listed = [dish()];
  formArgs.length = 0;
  logPanels.length = 0;
  whatPanels.length = 0;
  learnedPanels.length = 0;
  settingsPanels.length = 0;
});

describe('D-410 slice 4a — an AI automation on its dish\'s line', () => {
  it('shows the block under a dish whose recipe declares support, and reads where its AI may run once', async () => {
    listed = [dish(), dish({ dish_id: 'dsh_brief', recipe_id: 'daily-brief', ai_automation: undefined })];
    const rig = mount();
    await settle();
    const html = rig.host.innerHTML;
    expect(html).toContain('data-recued-ai-automation="dsh_desk"');
    expect(html).toContain('In rehearsal');
    expect(html).toContain('<option value="slot_1" selected>Your key: Fast · anthropic</option>');
    // A recipe that declares nothing has no block.
    expect(html).not.toContain('data-recued-ai-automation="dsh_brief"');
    expect(rig.models).toHaveBeenCalledTimes(1);
  });

  it('a dish with no model chosen, or one no longer set up, needs the owner, and the one list counts it so', async () => {
    listed = [dish({ ai_automation: { switched_over: true, grid: { preset: 'balanced' } } })];
    const rig = mount();
    await settle();
    expect(rig.host.innerHTML).toContain('Until you do, no email is handed to it.');
    expect(rig.host.innerHTML).toMatch(/automation-dish-status--needs-you/u);
    listed = [dish({ ai_automation: { ...SETTINGS, model_source_id: 'slot_2' } })];
    const gone = mount();
    await settle();
    expect(gone.host.innerHTML).toContain('which is not set up now');
    expect(gone.host.innerHTML).toMatch(/automation-dish-status--needs-you/u);
    // Running on a model that is set up, or switched back, it needs nothing.
    listed = [dish(), dish({ dish_id: 'dsh_back', is_default: false, ai_automation: { ...SETTINGS, switched_over: false } })];
    const fine = mount();
    await settle();
    expect(fine.host.innerHTML).not.toMatch(/automation-dish-status--needs-you/u);
  });

  it('choosing where its AI runs sends the whole setting with the model moved', async () => {
    const rig = mount();
    await settle();
    rig.choose('dsh_desk', 'free_pool');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, model_source_id: 'free_pool' } }]);
    // The model it already runs on, or anything that is no model, sends nothing.
    rig.choose('dsh_desk', 'slot_1');
    rig.choose('dsh_desk', 'local_ai');
    rig.choose('dsh_desk', '');
    await settle();
    expect(updates).toHaveLength(1);
  });

  it('a dish on today\'s rules takes no model from the list: only switching over moves it', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } })];
    const rig = mount();
    await settle();
    rig.choose('dsh_desk', 'free_pool');
    await settle();
    expect(updates).toEqual([]);
  });

  it('pauses and resumes its AI', async () => {
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.pause, 'dsh_desk');
    await settle();
    listed = [dish({ ai_automation: { ...SETTINGS, paused: true } })];
    rig.click(AI_AUTOMATION_ACTIONS.resume, 'dsh_desk');
    await settle();
    expect(updates).toEqual([
      { dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, paused: true } },
      { dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, paused: false } },
    ]);
  });

  it('switching back reads what its pre-approvals reopen first, then sends switched back with its settings kept', async () => {
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchBack, 'dsh_desk');
    // Nothing is sent while the warning still reads.
    rig.click(AI_AUTOMATION_ACTIONS.switchBackConfirm, 'dsh_desk');
    await settle();
    expect(rig.choices).toHaveBeenCalledWith({ trigger: { kind: 'event_trigger', trigger_id: 'trg_desk' } });
    expect(rig.host.innerHTML).toContain('Its pre-approvals decide again, outside any grid:');
    expect(rig.host.innerHTML).toContain('Adds a task without asking, once a run.');
    expect(updates).toEqual([]);
    rig.click(AI_AUTOMATION_ACTIONS.switchBackConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, switched_over: false } }]);
  });

  it('a warning whose read fails says so, and still lets the owner switch back', async () => {
    const rig = mount({ preapprovalChoicesCaller: async () => { throw new Error('offline'); } });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchBack, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('Recued could not read its pre-approvals');
    rig.click(AI_AUTOMATION_ACTIONS.switchBackConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, switched_over: false } }]);
  });

  it('Cancel closes the warning and sends nothing; a late read for it is dropped', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const rig = mount({
      preapprovalChoicesCaller: (() => new Promise((resolve) => { answer = resolve; })) as never,
    });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchBack, 'dsh_desk');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.cancel, 'dsh_desk');
    answer({ recipes: [] });
    await settle();
    expect(rig.host.innerHTML).not.toContain("Switch back to today's rules?");
    expect(updates).toEqual([]);
  });

  it('switching over asks where its AI runs, and sends switched over on the model chosen', async () => {
    listed = [dish({ ai_automation: undefined })];
    const rig = mount();
    await settle();
    expect(rig.host.innerHTML).toContain('On today&#39;s rules');
    rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_desk');
    await settle();
    // Not yet chosen: nothing is sent.
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([]);
    rig.choose('dsh_desk', 'free_pool');
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([{
      dish_id: 'dsh_desk', ai_automation: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' },
    }]);
  });

  it('switching over again keeps the settings it was switched back with', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } })];
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_desk');
    await settle();
    // Its model is where the list starts.
    expect(rig.host.innerHTML).toContain('<option value="slot_1" selected>');
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: SETTINGS }]);
  });

  it('a model it was switched back with that is no longer set up is not where switching over starts', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false, model_source_id: 'slot_2' } })];
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('<option value="" selected>Choose…</option>');
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([]);
  });

  it('a page that cannot write dishes, or cannot read the models, shows where it stands and sends nothing', async () => {
    const readOnly = mount({ dishesUpdateCaller: undefined as never });
    await settle();
    expect(readOnly.host.innerHTML).not.toContain(`data-recued-automation-action="${AI_AUTOMATION_ACTIONS.pause}"`);
    readOnly.click(AI_AUTOMATION_ACTIONS.pause, 'dsh_desk');
    await settle();
    expect(updates).toEqual([]);
    const failing = vi.fn(async (): Promise<AiAutomationModelChoice[]> => { throw new Error('offline'); });
    const unread = mount({ aiAutomationModels: failing });
    await settle();
    expect(unread.host.innerHTML).toContain('Recued could not read where its AI can run.');
    // Read once for the page's read: drawing the answer never reads again, which would loop while it fails.
    expect(failing).toHaveBeenCalledTimes(1);
    // The page's next read tries again.
    failing.mockImplementationOnce(async () => MODELS);
    await unread.route.refresh();
    await settle();
    expect(failing).toHaveBeenCalledTimes(2);
    expect(unread.host.innerHTML).toContain('<option value="slot_1" selected>Your key: Fast · anthropic</option>');
  });

  it('the page\'s own Switch on hands the form where its AI may run, read as it opens; a recipe that declares none, nothing', async () => {
    listed = [];
    const rig = mount({ dishesCreateCaller: (async () => ({ dish: dish() })) as never });
    await settle();
    // No dish drew a block, so nothing was read yet.
    expect(rig.models).not.toHaveBeenCalled();
    rig.click('switch-on:recipe', 'support-desk');
    await settle();
    expect(rig.models).toHaveBeenCalledTimes(1);
    expect(formArgs).toHaveLength(1);
    expect(formArgs[0]).toMatchObject({ aiModels: MODELS });

    const plain = mount({ dishesCreateCaller: (async () => ({ dish: dish() })) as never });
    await settle();
    plain.click('switch-on:recipe', 'daily-brief');
    await settle();
    expect(plain.models).not.toHaveBeenCalled();
    expect(formArgs).toHaveLength(2);
    expect(formArgs[1]).not.toHaveProperty('aiModels');
  });
});

it.each(['comments', 'discord'] as const)('%s requires a model and never offers Auto for public replies', async works => {
  const recipe_id = works === 'discord' ? 'answer-messages-discord' : 'answer-comments-youtube';
  const channel_id = '1397654321012345678';
  const config_overlay = works === 'discord' ? { channel_id } : {};
  const entry = { ...DECLARING, recipe_id, recipe: { ...DECLARING.recipe, recipe_id,
    metadata: { ...DECLARING.recipe.metadata, name: 'Answer comments', ai_automation: { version: 2, works } } } };
  listed = [dish({ recipe_id, config_overlay, ai_automation: undefined })];
  const rig = mount({
    recipeEntriesCaller: async () => ({ recipes: [entry] } as never), triggersListCaller: async () => ({ triggers: [] }),
    aiAutomationLogCaller: async () => ({ entries: [] }),
    dishesUpdateCaller: async (args) => {
      updates.push(args as Record<string, unknown>);
      listed = [dish({ recipe_id, config_overlay, ai_automation: args.ai_automation as unknown as DishAiAutomation })];
      return { dish: listed[0]! };
    },
  });
  await settle();
  rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_desk');
  await settle();
  expect(rig.host.innerHTML).toContain(works === 'discord' ? channel_id : 'YouTube channel');
  rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
  expect(updates).toEqual([]);
  rig.choose('dsh_desk', 'free_pool');
  rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_desk');
  await settle();
  expect(updates).toEqual([{
    dish_id: 'dsh_desk', ai_automation: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool',
      ...(works === 'discord' ? { discord_channel_id: channel_id } : {}) },
  }]);
  expect(rig.host.innerHTML).toContain('Asks every time');
  expect(rig.host.innerHTML).toContain('Its cases');
  expect(rig.host.innerHTML).not.toContain('Switch Auto on');
  expect(rig.host.innerHTML).not.toContain('What it answers');
  rig.click('detail:dish', 'dsh_desk');
  await settle();
  expect(logPanels[0]?.dish_id).toBe('dsh_desk');
  expect(logPanels[0]?.review).toBeUndefined();
});

/** D-410 slice 12d — a recipe that declares it works a store's orders, and a dish of it. */
const STORE = {
  ...DECLARING, recipe_id: 'follow-orders-shopify',
  recipe: { ...DECLARING.recipe, recipe_id: 'follow-orders-shopify',
    metadata: { ...DECLARING.recipe.metadata, name: 'Follow Shopify orders', ai_automation: { version: 2, works: 'store_orders' } } },
};
const shopDish = (over: Partial<Dish> = {}): Dish =>
  dish({ dish_id: 'dsh_shop', recipe_id: 'follow-orders-shopify', ai_automation: undefined, ...over });

describe('D-410 slice 12d — a store-orders automation on the Automation page (ruling 31)', () => {
  it('shows its block, reads no model, and switches over with none to choose', async () => {
    listed = [shopDish()];
    const rig = mount({ recipeEntriesCaller: async () => ({ recipes: [STORE] } as never), triggersListCaller: async () => ({ triggers: [] }) });
    await settle();
    expect(rig.host.innerHTML).toContain('data-recued-ai-automation="dsh_shop"');
    expect(rig.host.innerHTML).toContain('On today&#39;s rules: run it to see your store&#39;s orders paid and not yet sent.');
    expect(rig.models).not.toHaveBeenCalled();
    rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_shop');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_shop');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_shop', ai_automation: { switched_over: true, grid: { preset: 'balanced' } } }]);
  });

  it('its kept settings naming its store say what it works while its recipe is still read', async () => {
    listed = [shopDish({ ai_automation: { switched_over: true, grid: { preset: 'balanced' }, store_orders: { send_within_days: 2 } } as DishAiAutomation })];
    const rig = mount({ recipeEntriesCaller: () => new Promise<never>(() => undefined), triggersListCaller: async () => ({ triggers: [] }) });
    await settle();
    expect(rig.host.innerHTML).toContain('>Following</span>');
    expect(rig.models).not.toHaveBeenCalled();
  });

  it('step B — its own setting, saved from its settings, is sent to the dish with what the dish keeps', async () => {
    listed = [shopDish({ ai_automation: { switched_over: true, grid: { preset: 'balanced' }, paused: false } as DishAiAutomation })];
    mount({
      initialSection: 'dishes', initialDetailId: 'dsh_shop',
      recipeEntriesCaller: async () => ({ recipes: [STORE] } as never), triggersListCaller: async () => ({ triggers: [] }),
    });
    await settle();
    await settingsPanels[0]!.save!({ kind: 'store-orders', send_within_days: 2, important_over: { currency: 'GBP', amount: '250.00' } });
    expect(updates).toEqual([{ dish_id: 'dsh_shop', ai_automation: {
      switched_over: true, grid: { preset: 'balanced' }, paused: false,
      store_orders: { send_within_days: 2, important_over: { currency: 'GBP', amount: '250.00' } },
    } }]);
  });

  it('on its own page: its settings, with no grid to read; its What it does, as its server says it; no learned rules', async () => {
    listed = [shopDish({ ai_automation: { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation })];
    const what = vi.fn(async () => ({ automation_id: 'dsh_shop', name: 'Follow Shopify orders', sections: [] }));
    mount({
      initialSection: 'dishes', initialDetailId: 'dsh_shop',
      recipeEntriesCaller: async () => ({ recipes: [STORE] } as never), triggersListCaller: async () => ({ triggers: [] }),
      aiAutomationWhatItDoesCaller: what as never, aiAutomationRehearsalPresetsCaller: vi.fn() as never,
      aiAutomationKnowledgeReadCaller: vi.fn() as never, aiAutomationLearnedCallers: { list: vi.fn(), end: vi.fn() } as never,
      aiAutomationLogCaller: vi.fn() as never,
    });
    await settle();
    expect(settingsPanels.map((panel) => [panel.dish_id, panel.options.works, panel.readPresets, panel.options.readKnowledge]))
      .toEqual([['dsh_shop', 'store_orders', undefined, undefined]]);
    // Step C — its What it does, whose sections its server makes as a store-orders automation's.
    expect(whatPanels.map((panel) => [panel.dish_id, panel.read])).toEqual([['dsh_shop', what]]);
    expect(learnedPanels).toEqual([]);
    // Its drive — and no log: it decides nothing in its cases.
    expect(logPanels).toEqual([]);
  });
});

describe('D-410 part 5a — what an AI automation answers, and what a lead needs, on its own page (§7.3, §7.4; ruling 27)', () => {
  /** A change on one of the block's controls, as a real select or box sends it. */
  const change = (host: FakeEl, attr: string, dish_id: string, value: string, checked?: boolean): void => {
    const target = {
      value, ...(checked !== undefined ? { checked } : {}),
      hasAttribute: (name: string) => name === attr,
      getAttribute: (name: string) => (name === attr ? dish_id : null),
    };
    for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
  };
  const on = (extra: Record<string, unknown>): Dish => dish({ ai_automation: { ...SETTINGS, ...extra } as DishAiAutomation });

  it('choosing what it answers sends the whole setting with the pick moved; Support takes the setting away', async () => {
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'per_case');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, playbook: 'per_case' } }]);

    updates = [];
    listed = [on({ playbook: 'per_case', sales: { required: ['budget'] } })];
    const back = onItsPage();
    await settle();
    change(back.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'support');
    await settle();
    // What a lead needs stays, for a later pick that lets a case be sales again.
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, sales: { required: ['budget'] } } }]);
  });

  it('D-410 slice 12a, part 4 — its follow-ups on send the whole setting; off takes them away; as they are, nothing', async () => {
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_FOLLOWS_UP_ATTR, 'dsh_desk', 'on', true);
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, follows_up: true } }]);

    updates = [];
    listed = [on({ follows_up: true })];
    const back = onItsPage();
    await settle();
    change(back.host, AI_AUTOMATION_FOLLOWS_UP_ATTR, 'dsh_desk', 'on', true);
    change(back.host, AI_AUTOMATION_FOLLOWS_UP_ATTR, 'dsh_desk', 'on', false);
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS } }]);

    // A dish on today's rules sends nothing.
    updates = [];
    listed = [on({ switched_over: false })];
    const old = onItsPage();
    await settle();
    change(old.host, AI_AUTOMATION_FOLLOWS_UP_ATTR, 'dsh_desk', 'on', true);
    await settle();
    expect(updates).toEqual([]);
  });

  it('D-410 slice 12c, its fourth part — its errands on send the whole setting; off takes them away; as they are, nothing', async () => {
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_HANDLES_ERRANDS_ATTR, 'dsh_desk', 'on', true);
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, handles_errands: true } }]);

    updates = [];
    listed = [on({ handles_errands: true })];
    const back = onItsPage();
    await settle();
    change(back.host, AI_AUTOMATION_HANDLES_ERRANDS_ATTR, 'dsh_desk', 'on', true);
    change(back.host, AI_AUTOMATION_HANDLES_ERRANDS_ATTR, 'dsh_desk', 'on', false);
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS } }]);

    // A dish on today's rules sends nothing.
    updates = [];
    listed = [on({ switched_over: false })];
    const old = onItsPage();
    await settle();
    change(old.host, AI_AUTOMATION_HANDLES_ERRANDS_ATTR, 'dsh_desk', 'on', true);
    await settle();
    expect(updates).toEqual([]);
  });

  it('D-410 slice 12b, its fourth part — its invoice reminders: their mailboxes read once for each read of its page, only '
    + 'there; On from one sends the whole setting, Off takes it away; as they are, nothing', async () => {
    const READ: AiAutomationReminderMailboxes = { mailboxes: [{ slug: 'gmail', address: 'shop@example.com' },
      { slug: 'smtp', address: 'out@example.com', held: 'cannot_send' }] };
    const mailboxes = vi.fn(async (_request: { automation_id: string }) => READ);
    // The list of dishes draws its line, which shows none of it: nothing is read for it.
    mount({ aiAutomationReminderMailboxesCaller: mailboxes });
    await settle();
    expect(mailboxes).not.toHaveBeenCalled();
    const rig = onItsPage({ aiAutomationReminderMailboxesCaller: mailboxes });
    await settle();
    expect(mailboxes.mock.calls).toEqual([[{ automation_id: 'dsh_desk' }]]);
    expect(rig.host.innerHTML).toContain('<option value="gmail">On, from shop@example.com</option>');
    expect(rig.host.innerHTML).toContain('<option value="smtp" disabled>On, from out@example.com (cannot send)</option>');
    change(rig.host, AI_AUTOMATION_REMINDS_INVOICES_ATTR, 'dsh_desk', 'gmail');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, reminds_invoices: { from: 'gmail' } } }]);
    // The page read again after the write, and so its mailboxes, once: what holds the one chosen may have changed.
    expect(mailboxes).toHaveBeenCalledTimes(2);

    updates = [];
    listed = [on({ reminds_invoices: { from: 'gmail' } })];
    const back = onItsPage({ aiAutomationReminderMailboxesCaller: mailboxes });
    await settle();
    expect(back.host.innerHTML).toContain('<option value="gmail" selected>On, from shop@example.com</option>');
    change(back.host, AI_AUTOMATION_REMINDS_INVOICES_ATTR, 'dsh_desk', 'gmail');
    change(back.host, AI_AUTOMATION_REMINDS_INVOICES_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS } }]);

    // A dish on today's rules sends nothing.
    updates = [];
    listed = [on({ switched_over: false })];
    const old = onItsPage({ aiAutomationReminderMailboxesCaller: mailboxes });
    await settle();
    change(old.host, AI_AUTOMATION_REMINDS_INVOICES_ATTR, 'dsh_desk', 'gmail');
    await settle();
    expect(updates).toEqual([]);
  });

  it('D-410 slice 12b, its fourth part — another automation that reminds is named; a read that fails says so, and is tried '
    + 'again with the page\'s next read', async () => {
    listed = [on({ reminds_invoices: { from: 'gmail' } }), dish({ dish_id: 'dsh_front', name: 'Front desk', is_default: false })];
    const read = vi.fn(async (): Promise<AiAutomationReminderMailboxes> =>
      ({ mailboxes: [{ slug: 'gmail', address: 'shop@example.com' }], reminded_by: 'dsh_front' }));
    const rig = onItsPage({ aiAutomationReminderMailboxesCaller: read });
    await settle();
    expect(rig.host.innerHTML).toContain(e(AI_AUTOMATION_GETTING_PAID_WORDS.reminded_by('Front desk')));

    listed = [dish()];
    const failing = vi.fn(async (): Promise<AiAutomationReminderMailboxes> => { throw new Error('offline'); });
    const unread = onItsPage({ aiAutomationReminderMailboxesCaller: failing });
    await settle();
    expect(unread.host.innerHTML).toContain(e(AI_AUTOMATION_GETTING_PAID_WORDS.unreadable));
    // Read once for the page's read: drawing the answer never reads again, which would loop while it fails.
    expect(failing).toHaveBeenCalledTimes(1);
    failing.mockImplementationOnce(async () => ({ mailboxes: [{ slug: 'gmail', address: 'shop@example.com' }] }));
    await unread.route.refresh();
    await settle();
    expect(failing).toHaveBeenCalledTimes(2);
    expect(unread.host.innerHTML).not.toContain(e(AI_AUTOMATION_GETTING_PAID_WORDS.unreadable));
    expect(unread.host.innerHTML).toContain('<option value="gmail">On, from shop@example.com</option>');
  });

  it('the pick it has, anything that is no pick, or a dish on today\'s rules sends nothing', async () => {
    listed = [on({ playbook: 'sales' })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'sales');
    change(rig.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'triage');
    change(rig.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_missing', 'per_case');
    await settle();
    listed = [on({ switched_over: false })];
    const today = onItsPage();
    await settle();
    change(today.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'sales');
    change(today.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'budget', true);
    await settle();
    expect(updates).toEqual([]);
  });

  it('a box sends the readings ticked after it, in the lead\'s order; back to the recommended takes the setting away', async () => {
    listed = [on({ playbook: 'sales' })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'budget', true);
    await settle();
    expect(updates).toEqual([
      { dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, playbook: 'sales', sales: { required: ['need', 'scope', 'budget'] } } },
    ]);

    updates = [];
    listed = [on({ playbook: 'sales', sales: { required: ['need', 'scope', 'budget'] } })];
    const back = onItsPage();
    await settle();
    change(back.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'budget', false);
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...SETTINGS, playbook: 'sales' } }]);
  });

  it('the last box ticked, a box already as it is, or no reading of a lead\'s sends nothing', async () => {
    listed = [on({ playbook: 'per_case', sales: { required: ['scope'] } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'scope', false);
    change(rig.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'scope', true);
    change(rig.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'need', false);
    change(rig.host, AI_AUTOMATION_LEAD_NEED_ATTR, 'dsh_desk', 'off_terms', true);
    await settle();
    expect(updates).toEqual([]);
  });
});

describe('D-410 part 5b, step 4 — where an AI automation\'s leads go, and its discount limit, on its own page (§7.3; §12 5b; ruling 27)', () => {
  const CLOSE = 'recued-core/close.lead.create';
  const ZOHO = 'recued-core/zoho-crm-sales.lead.create';
  /** A change on one of the block's controls, as a real list, radio or box sends it. */
  const change = (host: FakeEl, attr: string, dish_id: string, value: string, checked?: boolean): void => {
    const target = {
      value, ...(checked !== undefined ? { checked } : {}),
      hasAttribute: (name: string) => name === attr,
      getAttribute: (name: string) => (name === attr ? dish_id : null),
    };
    for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
  };
  const sales = { ...SETTINGS, playbook: 'sales' } as DishAiAutomation;
  const on = (extra: Record<string, unknown>): Dish => dish({ ai_automation: { ...sales, ...extra } as DishAiAutomation });
  /** A dish's discount limit box: `value` typed into it, drawn with `drawn`. */
  const box = (dish_id: string, value: string, drawn: string) => ({
    value, defaultValue: drawn,
    hasAttribute: (name: string) => name === AI_AUTOMATION_DISCOUNT_LIMIT_ATTR,
    getAttribute: (name: string) => (name === AI_AUTOMATION_DISCOUNT_LIMIT_ATTR ? dish_id : null),
  });
  const press = (host: FakeEl, key: string, target: object, isComposing = false): void => {
    for (const fn of host.listeners.get('keydown') ?? []) fn({ type: 'keydown', key, isComposing, target } as unknown as Event);
  };
  const leave = (host: FakeEl, target: object): void => {
    for (const fn of host.listeners.get('focusout') ?? []) fn({ type: 'focusout', target } as unknown as Event);
  };
  /** A server that keeps what it is sent, so the page reads it back. */
  const keeping: Partial<BootstrapAutomationRouteOptions> = {
    dishesUpdateCaller: async (args) => {
      updates.push(args as Record<string, unknown>);
      listed = [dish({ ai_automation: args.ai_automation as unknown as DishAiAutomation })];
      return { dish: listed[0]! };
    },
  };

  it('a task in Recued is sent at once, taking the CRM away; the place it has, or one that is no place, sends nothing', async () => {
    listed = [on({ sales: { required: ['budget'], crm: { create: CLOSE, emails_new_leads: true } } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', CLOSE);
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', 'recued-core/newcrm.lead.create');
    await settle();
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { required: ['budget'] } } }]);
    // A task, picked when it is where its leads go, sends nothing.
    updates = [];
    listed = [on({})];
    const task = onItsPage();
    await settle();
    change(task.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates).toEqual([]);
  });

  it('a CRM picked asks first: nothing is sent until the owner answers and saves, and its answer goes with it', async () => {
    listed = [on({ sales: { discount_limit: 10 } })];
    const rig = onItsPage(keeping);
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', ZOHO);
    await settle();
    expect(rig.host.innerHTML).toContain('<option value="recued-core/zoho-crm-sales.lead.create" selected>');
    expect(rig.host.innerHTML).toContain('<legend>Does Zoho CRM email new leads?</legend>');
    // Its Save waits for an answer; the answer to a pick is kept, not sent.
    rig.click(AI_AUTOMATION_ACTIONS.leadCrmConfirm, 'dsh_desk');
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'yes', true);
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'no', true);
    await settle();
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).toContain(`${AI_AUTOMATION_LEAD_EMAILS_ATTR}="dsh_desk" value="no" checked>`);
    rig.click(AI_AUTOMATION_ACTIONS.leadCrmConfirm, 'dsh_desk');
    await settle();
    const crm = { create: ZOHO, emails_new_leads: false };
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { discount_limit: 10, crm } } }]);
    // Read back saved, the pick goes: the CRM it keeps, its answer, and no Save.
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
    expect(rig.host.innerHTML).toContain('<option value="recued-core/zoho-crm-sales.lead.create" selected>');
    expect(rig.host.innerHTML).toContain(`${AI_AUTOMATION_LEAD_EMAILS_ATTR}="dsh_desk" value="no" checked>`);
  });

  it('Cancel, or the place it has picked again, drops the pick and sends nothing; a Save that fails keeps it', async () => {
    listed = [on({ sales: { crm: { create: CLOSE, emails_new_leads: true } } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', ZOHO);
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'yes', true);
    rig.click(AI_AUTOMATION_ACTIONS.leadCrmCancel, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).not.toContain('Does Zoho CRM');
    expect(rig.host.innerHTML).toContain('<option value="recued-core/close.lead.create" selected>');
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', ZOHO);
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', CLOSE);
    await settle();
    expect(rig.host.innerHTML).not.toContain('Does Zoho CRM');
    // Not a pick of Close either, to answer again: the one it keeps, with no Save.
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
    // With nothing picked, Save sends nothing.
    rig.click(AI_AUTOMATION_ACTIONS.leadCrmConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([]);

    const failing = onItsPage({
      dishesUpdateCaller: async (args) => { updates.push(args as Record<string, unknown>); throw new Error('The server is offline'); },
    });
    await settle();
    change(failing.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', ZOHO);
    change(failing.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'yes', true);
    failing.click(AI_AUTOMATION_ACTIONS.leadCrmConfirm, 'dsh_desk');
    await settle();
    expect(updates).toHaveLength(1);
    // Kept, answered, to save again or cancel.
    expect(failing.host.innerHTML).toContain('<legend>Does Zoho CRM email new leads?</legend>');
    expect(failing.host.innerHTML).toContain(`${AI_AUTOMATION_LEAD_EMAILS_ATTR}="dsh_desk" value="yes" checked>`);
    expect(failing.host.innerHTML).toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
  });

  it('the answer for a CRM it keeps is sent as it is made; the one it has, or what is no answer, sends nothing', async () => {
    listed = [on({ sales: { crm: { create: CLOSE, emails_new_leads: true }, discount_limit: 10 } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'yes', true);
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'maybe', true);
    // A radio let go says nothing: the one ticked does.
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'no', false);
    await settle();
    expect(updates).toEqual([]);
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'no', true);
    await settle();
    expect(updates).toEqual([{
      dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { crm: { create: CLOSE, emails_new_leads: false }, discount_limit: 10 } },
    }]);
    // With no CRM kept, and none picked, an answer has nothing to go with.
    updates = [];
    listed = [on({})];
    const task = onItsPage();
    await settle();
    change(task.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'yes', true);
    await settle();
    expect(updates).toEqual([]);
  });

  it('a discount limit is sent on Enter, or as the owner leaves its box; blank takes it away; one that is not a limit stays, saying so, and sends nothing', async () => {
    listed = [on({ sales: { required: ['budget'], discount_limit: 10 } })];
    const rig = onItsPage();
    await settle();
    press(rig.host, 'Enter', box('dsh_desk', '150', '10'));
    await settle();
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).toContain('value="150"');
    expect(rig.host.innerHTML).toContain(AI_AUTOMATION_DISCOUNT_LIMIT_INVALID);
    // The limit it has, typed again, takes the error away and sends nothing.
    leave(rig.host, box('dsh_desk', '10 %', '150'));
    await settle();
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_DISCOUNT_LIMIT_INVALID);
    expect(rig.host.innerHTML).toContain('value="10"');
    leave(rig.host, box('dsh_desk', '12,5', '10'));
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { required: ['budget'], discount_limit: 12.5 } } }]);
    updates = [];
    press(rig.host, 'Enter', box('dsh_desk', '  ', '10'));
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { required: ['budget'] } } }]);
  });

  it('its box sends nothing on its change, which a browser dispatches as the page draws over it, nor on another key, on Enter mid-composition, left as drawn, or left while it keeps the focus (the window lost it)', async () => {
    listed = [on({ sales: { required: ['budget'], discount_limit: 10 } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_DISCOUNT_LIMIT_ATTR, 'dsh_desk', '12');
    press(rig.host, 'Tab', box('dsh_desk', '12', '10'));
    press(rig.host, 'Enter', box('dsh_desk', '12', '10'), true);
    // Left as drawn (12 here, other than the dish's 10), it is the page's text, not the owner's.
    leave(rig.host, box('dsh_desk', '12', '12'));
    await settle();
    expect(updates).toEqual([]);
    rig.doc.activeElement = box('dsh_desk', '12', '10');
    leave(rig.host, box('dsh_desk', '12', '10'));
    await settle();
    expect(updates).toEqual([]);
    // The same text, the owner gone from its box, is sent once: each above was held back by what it was.
    rig.doc.activeElement = rig.doc.body;
    leave(rig.host, box('dsh_desk', '12', '10'));
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { required: ['budget'], discount_limit: 12 } } }]);
  });

  it('while its own dish is written, Enter in its box sends nothing, and the limit it is left with goes once the write is done, each dish its own; another dish being written holds neither', async () => {
    const other = dish({
      dish_id: 'dsh_other', name: 'Other desk', is_default: false,
      ai_automation: { ...sales, sales: { required: ['budget'], discount_limit: 5 } } as DishAiAutomation,
    });
    listed = [on({ sales: { required: ['budget'], discount_limit: 10 } }), other];
    const held = new Map<string, Array<() => void>>();
    const release = (dish_id: string): void => { for (const go of held.get(dish_id)?.splice(0) ?? []) go(); };
    // A page shows one dish's own: the owner moves between the two while both are written (ruling 27).
    const rig = onItsPage({
      initialDetailId: 'dsh_other',
      dishesUpdateCaller: async (args) => {
        const { dish_id } = args as { dish_id: string };
        updates.push(args as Record<string, unknown>);
        await new Promise<void>((resolve) => { held.set(dish_id, [...(held.get(dish_id) ?? []), resolve]); });
        return { dish: listed.find((row) => row.dish_id === dish_id)! };
      },
    });
    await settle();
    expect(rig.host.innerHTML).toContain(`${AI_AUTOMATION_DISCOUNT_LIMIT_ATTR}="dsh_other"`);
    const sent = () => updates.map((update) => [update.dish_id, (update.ai_automation as DishAiAutomation).sales?.discount_limit]);
    press(rig.host, 'Enter', box('dsh_other', '7', '5'));
    await settle();
    press(rig.host, 'Enter', box('dsh_other', '8', '5'));
    leave(rig.host, box('dsh_other', '9', '5'));
    // The other dish's box, left, then Enter in it, while this one is written: each is sent at once.
    leave(rig.host, box('dsh_desk', '12', '10'));
    await settle();
    expect(sent()).toEqual([['dsh_other', 7], ['dsh_desk', 12]]);
    // This dish's box left too while it is written: each dish keeps the limit its box was left with.
    leave(rig.host, box('dsh_desk', '13', '10'));
    await settle();
    expect(sent()).toEqual([['dsh_other', 7], ['dsh_desk', 12]]);
    release('dsh_desk');
    await settle();
    expect(sent()).toEqual([['dsh_other', 7], ['dsh_desk', 12], ['dsh_desk', 13]]);
    // That written too, Enter in its box sends at once, the other dish still being written.
    release('dsh_desk');
    await settle();
    press(rig.host, 'Enter', box('dsh_desk', '14', '10'));
    await settle();
    expect(sent()).toEqual([['dsh_other', 7], ['dsh_desk', 12], ['dsh_desk', 13], ['dsh_desk', 14]]);
    // Written, the dish takes the limit its box was left with.
    release('dsh_other');
    await settle();
    expect(sent()).toEqual([['dsh_other', 7], ['dsh_desk', 12], ['dsh_desk', 13], ['dsh_desk', 14], ['dsh_other', 9]]);
    release('dsh_other');
    release('dsh_desk');
    await settle();
    expect(sent()).toHaveLength(5);
  });

  it('left by a press, the limit goes once the press is over, after the click it ends in (the page drawn again under the pointer would lose it); a press cancelled, or one that opens a context menu, sends it too', async () => {
    listed = [on({ sales: { required: ['budget'], discount_limit: 10 } })];
    const rig = onItsPage(keeping);
    await settle();
    const pointer = (type: string): void => {
      for (const fn of rig.doc.listeners.get(type) ?? []) fn({ type } as unknown as Event);
    };
    pointer('pointerdown');
    leave(rig.host, box('dsh_desk', '12', '10'));
    await settle();
    expect(updates).toEqual([]);
    pointer('pointerup');
    // The click the press ends in, on Pause: it is written first, the limit once it is done, on top of it.
    rig.click(AI_AUTOMATION_ACTIONS.pause, 'dsh_desk');
    await settle();
    expect(updates).toEqual([
      { dish_id: 'dsh_desk', ai_automation: { ...sales, paused: true, sales: { required: ['budget'], discount_limit: 10 } } },
      { dish_id: 'dsh_desk', ai_automation: { ...sales, paused: true, sales: { required: ['budget'], discount_limit: 12 } } },
    ]);
    updates = [];
    pointer('pointerdown');
    leave(rig.host, box('dsh_desk', '15', '12'));
    pointer('pointercancel');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, paused: true, sales: { required: ['budget'], discount_limit: 15 } } }]);
    // A context menu, which Chrome on a Mac opens on the press: no click follows, and the press's end is never heard.
    updates = [];
    pointer('pointerdown');
    leave(rig.host, box('dsh_desk', '16', '15'));
    pointer('contextmenu');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, paused: true, sales: { required: ['budget'], discount_limit: 16 } } }]);
  });

  it('the page gone before a limit left by a press goes, it is sent all the same; not while its dish is being written, whose outcome the page no longer reads', async () => {
    listed = [on({ sales: { required: ['budget'], discount_limit: 10 } })];
    const pointer = (rig: ReturnType<typeof mount>, type: string): void => {
      for (const fn of rig.doc.listeners.get(type) ?? []) fn({ type } as unknown as Event);
    };
    const rig = onItsPage();
    await settle();
    pointer(rig, 'pointerdown');
    leave(rig.host, box('dsh_desk', '18', '10'));
    pointer(rig, 'pointerup');
    rig.route.dispose();
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { required: ['budget'], discount_limit: 18 } } }]);
    // Its dish being written as the page goes (Pause, pressed): only Pause is sent.
    updates = [];
    const held: Array<() => void> = [];
    const again = onItsPage({
      dishesUpdateCaller: async (args) => {
        updates.push(args as Record<string, unknown>);
        await new Promise<void>((resolve) => { held.push(resolve); });
        return { dish: listed[0]! };
      },
    });
    await settle();
    pointer(again, 'pointerdown');
    leave(again.host, box('dsh_desk', '18', '10'));
    pointer(again, 'pointerup');
    again.click(AI_AUTOMATION_ACTIONS.pause, 'dsh_desk');
    again.route.dispose();
    await settle();
    for (const go of held.splice(0)) go();
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...sales, paused: true, sales: { required: ['budget'], discount_limit: 10 } } }]);
  });

  it('on today\'s rules, or for a dish the page does not hold, none of them sends anything', async () => {
    listed = [on({ switched_over: false, sales: { crm: { create: CLOSE, emails_new_leads: true } } })];
    const rig = onItsPage();
    await settle();
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', ZOHO);
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_desk', '');
    change(rig.host, AI_AUTOMATION_LEAD_EMAILS_ATTR, 'dsh_desk', 'no', true);
    press(rig.host, 'Enter', box('dsh_desk', '10', ''));
    leave(rig.host, box('dsh_desk', '12', ''));
    change(rig.host, AI_AUTOMATION_LEAD_CRM_ATTR, 'dsh_missing', ZOHO);
    press(rig.host, 'Enter', box('dsh_missing', '10', ''));
    leave(rig.host, box('dsh_missing', '12', ''));
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.leadCrmConfirm, 'dsh_desk');
    await settle();
    expect(updates).toEqual([]);
  });
});

describe('D-410 slice 4b — an AI automation\'s log on its dish\'s page (§17.1; §17.2 item 6)', () => {
  const read = async () => ({ entries: [] });
  const BRIEF = (): Dish => dish({ dish_id: 'dsh_brief', recipe_id: 'daily-brief', ai_automation: undefined });
  const listening = () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const changed = (automation_id: string): void => {
      handlers.get('ai_automation.case_changed')?.({ kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id, cursor: 1 });
    };
    return { subscribe, changed };
  };
  const SLOT = 'data-ai-automation-log-slot';

  it('a dish\'s Details shows its log, read with the page\'s caller; opened again, it reads again; gone with its page', async () => {
    listed = [dish(), BRIEF()];
    const rig = mount({ aiAutomationLogCaller: read });
    await settle();
    expect(logPanels).toEqual([]);
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels.map((panel) => [panel.dish_id, panel.read])).toEqual([['dsh_desk', read]]);
    expect(logPanels[0]?.review).toBeTypeOf('function');
    expect(rig.host.innerHTML).toContain(SLOT);
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels).toHaveLength(1);
    expect(logPanels[0]!.calls).toEqual(['refresh']);
    // A dish whose recipe declares none has no log; the one it leaves goes.
    rig.click('detail:dish', 'dsh_brief');
    expect(logPanels).toHaveLength(1);
    expect(logPanels[0]!.calls).toEqual(['refresh', 'dispose']);
    expect(rig.host.innerHTML).not.toContain(SLOT);
  });

  it('a dish switched back keeps its log: a log outlives the switch', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } })];
    const rig = mount({ aiAutomationLogCaller: read });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels.map((panel) => panel.dish_id)).toEqual(['dsh_desk']);
  });

  it('a change to one of its cases is passed to its log; another automation\'s is not, nor one after its page is gone', async () => {
    listed = [dish(), BRIEF()];
    const { subscribe, changed } = listening();
    const rig = mount({ aiAutomationLogCaller: read, subscribe });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    changed('dsh_desk');
    changed('dsh_other');
    expect(logPanels[0]!.calls).toEqual(['changed']);
    rig.click('detail:dish', 'dsh_brief');
    changed('dsh_desk');
    expect(logPanels[0]!.calls).toEqual(['changed', 'dispose']);
  });

  it('a link to the log opens the dish\'s page, and moves the owner to it once it shows, once', async () => {
    const rig = mount({ aiAutomationLogCaller: read, initialSection: 'dishes', initialDetailId: 'dsh_desk', initialDetailPart: 'log' });
    await settle();
    expect(logPanels.map((panel) => panel.dish_id)).toEqual(['dsh_desk']);
    expect(logPanels[0]!.calls).toEqual([]);
    logPanels[0]!.host.isConnected = true;
    rig.click('detail:dish', 'dsh_desk');
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels[0]!.calls.filter((call) => call === 'focusHeading')).toHaveLength(1);
  });

  it('D-410 slice 10 — a link to what a digest counted shows only that, in the dish\'s first log; any log after shows all '
    + 'of it', async () => {
    listed = [dish(), BRIEF()];
    const counted = { kind: 'refused', span: 'week', at: 1_800_000_000_000 } as const;
    const rig = mount({ aiAutomationLogCaller: read, initialSection: 'dishes', initialDetailId: 'dsh_desk', initialDetailPart: 'log',
      initialLogCounted: counted });
    await settle();
    expect(logPanels.map((panel) => [panel.dish_id, panel.counted])).toEqual([['dsh_desk', counted]]);
    // Read again in place: still only that.
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels).toHaveLength(1);
    // Away and back: its whole log.
    rig.click('detail:dish', 'dsh_brief');
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels.map((panel) => [panel.dish_id, panel.counted])).toEqual([['dsh_desk', counted], ['dsh_desk', undefined]]);
  });

  it('D-410 slice 10 — what a digest counted of one dish is never shown as another\'s', async () => {
    listed = [dish(), dish({ dish_id: 'dsh_other', name: 'Other desk' })];
    const counted = { kind: 'on_its_own', span: 'day', at: 1_800_000_000_000 } as const;
    const rig = mount({ aiAutomationLogCaller: read, initialSection: 'dishes', initialDetailId: 'dsh_gone', initialDetailPart: 'log',
      initialLogCounted: counted });
    await settle();
    rig.click('detail:dish', 'dsh_other');
    expect(logPanels.map((panel) => [panel.dish_id, panel.counted])).toEqual([['dsh_other', undefined]]);
  });

  it('a link to the log leaves the owner where they are once they have moved', async () => {
    const rig = mount({ aiAutomationLogCaller: read, initialSection: 'dishes', initialDetailId: 'dsh_desk', initialDetailPart: 'log' });
    for (const listener of rig.root.listeners.get('keydown') ?? []) listener({} as Event);
    await settle();
    logPanels[0]!.host.isConnected = true;
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels[0]!.calls).not.toContain('focusHeading');
  });

  it('a page without the log\'s caller shows none, and listens for no case change', async () => {
    const kinds: string[] = [];
    const subscribe = ((kind: string) => {
      kinds.push(kind);
      return () => undefined;
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const rig = mount({ subscribe });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(logPanels).toEqual([]);
    expect(rig.host.innerHTML).not.toContain(SLOT);
    expect(kinds).not.toContain('ai_automation.case_changed');
    // With it, the page listens once, and stops when it goes.
    const listened: string[] = [];
    let stopped = 0;
    const counting = ((kind: string) => {
      listened.push(kind);
      return () => { if (kind === 'ai_automation.case_changed') stopped += 1; };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const other = mount({ subscribe: counting, aiAutomationLogCaller: read });
    await settle();
    expect(listened.filter((kind) => kind === 'ai_automation.case_changed')).toHaveLength(1);
    other.route.dispose();
    expect(stopped).toBe(1);
  });
});

describe('D-410 slice 4b — an AI automation\'s What it does on its dish\'s page (§17.3)', () => {
  const read = async () => ({ automation_id: 'dsh_desk', name: 'Support desk', sections: [] });
  const logRead = async () => ({ entries: [] });
  const BRIEF = (): Dish => dish({ dish_id: 'dsh_brief', recipe_id: 'daily-brief', ai_automation: undefined });
  const WHAT_SLOT = 'data-ai-automation-what-slot';
  const LOG_SLOT = 'data-ai-automation-log-slot';
  /** The page's subscriptions, by kind, each told as the server would tell it. */
  const listening = () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    return { subscribe, tell: (kind: string, event: Record<string, unknown> = {}) => handlers.get(kind)?.({ kind, ...event }) };
  };

  it('a dish\'s page shows it above its log, its line linked to its recipe; opened again, it reads again; gone with its page', async () => {
    listed = [dish(), BRIEF()];
    const rig = mount({ aiAutomationWhatItDoesCaller: read, aiAutomationLogCaller: logRead });
    await settle();
    expect(whatPanels).toEqual([]);
    rig.click('detail:dish', 'dsh_desk');
    expect(whatPanels.map((panel) => [panel.dish_id, panel.read, panel.lineHref])).toEqual([['dsh_desk', read, '#automation/support-desk']]);
    const html = rig.host.innerHTML;
    expect(html.indexOf(WHAT_SLOT)).toBeGreaterThan(-1);
    expect(html.indexOf(WHAT_SLOT)).toBeLessThan(html.indexOf(LOG_SLOT));
    rig.click('detail:dish', 'dsh_desk');
    expect(whatPanels).toHaveLength(1);
    expect(whatPanels[0]!.calls).toEqual(['refresh']);
    // A dish whose recipe declares none has none; the one it leaves goes.
    rig.click('detail:dish', 'dsh_brief');
    expect(whatPanels[0]!.calls).toEqual(['refresh', 'dispose']);
    expect(rig.host.innerHTML).not.toContain(WHAT_SLOT);
  });

  it('a dish with settings shows it switched over or not (it says what is missing); one with none yet shows none', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } })];
    const back = mount({ aiAutomationWhatItDoesCaller: read });
    await settle();
    back.click('detail:dish', 'dsh_desk');
    expect(whatPanels.map((panel) => panel.dish_id)).toEqual(['dsh_desk']);
    // Its recipe declares support, and its dish keeps no settings yet: the server has nothing to read for it.
    whatPanels.length = 0;
    listed = [dish({ ai_automation: undefined })];
    const fresh = mount({ aiAutomationWhatItDoesCaller: read });
    await settle();
    fresh.click('detail:dish', 'dsh_desk');
    expect(whatPanels).toEqual([]);
    expect(fresh.host.innerHTML).not.toContain(WHAT_SLOT);
  });

  it('its dish\'s settings or its triggers changing reads it again; the page read again with neither changed does not', async () => {
    let triggers = [trigger()];
    const { subscribe, tell } = listening();
    const rig = mount({ aiAutomationWhatItDoesCaller: read, subscribe, triggersListCaller: async () => ({ triggers }) });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    const calls = whatPanels[0]!.calls;
    // The page reads everything again (a rule fired): nothing it reads changed.
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual([]);
    // Its own pause, set on its line.
    listed = [dish({ ai_automation: { ...SETTINGS, paused: true } })];
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual(['refresh']);
    // Its trigger switched off.
    triggers = [trigger({ enabled: false })];
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual(['refresh', 'refresh']);
    // Another dish's trigger: not its own.
    triggers = [trigger({ enabled: false }), trigger({ trigger_id: 'trg_other', dish_id: 'dsh_other' })];
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual(['refresh', 'refresh']);
  });

  it('a change to one of its cases is passed to it; another automation\'s is not', async () => {
    const { subscribe, tell } = listening();
    const rig = mount({ aiAutomationWhatItDoesCaller: read, subscribe });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    tell('ai_automation.case_changed', { case_id: 'case_1', automation_id: 'dsh_desk' });
    tell('ai_automation.case_changed', { case_id: 'case_2', automation_id: 'dsh_other' });
    expect(whatPanels[0]!.calls).toEqual(['changed']);
  });

  it('a page without its caller shows none; with it alone, the page still listens for its cases', async () => {
    const rig = mount({ aiAutomationLogCaller: logRead });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(whatPanels).toEqual([]);
    expect(rig.host.innerHTML).not.toContain(WHAT_SLOT);
    const kinds: string[] = [];
    const subscribe = ((kind: string) => {
      kinds.push(kind);
      return () => undefined;
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    mount({ aiAutomationWhatItDoesCaller: read, subscribe });
    await settle();
    expect(kinds.filter((kind) => kind === 'ai_automation.case_changed')).toHaveLength(1);
  });
});

describe('D-410 part 5e, step 1 — an AI automation\'s price recipe and largest total, on its own page (§3.9; §12 5e; ruling 27)', () => {
  const sales = { ...SETTINGS, playbook: 'sales' } as DishAiAutomation;
  const on = (extra: Record<string, unknown>): Dish => dish({ ai_automation: { ...sales, ...extra } as DishAiAutomation });
  const RECIPES = [{ recipe_id: 'quote-shop', name: 'Quote from my shop', sections: ['Price', 'Stock'], settings: ['email', 'region'] }];
  const PRICE = {
    currency: 'GBP', customer: 'ana@shop.example', total: '975.00',
    figures: [{ label: '10 large platters', amount: '960.00' }, { label: 'Delivery', amount: '15.00' }],
  };
  const KEPT = { recipe_id: 'quote-shop', config: { email: 'sender', region: { value: 'UK' } }, section: 'Price', recipe_hash: 'a'.repeat(64) };
  /** One of the form's fields, changed (a list) or typed into (a box), as the page's listeners read it. */
  const field = (host: FakeEl, type: 'change' | 'input', key: string, value: string): void => {
    const target = {
      value, tagName: 'INPUT',
      hasAttribute: (name: string) => name === AI_AUTOMATION_PRICE_FIELD_ATTR || name === AI_AUTOMATION_PRICE_KEY_ATTR,
      getAttribute: (name: string) => (name === AI_AUTOMATION_PRICE_FIELD_ATTR ? 'dsh_desk' : name === AI_AUTOMATION_PRICE_KEY_ATTR ? key : null),
    };
    for (const fn of host.listeners.get(type) ?? []) fn({ target } as unknown as Event);
  };
  /** The server's price methods: a try answers `tried`; a keep tries it again and keeps it once it holds, as the server
   *  does, so the page reads the dish back with it. */
  const pricing = (tried: Record<string, unknown> = { inputs: { sender: 'ana@shop.example' }, price: PRICE, problems: [] }) => {
    const calls: Array<[string, unknown]> = [];
    const callers = {
      recipes: vi.fn(async () => ({ recipes: RECIPES })),
      tryIt: vi.fn(async (request: unknown) => { calls.push(['try', request]); return tried as never; }),
      keep: vi.fn(async (request: { price_source: Record<string, unknown> | null }) => {
        calls.push(['set', request]);
        if (request.price_source === null) {
          listed = [on({ sales: { discount_limit: 10 } })];
          return { kept: false, price_source: null };
        }
        const holds = (tried.problems as unknown[]).length === 0 && tried.price !== undefined;
        const source = { ...request.price_source, recipe_hash: 'a'.repeat(64) };
        if (holds) listed = [on({ sales: { discount_limit: 10, price_source: source } })];
        return { kept: holds, tried, price_source: holds ? source : null } as never;
      }),
    };
    return { calls, callers };
  };

  it('none kept: its page says what its replies do, and Choose a price recipe reads the owner\'s recipes into its form', async () => {
    listed = [on({ sales: { discount_limit: 10 } })];
    const { callers } = pricing();
    const rig = onItsPage({ aiAutomationPriceCallers: callers as never });
    await settle();
    expect(rig.host.innerHTML).toContain('No price recipe: its replies state a price only as your notes list it');
    expect(callers.recipes).not.toHaveBeenCalled();
    rig.click(AI_AUTOMATION_ACTIONS.priceOpen, 'dsh_desk');
    await settle();
    expect(callers.recipes).toHaveBeenCalledTimes(1);
    expect(rig.host.innerHTML).toContain('<option value="quote-shop">Quote from my shop</option>');
    // A Support automation has no Sales settings, so no prices; nor does a page without the server's methods offer one.
    listed = [dish()];
    const support = onItsPage({ aiAutomationPriceCallers: callers as never });
    await settle();
    expect(support.host.innerHTML).not.toContain('data-recued-ai-automation-price=');
    listed = [on({ sales: { price_source: KEPT } })];
    const old = onItsPage();
    await settle();
    expect(old.host.innerHTML).toContain('Its prices come from your recipe “quote-shop”, its output “Price”.');
    expect(old.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.priceOpen);
  });

  it('tries and keeps only the selected email, without typed overrides or a stale try from another mailbox', async () => {
    listed = [on({ sales: { discount_limit: 10 } })];
    const { calls, callers } = pricing();
    const emails = vi.fn(async (query: string) => ({ emails: [
      { slug: query ? 'shop' : 'desk', record_id: 'm1', from: 'ana@shop.example', subject: '<New order>' },
    ], warnings: [] }));
    const rig = onItsPage({ aiAutomationPriceCallers: { ...callers, emails } as never });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.priceOpen, 'dsh_desk');
    await settle();
    field(rig.host, 'change', 'recipe', 'quote-shop');
    field(rig.host, 'change', 'section', 'Price');
    field(rig.host, 'change', 'setting:email', 'sender');
    field(rig.host, 'input', 'input:sender', 'different@example.com');
    expect(emails).not.toHaveBeenCalled();
    field(rig.host, 'change', 'sample', 'mail');
    await settle();
    expect(rig.host.innerHTML).toContain('&lt;New order&gt;');
    expect(rig.host.innerHTML).not.toContain('different@example.com');
    field(rig.host, 'change', 'email', JSON.stringify(['desk', 'm1']));
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    field(rig.host, 'input', 'search', 'platters');
    rig.click(AI_AUTOMATION_ACTIONS.priceSearch, 'dsh_desk');
    await settle();
    expect(emails).toHaveBeenLastCalledWith('platters');
    field(rig.host, 'change', 'email', JSON.stringify(['shop', 'm1']));
    rig.click(AI_AUTOMATION_ACTIONS.priceKeep, 'dsh_desk');
    await settle();
    expect(calls).toHaveLength(1);
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.priceKeep, 'dsh_desk');
    await settle();
    const request = (slug: string) => ({ automation_id: 'dsh_desk',
      price_source: { recipe_id: 'quote-shop', config: { email: 'sender' }, section: 'Price' }, email: { slug, record_id: 'm1' } });
    expect(calls).toEqual([['try', request('desk')], ['try', request('shop')], ['set', request('shop')]]);
  });

  it('picked, typed and tried: the try sends the source and the inputs its settings use; kept, its page reads it back', async () => {
    listed = [on({ sales: { discount_limit: 10 } })];
    const { calls, callers } = pricing();
    const rig = onItsPage({ aiAutomationPriceCallers: callers as never });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.priceOpen, 'dsh_desk');
    await settle();
    field(rig.host, 'change', 'recipe', 'quote-shop');
    field(rig.host, 'change', 'section', 'Price');
    field(rig.host, 'change', 'setting:email', 'sender');
    field(rig.host, 'change', 'setting:region', 'value');
    await settle();
    expect(rig.host.innerHTML).toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="value:region"`);
    field(rig.host, 'input', 'value:region', 'UK');
    field(rig.host, 'input', 'input:sender', ' ana@shop.example ');
    // Typed text is kept, not drawn: no read, no write.
    expect(updates).toEqual([]);
    // Keep waits for a try.
    rig.click(AI_AUTOMATION_ACTIONS.priceKeep, 'dsh_desk');
    await settle();
    expect(calls).toEqual([]);
    expect(rig.host.innerHTML).toContain('Try it as it is now, and keep it once its price holds.');
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    const request = {
      automation_id: 'dsh_desk', price_source: { recipe_id: 'quote-shop', config: { email: 'sender', region: { value: 'UK' } }, section: 'Price' },
      inputs: { sender: 'ana@shop.example' },
    };
    expect(calls).toEqual([['try', request]]);
    expect(rig.host.innerHTML).toContain('<li>Total: GBP 975.00</li>');
    expect(rig.host.innerHTML).toContain('It holds: Keep it, and a sales case gets this price.');
    rig.click(AI_AUTOMATION_ACTIONS.priceKeep, 'dsh_desk');
    await settle();
    expect(calls).toEqual([['try', request], ['set', request]]);
    // Kept: its own write did it, never a save of the dish; the form closes on the recipe the line now names.
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).toContain('Its prices come from your recipe “Quote from my shop”, its output “Price”.');
    expect(rig.host.innerHTML).toContain('<li>region: “UK”</li>');
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.priceKeep);
  });

  it('a try that does not hold says why, and Keep waits; a value still to write is said on Try, and nothing is sent', async () => {
    listed = [on({ sales: { discount_limit: 10 } })];
    const refused = { inputs: { sender: 'bo@shop.example' }, price: PRICE, problems: ['The price is for ana@shop.example, and the email is from bo@shop.example: a price is only for the person it is for.'] };
    const { calls, callers } = pricing(refused);
    const rig = onItsPage({ aiAutomationPriceCallers: callers as never });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.priceOpen, 'dsh_desk');
    await settle();
    field(rig.host, 'change', 'recipe', 'quote-shop');
    field(rig.host, 'change', 'section', 'Price');
    field(rig.host, 'change', 'setting:region', 'value');
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    expect(calls).toEqual([]);
    expect(rig.host.innerHTML).toContain('Write the value of “region”, or let it take one of the case');
    field(rig.host, 'change', 'setting:region', '');
    field(rig.host, 'input', 'input:sender', 'bo@shop.example');
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    expect(calls).toHaveLength(1);
    expect(rig.host.innerHTML).toContain('a price is only for the person it is for.');
    rig.click(AI_AUTOMATION_ACTIONS.priceKeep, 'dsh_desk');
    await settle();
    expect(calls).toHaveLength(1);
    // A try the server refuses: in its words, on the form.
    callers.tryIt.mockRejectedValueOnce(Object.assign(new Error('Provide the inputs as text.'), { code: 'bad_request' }));
    rig.click(AI_AUTOMATION_ACTIONS.priceTry, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('Provide the inputs as text.');
    // Cancel closes it, and nothing was written.
    rig.click(AI_AUTOMATION_ACTIONS.priceCancel, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_ACTIONS.priceTry);
    expect(updates).toEqual([]);
  });

  it('Take it away is its own write; Change opens the form on the kept recipe', async () => {
    listed = [on({ sales: { discount_limit: 10, price_source: KEPT } })];
    const { calls, callers } = pricing();
    const rig = onItsPage({ aiAutomationPriceCallers: callers as never });
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.priceOpen, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('<option value="quote-shop" selected>Quote from my shop</option>');
    expect(rig.host.innerHTML).toContain(`value="UK"`);
    rig.click(AI_AUTOMATION_ACTIONS.priceCancel, 'dsh_desk');
    rig.click(AI_AUTOMATION_ACTIONS.priceRemove, 'dsh_desk');
    await settle();
    expect(calls).toEqual([['set', { automation_id: 'dsh_desk', price_source: null }]]);
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).toContain('No price recipe');
  });

  it('the largest total is saved as typed, sending back the price recipe as the server keeps it; blank takes it away; one that is not a total stays, saying so', async () => {
    listed = [on({ sales: { discount_limit: 10, price_source: KEPT } })];
    const keeping: Partial<BootstrapAutomationRouteOptions> = {
      dishesUpdateCaller: async (args) => {
        updates.push(args as Record<string, unknown>);
        listed = [dish({ ai_automation: args.ai_automation as unknown as DishAiAutomation })];
        return { dish: listed[0]! };
      },
    };
    const rig = onItsPage({ ...keeping, aiAutomationPriceCallers: pricing().callers as never });
    await settle();
    field(rig.host, 'input', 'largest-currency', 'gbp');
    field(rig.host, 'input', 'largest-amount', '2,000');
    rig.click(AI_AUTOMATION_ACTIONS.largestTotalSave, 'dsh_desk');
    await settle();
    expect(updates).toEqual([{
      dish_id: 'dsh_desk',
      ai_automation: { ...sales, sales: { discount_limit: 10, price_source: KEPT, largest_total: { currency: 'GBP', amount: '2000.00' } } },
    }]);
    expect(rig.host.innerHTML).toContain('above GBP 2000.00 is no price');
    field(rig.host, 'input', 'largest-amount', '12,5');
    rig.click(AI_AUTOMATION_ACTIONS.largestTotalSave, 'dsh_desk');
    await settle();
    expect(updates).toHaveLength(1);
    expect(rig.host.innerHTML).toContain('A largest total is a currency, as three letters such as GBP');
    expect(rig.host.innerHTML).toContain('value="12,5"');
    field(rig.host, 'input', 'largest-currency', '');
    field(rig.host, 'input', 'largest-amount', '');
    rig.click(AI_AUTOMATION_ACTIONS.largestTotalSave, 'dsh_desk');
    await settle();
    expect(updates[1]).toEqual({ dish_id: 'dsh_desk', ai_automation: { ...sales, sales: { discount_limit: 10, price_source: KEPT } } });
    expect(rig.host.innerHTML).toContain('None: a price your recipe works out may have any total.');
  });
});

describe('D-410 slice 7, part 3 — what an AI automation has learned, on its dish\'s page (§17.1; ruling 24)', () => {
  const callers = { list: async () => ({ rules: [] }), end: async () => ({ ended: true }) };
  const whatRead = async () => ({ automation_id: 'dsh_desk', name: 'Support desk', sections: [] });
  const logRead = async () => ({ entries: [] });
  const BRIEF = (): Dish => dish({ dish_id: 'dsh_brief', recipe_id: 'daily-brief', ai_automation: undefined });
  const SLOT = 'data-ai-automation-learned-slot';
  const listening = () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    return { subscribe, tell: (kind: string, event: Record<string, unknown> = {}) => handlers.get(kind)?.({ kind, ...event }) };
  };

  it('a dish\'s page shows it between What it does and its log; opened again, it reads again; gone with its page', async () => {
    listed = [dish(), BRIEF()];
    const rig = mount({ aiAutomationLearnedCallers: callers, aiAutomationWhatItDoesCaller: whatRead, aiAutomationLogCaller: logRead });
    await settle();
    expect(learnedPanels).toEqual([]);
    rig.click('detail:dish', 'dsh_desk');
    expect(learnedPanels.map((panel) => [panel.automation_id, panel.read, panel.end]))
      .toEqual([['dsh_desk', callers.list, callers.end]]);
    const html = rig.host.innerHTML;
    expect(html.indexOf('data-ai-automation-what-slot')).toBeGreaterThan(-1);
    expect(html.indexOf('data-ai-automation-what-slot')).toBeLessThan(html.indexOf(SLOT));
    expect(html.indexOf(SLOT)).toBeLessThan(html.indexOf('data-ai-automation-log-slot'));
    rig.click('detail:dish', 'dsh_desk');
    expect(learnedPanels).toHaveLength(1);
    expect(learnedPanels[0]!.calls).toEqual(['refresh']);
    // A dish whose recipe declares none has none; the one it leaves goes.
    rig.click('detail:dish', 'dsh_brief');
    expect(learnedPanels[0]!.calls).toEqual(['refresh', 'dispose']);
    expect(rig.host.innerHTML).not.toContain(SLOT);
  });

  it('a rule outlives a switch back, as its log does: a dish switched back still lists what it learned', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } })];
    const rig = mount({ aiAutomationLearnedCallers: callers });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(learnedPanels.map((panel) => panel.automation_id)).toEqual(['dsh_desk']);
  });

  it('a change to one of its cases reaches it (an approval that taught, a Deny that ended); another automation\'s does not', async () => {
    const { subscribe, tell } = listening();
    const rig = mount({ aiAutomationLearnedCallers: callers, subscribe });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    tell('ai_automation.case_changed', { case_id: 'case_1', automation_id: 'dsh_desk' });
    tell('ai_automation.case_changed', { case_id: 'case_2', automation_id: 'dsh_other' });
    expect(learnedPanels[0]!.calls).toEqual(['changed']);
  });

  it('a rule ended reads its What it does again, which counts its rules', async () => {
    const rig = mount({ aiAutomationLearnedCallers: callers, aiAutomationWhatItDoesCaller: whatRead });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    learnedPanels[0]!.onEnded!();
    expect(whatPanels[0]!.calls).toEqual(['refresh']);
  });

  it('a page without its callers shows none', async () => {
    const rig = mount({ aiAutomationLogCaller: logRead });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(learnedPanels).toEqual([]);
    expect(rig.host.innerHTML).not.toContain(SLOT);
  });
});

describe('D-410 slice 9 — an automation\'s settings, on its dish\'s page (ruling 27)', () => {
  const presets = async () => ({ read: 0, total: 0, more: false, on_its_own: { balanced: 0, cautious: 0, hands_off: 0 } });
  const whatRead = async () => ({ automation_id: 'dsh_desk', name: 'Support desk', sections: [] });
  const learned = { list: async () => ({ rules: [] }), end: async () => ({ ended: true }) };
  const BRIEF = (): Dish => dish({ dish_id: 'dsh_brief', recipe_id: 'daily-brief', ai_automation: undefined });
  const SLOT = 'data-ai-automation-settings-slot';

  it('a dish\'s page shows them after What it does and before what it has learned; opened again, read again; gone with its page', async () => {
    listed = [dish(), BRIEF()];
    const rig = mount({ aiAutomationRehearsalPresetsCaller: presets, aiAutomationWhatItDoesCaller: whatRead, aiAutomationLearnedCallers: learned });
    await settle();
    expect(settingsPanels).toEqual([]);
    rig.click('detail:dish', 'dsh_desk');
    // Named as its page's header names it (here its recipe's id: this page has read no recipe names).
    expect(settingsPanels.map((panel) => [panel.dish_id, panel.called, panel.settings, panel.readPresets]))
      .toEqual([['dsh_desk', 'support-desk', SETTINGS, presets]]);
    const html = rig.host.innerHTML;
    expect(html.indexOf('data-ai-automation-what-slot')).toBeLessThan(html.indexOf(SLOT));
    expect(html.indexOf(SLOT)).toBeLessThan(html.indexOf('data-ai-automation-learned-slot'));
    rig.click('detail:dish', 'dsh_desk');
    expect(settingsPanels).toHaveLength(1);
    expect(settingsPanels[0]!.calls).toContain('refresh');
    rig.click('detail:dish', 'dsh_brief');
    expect(settingsPanels[0]!.calls.at(-1)).toBe('dispose');
    expect(rig.host.innerHTML).not.toContain(SLOT);
  });

  it('a change is the dish\'s whole setting with the one change, then the page reads the dishes again and tells the panel', async () => {
    listed = [dish()];
    const rig = mount({ aiAutomationRehearsalPresetsCaller: presets });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    const panel = settingsPanels[0]!;
    // The server keeps the new grid; the page's next read of the dishes says so.
    const kept = { ...SETTINGS, grid: { preset: 'cautious' } } as DishAiAutomation;
    const saving = panel.save!({ kind: 'grid', grid: { preset: 'cautious' } });
    listed = [dish({ ai_automation: kept })];
    await saving;
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: kept }]);
    expect(panel.calls).toContainEqual(['update', kept]);
  });

  it('a refused change goes back to the panel, which says it; the page still reads the dishes again', async () => {
    listed = [dish()];
    let lists = 0;
    const rig = mount({
      aiAutomationRehearsalPresetsCaller: presets,
      dishesListCaller: async () => { lists += 1; return { dishes: listed }; },
      dishesUpdateCaller: async () => { throw new Error('ai_automation.grid must be a preset or a full grid of cells'); },
    });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    const before = lists;
    await expect(settingsPanels[0]!.save!({ kind: 'grid', grid: { preset: 'hands_off' } }))
      .rejects.toThrow('ai_automation.grid must be a preset or a full grid of cells');
    expect(lists).toBe(before + 1);
  });

  it('a page that cannot write dishes shows them, with no way to keep a change; a dish with none shows none', async () => {
    listed = [dish(), BRIEF()];
    const rig = mount({ dishesUpdateCaller: undefined });
    await settle();
    rig.click('detail:dish', 'dsh_desk');
    expect(settingsPanels[0]!.save).toBeUndefined();
    expect(settingsPanels[0]!.readPresets).toBeUndefined();
    rig.click('detail:dish', 'dsh_brief');
    expect(settingsPanels).toHaveLength(1);
  });

  it('a change to one of its cases reaches them; a link to its settings moves the owner to them once, when they show', async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const rig = mount({
      aiAutomationRehearsalPresetsCaller: presets, subscribe,
      initialSection: 'dishes', initialDetailId: 'dsh_desk', initialDetailPart: 'settings',
    });
    await settle();
    const panel = settingsPanels[0]!;
    handlers.get('ai_automation.case_changed')?.({ kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_desk', cursor: 1 });
    handlers.get('ai_automation.case_changed')?.({ kind: 'ai_automation.case_changed', case_id: 'case_2', automation_id: 'dsh_other', cursor: 2 });
    expect(panel.calls.filter((call) => call === 'changed')).toHaveLength(1);
    panel.host.isConnected = true;
    rig.click('detail:dish', 'dsh_desk');
    rig.click('detail:dish', 'dsh_desk');
    expect(panel.calls.filter((call) => call === 'focusHeading')).toHaveLength(1);
  });

  it('D-410 slice 10, part 4 — a page that reads only what its limits follow still hears its cases change', async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const history = async () => ({ busiest_hour: 0, busiest_day: 0 });
    mount({
      aiAutomationLimitsHistoryCaller: history, subscribe,
      initialSection: 'dishes', initialDetailId: 'dsh_desk', initialDetailPart: 'settings',
    });
    await settle();
    const panel = settingsPanels[0]!;
    expect(panel.options.readLimitsHistory).toBe(history);
    handlers.get('ai_automation.case_changed')?.({ kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_desk', cursor: 1 });
    expect(panel.calls.filter((call) => call === 'changed')).toHaveLength(1);
  });

  /** A change on one of what it answers, as a real list sends it. */
  const change = (host: FakeEl, attr: string, dish_id: string, value: string): void => {
    const target = { value, hasAttribute: (name: string) => name === attr, getAttribute: (name: string) => (name === attr ? dish_id : null) };
    for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
  };
  const ANSWERED = [AI_AUTOMATION_PLAYBOOK_ATTR, AI_AUTOMATION_LEAD_NEED_ATTR, AI_AUTOMATION_LEAD_CRM_ATTR, AI_AUTOMATION_DISCOUNT_LIMIT_ATTR];

  it('the last part — what it answers is on its page, after its settings, while it is switched over; on its line no more', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, playbook: 'sales' } as DishAiAutomation })];
    const rig = mount();
    await settle();
    // Its line keeps its switch, its pause and its model, and none of what it answers.
    expect(rig.host.innerHTML).toContain('data-recued-ai-automation-model="dsh_desk"');
    expect(rig.host.innerHTML).toContain(`data-recued-automation-action="${AI_AUTOMATION_ACTIONS.pause}"`);
    for (const attr of ANSWERED) expect(rig.host.innerHTML).not.toContain(attr);
    rig.click('detail:dish', 'dsh_desk');
    const html = rig.host.innerHTML;
    const answers = html.indexOf(`${AI_AUTOMATION_ANSWERS_ATTR}="dsh_desk"`);
    expect(html.indexOf(SLOT)).toBeGreaterThan(-1);
    expect(answers).toBeGreaterThan(html.indexOf(SLOT));
    expect(html).toContain('<h3>What it answers</h3>');
    for (const attr of ANSWERED) expect(html.slice(answers)).toContain(`${attr}="dsh_desk"`);
    // On today's rules its controls write nothing, and its page shows none of them; its settings are there all the same.
    listed = [dish({ ai_automation: { ...SETTINGS, switched_over: false } as DishAiAutomation })];
    const today = onItsPage();
    await settle();
    expect(today.host.innerHTML).toContain(SLOT);
    expect(today.host.innerHTML).not.toContain(AI_AUTOMATION_ANSWERS_ATTR);
  });

  it('the last part — while a write of its dish is in flight, its settings keep nothing; once it is done, they do', async () => {
    listed = [dish()];
    let finish: () => void = () => undefined;
    const rig = onItsPage({
      dishesUpdateCaller: async (args) => {
        updates.push(args as Record<string, unknown>);
        await new Promise<void>((resolve) => { finish = resolve; });
        return { dish: listed[0]! };
      },
    });
    await settle();
    const panel = settingsPanels.at(-1)!;
    expect(panel.held).toBe(false);
    // What it answers, changed on the same page: two whole settings written at once would lose one.
    change(rig.host, AI_AUTOMATION_PLAYBOOK_ATTR, 'dsh_desk', 'per_case');
    await settle();
    expect(updates).toHaveLength(1);
    expect(panel.held).toBe(true);
    finish();
    await settle();
    expect(panel.held).toBe(false);
  });
});

describe('D-410 part 5c, step 4a — where a Booking automation books, on its dish\'s page', () => {
  const change = (host: FakeEl, attr: string, dish_id: string, value: string): void => {
    const target = { value, hasAttribute: (name: string) => name === attr, getAttribute: (name: string) => (name === attr ? dish_id : null) };
    for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
  };
  const booking = { ...SETTINGS, playbook: 'booking' } as DishAiAutomation;
  /** A server that keeps what it is sent, so the page reads it back. */
  const keeping: Partial<BootstrapAutomationRouteOptions> = {
    dishesUpdateCaller: async (args) => {
      updates.push(args as Record<string, unknown>);
      listed = [dish({ ai_automation: args.ai_automation as unknown as DishAiAutomation })];
      return { dish: listed[0]! };
    },
  };
  const typesOf = () => vi.fn(async (request: { automation_id: string; app: 'calcom' | 'acuity' | 'calendly' }) =>
    ({ app: request.app, types: [{ id: request.app === 'calcom' ? '7' : '4410', name: 'Cut and colour' }] }));

  it('12f keeps the selected interview type separate from customer bookings and removes both hiring settings on Off', async () => {
    const original = { ...booking, booking: { app: 'acuity', event_type: '4410' } } as DishAiAutomation;
    listed = [dish({ ai_automation: original })];
    const rig = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: typesOf() });
    await settle();
    change(rig.host, AI_AUTOMATION_HIRING_ATTR, 'dsh_desk', 'personio');
    await settle();
    expect(rig.host.innerHTML).toContain(AI_AUTOMATION_INTERVIEW_APP_ATTR);
    change(rig.host, AI_AUTOMATION_INTERVIEW_APP_ATTR, 'dsh_desk', 'calcom');
    await settle();
    expect(updates).toHaveLength(1);
    change(rig.host, AI_AUTOMATION_INTERVIEW_TYPE_ATTR, 'dsh_desk', '7');
    await settle();
    expect(updates.at(-1)?.ai_automation).toEqual({
      ...original, hiring: { tracker: 'personio', interview: { app: 'calcom', event_type: '7' } },
    });
    change(rig.host, AI_AUTOMATION_HIRING_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates.at(-1)?.ai_automation).toEqual(original);
    expect(rig.host.innerHTML).not.toContain(AI_AUTOMATION_INTERVIEW_APP_ATTR);
  });

  it('an app picked reads what it books there, once, and sends nothing; what it books, chosen, saves both', async () => {
    listed = [dish({ ai_automation: booking })];
    const types = typesOf();
    const rig = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: types });
    await settle();
    expect(types).not.toHaveBeenCalled();
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', 'calcom');
    await settle();
    expect(types).toHaveBeenCalledWith({ automation_id: 'dsh_desk', app: 'calcom' });
    expect(updates).toEqual([]);
    expect(rig.host.innerHTML).toContain('<option value="7">Cut and colour</option>');
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', '7');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...booking, booking: { app: 'calcom', event_type: '7' } } }]);
    expect(rig.host.innerHTML).toContain('<option value="7" selected>Cut and colour</option>');
    expect(rig.host.innerHTML).toContain('It reads your free times at Cal.com for Cut and colour, and books there through its grid.');
    expect(types).toHaveBeenCalledTimes(1);
  });

  it('step 2b — picking per case, where it books is chosen the same way; Support reads nothing of an app', async () => {
    const perCase = { ...SETTINGS, playbook: 'per_case' } as DishAiAutomation;
    listed = [dish({ ai_automation: perCase })];
    const types = typesOf();
    const rig = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: types });
    await settle();
    expect(rig.host.innerHTML).toContain('<option value="" selected>Nowhere</option>');
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', 'calcom');
    await settle();
    expect(types).toHaveBeenCalledWith({ automation_id: 'dsh_desk', app: 'calcom' });
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', '7');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...perCase, booking: { app: 'calcom', event_type: '7' } } }]);
    expect(rig.host.innerHTML).toContain('In a booking case, it reads your free times at Cal.com for Cut and colour, and books there'
      + ' through its grid.');
    // Set to Support, a booking setting kept reads nothing of its app.
    updates.length = 0;
    listed = [dish({ ai_automation: { ...SETTINGS, playbook: 'support', booking: { app: 'calcom', event_type: '7' } } as DishAiAutomation })];
    const kept = typesOf();
    const support = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: kept });
    await settle();
    expect(kept).not.toHaveBeenCalled();
    expect(support.host.innerHTML).not.toContain(AI_AUTOMATION_BOOKING_APP_ATTR);
  });

  it('step 4b — its notice period is sent at once; the one it has, or one that is not one, sends nothing', async () => {
    listed = [dish({ ai_automation: { ...booking, booking: { app: 'calcom', event_type: '7' } } as DishAiAutomation })];
    const rig = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: typesOf() });
    await settle();
    change(rig.host, AI_AUTOMATION_BOOKING_NOTICE_ATTR, 'dsh_desk', '24');
    change(rig.host, AI_AUTOMATION_BOOKING_NOTICE_ATTR, 'dsh_desk', '36');
    await settle();
    expect(updates).toEqual([]);
    change(rig.host, AI_AUTOMATION_BOOKING_NOTICE_ATTR, 'dsh_desk', '48');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...booking, booking: { app: 'calcom', event_type: '7', notice_hours: 48 } } }]);
    expect(rig.host.innerHTML).toContain('<option value="48" selected>48 hours</option>');
  });

  it('the app it has, picked again, or what is no app or no type, sends nothing; "Choose an app" takes the setting away', async () => {
    listed = [dish({ ai_automation: { ...booking, booking: { app: 'calcom', event_type: '7' } } as DishAiAutomation })];
    const types = typesOf();
    const rig = onItsPage({ ...keeping, aiAutomationBookingTypesCaller: types });
    await settle();
    // Its own app's list is read as the page shows it.
    expect(types).toHaveBeenCalledWith({ automation_id: 'dsh_desk', app: 'calcom' });
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', 'calcom');
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', 'zoom');
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', '7');
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', 'seven');
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates).toEqual([]);
    // Another app picked and its type chosen: both go together.
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', 'acuity');
    await settle();
    change(rig.host, AI_AUTOMATION_BOOKING_TYPE_ATTR, 'dsh_desk', '4410');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_desk', ai_automation: { ...booking, booking: { app: 'acuity', event_type: '4410' } } }]);
    change(rig.host, AI_AUTOMATION_BOOKING_APP_ATTR, 'dsh_desk', '');
    await settle();
    expect(updates.at(-1)).toEqual({ dish_id: 'dsh_desk', ai_automation: booking });
  });
});

describe('D-410 part 5d, step 4b — a paid-documents automation on its dish\'s line (§7.6)', () => {
  const PAID = {
    ...DECLARING, recipe_id: 'make-brief',
    recipe: { ...DECLARING.recipe, recipe_id: 'make-brief',
      metadata: { ...DECLARING.recipe.metadata, name: 'Paid briefs', ai_automation: { version: 2, works: 'paid_documents' } } },
  };
  const docs = (over: Partial<Dish> = {}): Dish => dish({ dish_id: 'dsh_docs', recipe_id: 'make-brief', ai_automation: undefined, ...over });
  const withPaid = (over: Partial<BootstrapAutomationRouteOptions> = {}) =>
    mount({ recipeEntriesCaller: async () => ({ recipes: [DECLARING, PLAIN, PAID] } as never), ...over });

  it('shows its own block, reads no model, and switches over with none: switched over alone, its settings kept', async () => {
    listed = [docs()];
    const rig = withPaid();
    await settle();
    const html = rig.host.innerHTML;
    expect(html).toContain('you make and send each paid document yourself');
    rig.click(AI_AUTOMATION_ACTIONS.switchOver, 'dsh_docs');
    await settle();
    expect(rig.host.innerHTML).toContain('It works each paid order as a case');
    rig.click(AI_AUTOMATION_ACTIONS.switchOverConfirm, 'dsh_docs');
    await settle();
    expect(updates).toEqual([{ dish_id: 'dsh_docs', ai_automation: { switched_over: true, grid: { preset: 'balanced' } } }]);
    expect(rig.models).not.toHaveBeenCalled();
  });

  it('switched over, its page offers no "What it answers"; its What it does and its learned rules are its own', async () => {
    const read = async () => ({ automation_id: 'dsh_desk', name: 'Support desk', sections: [] });
    const learned = { list: async () => ({ rules: [] }), end: async () => ({ ended: true }) };
    listed = [docs({ ai_automation: { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation }), dish()];
    const logRead = async () => ({ entries: [] });
    const rig = withPaid({ aiAutomationWhatItDoesCaller: read, aiAutomationLearnedCallers: learned as never, aiAutomationLogCaller: logRead });
    await settle();
    // On its line: in rehearsal, with no model to choose.
    expect(rig.host.innerHTML).toContain('It works each paid order as a case');
    rig.click('detail:dish', 'dsh_docs');
    await settle();
    expect(rig.host.innerHTML).not.toContain('What it answers');
    // Step 4d — its What it does, which its server says as a paid-documents automation's. Slice 7, part 4 — and the
    // templates its approvals have taught it.
    expect(whatPanels.map((panel) => panel.dish_id)).toEqual(['dsh_docs']);
    expect(learnedPanels.map((panel) => panel.automation_id)).toEqual(['dsh_docs']);
    // Its log is shown, as any automation's: its orders' actions.
    expect(logPanels.map((panel) => panel.dish_id)).toEqual(['dsh_docs']);
    // Control: the email automation beside it shows all three, under the same callers.
    rig.click('detail:dish', 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('What it answers');
    expect(whatPanels.map((panel) => panel.dish_id)).toEqual(['dsh_docs', 'dsh_desk']);
    expect(learnedPanels.length).toBeGreaterThan(0);
  });
});

describe('D-410 part 5d, step 4c — a paid-documents automation\'s settings on its own page (§7.6)', () => {
  const PAID = {
    ...DECLARING, recipe_id: 'make-brief',
    recipe: { ...DECLARING.recipe, recipe_id: 'make-brief',
      metadata: { ...DECLARING.recipe.metadata, name: 'Paid briefs', ai_automation: { version: 2, works: 'paid_documents' } } },
  };
  const ON = { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation;
  const docs = (over: Partial<Dish> = {}): Dish => dish({ dish_id: 'dsh_docs', recipe_id: 'make-brief', ai_automation: ON, ...over });
  const offers = vi.fn(async () => []);
  const knowledge = vi.fn(async () => ({ notes: [], others: [], lookups: [] }));
  // D-410 slice 10, part 4 — its busiest hour and day, which an email automation's limits follow.
  const history = vi.fn(async () => ({ busiest_hour: 0, busiest_day: 0 }));
  // …and the messages its Notify first cells wait for, and turning one on.
  const messages = vi.fn(async () => ({ your_day: null, close_the_day: null }));
  const messageOn = vi.fn(async () => undefined);
  // D-410 slice 12e, its fifth part — what an email automation's tenants' setting offers.
  const tenantOffers = vi.fn(async () => ({ rental_book: 'installed' as const, mailboxes: [] }));
  /** What it does and its learned rules: an email automation's, made once what it works is known. */
  const parts = {
    aiAutomationWhatItDoesCaller: vi.fn(async () => ({ automation_id: 'x', name: 'x', sections: [] })) as never,
    aiAutomationLearnedCallers: { list: vi.fn(async () => ({ rules: [] })), end: vi.fn(async () => ({ ended: true })) } as never,
  };

  it('hands it what a paid-documents automation\'s settings read: its offers and whom it shares its orders with, and no notes', async () => {
    listed = [docs(), docs({ dish_id: 'dsh_docs_2', name: 'Second desk' }), docs({ dish_id: 'dsh_docs_3', name: 'Briefs off', enabled: false }),
      docs({ dish_id: 'dsh_docs_4', name: 'Named', ai_automation: { ...ON, paid_documents: { offer_id: 'brief' } } as DishAiAutomation }), dish()];
    let recipesRead: (value: unknown) => void = () => undefined;
    onItsPage({
      initialDetailId: 'dsh_docs', recipeEntriesCaller: () => new Promise((resolve) => { recipesRead = resolve; }) as never,
      aiAutomationOffersCaller: offers, aiAutomationKnowledgeReadCaller: knowledge as never, ...parts,
      aiAutomationLimitsHistoryCaller: history, aiAutomationDayMessagesCaller: messages, aiAutomationDayMessageOnCaller: messageOn,
      aiAutomationTenantRequestsOffersCaller: tenantOffers,
    });
    await settle();
    // Naming no offer, it would be taken for an email automation: nothing that differs between them is made until its
    // recipe says what it works.
    expect(settingsPanels).toHaveLength(0);
    expect(whatPanels).toHaveLength(0);
    expect(learnedPanels).toHaveLength(0);
    recipesRead({ recipes: [DECLARING, PLAIN, PAID] });
    await settle();
    const panel = settingsPanels.at(-1);
    expect(settingsPanels).toHaveLength(1);
    // Step 4d — its own What it does; slice 7, part 4 — and its learned rules.
    expect(whatPanels.map((what) => what.dish_id)).toEqual(['dsh_docs']);
    expect(learnedPanels).toHaveLength(1);
    expect(panel?.dish_id).toBe('dsh_docs');
    expect(panel?.options.works).toBe('paid_documents');
    expect(panel?.options.readOffers).toBe(offers);
    expect(panel?.options.readKnowledge).toBeUndefined();
    // D-410 slice 10, part 4 — nor its busiest hour and day: it has no limits to show; nor the messages a Notify first
    // cell waits for, as an order's case is told of by its documents' own notices.
    expect(panel?.options.readLimitsHistory).toBeUndefined();
    expect(panel?.options.readMessages).toBeUndefined();
    expect(panel?.options.turnOnMessage).toBeUndefined();
    // D-410 slice 12e, its fifth part — nor its tenants' setting: an order's case is no tenant's.
    expect(panel?.options.readTenantOffers).toBeUndefined();
    expect(panel?.options.automationName).toBeUndefined();
    // The other switched over and on that names no offer either: the one switched off, and the one naming its offer, do not.
    expect((panel?.options.shared as () => string[])()).toEqual(['Second desk']);
  });

  it('one naming an offer shares its orders with those naming the same, not with those naming none', async () => {
    const BRIEF = { ...ON, paid_documents: { offer_id: 'brief' } } as DishAiAutomation;
    listed = [docs({ ai_automation: BRIEF }), docs({ dish_id: 'dsh_docs_2', name: 'Unnamed' }),
      docs({ dish_id: 'dsh_docs_3', name: 'Also briefs', ai_automation: BRIEF }), dish()];
    onItsPage({ initialDetailId: 'dsh_docs', recipeEntriesCaller: async () => ({ recipes: [DECLARING, PLAIN, PAID] } as never) });
    await settle();
    // Its dish names its offer: it is one from the start, and is made once.
    expect(settingsPanels).toHaveLength(1);
    expect((settingsPanels[0]?.options.shared as () => string[])()).toEqual(['Also briefs']);
  });

  it('a recipe that could not be read leaves it as its settings say: naming no offer, an email automation\'s parts', async () => {
    listed = [docs({ name: 'Lettings desk' }), docs({ dish_id: 'dsh_spare', name: '', is_default: false })];
    onItsPage({
      initialDetailId: 'dsh_docs', recipeEntriesCaller: async () => { throw new Error('down'); },
      aiAutomationOffersCaller: offers, aiAutomationKnowledgeReadCaller: knowledge as never, aiAutomationLimitsHistoryCaller: history,
      aiAutomationDayMessagesCaller: messages, aiAutomationDayMessageOnCaller: messageOn,
      aiAutomationTenantRequestsOffersCaller: tenantOffers,
    });
    await settle();
    expect(settingsPanels).toHaveLength(1);
    expect(settingsPanels[0]?.options.works).toBeUndefined();
    // D-410 slice 12e, its fifth part — and its tenants' setting, with each automation named as its line names it.
    expect(settingsPanels[0]?.options.readTenantOffers).toBe(tenantOffers);
    const named = settingsPanels[0]?.options.automationName as (automation_id: string) => string | undefined;
    expect(named('dsh_docs')).toBe('Lettings desk');
    // One its owner never named goes by its recipe's, here its id, the recipe unread: as its line names it.
    expect(named('dsh_spare')).toBe('make-brief');
    expect(named('dsh_nobody')).toBeUndefined();
    expect(settingsPanels[0]?.options.readKnowledge).toBe(knowledge);
    expect(settingsPanels[0]?.options.readLimitsHistory).toBe(history);
    // D-410 slice 10, part 4 — and the messages its Notify first cells wait for, with turning one on.
    expect(settingsPanels[0]?.options.readMessages).toBe(messages);
    await (settingsPanels[0]?.options.turnOnMessage as (timing: string) => Promise<void>)('close_the_day');
    expect(messageOn).toHaveBeenLastCalledWith('close_the_day');
  });

  it('a message turned on from its settings reads its What it does again, since no setting of its dish changed', async () => {
    listed = [docs()];
    onItsPage({
      initialDetailId: 'dsh_docs', recipeEntriesCaller: async () => { throw new Error('down'); }, ...parts,
      aiAutomationDayMessagesCaller: messages, aiAutomationDayMessageOnCaller: messageOn,
    });
    await settle();
    expect(whatPanels.map((panel) => panel.dish_id)).toEqual(['dsh_docs']);
    const turnOn = settingsPanels[0]?.options.turnOnMessage as (timing: string) => Promise<void>;
    const before = whatPanels[0]!.calls.length;
    await turnOn('your_day');
    expect(messageOn).toHaveBeenLastCalledWith('your_day');
    expect(whatPanels[0]!.calls.slice(before)).toEqual(['refresh']);
    // One that could not be turned on changed nothing: its refusal goes back to its settings, and nothing is read.
    messageOn.mockRejectedValueOnce(new Error('The streams could not be saved.'));
    await expect(turnOn('close_the_day')).rejects.toThrow('The streams could not be saved.');
    expect(whatPanels[0]!.calls.slice(before)).toEqual(['refresh']);
  });

  it('a page with no recipes to read goes by its settings at once', async () => {
    listed = [docs()];
    onItsPage({ initialDetailId: 'dsh_docs', recipeEntriesCaller: undefined, aiAutomationKnowledgeReadCaller: knowledge as never, ...parts });
    await settle();
    expect(settingsPanels).toHaveLength(1);
    expect(settingsPanels[0]?.options.readKnowledge).toBe(knowledge);
    expect(whatPanels).toHaveLength(1);
  });

  it('naming an offer says it works paid documents before its recipe is read', async () => {
    listed = [docs({ ai_automation: { ...ON, paid_documents: { offer_id: 'brief' } } as DishAiAutomation })];
    onItsPage({ initialDetailId: 'dsh_docs', recipeEntriesCaller: () => new Promise(() => undefined) as never, aiAutomationOffersCaller: offers });
    await settle();
    expect(settingsPanels).toHaveLength(1);
    expect(settingsPanels[0]?.options.works).toBe('paid_documents');
  });

  it('step 4d — its What it does is read again when another automation comes to share its orders, or stops', async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const subscribe = ((kind: string, handler: (event: unknown) => void) => {
      handlers.set(kind, handler);
      return () => { handlers.delete(kind); };
    }) as unknown as BootstrapAutomationRouteOptions['subscribe'];
    const tell = (kind: string): void => handlers.get(kind)?.({ kind });
    const read = vi.fn(async () => ({ automation_id: 'dsh_docs', name: 'Paid briefs', sections: [] }));
    listed = [docs(), docs({ dish_id: 'dsh_docs_2', name: 'Second desk', ai_automation: { ...ON, switched_over: false } as DishAiAutomation })];
    onItsPage({
      initialDetailId: 'dsh_docs', subscribe, aiAutomationWhatItDoesCaller: read as never,
      recipeEntriesCaller: async () => ({ recipes: [DECLARING, PLAIN, PAID] } as never),
    });
    await settle();
    const calls = whatPanels[0]!.calls;
    // Read again with nothing it says changed.
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual([]);
    // The other switched over, naming no offer either: they now share its orders.
    listed = [docs(), docs({ dish_id: 'dsh_docs_2', name: 'Second desk' })];
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual(['refresh']);
    // It names an offer of its own: they no longer do.
    listed = [docs(), docs({ dish_id: 'dsh_docs_2', name: 'Second desk', ai_automation: { ...ON, paid_documents: { offer_id: 'brief' } } as DishAiAutomation })];
    tell('reactive_fire');
    await settle();
    expect(calls).toEqual(['refresh', 'refresh']);
  });

  it('the app reads its offers from the seller\'s overview, and hands them to this page', () => {
    // A caller built and never passed is the shape of a dead control: the panel would say only the offer it names.
    const src = readFileSync(new URL('../webclient-bootstrap.ts', import.meta.url), 'utf-8');
    expect(src).toContain('aiAutomationOffersCaller: async () => (await sellerOverviewCaller()).offers ?? []');
    expect(src).toMatch(/sellerOverviewCaller[^\n]*=[\s\S]{0,200}rpcConn\.call\('server\.seller\.getOverview'/);
  });

  it('an email automation\'s page hands it its notes, and nothing of orders (control)', async () => {
    listed = [dish()];
    let recipesRead: (value: unknown) => void = () => undefined;
    onItsPage({
      aiAutomationOffersCaller: offers, aiAutomationKnowledgeReadCaller: knowledge as never, ...parts,
      recipeEntriesCaller: () => new Promise((resolve) => { recipesRead = resolve; }) as never,
    });
    await settle();
    // An email automation's parts wait for its recipe too, and are made once it is read.
    expect(settingsPanels).toHaveLength(0);
    expect(whatPanels).toHaveLength(0);
    expect(learnedPanels).toHaveLength(0);
    recipesRead({ recipes: [DECLARING, PLAIN] });
    await settle();
    expect(settingsPanels).toHaveLength(1);
    expect(whatPanels).toHaveLength(1);
    expect(learnedPanels).toHaveLength(1);
    const [panel] = settingsPanels;
    expect(panel?.options.works).toBeUndefined();
    expect(panel?.options.readKnowledge).toBe(knowledge);
    expect(panel?.options.readOffers).toBeUndefined();
    expect(panel?.options.shared).toBeUndefined();
  });
});

