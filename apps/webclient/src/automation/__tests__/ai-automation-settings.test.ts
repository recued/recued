/** D-410 slice 9, the Automation page's half — an AI automation's own settings (`automation/ai-automation-settings.ts`,
 *  ruling 27): its grid's choices with what each preset would have done in rehearsal, a choice that only tightens kept
 *  at once, one that loosens saying what each loosened cell allows before Keep it, Custom's cells, a refusal said, a
 *  change cancelled in Recued's warning changing nothing, and the owner kept on the control they were on.
 *
 *  The fake DOM keeps focus as a browser does: an element hidden or off the page cannot hold it, and one removed takes
 *  the focus in it with it, so a control drawn again is seen to get the owner back. */
import {
  AI_AUTOMATION_KNOWLEDGE_MAX, AI_AUTOMATION_KNOWS_WORDS as K, AI_AUTOMATION_LIST_MAX, AI_AUTOMATION_SENDER_WORDS as SW, GRID_PRESETS,
  RpcError, aiAutomationCellAllows, aiAutomationPresetRehearsalWords,
  // D-410 slice 10, part 4 — what a loosened cell's note says once Auto is on.
  AI_AUTOMATION_GRID_REHEARSAL_NOTE, aiAutomationGridAutoOnNote,
  type AiAutomationKnowledgeRead, type AiAutomationPresetCounts, type DishAiAutomation, type GridCells,
  // D-410 slice 10, part 4 — its limits and its AI line, and when its Notify first cells tell the owner.
  AI_AUTOMATION_AI_LINE_WORDS as A, AI_AUTOMATION_LIMITS_WORDS as L, aiAutomationLimitsStartWords,
  AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS, AI_AUTOMATION_NOTIFY_FIRST_WORDS,
  type AiAutomationLimitsHistory,
  // …and the messages its Notify first cells wait for.
  AI_AUTOMATION_DAY_MESSAGE_WORDS, aiAutomationDayMessageBringsWords, aiAutomationDayMessageStateWords,
  type AiAutomationDayMessage, type AiAutomationDayMessages, type AiAutomationDayMessageTiming,
  // D-410 slice 12e, its fifth part — an email automation's tenants' setting.
  AI_AUTOMATION_GETTING_PAID_WORDS as P, AI_AUTOMATION_TENANT_WORDS as T, TENANT_REPAIR_KINDS, TENANT_REPAIR_KIND_WORDS,
  type AiAutomationTenantRequestsOffers,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { classifyRpcError } from '../../shell/rpc-error-copy.js';
import type { AiAutomationChange } from '../ai-automation-line.js';
import {
  AI_AUTOMATION_GRID_ACTION_ATTR, AI_AUTOMATION_GRID_CELL_ATTR, AI_AUTOMATION_GRID_CHOICE_ATTR, AI_AUTOMATION_KNOWS_ACTION_ATTR,
  AI_AUTOMATION_KNOWS_ATTR, AI_AUTOMATION_KNOWS_CHOOSE_ATTR, AI_AUTOMATION_KNOWS_LOOKUP_ATTR, AI_AUTOMATION_SENDER_ACTION_ATTR,
  AI_AUTOMATION_SENDER_ADD_ATTR, AI_AUTOMATION_SENDER_FLOOR_ATTR, AI_AUTOMATION_SETTINGS_AGAIN_MS, AI_AUTOMATION_SETTINGS_ATTR,
  AI_AUTOMATION_SETTINGS_STYLES, AI_AUTOMATION_SETTINGS_WORDS as W, mountAiAutomationSettingsPanel,
  AI_AUTOMATION_OFFER_ATTR, AI_AUTOMATION_ORDERS_ATTR, AI_AUTOMATION_ORDERS_SHARED_ATTR,
  AI_AUTOMATION_AI_LINE_ACTION_ATTR, AI_AUTOMATION_AI_LINE_ATTR, AI_AUTOMATION_AI_LINE_FIELD_ATTR, AI_AUTOMATION_LIMIT_FIELD_ATTR,
  AI_AUTOMATION_LIMITS_ACTION_ATTR, AI_AUTOMATION_LIMITS_ATTR,
  AI_AUTOMATION_NOTIFY_ACTION_ATTR, AI_AUTOMATION_NOTIFY_FIRST_ATTR, AI_AUTOMATION_NOTIFY_TIMING_ATTR, AI_AUTOMATION_NOTIFY_WAIT_ATTR,
  AI_AUTOMATION_NOTIFY_MESSAGE_ATTR,
  // D-410 slice 12d — a store-orders automation's own setting.
  AI_AUTOMATION_STORE_ORDERS_ATTR, AI_AUTOMATION_STORE_ORDERS_FIELD_ATTR, AI_AUTOMATION_STORE_ORDERS_SAVE_ATTR,
  readAiAutomationStoreOrdersTyped,
  // D-410 slice 12e, its fifth part — an email automation's tenants' setting.
  AI_AUTOMATION_TENANTS_ATTR, AI_AUTOMATION_TENANTS_FIELD_ATTR, AI_AUTOMATION_TENANTS_KIND_ATTR, AI_AUTOMATION_TENANTS_SAVE_ATTR,
  readAiAutomationTenantRequestsTyped, tenantRequestsTypedOf,
} from '../ai-automation-settings.js';

interface FakeEl {
  tag: string; className: string; hidden: boolean; tabIndex: number; type: string; name: string; value: string;
  checked: boolean; disabled: boolean; selected: boolean;
  attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null; textContent: string;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  removeAttribute(name: string): void; hasAttribute(name: string): boolean;
  appendChild(node: FakeEl): FakeEl; remove(): void; contains(other: FakeEl | null): boolean;
  focus(options?: unknown): void; click(): void; dispatch(type: string, event?: unknown): void;
  addEventListener(type: string, listener: (event?: unknown) => void): void; removeEventListener(type: string, listener: (event?: unknown) => void): void;
}

const fakeDocument = () => {
  let focused: FakeEl | null = null;
  const within = (outer: FakeEl, inner: FakeEl): boolean => {
    for (let at: FakeEl | null = inner; at !== null; at = at.parent) if (at === outer) return true;
    return false;
  };
  const shown = (el: FakeEl): boolean => {
    for (let at: FakeEl | null = el; at !== null; at = at.parent) {
      if (at.hidden) return false;
      if (at === body) return true;
    }
    return false;
  };
  const element = (tag: string): FakeEl => {
    let own = '';
    const listeners = new Map<string, Array<(event?: unknown) => void>>();
    const el: FakeEl = {
      tag, className: '', hidden: false, tabIndex: 0, type: '', name: '', value: '', checked: false, disabled: false,
      selected: false, attrs: new Map(), children: [], parent: null,
      get textContent() { return own + el.children.map((child) => child.textContent).join(''); },
      set textContent(text: string) {
        own = text;
        for (const child of el.children) {
          child.parent = null;
          if (focused !== null && within(child, focused)) focused = null;
        }
        el.children = [];
      },
      setAttribute: (name, value) => { el.attrs.set(name, value); },
      getAttribute: (name) => el.attrs.get(name) ?? null,
      removeAttribute: (name) => { el.attrs.delete(name); },
      hasAttribute: (name) => el.attrs.has(name),
      appendChild: (node) => {
        node.remove();
        el.children.push(node);
        node.parent = el;
        return node;
      },
      remove: () => {
        const parent = el.parent;
        if (parent === null) return;
        parent.children.splice(parent.children.indexOf(el), 1);
        el.parent = null;
        if (focused !== null && within(el, focused)) focused = null;
      },
      contains: (other) => other !== null && within(el, other),
      // As a browser does: a disabled control takes no focus (a panel that draws one while it saves loses the owner).
      focus: () => { if (shown(el) && !el.disabled) focused = el; },
      click: () => {
        el.focus();
        for (const listener of listeners.get('click') ?? []) listener();
      },
      dispatch: (type, event) => { for (const listener of listeners.get(type) ?? []) listener(event); },
      addEventListener: (type, listener) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
      removeEventListener: (type, listener) => {
        listeners.set(type, (listeners.get(type) ?? []).filter((each) => each !== listener));
      },
    };
    return el;
  };
  const body = element('body');
  const doc = {
    body,
    get activeElement(): FakeEl { return focused !== null && shown(focused) ? focused : body; },
    createElement: element,
    shown,
  };
  return doc;
};

const all = (node: FakeEl): FakeEl[] => [node, ...node.children.flatMap(all)];
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

const SETTINGS: DishAiAutomation = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' };
const COUNTS: AiAutomationPresetCounts = { read: 40, total: 40, more: false, on_its_own: { balanced: 12, cautious: 4, hands_off: 30 } };

/** Part 3's clock: the time a set of notes is chosen, or marked still correct, at. */
const NOW = Date.UTC(2026, 11, 7, 12);

const rig = (options: {
  save?: boolean; settings?: DishAiAutomation; presets?: boolean; knows?: boolean; history?: boolean; works?: 'comments';
  /** Step 4c-2b — the messages its Notify first cells wait for read, and turned on unless `turnOn` is false. */
  messages?: boolean; turnOn?: boolean;
} = {}) => {
  const doc = fakeDocument();
  const reads: Array<{ resolve(value: AiAutomationPresetCounts): void; reject(error: unknown): void }> = [];
  const knowsReads: Array<{ resolve(value: AiAutomationKnowledgeRead): void; reject(error: unknown): void }> = [];
  const saves: Array<{ change: AiAutomationChange; resolve(): void; reject(error: unknown): void }> = [];
  // D-410 slice 10, part 4 — its busiest hour and day, which its limits follow.
  const historyReads: Array<{ resolve(value: AiAutomationLimitsHistory): void; reject(error: unknown): void }> = [];
  // …and the messages its Notify first cells wait for, and each turned on.
  const messageReads: Array<{ resolve(value: AiAutomationDayMessages): void; reject(error: unknown): void }> = [];
  const turnOns: Array<{ timing: AiAutomationDayMessageTiming; resolve(): void; reject(error: unknown): void }> = [];
  const panel = mountAiAutomationSettingsPanel({
    document: doc as unknown as Document, dish_id: 'dsh_desk', called: 'Support desk', settings: options.settings ?? SETTINGS,
    ...(options.works ? { works: options.works } : {}),
    ...(options.presets !== false
      ? { readPresets: () => new Promise<AiAutomationPresetCounts>((resolve, reject) => { reads.push({ resolve, reject }); }) } : {}),
    ...(options.save !== false
      ? { save: (change: AiAutomationChange) => new Promise<void>((resolve, reject) => { saves.push({ change, resolve, reject }); }) } : {}),
    ...(options.knows === true ? {
      readKnowledge: () => new Promise<AiAutomationKnowledgeRead>((resolve, reject) => { knowsReads.push({ resolve, reject }); }),
      now: () => NOW,
    } : {}),
    ...(options.history === true ? {
      readLimitsHistory: () => new Promise<AiAutomationLimitsHistory>((resolve, reject) => { historyReads.push({ resolve, reject }); }),
    } : {}),
    ...(options.messages === true ? {
      readMessages: () => new Promise<AiAutomationDayMessages>((resolve, reject) => { messageReads.push({ resolve, reject }); }),
      ...(options.turnOn !== false ? {
        turnOnMessage: (timing: AiAutomationDayMessageTiming) =>
          new Promise<void>((resolve, reject) => { turnOns.push({ timing, resolve, reject }); }),
      } : {}),
    } : {}),
  });
  const host = panel.host as unknown as FakeEl;
  doc.body.appendChild(host);
  const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
  const choice = (name: string): FakeEl => find((el) => el.getAttribute(AI_AUTOMATION_GRID_CHOICE_ATTR) === name)!;
  const cell = (key: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_GRID_CELL_ATTR) === key);
  const action = (name: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_GRID_ACTION_ATTR) === name);
  const pick = (name: string): void => { const radio = choice(name); radio.checked = true; radio.focus(); radio.dispatch('change'); };
  const set = (key: string, value: string): void => { const list = cell(key)!; list.value = value; list.focus(); list.dispatch('change'); };
  const checked = (): string | undefined => all(host).find((el) => el.getAttribute(AI_AUTOMATION_GRID_CHOICE_ATTR) !== null && el.checked)
    ?.getAttribute(AI_AUTOMATION_GRID_CHOICE_ATTR) ?? undefined;
  /** The table's cells as shown: each row's words, or its lists' values. */
  const table = (): string[][] => {
    const grid = find((el) => el.tag === 'tbody')!;
    return grid.children.map((row) => row.children.slice(1).map((td) => td.children[0]?.tag === 'select' ? `[${td.children[0].value || td.children[0].children.find((option) => option.selected)!.value}]` : td.textContent));
  };
  const text = (): string => host.textContent;
  // Part 2 — who it serves.
  const floor = (): FakeEl => find((el) => el.hasAttribute(AI_AUTOMATION_SENDER_FLOOR_ATTR))!;
  const field = (list: string): FakeEl => find((el) => el.getAttribute(AI_AUTOMATION_SENDER_ADD_ATTR) === list)!;
  const sender = (name: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_SENDER_ACTION_ATTR) === name);
  const toggle = (on: boolean): void => { const box = floor(); box.checked = on; box.focus(); box.dispatch('change'); };
  const type = (list: string, value: string): void => { const input = field(list); input.value = value; input.focus(); input.dispatch('input'); };
  const enter = (list: string): void => { field(list).dispatch('keydown', { key: 'Enter', preventDefault: () => undefined }); };
  // Part 3 — what it knows and reads.
  const knowsAct = (name: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_KNOWS_ACTION_ATTR) === name);
  const chooser = (): FakeEl | undefined => find((el) => el.hasAttribute(AI_AUTOMATION_KNOWS_CHOOSE_ATTR));
  const lookupBox = (op_id: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_KNOWS_LOOKUP_ATTR) === op_id);
  const chooseNote = (memory_id: string): void => { const list = chooser()!; list.value = memory_id; list.focus(); list.dispatch('change'); };
  const allow = (op_id: string, on: boolean): void => { const box = lookupBox(op_id)!; box.checked = on; box.focus(); box.dispatch('change'); };
  return {
    doc, panel, host, reads, saves, choice, cell, action, pick, set, checked, table, text, find, floor, field, sender, toggle, type,
    enter, knowsReads, knowsAct, chooser, lookupBox, chooseNote, allow, historyReads, messageReads, turnOns,
  };
};

afterEach(() => { vi.useRealTimers(); });

