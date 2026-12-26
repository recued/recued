/** A setting that holds one of the owner's projects, or several: the run window
 *  and the settings form offer the projects by title, where they asked for a
 *  long id that the app shows on no page. Which settings these are is read from
 *  the recipe's steps (`recipeProjectSettings`).
 *
 *  `renderVariableWidget` draws the row: a `<select>` for one project, check
 *  boxes for several. What the setting holds waits in the row until the list
 *  loads, so no value is lost to a slow list. This fills it. How each project
 *  reads, what is offered, and what a row starts on are pure functions, so a
 *  test needs no DOM.
 *
 *  The only project is chosen for the owner where the only mailbox is
 *  (`mailbox-variable.ts`): in a setting that must hold one and holds none.
 *  Never in one that holds several: which projects belong together is the
 *  owner's answer. */

import { PROJECT_STATE_LIST_ORDER, type Project } from '@recued/contracts';

import { e } from './template.js';
import {
  LIST_VARIABLE_ATTR,
  PROJECT_OPTIONAL_ATTR,
  PROJECT_VARIABLE_ATTR,
  PROJECTS_HELD_ATTR,
  projectPlaceholder,
  renderChoiceBoxes,
} from './variable-widgets.js';
import { projectStatusLabel } from './work-entity-page/project-overview.js';

/** One of the owner's projects, as a setting offers it. The setting holds its `id`. */
export type ProjectChoice = Pick<Project, 'id' | 'title' | 'state' | 'work_hold_at' | 'created_at'> & {
  /** Where one that is not made in Recued comes from, as its page says it: "Projects from acme". Absent for the owner's own. */
  readonly from?: string;
};

export interface ProjectChoices {
  readonly projects: readonly ProjectChoice[];
  /** How many there are in all. The server lists the ones last worked on, up
   *  to a limit, so this can be more than `projects`. */
  readonly total: number;
}

export interface ProjectVariableCallers {
  /** The owner's projects. */
  readonly list: () => Promise<ProjectChoices>;
  /** The same, once they have loaded: a surface that paints its rows again
   *  fills them at once, and the box in focus keeps the focus. */
  readonly loaded?: () => ProjectChoices | undefined;
}

