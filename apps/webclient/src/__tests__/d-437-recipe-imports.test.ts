/** D-437 §4.9 — the imports of a recipe on its page (`recipes/import-panel.ts`): what each says and offers, what its
 *  buttons send, and that a number that moves every second replaces no button. That the page mounts it is checked in a
 *  real browser. */
import { describe, expect, it, vi } from 'vitest';
import type { ImportAct, ImportView } from '@recued/contracts';

import {
  exampleLine, importCard, mountRecipeImports, RECIPE_IMPORT_ATTR, RECIPE_IMPORT_DO_ATTR, saveLabel,
} from '../recipes/import-panel.js';
import { WEBCLIENT_DEFAULT_SUBSCRIPTIONS } from '../realtime/subscriber.js';

const NOW = new Date(2026, 11, 29, 14, 0).getTime();
const view = (over: Partial<ImportView> = {}): ImportView => ({
  import_id: 'i1', recipe_id: 'copy-customers', recipe_name: 'Copy customers', from: 'HubSpot', into: 'Customer Desk', phase: 'reading',
  read: 4_200, done: 0, to_save: 0, saved: 0, updated: 0, same: 0, left: 0, refused: 0, problems: [], created_at: NOW - 60_000, updated_at: NOW,
  ...over,
});
const REVIEW: NonNullable<ImportView['review']> = {
  review_id: 'r1', new: 11_950, changed: 2, same: 45, refused: 3, can_take: true, warnings: [],
  examples: [{ id: '1', label: 'Ann Lee', state: 'new' }, { id: '2', label: 'Bo Ray', state: 'changed', changes: [{ field: 'phone_number', from: '123', to: '456' }] }],
};
const ready = (over: Partial<NonNullable<ImportView['review']>> = {}, rest: Partial<ImportView> = {}): ImportView => view({
  phase: 'review', read: 12_000, refused: 3, review: { ...REVIEW, ...over },
  problems: [{ id: '9', label: 'Cy Poe', state: 'refused', reason: 'It has no name.' }], ...rest,
});