describe('D-410 slice 9 — an automation\'s grid, on its own page (ruling 27)', () => {
  it('reviewing a cell that already asks keeps its preset and creates no change to save', () => {
    const h = rig();
    h.panel.reviewCell('important', 4);
    expect(h.checked()).toBe('balanced');
    expect(h.doc.activeElement.getAttribute('data-focus-key')).toBe('cell:important:4');
    expect(h.text()).toContain('Already asks every time');
    expect(h.action('save')).toBeUndefined();
    expect(h.saves).toEqual([]);
  });

  it('offers to tighten a corrected cell without saving or loosening a prohibition', () => {
    const h = rig();
    h.panel.reviewCell('normal', 2);
    expect(h.text()).toContain('Save to apply');
    expect(h.doc.activeElement).toBe(h.cell('normal:2'));
    expect(h.table()[1]).toContain('[ask_every_time]');
    h.set('normal:3', 'not_allowed');
    h.panel.reviewCell('normal', 3);
    expect(h.doc.activeElement).toBe(h.cell('normal:3'));
    expect(h.saves).toEqual([]);
    h.action('save')!.click();
    expect(h.saves[0]?.change).toMatchObject({ grid: { cells: { normal:
      ['auto', 'ask_every_time', 'not_allowed', 'ask_until_learned', 'ask_every_time'] } } });
  });

  it('shows its grid and its choices, each preset with what it would have done in rehearsal', async () => {
    const h = rig();
    expect(h.host.getAttribute(AI_AUTOMATION_SETTINGS_ATTR)).toBe('dsh_desk');
    expect(h.checked()).toBe('balanced');
    expect(h.text()).toContain(W.reading);
    h.reads[0]!.resolve(COUNTS);
    await settle();
    for (const preset of ['balanced', 'cautious', 'hands_off'] as const) expect(h.text()).toContain(aiAutomationPresetRehearsalWords(COUNTS, preset));
    // A preset's cells are words, not lists.
    expect(h.table()[0]).toEqual(['Auto', 'Auto', 'Auto', 'Ask until learned', 'Ask every time']);
    expect(h.table()[3]).toEqual(['Auto', 'Ask every time', 'Ask every time', 'Ask every time', 'Not allowed']);
    expect(h.cell('routine:1')).toBeUndefined();
  });

  it('a preset that only tightens is kept at once, and the owner stays on it', async () => {
    const h = rig();
    h.pick('cautious');
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'grid', grid: { preset: 'cautious' } }]);
    expect(h.text()).not.toContain(W.loosens(1).slice(0, 20));
    h.panel.update({ ...SETTINGS, grid: { preset: 'cautious' } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.checked()).toBe('cautious');
    expect(h.doc.activeElement).toBe(h.choice('cautious'));
  });

  it('a preset that loosens says what each loosened cell allows first; Keep it keeps it, Cancel keeps what it had', async () => {
    const h = rig();
    h.pick('hands_off');
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain(W.loosens(6));
    expect(h.text()).toContain(aiAutomationCellAllows({ incident: 'routine', action: 4, to: 'auto' }));
    expect(h.text()).toContain(aiAutomationCellAllows({ incident: 'critical', action: 5, to: 'ask_every_time' }));
    expect(h.text()).toContain('Routine · Send outside: Ask until learned → Auto. ');
    expect(h.doc.activeElement).toBe(h.action('keep'));
    // Shown while it is weighed: the cells it would have.
    expect(h.table()[1]).toEqual(['Auto', 'Auto', 'Auto', 'Notify first', 'Ask every time']);
    h.action('cancel')!.click();
    expect(h.saves).toEqual([]);
    expect(h.checked()).toBe('balanced');
    expect(h.table()[1]).toEqual(['Auto', 'Auto', 'Ask until learned', 'Ask until learned', 'Ask every time']);
    h.pick('hands_off');
    h.action('keep')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'grid', grid: { preset: 'hands_off' } }]);
    expect(h.action('keep')!.getAttribute('aria-busy')).toBe('true');
    h.panel.update({ ...SETTINGS, grid: { preset: 'hands_off' } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.checked()).toBe('hands_off');
    expect(h.action('keep')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.choice('hands_off'));
  });

  it('Custom starts from the cells it has; a tightened cell saves at once, a loosened one says what it allows', async () => {
    const h = rig();
    h.pick('custom');
    expect(h.table()[0]).toEqual(['[auto]', '[auto]', '[auto]', '[ask_until_learned]', '[ask_every_time]']);
    expect(h.cell('critical:5')!.getAttribute('aria-label')).toBe('Critical cases, Pay, delete');
    // One cell tightened: the owner is kept on that cell's list, drawn again.
    h.set('normal:2', 'ask_every_time');
    expect(h.doc.activeElement).toBe(h.cell('normal:2'));
    expect(h.find((el) => el.className === 'ai-settings-changed')).toBeDefined();
    h.action('save')!.click();
    const tightened = { ...GRID_PRESETS.balanced, normal: ['auto', 'ask_every_time', 'ask_until_learned', 'ask_until_learned', 'ask_every_time'] } as GridCells;
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'grid', grid: { preset: 'custom', cells: tightened } }]);
    h.panel.update({ ...SETTINGS, grid: { preset: 'custom', cells: tightened } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.checked()).toBe('custom');
    // Kept Custom stays lists; a cell loosened asks first, naming it.
    h.set('critical:5', 'auto');
    h.action('save')!.click();
    expect(h.saves).toHaveLength(1);
    expect(h.text()).toContain(W.loosens(1));
    expect(h.text()).toContain('Critical · Pay, delete: Not allowed → Auto. ');
    expect(h.text()).toContain(aiAutomationCellAllows({ incident: 'critical', action: 5, to: 'auto' }));
    h.action('keep')!.click();
    expect(h.saves[1]!.change).toEqual({ kind: 'grid', grid: { preset: 'custom', cells: { ...tightened, critical: ['auto', 'ask_every_time', 'ask_every_time', 'ask_every_time', 'auto'] } } });
  });

  it('a cell put back as it was is no change: nothing to save', () => {
    const h = rig({ settings: { ...SETTINGS, grid: { preset: 'custom', cells: GRID_PRESETS.cautious } } });
    expect(h.checked()).toBe('custom');
    expect(h.action('save')!.getAttribute('aria-disabled')).toBe('true');
    h.set('routine:3', 'auto');
    expect(h.action('save')!.hasAttribute('aria-disabled')).toBe(false);
    expect(h.action('cancel')).toBeDefined();
    h.set('routine:3', 'ask_until_learned');
    expect(h.action('save')!.getAttribute('aria-disabled')).toBe('true');
    // Nothing to cancel either.
    expect(h.action('cancel')).toBeUndefined();
    h.action('save')!.click();
    expect(h.saves).toEqual([]);
  });

  it('a refusal is said, and the choice stays to keep again; a change cancelled in Recued\'s warning changes nothing', async () => {
    const h = rig();
    h.pick('hands_off');
    h.action('keep')!.click();
    const refusal = new RpcError('bad_request', 'ai_automation.grid must be a preset or a full grid of cells');
    h.saves[0]!.reject(refusal);
    await settle();
    expect(h.text()).toContain(`${W.failed}: ${classifyRpcError(refusal).copy}`);
    expect(h.checked()).toBe('hands_off');
    expect(h.doc.activeElement).toBe(h.action('keep'));
    h.action('keep')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(h.text()).not.toContain(W.failed);
    expect(h.checked()).toBe('balanced');
  });

  it('an older server shows no rehearsal; a read that failed says so', async () => {
    const older = rig();
    older.reads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.rehearsal.presets'));
    await settle();
    expect(older.text()).not.toContain(W.reading);
    expect(older.text()).not.toContain('In rehearsal it would have');
    const failed = rig();
    failed.reads[0]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(failed.text()).toContain(W.unread);
  });

  it('read again a short while after a case changes, and again when its page opens; disposed, nothing more', async () => {
    vi.useFakeTimers();
    const h = rig();
    h.reads[0]!.resolve(COUNTS);
    await settle();
    h.panel.changed();
    h.panel.changed();
    expect(h.reads).toHaveLength(1);
    vi.advanceTimersByTime(AI_AUTOMATION_SETTINGS_AGAIN_MS);
    expect(h.reads).toHaveLength(2);
    h.reads[1]!.resolve({ ...COUNTS, on_its_own: { balanced: 13, cautious: 4, hands_off: 31 } });
    await settle();
    expect(h.text()).toContain('would have made 13 of its 40 calls');
    h.panel.refresh();
    expect(h.reads).toHaveLength(3);
    h.panel.changed();
    h.panel.dispose();
    vi.advanceTimersByTime(AI_AUTOMATION_SETTINGS_AGAIN_MS * 2);
    expect(h.reads).toHaveLength(3);
    expect(h.host.parent).toBeNull();
  });

  it('a page that cannot change it shows it only; a change made elsewhere is shown', () => {
    const h = rig({ save: false, presets: false });
    expect(h.choice('balanced').disabled).toBe(true);
    expect(h.text()).toContain(W.readOnly);
    expect(h.text()).not.toContain('In rehearsal it would have');
    h.panel.update({ ...SETTINGS, grid: { preset: 'cautious' } });
    expect(h.checked()).toBe('cautious');
    expect(h.table()[1]).toEqual(['Auto', 'Ask until learned', 'Ask every time', 'Ask every time', 'Ask every time']);
  });

  it('keeps its own styles: a phone stacks each row\'s cells with its column\'s words, and its controls reach 44px', () => {
    expect(AI_AUTOMATION_SETTINGS_STYLES).toMatch(/@media \(max-width: 640px\)[\s\S]*\.ai-settings-grid td::before \{ content: attr\(data-label\);/u);
    expect(AI_AUTOMATION_SETTINGS_STYLES).toMatch(/@media \(max-width: 640px\)[\s\S]*\.ai-settings-button \{ min-height: 44px; \}/u);
  });
});

describe('D-410 slice 9, part 2 — who it serves, on its own page (§2; ruling 27)', () => {
  const LISTED: DishAiAutomation = { ...SETTINGS, new_sender_floor: true, important: ['@vip.example'], blocked: ['@spam.example'] };

  it('shows the floor and each list as kept, with a way to take each entry off and a field to add one', () => {
    const h = rig({ settings: LISTED });
    expect(h.floor().checked).toBe(true);
    expect(h.text()).toContain(SW.floorOn);
    expect(h.text()).toContain('@vip.example');
    expect(h.sender('remove:important:@vip.example')!.getAttribute('aria-label')).toBe('Remove @vip.example from important senders');
    expect(h.sender('remove:blocked:@spam.example')).toBeDefined();
    const bare = rig();
    expect(bare.floor().checked).toBe(false);
    expect(bare.text()).toContain(SW.floorOff);
    expect(bare.text()).toContain(SW.none);
  });

  it('the floor turned on, or a sender added to either list, is kept at once; an entry is read as the settings keep it', async () => {
    const h = rig();
    h.toggle(true);
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'new-sender-floor', on: true }]);
    h.panel.update({ ...SETTINGS, new_sender_floor: true });
    h.saves[0]!.resolve();
    await settle();
    expect(h.doc.activeElement).toBe(h.floor());
    h.type('important', ' @VIP.Example ');
    h.enter('important');
    expect(h.saves[1]!.change).toEqual({ kind: 'sender-list', list: 'important', entries: ['@vip.example'] });
    h.panel.update({ ...SETTINGS, new_sender_floor: true, important: ['@vip.example'] });
    h.saves[1]!.resolve();
    await settle();
    // Added: the field is empty again, and the owner is still on it.
    expect(h.field('important').value).toBe('');
    expect(h.doc.activeElement).toBe(h.field('important'));
    h.type('blocked', '@spam.example');
    h.sender('add:blocked')!.click();
    expect(h.saves[2]!.change).toEqual({ kind: 'sender-list', list: 'blocked', entries: ['@spam.example'] });
  });

  it('what is not an address or an @domain is said, and left as typed; one listed already adds nothing', () => {
    const h = rig({ settings: LISTED });
    h.type('important', 'ana at shop');
    h.enter('important');
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain(SW.invalid);
    expect(h.field('important').value).toBe('ana at shop');
    expect(h.doc.activeElement).toBe(h.field('important'));
    // Typing again takes the message away, the owner staying where they are.
    const typing = h.field('important');
    h.type('important', 'ana@');
    expect(h.text()).not.toContain(SW.invalid);
    expect(h.field('important')).toBe(typing);
    h.type('important', '@VIP.example');
    h.enter('important');
    expect(h.saves).toEqual([]);
    expect(h.text()).not.toContain(SW.invalid);
    expect(h.field('important').value).toBe('');
    const full = rig({ settings: { ...SETTINGS, blocked: Array.from({ length: AI_AUTOMATION_LIST_MAX }, (_, i) => `p${String(i)}@shop.example`) } });
    full.type('blocked', 'one@more.example');
    full.enter('blocked');
    expect(full.saves).toEqual([]);
    expect(full.text()).toContain(SW.full(AI_AUTOMATION_LIST_MAX));
  });

  it('the floor turned off, or a sender taken off either list, says what that lets its AI do first; Cancel keeps all', async () => {
    const h = rig({ settings: LISTED });
    h.toggle(false);
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain(W.sendersAsk);
    expect(h.text()).toContain('A new sender\'s case is no longer at least Normal');
    // While it is weighed, the box shows what it would be.
    expect(h.floor().checked).toBe(false);
    expect(h.doc.activeElement).toBe(h.sender('keep'));
    h.sender('cancel')!.click();
    expect(h.saves).toEqual([]);
    expect(h.floor().checked).toBe(true);
    expect(h.doc.activeElement).toBe(h.floor());
    h.sender('remove:important:@vip.example')!.click();
    expect(h.text()).toContain('No longer at least Important: @vip.example. Their cases are ranked by what they write.');
    h.sender('keep')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'sender-list', list: 'important', entries: [] }]);
    h.panel.update({ ...LISTED, important: undefined });
    h.saves[0]!.resolve();
    await settle();
    expect(h.sender('keep')).toBeUndefined();
    // The one taken off is gone; the owner is put on its list's field.
    expect(h.sender('remove:important:@vip.example')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.field('important'));
    h.sender('remove:blocked:@spam.example')!.click();
    expect(h.text()).toContain('No longer blocked: @spam.example. Its AI works their mail as anyone\'s.');
  });

  it('a refusal is said and the ask stays; a change cancelled in Recued\'s warning changes nothing', async () => {
    const h = rig({ settings: LISTED });
    h.sender('remove:blocked:@spam.example')!.click();
    h.sender('keep')!.click();
    const refusal = new RpcError('bad_request', 'ai_automation.blocked holds an entry that is neither an address nor an @domain');
    h.saves[0]!.reject(refusal);
    await settle();
    expect(h.text()).toContain(`${W.sendersFailed}: ${classifyRpcError(refusal).copy}`);
    expect(h.sender('keep')).toBeDefined();
    h.sender('keep')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(h.sender('keep')).toBeUndefined();
    expect(h.text()).not.toContain(W.sendersFailed);
    expect(h.sender('remove:blocked:@spam.example')).toBeDefined();
  });

  it('an entry the owner was on, gone in a change made elsewhere, leaves them on its list\'s field', () => {
    const h = rig({ settings: LISTED });
    h.sender('remove:blocked:@spam.example')!.focus();
    h.panel.update({ ...LISTED, blocked: undefined });
    expect(h.sender('remove:blocked:@spam.example')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.field('blocked'));
  });

  it('a page that cannot change it shows who it serves, with nothing to press', () => {
    const h = rig({ save: false, settings: LISTED });
    expect(h.floor().disabled).toBe(true);
    expect(h.field('important').disabled).toBe(true);
    h.sender('remove:important:@vip.example')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
  });
});

