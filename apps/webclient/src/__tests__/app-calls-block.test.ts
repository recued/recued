/** What an app did lately, on its contract's page (`contracts/app-calls-block.ts`): the words of a call, what it says before
 *  there is one, older ones, and a server that cannot say. */
import { describe, expect, it, vi } from 'vitest';
import { MCP_TOOL_CATALOG, RpcError, type AppCallView, type ContractCallsView } from '@recued/contracts';

import { appCallWords, mountAppCallsBlock, type AppCallsCaller } from '../contracts/app-calls-block.js';

interface FakeEl { tagName: string; textContent: string; title: string; dateTime: string; hidden: boolean; disabled: boolean; open: boolean; children: FakeEl[]; fire(type: string): void }
const fakeDocument = () => ({ createElement: (tag: string): FakeEl => {
  const listeners: Array<readonly [string, () => void]> = [];
  const el = { tagName: tag, textContent: '', title: '', dateTime: '', hidden: false, disabled: false, open: false, children: [] as FakeEl[], setAttribute() {}, remove: vi.fn(),
    append(...nodes: FakeEl[]) { el.children.push(...nodes); }, replaceChildren(...nodes: FakeEl[]) { el.children = nodes; },
    addEventListener(type: string, fn: () => void) { listeners.push([type, fn]); }, fire(type: string) { for (const [on, fn] of listeners) if (on === type) fn(); } };
  return el;
} });

const AT = Date.UTC(2026, 11, 24, 22, 14);
const call = (id: string, target: string, outcome: AppCallView['outcome'] = 'ok', at = AT): AppCallView => ({ id, at, target, outcome });
const mount = (answer: AppCallsCaller) => {
  const read = vi.fn(answer), block = mountAppCallsBlock({ document: fakeDocument() as unknown as Document, contractId: 'ct_claude', read });
  const root = block.root as unknown as FakeEl, [none, fold] = root.children as [FakeEl, FakeEl], [line, list, older, problem] = fold.children as [FakeEl, FakeEl, FakeEl, FakeEl];
  return { block, read, root, none, fold, newest: line.children[1]!, list, older, problem,
    rows: () => list.children.map(({ children: [, what] }) => [what!.children[0]!.textContent, what!.children[1]!.hidden ? '' : what!.children[1]!.textContent]) };
};

