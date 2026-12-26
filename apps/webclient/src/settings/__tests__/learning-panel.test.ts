/** Settings → Learning panel (D-219 slice 9c).
 *
 *  The one control that governs whether Recued ever asks how a multi-step turn
 *  turned out — and therefore whether anything becomes precedent at all.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_INSTANCE_PREFS,
  type ExecutionBrowserFlowEntry,
  type ExecutionCaseLearnedEntry,
  type InstancePrefs,
} from '@recued/contracts';

import {
  mountLearningPanel,
  LEARNING_PANEL_CASE_ATTR,
  LEARNING_PANEL_CASE_AUTHORED_ATTR,
  LEARNING_PANEL_CASE_INERT_ATTR,
  LEARNING_PANEL_CASES_ATTR,
  LEARNING_PANEL_CASES_EMPTY_ATTR,
  LEARNING_PANEL_CASES_ERROR_ATTR,
  LEARNING_PANEL_DRAFT_ATTR,
  LEARNING_PANEL_DRAFT_CONFIRM_ATTR,
  LEARNING_PANEL_DRAFT_ERROR_ATTR,
  LEARNING_PANEL_DRAFT_PROMPT_ATTR,
  LEARNING_PANEL_ERROR_ATTR,
  LEARNING_PANEL_RETRY_ATTR,
  LEARNING_PANEL_READ_STATUS_ATTR,
  LEARNING_PANEL_FORGET_ATTR,
  LEARNING_PANEL_FORGET_ERROR_ATTR,
  LEARNING_PANEL_FLOW_ATTR,
  LEARNING_PANEL_FLOW_ERROR_ATTR,
  LEARNING_PANEL_FLOW_FORGET_ATTR,
  LEARNING_PANEL_FLOW_RECIPE_ATTR,
  LEARNING_PANEL_FLOWS_ATTR,
  LEARNING_PANEL_HOST_ATTR,
  LEARNING_PANEL_STYLES,
  LEARNING_PANEL_OFF_HINT_ATTR,
  LEARNING_PANEL_TOGGLE_ATTR,
  type LearningDraftRecipeCaller,
} from '../learning-panel.js';

// ── minimal fake DOM (mirrors the other webclient render tests) ──
interface FakeElement {
  tagName: string;
  textContent: string;
  innerHTML: string;
  className: string;
  checked: boolean;
  disabled: boolean;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<() => void>>;
  readonly firstChild: FakeElement | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  removeAttribute(k: string): void;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  addEventListener(type: string, fn: () => void): void;
  querySelector(selector: string): FakeElement | null;
  querySelectorAll(selector: string): FakeElement[];
  focus(): void;
  dispatchChange(): void;
  dispatchClick(): void;
  dispatchInput(): void;
  value: string;
}

const makeFakeElement = (
  tagName: string,
  onFocus?: (element: FakeElement) => void,
): FakeElement => {
  let html = '';
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    get innerHTML() { return html; },
    set innerHTML(value: string) {
      html = value;
      for (const child of el.children) child.parent = null;
      el.children.length = 0;
      const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
      el.textContent = value.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g,
        (match, entity: string) => entities[entity] ?? match);
    },
    className: '',
    checked: false,
    disabled: false,
    value: '',
    children: [],
    parent: null,
    attrs: new Map(),
    listeners: new Map(),
    get firstChild() { return el.children[0] ?? null; },
    setAttribute(k, v) { el.attrs.set(k, v); },
    getAttribute(k) { return el.attrs.get(k) ?? null; },
    hasAttribute(k) { return el.attrs.has(k); },
    removeAttribute(k) { el.attrs.delete(k); },
    appendChild(child) { el.children.push(child); child.parent = el; return child; },
    removeChild(child) {
      const i = el.children.indexOf(child);
      if (i >= 0) { el.children.splice(i, 1); child.parent = null; }
      return child;
    },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) ?? [];
      list.push(fn);
      el.listeners.set(type, list);
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const match = /^\[([^\]=]+)\]$/.exec(selector);
      if (!match) return [];
      const attr = match[1]!;
      const matches: FakeElement[] = [];
      const visit = (root: FakeElement): void => {
        for (const child of root.children) {
          if (child.hasAttribute(attr)) matches.push(child);
          visit(child);
        }
      };
      visit(el);
      return matches;
    },
    focus() { onFocus?.(el); },
    dispatchChange() {
      for (const fn of el.listeners.get('change') ?? []) fn();
    },
    dispatchClick() {
      for (const fn of el.listeners.get('click') ?? []) fn();
    },
    dispatchInput() {
      for (const fn of el.listeners.get('input') ?? []) fn();
    },
  };
  return el;
};

interface FakeDocument {
  activeElement: FakeElement | null;
  createElement(tagName: string): FakeElement;
}

const makeFakeDocument = (): FakeDocument => {
  const doc: FakeDocument = {
    activeElement: null,
    createElement: (tagName) => makeFakeElement(tagName, (element) => {
      doc.activeElement = element;
    }),
  };
  return doc;
};

const findAllByAttr = (
  root: FakeElement, attr: string, out: FakeElement[] = [],
): FakeElement[] => {
  if (root.hasAttribute(attr)) out.push(root);
  for (const c of root.children) findAllByAttr(c, attr, out);
  return out;
};
const findByAttr = (root: FakeElement, attr: string): FakeElement | null =>
  findAllByAttr(root, attr)[0] ?? null;
const textOf = (el: FakeElement): string =>
  `${el.textContent}${el.children.map(textOf).join('')}`;

const prefs = (over: Partial<InstancePrefs> = {}): InstancePrefs => ({
  ...DEFAULT_INSTANCE_PREFS,
  ...over,
});

const mount = (opts: {
  get?: () => Promise<{ prefs: InstancePrefs }>;
  set?: (args: { patch: Partial<InstancePrefs> }) => Promise<{ prefs: InstancePrefs }>;
} = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const runPrefsSet = vi.fn(
    opts.set ?? (async (args: { patch: Partial<InstancePrefs> }) =>
      ({ prefs: prefs(args.patch) })),
  );
  const panel = mountLearningPanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runPrefsGet: opts.get ?? (async () => ({ prefs: prefs() })),
    runPrefsSet,
  });
  return { host, doc, panel, runPrefsSet };
};

describe('Settings → Learning — the ask that feeds precedent', () => {
  it('renders the toggle ON by default, since the registry default is on', async () => {
    // ⚠ The default is asserted through the REAL registry (`DEFAULT_INSTANCE_PREFS`),
    // not a literal `true` in the fixture — a flipped registry default must land
    // here rather than in a bench run months later.
    const h = mount();
    await h.panel.whenLoaded();
    expect(h.host.hasAttribute(LEARNING_PANEL_HOST_ATTR)).toBe(true);
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR);
    expect(toggle?.getAttribute(LEARNING_PANEL_TOGGLE_ATTR))
      .toBe('chat.execution_case_offer');
    expect(toggle?.checked).toBe(true);
    expect(findByAttr(h.host, LEARNING_PANEL_OFF_HINT_ATTR)).toBeNull();
  });

  it('saves a single-key patch and adopts the server\'s merged answer', async () => {
    const h = mount();
    await h.panel.whenLoaded();
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    toggle.focus();
    toggle.checked = false;
    toggle.dispatchChange();
    await h.panel.whenSaveSettled();

    // ⛔ ONE KEY. A whole-prefs write would clobber another surface's
    // concurrent change to an unrelated pref.
    expect(h.runPrefsSet).toHaveBeenCalledTimes(1);
    expect(h.runPrefsSet.mock.calls[0]![0]).toEqual({
      patch: { 'chat.execution_case_offer': false },
    });
    expect(h.panel.getState().prefs?.['chat.execution_case_offer']).toBe(false);
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)?.checked).toBe(false);
  });

  it('keeps a focused pending value truthful and single-flight until the server answers', async () => {
    let settle!: (value: { prefs: InstancePrefs }) => void;
    const h = mount({
      set: () => new Promise((resolve) => { settle = resolve; }),
    });
    await h.panel.whenLoaded();
    expect(h.panel.hasInFlightWork()).toBe(false);
    let toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    toggle.focus();
    toggle.checked = false;
    toggle.dispatchChange();

    toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    expect(h.panel.hasInFlightWork()).toBe(true);
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.getAttribute('aria-busy')).toBe('true');
    expect(h.doc.activeElement).toBe(toggle);

    // A second native toggle while ARIA-locked is immediately rolled back and
    // never starts a competing write.
    toggle.checked = true;
    toggle.dispatchChange();
    expect(toggle.checked).toBe(false);
    expect(h.runPrefsSet).toHaveBeenCalledTimes(1);

    settle({ prefs: prefs({ 'chat.execution_case_offer': false }) });
    await h.panel.whenSaveSettled();
    expect(h.panel.hasInFlightWork()).toBe(false);
    toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    expect(toggle.checked).toBe(false);
    expect(toggle.hasAttribute('aria-disabled')).toBe(false);
    expect(toggle.hasAttribute('aria-busy')).toBe(false);
    expect(h.doc.activeElement).toBe(toggle);
  });

  it('says what is LOST while it is off, and that past answers are kept', async () => {
    // The hint is the honest half: nothing else feeds precedent, so "off" is not
    // a display preference — Recued stops learning from these turns.
    const h = mount({
      get: async () => ({ prefs: prefs({ 'chat.execution_case_offer': false }) }),
    });
    await h.panel.whenLoaded();
    const hint = findByAttr(h.host, LEARNING_PANEL_OFF_HINT_ATTR);
    expect(hint).not.toBeNull();
    expect(textOf(hint!)).toContain('will not learn from these');
    expect(textOf(hint!)).toContain('already told it is kept');
    // ⛔ AND IT MUST NOT OVERCLAIM. This asserted "will not become precedent",
    // which the switch cannot promise: an independently verified outcome is
    // strong evidence and never runs through the ask. The hint now names that
    // exception, and this pins it so the honest half cannot be edited away.
    expect(textOf(hint!)).toContain('check for itself may still count');
  });

  it('tells the owner the switch is server-wide, not per-device', async () => {
    // ⛔ The server resolves the roster off-anywhere-wins, so a row that read as
    // per-device would be a lie on the second device.
    const h = mount();
    await h.panel.whenLoaded();
    expect(textOf(h.host)).toContain('This is the same on every device');
  });

  it('surfaces a load failure instead of rendering a toggle it cannot back', async () => {
    const h = mount({ get: async () => { throw new Error('pair offline'); } });
    await h.panel.whenLoaded();
    expect(h.panel.getState().phase).toBe('error');
    expect(findByAttr(h.host, LEARNING_PANEL_ERROR_ATTR)).not.toBeNull();
    // ⚠ …and NO toggle: a control rendered over an unknown value would show a
    // state the server never confirmed.
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).toBeNull();
  });

  it('keeps the last known value visible when a SAVE fails, and says so', async () => {
    const h = mount({ set: async () => { throw new Error('pair offline'); } });
    await h.panel.whenLoaded();
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    toggle.focus();
    toggle.checked = false;
    toggle.dispatchChange();
    await h.panel.whenSaveSettled();
    expect(h.panel.getState().phase).toBe('ready');
    // The server never confirmed the change, so the rendered value stays at the
    // last authoritative one rather than the optimistic click.
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)?.checked).toBe(true);
    expect(findByAttr(h.host, LEARNING_PANEL_ERROR_ATTR)).not.toBeNull();
    expect(h.doc.activeElement).toBe(
      findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR),
    );
  });

  it('dispose clears the host and its marker', async () => {
    const h = mount();
    await h.panel.whenLoaded();
    h.panel.dispose();
    expect(h.host.children).toHaveLength(0);
    expect(h.host.hasAttribute(LEARNING_PANEL_HOST_ATTR)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════
// D-219 item 2 — what Recued has learned
// ════════════════════════════════════════════════════════════════

const learned = (
  over: Partial<ExecutionCaseLearnedEntry> = {},
): ExecutionCaseLearnedEntry => ({
  case_id: 'case_one',
  request: ['send the quarterly report'],
  flows: [{
    // ⚠ The server sends this DEDUPED AND SORTED — it names WHICH ops a request
    // may need, not the order anything ran in.
    tools_that_may_be_needed: ['file.search', 'mail.send'],
    outcome: ['You confirmed this was right.'],
  }],
  shown_to_model: true,
  request_observations: 1,
  last_seen_at: Date.UTC(2026, 6, 20, 12, 0, 0),
  ...over,
});

const mountWithCases = (opts: {
  cases?: () => Promise<{ cases: ExecutionCaseLearnedEntry[] }>;
  forget?: (
    args: { case_id: string },
  ) => Promise<{ removed: boolean; cases_remaining: number }>;
} = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const runCasesList = vi.fn(
    opts.cases ?? (async () => ({ cases: [learned()] })),
  );
  const runCaseForget = vi.fn(
    opts.forget ?? (async () => ({ removed: true, cases_remaining: 0 })),
  );
  const panel = mountLearningPanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runPrefsGet: async () => ({ prefs: prefs() }),
    runPrefsSet: async (args) => ({ prefs: prefs(args.patch) }),
    runCasesList,
    runCaseForget,
  });
  return { host, doc, panel, runCasesList, runCaseForget };
};

describe('Settings → Learning — retry the initial settings read', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const mountReads = (cases?: () => Promise<{ cases: ExecutionCaseLearnedEntry[] }>) => {
    const host = makeFakeElement('div'), doc = makeFakeDocument();
    const reads: Array<ReturnType<typeof deferred<{ prefs: InstancePrefs }>>> = [];
    const runPrefsGet = vi.fn(() => {
      const read = deferred<{ prefs: InstancePrefs }>(); reads.push(read); return read.promise;
    });
    const runCasesList = vi.fn(cases ?? (async () => ({ cases: [learned()] })));
    const runPrefsSet = vi.fn(async () => ({ prefs: prefs() }));
    const runCaseForget = vi.fn(async () => ({ removed: true, cases_remaining: 0 }));
    const runDraftRecipe = vi.fn(async () => ({ ok: true, recipe: {}, issues: [] }));
    const onDraftReady = vi.fn(() => true);
    const panel = mountLearningPanel({ host: host as unknown as HTMLElement,
      document: doc as unknown as Document, runPrefsGet, runPrefsSet,
      runCasesList, runCaseForget, runDraftRecipe, onDraftReady });
    return { host, doc, panel, reads, runPrefsGet, runPrefsSet, runCasesList,
      runCaseForget, runDraftRecipe, onDraftReady };
  };
  const readOnly = (h: ReturnType<typeof mountReads>) => {
    for (const call of [h.runPrefsSet, h.runCaseForget, h.runDraftRecipe, h.onDraftReady]) {
      expect(call).not.toHaveBeenCalled();
    }
    expect(h.panel.hasInFlightWork()).toBe(false);
    expect(h.panel.hasUnsavedChanges()).toBe(false);
  };

  it('retries repeated failures in place and adopts the recovered authoritative preference', async () => {
    const h = mountReads();
    expect(h.reads).toHaveLength(1);
    expect(findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)).toBeNull();
    expect(h.runCasesList).not.toHaveBeenCalled();
    readOnly(h);
    const initial = h.panel.whenLoaded();
    h.reads[0]!.reject(new Error('Temporary settings failure'));
    await initial;
    const retry = findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)!;
    expect(retry).not.toBeNull();
    expect(textOf(h.host)).toContain('could not load these settings');
    retry.focus(); retry.dispatchClick();
    const second = h.panel.whenLoaded();
    expect(second).not.toBe(initial);
    expect(findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)).toBe(retry);
    expect(h.doc.activeElement).toBe(retry);
    expect(retry.disabled).toBe(false);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(textOf(h.host)).toContain('Retrying Learning settings…');
    expect(findByAttr(h.host, LEARNING_PANEL_ERROR_ATTR)).toBeNull();
    retry.dispatchClick(); retry.dispatchClick();
    expect(h.reads).toHaveLength(2);
    expect(h.panel.whenLoaded()).toBe(second);
    readOnly(h);
    h.reads[1]!.reject(new Error('Still unavailable'));
    await second;
    expect(findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)).toBe(retry);
    expect(h.doc.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('false');
    expect(retry.getAttribute('aria-busy')).toBe('false');
    expect(findByAttr(h.host, LEARNING_PANEL_READ_STATUS_ATTR)?.getAttribute('role')).toBe('alert');
    expect(h.runCasesList).not.toHaveBeenCalled();
    retry.dispatchClick();
    h.reads[2]!.resolve({ prefs: prefs({ 'chat.execution_case_offer': false }) });
    await h.panel.whenLoaded();
    expect(h.panel.getState().phase).toBe('ready');
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    expect(toggle.checked).toBe(false);
    expect(h.doc.activeElement).toBe(toggle);
    expect(findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)).toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_READ_STATUS_ATTR)).toBeNull();
    expect(h.runCasesList).toHaveBeenCalledTimes(1);
    retry.dispatchClick();
    expect(h.reads).toHaveLength(3);
    readOnly(h);
  });

  it('waits for the recovered history read and keeps its failure separate from settings', async () => {
    const history = deferred<{ cases: ExecutionCaseLearnedEntry[] }>();
    const h = mountReads(() => history.promise);
    h.reads[0]!.reject(new Error('Settings unavailable'));
    await h.panel.whenLoaded();
    const retry = findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)!;
    expect(retry).not.toBeNull(); retry.focus(); retry.dispatchClick();
    let loaded = false;
    const load = h.panel.whenLoaded().then(() => { loaded = true; });
    h.reads[1]!.resolve({ prefs: prefs() });
    await Promise.resolve();
    expect(h.panel.getState().phase).toBe('ready');
    expect(h.runCasesList).toHaveBeenCalledTimes(1);
    expect(loaded).toBe(false);
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)).toBeNull();
    retry.dispatchClick(); expect(h.reads).toHaveLength(2);
    readOnly(h);
    history.reject(new Error('History unavailable'));
    await load;
    expect(loaded).toBe(true);
    expect(h.panel.getState().phase).toBe('ready');
    expect(findByAttr(h.host, LEARNING_PANEL_ERROR_ATTR)).toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_ERROR_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)).toBeNull();
    expect(h.doc.activeElement).toBe(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR));
    readOnly(h);
  });

  it('recovers from a synchronous caller failure without wiring learned history', async () => {
    const get = vi.fn<() => Promise<{ prefs: InstancePrefs }>>()
      .mockImplementationOnce(() => { throw new Error('Not connected'); })
      .mockResolvedValue({ prefs: prefs() });
    const h = mount({ get });
    await h.panel.whenLoaded();
    const retry = findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)!;
    expect(retry).not.toBeNull(); retry.focus(); retry.dispatchClick();
    await h.panel.whenLoaded();
    expect(get).toHaveBeenCalledTimes(2);
    expect(h.panel.getState().phase).toBe('ready');
    expect(h.doc.activeElement).toBe(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR));
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_ATTR)).toBeNull();
    expect(h.runPrefsSet).not.toHaveBeenCalled();
  });

  for (const outcome of ['success', 'error'] as const) {
    it(`keeps outside focus when a settings retry ends in ${outcome}`, async () => {
      const h = mountReads();
      h.reads[0]!.reject(new Error('Settings unavailable')); await h.panel.whenLoaded();
      const retry = findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)!;
      expect(retry).not.toBeNull(); retry.focus(); retry.dispatchClick();
      const outside = h.doc.createElement('button'); outside.focus();
      if (outcome === 'success') h.reads[1]!.resolve({ prefs: prefs() });
      else h.reads[1]!.reject(new Error('Still unavailable'));
      await h.panel.whenLoaded();
      expect(h.doc.activeElement).toBe(outside); readOnly(h);
    });

    for (const retried of [false, true]) {
      it(`ignores disposed ${retried ? 'retry' : 'initial'} settings ${outcome}`, async () => {
        const h = mountReads();
        let retry: FakeElement | null = null;
        if (retried) {
          h.reads[0]!.reject(new Error('Settings unavailable')); await h.panel.whenLoaded();
          retry = findByAttr(h.host, LEARNING_PANEL_RETRY_ATTR)!;
          expect(retry).not.toBeNull(); retry.dispatchClick();
        }
        const current = h.reads.at(-1)!; const state = h.panel.getState();
        h.panel.dispose(); retry?.dispatchClick();
        if (outcome === 'success') current.resolve({ prefs: prefs() });
        else current.reject(new Error('Late failure'));
        await h.panel.whenLoaded();
        expect(h.panel.getState()).toBe(state);
        expect(h.host.children).toHaveLength(0);
        expect(h.host.hasAttribute(LEARNING_PANEL_HOST_ATTR)).toBe(false);
        expect(h.reads).toHaveLength(retried ? 2 : 1);
        expect(h.runCasesList).not.toHaveBeenCalled(); readOnly(h);
      });
    }
  }
});

describe('Settings → Learning — what Recued has learned', () => {
  it('is absent entirely when the list caller is unwired', async () => {
    // The D-160 removability rule: an unwired dep degrades to the panel that
    // shipped with 9c, never to a half-built section.
    const h = mount();
    await h.panel.whenLoaded();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_ATTR)).toBeNull();
    // …and the toggle it sits under is untouched.
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).not.toBeNull();
  });

  it('shows the request, the steps, and what the OWNER concluded', async () => {
    // ⛔ The point of the whole page. Before this the owner answered "was that
    // right?" and had no way to see that anything came of it.
    const h = mountWithCases();
    await h.panel.whenLoaded();
    const item = findByAttr(h.host, LEARNING_PANEL_CASE_ATTR);
    expect(item?.getAttribute(LEARNING_PANEL_CASE_ATTR)).toBe('case_one');
    const text = textOf(item!);
    expect(text).toContain('send the quarterly report');
    expect(text).toContain('May need: file.search, mail.send');
    expect(text).toContain('You confirmed this was right.');
    // A real date, in the viewer's zone — the model-bound card carries none.
    expect(text).toContain('Seen once');
  });

  it('names the candidate ops WITHOUT claiming they ran in that order', async () => {
    // ⛔⛔ The property the field's rename exists to protect, and no type can
    // enforce it: `tools_that_may_be_needed.join(' → ')` typechecks perfectly
    // and is exactly the bug.
    //
    // The panel rendered `tool_sequence.join(' → ')` until the card stopped
    // claiming a route — three live A/B rounds having shown what a claimed
    // procedure does to a reader. What arrives now is deduped and
    // alphabetically SORTED, so an arrow would present sort order as the order
    // things happened: a claim about the owner's own history that nothing
    // observed, on the page that exists to answer "what does it know about me"
    // honestly.
    const h = mountWithCases();
    await h.panel.whenLoaded();
    const text = textOf(findByAttr(h.host, LEARNING_PANEL_CASE_ATTR)!);
    expect(text).toContain('file.search');
    expect(text).toContain('mail.send');
    expect(text, 'an arrow asserts an order that was never observed')
      .not.toContain('→');
  });

  it('names a pack\'s action as the owner knows it, and never by its id', async () => {
    const action = 'recued_op_recued-core.qdrant.points.search';
    const h = mountWithCases({ cases: async () => ({ cases: [learned({
      flows: [{ tools_that_may_be_needed: ['mail.send', action], outcome: [] }],
      action_titles: { [action]: 'Qdrant: Search points' } })] }) });
    await h.panel.whenLoaded();
    const text = textOf(findByAttr(h.host, LEARNING_PANEL_CASE_ATTR)!);
    expect(text).toContain('May need: mail.send, “Qdrant: Search points”');
    expect(text).not.toContain(action);
  });

  it('says when a stored case is NOT currently used', async () => {
    // ⛔ An inert case rendered identically to a live one would misreport the
    // reach of everything on the page.
    const h = mountWithCases({
      cases: async () => ({
        cases: [learned({ shown_to_model: false, flows: [] })],
      }),
    });
    await h.panel.whenLoaded();
    const inert = findByAttr(h.host, LEARNING_PANEL_CASE_INERT_ATTR);
    expect(inert).not.toBeNull();
    expect(textOf(inert!)).toContain('Kept, but not used');
    // …and the marker is absent on a live one, so it cannot become boilerplate.
    const live = mountWithCases();
    await live.panel.whenLoaded();
    expect(findByAttr(live.host, LEARNING_PANEL_CASE_INERT_ATTR)).toBeNull();
  });

  it('explains an empty list instead of leaving a blank block', async () => {
    const h = mountWithCases({ cases: async () => ({ cases: [] }) });
    await h.panel.whenLoaded();
    const empty = findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR);
    expect(empty).not.toBeNull();
    // Names the ONE way anything gets here, so empty reads as a stage rather
    // than a failure — and points back at the toggle above it.
    expect(textOf(empty!)).toContain('No learned requests yet');
  });

  it('⛔ forgets only on the SECOND tap', async () => {
    // Forgetting deletes the source turns and the answer the owner gave about
    // them. There is no undo, so one stray tap must not do it.
    const h = mountWithCases();
    await h.panel.whenLoaded();
    const button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    button.dispatchClick();
    expect(h.runCaseForget).not.toHaveBeenCalled();
    expect(textOf(findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!))
      .toContain('Tap again');

    findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!.dispatchClick();
    await h.panel.whenForgetSettled();
    expect(h.runCaseForget).toHaveBeenCalledTimes(1);
    expect(h.runCaseForget.mock.calls[0]![0]).toEqual({ case_id: 'case_one' });
  });

  it('keeps a keyboard-owned confirmation and pending Forget single-flight', async () => {
    let listed = [learned()];
    let settle!: () => void;
    const h = mountWithCases({
      cases: async () => ({ cases: listed }),
      forget: () => new Promise((resolve) => {
        settle = () => {
          listed = [];
          resolve({ removed: true, cases_remaining: 0 });
        };
      }),
    });
    await h.panel.whenLoaded();
    let button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    button.focus();
    button.dispatchClick();

    button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    expect(textOf(button)).toContain('Tap again');
    expect(h.doc.activeElement).toBe(button);
    button.dispatchClick();

    button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    expect(h.panel.hasInFlightWork()).toBe(true);
    expect(textOf(button)).toContain('Forgetting...');
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(h.doc.activeElement).toBe(button);
    button.dispatchClick();
    button.dispatchClick();
    expect(h.runCaseForget).toHaveBeenCalledTimes(1);

    settle();
    await h.panel.whenForgetSettled();
    expect(h.panel.hasInFlightWork()).toBe(false);
    const empty = findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)!;
    expect(empty.getAttribute('tabindex')).toBe('-1');
    expect(h.doc.activeElement).toBe(empty);
  });

  it('keeps a failed Forget beside its case, armed and focused for retry', async () => {
    const h = mountWithCases({
      forget: async () => { throw new Error('pair offline'); },
    });
    await h.panel.whenLoaded();
    let button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    button.focus();
    button.dispatchClick();
    findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!.dispatchClick();
    await h.panel.whenForgetSettled();

    button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    expect(findByAttr(h.host, LEARNING_PANEL_CASE_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_ERROR_ATTR)).toBeNull();
    expect(textOf(findByAttr(h.host, LEARNING_PANEL_FORGET_ERROR_ATTR)!))
      .toContain('pair offline');
    expect(textOf(button)).toContain('Tap again');
    expect(h.doc.activeElement).toBe(button);

    button.dispatchClick();
    await h.panel.whenForgetSettled();
    expect(h.runCaseForget).toHaveBeenCalledTimes(2);
  });

  it('⛔ RE-READS the list after forgetting rather than splicing locally', async () => {
    // Forgetting removes the case's SOURCE reports, and a report shared with
    // another case takes that one with it. Only the server knows what actually
    // went; a local removal would show a list that quietly disagreed.
    let listed = [learned(), learned({ case_id: 'case_two' })];
    const h = mountWithCases({
      cases: async () => ({ cases: listed }),
      forget: async () => {
        listed = [];
        return { removed: true, cases_remaining: 0 };
      },
    });
    await h.panel.whenLoaded();
    expect(findAllByAttr(h.host, LEARNING_PANEL_CASE_ATTR)).toHaveLength(2);

    const button = findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!;
    button.dispatchClick();
    findByAttr(h.host, LEARNING_PANEL_FORGET_ATTR)!.dispatchClick();
    await h.panel.whenForgetSettled();

    expect(h.runCasesList).toHaveBeenCalledTimes(2);
    // BOTH are gone — the shared-source outcome the server reported, which a
    // local splice of the tapped row alone would have hidden.
    expect(findAllByAttr(h.host, LEARNING_PANEL_CASE_ATTR)).toHaveLength(0);
  });

  it('keeps the toggle usable when the LIST fails', async () => {
    // ⚠ The list fails on its own. That toggle is the tap for everything the
    // AI learns; losing it because a corpus query failed would be the larger
    // loss — and an empty list would claim nothing was learned, which is
    // exactly what is unknown.
    const h = mountWithCases({
      cases: async () => { throw new Error('pair offline'); },
    });
    await h.panel.whenLoaded();
    expect(h.panel.getState().phase).toBe('ready');
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_ERROR_ATTR)).not.toBeNull();
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)).toBeNull();
  });

  it('⛔ offers no "make a recipe" action — RULED OUT, not merely unbuilt', async () => {
    // ⛔⛔ AUDITED 2026-07-29, and the answer is stronger than "not yet". A case
    // records CHAT TOOL names; a recipe's steps are kernel ops; and across all
    // ELEVEN Tier-1 tools not one is a thin wrapper over an op. They are
    // agent-facing surfaces — 6 of 11 carry a read-grant fence returning a
    // GUIDED EMPTY rather than an error (the Tier-1 anti-loop invariant), four
    // fan out across collections or CRM vendors, and their arguments are shaped
    // for a model that does not know slugs or record ids. The ops are the
    // opposite: per-collection, per-record primitives that require exactly
    // those identifiers.
    //
    // So a generated recipe would need the arguments D-214 excludes BY DESIGN
    // (acceptance #47), and would silently drop the fences — at `success: true`.
    // ⚠ The closest thing to a declared correspondence is `work.search` naming
    // `core.work-entity.read`, and that is a GRANT the tool is gated on, not an
    // implementation it wraps. An earlier handover proposed declaring a
    // `backing_op`; the audit RETRACTS that — it would assert an equivalence
    // that does not hold.
    //
    // ⏭ This test is re-pointed only if the TOOLS change — if a Tier-1 surface
    // ever becomes a real op wrapper — not by writing a mapping table.
    const h = mountWithCases();
    await h.panel.whenLoaded();
    expect(textOf(h.host).toLowerCase()).not.toContain('recipe');
  });
});

// ════════════════════════════════════════════════════════════════
// D-219 item 2b — turning a case into a recipe
// ════════════════════════════════════════════════════════════════

const CONFIRMATION = 'It is a slow call and it spends your model quota.';

const mountWithDraft = (opts: {
  draft?: LearningDraftRecipeCaller;
  cases?: ExecutionCaseLearnedEntry[];
  forget?: (
    args: { case_id: string },
  ) => Promise<{ removed: boolean; cases_remaining: number }>;
  handoff?: (draft: {
    case_id: string;
    recipe: unknown;
    request_aliased: boolean;
  }) => boolean | void;
} = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const onDraftReady = vi.fn(opts.handoff ?? (() => undefined));
  const runDraftRecipe = vi.fn(
    opts.draft ?? (async () =>
      ({ ok: true, recipe: { recipe_id: 'r' }, issues: [], request_aliased: true })),
  );
  const runCaseForget = vi.fn(
    opts.forget ?? (async () => ({ removed: true, cases_remaining: 0 })),
  );
  const panel = mountLearningPanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runPrefsGet: async () => ({ prefs: prefs() }),
    runPrefsSet: async (args) => ({ prefs: prefs(args.patch) }),
    runCasesList: async () => ({ cases: opts.cases ?? [learned()] }),
    runCaseForget,
    runDraftRecipe,
    onDraftReady,
    draftConfirmation: CONFIRMATION,
  });
  return {
    host,
    doc,
    panel,
    runCaseForget,
    runDraftRecipe,
    onDraftReady,
  };
};

describe('Settings → Learning — make a recipe from a case', () => {
  it('is absent unless BOTH the caller and the hand-off are wired', async () => {
    // ⛔ A Generate control that produces a draft nothing then opens is a dead
    // end, and an expensive one. They are wired as a pair or not at all.
    const h = mountWithCases();
    await h.panel.whenLoaded();
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)).toBeNull();
  });

  it('names repeated case actions by request and stable case id', async () => {
    const h = mountWithDraft({
      cases: [
        learned({ case_id: 'case_one', request: ['send the quarterly report'] }),
        learned({ case_id: 'case_two', request: ['send the quarterly report'] }),
      ],
    });
    await h.panel.whenLoaded();
    const draftButtons = findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR);
    const forgetButtons = findAllByAttr(h.host, LEARNING_PANEL_FORGET_ATTR);
    expect(draftButtons.map((button) => button.getAttribute('aria-label')))
      .toEqual([
        'Make a Recipe from what it learned: send the quarterly report (case_one)',
        'Make a Recipe from what it learned: send the quarterly report (case_two)',
      ]);
    expect(forgetButtons.map((button) => button.getAttribute('aria-label')))
      .toEqual([
        'Forget what it learned: send the quarterly report (case_one)',
        'Forget what it learned: send the quarterly report (case_two)',
      ]);
    expect(draftButtons.every((button) =>
      button.className.includes('rx-btn-secondary'))).toBe(true);
    expect(forgetButtons.every((button) =>
      button.className.includes('rx-btn-danger'))).toBe(true);
  });

  it('⛔ shows the confirmation FIRST and spends nothing on the first press', async () => {
    // ⛔⛔ THE POINT OF THE TWO PRESSES. This is a slow call against the owner's
    // model quota; an accidental tap must not spend it. The first press only
    // reveals what they are agreeing to.
    const h = mountWithDraft();
    await h.panel.whenLoaded();
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_CONFIRM_ATTR)).toBeNull();

    let button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    button.focus();
    button.dispatchClick();
    expect(h.runDraftRecipe).not.toHaveBeenCalled();
    const confirm = findByAttr(h.host, LEARNING_PANEL_DRAFT_CONFIRM_ATTR);
    // ⛔ The SERVER's copy, threaded through — not a paraphrase this panel owns,
    // which could soften what the owner is agreeing to.
    expect(textOf(confirm!)).toBe(CONFIRMATION);
    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(textOf(button)).toContain('Yes, write the draft');
    expect(button.className).toContain('rx-btn-primary');
    expect(button.getAttribute('aria-label')).toBe(
      'Say yes to the Recipe from what it learned: send the quarterly report (case_one)',
    );
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR)?.getAttribute('aria-label'))
      .toBe(
        'What the Recipe should do, for what it learned: send the quarterly report (case_one)',
      );
    expect(h.doc.activeElement).toBe(findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR));
  });

  it('retains the prompt and focused single-flight control through failure', async () => {
    let reject!: (reason: Error) => void;
    const h = mountWithDraft({
      draft: () => new Promise((_resolve, rejectDraft) => {
        reject = rejectDraft;
      }),
    });
    await h.panel.whenLoaded();
    let button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    button.focus();
    button.dispatchClick();

    const prompt = findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR)!;
    prompt.value = 'run it every Monday';
    prompt.dispatchInput();
    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    button.focus();
    button.dispatchClick();

    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(h.panel.hasInFlightWork()).toBe(true);
    expect(textOf(button)).toContain('Asking your AI…');
    expect(button.getAttribute('aria-label')).toBe(
      'Asking your AI to write a Recipe from what it learned: send the quarterly report (case_one)',
    );
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(h.doc.activeElement).toBe(button);
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR)?.value)
      .toBe('run it every Monday');
    button.dispatchClick();
    button.dispatchClick();
    expect(h.runDraftRecipe).toHaveBeenCalledTimes(1);

    reject(new Error('pair offline'));
    await h.panel.whenDraftSettled();
    expect(h.panel.hasInFlightWork()).toBe(false);
    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(textOf(button)).toContain('Yes, write the draft');
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR)?.value)
      .toBe('run it every Monday');
    expect(textOf(findByAttr(h.host, LEARNING_PANEL_DRAFT_ERROR_ATTR)!))
      .toContain('pair offline');
    expect(h.doc.activeElement).toBe(button);
  });

  it('serializes drafting and forgetting so neither can race the other', async () => {
    let settleDraft!: () => void;
    const drafting = mountWithDraft({
      draft: () => new Promise((resolve) => {
        settleDraft = () => resolve({
          ok: false,
          issues: ['not used'],
          reason: 'invalid_recipe',
        });
      }),
    });
    await drafting.panel.whenLoaded();
    findByAttr(drafting.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    findByAttr(drafting.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();

    let competing = findByAttr(drafting.host, LEARNING_PANEL_FORGET_ATTR)!;
    expect(competing.getAttribute('aria-disabled')).toBe('true');
    expect(competing.disabled).toBe(false);
    competing.dispatchClick();
    competing.dispatchClick();
    expect(drafting.runCaseForget).not.toHaveBeenCalled();
    settleDraft();
    await drafting.panel.whenDraftSettled();

    let settleForget!: () => void;
    const forgetting = mountWithDraft({
      forget: () => new Promise((resolve) => {
        settleForget = () => resolve({ removed: true, cases_remaining: 0 });
      }),
    });
    await forgetting.panel.whenLoaded();
    findByAttr(forgetting.host, LEARNING_PANEL_FORGET_ATTR)!.dispatchClick();
    findByAttr(forgetting.host, LEARNING_PANEL_FORGET_ATTR)!.dispatchClick();

    competing = findByAttr(forgetting.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(competing.getAttribute('aria-disabled')).toBe('true');
    expect(competing.disabled).toBe(false);
    competing.dispatchClick();
    competing.dispatchClick();
    expect(forgetting.runDraftRecipe).not.toHaveBeenCalled();
    settleForget();
    await forgetting.panel.whenForgetSettled();
  });

  it('sends the owner\'s instruction, and hands the draft back', async () => {
    const ownershipDuringHandoff: Array<{
      inFlight: boolean;
      unsaved: boolean;
    }> = [];
    let readOwnership = (): { inFlight: boolean; unsaved: boolean } => ({
      inFlight: true,
      unsaved: true,
    });
    const h = mountWithDraft({
      handoff: () => {
        ownershipDuringHandoff.push(readOwnership());
      },
    });
    readOwnership = () => ({
      inFlight: h.panel.hasInFlightWork(),
      unsaved: h.panel.hasUnsavedChanges(),
    });
    await h.panel.whenLoaded();
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();

    const prompt = findByAttr(h.host, LEARNING_PANEL_DRAFT_PROMPT_ATTR)!;
    prompt.value = 'run it every Monday';
    prompt.dispatchInput();
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    await h.panel.whenDraftSettled();

    expect(h.runDraftRecipe.mock.calls[0]![0])
      .toEqual({ case_id: 'case_one', prompt: 'run it every Monday' });
    // ⛔ The panel does NOT route. It hands the draft to the shell, which keeps
    // Kitchen routes out of a Settings panel's concerns.
    expect(h.onDraftReady).toHaveBeenCalledTimes(1);
    expect(h.onDraftReady.mock.calls[0]![0]).toEqual({
      case_id: 'case_one',
      recipe: { recipe_id: 'r' },
      request_aliased: true,
    });
    expect(ownershipDuringHandoff).toEqual([{
      inFlight: false,
      unsaved: false,
    }]);
  });

  it('retries a finished hand-off without asking the model again', async () => {
    let handoffAttempts = 0;
    const h = mountWithDraft({
      handoff: () => {
        handoffAttempts += 1;
        return handoffAttempts > 1;
      },
    });
    await h.panel.whenLoaded();
    let button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    button.focus();
    button.dispatchClick();
    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    button.focus();
    button.dispatchClick();
    await h.panel.whenDraftSettled();

    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(h.panel.hasInFlightWork()).toBe(false);
    expect(h.panel.hasUnsavedChanges()).toBe(true);
    expect(textOf(button)).toContain('Open finished draft');
    expect(button.getAttribute('aria-label')).toBe(
      'Open finished draft from what it learned: send the quarterly report (case_one)',
    );
    expect(textOf(findByAttr(h.host, LEARNING_PANEL_DRAFT_ERROR_ATTR)!))
      .toContain('does not ask your AI, and it does not cost you anything again');
    expect(h.runDraftRecipe).toHaveBeenCalledTimes(1);
    expect(h.onDraftReady).toHaveBeenCalledTimes(1);
    expect(h.doc.activeElement).toBe(button);

    button.dispatchClick();
    expect(h.panel.hasUnsavedChanges()).toBe(false);
    expect(h.onDraftReady).toHaveBeenCalledTimes(2);
    expect(h.runDraftRecipe).toHaveBeenCalledTimes(1);
    expect(findByAttr(h.host, LEARNING_PANEL_DRAFT_ERROR_ATTR)).toBeNull();
    button = findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!;
    expect(textOf(button)).toContain('Make a Recipe…');
    expect(h.doc.activeElement).toBe(button);
  });

  it('⚠ shows what the validator found, rather than failing silently', async () => {
    // A model that wrote something unusable is an ANSWER. Saying what was wrong
    // gives the owner the only lever they have — a clearer instruction.
    const h = mountWithDraft({
      draft: async () => ({
        ok: false, issues: ['steps: required'], reason: 'invalid_recipe',
      }),
    });
    await h.panel.whenLoaded();
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    await h.panel.whenDraftSettled();

    const error = findByAttr(h.host, LEARNING_PANEL_DRAFT_ERROR_ATTR);
    expect(textOf(error!)).toContain('steps: required');
    // ⛔ …and nothing was handed off, so a bad draft cannot reach the Kitchen.
    expect(h.onDraftReady).not.toHaveBeenCalled();
  });

  it('⚠ the error belongs to ITS case, not to every one on the page', async () => {
    // ⚠ NEEDS TWO CASES, and a first version with one PASSED against a global
    // message: with a single control on the page, "scoped to this case" and
    // "shown everywhere" render identically. The panel renders one control per
    // case, so a bare message would sit under all of them and misattribute the
    // failure to cases that were never tried.
    const h = mountWithDraft({
      cases: [learned(), learned({ case_id: 'case_two' })],
      draft: async () => ({ ok: false, issues: ['nope'] }),
    });
    await h.panel.whenLoaded();
    // Non-vacuity: there really are two controls to confuse.
    expect(findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)).toHaveLength(2);

    const second = findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)[1]!;
    second.dispatchClick();
    findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)[1]!.dispatchClick();
    await h.panel.whenDraftSettled();

    const errors = findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ERROR_ATTR);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.getAttribute(LEARNING_PANEL_DRAFT_ERROR_ATTR))
      .toBe('case_two');
  });
});

// ──────────────────────────────────────────────────────────────────
// The classes the panel assigns must actually be DEFINED
// ──────────────────────────────────────────────────────────────────

/** ⛔ THE BUG THIS EXISTS FOR. The panel assigned `learning-row`,
 *  `learning-row-text`, `learning-row-label`, `learning-row-detail`,
 *  `learning-muted` and `learning-case` from the day it shipped — and NOTHING
 *  defined any of them. There was no `LEARNING_PANEL_STYLES` at all.
 *
 *  In a browser the label and its description are both bare `<span>`s, so they
 *  rendered as one run-together, un-bolded sentence ("…turned outAfter Recued
 *  works through…") directly beneath the Transparency rows, which DO ship
 *  styles and look right. Every render test passed the whole time: they assert
 *  structure and text, and a missing stylesheet changes neither.
 *
 *  ⚠ This asserts the classes the panel ACTUALLY RENDERS, walked off the live
 *  DOM rather than listed by hand — a hand-kept list would go stale exactly
 *  when someone adds the next unstyled class. */