describe('D-410 slice 9, part 3 — what it knows and reads, on its own page (§6; ruling 27)', () => {
  const ORDERS = 'recued-core/shopify.order.search';
  const CUSTOMER = 'recued-core/shopify.customer.search';
  const REVIEWED = Date.UTC(2026, 8, 1, 12);
  const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const KNOWING: DishAiAutomation = {
    ...SETTINGS, knowledge: { memory_ids: ['umem_prices', 'umem_returns', 'umem_old'], reviewed_at: REVIEWED }, reach: { lookups: [ORDERS] },
  };
  const READ: AiAutomationKnowledgeRead = {
    notes: [{ memory_id: 'umem_prices', title: 'Prices 2026' }, { memory_id: 'umem_returns', title: 'Returns policy' }],
    gone: ['umem_old'],
    others: [{ memory_id: 'umem_hours', title: 'Opening hours' }, { memory_id: 'umem_ship', title: 'Shipping' }],
    lookups: [
      { op_id: ORDERS, finds: 'their Shopify orders', app: 'Shopify', installed: true },
      { op_id: CUSTOMER, finds: 'their Shopify customer record', app: 'Shopify', installed: false },
    ],
  };
  const read = async (settings: DishAiAutomation = KNOWING, answer: AiAutomationKnowledgeRead = READ, save = true) => {
    const h = rig({ settings, knows: true, save });
    h.knowsReads[0]!.resolve(answer);
    await settle();
    return h;
  };
  const options = (h: ReturnType<typeof rig>): string[] => h.chooser()!.children.map((option) => option.textContent);

  it('reads its notes by title, says those it can no longer read and when they were reviewed, and offers the owner\'s others', async () => {
    const h = rig({ settings: KNOWING, knows: true });
    expect(h.text()).toContain(K.reading);
    h.knowsReads[0]!.resolve(READ);
    await settle();
    expect(h.text()).not.toContain(K.reading);
    expect(h.knowsAct('remove:umem_prices')!.getAttribute('aria-label')).toBe('Remove “Prices 2026” from its notes');
    expect(h.text()).toContain('Returns policy');
    expect(h.knowsAct('remove:umem_old')).toBeUndefined();
    expect(h.text()).toContain(K.gone(1));
    expect(h.text()).toContain(K.reviewedOn(day(REVIEWED)));
    expect(options(h)).toEqual([K.choose, 'Opening hours', 'Shipping']);
    expect(h.lookupBox(ORDERS)!.checked).toBe(true);
    expect(h.lookupBox(CUSTOMER)!.checked).toBe(false);
    expect(h.text()).toContain(K.lookup('their Shopify customer record'));
    // Only the lookup whose app is not installed says so; one whose app could not be read says that instead.
    expect(h.text().split(K.notInstalled('Shopify'))).toHaveLength(2);
    expect(h.text()).not.toContain(K.installUnread);
    const unread = await read(KNOWING, { ...READ, lookups: [{ ...READ.lookups[0]!, installed: null }, READ.lookups[1]!] });
    expect(unread.text()).toContain(K.installUnread);
    expect(unread.text().split(K.notInstalled('Shopify'))).toHaveLength(2);
    expect(h.find((el) => el.getAttribute(AI_AUTOMATION_KNOWS_ATTR) === 'notes')).toBeDefined();
  });

  it('offers public notes for YouTube, without sender lookups or a grid', async () => {
    const h = rig({ knows: true, works: 'comments', presets: false });
    h.knowsReads[0]!.resolve(READ);
    await settle();
    expect(h.text()).toContain('share publicly');
    expect(h.text()).not.toContain('Shopify');
    expect(h.text()).not.toContain('Balanced');
    h.chooseNote('umem_hours');
    h.knowsAct('add')!.click();
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain('It may quote “Opening hours” in public YouTube replies.');
    h.knowsAct('keep')!.click();
    expect(h.saves[0]?.change).toEqual({ kind: 'notes', memory_ids: ['umem_hours'], at: NOW });
  });

  it('a note added says first that it may be quoted to anyone, and is kept on Keep it; its titles are read again', async () => {
    const h = await read();
    // Nothing chosen: nothing to add.
    h.knowsAct('add')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
    h.chooseNote('umem_hours');
    h.knowsAct('add')!.click();
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain('It may quote “Opening hours” to anyone who writes.');
    expect(h.doc.activeElement).toBe(h.knowsAct('keep'));
    // The ask is under the notes, not the lookups.
    const notes = h.find((el) => el.getAttribute(AI_AUTOMATION_KNOWS_ATTR) === 'notes')!;
    expect(notes.parent!.children[notes.parent!.children.indexOf(notes) + 1]!.className).toBe('ai-settings-confirm');
    h.knowsAct('keep')!.click();
    const added = ['umem_prices', 'umem_returns', 'umem_old', 'umem_hours'];
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notes', memory_ids: added, at: NOW }]);
    h.panel.update({ ...KNOWING, knowledge: { memory_ids: added, reviewed_at: REVIEWED } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.knowsAct('keep')).toBeUndefined();
    expect(h.knowsReads).toHaveLength(2);
    // Until they are read again, the one added keeps the title it was offered by.
    expect(h.knowsAct('remove:umem_hours')!.getAttribute('aria-label')).toBe('Remove “Opening hours” from its notes');
    expect(options(h)).toEqual([K.choose, 'Shipping']);
    expect(h.doc.activeElement).toBe(h.chooser());
  });

  it('a note taken off, those it can no longer read taken off, and Still correct are kept at once', async () => {
    const h = await read();
    h.knowsAct('remove:umem_prices')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
    expect(h.saves[0]!.change).toEqual({ kind: 'notes', memory_ids: ['umem_returns', 'umem_old'], at: NOW });
    h.panel.update({ ...KNOWING, knowledge: { memory_ids: ['umem_returns', 'umem_old'], reviewed_at: REVIEWED } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.knowsAct('remove:umem_prices')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.chooser());
    h.knowsAct('gone')!.click();
    expect(h.saves[1]!.change).toEqual({ kind: 'notes', memory_ids: ['umem_returns'], at: NOW });
    h.panel.update({ ...KNOWING, knowledge: { memory_ids: ['umem_returns'], reviewed_at: REVIEWED } });
    h.saves[1]!.resolve();
    await settle();
    expect(h.text()).not.toContain(K.gone(1));
    h.knowsAct('reviewed')!.click();
    expect(h.saves[2]!.change).toEqual({ kind: 'notes-reviewed', at: NOW });
    expect(h.text()).not.toContain(W.sendersAsk);
    h.panel.update({ ...KNOWING, knowledge: { memory_ids: ['umem_returns'], reviewed_at: NOW } });
    h.saves[2]!.resolve();
    await settle();
    expect(h.text()).toContain(K.reviewedOn(day(NOW)));
    expect(h.doc.activeElement).toBe(h.knowsAct('reviewed'));
  });

  it('the only note taken off, with no other to add, leaves the owner on its first lookup', async () => {
    const h = await read({ ...SETTINGS, knowledge: { memory_ids: ['umem_prices'] } }, { ...READ, notes: [READ.notes[0]!], gone: [], others: [] });
    h.knowsAct('remove:umem_prices')!.click();
    h.panel.update(SETTINGS);
    h.saves[0]!.resolve();
    await settle();
    expect(h.chooser()).toBeUndefined();
    expect(h.knowsAct('reviewed')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.lookupBox(ORDERS));
  });

  it('a lookup allowed says first what it reads, its box showing it while it is weighed; one taken off is kept at once', async () => {
    const h = await read();
    h.allow(CUSTOMER, true);
    expect(h.saves).toEqual([]);
    expect(h.text()).toContain('It reads their Shopify customer record for a sender whose mail passed its check.');
    expect(h.lookupBox(CUSTOMER)!.checked).toBe(true);
    const lookups = h.find((el) => el.getAttribute(AI_AUTOMATION_KNOWS_ATTR) === 'lookups')!;
    expect(lookups.parent!.children[lookups.parent!.children.indexOf(lookups) + 1]!.className).toBe('ai-settings-confirm');
    h.knowsAct('cancel')!.click();
    expect(h.lookupBox(CUSTOMER)!.checked).toBe(false);
    expect(h.doc.activeElement).toBe(h.lookupBox(CUSTOMER));
    h.allow(CUSTOMER, true);
    h.knowsAct('keep')!.click();
    expect(h.saves[0]!.change).toEqual({ kind: 'lookups', lookups: [ORDERS, CUSTOMER] });
    h.panel.update({ ...KNOWING, reach: { lookups: [ORDERS, CUSTOMER] } });
    h.saves[0]!.resolve();
    await settle();
    expect(h.doc.activeElement).toBe(h.lookupBox(CUSTOMER));
    h.allow(ORDERS, false);
    expect(h.saves[1]!.change).toEqual({ kind: 'lookups', lookups: [CUSTOMER] });
    expect(h.text()).not.toContain(W.sendersAsk);
  });

  it('with none of its notes, says it answers from the email alone; a set chosen whole, and where to write one when there are none', async () => {
    const empty = await read(SETTINGS, { notes: [], gone: [], others: [], lookups: READ.lookups });
    expect(empty.text()).toContain(K.none);
    expect(empty.text()).toContain(K.noNotes);
    expect(empty.chooser()).toBeUndefined();
    expect(empty.knowsAct('reviewed')).toBeUndefined();
    const some = await read(SETTINGS, { ...READ, notes: [], gone: [] });
    some.chooseNote('umem_ship');
    some.knowsAct('add')!.click();
    some.knowsAct('keep')!.click();
    expect(some.saves[0]!.change).toEqual({ kind: 'notes', memory_ids: ['umem_ship'], at: NOW });
    const never = await read({ ...SETTINGS, knowledge: { memory_ids: ['umem_prices'] } });
    expect(never.text()).toContain(K.reviewedNever);
    const every = await read({ ...SETTINGS, knowledge: { memory_ids: ['umem_prices'] } }, { ...READ, others: [] });
    expect(every.text()).toContain(K.noOthers);
  });

  it('holding the most notes it reads, offers no more', async () => {
    const ids = Array.from({ length: AI_AUTOMATION_KNOWLEDGE_MAX }, (_, i) => `umem_${String(i)}`);
    const h = await read({ ...SETTINGS, knowledge: { memory_ids: ids } }, { ...READ, notes: ids.map((memory_id) => ({ memory_id, title: memory_id })), gone: [] });
    expect(h.text()).toContain(K.full(AI_AUTOMATION_KNOWLEDGE_MAX));
    expect(h.knowsAct('add')!.getAttribute('aria-disabled')).toBe('true');
    h.chooseNote('umem_hours');
    h.knowsAct('add')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
  });

  it('a read that failed says so and can be tried again; once read, a failure keeps it; an older server shows none of it', async () => {
    const h = rig({ settings: KNOWING, knows: true });
    h.knowsReads[0]!.reject(new RpcError('internal', 'Recued could not read its notes'));
    await settle();
    expect(h.text()).toContain(K.unread);
    h.knowsAct('retry')!.click();
    expect(h.text()).toContain(K.reading);
    expect(h.doc.activeElement).toBe(h.find((el) => el.getAttribute('data-focus-key') === 'knows:heading'));
    expect(h.knowsReads).toHaveLength(2);
    h.knowsReads[1]!.resolve(READ);
    await settle();
    expect(h.text()).toContain('Prices 2026');
    h.panel.refresh();
    expect(h.knowsReads).toHaveLength(3);
    h.knowsReads[2]!.reject(new RpcError('internal', 'again'));
    await settle();
    expect(h.text()).toContain('Prices 2026');
    expect(h.text()).not.toContain(K.unread);
    const older = rig({ settings: KNOWING, knows: true });
    older.knowsReads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.knowledge.read'));
    await settle();
    expect(older.text()).not.toContain(K.heading);
    expect(older.text()).toContain(W.gridHeading);
  });

  it('a refusal is said and the ask stays; a change cancelled in Recued\'s warning changes nothing', async () => {
    const h = await read();
    h.chooseNote('umem_hours');
    h.knowsAct('add')!.click();
    h.knowsAct('keep')!.click();
    const refusal = new RpcError('bad_request', 'ai_automation.knowledge holds at most 50 note ids');
    h.saves[0]!.reject(refusal);
    await settle();
    expect(h.text()).toContain(`${W.knowsFailed}: ${classifyRpcError(refusal).copy}`);
    expect(h.knowsAct('keep')).toBeDefined();
    h.knowsAct('keep')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(h.knowsAct('keep')).toBeUndefined();
    expect(h.text()).not.toContain(W.knowsFailed);
    expect(options(h)).toEqual([K.choose, 'Opening hours', 'Shipping']);
  });

  it('a note the owner was on, taken off elsewhere, leaves them on the list to add from; one added elsewhere is read again', async () => {
    const h = await read();
    h.knowsAct('remove:umem_prices')!.focus();
    h.panel.update({ ...KNOWING, knowledge: { memory_ids: ['umem_returns', 'umem_old', 'umem_new'], reviewed_at: REVIEWED } });
    expect(h.knowsAct('remove:umem_prices')).toBeUndefined();
    expect(h.doc.activeElement).toBe(h.chooser());
    expect(h.text()).toContain(K.someNote);
    expect(h.knowsReads).toHaveLength(2);
    h.knowsReads[1]!.resolve({ ...READ, notes: [{ memory_id: 'umem_returns', title: 'Returns policy' }, { memory_id: 'umem_new', title: 'Gift cards' }] });
    await settle();
    expect(h.text()).toContain('Gift cards');
    expect(h.text()).not.toContain(K.someNote);
  });

  it('a page that cannot change it shows what it knows and reads, with nothing to press but Try again', async () => {
    const h = await read(KNOWING, READ, false);
    expect(h.chooser()!.disabled).toBe(true);
    expect(h.lookupBox(CUSTOMER)!.disabled).toBe(true);
    expect(h.knowsAct('reviewed')!.getAttribute('aria-disabled')).toBe('true');
    h.knowsAct('reviewed')!.click();
    h.knowsAct('remove:umem_prices')!.click();
    h.chooseNote('umem_hours');
    h.knowsAct('add')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
    expect(h.text()).toContain('Prices 2026');
    // Reading is not changing: a read that failed can be tried again.
    const failed = rig({ settings: KNOWING, knows: true, save: false });
    failed.knowsReads[0]!.reject(new RpcError('internal', 'Recued could not read its notes'));
    await settle();
    expect(failed.knowsAct('retry')!.hasAttribute('aria-disabled')).toBe(false);
    failed.knowsAct('retry')!.click();
    expect(failed.knowsReads).toHaveLength(2);
  });
});

describe('D-410 slice 9\'s other half, its last part — held while another write of its dish is in flight (ruling 27)', () => {
  it('keeps nothing while held, and puts the owner back on the control they were on once it is not', () => {
    const h = rig({ settings: { ...SETTINGS, important: ['@vip.example'] } });
    // A loosening choice, asked first.
    h.pick('hands_off');
    expect(h.action('keep')).toBeDefined();
    h.action('keep')!.focus();
    h.panel.hold(true);
    expect(h.choice('cautious').disabled).toBe(true);
    expect(h.floor().disabled).toBe(true);
    expect(h.field('important').disabled).toBe(true);
    expect(h.action('keep')!.getAttribute('aria-disabled')).toBe('true');
    expect(h.sender('remove:important:@vip.example')!.getAttribute('aria-disabled')).toBe('true');
    h.action('keep')!.click();
    // Nor is the ask closed under the write: Cancel waits as Keep it does.
    h.action('cancel')!.click();
    expect(h.action('keep')).toBeDefined();
    h.sender('remove:important:@vip.example')!.click();
    h.toggle(true);
    expect(h.saves).toEqual([]);
    expect(h.text()).not.toContain(W.sendersAsk);
    expect(h.panel.hasInFlightWork()).toBe(false);
    // A control held is disabled, which a browser takes the focus from; the page says it holds on each redraw, which
    // does not move where the owner is put back. Once it is not held, they are.
    h.doc.body.focus();
    h.panel.hold(true);
    h.panel.hold(false);
    expect(h.choice('cautious').disabled).toBe(false);
    expect(h.doc.activeElement).toBe(h.action('keep'));
    h.action('keep')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'grid', grid: { preset: 'hands_off' } }]);
  });

  it('a change that would be kept at once, to its grid, its notes or its lookups, waits too', async () => {
    const ORDERS = 'recued-core/shopify.order.search';
    const h = rig({ settings: { ...SETTINGS, knowledge: { memory_ids: ['umem_prices'] }, reach: { lookups: [ORDERS] } }, knows: true });
    h.knowsReads[0]!.resolve({
      notes: [{ memory_id: 'umem_prices', title: 'Prices 2026' }], gone: [], others: [{ memory_id: 'umem_hours', title: 'Opening hours' }],
      lookups: [{ op_id: ORDERS, finds: 'their Shopify orders', app: 'Shopify', installed: true }],
    });
    await settle();
    h.chooseNote('umem_hours');
    h.panel.hold(true);
    // One that would ask first does not open its ask.
    h.knowsAct('add')!.click();
    expect(h.text()).not.toContain(W.sendersAsk);
    expect(h.lookupBox(ORDERS)!.disabled).toBe(true);
    // Each tightens, so each would go at once.
    h.pick('cautious');
    h.allow(ORDERS, false);
    h.knowsAct('reviewed')!.click();
    h.knowsAct('remove:umem_prices')!.click();
    expect(h.saves).toEqual([]);
    h.panel.hold(false);
    h.knowsAct('reviewed')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notes-reviewed', at: NOW }]);
  });
});

describe('D-410 part 5d, step 4c — which orders a paid-documents automation works (§7.6)', () => {
  const OFFERS = [
    { offer_id: 'consult', kind: 'service', display_name: 'A call', state: 'active' },
    { offer_id: 'brief', kind: 'document', display_name: 'One research brief', state: 'active' },
    { offer_id: 'old', kind: 'document', display_name: 'Old report', state: 'archived' },
    { offer_id: 'audit', kind: 'document', display_name: 'An audit', state: 'draft' },
  ] as const;
  const paid = (options: { settings?: DishAiAutomation; offers?: false; shared?: () => readonly string[]; save?: false } = {}) => {
    const doc = fakeDocument();
    const saves: AiAutomationChange[] = [];
    const pending: Array<{ resolve(): void; reject(error: unknown): void }> = [];
    let answer: { resolve(value: readonly unknown[]): void; reject(error: unknown): void } | undefined;
    const knows = vi.fn(async () => { throw new Error('not read'); });
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_docs', called: 'Paid briefs',
      settings: options.settings ?? { switched_over: true, grid: { preset: 'balanced' } },
      works: 'paid_documents',
      ...(options.offers !== false
        ? { readOffers: () => new Promise<never>((resolve, reject) => { answer = { resolve: resolve as never, reject }; }) } : {}),
      ...(options.shared !== undefined ? { shared: options.shared } : {}),
      readKnowledge: knows as never,
      ...(options.save !== false ? {
        save: (change: AiAutomationChange) => new Promise<void>((resolve, reject) => { saves.push(change); pending.push({ resolve, reject }); }),
      } : {}),
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
    const select = (): FakeEl => find((el) => el.hasAttribute(AI_AUTOMATION_OFFER_ATTR))!;
    return {
      doc, panel, host, saves, pending, knows, select, find,
      offers: async (value: readonly unknown[] = OFFERS) => { answer!.resolve(value); await settle(); },
      fail: async () => { answer!.reject(new Error('down')); await settle(); },
      listed: (): Array<[string, string, boolean]> => select().children.map((option) => [option.value, option.textContent, option.selected]),
      choose: (value: string): void => { const list = select(); list.value = value; list.focus(); list.dispatch('change'); },
      text: (): string => host.textContent,
      shared: (): FakeEl | undefined => find((el) => el.hasAttribute(AI_AUTOMATION_ORDERS_SHARED_ATTR)),
    };
  };
  it('D-410 slice 12d — a store-orders automation\'s: its grid, said to decide nothing yet, and nothing of email or offers', () => {
    const doc = fakeDocument();
    const knows = vi.fn(async () => { throw new Error('not read'); });
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_shop', called: 'Shop orders',
      settings: { switched_over: true, grid: { preset: 'balanced' } }, works: 'store_orders', readKnowledge: knows as never,
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    const text = host.textContent;
    // It acts on no order, so it has no grid to set.
    expect(text).not.toContain(W.gridHeading);
    expect(text).toContain(W.storeOrdersGrid);
    expect(text).not.toContain(W.ordersHeading);
    expect(all(host).find((el) => el.hasAttribute(AI_AUTOMATION_SENDER_FLOOR_ATTR))).toBeUndefined();
    expect(all(host).find((el) => el.hasAttribute(AI_AUTOMATION_KNOWS_ATTR))).toBeUndefined();
    expect(knows).not.toHaveBeenCalled();
    panel.dispose();
  });

  it('shows its grid and which orders it works, and none of an email automation\'s senders, notes or lookups', async () => {
    const rig = paid();
    await rig.offers();
    expect(rig.text()).toContain(W.gridHeading);
    expect(rig.text()).toContain(W.ordersHeading);
    expect(rig.text()).toContain(W.ordersLead);
    expect(rig.find((el) => el.hasAttribute(AI_AUTOMATION_ORDERS_ATTR))).toBeDefined();
    expect(rig.find((el) => el.hasAttribute(AI_AUTOMATION_SENDER_FLOOR_ATTR))).toBeUndefined();
    expect(rig.find((el) => el.hasAttribute(AI_AUTOMATION_KNOWS_ATTR))).toBeUndefined();
    expect(rig.knows).not.toHaveBeenCalled();
  });

  it('lists its document offers not archived, by name, after every offer no other names; the one it names is chosen', async () => {
    const rig = paid({ settings: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } } });
    await rig.offers();
    expect(rig.listed()).toEqual([['', W.ordersEvery, false], ['audit', 'An audit', false], ['brief', 'One research brief', true]]);
  });

  it('while reading, and when the read failed, it shows the offer it names as kept; one no longer listed says so', async () => {
    const reading = paid({ settings: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } } });
    expect(reading.text()).toContain(W.ordersReading);
    expect(reading.listed().at(-1)).toEqual(['brief', W.ordersKept, true]);
    await reading.fail();
    expect(reading.text()).toContain(W.ordersUnread);
    expect(reading.listed().at(-1)).toEqual(['brief', W.ordersKept, true]);
    const gone = paid({ settings: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'gone' } } });
    await gone.offers();
    expect(gone.listed().at(-1)).toEqual(['gone', W.ordersGone, true]);
  });

  it('an offer chosen is kept at once, the list held meanwhile, and the owner stays on it; every offer takes the setting away', async () => {
    const rig = paid();
    await rig.offers();
    rig.choose('brief');
    await settle();
    expect(rig.saves).toEqual([{ kind: 'paid-documents-offer', offer_id: 'brief' }]);
    expect(rig.select().disabled).toBe(true);
    // A second choice while the first is being kept is not sent.
    rig.choose('audit');
    await settle();
    expect(rig.saves).toHaveLength(1);
    rig.pending[0]!.resolve();
    await settle();
    expect(rig.select().disabled).toBe(false);
    expect(rig.doc.activeElement).toBe(rig.select());
    rig.choose('');
    await settle();
    expect(rig.saves[1]).toEqual({ kind: 'paid-documents-offer' });
  });

  it('a refusal is said, and the offer it names stays chosen; a change cancelled in Recued\'s warning says nothing', async () => {
    const rig = paid({ settings: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } } });
    await rig.offers();
    rig.choose('audit');
    await settle();
    rig.pending[0]!.reject(Object.assign(new Error('nope'), { code: 'invalid_params' }));
    await settle();
    expect(rig.text()).toContain(`${W.ordersFailed}: ${classifyRpcError(Object.assign(new Error('nope'), { code: 'invalid_params' })).copy}`);
    expect(rig.listed().find(([, , selected]) => selected)?.[0]).toBe('brief');
    rig.choose('');
    await settle();
    rig.pending[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(rig.text()).not.toContain(W.ordersFailed);
  });

  it('its page opened again reads its offers again: one added since is listed', async () => {
    const rig = paid();
    await rig.offers();
    rig.panel.refresh();
    await rig.offers([...OFFERS, { offer_id: 'fresh', kind: 'document', display_name: 'A new brief', state: 'active' }]);
    expect(rig.listed().map(([value]) => value)).toEqual(['', 'fresh', 'audit', 'brief']);
  });

  it('a page that cannot change it shows the offer it names, with nothing to press', async () => {
    const rig = paid({ save: false, settings: { switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } } });
    await rig.offers();
    expect(rig.select().disabled).toBe(true);
    expect(rig.listed().find(([, , selected]) => selected)?.[0]).toBe('brief');
  });

  it('another automation working the same orders is said, naming it and the offer; a change to it is shown at the next update', async () => {
    let others: readonly string[] = ['Second desk'];
    const settings: DishAiAutomation = { switched_over: true, grid: { preset: 'balanced' } };
    const rig = paid({ settings, shared: () => others });
    await rig.offers();
    expect(rig.shared()?.textContent).toBe(W.ordersShared(['Second desk'], undefined));
    expect(rig.shared()?.textContent).toContain('“Second desk” works every offer no automation names too.');
    // The other names another offer now: the same settings here, and the warning goes.
    others = [];
    rig.panel.update(settings);
    expect(rig.shared()).toBeUndefined();
    const named = paid({ settings: { ...settings, paid_documents: { offer_id: 'brief' } }, shared: () => ['Second desk', 'Third desk'] });
    await named.offers();
    expect(named.shared()?.textContent).toContain('“Second desk” and “Third desk” work “One research brief” too.');
  });
});

