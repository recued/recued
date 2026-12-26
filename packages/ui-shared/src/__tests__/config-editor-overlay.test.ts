import { RpcError } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  CONFIG_EDITOR_AI_MODEL_ATTR,
  CONFIG_EDITOR_AI_MODEL_NOTE_ATTR,
  CONFIG_EDITOR_AI_PLAYBOOK_ATTR,
  CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR,
  CONFIG_EDITOR_DISCOUNT_ATTR,
  CONFIG_EDITOR_DISCOUNT_NOTE_ATTR,
  CONFIG_EDITOR_LEAD_CRM_ATTR,
  CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR,
  CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR,
  CONFIG_EDITOR_LEAD_EMAILS_ATTR,
  CONFIG_EDITOR_LEAD_EMAILS_NOTE_ATTR,
  CONFIG_EDITOR_LEAD_EMAILS_QUESTION_ATTR,
  CONFIG_EDITOR_LEAD_NEED_ATTR,
  CONFIG_EDITOR_LEAD_NEEDS_ATTR,
  CONFIG_EDITOR_SALES_ATTR,
  wireConfigEditorOverlay,
} from '../config-editor-overlay.js';
import { RUN_MODAL_STYLES } from '../run-modal/styles.js';
import { renderVariableWidget, type WidgetType } from '../variable-widgets.js';

