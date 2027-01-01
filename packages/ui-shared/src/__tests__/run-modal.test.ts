/** Shared Run | Schedule modal (`run-modal/`) — model + render + wire.
 *
 *  Pins:
 *   - model: config parse guards, the design-§8 targeting gate, schedule
 *     filtering, display-name + state helpers.
 *   - render: Run tab (variable widgets + raw JSON + Run button + result/
 *     error), Schedule tab (preset picker + rows + empty/not-available),
 *     tab active state, the not-wired degradations.
 *   - wire: the imperative flow (the codebase's fake-document tests can't
 *     dispatch clicks, so they drive the handle directly, exactly like the
 *     recipes route's `confirmRun`): execute orchestration, the gate block,
 *     schedule mutations + reload, not-wired guards, Escape close, destroy.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  CRON_PRESETS,
  isFileArrivalPattern,
  type Dish,
  type EventTrigger,
  type PreapprovalResult,
  type PreparePreapproval,
  type RecipeDefinition,
  type ServerExecuteResponse,
  type ServerRecipeListEntry,
  type ServerSchedule,
} from '@recued/contracts';

import {
  describeMailFactTrigger,
  fileCreateArgs,
  fileSources,
  initialRunModalState,
  mailFactChoiceLabel,
  mailFactCreateArgs,
  mailFactVocabulary,
  mailFactWhereOptions,
  parseRunConfig,
  recipeDisplayName,
  recipeSchedules,
  plural,
  renderRunModal,
  runTargetGate,
  wireRunModal,
  RUN_MODAL_CONFIG_ATTR,
  RUN_MODAL_FACT_ATTR,
  RUN_MODAL_FACTS_ATTR,
  RUN_MODAL_FILE_ATTR,
  RUN_MODAL_NEXT_STEP_ATTR,
  RUN_MODAL_NEXT_ACTION_DONE_ATTR,
  RUN_MODAL_ACTION_ATTR,
  RUN_MODAL_BEFORE_RUN_ATTR,
  RUN_MODAL_REASON_ATTR,
  RUN_MODAL_OVERLAY_ATTR,
  RUN_MODAL_PRESET_ATTR,
  type RunModalCaps,
  type RunModalState,
} from '../run-modal/index.js';
import { recipeMaker, targetRequiredText } from '../run-modal/model.js';
import { TABLE_VARIABLE_ATTR } from '../variable-widgets.js';

// ── fixtures ──────────────────────────────────────────────────────

const recipeDefinition = (
  recipe_id = 'daily-brief',
  overrides: Partial<RecipeDefinition> = {},
): RecipeDefinition => ({
  recipe_id,
  version: 1,
  ttl: 0,
  metadata: {
    name: 'Daily brief',
    description: 'Summarize today.',
    author: 'recued-core',
    supported_platforms: [],
    tags: ['briefing'],
  },
  variables: {},
  prefetch_steps: [],
  steps: [],
  output: { sidebar: [] },
  requires: ['read_memory'],
  ...overrides,
});

const recipeEntry = (
  recipe_id = 'daily-brief',
  defOverrides: Partial<RecipeDefinition> = {},
): ServerRecipeListEntry => ({
  recipe_id,
  publisher_id: 'recued-core',
  version: 1,
  recipe_hash: `hash-${recipe_id}`,
  recipe: recipeDefinition(recipe_id, defOverrides),
  source: 'pair-sync',
  installed_at: 1_700_000_000_000,
});

/** A recipe that needs a `context.entity_id` (a step references it). */
const targetedEntry = (): ServerRecipeListEntry =>
  recipeEntry('detect-risk', {
    steps: [
      {
        id: 'read',
        transform: 'pick',
        input: '{{context.entity_id}}',
        fields: ['x'],
      },
    ] as unknown as RecipeDefinition['steps'],
  });

const executeResponse = (
  success = true,
  overrides: Partial<ServerExecuteResponse> = {},
): ServerExecuteResponse => ({
  recipe_id: 'daily-brief',
  recipe_hash: 'hash-daily-brief',
  success,
  output: { render: [], sidebar: [] },
  steps: [{ id: 's1', type: 'test', skipped: false, duration_ms: 3, error: null }],
  errors: [],
  duration_ms: 7,
  ...overrides,
});

const scheduleRow = (
  schedule_id: string,
  recipe_id = 'daily-brief',
  enabled = true,
): ServerSchedule => ({
  schedule_id,
  recipe_id,
  publisher_id: 'recued-core',
  cron_expression: '0 9 * * *',
  enabled,
  created_at: 1_700_000_000_000,
  last_run_at: null,
  next_run_at: null,
  last_status: null,
  last_error: null,
});

const triggerRow = (
  trigger_id: string,
  recipe_id = 'daily-brief',
  enabled = true,
): EventTrigger => ({
  trigger_id,
  recipe_id,
  publisher_id: 'recued-core',
  pattern: 'data.mail.**',
  enabled,
  created_at: 1_700_000_000_000,
  last_fired_at: null,
  last_error: null,
  origin: 'user',
});

const CAPS_FULL: RunModalCaps = { canExecute: true, canSchedule: true, canTrigger: true };

/** D-319 — a dish of `daily-brief`. */
const dishOf = (
  dish_id: string,
  is_default: boolean,
  name = '',
  config_overlay: Record<string, unknown> = {},
): Dish => ({
  dish_id,
  recipe_id: 'daily-brief',
  publisher_id: 'recued-core',
  name,
  is_default,
  config_overlay,
  enabled: true,
  created_at: is_default ? 1 : 2,
});
const TWO_DISHES = [dishOf('dsh_work', true), dishOf('dsh_home', false, 'Home')];

const stateWith = (over: Partial<RunModalState> = {}): RunModalState => ({
  ...initialRunModalState('run', CRON_PRESETS[0]?.expression ?? '0 9 * * *'),
  ...over,
});

// ── a minimal fake document (no jsdom in this repo) ───────────────

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  innerHTML: string;
  attrs: Map<string, string>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  addEventListener(t: string, fn: (ev: Event) => void): void;
  removeEventListener(t: string, fn: (ev: Event) => void): void;
  /** Deliver an event to what listens for it, as the browser would. */
  dispatch(t: string, ev: Omit<Partial<Event>, 'target'> & { target: unknown }): void;
  appendChild(c: FakeEl): FakeEl;
  querySelector(selector: string): FakeEl | null;
  removed: boolean;
  remove(): void;
}

const makeEl = (tag: string): FakeEl => {
  const listeners = new Map<string, Array<(ev: Event) => void>>();
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    attrs: new Map(),
    removed: false,
    setAttribute: (k, v) => el.attrs.set(k, v),
    getAttribute: (k) => el.attrs.get(k) ?? null,
    hasAttribute: (k) => el.attrs.has(k),
    addEventListener: (t, fn) => {
      listeners.set(t, [...(listeners.get(t) ?? []), fn]);
    },
    removeEventListener: (t, fn) => {
      listeners.set(t, (listeners.get(t) ?? []).filter((listener) => listener !== fn));
    },
    dispatch: (t, ev) => {
      for (const fn of [...(listeners.get(t) ?? [])]) fn(ev as Event);
    },
    appendChild: (c) => c,
    querySelector: () => null,
    remove: () => {
      el.removed = true;
    },
  };
  return el;
};

interface FakeDoc {
  styles: FakeEl[];
  head: { querySelector(sel: string): FakeEl | null; appendChild(el: FakeEl): FakeEl };
  createElement(tag: string): FakeEl;
  addEventListener(t: string, fn: (ev: Event) => void): void;
  removeEventListener(t: string, fn: (ev: Event) => void): void;
  fireKeydown(key: string, isComposing?: boolean): void;
}

const makeDoc = (): FakeDoc => {
  const styles: FakeEl[] = [];
  const keydownListeners: Array<(ev: Event) => void> = [];
  return {
    styles,
    head: {
      querySelector(sel) {
        const m = sel.match(/^style\[([\w-]+)\]$/);
        const attr = m?.[1];
        if (attr === undefined) return null;
        return styles.find((s) => s.attrs.has(attr)) ?? null;
      },
      appendChild(el) {
        styles.push(el);
        return el;
      },
    },
    createElement: (tag) => makeEl(tag),
    addEventListener: (t, fn) => {
      if (t === 'keydown') keydownListeners.push(fn);
    },
    removeEventListener: (t, fn) => {
      if (t !== 'keydown') return;
      const i = keydownListeners.indexOf(fn);
      if (i >= 0) keydownListeners.splice(i, 1);
    },
    fireKeydown(key, isComposing = false) {
      for (const fn of [...keydownListeners]) {
        fn({ key, isComposing } as unknown as Event);
      }
    },
  };
};

const wire = (opts: Parameters<typeof wireRunModal>[0]) =>
  wireRunModal({ document: makeDoc() as unknown as Document, ...opts });

describe('D-261 manual preparation', () => {
  it('retries the exact preparation after a lost reply and never creates or activates a schedule', async () => {
    const requests: PreparePreapproval[] = [];
    const result: PreapprovalResult = { proposal_id: 'pap_test', future_execution_ref: 'paf_test', revision: 1,
      status: 'awaiting_owner', coverage: 'complete', eligible_members: 2, uncovered_calls: 0 };
    const schedulesCreate = vi.fn(); const onPrepared = vi.fn(); const onClose = vi.fn();
    const modal = wire({ recipe: recipeEntry(), schedulesList: async () => ({ schedules: [] }), schedulesCreate,
      preapprovalPrepare: async request => { requests.push(request); if (requests.length === 1) throw new Error('Lost response'); return result; },
      onPreapprovalPrepared: onPrepared, onClose });
    modal.setRepeat(false); modal.setRunAtLocal('2030-01-02T09:30'); modal.setConfigText('{"topic":"reviewed"}');
    await modal.reviewSchedule();
    expect(modal.getState().schedule_error).toBe('Lost response');
    await modal.reviewSchedule();
    expect(requests).toHaveLength(2); expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]?.subject).toEqual({ kind: 'recipe', recipe_id: 'daily-brief', publisher_id: 'recued-core', config: { topic: 'reviewed' } });
    expect(requests[0]?.activation).toEqual({ kind: 'one_shot', run_at: new Date('2030-01-02T09:30').getTime(),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(onClose).toHaveBeenCalledTimes(1); expect(onPrepared).toHaveBeenCalledWith(result);
    expect(schedulesCreate).not.toHaveBeenCalled();
  });
  it('does not prepare a recurring or invalid-config action', async () => {
    const prepare = vi.fn(); const modal = wire({ recipe: recipeEntry(), preapprovalPrepare: prepare });
    await modal.reviewSchedule(); expect(modal.getState().schedule_error).toContain('Run once');
    modal.setRepeat(false); modal.setRunAtLocal('2030-01-02T09:30'); modal.setConfigText('[]');
    await modal.reviewSchedule(); expect(modal.getState().schedule_error).toContain('JSON object');
    expect(prepare).not.toHaveBeenCalled(); modal.destroy();
  });
});

// ── model ─────────────────────────────────────────────────────────

describe('run-modal model', () => {
  it('parseRunConfig: empty → {}, object passes, invalid + non-object throw', () => {
    expect(parseRunConfig('')).toEqual({});
    expect(parseRunConfig('   ')).toEqual({});
    expect(parseRunConfig('{"a":1}')).toEqual({ a: 1 });
    expect(() => parseRunConfig('{not json')).toThrow();
    expect(() => parseRunConfig('[1,2]')).toThrow(/JSON object/);
    expect(() => parseRunConfig('42')).toThrow(/JSON object/);
  });

  it('runTargetGate: non-targeted recipe is always ok', () => {
    const gate = runTargetGate(recipeEntry().recipe, '{}', {});
    expect(gate.assessment.ok).toBe(true);
    expect(gate.context).toEqual({});
  });

  it('runTargetGate: a context-targeted recipe blocks until the target is supplied', () => {
    const recipe = targetedEntry().recipe;
    const blocked = runTargetGate(recipe, '{}', {});
    expect(blocked.assessment.ok).toBe(false);
    expect(blocked.assessment.missing.some((t) => t.kind === 'context')).toBe(true);

    const ok = runTargetGate(recipe, '{}', { entity_id: '123' });
    expect(ok.assessment.ok).toBe(true);
    expect(ok.context).toEqual({ entity_id: '123' });
  });

  it('recipeSchedules filters by recipe_id', () => {
    const rows = [scheduleRow('a', 'daily-brief'), scheduleRow('b', 'other')];
    expect(recipeSchedules(rows, 'daily-brief').map((s) => s.schedule_id)).toEqual(['a']);
  });

  it('recipeDisplayName prefers metadata name, falls back to id', () => {
    expect(recipeDisplayName(recipeEntry())).toBe('Daily brief');
    const noName = recipeEntry('bare', { metadata: undefined });
    expect(recipeDisplayName(noName)).toBe('bare');
  });

  it('names who made a recipe, and asks for a missing record by the fields of the form', () => {
    expect(['recued-core', 'kitchen', 'acme'].map(recipeMaker)).toEqual(['Made by Recued', 'Your own recipe', 'Made by acme']);
    const variables = { deal_id: { label: 'Deal', type: 'text' } };
    expect(targetRequiredText([{ kind: 'config', key: 'deal_id' }, { kind: 'context', key: 'entity_id' }], variables))
      .toBe('This works on one record. Fill in “Deal” and “Entity ID” first.');
    expect(targetRequiredText([{ kind: 'page', key: 'page' }])).toMatch(/^This works on a page that is open in a connected browser\./u);
  });

  it('plural', () => {
    expect(plural(1, 'step')).toBe('1 step');
    expect(plural(2, 'step')).toBe('2 steps');
  });
});

// ── render ────────────────────────────────────────────────────────

