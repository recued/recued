import {
  calendarDayMs, dueDayIso, PROJECT_TITLE_MAX, projectCopyTaskDue,
  type Project, type ProjectCopyRequest, type ProjectCopyResult, type ProjectCopySourcePage, type ProjectCopySourceRequest,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ProjectCopyCallers {
  source(args: ProjectCopySourceRequest): Promise<ProjectCopySourcePage>;
  create(args: ProjectCopyRequest): Promise<ProjectCopyResult>;
}

type Task = ProjectCopySourcePage['tasks'][number];

export const createProjectCopyDialog = (doc: Document, callers?: ProjectCopyCallers) => {
  let editor: { current(): boolean; close(restoreFocus: boolean): void } | undefined;

  return {
    isOpen: () => editor !== undefined,
    sync() { if (editor && !editor.current()) editor.close(false); },
    dispose() { editor?.close(false); },
    open(project: Project, timeZone: string, current: () => boolean, created: (result: ProjectCopyResult) => void, restoreFocus: () => void) {
      if (editor || !callers || !current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'project-copy-dialog';
      dialog.setAttribute('aria-labelledby', 'project-copy-title');
      dialog.innerHTML = `
        <form>
          <h2 id="project-copy-title">Start from this project</h2>
          <div class="project-copy-body">
            <div class="project-copy-settings">
              <p data-original></p>
              <fieldset data-options disabled>
                <legend>New project</legend>
                <label>Project name<input name="title" maxlength="${PROJECT_TITLE_MAX}" required></label>
                <label>Target date <span>(optional)</span><input name="target" type="date" min="0001-01-01" max="9999-12-31"></label>
                <p data-date-explanation></p>
                <label class="project-copy-check"><input name="descriptions" type="checkbox"> Include task descriptions</label>
              </fieldset>
            </div>
            <section aria-label="Tasks to copy">
              <div class="project-copy-selection">
                <p data-selection role="status">Loading project tasks…</p>
                <button type="button" data-select-shown hidden></button>
              </div>
              <ul data-tasks></ul>
              <button type="button" data-more hidden>Load more tasks</button>
            </section>
          </div>
          <footer>
            <p id="project-copy-error" data-error role="alert" hidden></p>
            <div class="project-copy-actions">
              <button type="button" data-refresh aria-describedby="project-copy-error" hidden>Refresh tasks</button>
              <button type="button" data-cancel>Cancel</button>
              <button type="submit" class="project-copy-submit" aria-describedby="project-copy-error" disabled>Create project</button>
            </div>
          </footer>
        </form>`;
      const form = dialog.querySelector('form')!;
      const title = form.querySelector<HTMLInputElement>('[name=title]')!;
      const date = form.querySelector<HTMLInputElement>('[name=target]')!;
      const descriptions = form.querySelector<HTMLInputElement>('[name=descriptions]')!;
      const options = form.querySelector<HTMLFieldSetElement>('[data-options]')!;
      const list = form.querySelector<HTMLUListElement>('[data-tasks]')!;
      const sourceLabel = form.querySelector<HTMLElement>('[data-original]')!;
      const dateExplanation = form.querySelector<HTMLElement>('[data-date-explanation]')!;
      const selection = form.querySelector<HTMLElement>('[data-selection]')!;
      const selectShown = form.querySelector<HTMLButtonElement>('[data-select-shown]')!;
      const more = form.querySelector<HTMLButtonElement>('[data-more]')!;
      const refresh = form.querySelector<HTMLButtonElement>('[data-refresh]')!;
      const cancel = form.querySelector<HTMLButtonElement>('[data-cancel]')!;
      const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
      const error = form.querySelector<HTMLElement>('[data-error]')!;
      const displayTime = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
      const displayDay = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium' });
      const formatDue = (value: number): string => (dueDayIso(value) ? displayDay : displayTime).format(value);
      const rows = new Map<string, { task: Task; include: HTMLInputElement; details: HTMLElement }>();
      let original: ProjectCopySourcePage['project'] | undefined;
      let nextOffset: number | undefined;
      let reading = false, saving = false, refreshNeeded = false, supported = true;
      let request: ProjectCopyRequest | undefined;
      let preview: ProjectCopyRequest['tasks'] | undefined;
      let selectNewRows = true;
      const owner = { current, close: (focus: boolean) => {
        if (editor !== owner) return;
        editor = undefined;
        dialog.close();
        dialog.remove();
        if (focus && current()) restoreFocus();
      } };
      const alive = () => editor === owner && current();
      const fail = (message: string) => { error.textContent = message; error.hidden = !message; };
      const selected = (id: string) => rows.get(id)?.include.checked === true;
      const showPreview = () => {
        const target = date.value ? calendarDayMs(date.value) ?? undefined : undefined;
        const locked = saving || request !== undefined;
        options.disabled = !original || locked;
        for (const { task, include } of rows.values()) include.disabled = locked || reading || refreshNeeded || !task.revision;
        const available = [...rows.values()].filter(({ task }) => task.revision);
        const chosen = available.filter(({ include }) => include.checked);
        const allChosen = available.length === chosen.length;
        selectShown.hidden = available.length === 0;
        selectShown.disabled = locked || reading || refreshNeeded;
        selectShown.textContent = allChosen ? 'Clear selection' : 'Select shown tasks';
        more.hidden = nextOffset === undefined || refreshNeeded;
        more.disabled = locked || reading;
        refresh.hidden = !refreshNeeded || !supported;
        refresh.disabled = reading || locked;
        cancel.disabled = saving;
        submit.textContent = saving ? 'Creating project…' : request ? 'Retry creation' : 'Create project';
        selection.textContent = reading ? 'Loading project tasks…'
          : rows.size ? `${chosen.length} of ${rows.size} shown selected` : original ? 'No saved tasks to copy.' : '';
        dateExplanation.textContent = original?.target_completion_at === undefined || target === undefined
          ? 'A target date on each project is required to carry over task deadlines.'
          : 'Due dates are shifted by the change in target date.';
        preview = [];
        let badDeadline = false;
        for (const { task, include, details } of rows.values()) {
          if (!task.revision) { details.textContent = 'Source unavailable'; continue; }
          let due: number | undefined;
          let deadline = 'No due date';
          try {
            due = projectCopyTaskDue(task.due_at, original?.target_completion_at, target, timeZone);
            if (due !== undefined) deadline = `Due ${formatDue(due)}`;
          } catch {
            deadline = 'Deadline could not be shifted';
            if (include.checked) badDeadline = true;
          }
          const blockers = [...new Set(task.blocks_task_ids)].filter(id => id !== task.id);
          const retained = blockers.filter(selected);
          const omitted = blockers.length - retained.length;
          const dependencies = retained.length ? ` · After ${retained.map(id => rows.get(id)!.task.title).join(', ')}` : '';
          details.textContent = deadline + dependencies + (omitted && include.checked ? ` · ${omitted} prerequisite${omitted === 1 ? '' : 's'} will be left out` : '');
          if (include.checked) preview.push({ id: task.id, revision: task.revision, due_at: due });
        }
        submit.disabled = saving || (!request && (!original || reading || refreshNeeded || badDeadline || !title.value.trim() || !date.validity.valid));
      };
      const loadTasks = async (offset = 0) => {
        if (!alive() || reading || request) return;
        reading = true;
        fail('');
        showPreview();
        try {
          const page = await callers.source({ project_id: project.id, offset });
          if (!alive()) return;
          if (page.project.id !== project.id || !/^[0-9a-f]{64}$/u.test(page.project.revision)
            || !Array.isArray(page.tasks) || page.next_offset !== undefined && page.next_offset !== offset + page.tasks.length) {
            throw new Error('The server did not confirm this project. Refresh tasks to try again.');
          }
          if (offset && (original?.revision !== page.project.revision || page.tasks.some(task => rows.has(task.id)))) {
            refreshNeeded = true;
            throw new Error('The project changed while loading tasks. Refresh and review it again.');
          }
          if (!offset) {
            rows.clear();
            list.replaceChildren();
            if (!original) {
              const name = `${page.project.title} copy`;
              title.value = name.length <= PROJECT_TITLE_MAX ? name : page.project.title;
            }
            original = page.project;
            sourceLabel.textContent = `From ${page.project.title}`;
            if (page.project.target_completion_at !== undefined) {
              const target = formatDue(page.project.target_completion_at);
              sourceLabel.append(doc.createTextNode(` · Original target ${target}`));
            }
          }
          for (const task of page.tasks) {
            const row = doc.createElement('li');
            const label = doc.createElement('label');
            label.className = 'project-copy-check';
            const include = doc.createElement('input');
            include.type = 'checkbox';
            include.checked = !!task.revision && selectNewRows;
            label.append(include, doc.createTextNode(task.title));
            const details = doc.createElement('div');
            details.className = 'project-copy-task-detail';
            row.append(label, details);
            list.append(row);
            rows.set(task.id, { task, include, details });
          }
          nextOffset = page.next_offset;
          refreshNeeded = false;
        } catch (err) {
          if (!alive()) return;
          const failure = classifyRpcError(err);
          supported = failure.code !== 'unknown_method';
          if (!offset) refreshNeeded = true;
          fail(supported ? failure.copy : 'Update your Recued server to copy projects.');
        } finally {
          if (alive()) {
            reading = false;
            showPreview();
            if (!offset && original && dialog.contains(doc.activeElement) && doc.activeElement === cancel) title.focus();
          }
        }
      };
      const save = async () => {
        if (!alive() || saving || submit.disabled || !original || !preview) return;
        request ??= { project_id: original.id, revision: original.revision, request_id: crypto.randomUUID(),
          title: title.value.trim(), ...(date.value ? { target_date: date.value } : {}), time_zone: timeZone,
          include_descriptions: descriptions.checked, tasks: preview };
        const submitted = request;
        saving = true;
        fail('');
        showPreview();
        try {
          const result = await callers.create(submitted);
          if (!alive()) return;
          if (!result.project_id || result.project_id === project.id || result.task_count !== submitted.tasks.length) {
            throw new Error('Project creation could not be confirmed.');
          }
          owner.close(false);
          created(result);
        } catch (err) {
          if (!alive()) return;
          const failure = classifyRpcError(err);
          refreshNeeded = failure.code === 'resource_changed' || failure.code === 'not_found';
          if (refreshNeeded || failure.code === 'bad_request') request = undefined;
          fail(request ? 'Project creation could not be confirmed. Retry to use the same request.' : failure.copy);
        } finally {
          if (alive()) {
            saving = false;
            showPreview();
            (refreshNeeded ? refresh : submit.disabled ? cancel : submit).focus();
          }
        }
      };
      form.addEventListener('input', showPreview);
      form.addEventListener('submit', event => { event.preventDefault(); void save(); });
      cancel.addEventListener('click', () => { if (!saving) owner.close(true); });
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!saving) owner.close(true); });
      dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) owner.close(true); }
      });
      more.addEventListener('click', () => { if (nextOffset !== undefined) void loadTasks(nextOffset); });
      refresh.addEventListener('click', () => { selectNewRows = false; void loadTasks(); });
      selectShown.addEventListener('click', () => {
        const available = [...rows.values()].filter(({ task }) => task.revision);
        const includeAll = available.some(({ include }) => !include.checked);
        for (const { include } of available) include.checked = includeAll;
        showPreview();
      });
      editor = owner;
      doc.body.append(dialog);
      dialog.showModal();
      cancel.focus();
      void loadTasks();
    },
  };
};