describe('D-410 slice 10, part 4 — a loosened cell, weighed once Auto is on', () => {
  const AUTO_ON = { ...SETTINGS, auto: { on_at: NOW } } as DishAiAutomation;

  it('in rehearsal a loosened cell waits for Auto; with Auto on, it starts with the next email, as the page last said', () => {
    const rehearsal = rig();
    rehearsal.pick('hands_off');
    expect(rehearsal.text()).toContain(AI_AUTOMATION_GRID_REHEARSAL_NOTE);
    const on = rig({ settings: AUTO_ON });
    on.pick('hands_off');
    expect(on.text()).toContain('Auto is on, so what a cell lets it do on its own starts with the next email it works: one it'
      + ' is working on keeps the cells it started with.');
    expect(on.text()).not.toContain(AI_AUTOMATION_GRID_REHEARSAL_NOTE);
    // Auto turned off since, as the page hands it the dish read again: the note waits for Auto again.
    on.action('cancel')!.click();
    on.panel.update(SETTINGS);
    on.pick('hands_off');
    expect(on.text()).toContain(AI_AUTOMATION_GRID_REHEARSAL_NOTE);
    // Auto left on a dish switched back is not on.
    const back = rig({ settings: { ...AUTO_ON, switched_over: false } });
    back.pick('hands_off');
    expect(back.text()).toContain(AI_AUTOMATION_GRID_REHEARSAL_NOTE);
  });

  it('a paid-documents automation\'s starts with the next document it makes', () => {
    const doc = fakeDocument();
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_docs', called: 'Paid briefs', works: 'paid_documents',
      settings: { switched_over: true, grid: { preset: 'balanced' }, auto: { on_at: NOW } } as DishAiAutomation,
      save: async () => undefined,
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    const radio = all(host).find((el) => el.getAttribute(AI_AUTOMATION_GRID_CHOICE_ATTR) === 'hands_off')!;
    radio.checked = true;
    radio.focus();
    radio.dispatch('change');
    expect(host.textContent).toContain(aiAutomationGridAutoOnNote('paid_documents'));
    expect(host.textContent).toContain('Auto is on, so what a cell lets it do on its own starts with the next document it makes.');
    expect(host.textContent).not.toContain('next email');
  });
});

describe('D-410 slice 12d — a store-orders automation\'s own setting, on its settings (ruling 31)', () => {
  const KEPT = { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation;
  const store = (options: { settings?: DishAiAutomation; save?: false } = {}) => {
    const doc = fakeDocument();
    const saves: Array<{ change: AiAutomationChange; resolve(): void; reject(error: unknown): void }> = [];
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_shop', called: 'Shop orders', works: 'store_orders',
      settings: options.settings ?? KEPT,
      ...(options.save !== false
        ? { save: (change: AiAutomationChange) => new Promise<void>((resolve, reject) => { saves.push({ change, resolve, reject }); }) }
        : {}),
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
    const field = (which: 'days' | 'currency' | 'amount'): FakeEl =>
      find((el) => el.getAttribute(AI_AUTOMATION_STORE_ORDERS_FIELD_ATTR) === which)!;
    const type = (which: 'days' | 'currency' | 'amount', value: string): void => {
      const input = field(which);
      input.value = value;
      input.focus();
      input.dispatch('input');
    };
    const enter = (which: 'days' | 'currency' | 'amount', isComposing = false): void => {
      field(which).dispatch('keydown', { key: 'Enter', isComposing, preventDefault: () => undefined });
    };
    const save = (): FakeEl => find((el) => el.hasAttribute(AI_AUTOMATION_STORE_ORDERS_SAVE_ATTR))!;
    const alerts = (): string[] => all(host).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);
    return { doc, panel, host, saves, field, type, enter, save, alerts, find, text: (): string => host.textContent };
  };

  it('shows its days and its total, blank until set, what a blank means, and that its store is its dish\'s', () => {
    const h = store();
    expect(h.find((el) => el.hasAttribute(AI_AUTOMATION_STORE_ORDERS_ATTR))).toBeDefined();
    expect([h.field('days').value, h.field('currency').value, h.field('amount').value]).toEqual(['', '', '']);
    for (const words of [W.storeOrdersGrid, W.storeOrdersHeading, W.storeOrdersLead, W.storeOrdersDays, W.storeOrdersDaysNote,
      W.storeOrdersOver, W.storeOrdersOverNote, W.storeOrdersStore]) {
      expect(h.text()).toContain(words);
    }
    // Its currency and amount are named together, as the total they set.
    const group = h.find((el) => el.getAttribute('role') === 'group' && el.getAttribute('aria-label') === W.storeOrdersOver)!;
    expect([all(group).includes(h.field('currency')), all(group).includes(h.field('amount')), all(group).includes(h.field('days'))])
      .toEqual([true, true, false]);
    const kept = store({ settings: { ...KEPT, store_orders: { send_within_days: 2, important_over: { currency: 'GBP', amount: '250.00' } } } });
    expect([kept.field('days').value, kept.field('currency').value, kept.field('amount').value]).toEqual(['2', 'GBP', '250.00']);
    h.panel.dispose();
    kept.panel.dispose();
  });

  it('Enter in a field, or Save, sends both as typed, each blank for none; the setting it has sends nothing', async () => {
    const h = store();
    h.type('days', ' 3 ');
    h.enter('days');
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'store-orders', send_within_days: 3, important_over: undefined }]);
    // While it saves: Saving…, and a second Enter sends nothing.
    expect(h.save().textContent).toBe(W.saving);
    h.enter('days');
    expect(h.saves).toHaveLength(1);
    h.saves[0]!.resolve();
    await settle();
    // Saved, the owner is still in the field they pressed Enter in.
    expect(h.doc.activeElement).toBe(h.field('days'));
    h.panel.update({ ...KEPT, store_orders: { send_within_days: 3 } });
    h.type('currency', 'gbp');
    h.type('amount', '2,000');
    h.save().dispatch('click');
    expect(h.saves.at(-1)!.change).toEqual({
      kind: 'store-orders', send_within_days: 3, important_over: { currency: 'GBP', amount: '2000.00' },
    });
    h.saves.at(-1)!.resolve();
    await settle();
    h.panel.update({ ...KEPT, store_orders: { send_within_days: 3, important_over: { currency: 'GBP', amount: '2000.00' } } });
    // As it is, typed again as it is: nothing is sent.
    h.type('amount', '2000');
    h.save().dispatch('click');
    expect(h.saves).toHaveLength(2);
    // Enter mid-composition sends nothing; all three blank: none.
    h.type('days', '');
    h.type('currency', '');
    h.type('amount', '');
    h.enter('amount', true);
    expect(h.saves).toHaveLength(2);
    h.enter('amount');
    expect(h.saves.at(-1)!.change).toEqual({ kind: 'store-orders', send_within_days: undefined, important_over: undefined });
    h.panel.dispose();
  });

  it('says what is not a setting, sends nothing, and takes the words away as the owner types again', () => {
    const h = store();
    for (const days of ['0', '61', '1.5', 'two', '-3']) {
      h.type('days', days);
      h.enter('days');
      expect(h.alerts(), days).toEqual([W.storeOrdersInvalidDays]);
    }
    h.type('days', '60');
    expect(h.alerts()).toEqual([]);
    for (const [currency, amount] of [['GB', '250'], ['GBP', '0'], ['GBP', '0.00'], ['GBP', '250.505'], ['', '250'], ['GBP', ''], ['GBP', 'ten']]) {
      h.type('currency', currency!);
      h.type('amount', amount!);
      h.enter('amount');
      expect(h.alerts(), `${currency!} ${amount!}`).toEqual([W.storeOrdersInvalidAmount]);
    }
    expect(h.saves).toEqual([]);
    h.panel.dispose();
  });

  it('a save that fails says so and keeps what was typed; with nothing to save to, its fields are shut and send nothing', async () => {
    const h = store();
    h.type('days', '5');
    h.enter('days');
    const down = new RpcError('internal', 'no');
    h.saves[0]!.reject(down);
    await settle();
    expect(h.alerts()).toEqual([`${W.storeOrdersFailed}: ${classifyRpcError(down).copy}`]);
    expect(h.field('days').value).toBe('5');
    const shut = store({ save: false });
    expect([shut.field('days').disabled, shut.field('currency').disabled, shut.field('amount').disabled]).toEqual([true, true, true]);
    expect(shut.save().getAttribute('aria-disabled')).toBe('true');
    shut.type('days', '5');
    shut.enter('days');
    shut.save().dispatch('click');
    expect(shut.alerts()).toEqual([]);
    h.panel.dispose();
    shut.panel.dispose();
  });

  it('reads days as a whole number from 1 to 60, and a total as a currency and an amount above 0, kept with two decimals', () => {
    const read = (days: string, currency = '', amount = '') => readAiAutomationStoreOrdersTyped({ days, currency, amount });
    expect(read('')).toEqual({ send_within_days: undefined, important_over: undefined });
    expect(read('1')).toEqual({ send_within_days: 1, important_over: undefined });
    expect(read('07')).toEqual({ send_within_days: 7, important_over: undefined });
    expect(read('60', ' usd ', '1,250.5')).toEqual({ send_within_days: 60, important_over: { currency: 'USD', amount: '1250.50' } });
    expect(read('', 'EUR', '0.01')).toEqual({ send_within_days: undefined, important_over: { currency: 'EUR', amount: '0.01' } });
    for (const days of ['0', '61', '100', '1.0', ' ']) {
      expect(read(days === ' ' ? '1 1' : days), days).toEqual({ invalid: 'days' });
    }
    expect(read('', 'GBP', '.50')).toEqual({ invalid: 'amount' });
    expect(read('', 'GBPX', '5')).toEqual({ invalid: 'amount' });
  });
});