describe('run-modal render', () => {
  it('leaves a place for a table, and other structured values to the open JSON editor instead of a lossy text input', () => {
    // Authored object hints are admitted at the recipe boundary ahead of the typed union.
    const entry = recipeEntry('structured', { variables: {
      customer: { label: 'Customer', type: 'object' },
      inputs: { label: 'Inputs', type: 'json' },
    } as unknown as RecipeDefinition['variables'] });
    const html = renderRunModal(stateWith({ config_text: JSON.stringify({ customer: { name: 'Ana' }, inputs: ['a', 'b'] }) }), entry, CAPS_FULL);
    expect(html).not.toContain('[object Object]');
    expect(html).not.toContain('data-var-key="customer"');
    expect(html).toContain(`${TABLE_VARIABLE_ATTR}="customer"`);
    expect(html).toContain('Inputs: change it under “Edit as JSON” below, as <code>inputs</code>.');
    expect(html).toMatch(/<details class="run-modal-advanced"[^>]*\sopen(?:\s|=|>)/);
    expect(html).toContain('&quot;name&quot;:&quot;Ana&quot;');
  });
  it('Run tab: title, tabs, variable widget, raw-JSON field, Run button', () => {
    const recipe = recipeEntry('daily-brief', {
      variables: { topic: { label: 'Topic', type: 'text', default: 'news' } },
    });
    const html = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(html).toContain(RUN_MODAL_OVERLAY_ATTR);
    expect(html).toContain('Daily brief');
    expect(html).toContain(RUN_MODAL_CONFIG_ATTR);
    expect(html).toContain('var-topic');
    expect(html).toContain('confirm-run');
    // Run tab active in the tablist.
    expect(html).toMatch(/data-active="true"[^>]*data-recued-run-modal-tab="run"/);
  });

  it('renders one selected tab stop linked to the active panel', () => {
    const html = renderRunModal(stateWith(), recipeEntry(), CAPS_FULL);
    expect(html).toMatch(
      /role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*data-recued-run-modal-tab="run"/,
    );
    expect(html).toMatch(
      /role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*data-recued-run-modal-tab="schedule"/,
    );
    expect(html).toContain(
      'role="tabpanel"\n          aria-labelledby="recued-run-modal-run-tab"',
    );
  });

  it('upgrades file_ref variables to an owner-file picker only when wired', () => {
    const recipe = recipeEntry('paid-document', {
      variables: {
        template_file_ref: {
          label: 'Markdown template',
          type: 'file_ref',
          default: 'file:template-1',
        },
      },
    });
    const fallback = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(fallback).toContain('data-var-type="file_ref"');
    expect(fallback).not.toContain('data-ref-picker="run-modal-var-file-ref-template_file_ref"');

    const picker = renderRunModal(stateWith(), recipe, {
      ...CAPS_FULL,
      canPickFiles: true,
    });
    expect(picker).toContain('data-ref-picker="run-modal-var-file-ref-template_file_ref"');
    expect(picker).toContain('role="combobox"');
    expect(picker).toContain('type="hidden" data-var-key="template_file_ref"');
  });

  it('upgrades file_ref[] variables to the ordered list only when wired', () => {
    const recipe = recipeEntry('social-post', {
      variables: {
        images: {
          label: 'Post images',
          type: 'file_ref[]',
          default: ['file:a', 'file:b'],
        },
      },
    });
    const fallback = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(fallback).toContain('data-var-type="file_ref_array"');
    expect(fallback).toContain('value="file:a, file:b"');
    expect(fallback).not.toContain('data-recued-file-refs-list');

    const picker = renderRunModal(stateWith(), recipe, {
      ...CAPS_FULL,
      canPickFiles: true,
    });
    expect(picker).toContain('data-recued-file-refs-variable="images"');
    expect(picker).toContain('data-recued-file-refs-list="images"');
    expect(picker).toContain('data-ref-picker="run-modal-var-file-refs-images"');
    // Seeded in DECLARED order — the value is a sequence, and the modal is
    // where a wrong one would ship.
    expect(picker.indexOf('file:a')).toBeLessThan(picker.indexOf('file:b'));
  });

  it('upgrades scoped record_ref variables only when a record inventory is wired', () => {
    const recipe = recipeEntry('tag-lines', {
      variables: {
        tree: {
          label: 'Which tree',
          type: 'record_ref',
          entity: 'tag',
          entity_filter: { root_ref: 'tag/departments' },
        },
      },
    });
    const fallback = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(fallback).toContain('data-var-type="record_ref"');
    expect(fallback).not.toContain('data-ref-picker="run-modal-var-record-ref-tree"');

    const picker = renderRunModal(stateWith(), recipe, {
      ...CAPS_FULL,
      canPickRecords: true,
    });
    expect(picker).toContain('data-ref-picker="run-modal-var-record-ref-tree"');
    expect(picker).toContain('data-recued-record-ref-entity="tag"');
    expect(picker).toContain(
      'data-recued-record-ref-filter="{&quot;root_ref&quot;:&quot;tag/departments&quot;}"',
    );
  });

  it('Run tab: result + error blocks', () => {
    const recipe = recipeEntry();
    const ran = renderRunModal(stateWith({ result: executeResponse() }), recipe, CAPS_FULL);
    expect(ran).toContain('Run completed');
    expect(ran).toContain('7 ms');
    expect(ran).toContain('1 step');
    const receipt = renderRunModal(stateWith({
      result: executeResponse(true, {
        run_facts: {
          steps_run: 34,
          items_total: 1_249,
          provider_calls: 2,
          total_tokens: 13_385,
          duration_ms: 42_000,
        },
      }),
    }), recipe, CAPS_FULL);
    expect(receipt).toContain(RUN_MODAL_FACTS_ATTR);
    expect(receipt).toContain(
      '34 steps · 1,249 items · 2 provider calls · 13,385 tokens · 42 seconds',
    );
    expect(receipt).not.toContain('7 ms');
    const failed = renderRunModal(
      stateWith({ result: executeResponse(false) }),
      recipe,
      CAPS_FULL,
    );
    expect(failed).toContain('Run returned errors');
    const awaiting = renderRunModal(
      stateWith({ result: executeResponse(false, { awaiting_approval: true }) }),
      recipe,
      CAPS_FULL,
    );
    expect(awaiting).toContain('Awaiting approval');
    expect(awaiting).not.toContain('Run returned errors');
    const terminated = renderRunModal(
      stateWith({ result: executeResponse(false, { run_terminated: 'killed' }) }),
      recipe,
      CAPS_FULL,
    );
    expect(terminated).toContain('Run terminated');
    expect(terminated).not.toContain('Run returned errors');
    const errored = renderRunModal(stateWith({ run_error: 'boom' }), recipe, CAPS_FULL);
    expect(errored).toContain('boom');
    expect(errored).toContain('role="alert"');
    // What the form asks for stands beside Run, not as a result below the form; a later error is a result again.
    const asked = renderRunModal(stateWith({ run_error: 'Days: type a number.', run_ask: 'Days: type a number.' }), recipe, CAPS_FULL);
    expect(asked.split('<footer')[1]).toContain('role="alert">Days: type a number.<');
    expect(asked).not.toContain('Run error');
    expect(renderRunModal(stateWith({ run_error: 'boom', run_ask: 'Days: type a number.' }), recipe, CAPS_FULL))
      .toContain('Run error');
  });

  it('⛔ Run tab: a run that returned errors says why (D-312)', () => {
    // It said only "Run returned errors": a mistyped channel failed with no
    // cause on screen, and the reason sat in the Logs detail.
    const recipe = recipeEntry();
    const failed = renderRunModal(stateWith({
      result: executeResponse(false, {
        errors: [{
          code: 'BAD_INPUT',
          message: 'notification-send: "slak" is not a channel',
          source: { recipe_id: 'daily-brief', step_id: 'send', ingredient_slug: null },
          details: { account_email: 'someone@example.com' },
        }],
      }),
    }), recipe, CAPS_FULL);
    expect(failed).toContain('Run returned errors');
    expect(failed).toContain(RUN_MODAL_REASON_ATTR);
    expect(failed).toContain('notification-send: &quot;slak&quot; is not a channel');
    // An error's details can carry addresses; only its message is shown.
    expect(failed).not.toContain('someone@example.com');
    // A hold says what it is already.
    const awaiting = renderRunModal(stateWith({
      result: executeResponse(false, { awaiting_approval: true, errors: [{ message: 'held' }] }),
    }), recipe, CAPS_FULL);
    expect(awaiting).not.toContain(RUN_MODAL_REASON_ATTR);
  });

  it('Run tab: not-wired execute degrades + disables Run', () => {
    const html = renderRunModal(stateWith(), recipeEntry(), {
      canExecute: false,
      canSchedule: true,
      canTrigger: false,
    });
    expect(html).toContain('Running is not available');
    expect(html).toMatch(/confirm-run"\s+disabled/);
  });

  it('keeps the in-flight Run control focusable but inert', () => {
    const html = renderRunModal(
      stateWith({ executing: true }),
      recipeEntry(),
      CAPS_FULL,
    );
    const button = html.match(/<button[^>]*confirm-run[^>]*>/)?.[0] ?? '';
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-busy="true"');
    expect(button).not.toMatch(/\sdisabled(?:\s|>)/);
  });

  it('keeps Close focusable but inert while any command is pending', () => {
    for (const pending of [
      { executing: true },
      { mutating: true },
      { trigger_mutating: true },
    ] satisfies Array<Partial<RunModalState>>) {
      const html = renderRunModal(stateWith(pending), recipeEntry(), CAPS_FULL);
      const button = html.match(/<button[^>]*run-modal-close[^>]*>/)?.[0] ?? '';
      expect(button).toContain('aria-disabled="true"');
      expect(button).not.toMatch(/\sdisabled(?:\s|>)/);
    }
  });

  it('Schedule tab: preset picker, rows, empty + not-available', () => {
    const recipe = recipeEntry();
    const withRows = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [scheduleRow('s1')] }),
      recipe,
      CAPS_FULL,
    );
    expect(withRows).toContain(RUN_MODAL_PRESET_ATTR);
    expect(withRows).toContain('id="run-modal-repeat"');
    expect(withRows).toContain('Add schedule');
    expect(withRows).toContain('toggle-schedule:off'); // an enabled row pauses
    expect(withRows).toContain('remove-schedule');
    expect(withRows).toMatch(/data-active="true"[^>]*data-recued-run-modal-tab="schedule"/);

    const empty = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [] }),
      recipe,
      CAPS_FULL,
    );
    expect(empty).toContain('No schedules');

    const noCaller = renderRunModal(stateWith({ tab: 'schedule' }), recipe, {
      canExecute: true,
      canSchedule: false,
      canTrigger: false,
    });
    expect(noCaller).toContain('Scheduling is not available');
  });

  it('names repeated schedule and trigger actions by stable rule identity', () => {
    const schedules = renderRunModal(
      stateWith({
        tab: 'schedule',
        schedules: [scheduleRow('s1'), scheduleRow('s2')],
      }),
      recipeEntry(),
      CAPS_FULL,
    );
    expect(schedules).toContain(
      'aria-label="Pause schedule Daily at 9:00 AM (s1)"',
    );
    expect(schedules).toContain(
      'aria-label="Pause schedule Daily at 9:00 AM (s2)"',
    );
    expect(schedules).toContain(
      'aria-label="Remove schedule Daily at 9:00 AM (s1)"',
    );
    expect(schedules).toContain(
      'aria-label="Remove schedule Daily at 9:00 AM (s2)"',
    );

    const triggers = renderRunModal(
      stateWith({
        tab: 'trigger',
        triggers: [triggerRow('t1'), triggerRow('t2')],
      }),
      recipeEntry(),
      CAPS_FULL,
    );
    expect(triggers).toContain(
      'aria-label="Pause trigger when an email arrives, changes or is removed (t1)"',
    );
    expect(triggers).toContain(
      'aria-label="Pause trigger when an email arrives, changes or is removed (t2)"',
    );
    expect(triggers).toContain(
      'aria-label="Remove trigger when an email arrives, changes or is removed (t1)"',
    );
    expect(triggers).toContain(
      'aria-label="Remove trigger when an email arrives, changes or is removed (t2)"',
    );
    // The row says it in words; the raw pattern stays on its meta line, since
    // this tab's Add form takes patterns.
    expect(triggers).toContain('<div>when an email arrives, changes or is removed');
    expect(triggers).toContain('<code>data.mail.**</code> · last fired');
  });

  it('keeps Add schedule focusable but inert during a mutation', () => {
    const html = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [], mutating: true }),
      recipeEntry(),
      CAPS_FULL,
    );
    const button = html.match(/<button[^>]*add-schedule[^>]*>/)?.[0] ?? '';
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-busy="true"');
    expect(button).not.toMatch(/\sdisabled(?:\s|>)/);
  });

  it('keeps schedule row actions focusable but inert during a mutation', () => {
    const html = renderRunModal(
      stateWith({
        tab: 'schedule',
        schedules: [scheduleRow('s1')],
        mutating: true,
      }),
      recipeEntry('daily-brief', { variables: { topic: 'news' } }),
      CAPS_FULL,
    );
    for (const action of [
      'toggle-schedule:off',
      'remove-schedule',
    ]) {
      const button = html.match(
        new RegExp(`<button[^>]*${action}[^>]*>`),
      )?.[0] ?? '';
      expect(button).toContain('aria-disabled="true"');
      expect(button).toContain('aria-busy="true"');
      expect(button).not.toMatch(/\sdisabled(?:\s|>)/);
    }
  });

  it('keeps trigger actions focusable but inert during a mutation', () => {
    const html = renderRunModal(
      stateWith({
        tab: 'trigger',
        triggers: [triggerRow('t1')],
        trigger_mutating: true,
        pattern_text: 'data.mail.**',
      }),
      recipeEntry('daily-brief', { variables: { topic: 'news' } }),
      CAPS_FULL,
    );
    for (const action of [
      'add-trigger',
      'toggle-trigger:off',
      'remove-trigger',
    ]) {
      const button = html.match(
        new RegExp(`<button[^>]*${action}[^>]*>`),
      )?.[0] ?? '';
      expect(button).toContain('aria-disabled="true"');
      expect(button).toContain('aria-busy="true"');
      expect(button).not.toMatch(/\sdisabled(?:\s|>)/);
    }
  });

  it('D-319 — a schedule or trigger has no settings of its own: the tabs ask which dish to add to, never for settings', () => {
    const recipe = recipeEntry('daily-brief', {
      variables: { topic: { label: 'Topic', type: 'text', default: 'news' } } as RecipeDefinition['variables'],
    });
    for (const tab of ['schedule', 'trigger'] as const) {
      const html = renderRunModal(
        stateWith({ tab, schedules: [], triggers: [], dish_id: 'dsh_home' }),
        recipe,
        CAPS_FULL,
        TWO_DISHES,
      );
      expect(html, tab).not.toContain('var-topic');
      expect(html, tab).not.toContain('Config for');
      expect(html, tab).toContain('Add to');
      expect(html, tab).toContain('<option value="dsh_home" selected>Home</option>');
      expect(html, tab).toContain('<option value="dsh_work">Main</option>');
    }
    // One dish: nothing to choose.
    const one = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [], dish_id: 'dsh_work' }),
      recipe,
      CAPS_FULL,
      [TWO_DISHES[0]!],
    );
    expect(one).not.toContain('Add to');
  });

  it('D-222 keeps invoke fields labeled; D-319 a schedule asks for none', () => {
    const recipe = recipeEntry('d-222-fields', {
      variables: {
        labeled: { label: 'Labeled input', type: 'text', default: 'shown' },
        bare_default: 'configure-only',
        required_compatibility: null,
      },
    });

    const invoke = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(invoke).toContain('var-labeled');
    expect(invoke).toContain('var-required_compatibility');
    expect(invoke).not.toContain('var-bare_default');

    // D-319 — a schedule asks for none: it runs with its dish's settings.
    const schedule = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [] }),
      recipe,
      CAPS_FULL,
    );
    expect(schedule).not.toContain('var-');
  });

  it('D-222 gives primitive-only recipes an explicit raw override path', () => {
    const recipe = recipeEntry('d-222-defaults', {
      variables: { limit: 25, include_closed: false },
    });
    const html = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(html).toContain('<summary>Edit as JSON</summary>');
    expect(html).toContain('There is nothing to fill in.');
    // The fold names what can be written there, with the values of now.
    expect(html).toContain('Settings that have no field here: <code>limit</code> (now 25), <code>include_closed</code> (now false).');
    expect(html).toContain(RUN_MODAL_CONFIG_ATTR);
    expect(html).not.toContain('var-limit');
    expect(html).not.toContain('var-include_closed');
    expect(html).toContain('confirm-run');
    // ...and the raw editor must not claim fields the invoke filter withheld.
    // The qualifier describes "the fields above", and there are none here: the
    // copy keyed on `varKeys` (declared) rather than on rendered rows, so a
    // primitive-only recipe pointed a reader at an empty panel.
    expect(html).not.toContain('the fields above');
  });

  // The positive case that keeps the assertion above a fix and not a deletion:
  // where fields DO render, the qualifier must still be there.
  it('D-222 keeps the "fields above" qualifier where invoke fields do render', () => {
    const recipe = recipeEntry('d-222-labeled', {
      variables: { status: { label: 'Status', type: 'text', default: 'open' } },
    });
    const html = renderRunModal(stateWith(), recipe, CAPS_FULL);
    expect(html).toContain('var-status');
    expect(html).toContain('They win over the fields above.');
    expect(html).not.toContain('There is nothing to fill in.');
  });

  it('D-319 — a row has no Config of its own, and names its dish once there are several', () => {
    const recipe = recipeEntry('daily-brief', { variables: { topic: 'news' } });

    const sched = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [{ ...scheduleRow('s1'), dish_id: 'dsh_home' }] }),
      recipe,
      CAPS_FULL,
      TWO_DISHES,
    );
    expect(sched).not.toContain('config-schedule');
    expect(sched).toContain(' · for Home');

    const trig = renderRunModal(
      stateWith({ tab: 'trigger', triggers: [{ ...triggerRow('t1'), dish_id: 'dsh_work' }] }),
      recipe,
      CAPS_FULL,
      TWO_DISHES,
    );
    expect(trig).not.toContain('config-trigger');
    expect(trig).toContain(' · for Main');

    // One dish: a row need not say whose it is.
    const one = renderRunModal(
      stateWith({ tab: 'schedule', schedules: [{ ...scheduleRow('s1'), dish_id: 'dsh_work' }] }),
      recipe,
      CAPS_FULL,
      [TWO_DISHES[0]!],
    );
    expect(one).not.toContain(' · for ');
  });

  it('hides the Schedule tab for a run-only host (no schedule caller wired)', () => {
    // The recipes route opens the modal run-only (scheduling lives in its
    // Automation modal); an unwired Schedule tab would only lead to a dead
    // "not available" panel, so it is suppressed on the Run tab.
    const html = renderRunModal(stateWith(), recipeEntry(), {
      canExecute: true,
      canSchedule: false,
      canTrigger: false,
    });
    expect(html).toContain('data-recued-run-modal-tab="run"');
    expect(html).not.toContain('data-recued-run-modal-tab="schedule"');
  });
});