describe('D-219 — every class the Learning panel assigns has a rule', () => {
  const classesRendered = (root: FakeElement): Set<string> => {
    const out = new Set<string>();
    const walk = (n: FakeElement): void => {
      for (const cls of (n.className ?? '').split(/\s+/u)) {
        if (cls.startsWith('learning-')) out.add(cls);
      }
      for (const c of n.children) walk(c);
    };
    walk(root);
    return out;
  };

  it('the toggle row, the case list and the draft controls are all styled', async () => {
    // Drive the three mounts so every branch's classes get rendered.
    const plain = mount();
    await plain.panel.whenLoaded();
    const withCases = mountWithCases();
    await withCases.panel.whenLoaded();
    const withDraft = mountWithDraft();
    await withDraft.panel.whenLoaded();

    const used = new Set<string>([
      ...classesRendered(plain.host),
      ...classesRendered(withCases.host),
      ...classesRendered(withDraft.host),
    ]);
    // Guard the guard: if the panel stopped assigning classes entirely this
    // test would pass vacuously.
    expect(used.size).toBeGreaterThan(3);

    const undefined_classes = [...used].filter(
      (cls) => !LEARNING_PANEL_STYLES.includes(`.${cls}`),
    );
    expect(undefined_classes).toEqual([]);
  });

  it('scopes every rule to the panel host, so the section is inert when unmounted', () => {
    // The rules ride the shared `#settings` stylesheet, which loads whether or
    // not the bootstrap wired the prefs callers. Unscoped selectors would leak
    // onto whatever else happened to use the name.
    const selectors = LEARNING_PANEL_STYLES.split('{')
      .slice(0, -1)
      .map((chunk) => chunk.split('}').pop()!.trim())
      .filter((s) => s.length > 0);
    expect(selectors.length).toBeGreaterThan(3);
    for (const selector of selectors) {
      expect(selector).toContain(`[${LEARNING_PANEL_HOST_ATTR}]`);
    }
  });
});

