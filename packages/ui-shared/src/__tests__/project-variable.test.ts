/** A setting that holds one of the owner's projects, or several: the row the run
 *  window and the settings form draw for it, what it offers, and what it starts
 *  on. The rows here are read from the markup the renderer makes; that the run
 *  window fills them in a browser is `apps/webclient/e2e/run-modal.spec.ts`. */

import { describe, expect, it, vi } from 'vitest';

import type { ProjectSetting, ServerRecipeListEntry, VariableDefault } from '@recued/contracts';

import { wireConfigEditorOverlay } from '../config-editor-overlay.js';
import {
  ADD_A_PROJECT,
  memoProjectCallers,
  NO_PROJECT_YET,
  projectBoxes,
  projectLines,
  projectOptions,
  projectPrefill,
  projectsNote,
  wireProjectVariables,
  type ProjectChoice,
  type ProjectChoices,
  type ProjectVariableCallers,
} from '../project-variable.js';
import { initialRunModalState } from '../run-modal/model.js';
import { renderRunModal } from '../run-modal/render.js';
import {
  asProjectWidget,
  LIST_VARIABLE_ATTR,
  PROJECT_OPTIONAL_ATTR,
  PROJECT_VARIABLE_ATTR,
  PROJECTS_HELD_ATTR,
  PROJECTS_LOADING,
  renderVariableWidget,
  toWidgetShape,
  validateWidgetValue,
} from '../variable-widgets.js';

const one = { label: 'Project', type: 'string' } as unknown as VariableDefault;
const maybeOne = { label: 'Existing project', type: 'string', default: '', optional: true } as unknown as VariableDefault;
const several = { label: 'Projects to update', type: 'array', default: [] } as unknown as VariableDefault;
const maybeSeveral = { label: 'Projects', type: 'array', default: [], optional: true } as unknown as VariableDefault;
const settings: ProjectSetting[] = [
  { key: 'project_ref', many: false },
  { key: 'existing_project_ref', many: false },
  { key: 'project_refs', many: true },
  { key: 'goal_project_ids', many: true },
];

const DAY = 86_400_000;
const START = Date.UTC(2026, 2, 3, 12);
const project = (id: string, title: string, more: Partial<ProjectChoice> = {}): ProjectChoice =>
  ({ id, title, state: 'active', created_at: START, ...more });
const site = project('p-site-000001', 'Website relaunch');
const garden = project('p-garden-00002', 'Garden');
const move = project('p-move-000003', 'Move the office', { state: 'paused' });
const choices: ProjectChoices = { projects: [move, site, garden], total: 3 };
const none: ProjectChoices = { projects: [], total: 0 };

const row = (key: string, def: VariableDefault, value?: unknown) =>
  asProjectWidget(toWidgetShape(key, def, value), settings);
const drawn = (key: string, def: VariableDefault, value?: unknown): string =>
  renderVariableWidget(row(key, def, value), { projectPicker: true });