// ── wire ──────────────────────────────────────────────────────────

describe('run-modal wire', () => {
  const accountPrefill = () => ({ config: { person: '42', email: 'ana@example.test', local: 'keep' },
    context: { contact_email: 'ana@example.test' }, connections: { crm: 'sales' },
    connectionRevisions: { crm: 'a'.repeat(64) },
    connectionFields: { crm: { config: ['person', 'email'], context: ['contact_email'] } } });
  const accountSlots = (revision = 'a'.repeat(64)) => ({ slots: [{ slot: 'crm', variables: [], connections: [
    { connection_name: 'sales', connection_revision: revision, display_name: 'Sales', is_default: true },
  ] }] });

  it('rechecks source accounts on submission and sends their expected revisions', async () => {
    const execute = vi.fn(async () => executeResponse());
    const connectionSlots = vi.fn(async () => accountSlots());
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: accountPrefill(), execute, connectionSlots });
    await Promise.resolve();
    await handle.confirmRun();
    expect(connectionSlots).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ connections: { crm: 'sales' },
      connection_revisions: { sales: 'a'.repeat(64) } }));
    handle.destroy();
  });

  it.each(['replaced', 'removed', 'unversioned'])('requires review after an account is %s, preserving edits and unrelated fields', async change => {
    const execute = vi.fn(async () => executeResponse());
    let current = accountSlots();
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: accountPrefill(), execute,
      connectionSlots: async () => current });
    await Promise.resolve();
    handle.setConfigText('{"person":"42","email":"edited@example.test","local":"keep"}');
    current = change === 'removed' ? { slots: [] } : accountSlots(change === 'unversioned' ? '' : 'b'.repeat(64));
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).toContain('account used by the page changed');
    expect(JSON.parse(handle.getState().config_text)).toEqual({ email: 'edited@example.test', local: 'keep' });
    expect(handle.getState().target_values).toEqual({});
    handle.setTab('schedule'); handle.setTab('run');
    expect(JSON.parse(handle.getState().config_text)).not.toHaveProperty('person');
    handle.destroy();
  });

  it('keeps a failed account recheck retryable without sending a run', async () => {
    const execute = vi.fn(async () => executeResponse());
    let fail = false;
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: accountPrefill(), execute,
      connectionSlots: async () => { if (fail) throw new Error('Account check unavailable'); return accountSlots(); } });
    await Promise.resolve(); fail = true;
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState()).toMatchObject({ executing: false, run_error: 'Account check unavailable' });
    expect(JSON.parse(handle.getState().config_text).person).toBe('42');
    fail = false;
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledOnce();
    handle.destroy();
  });

  it('holds duplicate submissions and requires review if arguments change during an account recheck', async () => {
    let resolve!: (value: ReturnType<typeof accountSlots>) => void;
    const execute = vi.fn(async () => executeResponse());
    const connectionSlots = vi.fn().mockResolvedValueOnce(accountSlots())
      .mockImplementationOnce(() => new Promise<ReturnType<typeof accountSlots>>(done => { resolve = done; }));
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: accountPrefill(), execute, connectionSlots });
    await Promise.resolve();
    const pending = handle.confirmRun();
    expect(handle.getState().executing).toBe(true);
    await handle.confirmRun();
    handle.setConfigText('{"person":"edited"}');
    resolve(accountSlots()); await pending;
    expect(execute).not.toHaveBeenCalled();
    expect(connectionSlots).toHaveBeenCalledTimes(2);
    expect(handle.getState().run_error).toContain('Arguments changed');
    handle.destroy();
  });

  it('keeps page-prefilled arguments and later edits on Run when switching to setup tabs', () => {
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana' });
    handle.setConfigText('{"contact_id":"edited"}');
    handle.setTargetValue('contact_email', 'ana@example.test');
    handle.setContextValues({ extra: { count: 1 } });
    handle.setConnection('crm', 'sales');
    handle.setTab('schedule');
    expect(handle.getState()).toMatchObject({ config_text: '{}', target_values: {}, context_values: {}, connection_choice: {} });
    handle.setConfigText('{"topic":"daily"}');
    handle.setTab('trigger');
    expect(handle.getState().config_text).toBe('{"topic":"daily"}');
    handle.setTab('run');
    expect(handle.getState()).toMatchObject({ config_text: '{"contact_id":"edited"}',
      target_values: { contact_email: 'ana@example.test' }, context_values: { extra: { count: 1 } }, connection_choice: { crm: 'sales' } });
    handle.setTab('schedule');
    expect(handle.getState().config_text).toBe('{"topic":"daily"}');
    handle.destroy();
  });

  it('clears untouched values from the changed account while retaining edits and other sources', () => {
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: {
      config: { person: '42', email: 'ana@example.test', local: 'keep', company: '7', details: { name: 'Ana', active: true } },
      context: { contact_email: 'ana@example.test', company_id: '7' },
      connections: { crm: 'sales', company: 'office' },
      connectionFields: { crm: { config: ['person', 'email', 'details'], context: ['contact_email'] },
        company: { config: ['company'], context: ['company_id'] } },
    } });
    expect(JSON.parse(handle.getState().config_text).person).toBe('42');
    handle.setConfigText(JSON.stringify({ person: '42', email: 'edited@example.test', local: 'keep', company: '7',
      details: { active: true, name: 'Ana' } }));
    handle.setConnection('crm', 'personal');
    expect(JSON.parse(handle.getState().config_text)).toEqual({ email: 'edited@example.test', local: 'keep', company: '7' });
    expect(handle.getState()).toMatchObject({ target_values: { company_id: '7' },
      connection_choice: { crm: 'personal', company: 'office' }, prefill_cleared: true });
    handle.setTab('schedule'); handle.setTab('run');
    expect(JSON.parse(handle.getState().config_text)).not.toHaveProperty('person');
    handle.destroy();
  });

  it('preserves invalid raw JSON and the source account until the JSON is fixed', () => {
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', pagePrefill: {
      config: { person: '42' }, context: {}, connections: { crm: 'sales' },
      connectionFields: { crm: { config: ['person'], context: [] } },
    } });
    handle.setConfigText('{unfinished');
    handle.setConnection('crm', 'personal');
    expect(handle.getState()).toMatchObject({ config_text: '{unfinished', connection_choice: { crm: 'sales' },
      run_error: 'Repair the JSON before you change the account.' });
    handle.setConfigText('{"person":"42"}');
    handle.setConnection('crm', 'personal');
    expect(JSON.parse(handle.getState().config_text)).toEqual({});
    expect(handle.getState().connection_choice).toEqual({ crm: 'personal' });
    handle.destroy();
  });

  it('does not restore source-account targets after changing dishes on a setup tab', () => {
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', dishes: TWO_DISHES, pagePrefill: {
      config: { person: '42' }, context: { contact_email: 'ana@example.test' }, connections: { crm: 'sales' },
      connectionFields: { crm: { config: ['person'], context: ['contact_email'] } },
    } });
    handle.setTab('schedule'); handle.setDish('dsh_home'); handle.setTab('run');
    expect(handle.getState()).toMatchObject({ config_text: '{}', target_values: {}, connection_choice: {} });
    handle.destroy();
  });

  it.each([false, true])('pins a page source account even when the displayed default would omit it (single=%s)', async single => {
    const execute = vi.fn(async () => executeResponse());
    const sales = { connection_name: 'sales', display_name: 'Sales', is_default: true };
    const handle = wire({ recipe: recipeEntry(), execute, prefillSource: 'Ana', connectionSlots: async () => ({
      slots: [{ slot: 'crm', variables: [], connections: single ? [sales]
        : [sales, { connection_name: 'personal', display_name: 'Personal', is_default: false }] }],
    }) });
    await Promise.resolve();
    handle.setConnection('crm', 'sales');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ connections: { crm: 'sales' } }));
    handle.destroy();
  });

  it('does not resurrect another dish\'s overrides when returning from a setup tab', () => {
    const handle = wire({ recipe: recipeEntry(), prefillSource: 'Ana', dishes: TWO_DISHES });
    handle.setConfigText('{"topic":"page topic"}');
    handle.setTab('schedule');
    handle.setDish('dsh_home');
    handle.setTab('run');
    expect(handle.getState()).toMatchObject({ dish_id: 'dsh_home', config_text: '{}' });
    handle.destroy();
  });

  it('preserves structured page overrides through review and dispatch', async () => {
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe: recipeEntry('structured', { variables: {
      customer: { label: 'Customer', type: 'object' },
    } as unknown as RecipeDefinition['variables'] }), execute, prefillSource: 'Ana' });
    handle.setConfigText('{"customer":{"name":"Ana"}}');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ config: { customer: { name: 'Ana' } } }));
    expect(handle.getState().result?.success).toBe(true);
    handle.destroy();
  });
  it('confirmRun executes with parsed config + paints the result', async () => {
    const execute = vi.fn(async () => executeResponse());
    const onRan = vi.fn();
    const handle = wire({ recipe: recipeEntry(), execute, onRan });
    handle.setConfigText('{"topic":"pipeline"}');
    await handle.confirmRun();

    expect(execute).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      config: { topic: 'pipeline' },
    });
    expect(handle.getState().result?.success).toBe(true);
    expect(handle.element.innerHTML).toContain('Run completed');
    expect(onRan).toHaveBeenCalledTimes(1);
  });

  it('D-222 raw overrides still reach a bare primitive variable', async () => {
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({
      recipe: recipeEntry('daily-brief', { variables: { limit: 25 } }),
      execute,
    });
    handle.setConfigText('{"limit":50}');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      config: { limit: 50 },
    });
  });

  it('confirmRun rejects invalid config without calling execute', async () => {
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe: recipeEntry(), execute });
    handle.setConfigText('{not json');
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).not.toBeNull();
  });

  it('⛔ confirmRun blocks a required list with every box unticked (D-314)', async () => {
    // An empty weekday list reaches the time watcher as no days: the recipe
    // would never run, and nothing on screen would say why.
    const execute = vi.fn(async () => executeResponse());
    const weekdays = { label: 'Weekdays', type: 'array', options: ['@weekdays'], default: [1, 2, 3, 4, 5] };
    const handle = wire({
      recipe: recipeEntry('daily-brief', { variables: { weekdays } as never }),
      execute,
    });
    handle.setConfigText('{"weekdays":[]}');
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).toBe('Weekdays: tick at least one.');

    handle.setConfigText('{"weekdays":[6,7]}');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith({ recipe_id: 'daily-brief', config: { weekdays: [6, 7] } });
  });

  it('confirmRun blocks a missing target, then runs with context once supplied', async () => {
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe: targetedEntry(), execute });
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).not.toBeNull();

    handle.setTargetValue('entity_id', '123');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith({
      recipe_id: 'detect-risk',
      config: {},
      context: { entity_id: '123' },
    });
  });

  it.each([
    ['⛔ the wait runs out', 'timeout', /^Still running on your server\. .*in Logs\.$/],
    ['the connection drops after it was sent', 'connection_lost', /^The connection dropped while this ran.*Logs shows how it ended\.$/],
  ])('a run whose answer never came is not reported as failed: %s', async (_label, code, copy) => {
    // A run that outlived the wait finished on the server; it read as
    // "webclient rpc: method 'execute' did not respond within 30000ms".
    const execute = vi.fn(async () => {
      throw Object.assign(new Error('webclient rpc: transport detail'), { code });
    });
    const handle = wire({ recipe: recipeEntry(), execute });
    await handle.confirmRun();
    expect(handle.getState().run_error).toMatch(copy);
  });

  it('any other failure is the error it is', async () => {
    const execute = vi.fn(async () => {
      throw Object.assign(new Error('Recipe not installed'), { code: 'not_found' });
    });
    const handle = wire({ recipe: recipeEntry(), execute });
    await handle.confirmRun();
    expect(handle.getState().run_error).toBe('Recipe not installed');
  });

  it('confirmRun with no execute caller surfaces the not-wired note', async () => {
    const handle = wire({ recipe: recipeEntry() });
    await handle.confirmRun();
    expect(handle.getState().run_error).toMatch(/not available/);
  });

  it('schedule mutations call the right callers and reload', async () => {
    const list = vi.fn(async () => ({ schedules: [scheduleRow('s1')] }));
    const create = vi.fn(async () => ({ schedule: scheduleRow('s2') }));
    const update = vi.fn(async () => ({ schedule: scheduleRow('s1', 'daily-brief', false) }));
    const del = vi.fn(async () => ({ deleted: true as const }));
    const handle = wire({
      recipe: recipeEntry(),
      schedulesList: list,
      schedulesCreate: create,
      schedulesUpdate: update,
      schedulesDelete: del,
      initialTab: 'schedule',
    });

    handle.setPreset('0 9 * * *');
    await handle.addSchedule();
    expect(create).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      publisher_id: 'recued-core', // defaulted from the recipe entry
      cron_expression: '0 9 * * *',
    });

    await handle.toggleSchedule('s1', false);
    expect(update).toHaveBeenCalledWith({ schedule_id: 's1', enabled: false });

    await handle.removeSchedule('s1');
    expect(del).toHaveBeenCalledWith({ schedule_id: 's1' });

    // Each mutation reloads the list (initial load + 3 mutations).
    expect(list).toHaveBeenCalledTimes(4);
    expect(handle.getState().schedules).not.toBeNull();
  });

  it('addSchedule: publisherId overrides the recipe publisher', async () => {
    const create = vi.fn(async () => ({ schedule: scheduleRow('s2') }));
    const handle = wire({
      recipe: recipeEntry(), // publisher_id 'recued-core'
      schedulesList: vi.fn(async () => ({ schedules: [] })),
      schedulesCreate: create,
      publisherId: 'override-pub',
    });
    handle.setPreset('0 9 * * *');
    await handle.addSchedule();
    expect(create).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      publisher_id: 'override-pub',
      cron_expression: '0 9 * * *',
    });
  });

  it('D-319 — addSchedule/addTrigger add to the chosen dish and carry no settings, whatever the Run tab holds', async () => {
    const recipe = recipeEntry('daily-brief', { variables: { topic: 'news' } });

    const createS = vi.fn(async () => ({ schedule: scheduleRow('s2') }));
    const sHandle = wire({
      recipe,
      dishes: TWO_DISHES,
      dish_id: 'dsh_home',
      schedulesList: vi.fn(async () => ({ schedules: [] })),
      schedulesCreate: createS,
      initialTab: 'schedule',
    });
    sHandle.setPreset('0 9 * * *');
    sHandle.setConfigText('{"topic":"pipeline"}');
    await sHandle.addSchedule();
    expect(createS).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      publisher_id: 'recued-core',
      cron_expression: '0 9 * * *',
      dish_id: 'dsh_home',
    });

    // Opened from no dish: the main one.
    const createT = vi.fn(async () => ({ trigger: triggerRow('t2') }));
    const tHandle = wire({
      recipe,
      dishes: TWO_DISHES,
      triggersList: vi.fn(async () => ({ triggers: [] })),
      triggersCreate: createT,
      initialTab: 'trigger',
    });
    tHandle.setPatternText('data.mail.**');
    tHandle.setConfigText('{"topic":"pipeline"}');
    await tHandle.addTrigger();
    expect(createT).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      publisher_id: 'recued-core',
      pattern: 'data.mail.**',
      dish_id: 'dsh_work',
    });
  });

  it('D-319 — a schedule reads nothing from the Run tab, so a raw config that does not parse does not stop it', async () => {
    const create = vi.fn(async () => ({ schedule: scheduleRow('s2') }));
    const handle = wire({
      recipe: recipeEntry('daily-brief', { variables: { topic: 'news' } }),
      schedulesList: vi.fn(async () => ({ schedules: [] })),
      schedulesCreate: create,
      initialTab: 'schedule',
    });
    handle.setPreset('0 9 * * *');
    handle.setConfigText('{not json');
    await handle.addSchedule();
    // A recipe with no dish: the server adds it to the main dish.
    expect(create).toHaveBeenCalledWith({ recipe_id: 'daily-brief', publisher_id: 'recued-core', cron_expression: '0 9 * * *' });
    expect(handle.getState().schedule_error).toBeNull();
  });

  it('D-319 — Run as: the fields show the chosen dish’s settings; a run sends only what changed, as that dish', async () => {
    const recipe = recipeEntry('daily-brief', {
      variables: { topic: { label: 'Topic', type: 'text', default: 'news' } } as RecipeDefinition['variables'],
    });
    const dishes = [
      dishOf('dsh_work', true, '', { topic: 'work news' }),
      { ...dishOf('dsh_home', false, 'Home'), group_id: 'dgrp_home', inherited_config: { topic: 'home news' } },
    ];
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe, dishes, execute });
    // The main dish, unless opened from another.
    expect(handle.getState().dish_id).toBe('dsh_work');
    expect(handle.element.innerHTML).toContain('Run as');
    expect(handle.element.innerHTML).toContain('work news');

    handle.setDish('dsh_home');
    expect(handle.element.innerHTML).toContain('home news');
    expect(handle.element.innerHTML).not.toContain('work news');
    await handle.confirmRun();
    expect(execute).toHaveBeenLastCalledWith({ recipe_id: 'daily-brief', config: {}, dish_id: 'dsh_home' });

    // A value changed for this run alone — the field shows the change, not
    // the dish's value under it.
    handle.setConfigText('{"topic":"just this once"}');
    expect(handle.element.innerHTML).toContain('just this once');
    expect(handle.element.innerHTML).not.toContain('home news');
    await handle.confirmRun();
    expect(execute).toHaveBeenLastCalledWith({ recipe_id: 'daily-brief', config: { topic: 'just this once' }, dish_id: 'dsh_home' });

    // Another dish starts from its own settings: the change was that run's.
    handle.setDish('dsh_work');
    expect(handle.getState().config_text).toBe('{}');
    // Not a dish of this recipe: nothing changes.
    handle.setDish('dsh_elsewhere');
    expect(handle.getState().dish_id).toBe('dsh_work');
  });

  it('⛔ a number box left empty: Run asks for a needed one; an optional one leaves out the dish’s own value', async () => {
    const recipe = recipeEntry('correct-money', { variables: {
      price: { label: 'Customer price', type: 'number', default: 85 },
      tip: { label: 'Tip', type: 'number', optional: true },
      days: 30,
    } });
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe, dishes: [dishOf('dsh_main', true, '', { price: 90, tip: 5 })], execute });
    const type = (varKey: string, value: string): void => (handle.element as unknown as FakeEl).dispatch('input', { target: {
      value, dataset: { varKey, varType: 'number' }, hasAttribute: () => false, getAttribute: () => null, closest: () => null,
    } });

    type('price', '');
    type('tip', '');
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).toBe('Customer price: type a number.');
    expect(handle.element.innerHTML.split('<footer')[1]).toContain('Customer price: type a number.');

    type('price', '0');
    await handle.confirmRun();
    // `null` says "no tip": without the key, the run would take the dish's 5.
    expect(execute).toHaveBeenCalledWith({ recipe_id: 'correct-money', config: { price: 0, tip: null }, dish_id: 'dsh_main' });
  });

  it('⛔ a choice nobody made: Run asks for a needed one; an optional one set back to "Not set" leaves out the dish’s own', async () => {
    const recipe = recipeEntry('record-outcome', { variables: {
      outcome: { label: 'Outcome', type: 'enum', options: ['won', 'lost'] },
      visible: { label: 'Visible', type: 'boolean', optional: true },
    } });
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe, dishes: [dishOf('dsh_main', true, '', { visible: true })], execute });
    const choose = (varKey: string, varType: string, value: string): void => (handle.element as unknown as FakeEl).dispatch('change', { target: {
      value, tagName: 'SELECT', dataset: { varKey, varType }, hasAttribute: () => false, getAttribute: () => null, closest: () => null,
    } });

    choose('visible', 'boolean', '');
    await handle.confirmRun();
    expect(execute).not.toHaveBeenCalled();
    expect(handle.getState().run_error).toBe('Outcome: choose one.');

    choose('outcome', 'select', 'lost');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith({ recipe_id: 'record-outcome', config: { visible: null, outcome: 'lost' }, dish_id: 'dsh_main' });
  });

  it('D-319 — opened from no dish, it runs as the main one, wherever the list has it', async () => {
    const dishes = [dishOf('dsh_home', false, 'Home'), dishOf('dsh_work', true, 'Work')];
    const handle = wire({ recipe: recipeEntry(), dishes, execute: vi.fn(async () => executeResponse()) });
    expect(handle.getState().dish_id).toBe('dsh_work');
    // Opened from a dish of another recipe: the main one too.
    expect(wire({ recipe: recipeEntry(), dishes, dish_id: 'dsh_elsewhere' }).getState().dish_id).toBe('dsh_work');
  });

  it('D-319 — with no dishes, a run names none (the server takes the main dish’s settings)', async () => {
    const execute = vi.fn(async () => executeResponse());
    const handle = wire({ recipe: recipeEntry(), execute });
    expect(handle.getState().dish_id).toBeNull();
    expect(handle.element.innerHTML).not.toContain('Run as');
    await handle.confirmRun();
    expect(execute).toHaveBeenCalledWith({ recipe_id: 'daily-brief', config: {} });
  });

  it('imperative setters repaint the visible controls', () => {
    const cfg = wire({ recipe: recipeEntry(), execute: vi.fn(async () => executeResponse()) });
    cfg.setConfigText('{"topic":"synced"}');
    // The textarea is HTML-escaped, so assert the literal (unescaped) tokens.
    expect(cfg.element.innerHTML).toContain('topic');
    expect(cfg.element.innerHTML).toContain('synced');
    expect(cfg.getState().config_text).toBe('{"topic":"synced"}');

    const tgt = wire({ recipe: targetedEntry(), execute: vi.fn(async () => executeResponse()) });
    tgt.setTargetValue('entity_id', 'deal-42');
    expect(tgt.element.innerHTML).toContain('deal-42');
  });

  it('schedule actions with no caller surface the not-wired note', async () => {
    const handle = wire({ recipe: recipeEntry() });
    await handle.addSchedule();
    expect(handle.getState().schedule_error).toMatch(/not available/);
  });

  it('Escape closes (fires onClose) and destroy is idempotent', () => {
    const onClose = vi.fn();
    const doc = makeDoc();
    const handle = wireRunModal({
      document: doc as unknown as Document,
      recipe: recipeEntry(),
      execute: vi.fn(async () => executeResponse()),
      onClose,
    });
    expect((handle.element as unknown as FakeEl).removed).toBe(false);
    doc.fireKeydown('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((handle.element as unknown as FakeEl).removed).toBe(true);
    handle.destroy(); // idempotent — no throw, no second onClose
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves a composing Escape to the active IME', () => {
    const onClose = vi.fn();
    const doc = makeDoc();
    const handle = wireRunModal({
      document: doc as unknown as Document,
      recipe: recipeEntry(),
      execute: vi.fn(async () => executeResponse()),
      onClose,
    });
    doc.fireKeydown('Escape', true);
    expect(onClose).not.toHaveBeenCalled();
    expect((handle.element as unknown as FakeEl).removed).toBe(false);

    doc.fireKeydown('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((handle.element as unknown as FakeEl).removed).toBe(true);
  });

  it('holds Escape dismissal until an in-flight mutation settles', async () => {
    const onClose = vi.fn();
    const doc = makeDoc();
    let finishCreate!: (value: { schedule: ServerSchedule }) => void;
    const handle = wireRunModal({
      document: doc as unknown as Document,
      recipe: recipeEntry(),
      schedulesList: vi.fn(async () => ({ schedules: [scheduleRow('s2')] })),
      schedulesCreate: vi.fn(() =>
        new Promise<{ schedule: ServerSchedule }>((resolve) => {
          finishCreate = resolve;
        })),
      initialTab: 'schedule',
      onClose,
    });

    const pending = handle.addSchedule();
    expect(handle.getState().mutating).toBe(true);
    expect(handle.hasInFlightWork()).toBe(true);
    doc.fireKeydown('Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect((handle.element as unknown as FakeEl).removed).toBe(false);

    finishCreate({ schedule: scheduleRow('s2') });
    await pending;
    expect(handle.hasInFlightWork()).toBe(false);
    doc.fireKeydown('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((handle.element as unknown as FakeEl).removed).toBe(true);
  });

  it('injects its stylesheet once per document', () => {
    const doc = makeDoc();
    wireRunModal({ document: doc as unknown as Document, recipe: recipeEntry() });
    wireRunModal({ document: doc as unknown as Document, recipe: recipeEntry() });
    expect(doc.styles.length).toBe(1);
    const styles = doc.styles[0]?.textContent ?? '';
    expect(styles).toContain(
      '.run-modal-panel {\n  box-sizing: border-box;',
    );
    expect(styles).toContain(
      '.run-modal-tab {\n  box-sizing: border-box;\n  min-height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-button {\n  box-sizing: border-box;\n  appearance: none;\n  min-width: 36px;\n  min-height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-select {\n  box-sizing: border-box;\n  max-width: 100%;\n  min-height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-actions > label.run-modal-copy {\n  box-sizing: border-box;\n  min-height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-panel .ref-picker-clear {\n  right: 0;\n  width: 36px;\n  height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-panel .var-file-refs-btn {\n  width: 36px;\n  height: 36px;',
    );
    expect(styles).toContain(
      '.run-modal-rule-row {\n  box-sizing: border-box;\n  min-width: 0;\n  max-width: 100%;',
    );
    expect(styles).toContain(
      '@media (max-width: 520px) {\n  .run-modal-header {\n    align-items: flex-start;',
    );
    expect(styles).toContain(
      'grid-template-columns: minmax(0, 1fr) auto;',
    );
    expect(styles).toContain(
      '.run-modal-close {\n  flex: 0 0 auto;\n  margin-left: auto;',
    );
    expect(styles).toContain(
      '.run-modal-rule-row {\n    align-items: stretch;\n    flex-direction: column;',
    );
  });
});

// ── D-315 §5.1 — "A mail fact" on the Trigger tab ─────────────────

describe('run-modal: a mail fact trigger', () => {
  // On one kind of email (ruling 43), or any kind that has what it watches
  // (ruling 42): `type` ''.
  const draft = (over: Record<string, unknown> = {}) => ({
    type: '', fields: [] as string[], where_variable: '', where_value: '', template_id: '', ...over,
  });

  it('turns the picks into the shorthand the server compiles', () => {
    expect(mailFactCreateArgs(draft())).toEqual({ on: 'mail_fact' });
    expect(mailFactCreateArgs(draft({ type: 'shipment', fields: ['state', 'last_email_at'] })))
      .toEqual({ on: 'mail_fact.shipment', fields: ['state', 'last_email_at'] });
    expect(mailFactCreateArgs(draft({ type: 'nope' }))).toEqual({ error: 'Choose a kind of email.' });
    // On one kind, only its own values: a shipment has no notice.
    expect(mailFactCreateArgs(draft({ type: 'shipment', where_variable: 'notice', where_value: 'reminder' })))
      .toEqual({ error: 'Choose what the fact must say.' });
    expect(mailFactCreateArgs(draft({ fields: ['state'], where_variable: 'state', where_value: 'delivered', template_id: 'mtpl_1' })))
      .toEqual({ on: 'mail_fact', fields: ['state'], where: { state: 'delivered', template: 'mtpl_1' } });
    expect(mailFactCreateArgs(draft({ where_variable: 'complete', where_value: 'true' }))).toEqual({
      on: 'mail_fact', where: { complete: true },
    });
    expect(mailFactCreateArgs(draft({ where_variable: 'party_size', where_value: '4' })))
      .toEqual({ on: 'mail_fact', where: { party_size: 4 } });
    expect(mailFactCreateArgs(draft({ where_variable: 'state' }))).toEqual({ error: 'Say which state it must be.' });
    expect(mailFactCreateArgs(draft({ where_variable: 'complete' }))).toEqual({ error: 'Choose yes or no.' });
    // Money is no "only when": no kind can compare it.
    expect(mailFactCreateArgs(draft({ where_variable: 'total', where_value: '5' }))).toEqual({ error: 'Choose what the fact must say.' });
  });

  it('writes a typed value as the fact stores it: text collapsed, an id without spaces', () => {
    expect(mailFactCreateArgs(draft({ where_variable: 'carrier', where_value: '  Royal   Mail ' })))
      .toEqual({ on: 'mail_fact', where: { carrier: 'Royal Mail' } });
    expect(mailFactCreateArgs(draft({ where_variable: 'tracking_number', where_value: ' 1Z 999 AA1 ' })))
      .toEqual({ on: 'mail_fact', where: { tracking_number: '1Z999AA1' } });
    expect(mailFactCreateArgs(draft({ where_variable: 'carrier', where_value: '   ' })))
      .toEqual({ error: 'Say which carrier it must be.' });
    expect(mailFactCreateArgs(draft({ where_variable: 'party_size', where_value: 'four' })))
      .toEqual({ error: 'Party size must be a number.' });
  });

  it('writes a typed value canonical, as a fact stores it: a fullwidth or hidden character is the plain one (§9)', () => {
    // Typed in fullwidth (a Japanese keyboard's default), or pasted with a zero-width space.
    expect(mailFactCreateArgs(draft({ where_variable: 'merchant', where_value: '\uFF33\uFF48\uFF4F\uFF50\u3000\uFF21' })))
      .toEqual({ on: 'mail_fact', where: { merchant: 'Shop A' } });
    expect(mailFactCreateArgs(draft({ where_variable: 'tracking_number', where_value: '\uFF11Z\u200B999 AA1' })))
      .toEqual({ on: 'mail_fact', where: { tracking_number: '1Z999AA1' } });
    expect(mailFactCreateArgs(draft({ where_variable: 'party_size', where_value: '\uFF14' })))
      .toEqual({ on: 'mail_fact', where: { party_size: 4 } });
    expect(mailFactCreateArgs(draft({ where_variable: 'carrier', where_value: '\u200B\u2060' })))
      .toEqual({ error: 'Say which carrier it must be.' });
  });

  it('offers each variable once, with the kinds that have it', () => {
    const vocabulary = mailFactVocabulary();
    const label = (name: string) => mailFactChoiceLabel(vocabulary.find((choice) => choice.name === name)!);
    expect(vocabulary.filter((choice) => choice.name === 'order_id')).toHaveLength(1);
    expect(label('state')).toBe('State — every kind of email');
    expect(label('order_id')).toBe('Order id — purchase, shipment, return or refund, order received');
    expect(label('tracking_number')).toBe('Tracking number — shipment');
    // Every thing has the time of its newest email: watching it wakes on every email (ruling 44).
    expect(label('last_email_at')).toBe('A new email about it, even when nothing else changed');
    expect(mailFactWhereOptions().find((option) => option.name === 'last_email_at')).toBeUndefined();
    // On one kind, its values alone, by name.
    expect(mailFactVocabulary([], 'shipment').map((choice) => mailFactChoiceLabel(choice, [], 'shipment')))
      .toEqual(expect.arrayContaining(['Tracking number', 'State', 'A new email about it, even when nothing else changed']));
    expect(mailFactVocabulary([], 'shipment').map((choice) => choice.name)).not.toContain('notice');
    // One "only when" per name: an enum's values from every kind that has it.
    const kind = mailFactWhereOptions().find((option) => option.name === 'kind');
    expect(kind?.kind).toBe('enum');
    expect(kind?.values).toEqual(expect.arrayContaining(['lodging', 'payslip']));
    expect(mailFactWhereOptions().find((option) => option.name === 'total')).toBeUndefined();
  });

  it('says a trigger on every email in words', () => {
    expect(describeMailFactTrigger({ pattern: 'data.mail_fact.shipment.thing.*', fields: ['last_email_at'] }, null))
      .toBe('a shipment read from mail, on every new email about it');
    expect(describeMailFactTrigger({ pattern: 'data.mail_fact.shipment.thing.*', fields: ['state', 'last_email_at'] }, null))
      .toBe('a shipment read from mail, when state changes or a new email arrives');
  });

  it('says a fact trigger in words, and nothing for another trigger', () => {
    const row = {
      pattern: 'data.mail_fact.*.thing.*',
      fields: ['state'],
      filter: { 'record.state': 'delivered', 'record.template': 'mtpl_1' },
    };
    expect(describeMailFactTrigger(row, [{ template_id: 'mtpl_1', name: 'UPS notices', type: 'shipment' }]))
      .toBe('a fact read from mail, when state becomes delivered, read by “UPS notices”');
    // Watching more than it compares, or comparing without watching, it says both.
    expect(describeMailFactTrigger({ ...row, fields: ['state', 'carrier'] }, null))
      .toBe('a fact read from mail, when state or carrier changes, only when state is delivered, read by one template');
    expect(describeMailFactTrigger({ ...row, fields: ['carrier'] }, null))
      .toBe('a fact read from mail, when carrier changes, only when state is delivered, read by one template');
    expect(describeMailFactTrigger({ ...row, fields: ['state', 'last_email_at'] }, null))
      .toBe('a fact read from mail, when state changes or a new email arrives, only when state is delivered, read by one template');
    expect(describeMailFactTrigger({ pattern: 'data.mail_fact.*.thing.*' }, null)).toBe('a fact read from mail, on every change');
    expect(describeMailFactTrigger({ pattern: 'data.mail.**' }, null)).toBeNull();
    // A trigger on one kind of email fires for that kind alone, and says so.
    expect(describeMailFactTrigger({ pattern: 'data.mail_fact.order_received.thing.*' }, null))
      .toBe('an order received read from mail, on every change');
    // A template that is off, or gone, is said: the trigger waits on it.
    const narrowed = { pattern: 'data.mail_fact.*.thing.*', filter: { 'record.template': 'mtpl_1' } };
    expect(describeMailFactTrigger(narrowed, [{ template_id: 'mtpl_1', name: 'UPS notices', type: 'shipment', active: false }]))
      .toBe('a fact read from mail, on every change, read by “UPS notices”, which is off');
    expect(describeMailFactTrigger(narrowed, [])).toBe('a fact read from mail, on every change, read by a template that was deleted');
    expect(describeMailFactTrigger(narrowed, null)).toBe('a fact read from mail, on every change, read by one template');
    // What the owner wrote is shown as written; only an enum value is a name.
    expect(describeMailFactTrigger({
      pattern: 'data.mail_fact.*.thing.*',
      filter: { 'record.carrier': 'UPS', 'record.complete': false },
    }, null)).toBe('a fact read from mail, on every change, only when carrier is “UPS”, only when a value is missing');
  });

  it('renders the form: any kind, what it watches, one more to watch, the “only when” and its value', () => {
    const html = renderRunModal(
      stateWith({ tab: 'trigger', triggers: [], trigger_kind: 'mail_fact', mail_fact: draft({ fields: ['state'], where_variable: 'state' }) }),
      recipeEntry(),
      CAPS_FULL,
    );
    expect(html).toContain('A mail fact');
    expect(html).toMatch(/data-recued-run-modal-fact="type"[\s\S]*?<option value="" selected>Any kind that has what it watches<\/option>/);
    expect(html).toContain('It starts for a fact of any kind of email that has what it watches');
    expect(html).toMatch(/data-recued-run-modal-fact="field:state" id="run-modal-fact-field-state" checked \/>\s*State — every kind of email<\/label>/);
    expect(html).toMatch(/data-recued-run-modal-fact="field-add"[\s\S]*?<option value="tracking_number">Tracking number — shipment<\/option>/);
    // What it already watches is not offered again.
    expect(html).not.toMatch(/data-recued-run-modal-fact="field-add"[^]*?<option value="state">/);
    expect(html).toMatch(/data-recued-run-modal-fact="where-value"[\s\S]*?<option value="delivered">Delivered<\/option>/);
    // No template picker until the owner's templates are loaded.
    expect(html).not.toContain('data-recued-run-modal-fact="template"');
    // Every control has its own id: a choice repaints the form, and the focus
    // goes back to the control by it.
    const controls = [...html.matchAll(/data-recued-run-modal-fact="([^"]+)" id="([^"]+)"/g)];
    expect(controls.map(([, control]) => control)).toEqual(['type', 'field:state', 'field-add', 'where-variable', 'where-value']);
    expect(new Set(controls.map(([, , id]) => id)).size).toBe(controls.length);
    expect(html.match(/data-recued-run-modal-fact="/g)).toHaveLength(controls.length);
  });

  it('renders one kind: its own values, by name, and every new email about it', () => {
    const html = renderRunModal(
      stateWith({ tab: 'trigger', triggers: [], trigger_kind: 'mail_fact', mail_fact: draft({ type: 'shipment' }) }),
      recipeEntry(),
      CAPS_FULL,
    );
    expect(html).toMatch(/data-recued-run-modal-fact="type"[\s\S]*?<option value="shipment" selected>Shipment<\/option>/);
    // By name alone, in the values to watch as in "only when".
    expect(html).toMatch(/data-recued-run-modal-fact="field-add"[\s\S]*?<option value="tracking_number">Tracking number<\/option>/);
    expect(html).toMatch(/data-recued-run-modal-fact="where-variable"[\s\S]*?<option value="tracking_number">Tracking number<\/option>/);
    expect(html).not.toContain('— shipment');
    expect(html).toContain('<option value="last_email_at">A new email about it, even when nothing else changed</option>');
    expect(html).not.toContain('<option value="notice">');
  });

  it('adds a trigger from the form and lists it in words — a trigger carries no settings (D-319)', async () => {
    const create = vi.fn(async () => ({ trigger: triggerRow('t9') }));
    const list = vi.fn(async () => ({
      triggers: [{ ...triggerRow('t9'), pattern: 'data.mail_fact.*.thing.*', fields: ['state'], filter: { 'record.state': 'delivered' } }],
    }));
    const handle = wire({
      recipe: recipeEntry('daily-brief', { variables: { topic: 'news' } }),
      triggersList: list,
      triggersCreate: create,
      mailFactTemplates: async () => ({ templates: [{ template_id: 'mtpl_1', name: 'UPS notices', type: 'shipment' }] }),
      initialTab: 'trigger',
    });
    handle.setTriggerKind('mail_fact');
    handle.setMailFact({ fields: ['state'], where_variable: 'state', where_value: 'delivered', template_id: 'mtpl_1' });
    handle.setConfigText('{"topic":"parcels"}');
    await handle.addTrigger();
    expect(create).toHaveBeenCalledWith({
      recipe_id: 'daily-brief',
      publisher_id: 'recued-core',
      on: 'mail_fact',
      fields: ['state'],
      where: { state: 'delivered', template: 'mtpl_1' },
    });
    await vi.waitFor(() => expect(handle.getState().mail_fact_templates).not.toBeNull());
    expect(handle.getState().trigger_error).toBeNull();
    // Every template is offered, with the kind it reads.
    expect(renderRunModal(handle.getState(), recipeEntry(), CAPS_FULL)).toMatch(/<option value="mtpl_1"( selected)?>UPS notices \(shipment\)<\/option>/);
  });

  it('says why before sending when a value is missing', async () => {
    const create = vi.fn();
    const handle = wire({ recipe: recipeEntry(), triggersList: async () => ({ triggers: [] }), triggersCreate: create, initialTab: 'trigger' });
    handle.setTriggerKind('mail_fact');
    handle.setMailFact({ where_variable: 'state' });
    await handle.addTrigger();
    expect(create).not.toHaveBeenCalled();
    expect(handle.getState().trigger_error).toBe('Say which state it must be.');
  });

  /** A control of the form, as the browser hands it to the listener. */
  const control = (name: string, value: string): FakeEl => {
    const el = makeEl('select');
    el.setAttribute(RUN_MODAL_FACT_ATTR, name);
    return Object.assign(el, { value });
  };

  it('starts over when the kind of email changes: what it watched and filtered was that kind’s (ruling 43)', async () => {
    const handle = wire({ recipe: recipeEntry(), triggersList: async () => ({ triggers: [] }), initialTab: 'trigger' });
    // The form is drawn once the triggers are listed.
    await vi.waitFor(() => expect(handle.getState().triggers).toEqual([]));
    handle.setTriggerKind('mail_fact');
    handle.setMailFact({ fields: ['state'], where_variable: 'state', where_value: 'delivered', template_id: 'mtpl_1' });
    const overlay = handle.element as unknown as FakeEl;
    // The kind it has, chosen again, keeps everything.
    overlay.dispatch('change', { target: control('type', '') });
    expect(handle.getState().mail_fact).toEqual(draft({ fields: ['state'], where_variable: 'state', where_value: 'delivered', template_id: 'mtpl_1' }));
    overlay.dispatch('change', { target: control('type', 'shipment') });
    expect(handle.getState().mail_fact).toEqual(draft({ type: 'shipment' }));

    // A typed value is kept as it is typed, with no repaint to take the next click.
    handle.setMailFact({ where_variable: 'tracking_number' });
    const painted = overlay.innerHTML;
    expect(painted).toContain(`${RUN_MODAL_FACT_ATTR}="where-value"`);
    overlay.dispatch('input', { target: control('where-value', '1Z 999') });
    overlay.dispatch('change', { target: control('where-value', '1Z 999') });
    expect(handle.getState().mail_fact.where_value).toBe('1Z 999');
    expect(overlay.innerHTML).toBe(painted);
  });

  it('asks for a date as a date, and offers no date-time to filter on', () => {
    const at = (where_variable: string) => renderRunModal(
      stateWith({ tab: 'trigger', triggers: [], trigger_kind: 'mail_fact', mail_fact: draft({ type: 'shipment', where_variable }) }),
      recipeEntry(),
      CAPS_FULL,
    );
    const html = at('expected_at');
    expect(html).toMatch(/<input type="date" class="run-modal-select" data-recued-run-modal-fact="where-value"/);
    const onlyWhen = /data-recued-run-modal-fact="where-variable"[\s\S]*?<\/select>/.exec(html)![0];
    expect(onlyWhen).toContain('<option value="expected_at" selected>Expected at</option>');
    // A fact stores a date-time to the second with its zone: no value typed
    // here could meet one. It can still be watched.
    expect(onlyWhen).not.toContain('delivered_at');
    expect(html).toMatch(/data-recued-run-modal-fact="field-add"[\s\S]*?<option value="delivered_at">Delivered at<\/option>/);
    expect(mailFactWhereOptions().some((option) => option.kind === 'datetime')).toBe(false);
    // Anything else is typed as text.
    expect(at('tracking_number')).toMatch(/<input type="text" class="run-modal-select" data-recued-run-modal-fact="where-value"/);
  });

  it('keeps the templates unknown when they could not be read, and asks again', async () => {
    const wineBox = {
      id: 'custom_wine_club_box' as const, name: 'Wine club box', description: '',
      variables: [{ name: 'club', kind: 'text' as const, required: true }],
      states: ['shipped'], notices: [], identity: [],
    };
    const mailFactTemplates = vi.fn()
      .mockRejectedValueOnce(new Error('The server did not answer'))
      .mockResolvedValue({ templates: [{ template_id: 'mtpl_1', name: 'UPS notices', type: 'shipment' }] });
    const mailFactTypes = vi.fn()
      .mockResolvedValueOnce({ types: [wineBox] })
      .mockRejectedValue(new Error('The server did not answer'));
    const handle = wire({
      recipe: recipeEntry(),
      triggersList: async () => ({
        triggers: [{ ...triggerRow('t8'), pattern: 'data.mail_fact.*.thing.*', filter: { 'record.template': 'mtpl_1' } }],
      }),
      mailFactTemplates,
      mailFactTypes,
      initialTab: 'trigger',
    });
    await vi.waitFor(() => expect(handle.getState().triggers).toHaveLength(1));
    await vi.waitFor(() => expect(handle.getState().mail_fact_types).toEqual([wineBox]));
    // Not an empty list: a trigger narrowed to one is not said to wait on a deleted one.
    expect(handle.getState().mail_fact_templates).toBeNull();
    let html = renderRunModal(handle.getState(), recipeEntry(), CAPS_FULL);
    expect(html).toContain('read by one template');
    expect(html).not.toContain('a template that was deleted');

    handle.setTriggerKind('mail_fact');
    await vi.waitFor(() => expect(handle.getState().mail_fact_templates).toHaveLength(1));
    // The kinds already known stay when their list fails.
    expect(handle.getState().mail_fact_types).toEqual([wineBox]);
    html = renderRunModal(handle.getState(), recipeEntry(), CAPS_FULL);
    expect(html).toContain('read by “UPS notices”');
  });
});

describe('run-modal: a file that arrives (D-427 §3.5)', () => {
  const SHEET = { key: 'sheet', label: 'Sheet' };
  const NOTES = { key: 'notes', label: 'Notes' };
  const asksFor = (...settings: Array<typeof SHEET>): ServerRecipeListEntry => recipeEntry('daily-brief', {
    variables: Object.fromEntries(settings.map(({ key, label }) => [key, { label, type: 'file_ref' }])) as unknown as RecipeDefinition['variables'],
  });

  it('makes the trigger from where the file arrives, a name like it has, and what it is used as', () => {
    const args = (draft: Partial<RunModalState['file_start']>, ...settings: Array<typeof SHEET>) =>
      fileCreateArgs({ from: '', named: '', setting: '', ...draft }, settings);
    expect(args({ from: 'folder:bank' }, SHEET)).toEqual({ pattern: 'data.file.bank.file.created', fills: 'sheet' });
    expect(args({ from: 'origin:mail_attachment', named: ' Statement 2026-12.csv ' }, SHEET)).toEqual({
      pattern: 'data.file.received.file.created',
      fills: 'sheet',
      filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'Statement 2026-12.csv' },
    });
    expect(args({ from: 'folder:bank', setting: 'notes' }, SHEET, NOTES)).toEqual({ pattern: 'data.file.bank.file.created', fills: 'notes' });
    expect(args({}, SHEET)).toEqual({ error: 'Choose where the file arrives.' });
    expect(args({ from: 'folder:bank' }, SHEET, NOTES)).toEqual({ error: 'Choose what the file is used as.' });
    // Each place offered makes a trigger the server takes.
    for (const { value } of fileSources(['bank'])) {
      expect(isFileArrivalPattern((args({ from: value }, SHEET) as { pattern: string }).pattern), value).toBe(true);
    }
  });

  it('is offered first by a recipe that asks for a file, and by no other', () => {
    expect(wire({ recipe: asksFor(SHEET), initialTab: 'trigger' }).getState().trigger_kind).toBe('file');
    expect(wire({ recipe: recipeEntry(), initialTab: 'trigger' }).getState().trigger_kind).toBe('pattern');
    const html = (entry: ServerRecipeListEntry) => renderRunModal(
      stateWith({ tab: 'trigger', triggers: [], trigger_kind: 'file', file_folders: ['bank'] }), entry, CAPS_FULL);
    const one = html(asksFor(SHEET));
    expect(one).toContain('A file that arrives');
    expect(one).toContain('<option value="folder:bank">In the folder “bank”</option>');
    expect(one).toContain('<option value="origin:mail_attachment">By email</option>');
    expect(one).toContain('Each run uses the file that arrived as “Sheet”.');
    expect(one).not.toContain(`${RUN_MODAL_FILE_ATTR}="setting"`);
    expect(html(asksFor(SHEET, NOTES))).toMatch(/data-recued-run-modal-file="setting"[\s\S]*?<option value="notes">Notes<\/option>/);
    expect(renderRunModal(stateWith({ tab: 'trigger', triggers: [] }), recipeEntry(), CAPS_FULL)).not.toContain('A file that arrives');
  });

  it('adds it from what the owner picks, and lists it in words', async () => {
    const made = { ...triggerRow('t9'), pattern: 'data.file.bank.file.created', fills: 'sheet' };
    const create = vi.fn(async () => ({ trigger: made }));
    const handle = wire({
      recipe: asksFor(SHEET),
      triggersList: async () => ({ triggers: [made] }),
      triggersCreate: create,
      fileFolders: async () => ['bank'],
      initialTab: 'trigger',
    });
    await vi.waitFor(() => expect(handle.getState().file_folders).toEqual(['bank']));
    await handle.addTrigger();
    expect(create).not.toHaveBeenCalled();
    expect(handle.getState().trigger_error).toBe('Choose where the file arrives.');
    // As the browser hands each control to the listener, with no repaint to take the next click.
    const overlay = handle.element as unknown as FakeEl;
    const painted = overlay.innerHTML;
    for (const [part, value] of [['from', 'folder:bank'], ['named', 'Statement 2026-12.csv']] as const) {
      const control = makeEl('select');
      control.setAttribute(RUN_MODAL_FILE_ATTR, part);
      overlay.dispatch('input', { target: Object.assign(control, { value }) });
    }
    expect(overlay.innerHTML).toBe(painted);
    await handle.addTrigger();
    expect(create).toHaveBeenCalledWith({
      recipe_id: 'daily-brief', publisher_id: 'recued-core', pattern: 'data.file.bank.file.created', fills: 'sheet',
      filter: { 'record.name_shape': 'Statement 2026-12.csv' },
    });
    expect(renderRunModal(handle.getState(), asksFor(SHEET), CAPS_FULL)).toContain('used as “Sheet”');
  });

  it('takes the trigger away again, and says why, on a server from before such triggers', async () => {
    const triggersDelete = vi.fn(async () => ({ ok: true as const }));
    const handle = wire({
      recipe: asksFor(SHEET), initialTab: 'trigger', triggersDelete, fileFolders: async () => ['bank'],
      // It knows of no setting to fill in, and would run the recipe with the file its settings name.
      triggersCreate: vi.fn(async () => ({ trigger: triggerRow('t9') })),
    });
    handle.setFileStart({ from: 'folder:bank' });
    await handle.addTrigger();
    expect(triggersDelete).toHaveBeenCalledWith({ trigger_id: 't9' });
    expect(handle.getState().trigger_error).toContain('This server is too old');
  });

  it('says where a folder comes from when none is connected, and nothing when they could not be read', () => {
    const html = (file_folders: string[] | null) => renderRunModal(
      stateWith({ tab: 'trigger', triggers: [], trigger_kind: 'file', file_folders }), asksFor(SHEET), CAPS_FULL);
    expect(html([])).toContain('add it on the Connections page first');
    expect(html(null)).not.toContain('add it on the Connections page first');
  });
});

describe('run-modal: a kind of email the owner made (D-315 §4.5)', () => {
  const wine = {
    id: 'custom_wine_club_box' as const,
    name: 'Wine club box',
    description: '',
    variables: [
      { name: 'club', kind: 'text' as const, required: true },
      { name: 'colour', kind: 'enum' as const, required: false, values: ['red', 'white'] },
    ],
    states: ['shipped', 'delivered'],
    notices: [],
    identity: [],
  };

  it('adds its variables to the choices, labelled with it; a trigger is on any kind that has them, or on it alone', async () => {
    const create = vi.fn(async () => ({ trigger: triggerRow('t9') }));
    const handle = wire({
      recipe: recipeEntry(),
      triggersList: async () => ({ triggers: [{ ...triggerRow('t8'), pattern: 'data.mail_fact.custom_wine_club_box.thing.*' }] }),
      triggersCreate: create,
      mailFactTemplates: async () => ({ templates: [] }),
      mailFactTypes: async () => ({ types: [wine] }),
      initialTab: 'trigger',
    });
    handle.setTriggerKind('mail_fact');
    await vi.waitFor(() => expect(handle.getState().mail_fact_types).toEqual([wine]));
    handle.setMailFact({ where_variable: 'state' });
    const html = renderRunModal(handle.getState(), recipeEntry(), CAPS_FULL);
    expect(html).toContain('<option value="colour">Colour — wine club box</option>');
    expect(html).toContain('<option value="club">Club — wine club box</option>');
    // Its states join the state's values; every kind has a state, its own included.
    expect(html).toMatch(/data-recued-run-modal-fact="where-value"[\s\S]*?<option value="shipped">Shipped<\/option>/);
    expect(html).toContain('<option value="state" selected>State — every kind of email</option>');
    // A trigger on it says which kind it is on.
    expect(html).toContain('on a wine club box read from mail, on every change');

    handle.setMailFact({ where_variable: 'colour', where_value: 'red' });
    await handle.addTrigger();
    expect(create).toHaveBeenCalledWith({
      recipe_id: 'daily-brief', publisher_id: 'recued-core', on: 'mail_fact', where: { colour: 'red' },
    });
    // Or on that kind alone.
    handle.setMailFact({ type: 'custom_wine_club_box', where_variable: 'colour', where_value: 'white' });
    await handle.addTrigger();
    expect(create).toHaveBeenLastCalledWith({
      recipe_id: 'daily-brief', publisher_id: 'recued-core', on: 'mail_fact.custom_wine_club_box', where: { colour: 'white' },
    });
  });
});

/** D-321 P2 — a refused run's next step. A run refused for a missing pack or a
 *  connection not set up ended on the server's sentence; the host now reads a
 *  next step from the error, and the dialog shows it in the message's place. */
describe('D-321 P2 — a refused run offers its next step', () => {
  const refusal = (): Error =>
    Object.assign(new Error("Recipe 'search-web-exa' needs a connection for 'exa'"), {
      code: 'connection_not_set_up',
      details: { slot: 'exa' },
    });
  const nextStepFor = (err: unknown) =>
    (err as { code?: unknown }).code === 'connection_not_set_up'
      ? {
        lead: 'This needs an <Exa> connection.',
        links: [
          { text: 'Set up Exa', href: '#connections/others/enroll/exa' },
          { text: 'Somewhere else', href: 'https://example.com/' },
        ],
      }
      : null;

  it('shows the next step in place of the message, and only links into the app', async () => {
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => { throw refusal(); }), nextStepFor });
    await handle.confirmRun();
    const html = handle.element.innerHTML;
    expect(html).toContain('This needs an &lt;Exa&gt; connection.');
    expect(html).toContain(`href="#connections/others/enroll/exa" ${RUN_MODAL_NEXT_STEP_ATTR}>Set up Exa</a>`);
    // A link out of the app would close the dialog over a page it never left.
    expect(html).not.toContain('example.com');
    expect(html).not.toContain("needs a connection for 'exa'");
  });

  it('a later problem shows its own message, never the earlier next step', async () => {
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => { throw refusal(); }), nextStepFor });
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain(RUN_MODAL_NEXT_STEP_ATTR);
    handle.setConfigText('{not json');
    await handle.confirmRun();
    expect(handle.getState().run_error).not.toBeNull();
    expect(handle.element.innerHTML).not.toContain(RUN_MODAL_NEXT_STEP_ATTR);
    expect(handle.element.innerHTML).not.toContain('Set up Exa');
  });

  it('an error the host has no next step for keeps its message', async () => {
    const execute = vi.fn(async () => { throw Object.assign(new Error('Recipe not installed'), { code: 'not_found' }); });
    const handle = wire({ recipe: recipeEntry(), execute, nextStepFor });
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('Recipe not installed');
    expect(handle.element.innerHTML).not.toContain(RUN_MODAL_NEXT_STEP_ATTR);
  });

  it('following the link closes the dialog; opening it in a new tab does not', async () => {
    const onClose = vi.fn();
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => { throw refusal(); }), nextStepFor, onClose });
    await handle.confirmRun();
    const overlay = handle.element as unknown as FakeEl;
    const link = { closest: (sel: string) => (sel === `[${RUN_MODAL_NEXT_STEP_ATTR}]` ? {} : null) };
    overlay.dispatch('click', { target: link, ctrlKey: true } as never);
    expect(onClose).not.toHaveBeenCalled();
    expect(overlay.removed).toBe(false);
    overlay.dispatch('click', { target: link });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(overlay.removed).toBe(true);
  });
});

