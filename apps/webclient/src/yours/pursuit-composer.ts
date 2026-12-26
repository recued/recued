import { isAssetDate, workEntityIdFromIdempotencyKey, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { yoursNode } from './yours-view.js';

export const PURSUIT_TASK_PAGE_SIZE = 6;
type Kind = 'milestone' | 'task';
type Submission = { title: string; on?: string; key: string };
interface Draft {
  text: string;
  date: string;
  selection?: [number, number, 'forward' | 'backward' | 'none'];
  pending?: { submission: Submission; check: boolean };
  error?: string;
  saved?: { id: string; title: string };
}

export const pursuitWorkOwner = (asset: YoursSnapshot['assets'][number]) =>
  JSON.stringify([asset.id, asset.source_id, asset.created_at]);
const emptyDraft = (): Draft => ({ text: '', date: '' });
export const pursuitWork = (owner: string) => ({
  owner,
  milestone: emptyDraft(),
  task: emptyDraft(),
  milestoneOpen: false,
  offset: 0,
  revealTask: undefined as string | undefined,
});
export type PursuitWork = ReturnType<typeof pursuitWork>;
export const hasPursuitDraft = (work?: PursuitWork) => !!(work?.milestone.text || work?.milestone.date || work?.task.text);

type Options = {
  kind: Kind;
  parent: HTMLElement;
  pursuitId: string;
  work: PursuitWork;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  create(submission: Submission): Promise<string | undefined>;
  submit(save: () => Promise<{ message: string } | undefined>, focus: HTMLInputElement): void;
};

// Keep each attempted create with its form. A read after a lost reply can confirm a
// save by identity. An empty read cannot rule out a delayed write, so a manual retry
// must use the very same payload and key. Never merge two intentional identical titles.
export function mountPursuitComposer({ kind, parent, work, pursuitId, read, create, submit }: Options) {
  const draft = work[kind];
  const milestone = kind === 'milestone';
  const form = yoursNode(parent, 'form', `yours-pursuit-${kind}-add`);
  form.setAttribute('aria-label', `Add ${kind}`);
  form.id = `yours-pursuit-add-${kind}`;
  const title = yoursNode(form, 'input', '');
  title.type = 'text'; title.required = true;
  title.placeholder = milestone ? 'Milestone name' : 'Task name';
  title.setAttribute('aria-label', milestone ? 'Milestone' : 'Add a task for it');
  title.dataset.yoursFocus = `pursuit-${kind}-title`;
  if (!milestone) title.dataset.yoursPursuitTaskTitle = '';
  title.value = draft.text;
  const date = milestone ? yoursNode(form, 'input', '') : undefined;
  if (date) {
    date.type = 'date'; date.setAttribute('aria-label', 'Milestone date');
    date.dataset.yoursFocus = 'pursuit-milestone-date';
    date.value = draft.date;
  }
  const add = yoursNode(form, 'button', 'yours-primary');
  add.type = 'submit'; add.dataset.yoursFocus = `pursuit-${kind}-submit`;
  const note = yoursNode(form, 'p', 'yours-pursuit-feedback');
  note.setAttribute('role', 'status');
  note.id = `yours-${kind}-feedback`; add.setAttribute('aria-describedby', note.id);
  const another = yoursNode(form, 'button', 'yours-quiet', 'Start a new entry');
  another.type = 'button';
  const paint = (waiting?: string) => {
    title.readOnly = !!draft.pending;
    if (date) date.readOnly = !!draft.pending;
    add.textContent = draft.pending ? (draft.pending.check ? 'Check save' : `Retry ${kind}`) : `Add ${kind}`;
    another.hidden = !draft.pending || !!waiting;
    note.textContent = waiting ?? draft.error ?? (draft.saved ? `Saved “${draft.saved.title}”.` : '');
    note.hidden = !note.textContent;
    note.toggleAttribute('data-error', !!draft.error && !waiting);
  };
  const rememberSelection = () => {
    if (title.selectionStart !== null && title.selectionEnd !== null)
      draft.selection = [title.selectionStart, title.selectionEnd, title.selectionDirection ?? 'none'];
  };
  if (draft.selection) title.setSelectionRange(...draft.selection);
  title.addEventListener('select', rememberSelection);
  title.addEventListener('blur', rememberSelection);
  const changed = () => {
    if (draft.pending) return;
    if (milestone) work.milestoneOpen = true;
    draft.text = title.value; draft.date = date?.value ?? '';
    rememberSelection();
    draft.saved = undefined; draft.error = undefined; paint();
  };
  title.addEventListener('input', changed);
  date?.addEventListener('input', changed);
  date?.addEventListener('change', changed);
  another.addEventListener('click', () => {
    if (!form.ownerDocument.defaultView?.confirm('The previous save may still finish. Start a separate entry?')) return;
    draft.pending = undefined;
    title.value = ''; if (date) date.value = '';
    changed(); title.focus();
  });

  const save = async () => {
    const attempt = draft.pending?.submission ?? {
      title: title.value.trim(), on: date && isAssetDate(date.value) ? date.value : undefined,
      key: `yours:${globalThis.crypto.randomUUID()}`,
    };
    if (!attempt.title) {
      draft.error = `Enter a name for this ${kind}.`; paint(); return;
    }
    const expected = workEntityIdFromIdempotencyKey(milestone ? 'asset' : 'task', attempt.key)!;
    let saved: string | undefined;
    if (!draft.pending?.check) {
      paint('Saving…');
      try { saved = await create(attempt); }
      catch (cause) {
        const { code, copy } = classifyRpcError(cause);
        if (!draft.pending && (code === 'bad_request' || code === 'unauthorized' || code === 'forbidden')) {
          draft.error = copy; paint(); return;
        }
      }
    }
    if (!saved) {
      draft.pending = { submission: attempt, check: true }; paint('Checking the save…');
      try {
        const result = await read({ asset_id: pursuitId, ...(milestone ? {} : { pursuit_task_id: expected }), mark_shown: false });
        const current = result.assets[0];
        if (!current || pursuitWorkOwner(current) !== work.owner)
          throw new Error('Pursuit changed');
        const rows = milestone ? result.pursuit_path : result.pursuit_tasks;
        if (rows?.some(row => row.id === expected)) saved = expected;
        else {
          draft.pending.check = false;
          draft.error = `This ${kind} hasn’t appeared yet. Retry to finish the same entry.`;
        }
      } catch {
        draft.error = 'Couldn’t confirm this save. Check again before starting another entry.';
      }
      if (!saved) {
        paint();
        note.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    if (!milestone) work.revealTask = saved;
    draft.saved = { id: saved, title: attempt.title };
    draft.pending = undefined; draft.error = undefined; draft.selection = undefined;
    draft.text = ''; draft.date = '';
    title.value = ''; if (date) date.value = '';
    paint();
    return { message: '' };
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(save, title);
  });
  paint();
  return form;
}