interface FakeElement {
  className: string;
  innerHTML: string;
  textContent: string;
  removed: boolean;
  children: FakeElement[];
  attrs: Map<string, string>;
  listeners: Map<string, Array<(event: Event) => void>>;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild(child: FakeElement): FakeElement;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

const makeElement = (): FakeElement => {
  const element: FakeElement = {
    className: '',
    innerHTML: '',
    textContent: '',
    removed: false,
    children: [],
    attrs: new Map(),
    listeners: new Map(),
    setAttribute(name, value) {
      element.attrs.set(name, value);
    },
    getAttribute(name) {
      return element.attrs.get(name) ?? null;
    },
    appendChild(child) {
      element.children.push(child);
      return child;
    },
    addEventListener(type, listener) {
      const listeners = element.listeners.get(type) ?? [];
      listeners.push(listener);
      element.listeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      const listeners = element.listeners.get(type);
      if (listeners === undefined) return;
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    remove() {
      element.removed = true;
    },
  };
  return element;
};

const makeDocument = () => {
  const body = makeElement();
  const head = makeElement();
  const documentListeners = new Map<string, Array<(event: Event) => void>>();
  return {
    body,
    styles: head.children,
    head: {
      querySelector: () => null,
      appendChild: (element: FakeElement) => head.appendChild(element),
    },
    activeElement: null,
    createElement: () => makeElement(),
    addEventListener(type: string, listener: (event: Event) => void) {
      const listeners = documentListeners.get(type) ?? [];
      listeners.push(listener);
      documentListeners.set(type, listeners);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      const listeners = documentListeners.get(type);
      if (listeners === undefined) return;
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
};

describe('config editor overlay', () => {
  it('injects usable targets for buttons and embedded variable controls', () => {
    const document = makeDocument();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Config',
      confirmLabel: 'Save',
      variables: {},
      currentOverlay: {},
      onConfirm: vi.fn(),
    });
    const styles = document.styles[0]?.textContent ?? '';
    expect(styles).toContain(
      '.config-editor-button {\n  box-sizing: border-box;\n  min-width: 36px;\n  min-height: 36px;',
    );
    expect(styles).toContain(
      'box-sizing: border-box; width: 100%; min-height: 36px; border:',
    );
    expect(styles).toContain(
      '.config-editor-panel .ref-picker-clear {\n  right: 0;\n  width: 36px;\n  height: 36px;',
    );
    expect(styles).toContain(
      '.config-editor-panel .var-file-refs-btn {\n  width: 36px;\n  height: 36px;',
    );
    expect(styles).toContain(
      '.config-editor-title {\n  min-width: 0;\n  margin: 0;\n  overflow-wrap: anywhere;',
    );
    expect(styles).toContain(
      '.config-editor-header .config-editor-button { flex: 0 0 auto; }',
    );
    handle.destroy();
  });

  // ⛔ WHY. Each form names the types of box it styles, and a date was not among them: 35 shipped settings showed a thin strip.
  it('draws a one-line box of every type like the others, here and in the run form', () => {
    const document = makeDocument();
    wireConfigEditorOverlay({
      document: document as unknown as Document, title: 'Config', confirmLabel: 'Save', variables: {}, currentOverlay: {}, onConfirm: vi.fn(),
    }).destroy();
    const every: Record<WidgetType, true> = {
      text: true, textarea: true, number: true, boolean: true, select: true, multi: true, secret: true, date: true, datetime: true, file_ref: true,
      file_ref_array: true, record_ref: true, mailbox: true, project: true, browser: true, mail_template: true, table: true,
    };
    const drawn = (Object.keys(every) as WidgetType[]).flatMap((type) =>
      [...renderVariableWidget({ key: 'x', label: 'X', type, value: undefined }).matchAll(/<input[^>]*?\stype="([\w-]+)"/gu)].map((box) => box[1]!));
    const oneLine = [...new Set(drawn)].filter((type) => !['checkbox', 'hidden'].includes(type)).sort();
    expect(oneLine).toEqual(['date', 'datetime-local', 'number', 'password', 'text']);
    for (const [form, styles] of [['config-editor-panel', document.styles[0]?.textContent ?? ''], ['run-modal-panel', RUN_MODAL_STYLES]] as const) {
      expect(oneLine.filter((type) => !styles.includes(`.${form} .var-row input[type="${type}"],`)), form).toEqual([]);
    }
  });

  it('leaves composing Escape to the active IME', () => {
    const document = makeDocument();
    const onClose = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Config',
      confirmLabel: 'Save',
      variables: {},
      currentOverlay: {},
      onConfirm: vi.fn(),
      onClose,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fireEscape = (isComposing: boolean) => {
      const stopPropagation = vi.fn();
      for (const listener of overlay.listeners.get('keydown') ?? []) {
        listener({
          key: 'Escape',
          isComposing,
          stopPropagation,
        } as unknown as Event);
      }
      return stopPropagation;
    };

    expect(fireEscape(true)).toHaveBeenCalledTimes(1);
    expect(overlay.removed).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    expect(fireEscape(false)).toHaveBeenCalledTimes(1);
    expect(overlay.removed).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('a list setting with choices (D-314)', () => {
  const WEEKDAYS = { label: 'Weekdays', type: 'array', options: ['@weekdays'], default: [1, 2, 3, 4, 5] };
  /** The weekday grid as the change listener reads it, with `ticked` checked. */
  const weekdayGrid = (ticked: string[]) => ({
    dataset: { varKey: 'weekdays', varType: 'multi', varList: 'numbers' },
    matches: (selector: string) => selector === '.var-multi-grid',
    closest: () => null,
    querySelectorAll: () => ['1', '2', '3', '4', '5', '6', '7'].map((option) => ({
      dataset: { varKey: 'weekdays', varType: 'multi', option },
      checked: ticked.includes(option),
    })),
  });

  it('⛔ Save does not save a required list with every box unticked', async () => {
    // Saved as an empty list, the recipe gets no days; dropped, the default
    // comes back ticked. Neither is what the owner did.
    const document = makeDocument();
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Config',
      confirmLabel: 'Save',
      variables: { weekdays: WEEKDAYS } as never,
      currentOverlay: {},
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fire = (type: string, event: unknown) => {
      for (const listener of overlay.listeners.get(type) ?? []) listener(event as Event);
    };
    const save = () => fire('click', {
      target: { closest: () => ({ getAttribute: () => 'confirm' }) },
    });

    fire('change', { target: weekdayGrid([]) });
    save();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(overlay.removed).toBe(false);

    fire('change', { target: weekdayGrid(['6', '7']) });
    save();
    expect(onConfirm).toHaveBeenCalledWith({ weekdays: [6, 7] }, {});
  });
});

describe('a number box left empty', () => {
  it('⛔ Save asks for a needed one, never saving it as 0; an optional one is saved as the recipe has it', () => {
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: makeDocument() as unknown as Document,
      title: 'Config',
      confirmLabel: 'Save',
      variables: {
        price: { label: 'Price', type: 'number', default: 85 },
        lead: { label: 'Lead time', type: 'number', optional: true, default: 120 },
      },
      currentOverlay: { price: 90, lead: 60 },
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fire = (type: string, event: unknown) => {
      for (const listener of overlay.listeners.get(type) ?? []) listener(event as Event);
    };
    const type = (varKey: string, value: string) => fire('input', { target: { dataset: { varKey, varType: 'number' }, value } });
    const save = () => fire('click', { target: { closest: () => ({ getAttribute: () => 'confirm' }) } });

    type('price', '');
    type('lead', '');
    save();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(overlay.removed).toBe(false);

    type('price', '95');
    save();
    expect(onConfirm).toHaveBeenCalledWith({ price: 95, lead: 120 }, {});
  });
});

/** D-410 slice 4a — "Where its AI runs" on the switch-on form of a recipe that declares an AI automation (ruling 14):
 *  nothing chosen for the owner, and the note under it saying where the chosen one sends customers' emails. */
describe('config editor overlay — where its AI runs', () => {
  const AI_MODEL = {
    choices: [
      { value: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
      { value: 'free_pool', label: 'Free pool', goesTo: "Customers' emails go to whichever free provider in your pool answers." },
    ],
    note: 'Recued hides their email addresses.',
    empty: 'No model is set up.',
  };

  /** The overlay with a list and a note it can find, as a real DOM gives it. */
  const open = (aiModel: typeof AI_MODEL) => {
    // A real select carries a dataset, which the form's own change listener reads first.
    const select = { value: '', dataset: {}, hasAttribute: (name: string) => name === CONFIG_EDITOR_AI_MODEL_ATTR };
    const note = { textContent: aiModel.note };
    const base = makeDocument();
    const document = {
      ...base,
      createElement: () => Object.assign(makeElement(), {
        querySelector: (selector: string) => selector.includes(CONFIG_EDITOR_AI_MODEL_NOTE_ATTR) ? note
          : selector.includes(CONFIG_EDITOR_AI_MODEL_ATTR) ? select : null,
      }),
    };
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Switch on',
      confirmLabel: 'Switch on',
      variables: {},
      currentOverlay: {},
      aiModel,
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fire = (type: string, event: unknown) => {
      for (const listener of overlay.listeners.get(type) ?? []) listener(event as Event);
    };
    const save = () => fire('click', { target: { closest: () => ({ getAttribute: () => 'confirm' }) } });
    return { overlay, select, note, onConfirm, fire, save, handle };
  };

  it('asks with nothing chosen, and switches on only once a model is chosen', () => {
    const t = open(AI_MODEL);
    expect(t.overlay.innerHTML).toContain('Where its AI runs');
    expect(t.overlay.innerHTML).toContain('<option value="" selected>Choose…</option>');
    expect(t.overlay.innerHTML).toContain('<option value="free_pool">Free pool</option>');
    t.save();
    expect(t.onConfirm).not.toHaveBeenCalled();
    expect(t.overlay.removed).toBe(false);
    t.select.value = 'free_pool';
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { ai_model: 'free_pool' });
  });

  it('the note follows the choice: where it sends customers\' emails, then what is hidden', () => {
    const t = open(AI_MODEL);
    t.select.value = 'slot_1';
    t.fire('change', { target: t.select });
    expect(t.note.textContent).toBe("Customers' emails go to anthropic, on your own key. Recued hides their email addresses.");
    t.select.value = '';
    t.fire('change', { target: t.select });
    expect(t.note.textContent).toBe('Recued hides their email addresses.');
    t.handle.destroy();
  });

  it('with no model set up it only says so, and asks nothing', () => {
    const t = open({ ...AI_MODEL, choices: [] });
    expect(t.overlay.innerHTML).toContain('No model is set up.');
    expect(t.overlay.innerHTML).not.toContain('Where its AI runs');
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, {});
  });
});

describe('config editor overlay — what it answers (D-410 part 5a)', () => {
  const AI_PLAYBOOK = {
    picks: [
      { value: 'support', label: 'Support', does: 'Each case is support.' },
      { value: 'sales', label: 'Sales', does: 'Each case is sales.' },
      { value: 'per_case', label: 'Both: its AI picks for each email', does: 'Its AI decides for each email.' },
    ],
    start: 'support',
    leadPicks: ['sales', 'per_case'],
    leadNeeds: [
      { value: 'need', label: 'What they want', ticked: true },
      { value: 'scope', label: 'How many or how much', ticked: true },
      { value: 'timeframe', label: 'When they want it', ticked: false },
      { value: 'budget', label: 'Their budget', ticked: false },
    ],
    leadNote: 'Read from email that passed its sender check.',
  };

  /** The overlay with the pick, its note, the group and its boxes, as a real DOM gives them; `dom: false`, a host with
   *  none to read. */
  const open = (aiPlaybook = AI_PLAYBOOK, dom = true) => {
    const select = { value: aiPlaybook.start, dataset: {}, hasAttribute: (name: string) => name === CONFIG_EDITOR_AI_PLAYBOOK_ATTR };
    const note = { textContent: '' };
    const group = { hidden: true };
    const boxes = aiPlaybook.leadNeeds.map((need) => ({
      checked: need.ticked, disabled: false, dataset: {},
      hasAttribute: (name: string) => name === CONFIG_EDITOR_LEAD_NEED_ATTR,
      getAttribute: (name: string) => (name === CONFIG_EDITOR_LEAD_NEED_ATTR ? need.value : null),
    }));
    const base = makeDocument();
    const document = {
      ...base,
      createElement: () => Object.assign(makeElement(), dom ? {
        // The note's attribute holds the pick's, and the group's a box's: each is asked for first.
        querySelector: (selector: string) => selector.includes(CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR) ? note
          : selector.includes(CONFIG_EDITOR_AI_PLAYBOOK_ATTR) ? select
            : selector.includes(CONFIG_EDITOR_LEAD_NEEDS_ATTR) ? group : null,
        querySelectorAll: (selector: string) => (selector.includes(CONFIG_EDITOR_LEAD_NEED_ATTR) ? boxes : []),
      } : {}),
    };
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Switch on',
      confirmLabel: 'Switch on',
      variables: {},
      currentOverlay: {},
      aiPlaybook,
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fire = (type: string, event: unknown) => {
      for (const listener of overlay.listeners.get(type) ?? []) listener(event as Event);
    };
    const save = () => fire('click', { target: { closest: () => ({ getAttribute: () => 'confirm' }) } });
    const pick = (value: string) => {
      select.value = value;
      fire('change', { target: select });
    };
    const tick = (index: number, checked: boolean) => {
      boxes[index]!.checked = checked;
      fire('change', { target: boxes[index] });
    };
    return { overlay, select, note, group, boxes, onConfirm, save, pick, tick, handle };
  };

  it('asks it on Support, saying what Support does, with what a lead needs there but hidden', () => {
    const t = open();
    expect(t.overlay.innerHTML).toContain('What it answers');
    expect(t.overlay.innerHTML).toContain('<option value="support" selected>Support</option>');
    expect(t.overlay.innerHTML).toContain('<option value="per_case">Both: its AI picks for each email</option>');
    expect(t.overlay.innerHTML).toContain(`<p class="config-editor-ai-model-note" ${CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR}>Each case is support.</p>`);
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_NEEDS_ATTR} hidden>`);
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_NEED_ATTR}="need" checked>`);
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_NEED_ATTR}="timeframe">`);
    expect(t.overlay.innerHTML).toContain('Read from email that passed its sender check.');
    t.save();
    // Support: no lead, so what a lead needs is not sent.
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'support' });
  });

  it('a pick that lets a case be sales shows what a lead needs; the note follows the pick', () => {
    const t = open();
    t.pick('sales');
    expect(t.note.textContent).toBe('Each case is sales.');
    expect(t.group.hidden).toBe(false);
    t.pick('per_case');
    expect(t.note.textContent).toBe('Its AI decides for each email.');
    expect(t.group.hidden).toBe(false);
    t.save();
    expect(t.onConfirm).toHaveBeenLastCalledWith({}, { playbook: 'per_case', lead_needs: ['need', 'scope'] });
    t.handle.destroy();
    const back = open();
    back.pick('sales');
    back.pick('support');
    expect(back.group.hidden).toBe(true);
    back.save();
    expect(back.onConfirm).toHaveBeenLastCalledWith({}, { playbook: 'support' });
  });

  it('the last box ticked stays ticked, and frees once another is', () => {
    const t = open();
    t.pick('sales');
    t.tick(1, false);
    expect(t.boxes.map((box) => box.disabled)).toEqual([true, false, false, false]);
    t.tick(3, true);
    expect(t.boxes.map((box) => box.disabled)).toEqual([false, false, false, false]);
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'budget'] });
  });

  it('a form that starts with one box ticked draws it held', () => {
    const one = { ...AI_PLAYBOOK, leadNeeds: AI_PLAYBOOK.leadNeeds.map((need) => ({ ...need, ticked: need.value === 'need' })) };
    expect(open(one).overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_NEED_ATTR}="need" checked disabled>`);
    expect(open().overlay.innerHTML).not.toContain('disabled>');
  });

  it('no box ticked is not saved', () => {
    const t = open();
    t.pick('sales');
    for (const box of t.boxes) box.checked = false;
    t.save();
    expect(t.onConfirm).not.toHaveBeenCalled();
    expect(t.overlay.removed).toBe(false);
  });

  it('a form that starts on a pick that lets a case be sales draws it chosen, what a lead needs shown', () => {
    const t = open({ ...AI_PLAYBOOK, start: 'sales' });
    expect(t.overlay.innerHTML).toContain('<option value="sales" selected>Sales</option>');
    expect(t.overlay.innerHTML).toContain('<option value="support">Support</option>');
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR}>Each case is sales.</p>`);
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_NEEDS_ATTR}>`);
    expect(t.overlay.innerHTML).not.toContain(`${CONFIG_EDITOR_LEAD_NEEDS_ATTR} hidden>`);
  });

