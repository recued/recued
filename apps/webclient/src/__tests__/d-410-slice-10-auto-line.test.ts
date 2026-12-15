/** D-410 slice 10, part 4 — Auto on an AI automation's line on the Automation page (§1.1; the owner, 2026-12-11: "Yes,
 *  your call"): Switch Auto on reads its review, then sends what that review showed (`ai_automation.auto.switch_on`);
 *  Turn off Auto says what it ends, then sends (`ai_automation.auto.turn_off`). Neither is a `dishes.update`.
 *
 *  The page in the one list, on the webclient's own fake DOM (node env, no jsdom, as every route test here). The block's
 *  markup in each state is `automation/__tests__/ai-automation-line-auto.test.ts`. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER,
  AI_AUTOMATION_AUTO_NOTHING_MORE,
  AI_AUTOMATION_AUTO_REVIEW_MOVED,
  AI_AUTOMATION_START_LIMITS,
  aiAutomationAutoColumns,
  aiAutomationAutoRehearsalWords,
  type AiAutomationAutoRequest,
  type AiAutomationAutoReview,
  type AiAutomationAutoSwitchOnRequest,
  type AiAutomationAutoTurnOffRequest,
  type Dish,
  type DishAiAutomation,
  type EventTrigger,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';

import {
  bootstrapAutomationRoute,
  type BootstrapAutomationRouteOptions,
} from '../automation/bootstrap-automation-route.js';
import { AI_AUTOMATION_ACTIONS, type AiAutomationModelChoice } from '../automation/ai-automation-line.js';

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
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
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

const SETTINGS = {
  switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
} as DishAiAutomation;
const AUTO_ON = { ...SETTINGS, auto: { on_at: NOW - 5_000 } } as DishAiAutomation;

const dish = (over: Partial<Dish> = {}): Dish => ({
  dish_id: 'dsh_desk', recipe_id: 'support-desk', publisher_id: 'recued-core', name: '', is_default: true,
  config_overlay: {}, enabled: true, created_at: NOW - 10_000, ai_automation: SETTINGS, ...over,
});

const trigger = (): EventTrigger => ({
  trigger_id: 'trg_desk', recipe_id: 'support-desk', publisher_id: 'recued-core', pattern: 'data.mail.**', enabled: true,
  origin: 'user', created_at: NOW - 10_000, last_fired_at: null, last_error: null, dish_id: 'dsh_desk',
} as EventTrigger);

const MODELS: AiAutomationModelChoice[] = [
  { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
];

const REVIEW = (over: Partial<AiAutomationAutoReview> = {}): AiAutomationAutoReview => ({
  automation_id: 'dsh_desk', automation_name: 'Support desk', switched_over: true, grid: 'balanced',
  rehearsal: { read: 12, total: 4, more: false, on_its_own: 3 },
  columns: aiAutomationAutoColumns({ preset: 'balanced' }),
  learned: [{ what: 'Reply in the case', where: 'in Routine cases' }],
  limits: AI_AUTOMATION_START_LIMITS,
  review_digest: 'a'.repeat(64),
  ...over,
});

/** An rpc refusal as the page receives one: its code, and the server's own words. */
const refused = (code: string, message: string): Error => Object.assign(new Error(message), { code });

let updates: Array<Record<string, unknown>>;
let listed: Dish[];
let auto: {
  review: ReturnType<typeof vi.fn<(request: AiAutomationAutoRequest) => Promise<AiAutomationAutoReview>>>;
  switchOn: ReturnType<typeof vi.fn<(request: AiAutomationAutoSwitchOnRequest) => Promise<{ on_at: number }>>>;
  turnOff: ReturnType<typeof vi.fn<(request: AiAutomationAutoTurnOffRequest) => Promise<{ turned_off: boolean; rules_ended: number }>>>;
};

const mount = (over: Partial<BootstrapAutomationRouteOptions> = {}) => {
  const doc = makeFakeDocument();
  const root = makeFakeEl('div');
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
    recipeEntriesCaller: async () => ({ recipes: [DECLARING] } as never),
    aiAutomationModels: async () => MODELS,
    aiAutomationAutoCallers: auto,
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
  return { host, route, click };
};

/** Whether the line draws a button for the action. */
const offers = (html: string, action: string): boolean => html.includes(`data-recued-automation-action="${action}"`);

beforeEach(() => {
  updates = [];
  listed = [dish()];
  auto = {
    review: vi.fn(async () => REVIEW()),
    // The server keeps Auto on the dish's settings, which the page reads back.
    switchOn: vi.fn(async () => {
      listed = [dish({ ai_automation: { ...SETTINGS, auto: { on_at: NOW } } as DishAiAutomation })];
      return { on_at: NOW };
    }),
    turnOff: vi.fn(async () => {
      listed = [dish()];
      return { turned_off: true, rules_ended: 1 };
    }),
  };
});