export const PROJECT_COPY_STYLES = `
.project-copy-dialog { width:min(38rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  border:1px solid var(--border); border-radius:12px; background:var(--surface); color:var(--fg); overflow:hidden; padding:0; }
.project-copy-dialog::backdrop { background:#0006; }
.project-copy-dialog form { display:flex; flex-direction:column; max-height:calc(100dvh - 26px); }
.project-copy-dialog h2, .project-copy-dialog footer { flex:none; margin:0; padding:12px 16px; }
.project-copy-dialog h2 { font-size:1.2rem; border-bottom:1px solid var(--border); }
.project-copy-dialog footer { display:flex; align-items:center; justify-content:flex-end; gap:8px; flex-wrap:wrap; border-top:1px solid var(--border); }
.project-copy-dialog [data-error] { flex:1 1 28ch; min-width:0; margin:0; color:var(--danger,var(--fg)); overflow-wrap:anywhere; }
.project-copy-actions { display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; min-width:0; margin-inline-start:auto; }
.project-copy-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:4px 16px 14px; }
.project-copy-dialog fieldset { display:grid; gap:8px; min-width:0; margin:0; padding:10px; border:1px solid var(--border); border-radius:8px; }
.project-copy-dialog label { display:block; }
.project-copy-dialog .project-copy-check { display:flex; align-items:center; gap:8px; min-height:36px; }
.project-copy-dialog .project-copy-check input { flex:none; width:16px; height:16px; margin:0; }
.project-copy-dialog button, .project-copy-dialog input:not([type=checkbox]) { min-height:44px; box-sizing:border-box; font:inherit;
  padding:6px 10px; color:inherit; background:var(--surface); border:1px solid var(--border); border-radius:6px; }
.project-copy-dialog input:not([type=checkbox]) { display:block; margin-top:4px; width:100%; }
.project-copy-dialog button:disabled { opacity:.56; }
.project-copy-dialog [hidden] { display:none !important; }
.project-copy-dialog [data-date-explanation] { margin:0; color:var(--muted); }
.project-copy-selection { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.project-copy-dialog ul { list-style:none; margin:0 0 10px; padding:0; }
.project-copy-dialog li { border-top:1px solid var(--border); padding:4px 0 8px; }
.project-copy-task-detail { font-size:.875rem; color:var(--muted); padding-inline-start:24px; }
@media (min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  .project-copy-dialog { width:min(64rem,calc(100vw - 48px)); }
  .project-copy-body {
    display:grid;
    grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);
    align-items:start;
    gap:var(--wc-space-lg,24px);
    padding:var(--wc-space-md,16px);
  }
  .project-copy-settings { position:sticky; inset-block-start:var(--wc-space-md,16px); }
  .project-copy-settings [data-original] { margin:0 0 var(--wc-space-sm,8px); }
  .project-copy-selection { margin-block-end:var(--wc-space-sm,8px); }
  .project-copy-selection [data-selection] { margin:0; }
  .project-copy-dialog .project-copy-submit { background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
}
`;
