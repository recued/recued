/** D-410 slice 4b — the Chats filters by AI automation and by what was handed over to you (`chat/history-filters.ts`):
 *  offered once a list says the server keeps them, saved to such a server only, and read back from the owner's prefs.
 *  The fake `<select>` holds a value only when one of its options has it, as a browser's does, so a picked automation
 *  missing from the options shows here as nothing picked. */
import type { InstancePrefs } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { HISTORY_FILTER_ATTR, createHistoryFilters } from '../history-filters.js';

interface FakeEl {
  tagName: string; attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null;
  hidden: boolean; className: string; type: string; checked: boolean; disabled: boolean; isConnected: boolean;
  value: string; textContent: string; readonly firstChild: FakeEl | null;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  appendChild(child: FakeEl): FakeEl; removeChild(child: FakeEl): FakeEl;
  addEventListener(type: string, listener: () => void): void; fire(type: string): void; focus(): void;
}

const fakeDocument = () => {
  const doc = { activeElement: null as FakeEl | null, createElement: (tag: string): FakeEl => element(tag) };
  const element = (tag: string): FakeEl => {
    let own = '';
    let value = '';
    let picked: FakeEl | null = null;
    const listeners = new Map<string, Array<() => void>>();
    const el: FakeEl = {
      tagName: tag.toUpperCase(), attrs: new Map(), children: [], parent: null,
      hidden: false, className: '', type: '', checked: false, disabled: false, isConnected: true,
      get firstChild() { return el.children[0] ?? null; },
      get textContent() { return own + el.children.map(child => child.textContent).join(''); },
      set textContent(text: string) { own = text; el.children = []; },
      get value() {
        if (tag !== 'select') return value;
        return (picked ?? el.children[0] ?? null)?.value ?? '';
      },
      set value(next: string) {
        if (tag !== 'select') { value = next; return; }
        picked = el.children.find(option => option.value === next) ?? null;
        if (picked === null) value = '';
      },
      setAttribute: (name, text) => { el.attrs.set(name, text); },
      getAttribute: name => el.attrs.get(name) ?? null,
      appendChild: (child) => { el.children.push(child); child.parent = el; return child; },
      removeChild: (child) => {
        el.children.splice(el.children.indexOf(child), 1); child.parent = null;
        if (picked === child) picked = null;
        return child;
      },
      addEventListener: (type, listener) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
      fire: (type) => { for (const listener of listeners.get(type) ?? []) listener(); },
      focus: () => { doc.activeElement = el; },
    };
    return el;
  };
  return doc;
};

const all = (node: FakeEl): FakeEl[] => [node, ...node.children.flatMap(all)];
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

const rig = (stored: Partial<InstancePrefs> = {}) => {
  const doc = fakeDocument();
  let prefs: Partial<InstancePrefs> = { ...stored };
  // The server keeps what it knows: one that keeps the case filters echoes them, an older one drops them.
  let keepsCaseFilters = true;
  const save = vi.fn(async (patch: Partial<InstancePrefs>) => {
    const kept = Object.fromEntries(Object.entries(patch).filter(([key]) => keepsCaseFilters
      || (key !== 'ui.chat.history.automation' && key !== 'ui.chat.history.handed_over')));
    prefs = { ...prefs, ...kept };
    // Over the wire: every value comes back a new copy, as a list does from the server.
    return { prefs: JSON.parse(JSON.stringify(prefs)) as InstancePrefs };
  });
  const changed = vi.fn();
  const filters = createHistoryFilters({ document: doc as unknown as Document, save, changed });
  const host = doc.createElement('div');
  filters.adopt(stored);
  filters.mount(host as unknown as HTMLElement);
  const control = (name: string): FakeEl => all(host).find(item => item.getAttribute(HISTORY_FILTER_ATTR) === name)!;
  const options = (): string[][] => control('automation').children.map(option => [option.value, option.textContent]);
  return { doc, host, filters, save, changed, control, options, older: () => { keepsCaseFilters = false; } };
};