export interface ProjectOption {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

/** What a row is that holds one project: whether it may be left empty, and the
 *  id it holds. */
export interface ProjectRow {
  readonly optional: boolean;
  readonly value: string;
}

/** Titles need more room than a week's days, and a long list scrolls in a box
 *  of its own, its ninth line half shown so that it is seen to go on. */
export const PROJECT_LIST_STYLES = `
.var-multi-grid.var-multi-grid--titles {
  box-sizing: border-box;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: 0 12px;
  max-height: 308px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow-y: auto;
}
.var-multi-grid--titles > .var-help { margin: 9px 0; }
.var-multi-grid--titles .var-multi-opt { box-sizing: border-box; padding: 3px 0; }
.var-multi-grid--titles .var-multi-opt > span { min-width: 0; overflow-wrap: anywhere; }
`;

/** Said where there is no project to choose: in the list, and below it, since a
 *  list on a phone cuts a longer line off. */
export const NO_PROJECT_YET = 'No project yet';
export const ADD_A_PROJECT = 'Add one under Data → Projects.';

const byTitle = (project: ProjectChoice): string => {
  const status = projectStatusLabel(project);
  return `${project.title.trim() || 'Untitled project'}${status === 'Active' ? '' : ` (${status.toLowerCase()})`}${
    project.from === undefined ? '' : ` · ${project.from}`}`;
};
const byDay = (project: ProjectChoice): string =>
  `${byTitle(project)}, created ${new Date(project.created_at).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;
const byId = (project: ProjectChoice): string => `${byDay(project)} (…${project.id.slice(-6)})`;

/** Each project as it reads in a list: by its title, the active ones first. One
 *  that is not active says so, and one of a connected service says where it is
 *  from. Where two would read the same, each says the day it was created too,
 *  and, created on one day, how its id ends. */
export const projectLines = (
  projects: readonly ProjectChoice[],
): Array<{ readonly value: string; readonly label: string }> => {
  const sorted = [...projects].sort((a, b) =>
    PROJECT_STATE_LIST_ORDER[a.state] - PROJECT_STATE_LIST_ORDER[b.state]
    || a.title.localeCompare(b.title) || a.created_at - b.created_at);
  let labels = sorted.map(byTitle);
  for (const closer of [byDay, byId]) {
    const seen = new Map<string, number>();
    for (const label of labels) seen.set(label, (seen.get(label) ?? 0) + 1);
    labels = labels.map((label, index) => (seen.get(label)! > 1 ? closer(sorted[index]!) : label));
  }
  return sorted.map((project, index) => ({ value: project.id, label: labels[index]! }));
};

const listsAll = ({ projects, total }: ProjectChoices): boolean => total <= projects.length;

/** A held id that is not in the list, said as it is: its project is gone, or
 *  the list does not reach it. */
const heldElsewhere = (choices: ProjectChoices, id: string): string =>
  `${listsAll(choices) ? 'Missing project' : 'Not in this list'} — ${id}`;

/** What the list of a setting for one project offers. A held id stays, also
 *  when its project is gone: a save would lose it. With nothing held the first
 *  line asks, or says that there is no project yet. */
export const projectOptions = (choices: ProjectChoices, row: ProjectRow): ProjectOption[] => {
  const options = projectLines(choices.projects).map((line) => ({ ...line, selected: line.value === row.value }));
  if (row.value === '') {
    const first = options.length === 0 ? NO_PROJECT_YET : projectPlaceholder(row.optional);
    return [{ value: '', label: first, selected: true }, ...options];
  }
  if (!options.some((option) => option.selected)) {
    options.unshift({ value: row.value, label: heldElsewhere(choices, row.value), selected: true });
  }
  return row.optional ? [{ value: '', label: projectPlaceholder(true), selected: false }, ...options] : options;
};

/** The check boxes of a setting for several projects: the held ids whose
 *  project is not in the list first, ticked, then every project. */
export const projectBoxes = (choices: ProjectChoices, held: readonly string[]): ProjectOption[] => {
  const lines = projectLines(choices.projects);
  const listed = new Set(lines.map((line) => line.value));
  return [
    ...[...new Set(held)].filter((id) => !listed.has(id))
      .map((id) => ({ value: id, label: heldElsewhere(choices, id), selected: true })),
    ...lines.map((line) => ({ ...line, selected: held.includes(line.value) })),
  ];
};

/** The project a row starts on when it must hold one and holds none: the only
 *  one there is. `null` otherwise. */
export const projectPrefill = (choices: ProjectChoices, row: ProjectRow): string | null =>
  row.value === '' && !row.optional && choices.total === 1 ? choices.projects[0]?.id ?? null : null;

/** Said below a list with no project in it, or without every project. */
export const projectsNote = (choices: ProjectChoices): string | null => {
  if (choices.total === 0) return ADD_A_PROJECT;
  return listsAll(choices)
    ? null
    : `Only the ${choices.projects.length.toLocaleString()} projects last worked on are listed. You have ${choices.total.toLocaleString()}.`;
};

/** The list read once, for a surface that paints its rows more than once (the
 *  run window). */
export const memoProjectCallers = (callers: ProjectVariableCallers): ProjectVariableCallers => {
  let list: Promise<ProjectChoices> | undefined;
  let loaded: ProjectChoices | undefined;
  return {
    list: () => (list ??= callers.list().then((choices) => (loaded = choices))),
    loaded: () => loaded,
  };
};

export interface ProjectVariablesHandle {
  destroy(): void;
}

/** Fill every project row under `root` from the owner's projects, and start one
 *  that must hold a project, and holds none, on the only one (`onChange`, so
 *  the form saves it). A list that cannot load turns its rows into text boxes
 *  holding what they held, and says what goes in them. */
export const wireProjectVariables = (
  root: Element,
  opts: {
    readonly callers: ProjectVariableCallers;
    readonly onChange: (key: string, project_id: string) => void;
  },
): ProjectVariablesHandle => {
  if (typeof root.querySelectorAll !== 'function') return { destroy: () => undefined };
  const rows = Array.from(root.querySelectorAll<HTMLElement>(`[${PROJECT_VARIABLE_ATTR}]`));
  if (rows.length === 0) return { destroy: () => undefined };
  let destroyed = false;

  /** A row's control: the list, or the grid of check boxes. */
  const controlOf = (row: HTMLElement): HTMLElement | null => row.querySelector<HTMLElement>('[data-var-key]');
  /** The ids a row for several holds; `null` for a row that holds one. */
  const heldBy = (row: HTMLElement): string[] | null => {
    const held = row.getAttribute(PROJECTS_HELD_ATTR);
    return held === null ? null : JSON.parse(held) as string[];
  };
  const say = (row: HTMLElement, text: string): void => {
    const note = row.ownerDocument.createElement('p');
    note.className = 'var-help';
    note.textContent = text;
    row.append(note);
  };

  const fill = (choices: ProjectChoices): void => {
    for (const row of rows) {
      const control = controlOf(row);
      const key = row.getAttribute(PROJECT_VARIABLE_ATTR);
      if (control === null || key === null) continue;
      const held = heldBy(row);
      if (held !== null) {
        const boxes = projectBoxes(choices, held);
        control.innerHTML = boxes.length === 0
          ? `<p class="var-help">${e(NO_PROJECT_YET)}</p>`
          : renderChoiceBoxes(key, control.id, boxes);
      } else {
        const select = control as HTMLSelectElement;
        const optional = row.hasAttribute(PROJECT_OPTIONAL_ATTR);
        const start = projectPrefill(choices, { optional, value: select.value });
        const value = start ?? select.value;
        select.innerHTML = projectOptions(choices, { optional, value })
          .map((option) => `<option value="${e(option.value)}"${option.selected ? ' selected' : ''}>${e(option.label)}</option>`)
          .join('');
        select.value = value;
        if (start !== null) opts.onChange(key, start);
      }
      const note = projectsNote(choices);
      if (note !== null) say(row, note);
    }
  };

  const asTextBoxes = (): void => {
    for (const row of rows) {
      const control = controlOf(row);
      if (control === null || typeof row.ownerDocument?.createElement !== 'function') continue;
      const held = heldBy(row);
      const input = row.ownerDocument.createElement('input');
      input.type = 'text';
      input.id = control.id;
      input.value = held === null ? (control as HTMLSelectElement).value : held.join(', ');
      input.setAttribute('data-var-key', control.getAttribute('data-var-key') ?? '');
      input.setAttribute('data-var-type', 'project');
      const named = control.getAttribute('aria-labelledby');
      if (named !== null) input.setAttribute('aria-labelledby', named);
      if (held !== null) input.setAttribute(LIST_VARIABLE_ATTR, 'text');
      control.replaceWith(input);
      say(row, `Recued could not list your projects, so this box takes ${
        held === null ? "a project's ID" : "projects' IDs, separated by commas"}. Close this and open it again to choose from a list.`);
    }
  };

  const ready = opts.callers.loaded?.();
  if (ready !== undefined) fill(ready);
  else {
    void opts.callers.list().then(
      (choices) => { if (!destroyed) fill(choices); },
      () => { if (!destroyed) asTextBoxes(); },
    );
  }
  return { destroy: () => { destroyed = true; } };
};