describe('D-410 slice 10, part 4 — Switch Auto on, on an AI automation\'s line', () => {
  it('reads its review first and sends nothing while it reads; its switch sends what that review showed', async () => {
    let answer: (review: AiAutomationAutoReview) => void = () => undefined;
    auto.review.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const rig = mount();
    await settle();
    expect(rig.host.innerHTML).toContain('automation-ai-chip--rehearsal');
    expect(offers(rig.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOff)).toBe(false);
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    expect(auto.review).toHaveBeenCalledWith({ automation_id: 'dsh_desk' });
    expect(rig.host.innerHTML).toContain('Reading what Auto would let it do…');
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.switchOn).not.toHaveBeenCalled();
    answer(REVIEW());
    await settle();
    expect(rig.host.innerHTML).toContain(e(aiAutomationAutoRehearsalWords(REVIEW().rehearsal)));
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.switchOn.mock.calls).toEqual([[{ automation_id: 'dsh_desk', review_digest: 'a'.repeat(64) }]]);
    // Read back: the line says Auto is on, offers to turn it off, and the review is gone.
    const html = rig.host.innerHTML;
    expect(html).toContain('automation-ai-chip--auto');
    expect(html).not.toContain('Switch Auto on?');
    expect(offers(html, AI_AUTOMATION_ACTIONS.autoOff)).toBe(true);
    // Auto is never a save of the dish: a save keeps it as the server holds it.
    expect(updates).toEqual([]);
    // Done with: turned off from elsewhere, the line offers its switch again, never the review it showed before.
    listed = [dish()];
    await rig.route.refresh();
    await settle();
    expect(offers(rig.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOn)).toBe(true);
    expect(rig.host.innerHTML).not.toContain('Switch Auto on?');
  });

  it('a switch refused because what it would do moved reads the review again and says so; its next sends the new one', async () => {
    auto.review.mockResolvedValueOnce(REVIEW()).mockResolvedValueOnce(REVIEW({ review_digest: 'b'.repeat(64), columns: [] }));
    auto.switchOn.mockRejectedValueOnce(refused('conflict', AI_AUTOMATION_AUTO_REVIEW_MOVED));
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.review).toHaveBeenCalledTimes(2);
    const html = rig.host.innerHTML;
    expect(html).toContain('Switch Auto on?');
    expect(html).toContain(e(AI_AUTOMATION_AUTO_NOTHING_MORE));
    // Said once, in the panel, never also as a failed write of the dish.
    expect(html.split(e(AI_AUTOMATION_AUTO_REVIEW_MOVED)).length - 1).toBe(1);
    expect(html).toContain('automation-ai-chip--rehearsal');
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.switchOn.mock.calls.map(([request]) => request.review_digest)).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
    expect(rig.host.innerHTML).toContain('automation-ai-chip--auto');
    expect(rig.host.innerHTML).not.toContain(e(AI_AUTOMATION_AUTO_REVIEW_MOVED));
  });

  it('a switch refused otherwise closes its panel and says why where the page says a dish\'s write failed', async () => {
    auto.switchOn.mockRejectedValueOnce(refused('conflict', AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER));
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.review).toHaveBeenCalledTimes(1);
    const html = rig.host.innerHTML;
    expect(html).not.toContain('Switch Auto on?');
    expect(html).toContain(e(AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER));
    expect(html).toContain('automation-ai-chip--rehearsal');
  });

  it('a review that cannot be read switches nothing and says so; from a server with no such rpc, that it needs a newer one', async () => {
    auto.review
      .mockRejectedValueOnce(new Error('The socket closed.'))
      .mockRejectedValueOnce(refused('unknown_method', 'Unknown rpc method: ai_automation.auto.review'));
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('Recued could not read what Auto would let it do');
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.switchOn).not.toHaveBeenCalled();
    rig.click(AI_AUTOMATION_ACTIONS.cancel, 'dsh_desk');
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('Switching Auto on needs a newer Recued server.');
    expect(rig.host.innerHTML).not.toContain('Unknown rpc method');
    expect(rig.host.innerHTML).not.toContain('could not read');
  });

  it('Cancel closes it and sends nothing; a late review for it is dropped', async () => {
    let answer: (review: AiAutomationAutoReview) => void = () => undefined;
    auto.review.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.cancel, 'dsh_desk');
    answer(REVIEW());
    await settle();
    expect(rig.host.innerHTML).not.toContain('Switch Auto on?');
    expect(offers(rig.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOn)).toBe(true);
    rig.click(AI_AUTOMATION_ACTIONS.autoOnConfirm, 'dsh_desk');
    await settle();
    expect(auto.switchOn).not.toHaveBeenCalled();
  });

  it('switched on from elsewhere while its review is open, the page read again closes it and offers Turn off Auto', async () => {
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOn, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('Switch Auto on?');
    listed = [dish({ ai_automation: AUTO_ON })];
    await rig.route.refresh();
    await settle();
    expect(rig.host.innerHTML).not.toContain('Switch Auto on?');
    expect(offers(rig.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOff)).toBe(true);
  });
});