describe('D-410 slice 10, part 4 — its limits, on its settings (§4; ruling 11)', () => {
  type Rig = ReturnType<typeof rig>;
  const AUTO_ON = { ...SETTINGS, auto: { on_at: NOW } } as DishAiAutomation;
  const block = (h: Rig): FakeEl => h.find((el) => el.hasAttribute(AI_AUTOMATION_LIMITS_ATTR))!;
  const limit = (h: Rig, which: 'per_hour' | 'per_day'): FakeEl =>
    h.find((el) => el.getAttribute(AI_AUTOMATION_LIMIT_FIELD_ATTR) === which)!;
  const act = (h: Rig, name: string): FakeEl | undefined => h.find((el) => el.getAttribute(AI_AUTOMATION_LIMITS_ACTION_ATTR) === name);
  const acts = (h: Rig): string[] => all(block(h)).flatMap((el) => el.getAttribute(AI_AUTOMATION_LIMITS_ACTION_ATTR) ?? []);
  const type = (h: Rig, which: 'per_hour' | 'per_day', value: string): void => {
    const input = limit(h, which);
    input.value = value;
    input.focus();
    input.dispatch('input');
  };
  const enter = (h: Rig, which: 'per_hour' | 'per_day'): void => {
    limit(h, which).dispatch('keydown', { key: 'Enter', preventDefault: () => undefined });
  };
  const alerts = (h: Rig): string[] => all(block(h)).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);

  it('shows where they start, Recued\'s until the owner sets their own, how they rise, and one person\'s backstop', () => {
    const h = rig();
    const said = block(h).textContent;
    expect(said).toContain(L.heading);
    expect(said).toContain(L.lead);
    expect(said).toContain(`Recued's, until you set your own: 10 times an hour and 50 times a day. ${L.rises}`);
    expect(said).toContain(L.person);
    // In rehearsal, they hold once Auto is on.
    expect(said).toContain(L.rehearsal);
    expect([limit(h, 'per_hour').value, limit(h, 'per_day').value]).toEqual(['10', '50']);
    expect(acts(h)).toEqual(['save']);
    // Nothing reads its history here: none is said.
    expect(said).not.toContain(L.reading);
    // It sits after its grid, before who it serves. (D-410 slice 12e, its fifth part — its tenants' setting last.)
    const blocks = all(h.host).filter((el) => el.className === 'ai-settings-block').map((el) => el.children[0]!.textContent);
    expect(blocks).toEqual([W.gridHeading, L.heading, SW.heading, A.heading, W.tenantsHeading]);
    const own = rig({ settings: { ...AUTO_ON, limits: { per_hour: 20, per_day: 100 } } });
    expect(block(own).textContent).toContain(`${aiAutomationLimitsStartWords({ limits: { per_hour: 20, per_day: 100 } })} ${L.rises}`);
    expect(block(own).textContent).toContain('Yours: 20 times an hour and 100 times a day.');
    expect(block(own).textContent).not.toContain(L.rehearsal);
    expect([limit(own, 'per_hour').value, limit(own, 'per_day').value]).toEqual(['20', '100']);
    expect(acts(own)).toEqual(['save', 'recued']);
    expect(act(own, 'recued')?.textContent).toBe(L.useRecued);
  });

  it('says what its busiest hour and day raised them to, read again as its cases change and when its page opens', async () => {
    vi.useFakeTimers();
    const h = rig({ history: true });
    expect(block(h).textContent).toContain(L.reading);
    h.historyReads[0]!.resolve({ busiest_hour: 0, busiest_day: 0 });
    await settle();
    expect(block(h).textContent).not.toContain(L.reading);
    expect(block(h).textContent).not.toContain('Its history raised');
    h.panel.changed();
    expect(h.historyReads).toHaveLength(1);
    vi.advanceTimersByTime(AI_AUTOMATION_SETTINGS_AGAIN_MS);
    expect(h.historyReads).toHaveLength(2);
    h.historyReads[1]!.resolve({ busiest_hour: 10, busiest_day: 40 });
    await settle();
    expect(block(h).textContent).toContain('Its history raised both: it acts on its own up to 15 times an hour and 60 times a day now.');
    // A read that fails keeps what was read before.
    h.panel.refresh();
    expect(h.historyReads).toHaveLength(3);
    h.historyReads[2]!.reject(new RpcError('unavailable', 'down', 503));
    await settle();
    expect(block(h).textContent).toContain('Its history raised both');
    expect(block(h).textContent).not.toContain(L.unread);
    // A read asked for while one is out goes once it is back.
    h.panel.refresh();
    h.panel.refresh();
    expect(h.historyReads).toHaveLength(4);
    h.historyReads[3]!.resolve({ busiest_hour: 0, busiest_day: 0 });
    await settle();
    expect(h.historyReads).toHaveLength(5);
  });

  it('a first read that fails says so; an older server says nothing of it, and is not asked again', async () => {
    const failed = rig({ history: true });
    failed.historyReads[0]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(block(failed).textContent).toContain(L.unread);
    const older = rig({ history: true });
    older.historyReads[0]!.reject(new RpcError('unknown_method', 'Unknown method: ai_automation.limits.history'));
    await settle();
    expect(block(older).textContent).not.toContain(L.unread);
    expect(block(older).textContent).not.toContain(L.reading);
    older.panel.refresh();
    expect(older.historyReads).toHaveLength(1);
  });

  it('a lower limit is kept at once, and the owner stays on its first field', async () => {
    const h = rig();
    type(h, 'per_hour', '5');
    act(h, 'save')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'limits', limits: { per_hour: 5, per_day: 50 } }]);
    expect(block(h).textContent).not.toContain(L.raises);
    h.panel.update({ ...SETTINGS, limits: { per_hour: 5, per_day: 50 } });
    h.saves[0]!.resolve();
    await settle();
    expect([limit(h, 'per_hour').value, limit(h, 'per_day').value]).toEqual(['5', '50']);
    expect(block(h).textContent).toContain('Yours: 5 times an hour and 50 times a day.');
    expect(h.doc.activeElement).toBe(limit(h, 'per_hour'));
    // What was typed went with its save: back on Recued's, the fields say Recued's.
    act(h, 'recued')!.click();
    act(h, 'keep')!.click();
    expect(h.saves[1]!.change).toEqual({ kind: 'limits', limits: undefined });
    h.panel.update(SETTINGS);
    h.saves[1]!.resolve();
    await settle();
    expect([limit(h, 'per_hour').value, limit(h, 'per_day').value]).toEqual(['10', '50']);
  });

  it('a raise says what it lets it do first: Keep it keeps it, Cancel leaves the numbers typed', async () => {
    const h = rig();
    type(h, 'per_day', '80');
    enter(h, 'per_day');
    expect(h.saves).toEqual([]);
    expect(block(h).textContent).toContain(L.raises);
    expect(block(h).textContent).toContain('It may act on its own up to 80 times a day, not 50 times.');
    expect(acts(h)).toEqual(['keep', 'cancel']);
    expect(h.doc.activeElement).toBe(act(h, 'keep'));
    act(h, 'cancel')!.click();
    expect(block(h).textContent).not.toContain(L.raises);
    expect(limit(h, 'per_day').value).toBe('80');
    expect(h.doc.activeElement).toBe(act(h, 'save'));
    act(h, 'save')!.click();
    act(h, 'keep')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'limits', limits: { per_hour: 10, per_day: 80 } }]);
    expect(act(h, 'keep')!.textContent).toBe(W.saving);
    h.panel.update({ ...SETTINGS, limits: { per_hour: 10, per_day: 80 } });
    h.saves[0]!.resolve();
    await settle();
    expect(block(h).textContent).not.toContain(L.raises);
    expect(acts(h)).toEqual(['save', 'recued']);
  });

  it('a raise its history passes already is kept at once: it lets it do nothing more', async () => {
    const h = rig({ history: true });
    h.historyReads[0]!.resolve({ busiest_hour: 20, busiest_day: 100 });
    await settle();
    type(h, 'per_hour', '25');
    type(h, 'per_day', '150');
    act(h, 'save')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'limits', limits: { per_hour: 25, per_day: 150 } }]);
  });

  it('numbers it cannot keep are said, and go once the owner types again', () => {
    const h = rig();
    for (const [hour, day] of [['0', '50'], ['60', '50'], ['ten', '50'], ['1.5', '50'], ['10', '']] as const) {
      type(h, 'per_hour', hour);
      type(h, 'per_day', day);
      act(h, 'save')!.click();
      expect(alerts(h), `${hour} / ${day}`).toEqual([L.invalid]);
    }
    expect(h.saves).toEqual([]);
    // Enter in a field: the owner is left in it, to put it right.
    type(h, 'per_day', '0');
    enter(h, 'per_day');
    expect(alerts(h)).toEqual([L.invalid]);
    expect(h.doc.activeElement).toBe(limit(h, 'per_day'));
    // Typing again takes it away without drawing the fields again, so the owner's caret stays.
    const field = limit(h, 'per_day');
    type(h, 'per_day', '50');
    expect(alerts(h)).toEqual([]);
    expect(limit(h, 'per_day')).toBe(field);
  });

  it('the numbers it starts from change nothing: Recued\'s typed as they are stay Recued\'s', () => {
    const h = rig();
    act(h, 'save')!.click();
    type(h, 'per_hour', ' 10 ');
    enter(h, 'per_hour');
    expect(h.saves).toEqual([]);
    expect(limit(h, 'per_hour').value).toBe('10');
    expect(alerts(h)).toEqual([]);
    expect(h.doc.activeElement).toBe(limit(h, 'per_hour'));
  });

  it('Use Recued\'s limits goes back to Recued\'s, said first when that raises them', () => {
    const higher = rig({ settings: { ...SETTINGS, limits: { per_hour: 20, per_day: 100 } } });
    act(higher, 'recued')!.click();
    expect(higher.saves.map((save) => save.change)).toEqual([{ kind: 'limits', limits: undefined }]);
    const lower = rig({ settings: { ...SETTINGS, limits: { per_hour: 5, per_day: 20 } } });
    act(lower, 'recued')!.click();
    expect(lower.saves).toEqual([]);
    expect(all(block(lower)).filter((el) => el.tag === 'li').map((el) => el.textContent)).toEqual([
      'It may act on its own up to 10 times an hour, not 5 times.', 'It may act on its own up to 50 times a day, not 20 times.',
    ]);
    act(lower, 'keep')!.click();
    expect(lower.saves.map((save) => save.change)).toEqual([{ kind: 'limits', limits: undefined }]);
    // Its button gone (Recued's kept elsewhere), the owner is put on its first field.
    const away = rig({ settings: { ...SETTINGS, limits: { per_hour: 20, per_day: 100 } } });
    act(away, 'recued')!.focus();
    away.panel.update(SETTINGS);
    expect(away.doc.activeElement).toBe(limit(away, 'per_hour'));
  });

  it('a refusal is said under its limits, the numbers typed kept; one cancelled in Recued\'s warning says nothing', async () => {
    const h = rig();
    type(h, 'per_hour', '4');
    act(h, 'save')!.click();
    const refused = new RpcError('bad_request', 'ai_automation.limits must give per_hour and per_day as whole numbers');
    h.saves[0]!.reject(refused);
    await settle();
    expect(alerts(h)).toEqual([`${L.failed}: ${classifyRpcError(refused).copy}`]);
    expect(limit(h, 'per_hour').value).toBe('4');
    type(h, 'per_day', '70');
    act(h, 'save')!.click();
    act(h, 'keep')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(alerts(h)).toEqual([]);
    expect(block(h).textContent).not.toContain(L.raises);
  });

  it('while another write of its dish is out, nothing here is kept', () => {
    const h = rig();
    h.panel.hold(true);
    expect(limit(h, 'per_hour').disabled).toBe(true);
    expect(act(h, 'save')!.getAttribute('aria-disabled')).toBe('true');
    act(h, 'save')!.click();
    expect(h.saves).toEqual([]);
    h.panel.hold(false);
    expect(limit(h, 'per_hour').disabled).toBe(false);
    // A page that cannot change it shows it only.
    const shown = rig({ save: false });
    expect(limit(shown, 'per_hour').disabled).toBe(true);
  });

  it('a paid-documents automation has neither its limits nor its AI line, and reads no history', () => {
    const doc = fakeDocument();
    const read = vi.fn(async () => ({ busiest_hour: 1, busiest_day: 1 }));
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_docs', called: 'Paid briefs', works: 'paid_documents',
      settings: { switched_over: true, grid: { preset: 'balanced' } }, save: async () => undefined, readLimitsHistory: read,
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    expect(all(host).some((el) => el.hasAttribute(AI_AUTOMATION_LIMITS_ATTR))).toBe(false);
    expect(all(host).some((el) => el.hasAttribute(AI_AUTOMATION_AI_LINE_ATTR))).toBe(false);
    panel.refresh();
    expect(read).not.toHaveBeenCalled();
  });
});

describe('D-410 slice 10, part 4 — its AI line, on its settings (§5; ruling 9, Q10)', () => {
  type Rig = ReturnType<typeof rig>;
  const OWN = 'Sent by Ana\'s AI assistant.';
  const block = (h: Rig): FakeEl => h.find((el) => el.hasAttribute(AI_AUTOMATION_AI_LINE_ATTR))!;
  const field = (h: Rig): FakeEl => h.find((el) => el.hasAttribute(AI_AUTOMATION_AI_LINE_FIELD_ATTR))!;
  const act = (h: Rig, name: string): FakeEl | undefined => h.find((el) => el.getAttribute(AI_AUTOMATION_AI_LINE_ACTION_ATTR) === name);
  const acts = (h: Rig): string[] => all(block(h)).flatMap((el) => el.getAttribute(AI_AUTOMATION_AI_LINE_ACTION_ATTR) ?? []);
  const type = (h: Rig, value: string): void => {
    const input = field(h);
    input.value = value;
    input.focus();
    input.dispatch('input');
  };
  const alerts = (h: Rig): string[] => all(block(h)).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);
  const voiced = (voice: DishAiAutomation['voice']): DishAiAutomation => ({ ...SETTINGS, voice });

  it('shows Recued\'s words in its voice, the owner\'s own once set, or none', () => {
    const h = rig();
    expect(block(h).textContent).toContain(A.heading);
    expect(block(h).textContent).toContain(A.lead);
    expect(field(h).value).toBe('Written by an AI assistant.');
    expect(field(h).getAttribute('maxlength')).toBe('200');
    expect(field(h).getAttribute('aria-label')).toBe('Its AI line: Support desk');
    expect(block(h).textContent).toContain(A.recued);
    expect(acts(h)).toEqual(['save', 'off']);
    expect(field(rig({ settings: voiced({ speaks_for: 'owner' }) })).value).toBe('Written by my AI assistant.');
    const own = rig({ settings: voiced({ speaks_for: 'business', ai_line: OWN }) });
    expect(field(own).value).toBe(OWN);
    expect(block(own).textContent).toContain(A.own);
    expect(acts(own)).toEqual(['save', 'recued', 'off']);
    expect(act(own, 'recued')!.textContent).toBe(A.useRecued);
    const off = rig({ settings: voiced({ speaks_for: 'business', ai_line: ' ' }) });
    expect(field(off).value).toBe('');
    expect(block(off).textContent).toContain(A.off);
    expect(acts(off)).toEqual(['save', 'on']);
  });

  it('the owner\'s own words are kept at once; the same line changes nothing; Recued\'s typed back go back to them', async () => {
    const h = rig();
    act(h, 'save')!.click();
    expect(h.saves).toEqual([]);
    type(h, ` ${OWN} `);
    field(h).dispatch('keydown', { key: 'Enter', preventDefault: () => undefined });
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'ai-line', line: OWN }]);
    h.panel.update(voiced({ speaks_for: 'business', ai_line: OWN }));
    h.saves[0]!.resolve();
    await settle();
    expect(field(h).value).toBe(OWN);
    expect(h.doc.activeElement).toBe(field(h));
    type(h, 'Written by an AI assistant.');
    act(h, 'save')!.click();
    expect(h.saves[1]!.change).toEqual({ kind: 'ai-line', line: undefined });
  });

  it('Use Recued\'s words goes back to them, and Turn it on, when it is off', () => {
    const own = rig({ settings: voiced({ speaks_for: 'owner', ai_line: OWN }) });
    act(own, 'recued')!.click();
    expect(own.saves.map((save) => save.change)).toEqual([{ kind: 'ai-line', line: undefined }]);
    const off = rig({ settings: voiced({ speaks_for: 'business', ai_line: '' }) });
    act(off, 'on')!.click();
    expect(off.saves.map((save) => save.change)).toEqual([{ kind: 'ai-line', line: undefined }]);
    // A line typed while it is off turns it on with it, asking nothing.
    const typed = rig({ settings: voiced({ speaks_for: 'business', ai_line: '' }) });
    type(typed, 'An AI wrote this.');
    act(typed, 'save')!.click();
    expect(typed.saves.map((save) => save.change)).toEqual([{ kind: 'ai-line', line: 'An AI wrote this.' }]);
    // Its button gone (Recued's words kept elsewhere), the owner is put on its field.
    const away = rig({ settings: voiced({ speaks_for: 'owner', ai_line: OWN }) });
    act(away, 'recued')!.focus();
    away.panel.update(SETTINGS);
    expect(away.doc.activeElement).toBe(field(away));
  });

  it('turning it off says first that the EU requires it: Keep the line keeps it, Turn it off turns it off', async () => {
    const h = rig();
    act(h, 'off')!.click();
    expect(h.saves).toEqual([]);
    expect(block(h).textContent).toContain(A.offAsk);
    expect(block(h).textContent).toContain(A.offWhy);
    expect(acts(h)).toEqual(['keep', 'cancel']);
    expect(act(h, 'keep')!.textContent).toBe(A.turnOff);
    expect(act(h, 'cancel')!.textContent).toBe(A.offCancel);
    expect(h.doc.activeElement).toBe(act(h, 'keep'));
    act(h, 'cancel')!.click();
    expect(block(h).textContent).not.toContain(A.offAsk);
    expect(h.doc.activeElement).toBe(act(h, 'off'));
    // Nothing typed, and saved, is the same ask.
    type(h, '   ');
    act(h, 'save')!.click();
    expect(block(h).textContent).toContain(A.offWhy);
    expect(h.saves).toEqual([]);
    act(h, 'keep')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'ai-line', line: '' }]);
    h.panel.update(voiced({ speaks_for: 'business', ai_line: '' }));
    h.saves[0]!.resolve();
    await settle();
    expect(block(h).textContent).not.toContain(A.offAsk);
    expect(block(h).textContent).toContain(A.off);
    expect(field(h).value).toBe('');
    expect(h.doc.activeElement).toBe(field(h));
  });

  it('a line too long is said until the owner types again; a refusal is said under it, the line typed kept', async () => {
    const h = rig();
    type(h, 'x'.repeat(201));
    act(h, 'save')!.click();
    expect(alerts(h)).toEqual([A.long]);
    expect(h.saves).toEqual([]);
    const input = field(h);
    type(h, 'Drafted by our AI.');
    expect(alerts(h)).toEqual([]);
    expect(field(h)).toBe(input);
    act(h, 'save')!.click();
    const refused = new RpcError('bad_request', 'ai_automation.voice.ai_line must be text of at most 200 characters');
    h.saves[0]!.reject(refused);
    await settle();
    expect(alerts(h)).toEqual([`${A.failed}: ${classifyRpcError(refused).copy}`]);
    expect(field(h).value).toBe('Drafted by our AI.');
    // One cancelled in Recued's warning says nothing, and its ask closes.
    act(h, 'off')!.click();
    act(h, 'keep')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(alerts(h)).toEqual([]);
    expect(block(h).textContent).not.toContain(A.offAsk);
    expect(acts(h)).toEqual(['save', 'off']);
  });
});