describe('the row', () => {
  it('for one project is a list; what it holds waits there and is not shown as an id', () => {
    const html = drawn('project_ref', one, site.id);
    expect(html).toContain(`${PROJECT_VARIABLE_ATTR}="project_ref"`);
    expect(html).not.toContain(PROJECT_OPTIONAL_ATTR);
    expect(html).toMatch(/<select[^>]*data-var-key="project_ref"[^>]*data-var-type="project"/);
    expect(html).toContain(`<option value="${site.id}" selected>${PROJECTS_LOADING}</option>`);
  });

  it('asks with nothing saved, or says Not set where it may stay empty', () => {
    expect(drawn('project_ref', one)).toContain('<option value="" selected>Choose a project</option>');
    const optional = drawn('existing_project_ref', maybeOne);
    expect(optional).toContain('<option value="" selected>Not set</option>');
    expect(optional).toContain(`${PROJECT_OPTIONAL_ATTR}=""`);
  });

  it('for several is a group of check boxes named by its label, read back as a list', () => {
    const html = drawn('project_refs', several, [site.id, garden.id]);
    expect(html).toMatch(/role="group" aria-labelledby="([^"]+)"/);
    expect(html).toContain(`id="${/aria-labelledby="([^"]+)"/.exec(html)![1]}"`);
    expect(html).toMatch(new RegExp(`data-var-key="project_refs" data-var-type="multi" ${LIST_VARIABLE_ATTR}="text"`));
    expect(html).toContain(`${PROJECTS_HELD_ATTR}="[&quot;${site.id}&quot;,&quot;${garden.id}&quot;]"`);
    expect(html).toContain(PROJECTS_LOADING);
  });

  it('holds what an older form saved as text', () => {
    expect(drawn('project_refs', several, `${site.id}, ${garden.id}`))
      .toContain(`${PROJECTS_HELD_ATTR}="[&quot;${site.id}&quot;,&quot;${garden.id}&quot;]"`);
  });

  it('⛔ nothing ticked reads as an empty list, also where it may stay empty: no value at all would bring the saved ones back', () => {
    expect(drawn('goal_project_ids', maybeSeveral)).not.toContain('data-var-optional');
  });

  it('is the text box it was where the host cannot list projects', () => {
    const single = renderVariableWidget(row('project_ref', one, site.id));
    expect(single).toMatch(new RegExp(`<input[^>]*type="text"[^>]*data-var-key="project_ref"[^>]*value="${site.id}"`, 's'));
    const list = renderVariableWidget(row('project_refs', several, [site.id, garden.id]));
    expect(list).toMatch(new RegExp(`<input[^>]*data-var-key="project_refs"[^>]*value="${site.id}, ${garden.id}"`, 's'));
    expect(list).toContain(`${LIST_VARIABLE_ATTR}="text"`);
    expect(single + list).not.toMatch(/<select|checkbox/);
  });

  it('only a text setting the server named becomes one, and only as the server said', () => {
    expect(row('title', one).type).toBe('text');
    expect(asProjectWidget(toWidgetShape('project_ref', one), undefined).type).toBe('text');
    expect(row('project_refs', one).type).toBe('text');
    expect(row('project_ref', several)).toMatchObject({ type: 'text', list: 'text' });
    expect(row('project_ref', { label: 'P', type: 'enum', options: ['a', 'b'] } as unknown as VariableDefault).type).toBe('select');
  });

  it('must be chosen unless optional', () => {
    expect(validateWidgetValue(row('project_ref', one), '')).toBe('Required');
    expect(validateWidgetValue(row('project_ref', one), site.id)).toBeNull();
    expect(validateWidgetValue(row('existing_project_ref', maybeOne), '')).toBeNull();
    expect(validateWidgetValue(row('project_refs', several), [])).toBe('Required');
    expect(validateWidgetValue(row('project_refs', several), [site.id])).toBeNull();
    expect(validateWidgetValue(row('goal_project_ids', maybeSeveral), [])).toBeNull();
  });
});

describe('how the projects read', () => {
  it('by title, the active ones first; one that is not active says so', () => {
    expect(projectLines([
      project('p1', 'Alpha', { state: 'archived' }), move, site, project('p2', 'Beta', { state: 'completed' }),
      garden, project('p3', 'Attic', { work_hold_at: START }), project('p4', '  '),
    ]).map((line) => line.label)).toEqual([
      'Untitled project', 'Attic (on hold)', 'Garden', 'Website relaunch', 'Move the office (paused)', 'Beta (completed)', 'Alpha (archived)',
    ]);
  });

  it('one of a connected service says where it is from; the owner\'s own say nothing', () => {
    // Two with one title are told apart by that already, and neither says its day.
    expect(projectLines([site, project('p-theirs-0004', 'Website relaunch', { from: 'Projects from acme' }),
      project('p-theirs-0005', 'Kitchen refit', { state: 'paused', from: 'Projects from acme' })])).toEqual([
      { value: site.id, label: 'Website relaunch' },
      { value: 'p-theirs-0004', label: 'Website relaunch · Projects from acme' },
      { value: 'p-theirs-0005', label: 'Kitchen refit (paused) · Projects from acme' },
    ]);
  });

  it('two with one title say when each was created; two of one day also how their ids end', () => {
    const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
    expect(projectLines([garden, project('p-other-abc123', 'Garden', { created_at: START + 40 * DAY }), site])).toEqual([
      { value: garden.id, label: `Garden, created ${day(START)}` },
      { value: 'p-other-abc123', label: `Garden, created ${day(START + 40 * DAY)}` },
      { value: site.id, label: 'Website relaunch' },
    ]);
    expect(projectLines([garden, project('p-other-abc123', 'Garden')]).map((line) => line.label)).toEqual([
      `Garden, created ${day(START)} (…-00002)`, `Garden, created ${day(START)} (…abc123)`,
    ]);
  });
});