/** D-321 P2 / C2 — a run that returned errors: what its step needed sits under
 *  the reason, which stays. */
describe('D-321 P2 / C2 — a failed run offers what its step needed', () => {
  const failed = (needs: boolean): ServerExecuteResponse => executeResponse(false, {
    errors: [{ code: 'OAUTH_EXPIRED', message: 'exa-catalog returned 401 Unauthorized', source: { step_id: 'search' } }],
    ...(needs ? { run_needs: [{ kind: 'connection', step_id: 'search', problem: 'reconnect', slot: 'exa', label: 'Exa' }] } : {}),
  } as Partial<ServerExecuteResponse>);
  const nextStepForResult = (result: ServerExecuteResponse) =>
    (result as { run_needs?: unknown[] }).run_needs?.length
      ? { lead: 'Exa did not accept this run’s sign-in.', links: [{ text: 'Reconnect Exa', href: '#connections/others/review-access/api/exa' }] }
      : null;

  it('shows it under the reason, and keeps the reason', async () => {
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => failed(true)), nextStepForResult });
    await handle.confirmRun();
    const html = handle.element.innerHTML;
    expect(html).toContain('exa-catalog returned 401 Unauthorized');
    expect(html).toContain('Exa did not accept this run’s sign-in.');
    expect(html).toContain(`href="#connections/others/review-access/api/exa" ${RUN_MODAL_NEXT_STEP_ATTR}>Reconnect Exa</a>`);
    expect(html.indexOf(RUN_MODAL_REASON_ATTR)).toBeLessThan(html.indexOf(RUN_MODAL_NEXT_STEP_ATTR));
  });

  it('a later run that needed nothing shows none, nor does one that succeeded', async () => {
    const execute = vi.fn<() => Promise<ServerExecuteResponse>>()
      .mockResolvedValueOnce(failed(true))
      .mockResolvedValueOnce(failed(false))
      .mockResolvedValueOnce(executeResponse(true));
    const handle = wire({ recipe: recipeEntry(), execute, nextStepForResult });
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('Reconnect Exa');
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('exa-catalog returned 401 Unauthorized');
    expect(handle.element.innerHTML).not.toContain('Reconnect Exa');
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('Run completed');
    expect(handle.element.innerHTML).not.toContain(RUN_MODAL_NEXT_STEP_ATTR);
  });
});