describe('D-410 slice 10, part 4 — when its Notify first cells tell the owner, on its settings (§4.1; ruling 9)', () => {
  type Rig = ReturnType<typeof rig>;
  const N = AI_AUTOMATION_NOTIFY_FIRST_WORDS;
  const T = AI_AUTOMATION_NOTIFY_FIRST_TIMING_WORDS;
  const HANDS_OFF = { ...SETTINGS, grid: { preset: 'hands_off' } } as DishAiAutomation;
  const CUSTOM_CELLS = {
    ...GRID_PRESETS.balanced,
    routine: ['auto', 'auto', 'auto', 'notify_first', 'ask_until_learned'],
    important: ['auto', 'auto', 'notify_first', 'ask_every_time', 'ask_every_time'],
  } as GridCells;
  /** Custom: Balanced with a Routine send and an Important change of records set to Notify first. */
  const custom = (notify_first?: object): DishAiAutomation =>
    ({ ...SETTINGS, grid: { preset: 'custom', cells: CUSTOM_CELLS, ...(notify_first !== undefined ? { notify_first } : {}) } }) as DishAiAutomation;
  const block = (h: Rig): FakeEl | undefined => h.find((el) => el.hasAttribute(AI_AUTOMATION_NOTIFY_FIRST_ATTR));
  const timing = (h: Rig, key: string): FakeEl => h.find((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_TIMING_ATTR) === key)!;
  const keys = (h: Rig): string[] => all(block(h)!).flatMap((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_TIMING_ATTR) ?? []);
  const shown = (h: Rig, key: string): string | undefined => all(timing(h, key)).find((el) => el.tag === 'option' && el.selected)?.value;
  const choose = (h: Rig, key: string, value: string): void => {
    const list = timing(h, key);
    list.value = value;
    list.focus();
    list.dispatch('change');
  };
  const wait = (h: Rig): FakeEl | undefined => h.find((el) => el.hasAttribute(AI_AUTOMATION_NOTIFY_WAIT_ATTR));
  const typeWait = (h: Rig, value: string): void => {
    const input = wait(h)!;
    input.value = value;
    input.focus();
    input.dispatch('input');
  };
  const act = (h: Rig, name: string): FakeEl | undefined => h.find((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_ACTION_ATTR) === name);
  const acts = (h: Rig): string[] => all(block(h)!).flatMap((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_ACTION_ATTR) ?? []);
  const alerts = (h: Rig): string[] => all(block(h)!).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);

  it('shows nothing while its grid has no Notify first cell', () => {
    expect(block(rig())).toBeUndefined();
    expect(block(rig({ settings: { ...SETTINGS, grid: { preset: 'cautious' } } }))).toBeUndefined();
  });

  it('shows each of its cells with its timing, what each timing does and the short wait, after its grid', () => {
    const h = rig({ settings: HANDS_OFF });
    const said = block(h)!.textContent;
    expect(said).toContain(N.heading);
    expect(said).toContain(N.lead);
    expect(said).toContain(N.rehearsal);
    expect(keys(h)).toEqual(['normal.4']);
    expect(timing(h, 'normal.4').parent!.textContent).toContain('Normal cases, Send outside');
    expect(shown(h, 'normal.4')).toBe('short_wait');
    expect(all(timing(h, 'normal.4')).filter((el) => el.tag === 'option').map((el) => el.textContent))
      .toEqual([T.short_wait.name, T.your_day.name, T.close_the_day.name]);
    for (const words of Object.values(T)) expect(said).toContain(`${words.name}: ${words.does}`);
    // The short wait alone: nothing waits for a message.
    expect(said).not.toContain(N.messages);
    expect(wait(h)!.value).toBe('10');
    expect(said).toContain(`Recued's, until you set your own: 10 minutes. ${N.waitRange}`);
    expect(acts(h)).toEqual(['save-wait']);
    // After its grid, before its limits. (D-410 slice 12e, its fifth part — its tenants' setting last.)
    const blocks = all(h.host).filter((el) => el.className === 'ai-settings-block').map((el) => el.children[0]!.textContent);
    expect(blocks).toEqual([W.gridHeading, N.heading, L.heading, SW.heading, A.heading, W.tenantsHeading]);
    // Once Auto is on, they hold.
    expect(block(rig({ settings: { ...HANDS_OFF, auto: { on_at: NOW } } as DishAiAutomation }))!.textContent).not.toContain(N.rehearsal);
  });

  it('Custom\'s cells, row by row, each with Recued\'s timing or the owner\'s; one waiting for a message says when it asks', () => {
    const h = rig({ settings: custom() });
    expect(keys(h)).toEqual(['routine.4', 'important.3']);
    expect([shown(h, 'routine.4'), shown(h, 'important.3')]).toEqual(['short_wait', 'your_day']);
    expect(block(h)!.textContent).toContain(N.messages);
    const own = rig({ settings: custom({ timings: { 'routine.4': 'close_the_day' } }) });
    expect(shown(own, 'routine.4')).toBe('close_the_day');
    // No cell waits the short wait: it is not shown.
    expect(wait(own)).toBeUndefined();
    expect(acts(own)).toEqual([]);
  });

  it('a timing chosen is held, marked, until Save the timings keeps it with the others it had', async () => {
    const kept = custom({ timings: { 'normal.2': 'close_the_day' }, wait_minutes: 20 });
    const h = rig({ settings: kept });
    choose(h, 'routine.4', 'your_day');
    expect(h.saves).toEqual([]);
    expect(shown(h, 'routine.4')).toBe('your_day');
    expect(timing(h, 'routine.4').parent!.className).toContain('ai-settings-changed');
    expect(timing(h, 'important.3').parent!.className).not.toContain('ai-settings-changed');
    // No cell would wait the short wait now: its field goes with it.
    expect(acts(h)).toEqual(['save', 'cancel']);
    expect(h.doc.activeElement).toBe(timing(h, 'routine.4'));
    act(h, 'save')!.click();
    const timings = { 'normal.2': 'close_the_day', 'routine.4': 'your_day' };
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { timings, wait_minutes: 20 } }]);
    expect(act(h, 'save')!.textContent).toBe(W.saving);
    // Kept: held no more, even before its settings come back (the page hands them back first, as here below).
    h.saves[0]!.resolve();
    await settle();
    expect(acts(h).filter((name) => name === 'save' || name === 'cancel')).toEqual([]);
    h.panel.update(custom({ timings, wait_minutes: 20 }));
    // Neither waits the short wait now: its field goes.
    expect(acts(h)).toEqual([]);
    expect(wait(h)).toBeUndefined();
    expect(shown(h, 'routine.4')).toBe('your_day');
    expect(timing(h, 'routine.4').parent!.className).not.toContain('ai-settings-changed');
    expect(h.doc.activeElement).toBe(timing(h, 'routine.4'));
  });

  it('a timing of the owner\'s chosen again is sent in its place', () => {
    const h = rig({ settings: custom({ timings: { 'routine.4': 'close_the_day' } }) });
    choose(h, 'routine.4', 'short_wait');
    act(h, 'save')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { timings: { 'routine.4': 'short_wait' } } }]);
  });

  it('chosen back to its own, nothing is held; Cancel puts back what it has', () => {
    const h = rig({ settings: HANDS_OFF });
    choose(h, 'normal.4', 'close_the_day');
    expect(acts(h)).toEqual(['save', 'cancel']);
    // Waiting for the evening notice: said when it asks instead.
    expect(block(h)!.textContent).toContain(N.messages);
    choose(h, 'normal.4', 'short_wait');
    expect(acts(h)).toEqual(['save-wait']);
    choose(h, 'normal.4', 'your_day');
    act(h, 'cancel')!.click();
    expect(shown(h, 'normal.4')).toBe('short_wait');
    expect(acts(h)).toEqual(['save-wait']);
    expect(h.doc.activeElement).toBe(timing(h, 'normal.4'));
    expect(h.saves).toEqual([]);
  });

  it('the short wait: minutes it cannot keep are said until the owner types again; its own change nothing; others are kept', async () => {
    const h = rig({ settings: HANDS_OFF });
    for (const typed of ['0', '1441', 'ten', '1.5', '']) {
      typeWait(h, typed);
      act(h, 'save-wait')!.click();
      expect(alerts(h), typed).toEqual([N.invalid]);
      expect(wait(h)!.value, typed).toBe(typed);
    }
    // Typing again takes it away without drawing the field again, so the owner's caret stays.
    const field = wait(h);
    typeWait(h, ' 10 ');
    expect(alerts(h)).toEqual([]);
    expect(wait(h)).toBe(field);
    wait(h)!.dispatch('keydown', { key: 'Enter', preventDefault: () => undefined });
    expect(h.saves).toEqual([]);
    expect(wait(h)!.value).toBe('10');
    expect(h.doc.activeElement).toBe(wait(h));
    // Enter with minutes it cannot keep: the owner is left in the field, to put it right.
    typeWait(h, '0');
    wait(h)!.dispatch('keydown', { key: 'Enter', preventDefault: () => undefined });
    expect(alerts(h)).toEqual([N.invalid]);
    expect(h.doc.activeElement).toBe(wait(h));
    typeWait(h, '25');
    act(h, 'save-wait')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { wait_minutes: 25 } }]);
    h.panel.update({ ...SETTINGS, grid: { preset: 'hands_off', notify_first: { wait_minutes: 25 } } } as DishAiAutomation);
    h.saves[0]!.resolve();
    await settle();
    expect(wait(h)!.value).toBe('25');
    expect(block(h)!.textContent).toContain('Yours: 25 minutes.');
    expect(acts(h)).toEqual(['save-wait', 'recued']);
    expect(act(h, 'recued')!.textContent).toBe(N.useRecued);
    expect(h.doc.activeElement).toBe(wait(h));
  });

  it('Use Recued\'s wait goes back to it, the timings kept', () => {
    const h = rig({ settings: { ...SETTINGS, grid: { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'short_wait' }, wait_minutes: 25 } } } as DishAiAutomation });
    act(h, 'recued')!.click();
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { timings: { 'normal.4': 'short_wait' } } }]);
    const only = rig({ settings: { ...SETTINGS, grid: { preset: 'hands_off', notify_first: { wait_minutes: 25 } } } as DishAiAutomation });
    act(only, 'recued')!.click();
    expect(only.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: undefined }]);
  });

  it('keeping the wait leaves timings chosen and not kept as they are, and the timings then keep the wait', async () => {
    const h = rig({ settings: custom() });
    choose(h, 'important.3', 'close_the_day');
    typeWait(h, '30');
    act(h, 'save-wait')!.click();
    expect(h.saves[0]!.change).toEqual({ kind: 'notify-first', notify_first: { wait_minutes: 30 } });
    h.panel.update(custom({ wait_minutes: 30 }));
    h.saves[0]!.resolve();
    await settle();
    expect(shown(h, 'important.3')).toBe('close_the_day');
    act(h, 'save')!.click();
    expect(h.saves[1]!.change).toEqual({ kind: 'notify-first', notify_first: { timings: { 'important.3': 'close_the_day' }, wait_minutes: 30 } });
  });

  it('changed elsewhere: a timing held for a cell no longer Notify first, or one kept as chosen, is held no more', () => {
    const h = rig({ settings: custom() });
    choose(h, 'important.3', 'close_the_day');
    choose(h, 'routine.4', 'your_day');
    // Its grid changed elsewhere: Important's change of records asks every time now.
    h.panel.update({ ...SETTINGS, grid: { preset: 'custom', cells: { ...CUSTOM_CELLS, important: GRID_PRESETS.balanced.important } } } as DishAiAutomation);
    expect(keys(h)).toEqual(['routine.4']);
    act(h, 'save')!.click();
    expect(h.saves[0]!.change).toEqual({ kind: 'notify-first', notify_first: { timings: { 'routine.4': 'your_day' } } });
    const kept = rig({ settings: HANDS_OFF });
    choose(kept, 'normal.4', 'your_day');
    kept.panel.update({ ...SETTINGS, grid: { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'your_day' } } } } as DishAiAutomation);
    expect(acts(kept)).toEqual([]);
  });

  it('a refusal is said under it, the timings chosen kept; one cancelled in Recued\'s warning says nothing', async () => {
    const h = rig({ settings: HANDS_OFF });
    choose(h, 'normal.4', 'your_day');
    act(h, 'save')!.click();
    const refused = new RpcError('bad_request', 'ai_automation.grid must be a preset or a full grid of cells');
    h.saves[0]!.reject(refused);
    await settle();
    expect(alerts(h)).toEqual([`${N.failed}: ${classifyRpcError(refused).copy}`]);
    expect(shown(h, 'normal.4')).toBe('your_day');
    expect(acts(h)).toEqual(['save', 'cancel']);
    expect(h.doc.activeElement).toBe(act(h, 'save'));
    act(h, 'save')!.click();
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(alerts(h)).toEqual([]);
    expect(shown(h, 'normal.4')).toBe('your_day');
  });

  it('while another write of its dish is out, nothing here is kept; a page that cannot change it shows it only', () => {
    const h = rig({ settings: HANDS_OFF });
    h.panel.hold(true);
    expect(timing(h, 'normal.4').disabled).toBe(true);
    expect(wait(h)!.disabled).toBe(true);
    expect(act(h, 'save-wait')!.getAttribute('aria-disabled')).toBe('true');
    act(h, 'save-wait')!.click();
    expect(h.saves).toEqual([]);
    h.panel.hold(false);
    expect(timing(h, 'normal.4').disabled).toBe(false);
    expect(timing(rig({ save: false, settings: HANDS_OFF }), 'normal.4').disabled).toBe(true);
  });

  it('a paid-documents automation shows none, whatever its grid', () => {
    const doc = fakeDocument();
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_docs', called: 'Paid briefs', works: 'paid_documents',
      settings: { switched_over: true, grid: { preset: 'hands_off' } }, save: async () => undefined,
    });
    expect(all(panel.host as unknown as FakeEl).some((el) => el.hasAttribute(AI_AUTOMATION_NOTIFY_FIRST_ATTR))).toBe(false);
  });
});