describe('what a setting for one project offers', () => {
  const required = { optional: false } as const;

  it('the projects, the held one chosen; with none held the first line asks', () => {
    expect(projectOptions(choices, { ...required, value: garden.id })).toEqual([
      { value: garden.id, label: 'Garden', selected: true },
      { value: site.id, label: 'Website relaunch', selected: false },
      { value: move.id, label: 'Move the office (paused)', selected: false },
    ]);
    expect(projectOptions(choices, { ...required, value: '' })[0]).toEqual({ value: '', label: 'Choose a project', selected: true });
    expect(projectOptions(choices, { optional: true, value: '' })[0]).toEqual({ value: '', label: 'Not set', selected: true });
    expect(projectOptions(choices, { optional: true, value: garden.id })[0]).toEqual({ value: '', label: 'Not set', selected: false });
  });

  it('⛔ keeps a held project that is gone, or that the list does not reach: a save must not drop it', () => {
    expect(projectOptions(choices, { ...required, value: 'p-gone' })[0])
      .toEqual({ value: 'p-gone', label: 'Missing project — p-gone', selected: true });
    expect(projectOptions({ ...choices, total: 1240 }, { ...required, value: 'p-old' })[0])
      .toEqual({ value: 'p-old', label: 'Not in this list — p-old', selected: true });
  });

  it('with no project yet, says so', () => {
    for (const optional of [false, true]) {
      expect(projectOptions(none, { optional, value: '' })).toEqual([{ value: '', label: 'No project yet', selected: true }]);
    }
  });

  it('starts on the only project where it must hold one and holds none, and nowhere else', () => {
    const only: ProjectChoices = { projects: [garden], total: 1 };
    expect(projectPrefill(only, { ...required, value: '' })).toBe(garden.id);
    expect(projectPrefill(only, { optional: true, value: '' })).toBeNull();
    expect(projectPrefill(only, { ...required, value: 'p-gone' })).toBeNull();
    expect(projectPrefill(choices, { ...required, value: '' })).toBeNull();
    expect(projectPrefill({ projects: [garden], total: 2 }, { ...required, value: '' })).toBeNull();
    expect(projectPrefill(none, { ...required, value: '' })).toBeNull();
  });
});

describe('what a setting for several projects offers', () => {
  it('a box for each project, the held ones ticked', () => {
    expect(projectBoxes(choices, [site.id]).map((box) => [box.label, box.selected])).toEqual([
      ['Garden', false], ['Website relaunch', true], ['Move the office (paused)', false],
    ]);
  });

  it('⛔ a held project that is gone comes first and stays ticked', () => {
    expect(projectBoxes(choices, ['p-gone', site.id, 'p-gone'])[0])
      .toEqual({ value: 'p-gone', label: 'Missing project — p-gone', selected: true });
    expect(projectBoxes(choices, ['p-gone', site.id, 'p-gone'])).toHaveLength(4);
  });
});

describe('what is said below a list', () => {
  it('how many it holds when that is not every project, and where to add one when there is none', () => {
    expect(projectsNote(choices)).toBeNull();
    expect(projectsNote({ ...choices, total: 1240 }))
      .toBe(`Only the 3 projects last worked on are listed. You have ${(1240).toLocaleString()}.`);
    expect(projectsNote(none)).toBe('Add one under Data → Projects.');
  });
});

describe('the list is read once', () => {
  it('and offered at once to a surface that paints again', async () => {
    const list = vi.fn(async () => choices);
    const callers = memoProjectCallers({ list });
    expect(callers.loaded!()).toBeUndefined();
    await callers.list();
    await callers.list();
    expect(list).toHaveBeenCalledOnce();
    expect(callers.loaded!()).toBe(choices);
  });
});

// ── A row in the page ──────────────────────────────────────────────

interface StandIn {
  id: string;
  type: string;
  value: string;
  innerHTML: string;
  className: string;
  textContent: string;
  readonly attrs: Map<string, string>;
  replacedBy?: StandIn;
}
const standIn = (attrs = new Map<string, string>()): StandIn & Record<string, unknown> => {
  const el: StandIn & Record<string, unknown> = {
    id: attrs.get('id') ?? '', type: '', value: '', innerHTML: '', className: '', textContent: '', attrs,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    hasAttribute: (name: string) => attrs.has(name),
    setAttribute: (name: string, value: string) => { attrs.set(name, value); },
    replaceWith: (next: StandIn) => { el.replacedBy = next; },
  };
  return el;
};
const attrsOf = (tag: string): Map<string, string> => new Map([...tag.matchAll(/([\w-]+)="([^"]*)"/g)]
  .map((match) => [match[1]!, match[2]!.replaceAll('&quot;', '"').replaceAll('&amp;', '&')]));