describe('D-219 — "you already made a recipe from this"', () => {
  it('renders the server\'s authored record, and nothing when there is none', async () => {
    // ⛔ From the SERVER's record, never inferred from the recipe list: a recipe
    // of a similar name proves nothing about where it came from. The point is to
    // stop the owner paying for a second draft of something they already built.
    const withLink = mountWithCases({
      cases: async () => ({
        cases: [
          learned({
            case_id: 'c_made',
            authored: [{
              recipe_id: 'weekly-summary', recipe_hash: 'h', authored_at: 1,
              state: 'unchanged',
            }],
          }),
          learned({ case_id: 'c_plain' }),
        ],
      }),
    });
    await withLink.panel.whenLoaded();
    const lines = findAllByAttr(withLink.host, LEARNING_PANEL_CASE_AUTHORED_ATTR);
    // ⚠ The permitting witness is the COUNT: exactly one line for two cases, or
    // this would pass against a renderer that annotated every case.
    expect(lines).toHaveLength(1);
    expect(lines[0]!.getAttribute(LEARNING_PANEL_CASE_AUTHORED_ATTR)).toBe('c_made');
    expect(lines[0]!.textContent).toContain('weekly-summary');
  });

  it('⛔ says the recipe is GONE or EDITED rather than implying it is there', async () => {
    // ⛔ "You made a recipe from this" is merely incomplete once they have edited
    // it, and actively MISLEADING when the recipe is not saved any more. The
    // server resolves the stored hash against the live recipe so this can be
    // honest about both.
    const h = mountWithCases({
      cases: async () => ({
        cases: [
          learned({ case_id: 'c_gone', authored: [{
            recipe_id: 'deleted-one', recipe_hash: 'h', authored_at: 1,
            state: 'gone',
          }] }),
          learned({ case_id: 'c_edited', authored: [{
            recipe_id: 'changed-one', recipe_hash: 'h', authored_at: 1,
            state: 'edited',
          }] }),
          learned({ case_id: 'c_same', authored: [{
            recipe_id: 'intact-one', recipe_hash: 'h', authored_at: 1,
            state: 'unchanged',
          }] }),
        ],
      }),
    });
    await h.panel.whenLoaded();
    const text = (id: string) => findAllByAttr(h.host, LEARNING_PANEL_CASE_AUTHORED_ATTR)
      .find((el) => el.getAttribute(LEARNING_PANEL_CASE_AUTHORED_ATTR) === id)
      ?.textContent ?? '';
    expect(text('c_gone')).toContain('no longer saved');
    expect(text('c_edited')).toContain('edited since');
    // ⚠ The permitting witness: an UNCHANGED one carries no qualifier, or every
    // line would read as a warning and the owner would stop reading them.
    expect(text('c_same')).toContain('intact-one');
    expect(text('c_same')).not.toContain('no longer saved');
    expect(text('c_same')).not.toContain('edited since');
  });

  it('counts them when there are several', async () => {
    const h = mountWithCases({
      cases: async () => ({
        cases: [learned({
          case_id: 'c_two',
          authored: [
            { recipe_id: 'weekly', recipe_hash: 'h1', authored_at: 1,
              state: 'unchanged' },
            { recipe_id: 'monthly', recipe_hash: 'h2', authored_at: 2,
              state: 'unchanged' },
          ],
        })],
      }),
    });
    await h.panel.whenLoaded();
    const made = findAllByAttr(h.host, LEARNING_PANEL_CASE_AUTHORED_ATTR)[0];
    expect(made?.textContent).toContain('2 recipes');
    expect(made?.textContent).toContain('monthly');
  });
});