/** D-346 follow-up (2026-11-08) — the owner's ruling: a "Turn it on" button. A next step may
 *  carry a fix the dialog makes itself; it runs once, then says what it did in its place. */
describe('D-346 follow-up — a next step the dialog fixes in one click', () => {
  const flushAll = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
  const stopped = executeResponse(false, {
    errors: [{ code: 'NOT_AUTHORIZED', message: "'pub/rg.search' is switched off, so it did not run.", source: { step_id: 'find' } }],
  } as Partial<ServerExecuteResponse>);
  const press = (overlay: FakeEl): void => {
    const actor = { getAttribute: (k: string) => (k === RUN_MODAL_ACTION_ATTR ? 'next-action' : null), focus: () => {} };
    overlay.dispatch('click', { target: { closest: (sel: string) => (sel === `[${RUN_MODAL_ACTION_ATTR}]` ? actor : null) } } as never);
  };
  const stepWith = (run: () => Promise<void>) => () => ({
    lead: 'Ripgrep runs a program on your server that is switched off for you, so the run stopped there.',
    links: [],
    action: { text: 'Turn it on', run, done: 'It is on now. Run it again.' },
  });

  it('shows the button, runs it once while it works, then says what it did in its place', async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => stopped), nextStepForResult: stepWith(run) });
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain(`${RUN_MODAL_ACTION_ATTR}="next-action">Turn it on</button>`);
    const overlay = handle.element as unknown as FakeEl;
    press(overlay);
    press(overlay);
    expect(run).toHaveBeenCalledTimes(1);
    expect(handle.element.innerHTML).toContain(`${RUN_MODAL_ACTION_ATTR}="next-action" disabled>Turn it on</button>`);
    release();
    await flushAll();
    expect(handle.element.innerHTML).toContain(`${RUN_MODAL_NEXT_ACTION_DONE_ATTR} role="status">It is on now. Run it again.</p>`);
    expect(handle.element.innerHTML).not.toContain('>Turn it on</button>');
    // …in place of the sentence saying it was off (live, 2026-11-08: both stood together).
    expect(handle.element.innerHTML).not.toContain('switched off for you, so the run stopped there.');
  });

  it('says why when it fails, and keeps the button to try again', async () => {
    const run = vi.fn(async () => { throw new Error('the server is locked'); });
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => stopped), nextStepForResult: stepWith(run) });
    await handle.confirmRun();
    press(handle.element as unknown as FakeEl);
    await flushAll();
    expect(handle.element.innerHTML).toContain('the server is locked');
    expect(handle.element.innerHTML).toContain(`${RUN_MODAL_ACTION_ATTR}="next-action">Turn it on</button>`);
  });

  it('a later run that stops the same way offers the button again', async () => {
    const run = vi.fn(async () => {});
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => stopped), nextStepForResult: stepWith(run) });
    await handle.confirmRun();
    press(handle.element as unknown as FakeEl);
    await flushAll();
    expect(handle.element.innerHTML).toContain('It is on now.');
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('>Turn it on</button>');
  });
});