/** Rows as a page holds them, from the renderer's own markup. */
const page = (...rows: string[]) => {
  const built = rows.map((html) => {
    const control = standIn(attrsOf(/<(?:select|div)[^>]*data-var-key=[^>]*>/.exec(html)![0]));
    control.value = /<option value="([^"]*)" selected>/.exec(html)?.[1] ?? '';
    const said: StandIn[] = [];
    return Object.assign(standIn(attrsOf(/<div class="var-row[^>]*>/.exec(html)![0])), {
      control,
      said,
      querySelector: () => control,
      append: (note: StandIn) => { said.push(note); },
      ownerDocument: { createElement: () => standIn() },
    });
  });
  return { rows: built, root: { querySelectorAll: () => built } as unknown as Element };
};
const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
const ticks = (html: string): Array<[string, boolean]> => [...html.matchAll(/data-option="([^"]*)"\s+(checked)?/g)]
  .map((match) => [match[1]!, match[2] !== undefined]);

describe('the rows of a form, filled', () => {
  it('one project: the list by title, the held one still chosen, and nothing saved for the owner', async () => {
    const { root, rows: [first] } = page(drawn('project_ref', one, site.id));
    const onChange = vi.fn();
    wireProjectVariables(root, { callers: { list: async () => choices }, onChange });
    await settled();
    expect(first!.control.innerHTML).toContain(`<option value="${site.id}" selected>Website relaunch</option>`);
    expect(first!.control.value).toBe(site.id);
    expect(onChange).not.toHaveBeenCalled();
    expect(first!.said).toEqual([]);
  });

  it('the only project is chosen and saved where one is needed; a setting for several is left alone', async () => {
    const { root, rows: [first, second] } = page(drawn('project_ref', one), drawn('project_refs', several));
    const onChange = vi.fn();
    wireProjectVariables(root, { callers: { list: async () => ({ projects: [garden], total: 1 }) }, onChange });
    await settled();
    expect(onChange.mock.calls).toEqual([['project_ref', garden.id]]);
    expect(first!.control.value).toBe(garden.id);
    expect(ticks(second!.control.innerHTML)).toEqual([[garden.id, false]]);
  });

  it('several: a box each, the held ones ticked, also the one that is gone', async () => {
    const { root, rows: [first] } = page(drawn('project_refs', several, ['p-gone', garden.id]));
    wireProjectVariables(root, { callers: { list: async () => choices }, onChange: vi.fn() });
    await settled();
    expect(ticks(first!.control.innerHTML)).toEqual([['p-gone', true], [garden.id, true], [site.id, false], [move.id, false]]);
    expect(first!.control.innerHTML).toContain('Missing project — p-gone');
  });

  it('with no project yet: says so in the list, and below it where to add one', async () => {
    const { root, rows: [first, second] } = page(drawn('project_ref', one), drawn('project_refs', several));
    wireProjectVariables(root, { callers: { list: async () => none }, onChange: vi.fn() });
    await settled();
    expect(first!.control.innerHTML).toBe(`<option value="" selected>${NO_PROJECT_YET}</option>`);
    expect(second!.control.innerHTML).toBe(`<p class="var-help">${NO_PROJECT_YET}</p>`);
    for (const { said } of [first!, second!]) expect(said.map((note) => note.textContent)).toEqual([ADD_A_PROJECT]);
  });

  it('says below the list when there are more', async () => {
    const { root, rows } = page(drawn('project_ref', one), drawn('project_refs', several));
    wireProjectVariables(root, { callers: { list: async () => ({ ...choices, total: 1240 }) }, onChange: vi.fn() });
    await settled();
    for (const { said } of rows) {
      expect(said.map((note) => note.textContent)).toEqual([projectsNote({ ...choices, total: 1240 })]);
    }
  });

  it('⛔ a list that cannot load leaves a text box with what was held, and says what goes in it', async () => {
    const { root, rows: [first, second] } = page(
      drawn('project_ref', one, site.id), drawn('project_refs', several, [site.id, garden.id]));
    const onChange = vi.fn();
    wireProjectVariables(root, { callers: { list: async () => { throw new Error('offline'); } }, onChange });
    await settled();
    const box = first!.control.replacedBy!;
    expect(box).toMatchObject({ type: 'text', id: first!.control.id, value: site.id });
    expect([...box.attrs]).toEqual([['data-var-key', 'project_ref'], ['data-var-type', 'project']]);
    const list = second!.control.replacedBy!;
    expect(list).toMatchObject({ type: 'text', value: `${site.id}, ${garden.id}` });
    expect(Object.fromEntries(list.attrs)).toMatchObject({ 'data-var-key': 'project_refs', [LIST_VARIABLE_ATTR]: 'text' });
    expect(list.attrs.get('aria-labelledby')).toBe(second!.control.attrs.get('aria-labelledby'));
    expect(first!.said[0]!.textContent).toBe('Recued could not list your projects, so this box takes a project\'s ID. '
      + 'Close this and open it again to choose from a list.');
    expect(second!.said[0]!.textContent).toContain("this box takes projects' IDs, separated by commas.");
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a list that already loaded fills at once; a form that is gone is left alone', async () => {
    const at = page(drawn('project_ref', one));
    wireProjectVariables(at.root, { callers: { list: async () => choices, loaded: () => choices }, onChange: vi.fn() });
    expect(at.rows[0]!.control.innerHTML).toContain('Website relaunch');

    const gone = page(drawn('project_ref', one));
    const onChange = vi.fn();
    wireProjectVariables(gone.root, { callers: { list: async () => ({ projects: [garden], total: 1 }) }, onChange }).destroy();
    await settled();
    expect(gone.rows[0]!.control.innerHTML).toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the two forms', () => {
  const variables = { project_ref: one, project_refs: several };
  const entry = {
    recipe_id: 'mail-meeting-briefing',
    publisher_id: 'recued-core',
    version: 1,
    recipe_hash: 'h',
    recipe: {
      recipe_id: 'mail-meeting-briefing',
      version: 1,
      metadata: { name: 'Mail the briefing', description: 'x', author: 'test', supported_platforms: [] },
      variables,
      output: { sidebar: [] },
    },
    project_settings: settings,
    source: 'bundled',
    installed_at: 0,
  } as unknown as ServerRecipeListEntry;
  const list = /<select[^>]*data-var-key="project_ref"[^>]*data-var-type="project"/;
  const grid = /<div[^>]*var-multi-grid--titles[^>]*data-var-key="project_refs"/;

  it('the run window offers the lists where the host can list projects, and the text boxes where it cannot', () => {
    const state = { ...initialRunModalState('run', '0 9 * * *'), schedules: [], triggers: [] } as never;
    const caps = { canExecute: true, canSchedule: true, canTrigger: true };
    const html = renderRunModal(state, entry, { ...caps, canPickProjects: true });
    expect(html).toMatch(list);
    expect(html).toMatch(grid);
    const without = renderRunModal(state, entry, caps);
    expect(without).toMatch(/<input[^>]*data-var-key="project_ref"/s);
    expect(without).toMatch(/<input[^>]*data-var-key="project_refs"/s);
    const older = renderRunModal(state, { ...entry, project_settings: undefined } as never, { ...caps, canPickProjects: true });
    expect(older).toMatch(/<input[^>]*data-var-key="project_ref"/s);
  });

  it('the settings form does too, with what is saved waiting in the list', () => {
    const open = (projects?: { settings: ProjectSetting[]; callers: ProjectVariableCallers }) => {
      const made: Array<{ innerHTML: string; textContent: string }> = [];
      const element = () => {
        const el = { ...standIn(), appendChild: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, remove: () => undefined };
        made.push(el as never);
        return el;
      };
      wireConfigEditorOverlay({
        document: {
          body: element(), head: { querySelector: () => null, appendChild: () => undefined }, activeElement: null,
          createElement: element, addEventListener: () => undefined, removeEventListener: () => undefined,
        } as unknown as Document,
        title: 'Settings', confirmLabel: 'Save', variables, currentOverlay: { project_ref: site.id }, onConfirm: vi.fn(),
        ...(projects !== undefined ? { projects } : {}),
      });
      return made.map((el) => `${el.innerHTML}${el.textContent}`).join('\n');
    };
    const html = open({ settings, callers: { list: async () => choices } });
    expect(html).toMatch(list);
    expect(html).toContain(`<option value="${site.id}" selected>${PROJECTS_LOADING}</option>`);
    expect(html).toMatch(grid);
    expect(html).toContain('.var-multi-grid.var-multi-grid--titles {');
    expect(open()).toMatch(/<input[^>]*data-var-key="project_ref"/s);
  });
});