describe('D-410 slice 10, part 4, step 4c-2b — the messages its Notify first cells wait for, on its settings (§4.1)', () => {
  type Rig = ReturnType<typeof rig>;
  const N = AI_AUTOMATION_NOTIFY_FIRST_WORDS;
  const D = AI_AUTOMATION_DAY_MESSAGE_WORDS;
  const CELLS = {
    ...GRID_PRESETS.balanced,
    routine: ['auto', 'auto', 'auto', 'notify_first', 'ask_until_learned'],
    important: ['auto', 'auto', 'notify_first', 'ask_every_time', 'ask_every_time'],
  } as GridCells;
  /** Custom: a Routine send after the short wait, and an Important change of records in "Your day", as Recued times them. */
  const custom = (notify_first?: object): DishAiAutomation =>
    ({ ...SETTINGS, grid: { preset: 'custom', cells: CELLS, ...(notify_first !== undefined ? { notify_first } : {}) } }) as DishAiAutomation;
  const DAY: AiAutomationDayMessage = { on: false, reaches: true, time: '07:30', brings: ['agenda', 'coming_up'] };
  const CLOSE: AiAutomationDayMessage = { on: false, reaches: true, time: '21:00', brings: [] };
  const state = (your_day: Partial<AiAutomationDayMessage> = {}, close: Partial<AiAutomationDayMessage> = {}): AiAutomationDayMessages =>
    ({ your_day: { ...DAY, ...your_day }, close_the_day: { ...CLOSE, ...close } });
  const block = (h: Rig): FakeEl => h.find((el) => el.hasAttribute(AI_AUTOMATION_NOTIFY_FIRST_ATTR))!;
  const line = (h: Rig, timing: string): FakeEl | undefined => h.find((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_MESSAGE_ATTR) === timing);
  const lines = (h: Rig): string[] => all(block(h)).flatMap((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_MESSAGE_ATTR) ?? []);
  const act = (h: Rig, name: string): FakeEl | undefined => h.find((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_ACTION_ATTR) === name);
  const acts = (h: Rig): string[] => all(block(h)).flatMap((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_ACTION_ATTR) ?? []);
  /** Its messages' actions alone: a Routine send kept on the short wait shows Save the wait too. */
  const turnOnActs = (h: Rig): string[] => acts(h).filter((name) => name.startsWith('turn-on'));
  const alerts = (h: Rig): string[] => all(block(h)).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);
  const asked = (h: Rig): FakeEl | undefined => all(block(h)).find((el) => el.getAttribute('role') === 'group');
  const choose = (h: Rig, key: string, value: string): void => {
    const list = h.find((el) => el.getAttribute(AI_AUTOMATION_NOTIFY_TIMING_ATTR) === key)!;
    list.value = value;
    list.focus();
    list.dispatch('change');
  };
  /** A rig whose messages were read as `messages`. */
  const read = async (settings: DishAiAutomation, messages: AiAutomationDayMessages, more: { turnOn?: boolean } = {}): Promise<Rig> => {
    const h = rig({ settings, messages: true, ...more });
    h.messageReads[0]!.resolve(messages);
    await settle();
    return h;
  };

  it('reads them as the page opens; while reading, unread, or where the server cannot tell, says the rule they follow', async () => {
    const h = rig({ settings: custom(), messages: true });
    expect(h.messageReads).toHaveLength(1);
    expect(block(h).textContent).toContain(N.messages);
    expect(lines(h)).toEqual([]);
    h.messageReads[0]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(block(h).textContent).toContain(N.messages);
    expect(block(h).textContent).toContain(D.unread);
    // Opened again, it reads them again.
    h.panel.refresh();
    expect(h.messageReads).toHaveLength(2);
    h.messageReads[1]!.resolve(state({ on: true }));
    await settle();
    expect(block(h).textContent).not.toContain(N.messages);
    expect(lines(h)).toEqual(['your_day']);
    // A failure then keeps what was read.
    h.panel.refresh();
    h.messageReads[2]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    // An older server says nothing of them, and is not asked again.
    const older = rig({ settings: custom(), messages: true });
    older.messageReads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.notify_first.messages'));
    await settle();
    expect(block(older).textContent).toContain(N.messages);
    expect(block(older).textContent).not.toContain(D.unread);
    older.panel.refresh();
    expect(older.messageReads).toHaveLength(1);
    // A server that cannot tell one of those its timings wait for: the rule, for both.
    const unknown = await read(custom({ timings: { 'routine.4': 'close_the_day' } }), { your_day: null, close_the_day: { ...CLOSE } });
    expect(lines(unknown)).toEqual([]);
    expect(block(unknown).textContent).toContain(N.messages);
  });

  it('a line for each message its timings wait for, chosen or kept, as the server has it', async () => {
    const h = await read(custom(), state({ on: true }));
    expect(lines(h)).toEqual(['your_day']);
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    expect(turnOnActs(h)).toEqual([]);
    // A timing chosen and not kept: its message's line, with Turn on while it is off.
    choose(h, 'routine.4', 'close_the_day');
    expect(lines(h)).toEqual(['your_day', 'close_the_day']);
    expect(line(h, 'close_the_day')!.children[0]!.textContent)
      .toBe(aiAutomationDayMessageStateWords('close_the_day', CLOSE));
    expect(act(h, 'turn-on:close_the_day')!.textContent).toBe('Turn on Close the day');
    expect(line(h, 'close_the_day')!.contains(act(h, 'turn-on:close_the_day')!)).toBe(true);
    // The short wait alone waits for none.
    const wait = await read({ ...SETTINGS, grid: { preset: 'hands_off' } } as DishAiAutomation, state());
    expect(lines(wait)).toEqual([]);
    expect(block(wait).textContent).not.toContain(N.messages);
  });

  it('one on that reaches the owner only in the app says so, with where it goes on Today; nothing to turn on', async () => {
    const h = await read(custom({ timings: { 'routine.4': 'close_the_day' } }), state({ on: true, reaches: false }, { on: false, reaches: false }));
    expect(line(h, 'your_day')!.children[0]!.textContent)
      .toBe('Your day reaches you only in the app, so what waits for it asks you instead.');
    const where = all(line(h, 'your_day')!).find((el) => el.tag === 'a')!;
    expect(where.textContent).toBe('Choose where it goes on Today');
    expect((where as unknown as { href: string }).href).toBe('#today/stream');
    expect(acts(h)).toEqual(['turn-on:close_the_day']);
    // Off, it is off, wherever it would reach: Turn on, and no link.
    expect(line(h, 'close_the_day')!.children[0]!.textContent).toBe('Close the day is off, so what waits for it asks you instead.');
    expect(all(line(h, 'close_the_day')!).some((el) => el.tag === 'a')).toBe(false);
  });

  it('a message\'s ask is right under its own line, above the next', async () => {
    const h = await read(custom({ timings: { 'routine.4': 'close_the_day' } }), state());
    expect(lines(h)).toEqual(['your_day', 'close_the_day']);
    act(h, 'turn-on:your_day')!.click();
    const children = block(h).children;
    expect(children.indexOf(asked(h)!)).toBe(children.indexOf(line(h, 'your_day')!) + 1);
    expect(children.indexOf(line(h, 'close_the_day')!)).toBe(children.indexOf(asked(h)!) + 1);
  });

  it('Turn on says first what else it brings; Turn it on turns it on as Today does, reads again, and lands on its line', async () => {
    const h = await read(custom(), state());
    act(h, 'turn-on:your_day')!.click();
    expect(asked(h)!.getAttribute('aria-label')).toBe('Turn on Your day');
    expect(asked(h)!.textContent).toContain(aiAutomationDayMessageBringsWords('your_day', DAY));
    expect(turnOnActs(h)).toEqual(['turn-on-keep', 'turn-on-cancel']);
    expect(act(h, 'turn-on-keep')!.textContent).toBe(D.keep);
    expect(h.doc.activeElement).toBe(act(h, 'turn-on-keep'));
    // Right under its line.
    expect(block(h).children.indexOf(asked(h)!)).toBe(block(h).children.indexOf(line(h, 'your_day')!) + 1);
    act(h, 'turn-on-keep')!.click();
    expect(h.turnOns.map((one) => one.timing)).toEqual(['your_day']);
    expect(h.panel.hasInFlightWork()).toBe(true);
    expect(act(h, 'turn-on-keep')!.getAttribute('aria-busy')).toBe('true');
    expect(act(h, 'turn-on-keep')!.textContent).toBe(W.saving);
    // A second click while it is turned on asks nothing more.
    act(h, 'turn-on-keep')!.click();
    expect(h.turnOns).toHaveLength(1);
    h.turnOns[0]!.resolve();
    await settle();
    // Read again before anything else can be asked: still turning on until then.
    expect(h.messageReads).toHaveLength(2);
    expect(h.panel.hasInFlightWork()).toBe(true);
    h.messageReads[1]!.resolve(state({ on: true }));
    await settle();
    expect(h.panel.hasInFlightWork()).toBe(false);
    expect(asked(h)).toBeUndefined();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    expect(h.doc.activeElement).toBe(line(h, 'your_day')!.children[0]);
    expect(h.saves).toEqual([]);
  });

  it('turned on, it reads as on though reading it again fails; Cancel turns nothing on and puts the owner back', async () => {
    const h = await read(custom(), state());
    act(h, 'turn-on:your_day')!.click();
    act(h, 'turn-on-cancel')!.click();
    expect(asked(h)).toBeUndefined();
    expect(h.doc.activeElement).toBe(act(h, 'turn-on:your_day'));
    expect(h.turnOns).toEqual([]);
    act(h, 'turn-on:your_day')!.click();
    act(h, 'turn-on-keep')!.click();
    h.turnOns[0]!.resolve();
    await settle();
    h.messageReads[1]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    expect(alerts(h)).toEqual([]);
  });

  it('one that could not be turned on is said, and the ask stays, to try again', async () => {
    const h = await read(custom(), state());
    act(h, 'turn-on:your_day')!.click();
    act(h, 'turn-on-keep')!.click();
    const refusal = new RpcError('internal', 'The streams could not be saved.');
    h.turnOns[0]!.reject(refusal);
    await settle();
    h.messageReads[1]!.resolve(state());
    await settle();
    expect(alerts(h)).toEqual([`Could not turn on Your day: ${classifyRpcError(refusal).copy}`]);
    expect(turnOnActs(h)).toEqual(['turn-on-keep', 'turn-on-cancel']);
    expect(h.doc.activeElement).toBe(act(h, 'turn-on-keep'));
    act(h, 'turn-on-keep')!.click();
    expect(h.turnOns.map((one) => one.timing)).toEqual(['your_day', 'your_day']);
    // Cancelled, nothing is said any more.
    h.turnOns[1]!.reject(refusal);
    await settle();
    h.messageReads[2]!.resolve(state());
    await settle();
    act(h, 'turn-on-cancel')!.click();
    expect(alerts(h)).toEqual([]);
  });

  it('Save the timings, with one waiting for a message that is off, says first it turns it on; then turns it on, saves them, '
    + 'and lands on its line', async () => {
    const h = await read(custom(), state());
    choose(h, 'routine.4', 'close_the_day');
    act(h, 'save')!.click();
    expect(h.saves).toEqual([]);
    // Only the message chosen: "Your day", which a kept timing waits for, keeps its own Turn on for later.
    expect(asked(h)!.getAttribute('aria-label')).toBe('Close the day is off: saving these timings turns it on.');
    expect(asked(h)!.textContent).toContain('Close the day is off: saving these timings turns it on.');
    expect(asked(h)!.textContent).toContain(aiAutomationDayMessageBringsWords('close_the_day', CLOSE));
    expect(asked(h)!.textContent).not.toContain(aiAutomationDayMessageBringsWords('your_day', DAY));
    expect(acts(h)).toEqual(['turn-on-keep', 'turn-on-cancel']);
    expect(act(h, 'turn-on-keep')!.textContent).toBe('Turn it on and save');
    expect(h.doc.activeElement).toBe(act(h, 'turn-on-keep'));
    act(h, 'turn-on-keep')!.click();
    expect(h.turnOns.map((one) => one.timing)).toEqual(['close_the_day']);
    expect(h.saves).toEqual([]);
    h.turnOns[0]!.resolve();
    await settle();
    const timings = { 'routine.4': 'close_the_day' };
    expect(h.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { timings } }]);
    // As the page does: its settings handed back before the save settles. The ask stays, busy, while it is done.
    h.panel.update(custom({ timings }));
    expect(asked(h)).not.toBeUndefined();
    expect(act(h, 'turn-on-keep')!.getAttribute('aria-busy')).toBe('true');
    h.saves[0]!.resolve();
    await settle();
    h.messageReads[1]!.resolve(state({}, { on: true }));
    await settle();
    expect(asked(h)).toBeUndefined();
    expect(line(h, 'close_the_day')!.textContent).toBe('Close the day is on, at 21:00.');
    expect(h.doc.activeElement).toBe(line(h, 'close_the_day')!.children[0]);
    expect(acts(h)).toEqual(['turn-on:your_day']);
  });

  it('two messages off: both said, each turned on in turn; one that fails is said, the timings wait, and the next try turns '
    + 'on only that one', async () => {
    const h = await read(custom(), state());
    choose(h, 'important.3', 'close_the_day');
    choose(h, 'routine.4', 'your_day');
    act(h, 'save')!.click();
    expect(asked(h)!.getAttribute('aria-label')).toBe('Your day and Close the day are off: saving these timings turns them on.');
    expect(act(h, 'turn-on-keep')!.textContent).toBe('Turn both on and save');
    act(h, 'turn-on-keep')!.click();
    h.turnOns[0]!.resolve();
    await settle();
    const refusal = new RpcError('internal', 'no');
    expect(h.turnOns.map((one) => one.timing)).toEqual(['your_day', 'close_the_day']);
    h.turnOns[1]!.reject(refusal);
    await settle();
    h.messageReads[1]!.resolve(state({ on: true }));
    await settle();
    expect(h.saves).toEqual([]);
    expect(alerts(h)).toEqual([`Could not turn on Close the day: ${classifyRpcError(refusal).copy}`]);
    expect(asked(h)!.getAttribute('aria-label')).toBe('Close the day is off: saving these timings turns it on.');
    expect(act(h, 'turn-on-keep')!.textContent).toBe('Turn it on and save');
    act(h, 'turn-on-keep')!.click();
    expect(h.turnOns.map((one) => one.timing)).toEqual(['your_day', 'close_the_day', 'close_the_day']);
    h.turnOns[2]!.resolve();
    await settle();
    expect(h.saves.map((save) => save.change)).toEqual([{
      kind: 'notify-first', notify_first: { timings: { 'important.3': 'close_the_day', 'routine.4': 'your_day' } },
    }]);
    // Kept: held no more, even before its settings come back.
    h.saves[0]!.resolve();
    await settle();
    h.messageReads[2]!.resolve(state({ on: true }, { on: true }));
    await settle();
    expect(acts(h).filter((name) => name === 'save' || name === 'cancel')).toEqual([]);
    expect(alerts(h)).toEqual([]);
  });

  it('the last read begun is the one kept, however the reads come back', async () => {
    const h = rig({ settings: custom(), messages: true });
    h.panel.refresh();
    expect(h.messageReads).toHaveLength(2);
    h.messageReads[1]!.resolve(state({ on: true }));
    await settle();
    h.messageReads[0]!.resolve(state());
    await settle();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    // An older one failing after a newer came back leaves what the newer read.
    h.panel.refresh();
    h.panel.refresh();
    h.messageReads[3]!.resolve(state({ on: true, time: '06:00' }));
    await settle();
    h.messageReads[2]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.notify_first.messages'));
    await settle();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 06:00.');
  });

  it('a read begun before a message was turned on here is out of date when it comes back', async () => {
    const h = await read(custom(), state());
    choose(h, 'important.3', 'close_the_day');
    choose(h, 'routine.4', 'your_day');
    act(h, 'save')!.click();
    act(h, 'turn-on-keep')!.click();
    // The page opened again while "Your day" is turned on: its read began before.
    h.panel.refresh();
    h.turnOns[0]!.resolve();
    await settle();
    h.messageReads[1]!.resolve(state());
    await settle();
    h.turnOns[1]!.resolve();
    await settle();
    h.panel.update(custom({ timings: { 'important.3': 'close_the_day', 'routine.4': 'your_day' } }));
    h.saves[0]!.resolve();
    await settle();
    // Read again once both are on, which fails: each turned on here reads as on.
    h.messageReads[2]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(line(h, 'your_day')!.textContent).toBe('Your day is on, at 07:30.');
    expect(line(h, 'close_the_day')!.textContent).toBe('Close the day is on, at 21:00.');
  });

  it('one turned on elsewhere meanwhile is not turned on again; the timings are saved all the same', async () => {
    const h = await read(custom(), state());
    choose(h, 'routine.4', 'close_the_day');
    act(h, 'save')!.click();
    // The page opened again: Close the day was turned on on Today meanwhile.
    h.panel.refresh();
    h.messageReads[1]!.resolve(state({}, { on: true }));
    await settle();
    act(h, 'turn-on-keep')!.click();
    await settle();
    expect(h.turnOns).toEqual([]);
    expect(h.saves.map((save) => save.change))
      .toEqual([{ kind: 'notify-first', notify_first: { timings: { 'routine.4': 'close_the_day' } } }]);
  });

  it('kept at once where no message chosen is off, where none can be read, or where none can be turned on', async () => {
    // "Your day" on: nothing to turn on.
    const on = await read(custom(), state({ on: true }));
    choose(on, 'routine.4', 'your_day');
    act(on, 'save')!.click();
    expect(asked(on)).toBeUndefined();
    expect(on.saves.map((save) => save.change)).toEqual([{ kind: 'notify-first', notify_first: { timings: { 'routine.4': 'your_day' } } }]);
    // On and only in the app: on all the same; its line says the rest.
    const app = await read(custom(), state({ on: true, reaches: false }));
    choose(app, 'routine.4', 'your_day');
    act(app, 'save')!.click();
    expect(app.saves).toHaveLength(1);
    // Not read.
    const unread = rig({ settings: custom(), messages: true });
    unread.messageReads[0]!.reject(new RpcError('internal', 'no'));
    await settle();
    choose(unread, 'routine.4', 'close_the_day');
    act(unread, 'save')!.click();
    expect(unread.saves).toHaveLength(1);
    // Read, but this page cannot turn one on: no Turn on, and the timings are kept.
    const none = await read(custom(), state(), { turnOn: false });
    expect(turnOnActs(none)).toEqual([]);
    choose(none, 'routine.4', 'close_the_day');
    act(none, 'save')!.click();
    expect(none.saves).toHaveLength(1);
    // A page that cannot change its settings offers no Turn on either.
    const readOnly = rig({ settings: custom(), messages: true, save: false });
    readOnly.messageReads[0]!.resolve(state());
    await settle();
    expect(lines(readOnly)).toEqual(['your_day']);
    expect(turnOnActs(readOnly)).toEqual([]);
  });

  it('Cancel puts the owner back on Save the timings; a timing chosen, or the timings changed elsewhere, withdraws the ask', async () => {
    const h = await read(custom(), state());
    choose(h, 'routine.4', 'close_the_day');
    act(h, 'save')!.click();
    act(h, 'turn-on-cancel')!.click();
    expect(asked(h)).toBeUndefined();
    expect(acts(h)).toEqual(['turn-on:your_day', 'turn-on:close_the_day', 'save', 'cancel']);
    expect(h.doc.activeElement).toBe(act(h, 'save'));
    // While it asks, nothing else turns a message on or saves the timings.
    act(h, 'save')!.click();
    expect(acts(h)).toEqual(['turn-on-keep', 'turn-on-cancel']);
    choose(h, 'routine.4', 'your_day');
    expect(asked(h)).toBeUndefined();
    act(h, 'save')!.click();
    expect(asked(h)!.getAttribute('aria-label')).toBe('Your day is off: saving these timings turns it on.');
    // Its cell kept so elsewhere: nothing is chosen any more, so nothing is asked.
    h.panel.update(custom({ timings: { 'routine.4': 'your_day' } }));
    expect(asked(h)).toBeUndefined();
    expect(acts(h)).toEqual(['turn-on:your_day']);
    expect(h.turnOns).toEqual([]);
    expect(h.saves).toEqual([]);
  });

  it('turned on, then cancelled in Recued\'s warning: nothing is said, the message on, the timings waiting', async () => {
    const h = await read(custom(), state());
    choose(h, 'routine.4', 'close_the_day');
    act(h, 'save')!.click();
    act(h, 'turn-on-keep')!.click();
    h.turnOns[0]!.resolve();
    await settle();
    h.saves[0]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    h.messageReads[1]!.resolve(state({}, { on: true }));
    await settle();
    expect(alerts(h)).toEqual([]);
    expect(asked(h)).toBeUndefined();
    expect(line(h, 'close_the_day')!.textContent).toBe('Close the day is on, at 21:00.');
    expect(h.doc.activeElement).toBe(act(h, 'save'));
  });

  it('turned on but not saved: said as a save that failed, the message on; saved again, it asks nothing', async () => {
    const h = await read(custom(), state());
    choose(h, 'routine.4', 'close_the_day');
    act(h, 'save')!.click();
    act(h, 'turn-on-keep')!.click();
    h.turnOns[0]!.resolve();
    await settle();
    const refusal = new RpcError('bad_request', 'ai_automation.grid.notify_first holds a timing it cannot keep');
    h.saves[0]!.reject(refusal);
    await settle();
    h.messageReads[1]!.resolve(state({}, { on: true }));
    await settle();
    expect(alerts(h)).toEqual([`${N.failed}: ${classifyRpcError(refusal).copy}`]);
    expect(asked(h)).toBeUndefined();
    expect(line(h, 'close_the_day')!.textContent).toBe('Close the day is on, at 21:00.');
    expect(h.doc.activeElement).toBe(act(h, 'save'));
    act(h, 'save')!.click();
    expect(asked(h)).toBeUndefined();
    expect(h.turnOns).toHaveLength(1);
    expect(h.saves).toHaveLength(2);
    // Cancelled in Recued's warning: nothing is said, and the timings wait.
    h.saves[1]!.reject(Object.assign(new Error('cancelled'), { code: 'aborted' }));
    await settle();
    expect(alerts(h)).toEqual([]);
    expect(acts(h)).toContain('save');
  });
});