/** 2026-12-24 — a loop goes on past the items that failed and the run ends as a success: with a coding tool switched
 *  off that every issue needed, the dialog said "Run completed" and offered nothing. */
describe('2026-12-24 — a run that went on past the items that failed', () => {
  const flushAll = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
  const press = (handle: ReturnType<typeof wire>): void => {
    const actor = { getAttribute: (k: string) => (k === RUN_MODAL_ACTION_ATTR ? 'next-action' : null), focus: () => {} };
    (handle.element as unknown as FakeEl).dispatch('click',
      { target: { closest: (sel: string) => (sel === `[${RUN_MODAL_ACTION_ATTR}]` ? actor : null) } } as never);
  };
  const coding = () => recipeEntry('work-on-issues', {
    variables: { tool: { label: 'Coding tool', type: 'enum', options: ['Pi', 'OpenCode'], default: 'OpenCode' } },
  } as unknown as Partial<RecipeDefinition>);
  const choose = (handle: ReturnType<typeof wire>, value: string): void =>
    (handle.element as unknown as FakeEl).dispatch('change', { target: {
      value, dataset: { varKey: 'tool', varType: 'enum' }, hasAttribute: () => false, getAttribute: () => null, closest: () => null,
    } });
  const tasks = (failed: number, over: Partial<ServerExecuteResponse> = {}): ServerExecuteResponse => executeResponse(true, {
    steps: [
      { id: 'probe', type: 'connector', skipped: false, duration_ms: 1, error: null, foreach: { items: 2, failed: 0 } },
      { id: 'task', type: 'connector', skipped: false, duration_ms: 1, error: null, foreach: { items: 2, failed } },
    ],
    ...(failed > 0 ? { run_needs: [{
      kind: 'switch', step_id: 'task', ingredient_id: 'opencode', operation_id: 'opencode.task', went_on: true,
    }] } : {}),
    ...over,
  });
  const LEAD = 'OpenCode is switched off for you, so what needed it did not run.';
  const NOTICE = 'OpenCode is switched off for you, so a run would stop there.';
  const offer = (run: () => Promise<void> = async () => {}) => (result: ServerExecuteResponse) =>
    (result.run_needs === undefined ? null
      : { lead: LEAD, links: [], action: { text: 'Turn it on', run, done: 'OpenCode is on now. Run it again.' } });
  const notice = (tool = 'OpenCode', run: () => Promise<void> = async () => {}) => ({
    lead: `${tool} is switched off for you, so a run would stop there.`, links: [],
    action: { text: 'Turn it on', run, done: `${tool} is on now.` },
  });
  const buttons = (handle: ReturnType<typeof wire>): number =>
    handle.element.innerHTML.split(`${RUN_MODAL_ACTION_ATTR}="next-action"`).length - 1;

  it('says so, with what they needed and its button; a run whose items all went through completed', async () => {
    const execute = vi.fn<() => Promise<ServerExecuteResponse>>().mockResolvedValueOnce(tasks(2)).mockResolvedValueOnce(tasks(0));
    const handle = wire({ recipe: coding(), execute, nextStepForResult: offer() });
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('<span>Partial result</span>');
    expect(handle.element.innerHTML).not.toContain('Run completed');
    expect(handle.element.innerHTML).toContain(LEAD);
    expect(buttons(handle)).toBe(1);
    press(handle);
    await flushAll();
    expect(handle.element.innerHTML).toContain('OpenCode is on now. Run it again.');
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('<span>Run completed</span>');
    expect(handle.element.innerHTML).not.toContain('OpenCode is');
  });

  it('every item failing is said with nothing to offer too; a held or ended run says that instead', async () => {
    const alone = { steps: [{ id: 'task', type: 'connector', skipped: false, duration_ms: 1, error: null, foreach: { items: 2, failed: 2 } }] };
    const shown = async (result: ServerExecuteResponse): Promise<string> => {
      const handle = wire({ recipe: coding(), execute: vi.fn(async () => result), nextStepForResult: offer() });
      await handle.confirmRun();
      return handle.element.innerHTML;
    };
    const { run_needs: _none, ...nothingNamed } = tasks(2, alone);
    expect(await shown(nothingNamed)).toContain('<span>All items failed</span>');
    const held = await shown(tasks(2, { ...alone, awaiting_approval: true }));
    expect(held).toContain('<span>Awaiting approval</span>');
    expect(held).not.toContain(LEAD);
  });

  // 2026-12-24 — three briefings were sent from the form, which said only "Run completed, 103 steps · 3 items · 0.2
  // seconds". Whom they went to stood on the page behind it.
  it('"View result" closes the window, then the host leads to the whole result behind it', async () => {
    const went: string[] = [];
    const behind = { onClose: () => { went.push('closed'); }, onViewResult: () => { went.push('result'); } };
    const pressResult = (handle: ReturnType<typeof wire>): void => {
      const actor = { getAttribute: (k: string) => (k === RUN_MODAL_ACTION_ATTR ? 'whole-result' : null), focus: () => {} };
      (handle.element as unknown as FakeEl).dispatch('click',
        { target: { closest: (sel: string) => (sel === `[${RUN_MODAL_ACTION_ATTR}]` ? actor : null) } } as never);
    };
    const button = `${RUN_MODAL_ACTION_ATTR}="whole-result">View result</button>`;
    let finish!: (result: ServerExecuteResponse) => void;
    const handle = wire({ recipe: coding(), ...behind, execute: vi.fn<() => Promise<ServerExecuteResponse>>()
      .mockResolvedValueOnce(tasks(0)).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })) });
    expect(handle.element.innerHTML).not.toContain(button);
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain(button);
    // Another run is on its way: the window stays, as it does for Cancel, and leads nowhere.
    const again = handle.confirmRun();
    pressResult(handle);
    expect(went).toEqual([]);
    finish(tasks(0)); await again;
    pressResult(handle);
    expect(went).toEqual(['closed', 'result']);

    // No page behind it shows a result, or none yet: no button.
    const html = async (opts: Partial<Parameters<typeof wire>[0]>, result: ServerExecuteResponse): Promise<string> => {
      const one = wire({ recipe: coding(), ...opts, execute: vi.fn(async () => result) });
      await one.confirmRun(); return one.element.innerHTML;
    };
    expect(await html({}, tasks(0))).not.toContain(button);
    expect(await html(behind, tasks(0, { awaiting_approval: true }))).not.toContain(button);
  });

  it('tells the host the settings it ran with', async () => {
    const seen: unknown[] = [];
    const handle = wire({ recipe: coding(), execute: vi.fn(async () => tasks(2)),
      nextStepForResult: (_result, config) => { seen.push(config); return null; } });
    choose(handle, 'Pi');
    await handle.confirmRun();
    expect(seen).toEqual([{ tool: 'Pi' }]);
  });

  it('⛔ one offer at a time: what the run needed takes the place of the notice above Run, and its button does its own work', async () => {
    const turned: string[] = [];
    const handle = wire({ recipe: coding(), execute: vi.fn(async () => tasks(2)),
      beforeRun: async () => notice('OpenCode', async () => { turned.push('notice'); }),
      nextStepForResult: offer(async () => { turned.push('run'); }) });
    await flushAll();
    expect(handle.element.innerHTML).toContain(NOTICE);
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain(LEAD);
    expect(handle.element.innerHTML).not.toContain(NOTICE);
    expect(buttons(handle)).toBe(1);
    press(handle);
    await flushAll();
    expect(turned).toEqual(['run']);
  });

  it('⛔ a notice whose button worked does not come back after the run', async () => {
    const handle = wire({ recipe: coding(), execute: vi.fn(async () => tasks(0)), beforeRun: async () => notice() });
    await flushAll();
    press(handle);
    await flushAll();
    expect(handle.element.innerHTML).toContain('OpenCode is on now.');
    await handle.confirmRun();
    expect(handle.element.innerHTML).toContain('<span>Run completed</span>');
    expect(handle.element.innerHTML).not.toContain(NOTICE);
  });

  it('a notice nobody acted on stays above Run while no offer takes its place', async () => {
    const need = tasks(2).run_needs!;
    for (const result of [
      tasks(0),
      // A held run says it waits; one whose items all went through has nothing to put a need under.
      tasks(2, { success: false, awaiting_approval: true }),
      tasks(0, { run_needs: need }),
    ]) {
      const handle = wire({ recipe: coding(), execute: vi.fn(async () => result), beforeRun: async () => notice(), nextStepForResult: offer() });
      await flushAll();
      await handle.confirmRun();
      expect(handle.element.innerHTML).toContain(NOTICE);
      expect(handle.element.innerHTML).not.toContain(LEAD);
    }
  });

  it('a changed setting speaks for the next run: its notice takes the place of the last run’s offer', async () => {
    const turned: string[] = [];
    const handle = wire({ recipe: coding(), execute: vi.fn(async () => tasks(2)),
      beforeRun: async (config) => notice(String(config.tool ?? 'OpenCode'), async () => { turned.push(String(config.tool)); }),
      nextStepForResult: offer(async () => { turned.push('run'); }) });
    await flushAll();
    await handle.confirmRun();
    choose(handle, 'Pi');
    await flushAll();
    expect(handle.element.innerHTML).toContain('Pi is switched off for you, so a run would stop there.');
    expect(handle.element.innerHTML).not.toContain(LEAD);
    expect(buttons(handle)).toBe(1);
    press(handle);
    await flushAll();
    expect(turned).toEqual(['Pi']);
  });

  it('⛔ an answer asked for before the run and late after it does not push the run’s own offer aside', async () => {
    let answer!: (step: ReturnType<typeof notice>) => void;
    const handle = wire({ recipe: coding(), execute: vi.fn(async () => tasks(2)),
      beforeRun: () => new Promise((resolve) => { answer = resolve; }), nextStepForResult: offer() });
    await handle.confirmRun();
    answer(notice());
    await flushAll();
    expect(handle.element.innerHTML).toContain(LEAD);
    expect(handle.element.innerHTML).not.toContain(NOTICE);
  });
});