describe('what an import says and offers', () => {
  const says = (over: Partial<ImportView>) => {
    const { title, lines, bar, does } = importCard(view(over), NOW);
    return { said: [title, ...lines].join(' | '), bar, does };
  };
  it('reads: how far, and that nothing is saved', () => {
    expect(says({})).toEqual({ bar: undefined, does: ['pause', 'cancel'],
      said: 'Reading from HubSpot: 4,200 records | It goes on by itself, also when you close this page. Nothing is saved before you say yes.' });
    expect(says({ total: 12_000 })).toMatchObject({ said: expect.stringContaining('4,200 of 12,000 records'), bar: { done: 4_200, of: 12_000 } });
    // A vendor's own count can fall behind what it gives.
    expect(says({ total: 4_000 })).toMatchObject({ said: expect.stringContaining('Reading from HubSpot: 4,200 records |'), bar: undefined });
  });
  it('waits: why, and until when — a short wait is not told', () => {
    const waiting = { until: NOW + 5 * 60_000, reason: 'HubSpot asks Recued to wait.' };
    const said = says({ waiting });
    expect(said.said).toMatch(/^Reading from HubSpot: 4,200 records \| HubSpot asks Recued to wait\. \| It goes on by itself at \D*2:05\D*\.$|14:05/u);
    expect(said.does).toEqual(['try_now', 'pause', 'cancel']);
    expect(says({ waiting: { ...waiting, until: NOW + 2_000 } })).toEqual(says({}));
  });
  it('is paused or stopped: how far it came, and why', () => {
    expect(says({ halted: { by: 'pause' } })).toMatchObject({ said: 'Paused | 4,200 records read from HubSpot. Nothing is saved yet.', does: ['resume', 'start_over', 'cancel'] });
    expect(says({ halted: { by: 'problem', reason: 'The recipe changed.' } }).said).toBe('The import stopped | The recipe changed. | 4,200 records read from HubSpot. Nothing is saved yet.');
    expect(says({ halted: { by: 'pause' }, phase: 'saving', done: 100, to_save: 400 })).toMatchObject({ said: 'Paused | 100 of 400 records saved.', bar: { done: 100, of: 400 } });
  });
  it('compares, asks, saves, and tells what came of it', () => {
    expect(says({ phase: 'comparing' }).said).toMatch(/^Comparing 4,200 records with what is in Customer Desk/u);
    expect(says({ phase: 'review', review: REVIEW })).toMatchObject({ said: 'Ready to save into Customer Desk | 4,200 records read from HubSpot. Nothing is saved yet.', does: ['save', 'start_over', 'cancel'] });
    expect(says({ phase: 'review', review: { ...REVIEW, again: true } }).said).toBe('Look at these once more | They changed after the yes, so they were left as they are.');
    expect(says({ phase: 'saving', done: 9_000, to_save: 11_950 })).toMatchObject({ said: expect.stringContaining('Saving into Customer Desk: 9,000 of 11,950 records'), bar: { done: 9_000, of: 11_950 } });
    expect(says({ phase: 'kept', app: 'Front counter' })).toMatchObject({ said: '4,200 records read from HubSpot | They wait for the app that began this import. | Started by Front counter.', does: ['cancel'] });
    expect(says({ phase: 'kept' }).said).toBe('4,200 records read from HubSpot | This recipe names nothing to save them with.');
    expect(says({ phase: 'finished', ended_at: NOW, saved: 11_950, refused: 3 })).toMatchObject({ said: expect.stringMatching(/^Finished: .* \| 11,950 saved, 3 not saved\.$/u), does: [] });
    expect(says({ phase: 'cancelled', ended_at: NOW }).said).toMatch(/^Cancelled: .* \| Nothing was saved\.$/u);
  });
  it('says which app began it, wherever it is, and promises no yes for a list that is saved nowhere', () => {
    for (const over of [{}, { halted: { by: 'pause' } }, { phase: 'review', review: REVIEW }, { phase: 'saving' }, { phase: 'finished', ended_at: NOW }] as Partial<ImportView>[]) {
      expect(says({ ...over, app: 'an AI app' }).said).toMatch(/ \| Started by an AI app\.$/u);
    }
    const { into: _into, ...nowhere } = view({});
    expect(importCard(nowhere, NOW).lines).toEqual(['It goes on by itself, also when you close this page.']);
  });
  it('tells a list an app hands in: how much came, that somebody says yes, and offers nothing that would read it again', () => {
    const { from: _from, ...own } = view({ app: 'Front counter', handed_in: true, read: 1_500 });
    const tells = (over: Partial<ImportView>) => { const { title, lines, does } = importCard({ ...own, ...over }, NOW); return { said: [title, ...lines.slice(0, -1)].join(' | '), does }; };
    expect(tells({ phase: 'adding' })).toEqual({ does: ['cancel'],
      said: 'Handed in so far: 1,500 records | It goes on when the next part is handed in. Nothing is saved before somebody says yes.' });
    expect(tells({ phase: 'adding', total: 4_000, into: undefined })).toMatchObject({ said: 'Handed in so far: 1,500 of 4,000 records | It goes on when the next part is handed in.' });
    expect(tells({ phase: 'comparing' })).toMatchObject({ said: 'Comparing 1,500 records with what is in Customer Desk | Nothing is saved before somebody says yes.' });
    expect(tells({ phase: 'review', review: REVIEW })).toEqual({ said: 'Ready to save into Customer Desk | 1,500 records handed in. Nothing is saved yet.', does: ['save', 'cancel'] });
    expect(tells({ phase: 'review', review: { ...REVIEW, again: true } }).does).toEqual(['save', 'cancel']);
    expect(tells({ halted: { by: 'problem', reason: 'No.' }, phase: 'comparing' })).toEqual({ said: 'The import stopped | No. | 1,500 records handed in. Nothing is saved yet.', does: ['resume', 'cancel'] });
    expect(tells({ halted: { by: 'pause' }, phase: 'saving', to_save: 10 }).does).toEqual(['resume', 'cancel']);
    expect(tells({ phase: 'cancelled', ended_at: NOW, ended_because: 'Nobody asked for it for 7 days.' }).said).toMatch(/^Cancelled: .* \| Nothing was saved\. \| Nobody asked for it for 7 days\.$/u);
  });
  it('names what the yes will do', () => {
    expect([saveLabel(REVIEW, 'keep'), saveLabel(REVIEW, 'take'), saveLabel({ ...REVIEW, can_take: false }, 'take'), saveLabel({ ...REVIEW, new: 0 }, 'keep')])
      .toEqual(['Save 11,950 records', 'Save 11,952 records', 'Save 11,950 records', 'Finish and change nothing']);
  });
  it('shows a change as before → after', () => {
    expect(exampleLine({ id: '2', state: 'changed', changes: [{ field: 'phone_number', from: null, to: '456' }, { field: 'vip', from: false, to: true }] })).toBe('2: phone number empty → 456, vip no → yes');
    expect(exampleLine({ id: '2', label: 'Bo', state: 'changed', changes: [{ field: 'note', from: 'x'.repeat(80), to: 5 }] })).toBe(`Bo: note ${'x'.repeat(60)}… → 5`);
  });
});