describe('D-219 — a paid draft survives the owner navigating away', () => {
  const pressTwice = (host: FakeElement) => {
    const find = () => findAllByAttr(host, LEARNING_PANEL_DRAFT_ATTR)
      .find((el) => el.getAttribute(LEARNING_PANEL_DRAFT_ATTR) === 'case_one')!;
    find().dispatchClick();   // arm
    find().dispatchClick();   // fire
  };

  it('⛔⛔ HANDS THE DRAFT OVER even when the panel was disposed mid-call', async () => {
    // ⛔⛔ THE WORST SMALL FAILURE THIS FEATURE HAD, and it was invisible: a
    // 90-second call, the owner leaves Settings, and `if (disposed) return`
    // threw away a draft they had already been billed for. Nothing said so.
    //
    // The hand-off now happens regardless; only the STATE UPDATE is suppressed,
    // which is what the disposal guard was actually protecting.
    let release: ((v: unknown) => void) | undefined;
    const h = mountWithDraft({
      draft: (() => new Promise((resolve) => { release = resolve; })) as never,
    });
    await h.panel.whenLoaded();
    pressTwice(h.host);

    h.panel.dispose();                     // the owner leaves, mid-call
    release!({ ok: true, recipe: { recipe_id: 'paid-for' }, issues: [] });
    await h.panel.whenDraftSettled();

    expect(h.onDraftReady).toHaveBeenCalledTimes(1);
    expect(h.onDraftReady.mock.calls[0]![0]).toMatchObject({
      case_id: 'case_one', recipe: { recipe_id: 'paid-for' },
    });
  });

  it('⚠ a FAILED draft after disposal hands over nothing', async () => {
    // The permitting witness: without it the change above would pass against a
    // panel that handed over whatever came back, valid or not.
    let release: ((v: unknown) => void) | undefined;
    const h = mountWithDraft({
      draft: (() => new Promise((resolve) => { release = resolve; })) as never,
    });
    await h.panel.whenLoaded();
    pressTwice(h.host);
    h.panel.dispose();
    release!({ ok: false, issues: ['nope'], reason: 'invalid_recipe' });
    await h.panel.whenDraftSettled();
    expect(h.onDraftReady).not.toHaveBeenCalled();
  });
});