describe('D-410 slice 12e, its fifth part — an email automation\'s tenants\' setting, on its settings (rulings 32 and 34)', () => {
  const KEPT = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' } as DishAiAutomation;
  const OFFERS: AiAutomationTenantRequestsOffers = {
    rental_book: 'installed',
    mailboxes: [
      { slug: 'gmail-main', address: 'lettings@business.test' },
      { slug: 'smtp-out', address: 'out@business.test', held: 'not_read' },
    ],
  };
  const tenants = (options: { settings?: DishAiAutomation; save?: false; works?: 'store_orders'; reader?: false } = {}) => {
    const doc = fakeDocument();
    const saves: Array<{ change: AiAutomationChange; resolve(): void; reject(error: unknown): void }> = [];
    const offers: Array<{ automation_id: string; resolve(value: AiAutomationTenantRequestsOffers): void; reject(error: unknown): void }> = [];
    const panel = mountAiAutomationSettingsPanel({
      document: doc as unknown as Document, dish_id: 'dsh_desk', called: 'Lettings desk', settings: options.settings ?? KEPT,
      ...(options.works !== undefined ? { works: options.works } : {}),
      ...(options.save !== false
        ? { save: (change: AiAutomationChange) => new Promise<void>((resolve, reject) => { saves.push({ change, resolve, reject }); }) }
        : {}),
      ...(options.reader !== false ? {
        readTenantOffers: ({ automation_id }: { automation_id: string }) =>
          new Promise<AiAutomationTenantRequestsOffers>((resolve, reject) => { offers.push({ automation_id, resolve, reject }); }),
        automationName: (automation_id: string) => (automation_id === 'dsh_other' ? 'Old desk' : undefined),
      } : {}),
    });
    const host = panel.host as unknown as FakeEl;
    doc.body.appendChild(host);
    const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
    const block = (): FakeEl | undefined => find((el) => el.hasAttribute(AI_AUTOMATION_TENANTS_ATTR));
    const field = (key: string): FakeEl | undefined => find((el) => el.getAttribute(AI_AUTOMATION_TENANTS_FIELD_ATTR) === key);
    const tick = (on: boolean): void => { const box = field('on')!; box.checked = on; box.focus(); box.dispatch('change'); };
    const type = (key: string, value: string): void => { const input = field(key)!; input.value = value; input.focus(); input.dispatch('input'); };
    const choose = (key: string, value: string): void => { const list = field(key)!; list.value = value; list.focus(); list.dispatch('change'); };
    const enter = (key: string, isComposing = false): void => {
      field(key)!.dispatch('keydown', { key: 'Enter', isComposing, preventDefault: () => undefined });
    };
    const save = (): FakeEl => find((el) => el.hasAttribute(AI_AUTOMATION_TENANTS_SAVE_ATTR))!;
    const alerts = (): string[] => all(block()!).filter((el) => el.getAttribute('role') === 'alert').map((el) => el.textContent);
    /** The mailboxes rent may go from, as its list shows them: each option's words, and whether it can be chosen. */
    const froms = (): Array<[string, boolean]> => field('rent:from')!.children.map((option) => [option.textContent, !option.disabled]);
    return { doc, panel, host, saves, offers, find, block, field, tick, type, choose, enter, save, alerts, froms,
      text: (): string => block()?.textContent ?? '' };
  };

  it('an email automation\'s, last; off as it starts, its note naming both states; none for a store\'s orders', () => {
    const h = tenants();
    expect(h.block()).toBeDefined();
    // After its AI line: what else it takes on.
    const order = all(h.host);
    expect(order.indexOf(h.block()!)).toBeGreaterThan(order.findIndex((el) => el.hasAttribute(AI_AUTOMATION_AI_LINE_ATTR)));
    expect(h.field('on')!.checked).toBe(false);
    for (const words of [W.tenantsHeading, W.tenantsLead, T.setting, T.setting_note]) expect(h.text()).toContain(words);
    // Off: nothing of its contractors or its rent.
    expect(h.field('contractor:plumbing:name')).toBeUndefined();
    expect(h.field('rent:from')).toBeUndefined();
    const store = tenants({ works: 'store_orders' });
    expect(store.block()).toBeUndefined();
    expect(store.offers).toEqual([]);
    h.panel.dispose();
    store.panel.dispose();
  });

  it('reads what its setting offers once, for this automation; says Rental Book not installed, or not ready, first', async () => {
    const h = tenants();
    expect(h.offers.map((one) => one.automation_id)).toEqual(['dsh_desk']);
    h.offers[0]!.resolve({ ...OFFERS, rental_book: 'not_installed' });
    await settle();
    expect(h.text()).toContain(W.tenantsNoBook);
    const errors = all(h.block()!).filter((el) => el.className === 'ai-settings-error').map((el) => el.textContent);
    expect(errors).toEqual([W.tenantsNoBook]);
    h.panel.refresh();
    h.offers[1]!.resolve({ ...OFFERS, rental_book: 'not_ready' });
    await settle();
    expect(h.text()).toContain(W.tenantsBookNotReady);
    expect(h.text()).not.toContain(W.tenantsNoBook);
    h.panel.refresh();
    h.offers[2]!.resolve(OFFERS);
    await settle();
    expect(h.text()).not.toContain(W.tenantsBookNotReady);
    h.panel.dispose();
  });

  it('on, each kind\'s contractor is a name, a phone and an email; rent is off until a mailbox is chosen', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.tick(true);
    expect(h.doc.activeElement).toBe(h.field('on'));
    for (const kind of TENANT_REPAIR_KINDS) {
      for (const each of ['name', 'phone', 'email']) expect(h.field(`contractor:${kind}:${each}`), `${kind} ${each}`).toBeDefined();
      expect(h.text()).toContain(TENANT_REPAIR_KIND_WORDS[kind].slice(1));
    }
    expect(h.text()).toContain(W.tenantsContractorsNote);
    // Rent: Off, the mailbox it reads, and the one it cannot use said why, not chosen.
    expect(h.froms()).toEqual([[P.off, true], [P.on_from('lettings@business.test'), true],
      [`${P.on_from('out@business.test')} (${P.held_short.not_read})`, false]]);
    expect(h.field('rent:due_day')).toBeUndefined();
    expect(h.text()).toContain(W.tenantsRentNote);
    // Saved on, as it is: it takes tenants' requests, with nobody named and no rent.
    h.save().dispatch('click');
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: {} }]);
    h.panel.dispose();
  });

  it('each kind a row, closed until the owner opens it, naming its contractor as typed; one whose field is not one opens',
    async () => {
      const h = tenants({ settings: { ...KEPT, tenant_requests: { contractors: { heating: { name: 'Warm Ltd' } } } } as DishAiAutomation });
      h.offers[0]!.resolve(OFFERS);
      await settle();
      const row = (kind: string) => h.find((el) => el.getAttribute(AI_AUTOMATION_TENANTS_KIND_ATTR) === kind)! as FakeEl & { open: boolean };
      expect(TENANT_REPAIR_KINDS.map((kind) => row(kind).open)).toEqual(TENANT_REPAIR_KINDS.map(() => false));
      expect(row('heating').children[0]!.textContent).toBe('Heating and hot water · Warm Ltd');
      expect(row('plumbing').children[0]!.textContent).toBe(`Plumbing · ${W.tenantsNobody}`);
      // Typed, its row says the name at once.
      h.type('contractor:plumbing:name', 'Joe');
      expect(row('plumbing').children[0]!.textContent).toBe('Plumbing · Joe');
      // Opened by the owner, it stays open across a redraw.
      const opened = row('plumbing');
      opened.open = true;
      opened.dispatch('toggle');
      h.choose('rent:from', 'gmail-main');
      expect(row('plumbing')).not.toBe(opened);
      expect(row('plumbing').open).toBe(true);
      expect(row('electrical').open).toBe(false);
      // A field that is not one opens its kind, so what is said is in view.
      h.type('contractor:gas:email', 'gas@fitters.example');
      h.save().dispatch('click');
      expect(row('gas').open).toBe(true);
      h.panel.dispose();
    });

  it('Enter in a field, or Save, sends the whole setting as typed: a contractor, and rent from a mailbox on its day', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.tick(true);
    h.type('contractor:plumbing:name', '  Joe\'s Plumbing ');
    h.type('contractor:plumbing:email', 'Joe@Plumbing.Example');
    h.type('contractor:locks:name', 'Keys Now');
    h.type('contractor:locks:phone', '+44 20 7946 0958');
    h.choose('rent:from', 'gmail-main');
    expect(h.field('rent:due_day')!.children).toHaveLength(28);
    expect(h.field('rent:due_day')!.children.find((option) => option.selected)?.value).toBe('1');
    h.choose('rent:due_day', '22');
    h.type('rent:currency', 'gbp');
    h.enter('rent:currency');
    const sent = {
      contractors: { plumbing: { name: 'Joe\'s Plumbing', email: 'joe@plumbing.example' }, locks: { name: 'Keys Now', phone: '+44 20 7946 0958' } },
      rent: { from: 'gmail-main', due_day: 22, currency: 'GBP' },
    };
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: sent }]);
    // While it saves: Saving…, and a second Enter sends nothing.
    expect(h.save().textContent).toBe(W.saving);
    h.enter('rent:currency');
    expect(h.saves).toHaveLength(1);
    // As its page does: the dish is read again before the save answers.
    h.panel.update({ ...KEPT, tenant_requests: sent } as DishAiAutomation);
    h.saves[0]!.resolve();
    await settle();
    // Saved, the owner is still in the field they pressed Enter in.
    expect(h.doc.activeElement).toBe(h.field('rent:currency'));
    h.panel.dispose();
  });

  it('shows the setting it keeps; kept again as it is sends nothing; turned off, it sends none', async () => {
    const kept = { contractors: { heating: { name: 'Warm Ltd', phone: '0161 496 0000' } },
      rent: { from: 'gmail-main', due_day: 5, currency: 'EUR' } };
    const h = tenants({ settings: { ...KEPT, tenant_requests: kept } as DishAiAutomation });
    h.offers[0]!.resolve(OFFERS);
    await settle();
    expect(h.field('on')!.checked).toBe(true);
    expect([h.field('contractor:heating:name')!.value, h.field('contractor:heating:phone')!.value, h.field('contractor:heating:email')!.value])
      .toEqual(['Warm Ltd', '0161 496 0000', '']);
    expect(h.field('rent:from')!.children.find((option) => option.selected)?.value).toBe('gmail-main');
    expect(h.field('rent:due_day')!.children.find((option) => option.selected)?.value).toBe('5');
    expect(h.field('rent:currency')!.value).toBe('EUR');
    h.type('rent:currency', 'eur');
    h.save().dispatch('click');
    expect(h.saves).toEqual([]);
    h.tick(false);
    expect(h.field('rent:from')).toBeUndefined();
    h.save().dispatch('click');
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: undefined }]);
    h.panel.dispose();
  });

  it('says what is not a setting, names the kind, sends nothing, and takes the words away as the owner types again', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.tick(true);
    h.type('contractor:gas:email', 'gas@fitters.example');
    h.enter('contractor:gas:email');
    expect(h.alerts()).toEqual([W.tenantsInvalidName(TENANT_REPAIR_KIND_WORDS.gas)]);
    expect(h.field('contractor:gas:name')!.getAttribute('aria-invalid')).toBe('true');
    h.type('contractor:gas:name', 'Gas Fitters');
    expect(h.alerts()).toEqual([]);
    h.type('contractor:gas:phone', '12');
    h.enter('contractor:gas:phone');
    expect(h.alerts()).toEqual([W.tenantsInvalidPhone(TENANT_REPAIR_KIND_WORDS.gas)]);
    h.type('contractor:gas:phone', '');
    h.type('contractor:gas:email', 'gas@fitters');
    h.enter('contractor:gas:email');
    expect(h.alerts()).toEqual([W.tenantsInvalidEmail(TENANT_REPAIR_KIND_WORDS.gas)]);
    h.type('contractor:gas:email', '');
    h.choose('rent:from', 'gmail-main');
    h.type('rent:currency', '£');
    h.save().dispatch('click');
    expect(h.alerts()).toEqual([W.tenantsInvalidCurrency]);
    expect(h.field('rent:currency')!.getAttribute('aria-invalid')).toBe('true');
    // Enter mid-composition sends nothing.
    h.type('rent:currency', 'GBP');
    h.enter('rent:currency', true);
    expect(h.saves).toEqual([]);
    h.enter('rent:currency');
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: {
      contractors: { gas: { name: 'Gas Fitters' } }, rent: { from: 'gmail-main', currency: 'GBP' },
    } }]);
    h.panel.dispose();
  });

  // 2026-12-24 — Rental Book keeps one currency for the whole pack: the owner says it there, and need not say it here.
  it('rent with its currency left blank is kept without one: it is Rental Book\'s, and the box says so', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.tick(true);
    h.choose('rent:from', 'gmail-main');
    expect(h.text()).toContain('Left blank, it is the currency you set in Rental Book with “Set the currency”.');
    h.enter('rent:currency');
    expect(h.alerts()).toEqual([]);
    const kept = { rent: { from: 'gmail-main' } };
    expect(h.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: kept }]);
    h.panel.dispose();
    // One it had is taken out again; kept without one, it shows a blank box, and saved as it is it sends nothing.
    const own = tenants({ settings: { ...KEPT, tenant_requests: { rent: { from: 'gmail-main', currency: 'EUR' } } } as DishAiAutomation });
    own.offers[0]!.resolve(OFFERS);
    await settle();
    own.type('rent:currency', ' ');
    own.save().dispatch('click');
    expect(own.saves.map((one) => one.change)).toEqual([{ kind: 'tenant-requests', setting: kept }]);
    own.panel.dispose();
    const without = tenants({ settings: { ...KEPT, tenant_requests: kept } as DishAiAutomation });
    without.offers[0]!.resolve(OFFERS);
    await settle();
    expect(without.field('rent:currency')!.value).toBe('');
    without.save().dispatch('click');
    expect(without.saves).toEqual([]);
    without.panel.dispose();
  });

  it('rent: no mailbox it can use leaves it off and says why; a held one kept says its reminders wait; another automation '
    + 'chasing rent is named', async () => {
    const none = tenants({ settings: { ...KEPT, tenant_requests: {} } as DishAiAutomation });
    none.offers[0]!.resolve({ rental_book: 'installed', mailboxes: [{ slug: 'smtp-out', address: 'out@business.test', held: 'cannot_send' }] });
    await settle();
    expect(none.field('rent:from')!.disabled).toBe(true);
    expect(none.text()).toContain(W.tenantsRentNoMailbox);
    const held = tenants({ settings: { ...KEPT, tenant_requests: { rent: { from: 'smtp-out', currency: 'GBP' } } } as DishAiAutomation });
    held.offers[0]!.resolve({ ...OFFERS, rent_chased_by: 'dsh_other' });
    await settle();
    // Kept, it can still be chosen (and switched off); its reminders wait, and why.
    expect(held.field('rent:from')!.disabled).toBe(false);
    expect(held.froms().at(-1)).toEqual([`${P.on_from('out@business.test')} (${P.held_short.not_read})`, true]);
    expect(held.text()).toContain(W.tenantsRentHeld.not_read);
    expect(held.text()).toContain(W.tenantsRentChasedBy('Old desk'));
    none.panel.dispose();
    held.panel.dispose();
  });

  it('while its mailboxes are read, and when they could not be: the kept one by its name, and rent not switched on here', async () => {
    const h = tenants({ settings: { ...KEPT, tenant_requests: { rent: { from: 'gmail-main', currency: 'GBP' } } } as DishAiAutomation });
    expect(h.text()).toContain(W.tenantsRentReading);
    expect(h.froms()).toEqual([[P.off, true], [P.on_from('gmail-main'), true]]);
    h.offers[0]!.reject(new RpcError('internal', 'no'));
    await settle();
    expect(h.text()).toContain(W.tenantsRentUnread);
    expect(h.text()).not.toContain(W.tenantsRentReading);
    // An older server, with no such read: said once, and never asked again.
    const old = tenants({ settings: { ...KEPT, tenant_requests: {} } as DishAiAutomation });
    old.offers[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.tenant_requests.offers'));
    await settle();
    expect(old.field('rent:from')!.disabled).toBe(true);
    old.panel.refresh();
    expect(old.offers).toHaveLength(1);
    h.panel.dispose();
    old.panel.dispose();
  });

  it('read again when its setting changes, here or elsewhere; not when another of its settings does', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.panel.update({ ...KEPT, new_sender_floor: true } as DishAiAutomation);
    expect(h.offers).toHaveLength(1);
    h.panel.update({ ...KEPT, new_sender_floor: true, tenant_requests: {} } as DishAiAutomation);
    expect(h.offers).toHaveLength(2);
    h.panel.dispose();
  });

  it('a save that fails says so and keeps what was typed; with nothing to save to, its controls are shut', async () => {
    const h = tenants();
    h.offers[0]!.resolve(OFFERS);
    await settle();
    h.tick(true);
    h.type('contractor:pests:name', 'Pest Away');
    h.save().dispatch('click');
    const down = new RpcError('internal', 'no');
    h.saves[0]!.reject(down);
    await settle();
    expect(h.alerts()).toEqual([`${W.tenantsFailed}: ${classifyRpcError(down).copy}`]);
    expect(h.field('contractor:pests:name')!.value).toBe('Pest Away');
    const shut = tenants({ save: false });
    expect(shut.field('on')!.disabled).toBe(true);
    expect(shut.save().getAttribute('aria-disabled')).toBe('true');
    shut.save().dispatch('click');
    expect(shut.saves).toEqual([]);
    h.panel.dispose();
    shut.panel.dispose();
  });

  it('reads the setting as typed: off is none; a kind left blank names nobody; a field blank is none', () => {
    const typed = tenantRequestsTypedOf(undefined);
    expect(typed).toMatchObject({ on: false, rent_from: '', due_day: '1', currency: '' });
    expect(readAiAutomationTenantRequestsTyped(typed)).toEqual({ setting: undefined });
    expect(readAiAutomationTenantRequestsTyped({ ...typed, on: true })).toEqual({ setting: {} });
    // The 1st is the day it starts from: kept as none.
    expect(readAiAutomationTenantRequestsTyped({ ...typed, on: true, rent_from: 'gmail-main', currency: ' usd ' }))
      .toEqual({ setting: { rent: { from: 'gmail-main', currency: 'USD' } } });
    const kept = { contractors: { other: { name: 'Handy Sam', email: 'sam@handy.example' } }, rent: { from: 'gmail-main', due_day: 15, currency: 'GBP' } };
    expect(readAiAutomationTenantRequestsTyped(tenantRequestsTypedOf(kept))).toEqual({ setting: kept });
    expect(readAiAutomationTenantRequestsTyped({ ...typed, on: true, rent_from: 'not a slug!', currency: 'GBP' }))
      .toEqual({ invalid: { field: 'setting' } });
  });
});