/** D-321 C2 — what would stop a run, said above Run as the dialog opens. */
describe('D-321 C2 — the dialog says before a run what would stop it', () => {
  const flushAll = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
  const step = { lead: 'rg is not installed on your server.', links: [{ text: 'Open Ripgrep Pack', href: '#packs/ripgrep' }] };

  it('shows it above Run, with its link, and Run stays', async () => {
    const handle = wire({ recipe: recipeEntry(), execute: vi.fn(async () => executeResponse()), beforeRun: async () => step });
    await flushAll();
    const html = handle.element.innerHTML;
    expect(html).toContain(RUN_MODAL_BEFORE_RUN_ATTR);
    expect(html).toContain('rg is not installed on your server.');
    expect(html).toContain(`href="#packs/ripgrep" ${RUN_MODAL_NEXT_STEP_ATTR}>Open Ripgrep Pack</a>`);
    expect(html.indexOf(RUN_MODAL_BEFORE_RUN_ATTR)).toBeLessThan(html.indexOf('confirm-run'));
    expect(html).not.toMatch(/confirm-run"\s+disabled/);
  });

  // 2026-12-24 — with "OpenCode" chosen, the notice still spoke of the tool chosen as the dialog opened.
  describe('asks again once its settings have changed', () => {
    const coding = () => recipeEntry('work-on-issues', {
      variables: { tool: { label: 'Coding tool', type: 'enum', options: ['Codex', 'OpenCode'], default: 'Codex' } },
    } as unknown as Partial<RecipeDefinition>);
    const choose = (handle: ReturnType<typeof wire>, value: string): void =>
      (handle.element as unknown as FakeEl).dispatch('change', { target: {
        value, dataset: { varKey: 'tool', varType: 'enum' }, hasAttribute: () => false, getAttribute: () => null, closest: () => null,
      } });
    const off = (tool: string, run: () => Promise<void> = async () => {}) => ({
      lead: `${tool} is switched off for you.`, links: [], action: { text: 'Turn it on', run, done: `${tool} is on now.` },
    });
    const press = (handle: ReturnType<typeof wire>): void => {
      const actor = { getAttribute: (k: string) => (k === RUN_MODAL_ACTION_ATTR ? 'next-action' : null), focus: () => {} };
      (handle.element as unknown as FakeEl).dispatch('click',
        { target: { closest: (sel: string) => (sel === `[${RUN_MODAL_ACTION_ATTR}]` ? actor : null) } } as never);
    };

    it('about the choice as it stands now, and once per change', async () => {
      const asked: unknown[] = [];
      const handle = wire({ recipe: coding(), beforeRun: async (config) => {
        asked.push(config);
        return config.tool === 'none' ? null : off(String(config.tool ?? 'Codex'));
      } });
      await flushAll();
      expect(handle.element.innerHTML).toContain('Codex is switched off for you.');
      choose(handle, 'OpenCode');
      choose(handle, 'OpenCode');
      await flushAll();
      expect(asked).toEqual([{}, { tool: 'OpenCode' }]);
      expect(handle.element.innerHTML).toContain('OpenCode is switched off for you.');
      expect(handle.element.innerHTML).not.toContain('Codex is switched off for you.');
      // A choice nothing stands in the way of takes the notice away.
      choose(handle, 'none');
      await flushAll();
      expect(handle.element.innerHTML).not.toContain(RUN_MODAL_BEFORE_RUN_ATTR);
    });

    it('⛔ an answer about an earlier choice that comes late is not shown, nor one that fails', async () => {
      const answers = new Map<string, (step: ReturnType<typeof off>) => void>();
      const handle = wire({ recipe: coding(), beforeRun: (config) => (config.tool === 'gone'
        ? Promise.reject(new Error('offline'))
        : new Promise((resolve) => { answers.set(String(config.tool ?? 'Codex'), resolve); })) });
      choose(handle, 'OpenCode');
      answers.get('OpenCode')!(off('OpenCode'));
      await flushAll();
      answers.get('Codex')!(off('Codex'));
      await flushAll();
      expect(handle.element.innerHTML).toContain('OpenCode is switched off for you.');
      choose(handle, 'gone');
      await flushAll();
      expect(handle.element.innerHTML).not.toContain('is switched off for you.');
    });

    it('⛔ never swaps the notice while its button works, and asks again after', async () => {
      let release!: () => void;
      const turned: string[] = [];
      const handle = wire({ recipe: coding(), beforeRun: async (config) => {
        const tool = String(config.tool ?? 'Codex');
        return turned.includes(tool) ? null : off(tool, () => new Promise<void>((resolve) => {
          release = () => { turned.push(tool); resolve(); };
        }));
      } });
      await flushAll();
      press(handle);
      choose(handle, 'OpenCode');
      await flushAll();
      expect(handle.element.innerHTML).toContain('Codex is switched off for you.');
      release();
      await flushAll();
      expect(turned).toEqual(['Codex']);
      // Not "OpenCode is on now.": that one was never turned on.
      expect(handle.element.innerHTML).toContain('OpenCode is switched off for you.');
      expect(handle.element.innerHTML).toContain(`${RUN_MODAL_ACTION_ATTR}="next-action">Turn it on</button>`);
    });

    it('the button does what the newest answer says, though its words are the same', async () => {
      const turned: string[] = [];
      const handle = wire({ recipe: coding(), beforeRun: async (config) => ({
        ...off('OpenCode'), action: { text: 'Turn it on', run: async () => { turned.push(String(config.tool)); }, done: 'OpenCode is on now.' },
      }) });
      await flushAll();
      choose(handle, 'OpenCode');
      await flushAll();
      press(handle);
      await flushAll();
      expect(turned).toEqual(['OpenCode']);
      expect(handle.element.innerHTML).toContain('OpenCode is on now.');
    });
  });

  it('says nothing when nothing would stop it, or the read fails', async () => {
    const none = wire({ recipe: recipeEntry(), beforeRun: async () => null });
    const failed = wire({ recipe: recipeEntry(), beforeRun: async () => { throw new Error('offline'); } });
    await flushAll();
    expect(none.element.innerHTML).not.toContain(RUN_MODAL_BEFORE_RUN_ATTR);
    expect(failed.element.innerHTML).not.toContain(RUN_MODAL_BEFORE_RUN_ATTR);
  });
});