describe('what an app did lately, on its contract', () => {
  it('lists each call in plain words, the newest first, and says which asked first and which did not work', async () => {
    const m = mount(async () => ({ more: false, calls: [call('3', 'calendar.search'), call('2', 'core.mail.send', 'held'), call('1', 'recued-core/draft-email', 'failed')] }));
    expect(m.root.hidden).toBe(true);
    await m.block.whenLoaded();
    expect(m.read).toHaveBeenCalledWith({ contract_id: 'ct_claude' });
    expect([m.root.hidden, m.none.hidden, m.fold.hidden, m.older.hidden, m.problem.hidden]).toEqual([false, true, false, true, true]);
    expect(m.rows()).toEqual([['Search your calendar', ''], ['Send an email', 'asked you first'], ['Draft email', 'did not work']]);
    expect(m.newest.textContent).toMatch(/^Search your calendar, .*2026/u);
    // Its time for a machine, and the exact name for one who looks it up.
    expect([m.list.children[0]!.children[0]!.dateTime, m.list.children[2]!.children[1]!.children[0]!.title]).toEqual(['2026-12-24T22:14:00.000Z', 'recued-core/draft-email']);
  });

  it('joins repeats in a row into one line with how many, also across pages, and keeps the time of the newest', async () => {
    const m = mount(async ({ before }) => (before === undefined
      ? { more: true, calls: [call('9', 'contact.search'), call('8', 'contact.search', 'ok', AT - 60_000), call('7', 'contact.search', 'failed'), call('6', 'mail.search')] }
      : { more: false, calls: [call('5', 'mail.search'), call('4', 'contact.search')] }));
    await m.block.whenLoaded();
    expect(m.rows()).toEqual([['Search your contacts', '2 times'], ['Search your contacts', 'did not work'], ['Search your mail', '']]);
    expect(m.list.children[0]!.children[0]!.dateTime).toBe('2026-12-24T22:14:00.000Z');
    m.older.fire('click');
    await m.block.whenLoaded();
    expect(m.rows()).toEqual([['Search your contacts', '2 times'], ['Search your contacts', 'did not work'], ['Search your mail', '2 times'], ['Search your contacts', '']]);
  });

  it.each([
    ['recued-core.gmail.message.send', 'Gmail message send'], ['find-lost-parcels', 'Find lost parcels'], ['acme.ping', 'Acme ping'], ['?', '?'],
  ])('spells out a name nobody wrote words for: %s', (target, words) => { expect(appCallWords(target)).toBe(words); });

  it('⛔ no tool of the server itself is shown by its raw name', () => {
    expect([...MCP_TOOL_CATALOG, 'recued_peerAsk', 'recued_stopAllowing'].filter((name) => name !== 'recued_stopRecipe' && /^Recued|[a-z][A-Z]|_/u.test(appCallWords(name)))).toEqual([]);
  });

  it('says so when the app did nothing yet, instead of standing there empty', async () => {
    const m = mount(async () => ({ calls: [], more: false }));
    await m.block.whenLoaded();
    expect([m.root.hidden, m.none.hidden, m.fold.hidden]).toEqual([false, false, true]);
    expect(m.none.textContent).toMatch(/has not done anything here yet/u);
  });

  it('shows older ones below, asked for from the last one shown', async () => {
    const m = mount(async ({ before }) => (before === undefined ? { more: true, calls: [call('9', 'mail.search'), call('8', 'calendar.search')] }
      : { more: false, calls: [call('7', 'contact.search', 'ok', AT - 60_000)] }));
    await m.block.whenLoaded();
    expect(m.older.hidden).toBe(false);
    m.older.fire('click');
    expect(m.older.disabled).toBe(true);
    await m.block.whenLoaded();
    expect(m.read).toHaveBeenLastCalledWith({ contract_id: 'ct_claude', before: { at: AT, id: '8' } });
    expect(m.rows().map(([words]) => words)).toEqual(['Search your mail', 'Search your calendar', 'Search your contacts']);
    expect([m.older.hidden, m.older.disabled]).toEqual([true, false]);
  });

  it('reads again as it is opened: nothing else tells of a new call', async () => {
    let calls: ContractCallsView['calls'] = [call('1', 'calendar.search')];
    const m = mount(async () => ({ calls, more: false }));
    await m.block.whenLoaded();
    calls = [call('2', 'mail.search'), ...calls];
    m.fold.open = true; m.fold.fire('toggle');
    await m.block.whenLoaded();
    expect(m.rows()).toHaveLength(2);
    m.fold.open = false; m.fold.fire('toggle');
    expect(m.read).toHaveBeenCalledTimes(2);
  });

  it('never shows on a server that cannot say; once shown, a failed read keeps what stood there and says why', async () => {
    const old = mount(async () => { throw new RpcError('unknown_method', 'Unknown rpc method: collection.contract.calls', 404); });
    await old.block.whenLoaded();
    expect(old.root.hidden).toBe(true);
    let broken = false;
    const m = mount(async () => { if (broken) throw new RpcError('internal', 'collection.contract.calls: the disk is full', 500); return { calls: [call('1', 'calendar.search')], more: false }; });
    await m.block.whenLoaded();
    broken = true; m.fold.open = true; m.fold.fire('toggle');
    await m.block.whenLoaded();
    expect([m.root.hidden, m.rows().length, m.problem.hidden]).toEqual([false, 1, false]);
    expect(m.problem.textContent).toMatch(/^Recued could not read this: /u);
  });

  it('⛔ a page left behind is not written to by a late answer', async () => {
    let answer: (view: ContractCallsView) => void = () => {};
    const m = mount(() => new Promise((resolve) => { answer = resolve; }));
    m.block.dispose();
    answer({ calls: [call('1', 'calendar.search')], more: false });
    await m.block.whenLoaded();
    expect(m.root.hidden).toBe(true);
  });
});
