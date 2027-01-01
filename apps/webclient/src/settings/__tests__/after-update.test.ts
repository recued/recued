/** D-446 — "After the update" in Settings → Updates: what it shows, and ticking a point off. */
import { describe, expect, it } from 'vitest';

import type { AfterUpdateList, AfterUpdatePointView } from '@recued/contracts';

import { allOf, byText, FakeEl, rpcError, settle } from '../../kitchen/__tests__/kitchen-fake-dom.js';
import { mountAfterUpdate } from '../after-update.js';

let focused: FakeEl | undefined;
class El extends FakeEl { open = false; focus(): void { focused = this; } }
const doc = { createElement: (tag: string) => new El(tag) } as unknown as Document;

const point = (id: string, more: Partial<AfterUpdatePointView> = {}): AfterUpdatePointView =>
  ({ id, title: `Look at the ${id}`, text: `Why the ${id}.`, names: [], done: false, ...more });

const page = (first: readonly AfterUpdatePointView[]) => {
  const host = new El('div'), open: number[] = [];
  let points = first, fails: Error | undefined;
  const server = (): AfterUpdateList => { if (fails) throw fails; return { points }; };
  const mount = mountAfterUpdate({ host: host as unknown as HTMLElement, document: doc, onOpen: (count) => open.push(count),
    list: async () => server(),
    setDone: async ({ id, done }) => { server(); points = points.map((one) => (one.id === id ? { ...one, done } : one)); return server(); } });
  return { host, open, refresh: () => mount.refresh(), fail: (error?: Error) => { fails = error; }, give: (next: readonly AfterUpdatePointView[]) => { points = next; },
    section: () => host.children[0] as El, texts: (tag: string) => allOf(host).filter((el) => el.tag === tag).map((el) => el.textContent),
    press: async (label: string) => { const button = allOf(host).find((el) => el.attrs.get('aria-label') === label)!; button.click(); await settle(); return button; } };
};

describe('after the update', () => {
  it('shows each point with why, the owner’s own things and where to do it', async () => {
    const { host, section, texts, refresh, open } = page([
      point('lamp', { names: ['1', '2', '3', '4', '5', '6', '7', '8'], open: { label: 'Open Lamps', route: '#recipes/lamp%201' } }), point('<b>door</b>')]);
    expect(section().hidden).toBe(true);
    await refresh();
    expect([section().hidden, open]).toEqual([false, [2]]);
    expect(texts('h4')).toEqual(['Look at the lamp', 'Look at the <b>door</b>']);
    expect(texts('p')).toEqual([expect.stringMatching(/^These concern what you have set up\. .* in Recipes, under Discover, /), '', 'Why the lamp.', 'Yours: 1, 2, 3, 4, 5, 6 and 2 more', 'Why the <b>door</b>.']);
    expect(byText(host, 'a', 'Open Lamps').attrs.get('href')).toBe('#recipes/lamp%201');
    expect(texts('a')).toHaveLength(1);
  });

  it('links to nothing but pages of this app, whatever a server sends', async () => {
    const sent = ['javascript:alert(1)', 'https://lamps.example/#recipes', '//lamps.example', 'recipes', '#lamps', '#', '# recipes', '#recipes?x=javascript:alert(1)', '#packs', '#automation/schedules'];
    const { texts, refresh } = page(sent.map((route, at) => point(`lamp-${String(at)}`, { open: { label: route, route } })));
    await refresh();
    expect(texts('a')).toEqual(['#packs', '#automation/schedules']);
    expect(texts('h4')).toHaveLength(sent.length);
  });

  it('stays away with nothing to look at, and with a server that doesn’t know the list', async () => {
    const empty = page([]);
    await empty.refresh();
    expect([empty.section().hidden, empty.open]).toEqual([true, [0]]);
    const older = page([point('lamp')]);
    older.fail(rpcError('unknown_method'));
    await older.refresh();
    expect([older.section().hidden, older.open]).toEqual([true, []]);
  });

  it('moves a point that is done below the others, and back', async () => {
    const { texts, refresh, press, open } = page([point('lamp'), point('door'), point('fan')]);
    await refresh();
    await press('Done: Look at the door');
    expect([texts('h4'), texts('summary'), open]).toEqual([['Look at the lamp', 'Look at the fan', 'Look at the door'], ['Done (1)'], [3, 2]]);
    expect(focused!.attrs.get('aria-label'), 'the one that took its place').toBe('Done: Look at the fan');
    await press('Done: Look at the fan');
    expect(focused!.attrs.get('aria-label'), 'the last one').toBe('Done: Look at the lamp');
    await press('Done: Look at the lamp');
    expect([texts('p')[0], focused!.textContent]).toEqual(['You have looked at everything that concerns you.', 'After the update']);
    await press('Not done yet: Look at the door');
    expect([texts('summary'), open.at(-1)]).toEqual([['Done (2)'], 1]);
  });

  it('says when it was not saved, and leaves the point where it was', async () => {
    const { section, texts, refresh, press, fail } = page([point('lamp')]);
    await refresh();
    fail(rpcError('internal_error'));
    const button = await press('Done: Look at the lamp');
    const said = () => allOf(section()).find((el) => el.attrs.get('role') === 'alert')!.textContent;
    expect([said().startsWith('Not saved. '), button.disabled, texts('summary')]).toEqual([true, false, []]);
    fail();
    await press('Done: Look at the lamp');
    expect([said(), texts('summary')]).toEqual(['', ['Done (1)']]);
  });

  it('keeps what stands when nothing has changed or the server is away, and takes up what is new', async () => {
    const { section, texts, refresh, fail, give } = page([point('lamp')]);
    await refresh();
    const before = section().children[3];
    await refresh();
    fail(rpcError('offline'));
    await refresh();
    expect(section().children[3], 'the same elements, so the focus stays').toBe(before);
    fail();
    give([point('door'), point('lamp')]);
    await refresh();
    expect(texts('h4')).toEqual(['Look at the door', 'Look at the lamp']);
  });
});