  it('a host with no DOM to read keeps what the form started on', () => {
    const t = open({ ...AI_PLAYBOOK, start: 'sales' }, false);
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
    const support = open(AI_PLAYBOOK, false);
    support.save();
    expect(support.onConfirm).toHaveBeenCalledWith({}, { playbook: 'support' });
  });

  it('not asked, the form says nothing of it and sends none', () => {
    const base = makeDocument();
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: base as unknown as Document, title: 'Switch on', confirmLabel: 'Switch on', variables: {}, currentOverlay: {},
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    expect(overlay.innerHTML).not.toContain('What it answers');
    for (const listener of overlay.listeners.get('click') ?? []) {
      listener({ target: { closest: () => ({ getAttribute: () => 'confirm' }) } } as unknown as Event);
    }
    expect(onConfirm).toHaveBeenCalledWith({}, {});
  });
});

describe('config editor overlay — where its leads go, and the largest discount it offers (D-410 part 5b)', () => {
  const EMAILS = (vendor: string, record: string) => ({
    question: `Does ${vendor} email new ${record}s?`,
    note: `With a yes, each lead's ask says ${vendor} will email them.`,
    missing: `Say whether ${vendor} emails new ${record}s.`,
  });
  const LEAD_CRM = [
    { value: '', label: 'A task in Recued', note: 'Create the lead makes a task in Recued.' },
    { value: 'zoho', label: 'A lead in Zoho CRM', note: 'Create the lead makes a lead in Zoho CRM.', emails: EMAILS('Zoho CRM', 'lead') },
    { value: 'pipedrive', label: 'A contact in Pipedrive', note: 'Create the lead makes a contact in Pipedrive.',
      emails: EMAILS('Pipedrive', 'contact') },
  ];
  const DISCOUNT = {
    read: (typed: string) => {
      const text = typed.trim();
      if (text === '') return { limit: undefined };
      const limit = Number(text);
      return /^\d+$/.test(text) && limit > 0 && limit < 100 ? { limit } : null;
    },
    note: (limit: number | undefined) => (limit === undefined ? 'None: a discount asked for is handed to you.' : `Up to ${limit}% off.`),
    invalid: 'A discount limit is above 0 and below 100.',
  };
  const AI_PLAYBOOK = {
    picks: [
      { value: 'support', label: 'Support', does: 'Each case is support.' },
      { value: 'sales', label: 'Sales', does: 'Each case is sales.' },
      { value: 'per_case', label: 'Both: its AI picks for each email', does: 'Its AI decides for each email.' },
    ],
    start: 'support',
    leadPicks: ['sales', 'per_case'],
    leadNeeds: [
      { value: 'need', label: 'What they want', ticked: true },
      { value: 'scope', label: 'How many or how much', ticked: true },
    ],
    leadNote: 'Read from email that passed its sender check.',
    leadCrm: LEAD_CRM,
    discount: DISCOUNT,
  };

  /** The overlay with each control a real DOM gives it, found by its own attribute; `dom: false`, a host with none. */
  const open = (aiPlaybook: typeof AI_PLAYBOOK = AI_PLAYBOOK, dom = true) => {
    const control = (attr: string, value: string) => ({
      value, attrs: new Map<string, string>(), dataset: {},
      hasAttribute: (name: string) => name === attr,
      setAttribute(name: string, next: string) { this.attrs.set(name, next); },
      removeAttribute(name: string) { this.attrs.delete(name); },
    });
    const pick = control(CONFIG_EDITOR_AI_PLAYBOOK_ATTR, aiPlaybook.start);
    const place = control(CONFIG_EDITOR_LEAD_CRM_ATTR, '');
    const discount = control(CONFIG_EDITOR_DISCOUNT_ATTR, '');
    const sales = { hidden: true };
    const question = { hidden: true };
    const text = () => ({ textContent: '' });
    const legend = text();
    const placeNote = text();
    const emailsNote = text();
    const discountNote = text();
    const error = { hidden: true, textContent: '' };
    const answers = (['yes', 'no'] as const).map((value) => ({ ...control(CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR, value), checked: false }));
    const boxes = aiPlaybook.leadNeeds.map((need) => ({
      checked: need.ticked, disabled: false, dataset: {},
      hasAttribute: (name: string) => name === CONFIG_EDITOR_LEAD_NEED_ATTR,
      getAttribute: (name: string) => (name === CONFIG_EDITOR_LEAD_NEED_ATTR ? need.value : null),
    }));
    const byAttr = new Map<string, unknown>([
      [CONFIG_EDITOR_AI_PLAYBOOK_ATTR, pick], [CONFIG_EDITOR_AI_PLAYBOOK_NOTE_ATTR, text()],
      [CONFIG_EDITOR_LEAD_NEEDS_ATTR, { hidden: true }], [CONFIG_EDITOR_SALES_ATTR, sales],
      [CONFIG_EDITOR_LEAD_CRM_ATTR, place], [CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR, placeNote],
      [CONFIG_EDITOR_LEAD_EMAILS_ATTR, question], [CONFIG_EDITOR_LEAD_EMAILS_QUESTION_ATTR, legend],
      [CONFIG_EDITOR_LEAD_EMAILS_NOTE_ATTR, emailsNote],
      [CONFIG_EDITOR_DISCOUNT_ATTR, discount], [CONFIG_EDITOR_DISCOUNT_NOTE_ATTR, discountNote],
    ]);
    const base = makeDocument();
    const document = {
      ...base,
      createElement: () => Object.assign(makeElement(), dom ? {
        querySelector: (selector: string) => (selector === '.config-editor-error' ? error
          : byAttr.get(selector.slice(1, -1)) ?? null),
        querySelectorAll: (selector: string) => (selector === `[${CONFIG_EDITOR_LEAD_NEED_ATTR}]` ? boxes
          : selector === `[${CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR}]` ? answers : []),
      } : {}),
    };
    const onConfirm = vi.fn();
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Switch on',
      confirmLabel: 'Switch on',
      variables: {},
      currentOverlay: {},
      aiPlaybook,
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    const fire = (target: unknown) => {
      for (const listener of overlay.listeners.get('change') ?? []) listener({ target } as unknown as Event);
    };
    return {
      overlay, sales, question, legend, placeNote, emailsNote, discount, discountNote, answers, error, onConfirm,
      pick: (value: string) => { pick.value = value; fire(pick); },
      place: (value: string) => { place.value = value; fire(place); },
      answer: (value: 'yes' | 'no') => {
        for (const radio of answers) radio.checked = radio.value === value;
        fire(answers.find((radio) => radio.value === value));
      },
      type: (value: string) => { discount.value = value; fire(discount); },
      save: () => {
        for (const listener of overlay.listeners.get('click') ?? []) {
          listener({ target: { closest: () => ({ getAttribute: () => 'confirm' }) } } as unknown as Event);
        }
      },
    };
  };

  it('draws them with what a lead needs, hidden under Support: a task in Recued to start with, no discount', () => {
    const t = open();
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_SALES_ATTR} hidden>`);
    expect(t.overlay.innerHTML).toContain('Where its leads go');
    expect(t.overlay.innerHTML).toContain('<option value="" selected>A task in Recued</option>');
    expect(t.overlay.innerHTML).toContain('<option value="zoho">A lead in Zoho CRM</option>');
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_CRM_NOTE_ATTR}>Create the lead makes a task in Recued.</p>`);
    // A task asks nothing more: the CRM's question is drawn hidden, unanswered.
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_LEAD_EMAILS_ATTR} hidden>`);
    expect(t.overlay.innerHTML.match(/<input type="radio"[^>]*>/g)).toEqual([
      `<input type="radio" name="config-editor-lead-emails" ${CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR} value="yes">`,
      `<input type="radio" name="config-editor-lead-emails" ${CONFIG_EDITOR_LEAD_EMAILS_ANSWER_ATTR} value="no">`,
    ]);
    expect(t.overlay.innerHTML).toContain('Largest discount it offers');
    expect(t.overlay.innerHTML).toContain('placeholder="None"');
    expect(t.overlay.innerHTML).toContain(`${CONFIG_EDITOR_DISCOUNT_NOTE_ATTR}>None: a discount asked for is handed to you.</p>`);
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'support' });
  });

  it('a pick that lets a case be sales shows them, and sends neither while they stay where they started', () => {
    const t = open();
    t.pick('sales');
    expect(t.sales.hidden).toBe(false);
    t.save();
    expect(t.onConfirm).toHaveBeenLastCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
    t.pick('support');
    expect(t.sales.hidden).toBe(true);
    t.pick('per_case');
    expect(t.sales.hidden).toBe(false);
    const started = open({ ...AI_PLAYBOOK, start: 'sales' });
    expect(started.overlay.innerHTML).toContain(`${CONFIG_EDITOR_SALES_ATTR}>`);
    expect(started.overlay.innerHTML).not.toContain(`${CONFIG_EDITOR_SALES_ATTR} hidden>`);
  });

  it('a CRM picked asks its question, unanswered, and the form is not done until it is answered', () => {
    const t = open();
    t.pick('sales');
    t.place('zoho');
    expect(t.placeNote.textContent).toBe('Create the lead makes a lead in Zoho CRM.');
    expect(t.question.hidden).toBe(false);
    expect(t.legend.textContent).toBe('Does Zoho CRM email new leads?');
    expect(t.emailsNote.textContent).toBe("With a yes, each lead's ask says Zoho CRM will email them.");
    t.save();
    expect(t.onConfirm).not.toHaveBeenCalled();
    expect(t.overlay.removed).toBe(false);
    expect(t.error.textContent).toBe('Say whether Zoho CRM emails new leads.');
    t.answer('no');
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, {
      playbook: 'sales', lead_needs: ['need', 'scope'], lead_crm: { create: 'zoho', emails_new_leads: false },
    });
  });

  it('another CRM picked asks again, since an answer is about one CRM; a task in Recued asks nothing', () => {
    const t = open();
    t.pick('per_case');
    t.place('zoho');
    t.answer('yes');
    t.place('pipedrive');
    expect(t.answers.map((radio) => radio.checked)).toEqual([false, false]);
    expect(t.legend.textContent).toBe('Does Pipedrive email new contacts?');
    t.save();
    expect(t.onConfirm).not.toHaveBeenCalled();
    expect(t.error.textContent).toBe('Say whether Pipedrive emails new contacts.');
    t.answer('yes');
    t.save();
    expect(t.onConfirm).toHaveBeenLastCalledWith({}, {
      playbook: 'per_case', lead_needs: ['need', 'scope'], lead_crm: { create: 'pipedrive', emails_new_leads: true },
    });
    const back = open();
    back.pick('sales');
    back.place('zoho');
    back.place('');
    expect(back.question.hidden).toBe(true);
    expect(back.placeNote.textContent).toBe('Create the lead makes a task in Recued.');
    back.save();
    expect(back.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
  });

  it('the discount: its note says what the limit given does; one that is not a limit says what one is, and is not saved', () => {
    const t = open();
    t.pick('sales');
    t.type('10');
    expect(t.discountNote.textContent).toBe('Up to 10% off.');
    expect(t.discount.attrs.has('aria-invalid')).toBe(false);
    t.save();
    expect(t.onConfirm).toHaveBeenLastCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'], discount_limit: 10 });
    const wrong = open();
    wrong.pick('sales');
    wrong.type('100');
    expect(wrong.discountNote.textContent).toBe('A discount limit is above 0 and below 100.');
    expect(wrong.discount.attrs.get('aria-invalid')).toBe('true');
    wrong.save();
    expect(wrong.onConfirm).not.toHaveBeenCalled();
    expect(wrong.error.textContent).toBe('A discount limit is above 0 and below 100.');
    wrong.type('');
    expect(wrong.discountNote.textContent).toBe('None: a discount asked for is handed to you.');
    expect(wrong.discount.attrs.has('aria-invalid')).toBe(false);
    wrong.save();
    expect(wrong.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
  });

  it('a problem the owner puts right goes at once; one they have not stays', () => {
    const t = open();
    t.pick('sales');
    t.place('zoho');
    t.type('100');
    t.save();
    expect(t.error).toEqual({ hidden: false, textContent: 'Say whether Zoho CRM emails new leads.' });
    t.answer('no');
    expect(t.error).toEqual({ hidden: true, textContent: '' });
    t.save();
    expect(t.error).toEqual({ hidden: false, textContent: 'A discount limit is above 0 and below 100.' });
    // An answer, or another limit that is not one, leaves the limit's problem.
    t.answer('yes');
    t.type('0');
    expect(t.error).toEqual({ hidden: false, textContent: 'A discount limit is above 0 and below 100.' });
    t.type('15');
    expect(t.error).toEqual({ hidden: true, textContent: '' });
    // Leaving the CRM puts its question right; a pick that makes no lead puts either right.
    t.place('pipedrive');
    t.save();
    expect(t.error.textContent).toBe('Say whether Pipedrive emails new contacts.');
    t.place('');
    expect(t.error).toEqual({ hidden: true, textContent: '' });
    t.place('zoho');
    t.type('100');
    t.save();
    expect(t.error.textContent).toBe('Say whether Zoho CRM emails new leads.');
    t.pick('per_case');
    expect(t.error.hidden).toBe(false);
    t.pick('support');
    expect(t.error).toEqual({ hidden: true, textContent: '' });
    expect(t.onConfirm).not.toHaveBeenCalled();
    // A problem not about them is not theirs to clear.
    const other = open();
    other.error.hidden = false;
    other.error.textContent = 'Give it a name to tell it apart.';
    other.pick('sales');
    other.place('zoho');
    other.answer('yes');
    other.type('10');
    other.pick('support');
    expect(other.error).toEqual({ hidden: false, textContent: 'Give it a name to tell it apart.' });
  });

  it('⛔ under Support, a CRM and a limit left in the form are not sent: a support case makes no lead', () => {
    const t = open();
    t.pick('sales');
    t.place('zoho');
    t.answer('yes');
    t.type('100');
    t.pick('support');
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'support' });
  });

  it('a host with no DOM to read keeps where they started; a form not given them draws neither', () => {
    const t = open({ ...AI_PLAYBOOK, start: 'sales' }, false);
    t.save();
    expect(t.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
    const { leadCrm: _crm, discount: _discount, ...without } = AI_PLAYBOOK;
    const before = open(without as typeof AI_PLAYBOOK);
    expect(before.overlay.innerHTML).not.toContain(CONFIG_EDITOR_SALES_ATTR);
    expect(before.overlay.innerHTML).not.toContain('Where its leads go');
    before.pick('sales');
    before.save();
    expect(before.onConfirm).toHaveBeenCalledWith({}, { playbook: 'sales', lead_needs: ['need', 'scope'] });
  });
});

/** D-410 ruling 17 — a save the owner cancelled in the warning before it (a change that would let an AI automation's
 *  records start their recipes, `apps/webclient/src/automation/record-starts-warning.ts`) ends as the caller's own abort:
 *  nothing failed and nothing was saved, so the form stays open as it was, saying nothing. Any other failure still says
 *  the form's words. */
describe('config editor overlay — a save the owner cancelled', () => {
  const open = async (failure: unknown) => {
    const error = { hidden: true, textContent: '', scrollIntoView: () => undefined };
    const base = makeDocument();
    const document = {
      ...base,
      createElement: () => Object.assign(makeElement(), {
        querySelector: (selector: string) => selector === '.config-editor-error' ? error : null,
      }),
    };
    const onConfirm = vi.fn(() => Promise.reject(failure));
    const handle = wireConfigEditorOverlay({
      document: document as unknown as Document,
      title: 'Switch on',
      confirmLabel: 'Switch on',
      variables: {},
      currentOverlay: {},
      confirmFailureCopy: 'Recued could not switch it on.',
      onConfirm,
    });
    const overlay = handle.element as unknown as FakeElement;
    for (const listener of overlay.listeners.get('click') ?? []) {
      listener({ target: { closest: () => ({ getAttribute: () => 'confirm' }) } } as unknown as Event);
    }
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    return { error, overlay, handle };
  };

  it('says nothing and stays open, as it was; another failure still says the form\'s words', async () => {
    const cancelled = await open(new RpcError('aborted', 'Nothing was changed.'));
    expect([cancelled.error.hidden, cancelled.error.textContent, cancelled.overlay.removed]).toEqual([true, '', false]);
    expect(cancelled.handle.hasInFlightWork()).toBe(false);
    const failed = await open(new RpcError('internal', 'Something broke.'));
    expect([failed.error.hidden, failed.error.textContent, failed.overlay.removed])
      .toEqual([false, 'Recued could not switch it on.', false]);
  });
});
