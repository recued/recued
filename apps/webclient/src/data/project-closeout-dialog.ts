import { formatClientDateTime } from '@recued/ui-shared';
import {
  RECUED_BUILTIN_SOURCE_ID,
  type Project,
  type ProjectCloseoutApplyRequest,
  type ProjectCloseoutDestination,
  type ProjectCloseoutHistory,
  type ProjectCloseoutHistoryRequest,
  type ProjectCloseoutItem,
  type ProjectCloseoutReceipt,
  type ProjectCloseoutRecordedItem,
  type ProjectCloseoutReview,
  type ProjectCloseoutReviewRequest,
  type WorkEntityGetRpcRequest,
  type WorkEntityGetRpcResponse,
  type WorkEntityListRpcRequest,
  type WorkEntityListRpcResponse,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ProjectCloseoutCallers {
  review(args: ProjectCloseoutReviewRequest): Promise<ProjectCloseoutReview>;
  apply(args: ProjectCloseoutApplyRequest): Promise<ProjectCloseoutReceipt>;
  history(args: ProjectCloseoutHistoryRequest): Promise<ProjectCloseoutHistory>;
}

type Reader = (args: WorkEntityGetRpcRequest) => Promise<WorkEntityGetRpcResponse>;
type ProjectList = (args: WorkEntityListRpcRequest) => Promise<WorkEntityListRpcResponse>;
type Item = ProjectCloseoutItem | ProjectCloseoutRecordedItem;

export const createProjectCloseoutDialog = (doc: Document, callers?: ProjectCloseoutCallers) => {
  let active: { current: () => boolean; close: (restoreFocus: boolean) => void } | undefined;
  return {
    isOpen: () => active !== undefined,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(options: {
      project: Project;
      current: () => boolean;
      listProjects?: ProjectList;
      get: Reader;
      openItem: (item: Item, response: WorkEntityGetRpcResponse) => void;
      completed: (receipt: ProjectCloseoutReceipt) => void;
      restoreFocus: () => void;
    }) {
      if (!callers || active) return;
      const { project, current } = options;
      const address = { project_id: project.id, project_created_at: project.created_at };
      const initiallyOpen = project.state === 'active' || project.state === 'paused';
      const dialog = doc.createElement('dialog');
      dialog.className = 'project-closeout-dialog';
      dialog.setAttribute('aria-labelledby', 'project-closeout-title');
      dialog.innerHTML = `
        <style>${STYLES}</style>
        <header><h2 id="project-closeout-title" tabindex="-1"></h2><p data-project></p></header>
        <div class="project-closeout-body">
          <section class="project-closeout-summary" aria-label="Closeout summary">
            <p data-summary role="status"></p>
            <ul data-warnings hidden></ul>
            <div class="project-closeout-actions">
              <button type="button" data-history hidden>Past closeouts</button>
              <button type="button" data-review hidden>Review open work</button>
              <button type="button" data-latest hidden>Latest closeout</button>
              <button type="button" data-previous hidden>Previous closeout</button>
            </div>
            <div data-destination hidden>
              <label>Move selected tasks to <select data-projects><option value="">Choose a project</option></select></label>
              <button type="button" data-more-projects hidden>Load more projects</button>
              <p data-project-status role="status"></p>
            </div>
          </section>
          <section class="project-closeout-work" aria-label="Project work">
            <ul class="project-closeout-items" data-items></ul>
            <button type="button" data-more hidden>Load more work</button>
          </section>
        </div>
        <footer>
          <p data-error role="alert" tabindex="-1" hidden></p>
          <div class="project-closeout-actions">
            <button type="button" data-refresh hidden>Refresh review</button>
            <button type="button" data-cancel>Cancel</button>
            <button type="button" data-apply class="project-closeout-submit" disabled>Complete project</button>
          </div>
        </footer>`;
      const find = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
      const title = find('h2'), projectText = find('[data-project]'), summary = find('[data-summary]');
      const warnings = find('[data-warnings]'), list = find('[data-items]'), error = find('[data-error]');
      const historyButton = find<HTMLButtonElement>('[data-history]'), reviewButton = find<HTMLButtonElement>('[data-review]');
      const latest = find<HTMLButtonElement>('[data-latest]'), previous = find<HTMLButtonElement>('[data-previous]');
      const cancel = find<HTMLButtonElement>('[data-cancel]'), applyButton = find<HTMLButtonElement>('[data-apply]');
      const refresh = find<HTMLButtonElement>('[data-refresh]'), more = find<HTMLButtonElement>('[data-more]');
      const destination = find('[data-destination]'), select = find<HTMLSelectElement>('[data-projects]');
      const moreProjects = find<HTMLButtonElement>('[data-more-projects]'), projectStatus = find('[data-project-status]');
      const selected = new Set<string>();
      const destinations = new Map<string, ProjectCloseoutDestination>();
      let view: 'review' | 'history' = initiallyOpen ? 'review' : 'history';
      let review: ProjectCloseoutReview | undefined;
      let history: ProjectCloseoutHistory | undefined;
      let historyId: string | undefined;
      let latestId: string | undefined;
      let saved: ProjectCloseoutReceipt | undefined;
      let request: ProjectCloseoutApplyRequest | undefined;
      let busy = false, loadingProjects = false, needsRefresh = false, completed = false;
      let projectOffset = 0;
      let projectPagesRemain = true;
      const owner = { current, close(restore: boolean) {
        if (active !== owner) return;
        active = undefined;
        dialog.close();
        dialog.remove();
        if (restore && current()) options.restoreFocus();
      } };
      const alive = () => active === owner && current();
      const message = (text: string) => {
        error.textContent = text;
        error.hidden = !text;
      };
      const update = () => {
        const showingReview = view === 'review';
        const locked = busy || request !== undefined;
        title.textContent = showingReview ? 'Close out project' : 'Project closeout record';
        projectText.textContent = project.title;
        cancel.disabled = busy && request !== undefined;
        cancel.textContent = showingReview ? 'Cancel' : 'Close';
        applyButton.hidden = !showingReview;
        applyButton.disabled = busy || loadingProjects || needsRefresh || !review || selected.size > 0 && !destinations.has(select.value);
        applyButton.textContent = busy && request ? 'Completing…' : request ? 'Retry completion' : 'Complete project';
        refresh.hidden = !needsRefresh;
        refresh.disabled = busy;
        refresh.textContent = showingReview ? 'Refresh review' : 'Retry loading record';
        historyButton.hidden = !showingReview || !review?.has_closeout;
        reviewButton.hidden = showingReview || !initiallyOpen || completed;
        latest.hidden = showingReview || !historyId || historyId === latestId;
        previous.hidden = showingReview || !history?.previous_id;
        for (const navigation of [historyButton, reviewButton, latest, previous]) navigation.disabled = locked || loadingProjects;
        more.hidden = (showingReview ? review?.next_offset : history?.next_offset) === undefined;
        more.disabled = locked || needsRefresh;
        destination.hidden = !showingReview || selected.size === 0;
        select.disabled = locked || loadingProjects || needsRefresh;
        moreProjects.hidden = !projectPagesRemain;
        moreProjects.disabled = locked || loadingProjects || needsRefresh;
        for (const input of list.querySelectorAll<HTMLInputElement>('input')) input.disabled = locked || needsRefresh;
        for (const button of list.querySelectorAll<HTMLButtonElement>('button')) button.disabled = locked;
        if (showingReview && review) {
          const tasks = review.open_task_count, commitments = review.blocking_commitment_count;
          const remaining = tasks + commitments - selected.size;
          const outcome = selected.size
            ? ` ${selected.size} selected to move. ${remaining} will stay open.`
            : remaining ? ' Open work will stay open.' : '';
          summary.textContent = `${tasks} open ${tasks === 1 ? 'task' : 'tasks'} · ${commitments} open blocking ${commitments === 1 ? 'commitment' : 'commitments'}.${outcome}`;
        }
        const receipt = history?.receipt ?? saved;
        if (!showingReview && receipt) {
          const time = formatClientDateTime(receipt.closed_at);
          summary.textContent = `Completed ${time}. ${receipt.moved_count ? `${receipt.moved_count} moved to ${receipt.destination?.title}. ` : ''}${receipt.remaining_count} left open at closeout.`;
        }
      };

      const showWarnings = (items: string[]) => {
        warnings.replaceChildren();
        for (const text of items) {
          const item = doc.createElement('li');
          item.textContent = text;
          warnings.append(item);
        }
        warnings.hidden = !items.length;
      };

      const loadProjects = async () => {
        if (!options.listProjects || loadingProjects || !projectPagesRemain || !alive()) return;
        loadingProjects = true;
        projectStatus.textContent = 'Loading projects…';
        update();
        try {
          const reply = await options.listProjects({
            kind: 'project', source_id: RECUED_BUILTIN_SOURCE_ID('project'), sync_states: ['live'], limit: 50, offset: projectOffset,
          });
          if (!alive()) return;
          for (const row of reply.entities) {
            if (row._kind !== 'project' || row.id === project.id || row.source_id !== RECUED_BUILTIN_SOURCE_ID('project')
              || row.sync_state !== 'live' || row.pending_write || row.deleted_at != null
              || row.state !== 'active' && row.state !== 'paused' || destinations.has(row.id)) continue;
            destinations.set(row.id, { id: row.id, title: row.title, created_at: row.created_at });
            const option = doc.createElement('option');
            option.textContent = row.state === 'paused' ? `${row.title} (paused)` : row.title;
            option.value = row.id;
            select.append(option);
          }
          projectOffset += reply.entities.length;
          projectPagesRemain = reply.entities.length > 0 && projectOffset < reply.total;
          projectStatus.textContent = destinations.size ? '' : projectPagesRemain ? 'Load more projects to find a destination.' : 'There are no other open local projects.';
        } catch (cause) {
          if (alive()) projectStatus.textContent = classifyRpcError(cause).copy;
        } finally {
          loadingProjects = false;
          if (alive()) update();
        }
      };

      const openItem = async (item: Item) => {
        if (busy || request || !alive()) return;
        busy = true;
        message('');
        update();
        try {
          const response = await options.get({ kind: item.kind, id: item.id });
          if (!alive()) return;
          const row = response.entity;
          if (!row || row._kind !== item.kind || row.id !== item.id || row.source_id !== item.source_id
            || row.source_record_id !== item.source_record_id || row.created_at !== item.created_at || row.deleted_at != null
            || row.sync_state === 'tombstoned' || row.sync_state === 'orphaned') {
            throw new Error('This item was removed or replaced.');
          }
          owner.close(false);
          options.openItem(item, response);
        } catch (cause) {
          if (alive()) { message(classifyRpcError(cause).copy); error.focus(); }
        } finally {
          busy = false;
          if (alive()) update();
        }
      };

      const addItems = (items: Item[]) => {
        for (const item of items) {
          const row = doc.createElement('li');
          const open = doc.createElement('button');
          open.type = 'button';
          open.textContent = item.title;
          open.addEventListener('click', () => { void openItem(item); });
          const kind = doc.createElement('small');
          kind.textContent = item.kind === 'task' ? 'Task' : 'Blocking commitment';
          if ('moved' in item) kind.textContent += item.moved ? ' · Moved' : ' · Left open';
          row.append(open, kind);
          if ('can_move' in item && item.can_move && options.listProjects) {
            const label = doc.createElement('label');
            const checkbox = doc.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.setAttribute('aria-label', `Move ${item.title}`);
            checkbox.checked = selected.has(item.id);
            checkbox.addEventListener('change', () => {
              if (checkbox.checked) selected.add(item.id);
              else selected.delete(item.id);
              update();
              if (selected.size && projectOffset === 0) void loadProjects();
            });
            label.append(checkbox, 'Move task');
            row.append(label);
          }
          list.append(row);
        }
      };

      const load = async ({ append = false, id }: { append?: boolean; id?: string } = {}) => {
        if (!alive() || busy || request) return;
        const isReview = view === 'review';
        const offset = append ? (isReview ? review?.next_offset : history?.next_offset) : undefined;
        if (append && offset === undefined) return;
        busy = true;
        needsRefresh = false;
        message('');
        if (!append) {
          list.replaceChildren();
          showWarnings([]);
          summary.textContent = 'Loading project work…';
          if (isReview) { review = undefined; selected.clear(); select.value = ''; }
          else { history = undefined; historyId = id; }
        }
        update();
        try {
          if (isReview) {
            const page = await callers.review({ ...address, offset });
            if (!alive()) return;
            if (append && review?.revision !== page.revision) throw new Error('Open work changed. Refresh the review before completing the project.');
            review = page;
            showWarnings(page.warnings);
            addItems(page.items);
          } else {
            const page = await callers.history({ ...address, id: id ?? historyId, offset });
            if (!alive()) return;
            history = page;
            historyId = page.receipt?.id;
            if (!id && !append) latestId = historyId;
            if (!page.receipt) summary.textContent = 'There is no saved closeout for this project.';
            showWarnings(page.receipt?.warnings ?? []);
            addItems(page.items);
          }
        } catch (cause) {
          if (!alive()) return;
          needsRefresh = true;
          message(classifyRpcError(cause).copy);
        } finally {
          busy = false;
          if (alive()) update();
        }
      };

      const finish = async () => {
        if (!review || busy || needsRefresh || !alive() || view !== 'review' || applyButton.disabled) return;
        const target = selected.size ? destinations.get(select.value) : undefined;
        const submitted = request ?? {
          ...address, request_id: crypto.randomUUID(), revision: review.revision, move_task_ids: [...selected], destination: target,
        };
        request = submitted;
        busy = true;
        message('');
        update();
        try {
          const receipt = await callers.apply(submitted);
          if (!alive()) return;
          if (receipt.id !== submitted.request_id || receipt.project.id !== project.id
            || receipt.project.created_at !== project.created_at || receipt.moved_count !== submitted.move_task_ids.length
            || receipt.project.state !== 'completed') throw new Error('Project completion could not be confirmed.');
          completed = true;
          saved = receipt;
          request = undefined;
          view = 'history';
          busy = false;
          options.completed(receipt);
          await load({ id: receipt.id });
          latestId = receipt.id;
        } catch (cause) {
          if (!alive()) return;
          const failure = classifyRpcError(cause);
          if (failure.code === 'resource_changed' || failure.code === 'not_found') {
            request = undefined;
            needsRefresh = true;
            destinations.clear();
            select.length = 1;
            projectOffset = 0;
            projectPagesRemain = true;
            projectStatus.textContent = '';
          } else if (failure.code === 'bad_request' || failure.code === 'unauthorized') request = undefined;
          message(request ? 'Completion could not be confirmed. Retry to use the same request.' : failure.copy);
        } finally {
          busy = false;
          if (alive()) {
            update();
            (needsRefresh ? refresh : view === 'history' ? title : applyButton).focus();
          }
        }
      };

      const dismiss = () => { if (!busy || !request) owner.close(true); };
      cancel.addEventListener('click', dismiss);
      dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
      applyButton.addEventListener('click', () => { void finish(); });
      refresh.addEventListener('click', () => { void load({ id: historyId }); });
      historyButton.addEventListener('click', () => { view = 'history'; void load(); });
      reviewButton.addEventListener('click', () => { view = 'review'; void load(); });
      latest.addEventListener('click', () => { void load(); });
      previous.addEventListener('click', () => { void load({ id: history?.previous_id }); });
      more.addEventListener('click', () => { void load({ append: true }); });
      moreProjects.addEventListener('click', () => { void loadProjects(); });
      select.addEventListener('change', update);

      active = owner;
      doc.body.append(dialog);
      dialog.showModal();
      void load();
      title.focus();
    },
  };
};

const STYLES = `
.project-closeout-dialog { width:min(42rem,calc(100% - 24px)); max-height:calc(100dvh - 24px); padding:0; overflow:hidden;
  color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:12px; }
.project-closeout-dialog[open] { display:flex; flex-direction:column; }
.project-closeout-dialog::backdrop { background:#0006; }
.project-closeout-dialog header,.project-closeout-dialog footer { flex:none; padding:12px 16px; }
.project-closeout-dialog header { border-bottom:1px solid var(--border); }
.project-closeout-dialog footer { border-top:1px solid var(--border); }
.project-closeout-dialog h2,.project-closeout-dialog p { margin:0 0 4px; overflow-wrap:anywhere; }
.project-closeout-body { padding:12px 16px; min-height:0; overflow:auto; overscroll-behavior:contain; }
.project-closeout-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
.project-closeout-dialog button,.project-closeout-dialog select { min-height:44px; padding:6px 10px; border:1px solid var(--border); border-radius:6px;
  color:inherit; background:var(--surface); font:inherit; overflow-wrap:anywhere; }
.project-closeout-dialog .project-closeout-submit { color:var(--on-accent); background:var(--accent); border-color:var(--accent); }
.project-closeout-dialog button:disabled { opacity:.56; }
.project-closeout-dialog select { margin:4px 0; display:block; width:100%; }
.project-closeout-dialog [hidden] { display:none !important; }
.project-closeout-items { list-style:none; padding:0; margin:8px 0; }
.project-closeout-items li { padding:8px 0; border-bottom:1px solid var(--border); }
.project-closeout-items button { display:block; width:100%; text-align:left; }
.project-closeout-items small { display:block; color:var(--muted); margin:4px 0; }
.project-closeout-items label { display:flex; gap:8px; align-items:center; min-height:36px; }
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  .project-closeout-dialog { width:min(64rem,calc(100% - 48px)); }
  .project-closeout-body {
    display:grid; grid-template-columns:minmax(0,1fr) minmax(17rem,31%);
    grid-template-areas:"work summary"; grid-template-rows:minmax(0,1fr);
    padding:0; overflow:hidden;
  }
  .project-closeout-work,.project-closeout-summary { min-width:0; min-height:0; overflow:auto; overscroll-behavior:contain; }
  .project-closeout-work { grid-area:work; padding:4px 16px 12px; }
  .project-closeout-summary {
    grid-area:summary; padding:16px; border-inline-start:1px solid var(--border); background:var(--surface-sunk);
  }
  .project-closeout-summary [data-summary] { font-weight:550; }
  .project-closeout-summary [data-warnings] {
    margin:12px 0; padding-inline-start:18px; color:var(--fg-muted); font-size:.875rem; overflow-wrap:anywhere;
  }
  .project-closeout-summary .project-closeout-actions { justify-content:flex-start; }
  .project-closeout-summary [data-destination] { margin-block-start:16px; }
  .project-closeout-items { margin:0 0 8px; }
  .project-closeout-items li {
    display:grid; grid-template-columns:minmax(0,1fr) minmax(0,8.75rem) 7rem;
    align-items:center; gap:12px; padding:5px 0;
  }
  .project-closeout-items button { border-color:transparent; background:transparent; color:var(--accent); font-weight:550; }
  .project-closeout-items button:is(:hover,:focus-visible) { border-color:var(--border); background:var(--surface-sunk); }
  .project-closeout-items small { margin:0; overflow-wrap:anywhere; }
  .project-closeout-items label { min-height:44px; }
}
`;