describe('D-410 slice 4b — the Chats filters by AI automation and by what was handed over to you', () => {
  it('offers nothing until a list says this server keeps them, then names each automation with cases', () => {
    const h = rig();
    expect([h.control('automation').parent!.hidden, h.control('handed-over').parent!.hidden]).toEqual([true, true]);
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [
      { automation_id: 'dsh_desk', name: 'Front desk' }, { automation_id: 'dsh_sales' },
    ] });
    expect([h.control('automation').parent!.hidden, h.control('handed-over').parent!.hidden]).toEqual([false, false]);
    expect(h.options()).toEqual([
      ['all', 'All chats'], ['any', 'Every automation\'s cases'], ['dsh_desk', 'Front desk'],
      ['dsh_sales', 'An AI automation with no name'],
    ]);
    expect(h.control('automation').value).toBe('all');
    // Said once: the same answer again changes nothing.
    const calls = h.changed.mock.calls.length;
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [
      { automation_id: 'dsh_desk', name: 'Front desk' }, { automation_id: 'dsh_sales' },
    ] });
    expect(h.changed.mock.calls.length).toBe(calls);
  });

  it('picking an automation and "Handed over to you" filters by both, says so, and saves both, read back by value', async () => {
    const h = rig();
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [{ automation_id: 'dsh_desk', name: 'Front desk' }] });
    h.control('automation').value = 'dsh_desk';
    h.control('automation').fire('change');
    h.control('handed-over').checked = true;
    h.control('handed-over').fire('change');
    expect(h.filters.filters()).toMatchObject({ automation: 'dsh_desk', handed_over: true });
    expect(h.filters.summary()).toBe('Cases of Front desk · Handed over to you');
    await settle();
    expect(h.save).toHaveBeenLastCalledWith(expect.objectContaining({
      'ui.chat.history.automation': ['dsh_desk'], 'ui.chat.history.handed_over': true,
    }));
    // The list comes back as a new array, and is still what was sent: saved, not lost.
    expect(h.filters.summary()).not.toContain('Not saved');
    expect(all(h.host).find(item => item.className === 'chat-history-filter-note')!.textContent).toBe('Chat filters saved.');
    // Every automation's cases.
    h.control('automation').value = 'any';
    h.control('automation').fire('change');
    expect(h.filters.summary()).toBe('AI automation cases · Handed over to you');
    // Cleared: every filter goes, and the next save says so.
    h.filters.clear();
    await settle();
    expect(h.filters.filters()).not.toHaveProperty('automation');
    expect(h.save).toHaveBeenLastCalledWith(expect.objectContaining({
      'ui.chat.history.automation': [], 'ui.chat.history.handed_over': false,
    }));
  });

  it('a server that answers without them is offered none and sent none, so a save there is not read as lost', async () => {
    const h = rig();
    h.older();
    h.filters.offer({});
    expect(h.control('automation').parent!.hidden).toBe(true);
    h.control('attention').checked = true;
    h.control('attention').fire('change');
    await settle();
    expect(Object.keys(h.save.mock.calls.at(-1)![0])).not.toContain('ui.chat.history.automation');
    expect(h.filters.summary()).toBe('Needs attention');
    expect(h.filters.caseFiltersAvailable()).toBe(false);
  });

  it('a link to an automation\'s cases shows them alone, and saves it once a list says this server keeps it', async () => {
    const h = rig({ 'ui.chat.history.needs_attention': true, 'ui.chat.history.vendor': 'telegram' });
    h.filters.showCases('dsh_desk');
    expect(h.filters.filters()).toEqual({ source: 'all', vendor: 'all', needs_attention: false, automation: 'dsh_desk' });
    await settle();
    // Not known yet whether this server keeps it: the rest is saved, cleared, and the automation is not sent.
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]![0]).toMatchObject({ 'ui.chat.history.vendor': 'all', 'ui.chat.history.needs_attention': false });
    expect(Object.keys(h.save.mock.calls[0]![0])).not.toContain('ui.chat.history.automation');
    // Prefs read after it do not undo it.
    h.filters.adopt({ 'ui.chat.history.automation': ['dsh_other'], 'ui.chat.history.needs_attention': true });
    expect(h.filters.filters()).toMatchObject({ automation: 'dsh_desk', needs_attention: false });
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [{ automation_id: 'dsh_desk', name: 'Front desk' }] });
    await settle();
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(h.save).toHaveBeenLastCalledWith(expect.objectContaining({
      'ui.chat.history.automation': ['dsh_desk'], 'ui.chat.history.handed_over': false,
    }));
    expect(h.control('automation').value).toBe('dsh_desk');
    expect(h.filters.summary()).toBe('Cases of Front desk');
    // Said once: the next list's answer saves nothing more.
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [{ automation_id: 'dsh_desk', name: 'Front desk' }, { automation_id: 'dsh_b' }] });
    await settle();
    expect(h.save).toHaveBeenCalledTimes(2);
  });

  it('a link to an automation\'s cases on a server that does not keep them sends it nowhere, and says it is not shown', async () => {
    const h = rig();
    h.older();
    h.filters.showCases('dsh_desk');
    await settle();
    h.filters.offer({});
    await settle();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(Object.keys(h.save.mock.calls[0]![0])).not.toContain('ui.chat.history.automation');
    expect(h.filters.caseFiltersAvailable()).toBe(false);
    expect(h.filters.filters()).toMatchObject({ automation: 'dsh_desk' });
  });

  it('reads them back from the owner\'s prefs, and keeps an automation the list no longer names picked, and shown', () => {
    const h = rig({ 'ui.chat.history.automation': ['dsh_gone'], 'ui.chat.history.handed_over': true });
    expect(h.filters.filters()).toMatchObject({ automation: 'dsh_gone', handed_over: true });
    h.filters.offer({ ai_case_filters_available: true, ai_automations: [{ automation_id: 'dsh_desk', name: 'Front desk' }] });
    // It has no cases in Chats now, which is why the list does not name it: said so, not as a name it lacks.
    expect(h.options().at(-1)).toEqual(['dsh_gone', 'An AI automation with no cases now']);
    expect(h.control('automation').value).toBe('dsh_gone');
    expect(h.control('handed-over').checked).toBe(true);
    expect(h.filters.summary()).toBe('One AI automation\'s cases · Handed over to you');
  });
});