/** As much of a page as the section uses. */
class Node_ {
  parent: Node_ | null = null; children: Node_[] = []; attrs = new Map<string, string>(); on = new Map<string, Array<() => void>>();
  className = ''; type = ''; name = ''; tabIndex = 0; hidden = false; checked = false; open = false; max = 1; value = 0; scrolled = 0; own = '';
  constructor(readonly tag: string, readonly page: { activeElement: Node_ | null; body: Node_ }) {}
  get ownerDocument() { return this.page; }
  get firstChild() { return this.children[0] ?? null; }
  get textContent(): string { return [this.own, ...this.children.map(({ textContent }) => textContent)].join(' ').replace(/\s+/gu, ' ').trim(); }
  set textContent(said: string) { this.own = said; this.children = []; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  appendChild(child: Node_) { child.remove(); child.parent = this; this.children.push(child); return child; }
  removeChild(child: Node_) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parent = null;
    if (child.contains(this.page.activeElement)) this.page.activeElement = this.page.body; // as a browser does
    return child;
  }
  remove() { this.parent?.removeChild(this); }
  contains(other: Node_ | null): boolean { for (let at = other; at !== null; at = at.parent) if (at === this) return true; return false; }
  addEventListener(type: string, fn: () => void) { this.on.set(type, [...(this.on.get(type) ?? []), fn]); }
  emit(type: string) { for (const fn of this.on.get(type) ?? []) fn(); }
  click() { this.focus(); this.emit('click'); }
  focus() { this.page.activeElement = this; }
  scrollIntoView() { this.scrolled += 1; }
  all(): Node_[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

const mount = async (first: ImportView[], options: { act?: (args: ImportAct) => Promise<{ import: ImportView }>; list?: () => Promise<{ imports: ImportView[] }>; handed_in?: boolean } = {}) => {
  const page = { activeElement: null as Node_ | null, body: null as unknown as Node_, createElement: (tag: string) => new Node_(tag, page) };
  page.body = page.createElement('body');
  const host = page.body.appendChild(page.createElement('section'));
  const server = { imports: first };
  const act = vi.fn(options.act ?? (async (_: ImportAct) => ({ import: server.imports[0]! })));
  const list = vi.fn(options.list ?? (async () => ({ imports: server.imports })));
  const heard: Array<(event: { recipe_id: string }) => void> = [];
  const stop = vi.fn();
  const section = mountRecipeImports({
    host: host as never, document: page as never, recipe_id: 'copy-customers', ...(options.handed_in ? { handed_in: true } : {}), callers: { list, act } as never, now: () => NOW,
    subscribe: ((kind: string, listener: never) => { expect(kind).toBe('import_changed'); heard.push(listener); return stop; }) as never,
  });
  await settle();
  const buttons = () => host.all().filter(({ tag }) => tag === 'button');
  return {
    page, host, server, act, list, section, stop, buttons,
    labels: () => buttons().map(({ textContent }) => textContent),
    button: (label: string) => {
      const found = buttons().filter(({ textContent }) => textContent === label);
      expect(found, `one button "${label}" among ${buttons().map(({ textContent }) => textContent).join(', ')}`).toHaveLength(1);
      return found[0]!;
    },
    of: (tag: string) => host.all().filter((node) => node.tag === tag),
    status: () => host.all().find((node) => node.getAttribute('role') === 'status')!,
    change: async (next: ImportView[], recipe_id = 'copy-customers') => { server.imports = next; for (const hear of heard) hear({ recipe_id }); await settle(); },
  };
};

describe('the section', () => {
  it('is among the kinds the page hears', () => { expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('import_changed'); });

  it('says what an import is while there is none, and goes away on a server that has none', async () => {
    expect((await mount([])).host.textContent).toMatch(/^Import reads the whole list.*Nothing is saved before you say yes\.$/u);
    expect((await mount([], { handed_in: true })).host.textContent).toMatch(/^An app hands in a list with this recipe.*Nothing is saved before somebody says yes\.$/u);
    const old = await mount([], { list: async () => { throw Object.assign(new Error('unknown'), { code: 'unknown_method' }); } });
    expect(old.host.hidden).toBe(true);
  });

  it('moves the numbers and replaces no button; focus stays', async () => {
    const at = await mount([view({ total: 12_000 })]), pause = at.button('Pause'), said = at.status();
    pause.focus();
    const was = said.textContent;
    await at.change([view({ total: 12_000, read: 4_300 })]);
    expect(at.host.textContent).toContain('4,300 of 12,000 records');
    expect(at.of('progress')[0]).toMatchObject({ value: 4_300, max: 12_000 });
    expect(at.button('Pause')).toBe(pause);
    expect(at.page.activeElement).toBe(pause);
    // A screen reader hears the step, never each number.
    expect([was, said.textContent]).toEqual(['Reading', 'Reading']);
    await at.change([ready()]);
    expect(at.status().textContent).toBe('Ready to save');
    // What it was on went by itself: an Enter meant for Pause must press nothing.
    expect(at.page.activeElement === at.host.children[0]).toBe(true);
  });

  it('reads again only for its own recipe', async () => {
    const at = await mount([view()]);
    await at.change([view({ read: 9 })], 'another');
    expect(at.list).toHaveBeenCalledTimes(1);
  });

  it('asks before it drops what an app handed in, and says that it was handed in', async () => {
    const at = await mount([view({ app: 'Front counter', handed_in: true, phase: 'adding', read: 1_500 })]);
    expect(at.labels()).toEqual(['Cancel import']);
    at.button('Cancel import').click();
    expect(at.host.textContent).toContain('The 1,500 records handed in so far are dropped.');
  });

  it('asks once: the numbers, examples, what cannot be saved, and what becomes of the ones with other values', async () => {
    const at = await mount([ready({ warnings: ['Two records have the same ID.'] })]);
    for (const said of ['New 11,950', 'Other values than in Customer Desk 2', 'There already 45', 'Cannot be saved 3', 'New, for example: Ann Lee',
      'Bo Ray: phone number 123 → 456', 'What cannot be saved, the first 1 of 3', 'Cy Poe: It has no name.', 'Two records have the same ID.']) expect(at.host.textContent).toContain(said);
    const [keep, take] = at.of('input');
    expect([keep!.checked, take!.checked]).toEqual([true, false]);
    take!.focus();
    take!.emit('change');
    // The choice, and focus on it, survive the redraw and the next reading.
    await at.change([ready({ warnings: [] })]);
    expect(at.of('input').map(({ checked }) => checked)).toEqual([false, true]);
    expect(at.page.activeElement).toBe(at.of('input')[1]);
    at.button('Save 11,952 records').click();
    await settle();
    expect(at.act.mock.calls).toEqual([[{ import_id: 'i1', do: 'save', review_id: 'r1', on_changed: 'take' }]]);
  });

  it('leaves out the choice where a pack cannot change what is there', async () => {
    const at = await mount([ready({ can_take: false })]);
    expect(at.of('input')).toHaveLength(0);
    expect(at.host.textContent).toContain('The ones with other values stay as they are in Customer Desk.');
  });

  it('never puts focus on the button that saves', async () => {
    const at = await mount([view()], { act: async () => ({ import: (at.server.imports = [ready({ changed: 0 })])[0]! }) });
    at.button('Pause').click();
    await settle();
    expect(at.page.activeElement === at.button('Start over')).toBe(true);
  });

  it('a new review starts at "leave them" again', async () => {
    const at = await mount([ready()]);
    at.of('input')[1]!.emit('change');
    await at.change([ready({ review_id: 'r2', again: true })]);
    expect(at.of('input').map(({ checked }) => checked)).toEqual([true, false]);
  });

  it('pauses and resumes at one press, and asks once more before it drops what was read', async () => {
    const at = await mount([view()], { act: async ({ do: what }) => ({ import: (at.server.imports = [view(what === 'pause' ? { halted: { by: 'pause' } } : {})])[0]! }) });
    at.button('Pause').click();
    await settle();
    expect(at.page.activeElement === at.button('Resume')).toBe(true);
    at.button('Cancel import').click();
    await settle();
    expect(at.act.mock.calls).toEqual([[{ import_id: 'i1', do: 'pause' }]]);
    expect(at.host.textContent).toContain('The 4,200 records read so far are dropped.');
    expect(at.page.activeElement).toBe(at.button('Go back'));
    at.button('Go back').click();
    expect(at.page.activeElement).toBe(at.button('Cancel import'));
    at.button('Cancel import').click();
    at.button('Cancel import').click();
    await settle();
    expect(at.act.mock.calls.at(-1)).toEqual([{ import_id: 'i1', do: 'cancel' }]);
    await at.change([view({ halted: { by: 'pause' }, saved: 50 })]);
    at.button('Start over').click();
    expect(at.host.textContent).toContain('The list is read again from the start. What is saved stays.');
  });

  it('sends a press once, and says why it was refused beside the import it was for', async () => {
    let answer!: (error: unknown) => void;
    const at = await mount([view()], { act: () => new Promise((_, reject) => { answer = reject; }) });
    at.button('Pause').click();
    expect(at.section.pending()).toBe(true);
    for (const node of at.buttons()) node.click();
    expect(at.act).toHaveBeenCalledTimes(1);
    answer(Object.assign(new Error('This import is over.'), { code: 'conflict' }));
    await settle();
    expect(at.section.pending()).toBe(false);
    const alert = at.host.all().find((node) => node.getAttribute('role') === 'alert')!;
    expect(alert.textContent).toContain('This import is over.');
    expect(at.list).toHaveBeenCalledTimes(2);
    expect(at.page.activeElement).toBe(at.button('Pause'));
  });

  it('shows the ones under way, else the last one; the rest are folded', async () => {
    const over = (import_id: string, saved: number) => view({ import_id, phase: 'finished', ended_at: NOW - 86_400_000, saved });
    const at = await mount([over('i3', 7), over('i2', 5)]);
    expect(at.host.all().filter((node) => node.attrs.has(RECIPE_IMPORT_ATTR)).map((node) => node.getAttribute(RECIPE_IMPORT_ATTR))).toEqual(['i3']);
    expect(at.of('details').at(-1)!.textContent).toMatch(/^Earlier imports .*: 5 saved\.$/u);
    const both = await mount([view(), over('i3', 7)]);
    expect(both.host.all().filter((node) => node.attrs.has(RECIPE_IMPORT_ATTR)).map((node) => node.getAttribute(RECIPE_IMPORT_ATTR))).toEqual(['i1']);
    expect(both.of('details').at(-1)!.textContent).toContain('7 saved.');
    expect(both.buttons().map((node) => node.getAttribute(RECIPE_IMPORT_DO_ATTR))).toEqual(['pause', 'cancel']);
  });

  it('comes into view when an import begins, and lets go when the page does', async () => {
    const at = await mount([view()]);
    await at.section.refresh('show');
    const root = at.host.children[0]!;
    expect([at.page.activeElement === root, root.scrolled]).toEqual([true, 1]);
    at.section.dispose();
    expect([at.host.children.length, at.stop.mock.calls.length]).toEqual([0, 1]);
  });
});