// A history retry reads only the failed list, without remounting the controls.
describe('Learning history read recovery', () => {
  const retryAttr = 'data-recued-learning-cases-retry';
  const statusAttr = 'data-recued-learning-cases-read-status';
  const setup = (list: () => Promise<{ cases: ExecutionCaseLearnedEntry[] }>, save?: (args: { patch: Partial<InstancePrefs> }) => Promise<{ prefs: InstancePrefs }>) => {
    const host = makeFakeElement('div'), doc = makeFakeDocument();
    const get = vi.fn(async () => ({ prefs: prefs() }));
    const set = vi.fn(save ?? (async (args: { patch: Partial<InstancePrefs> }) => ({ prefs: prefs(args.patch) })));
    const forget = vi.fn(async () => ({ removed: true, cases_remaining: 0 }));
    const draft = vi.fn<LearningDraftRecipeCaller>(async () => ({ ok: true, recipe: { recipe_id: 'finished-fixture' }, issues: [] }));
    const handoff = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const panel = mountLearningPanel({ host: host as unknown as HTMLElement, document: doc as unknown as Document,
      runPrefsGet: get, runPrefsSet: set, runCasesList: list, runCaseForget: forget,
      runDraftRecipe: draft, onDraftReady: handoff, draftConfirmation: CONFIRMATION });
    const retry = () => {
      const button = findByAttr(host, retryAttr);
      expect(button, 'A failed learned-history read needs an in-place Retry').not.toBeNull();
      return button!;
    };
    return { host, doc, panel, get, set, forget, draft, handoff, retry };
  };

  it.each(['empty', 'populated'] as const)('recovers a %s list after repeated failures while keeping the toggle and Retry usable', async result => {
    let fail!: (error: Error) => void;
    const list = vi.fn<() => Promise<{ cases: ExecutionCaseLearnedEntry[] }>>()
      .mockRejectedValueOnce(new Error('Initial history unavailable'))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
      .mockResolvedValue({ cases: result === 'empty' ? [] : [learned()] });
    const h = setup(list); await h.panel.whenLoaded();
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    const retry = h.retry(); retry.focus(); retry.dispatchClick(); retry.dispatchClick();
    expect(list).toHaveBeenCalledTimes(2); expect(h.panel.hasInFlightWork()).toBe(false);
    expect(h.retry()).toBe(retry); expect(h.doc.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true'); expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)).toBeNull();
    fail(new Error('History retry unavailable')); await h.panel.whenLoaded();
    expect(h.retry()).toBe(retry); expect(retry.getAttribute('aria-disabled')).toBe('false');
    expect(h.doc.activeElement).toBe(retry); expect(findByAttr(h.host, statusAttr)?.getAttribute('role')).toBe('alert');
    retry.dispatchClick(); await h.panel.whenLoaded();
    expect(h.panel.getState().casesError).toBeNull(); expect(h.get).toHaveBeenCalledTimes(1);
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).toBe(toggle);
    expect(h.doc.activeElement).toBe(findByAttr(h.host, result === 'empty' ? LEARNING_PANEL_CASES_EMPTY_ATTR : LEARNING_PANEL_CASES_ATTR));
    retry.dispatchClick(); expect(list).toHaveBeenCalledTimes(3);
    for (const port of [h.set, h.forget, h.draft, h.handoff]) expect(port).not.toHaveBeenCalled();
    h.panel.dispose();
  });

  it.each([true, false])('keeps a preference write truthful while the retry settles (read first: %s)', async readFirst => {
    let finish!: (value: { cases: ExecutionCaseLearnedEntry[] }) => void, failSave!: (error: Error) => void;
    const list = vi.fn<() => Promise<{ cases: ExecutionCaseLearnedEntry[] }>>()
      .mockRejectedValueOnce(new Error('History unavailable'))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const h = setup(list, () => new Promise((_resolve, reject) => { failSave = reject; })); await h.panel.whenLoaded();
    h.retry().dispatchClick(); let toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    toggle.focus(); toggle.checked = false; toggle.dispatchChange();
    toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    if (readFirst) {
      finish({ cases: [learned()] }); await h.panel.whenLoaded();
      expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).toBe(toggle);
      expect(toggle.checked).toBe(false); expect(toggle.getAttribute('aria-busy')).toBe('true');
      expect(h.doc.activeElement).toBe(toggle);
    }
    failSave(new Error('Preference write unavailable')); await h.panel.whenSaveSettled();
    toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    if (!readFirst) { finish({ cases: [learned()] }); await h.panel.whenLoaded(); }
    expect(findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)).toBe(toggle);
    expect(toggle.checked).toBe(true); expect(h.doc.activeElement).toBe(toggle);
    expect(h.get).toHaveBeenCalledTimes(1); expect(h.set).toHaveBeenCalledTimes(1); expect(list).toHaveBeenCalledTimes(2);
    expect(h.panel.hasInFlightWork()).toBe(false); h.panel.dispose();
  });

  it('keeps a separate preference write visible to the leave guard while handing off a finished draft', async () => {
    let finishSave!: (value: { prefs: InstancePrefs }) => void;
    const h = setup(async () => ({ cases: [learned()] }), () => new Promise(resolve => { finishSave = resolve; }));
    await h.panel.whenLoaded();
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick(); findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    await h.panel.whenDraftSettled(); expect(h.panel.hasUnsavedChanges()).toBe(true);
    const toggle = findByAttr(h.host, LEARNING_PANEL_TOGGLE_ATTR)!;
    toggle.checked = false; toggle.dispatchChange(); expect(h.panel.hasInFlightWork()).toBe(true);
    const guards: Array<{ work: boolean; unsaved: boolean }> = [];
    h.handoff.mockImplementation(() => { guards.push({ work: h.panel.hasInFlightWork(), unsaved: h.panel.hasUnsavedChanges() }); return true; });
    findByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR)!.dispatchClick();
    expect(guards).toEqual([{ work: true, unsaved: false }]);
    expect(h.panel.hasInFlightWork()).toBe(true); expect(h.panel.hasUnsavedChanges()).toBe(false);
    expect(h.draft).toHaveBeenCalledTimes(1); expect(h.set).toHaveBeenCalledTimes(1);
    finishSave({ prefs: prefs({ 'chat.execution_case_offer': false }) }); await h.panel.whenSaveSettled();
    expect(h.panel.hasInFlightWork()).toBe(false); h.panel.dispose();
  });

  it('keeps another finished draft visible to the leave guard during a handoff', async () => {
    const a = learned(), b = learned({ case_id: 'case_two', request: ['another request'] });
    const h = setup(async () => ({ cases: [a, b] })); h.handoff.mockReturnValue(false); await h.panel.whenLoaded();
    const action = (id: string) => findAllByAttr(h.host, LEARNING_PANEL_DRAFT_ATTR).find(node => node.getAttribute(LEARNING_PANEL_DRAFT_ATTR) === id)!;
    for (const entry of [a, b]) { action(entry.case_id).dispatchClick(); action(entry.case_id).dispatchClick(); await h.panel.whenDraftSettled(); }
    expect(h.panel.hasUnsavedChanges()).toBe(true);
    const guards: Array<{ work: boolean; unsaved: boolean }> = [];
    h.handoff.mockImplementation(() => { guards.push({ work: h.panel.hasInFlightWork(), unsaved: h.panel.hasUnsavedChanges() }); return true; });
    action(a.case_id).dispatchClick(); expect(h.panel.hasUnsavedChanges()).toBe(true);
    action(b.case_id).dispatchClick(); expect(h.panel.hasUnsavedChanges()).toBe(false);
    expect(guards).toEqual([{ work: false, unsaved: true }, { work: false, unsaved: false }]);
    expect(h.draft).toHaveBeenCalledTimes(2); expect(h.handoff).toHaveBeenCalledTimes(4);
    expect(h.set).not.toHaveBeenCalled(); expect(h.forget).not.toHaveBeenCalled(); h.panel.dispose();
  });

  it.each(['success', 'failure'] as const)('ignores a disposed %s retry reply and detached Retry activations', async outcome => {
    let resolve!: (value: { cases: ExecutionCaseLearnedEntry[] }) => void, reject!: (error: Error) => void;
    const list = vi.fn<() => Promise<{ cases: ExecutionCaseLearnedEntry[] }>>()
      .mockRejectedValueOnce(new Error('History unavailable'))
      .mockImplementationOnce(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
    const h = setup(list); await h.panel.whenLoaded(); const retry = h.retry(); retry.dispatchClick(); const reading = h.panel.whenLoaded();
    h.panel.dispose(); retry.dispatchClick();
    if (outcome === 'success') resolve({ cases: [learned()] }); else reject(new Error('Late history failure'));
    await reading; expect(h.host.children).toHaveLength(0); expect(list).toHaveBeenCalledTimes(2);
    expect(h.host.hasAttribute(LEARNING_PANEL_HOST_ATTR)).toBe(false);
    for (const port of [h.set, h.forget, h.draft, h.handoff]) expect(port).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps a finished draft through failed history and recovery (case retained: %s)', async retainedCase => {
    const a = learned(), b = learned({ case_id: 'case_two', request: ['another request'] });
    let finish!: (value: { cases: ExecutionCaseLearnedEntry[] }) => void;
    const list = vi.fn<() => Promise<{ cases: ExecutionCaseLearnedEntry[] }>>()
      .mockResolvedValueOnce({ cases: [a, b] }).mockRejectedValueOnce(new Error('History unavailable'))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const h = setup(list); await h.panel.whenLoaded();
    const action = (attribute: string, caseId: string) => findAllByAttr(h.host, attribute).find(node => node.getAttribute(attribute) === caseId)!;
    action(LEARNING_PANEL_DRAFT_ATTR, a.case_id).dispatchClick(); action(LEARNING_PANEL_DRAFT_ATTR, a.case_id).dispatchClick(); await h.panel.whenDraftSettled();
    expect(h.panel.hasUnsavedChanges()).toBe(true); expect(h.draft).toHaveBeenCalledTimes(1);
    action(LEARNING_PANEL_FORGET_ATTR, b.case_id).dispatchClick(); action(LEARNING_PANEL_FORGET_ATTR, b.case_id).dispatchClick(); await h.panel.whenForgetSettled();
    expect(textOf(action(LEARNING_PANEL_DRAFT_ATTR, a.case_id))).toContain('Open finished draft');
    h.retry().dispatchClick(); expect(h.panel.hasUnsavedChanges()).toBe(true);
    finish({ cases: retainedCase ? [a] : [] }); await h.panel.whenLoaded();
    expect(textOf(h.host)).toContain(a.request[0]);
    const open = action(LEARNING_PANEL_DRAFT_ATTR, a.case_id); expect(textOf(open)).toContain('Open finished draft');
    expect(h.handoff).toHaveBeenCalledTimes(1); open.dispatchClick();
    expect(h.handoff).toHaveBeenCalledTimes(2); expect(h.handoff.mock.calls[1]![0]).toEqual(h.handoff.mock.calls[0]![0]);
    expect(h.draft).toHaveBeenCalledTimes(1); expect(h.forget).toHaveBeenCalledExactlyOnceWith({ case_id: b.case_id });
    expect(h.get).toHaveBeenCalledTimes(1); expect(h.set).not.toHaveBeenCalled(); expect(h.panel.hasUnsavedChanges()).toBe(false);
    h.panel.dispose();
  });
});

