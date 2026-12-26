/** Watching a project's tasks: the owner types in "Find a Recued project" and chooses from the list below. A search that fails
 *  must not lock that list (a story, 2026-12-25: "Couldn't read local projects." after the first letter, on every server). */
import { describe, expect, it, vi } from 'vitest';
import { projectSearch } from '../automation/monitor-review.js';
import type { FlowCall } from '../automation/flow-model.js';

const project = (id: string, title: string, state = 'active') => ({ _kind: 'project', id, title, state, created_at: Date.parse('2026-12-01T12:00:00Z') });
const ALL = [project('p-kitchen', 'Kitchen for Morgan'), project('p-bath', 'Bathroom'), project('p-old', 'Old kitchen', 'archived')];

const page = (answer: (search: string | undefined) => unknown) => {
  const call = vi.fn(async (_method: string, args: { search?: string }) => answer(args.search));
  const shown: { rows: string[]; first: string } = { rows: [], first: '' }; let said = '';
  const find = projectSearch(call as unknown as FlowCall, (rows, first) => { shown.rows = rows.map(row => row.label); shown.first = first; }, text => { said = text; });
  return { call, find, shown, said: () => said };
};
const list = (entities: unknown[], total = entities.length) => ({ entities, total });

describe('finding a project to watch', () => {
  it('asks the server for what is typed, and offers active projects by their titles', async () => {
    const h = page(search => list(search ? [ALL[0]!] : ALL));
    await h.find('');
    expect(h.shown).toEqual({ rows: ['Bathroom', 'Kitchen for Morgan'], first: 'Choose one project' });
    await h.find(' morgan ');
    expect(h.call).toHaveBeenLastCalledWith('work_entity.list', expect.objectContaining({ kind: 'project', search: 'morgan' }));
    expect(h.shown.rows).toEqual(['Kitchen for Morgan']);
    expect(h.said()).toBe('');
  });

  it('⛔ looks among the projects it has where the server refuses the search, and says nothing went wrong', async () => {
    const h = page(search => { if (search) throw new Error('bad_request'); return list(ALL); });
    await h.find('');
    await h.find('KITCH');
    expect(h.shown).toEqual({ rows: ['Kitchen for Morgan'], first: 'Choose one project' });
    expect(h.said()).toBe('');
    await h.find('garden');
    expect(h.shown).toEqual({ rows: [], first: 'No active project matches' });
    await h.find('');
    expect(h.shown.rows).toHaveLength(2);
  });

  it('says so where it can read none, and works again on the next try', async () => {
    let down = true; const h = page(() => { if (down) throw new Error('offline'); return list(ALL, 80); });
    await h.find('');
    expect(h.said()).toBe('Couldn’t read your projects. Try again.');
    down = false; await h.find('');
    expect(h.said()).toBe('');
    expect(h.shown.first).toBe('First 50 · search to narrow');
  });

  it('keeps the answer to what was typed last, whichever comes last', async () => {
    const waiting: Array<() => void> = [];
    const h = page(search => new Promise(resolve => { waiting.push(() => resolve(list(search === 'b' ? [ALL[1]!] : [ALL[0]!]))); }));
    const early = h.find('k'); const late = h.find('b');
    waiting[1]!(); await late; waiting[0]!(); await early;
    expect(h.shown.rows).toEqual(['Bathroom']);
  });
});