describe('D-410 slice 10, part 4 — Turn off Auto, on an AI automation\'s line', () => {
  it('says the rules it ends, and is sent whether or not they were read; its line is in rehearsal again', async () => {
    listed = [dish({ ai_automation: AUTO_ON })];
    let answer: (review: AiAutomationAutoReview) => void = () => undefined;
    auto.review.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const rig = mount();
    await settle();
    expect(rig.host.innerHTML).toContain('automation-ai-chip--auto');
    rig.click(AI_AUTOMATION_ACTIONS.autoOff, 'dsh_desk');
    await settle();
    expect(auto.review).toHaveBeenCalledWith({ automation_id: 'dsh_desk' });
    expect(rig.host.innerHTML).toContain('Turn off Auto?');
    expect(rig.host.innerHTML).toContain('Reading the rules it learned…');
    rig.click(AI_AUTOMATION_ACTIONS.autoOffConfirm, 'dsh_desk');
    await settle();
    expect(auto.turnOff.mock.calls).toEqual([[{ automation_id: 'dsh_desk' }]]);
    // Its review, answered after, does not open the panel again.
    answer(REVIEW());
    await settle();
    const html = rig.host.innerHTML;
    expect(html).not.toContain('Turn off Auto?');
    expect(html).toContain('automation-ai-chip--rehearsal');
    expect(offers(html, AI_AUTOMATION_ACTIONS.autoOn)).toBe(true);
    expect(updates).toEqual([]);
    // Done with: switched on again from elsewhere, the line offers Turn off Auto, never the panel it showed before.
    listed = [dish({ ai_automation: AUTO_ON })];
    await rig.route.refresh();
    await settle();
    expect(offers(rig.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOff)).toBe(true);
    expect(rig.host.innerHTML).not.toContain('Turn off Auto?');
  });

  it('names the rules it ends once read; refused, it closes and says why', async () => {
    listed = [dish({ ai_automation: AUTO_ON })];
    auto.turnOff.mockRejectedValueOnce(refused('unavailable', 'Recued could not turn Auto off on its settings. Nothing changed.'));
    const rig = mount();
    await settle();
    rig.click(AI_AUTOMATION_ACTIONS.autoOff, 'dsh_desk');
    await settle();
    expect(rig.host.innerHTML).toContain('<li>Reply in the case (in Routine cases)</li>');
    rig.click(AI_AUTOMATION_ACTIONS.autoOffConfirm, 'dsh_desk');
    await settle();
    const html = rig.host.innerHTML;
    expect(html).not.toContain('Turn off Auto?');
    expect(html).toContain('Recued could not turn Auto off on its settings. Nothing changed.');
    expect(html).toContain('automation-ai-chip--auto');
  });
});

describe('D-410 slice 10, part 4 — where its line offers Auto', () => {
  it('switched over, paused too; on today\'s rules, or on a page without its callers, neither', async () => {
    listed = [dish({ ai_automation: { ...SETTINGS, paused: true } as DishAiAutomation })];
    const paused = mount();
    await settle();
    expect(offers(paused.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOn)).toBe(true);
    listed = [dish({ ai_automation: { ...AUTO_ON, switched_over: false } as DishAiAutomation })];
    const today = mount();
    await settle();
    expect(today.host.innerHTML).toContain('automation-ai-chip--today');
    expect(offers(today.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOn)).toBe(false);
    expect(offers(today.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOff)).toBe(false);
    listed = [dish({ ai_automation: AUTO_ON })];
    const without = mount({ aiAutomationAutoCallers: undefined });
    await settle();
    expect(without.host.innerHTML).toContain('automation-ai-chip--auto');
    expect(offers(without.host.innerHTML, AI_AUTOMATION_ACTIONS.autoOff)).toBe(false);
    without.click(AI_AUTOMATION_ACTIONS.autoOff, 'dsh_desk');
    await settle();
    expect(without.host.innerHTML).not.toContain('Turn off Auto?');
    expect(auto.review).not.toHaveBeenCalled();
  });
});