// D-335 slice W4 — the browser steps the owner kept from the "Worth remembering?" ask, listed beside
// the cases: their steps in the owner's words, Make a recipe, and a two-tap Forget.
describe('D-335 slice W4 — browser steps you kept', () => {
  const flow = (over: Partial<ExecutionBrowserFlowEntry> = {}): ExecutionBrowserFlowEntry => ({
    flow_id: 'f1', kept_at: Date.UTC(2026, 10, 5), sites: ['github.com'],
    steps: [
      { do: 'type', url: 'https://github.com/new', title: 'New repository',
        element: { role: 'text box', label: 'Repository name', selector: '#name' }, value: 'recued-notes', at: 1 },
      { do: 'type', url: 'https://github.com/new', title: 'New repository',
        element: { role: 'password field', label: 'Password' }, secret: true, at: 2 },
      { do: 'click', url: 'https://github.com/new', title: 'New repository',
        element: { role: 'button', label: 'Create repository', selector: '#create' }, at: 3 },
      { do: 'press', url: 'https://github.com/x/recued-notes', title: 'recued-notes',
        element: { role: 'search box', label: 'Search', selector: '#q' }, key: 'Enter', at: 4 },
    ],
    ...over,
  });
  const mountWithFlows = (opts: {
    flows?: ExecutionBrowserFlowEntry[];
    cases?: ExecutionCaseLearnedEntry[];
    recipe?: () => Promise<{ ok: boolean; recipe?: unknown; issues: string[]; reason?: string }>;
    handoff?: () => boolean | void;
    wired?: boolean;
  } = {}) => {
    const host = makeFakeElement('div');
    const doc = makeFakeDocument();
    let flows = opts.flows ?? [flow()];
    const runFlowForget = vi.fn(async (args: { flow_id: string }) => {
      flows = flows.filter((entry) => entry.flow_id !== args.flow_id);
      return { removed: true };
    });
    const runFlowRecipe = vi.fn(opts.recipe ?? (async () => ({ ok: true, recipe: { recipe_id: 'browser-flow-github-com-f1' },
      issues: ['Step 2 types into the password field “Password”: what was typed was not kept, so the recipe asks for it.'] })));
    const onFlowDraftReady = vi.fn(opts.handoff ?? (() => true));
    const panel = mountLearningPanel({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      runPrefsGet: async () => ({ prefs: prefs() }),
      runPrefsSet: async (args) => ({ prefs: prefs(args.patch) }),
      runCasesList: async () => ({ cases: opts.cases ?? [], browser_flows: flows }),
      runCaseForget: async () => ({ removed: true, cases_remaining: 0 }),
      ...(opts.wired === false ? {} : { runFlowForget, runFlowRecipe, onFlowDraftReady }),
    });
    return { host, panel, runFlowForget, runFlowRecipe, onFlowDraftReady };
  };

  it('lists each kept flow by its site, its steps in words, and where they moved to another page; never a secret', async () => {
    const h = mountWithFlows();
    await h.panel.whenLoaded();
    const listed = findByAttr(h.host, LEARNING_PANEL_FLOWS_ATTR)!;
    expect(textOf(listed)).toContain('Browser steps you kept');
    const item = findByAttr(listed, LEARNING_PANEL_FLOW_ATTR)!;
    expect(item.getAttribute(LEARNING_PANEL_FLOW_ATTR)).toBe('f1');
    const words = textOf(item);
    for (const line of ['On github.com', 'On “New repository” (github.com)', 'Typed “recued-notes” into the text box “Repository name”',
      'Typed into the password field “Password” (what was typed is not kept)', 'Clicked the button “Create repository”',
      'On “recued-notes” (github.com)', 'Pressed Enter in the search box “Search”']) {
      expect(words).toContain(line);
    }
    // With flows kept, "Nothing yet" would say nothing was kept.
    expect(findByAttr(h.host, LEARNING_PANEL_CASES_EMPTY_ATTR)).toBeNull();
  });

  it('Make a recipe hands the recipe and what to look at first to the Kitchen', async () => {
    const h = mountWithFlows();
    await h.panel.whenLoaded();
    findByAttr(h.host, LEARNING_PANEL_FLOW_RECIPE_ATTR)!.dispatchClick();
    await h.panel.whenForgetSettled();
    expect(h.runFlowRecipe).toHaveBeenCalledWith({ flow_id: 'f1' });
    expect(h.onFlowDraftReady).toHaveBeenCalledWith({ flow_id: 'f1', recipe: { recipe_id: 'browser-flow-github-com-f1' },
      notes: ['Step 2 types into the password field “Password”: what was typed was not kept, so the recipe asks for it.'] });
    expect(findByAttr(h.host, LEARNING_PANEL_FLOW_ERROR_ATTR)).toBeNull();
  });

  it('a recipe that could not be made, or not opened, says so beside its flow', async () => {
    const failed = mountWithFlows({ recipe: async () => ({ ok: false, reason: 'unknown_flow',
      issues: ['There is no such browser flow: it may have been forgotten.'] }) });
    await failed.panel.whenLoaded();
    findByAttr(failed.host, LEARNING_PANEL_FLOW_RECIPE_ATTR)!.dispatchClick();
    await failed.panel.whenForgetSettled();
    expect(textOf(findByAttr(failed.host, LEARNING_PANEL_FLOW_ERROR_ATTR)!))
      .toBe('Recued could not make a recipe of it: There is no such browser flow: it may have been forgotten.');
    expect(failed.onFlowDraftReady).not.toHaveBeenCalled();
    const unopened = mountWithFlows({ handoff: () => false });
    await unopened.panel.whenLoaded();
    findByAttr(unopened.host, LEARNING_PANEL_FLOW_RECIPE_ATTR)!.dispatchClick();
    await unopened.panel.whenForgetSettled();
    expect(textOf(findByAttr(unopened.host, LEARNING_PANEL_FLOW_ERROR_ATTR)!)).toContain('could not open it in Kitchen');
  });

  it('Forget takes two taps, then the list is read again', async () => {
    const h = mountWithFlows();
    await h.panel.whenLoaded();
    findByAttr(h.host, LEARNING_PANEL_FLOW_FORGET_ATTR)!.dispatchClick();
    expect(h.runFlowForget).not.toHaveBeenCalled();
    expect(textOf(findByAttr(h.host, LEARNING_PANEL_FLOW_FORGET_ATTR)!)).toBe('Tap again to forget');
    findByAttr(h.host, LEARNING_PANEL_FLOW_FORGET_ATTR)!.dispatchClick();
    await h.panel.whenForgetSettled();
    expect(h.runFlowForget).toHaveBeenCalledWith({ flow_id: 'f1' });
    expect(findByAttr(h.host, LEARNING_PANEL_FLOWS_ATTR)).toBeNull();
  });

  it('a host that wires no flow controls lists no flows; every class they use has a rule', async () => {
    const unwired = mountWithFlows({ wired: false });
    await unwired.panel.whenLoaded();
    expect(findByAttr(unwired.host, LEARNING_PANEL_FLOWS_ATTR)).toBeNull();
    const h = mountWithFlows();
    await h.panel.whenLoaded();
    const classes = new Set<string>();
    const walk = (n: FakeElement): void => {
      for (const cls of (n.className ?? '').split(/\s+/u)) if (cls.startsWith('learning-')) classes.add(cls);
      for (const c of n.children) walk(c);
    };
    walk(h.host);
    expect(classes.has('learning-flow-steps')).toBe(true);
    expect([...classes].filter((cls) => !LEARNING_PANEL_STYLES.includes(`.${cls}`))).toEqual([]);
  });
});
