import type {
  CollectionRecord, Project, ProjectConversationAddress, ProjectConversationCursor, ProjectConversationLink,
  ProjectConversationLinkRequest, ProjectConversationMailRef, ProjectConversationsListRequest, ProjectConversationsPage,
  ProjectConversationUnlinkRequest, WorkEntityGetRpcResponse, WorkEntitySearchRpcRequest, WorkEntitySearchRpcResponse,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { createTaskBulkProjectPicker } from './task-bulk-projects.js';

export interface ProjectConversationCallers {
  list(args: ProjectConversationsListRequest): Promise<ProjectConversationsPage>;
  link(args: ProjectConversationLinkRequest): Promise<{ link_id: string }>;
  unlink(args: ProjectConversationUnlinkRequest): Promise<{ removed: boolean }>;
}
type ProjectIdentity = Pick<Project, 'id' | 'source_id' | 'created_at' | 'title'>;
export type ProjectConversationOpen = { email: ProjectConversationMailRef; record: CollectionRecord };
const addressOf = (project: ProjectIdentity): ProjectConversationAddress => ({
  project_id: project.id, project_source_id: project.source_id, project_created_at: project.created_at,
});
const readError = (cause: unknown): string => classifyRpcError(cause).code === 'unknown_method'
  ? 'Project conversations are unavailable on this server.' : humanizeRpcError(cause);

const button = (doc: Document, label: string, action: () => void): HTMLButtonElement => {
  const control = doc.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', action);
  return control;
};

export const openLinkConversationToProject = (
  doc: Document, email: ProjectConversationMailRef,
  opts: {
    search(args: WorkEntitySearchRpcRequest): Promise<WorkEntitySearchRpcResponse>;
    get(args: { kind: 'project'; id: string }): Promise<WorkEntityGetRpcResponse>;
    link: ProjectConversationCallers['link'];
    signal: AbortSignal;
  },
): Promise<string | null> => {
  const ui = createFilePickerDialog<string>(doc, 'Link conversation to project', opts.signal);
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.hidden = true;
  const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.hidden = true;
  const search = doc.createElement('div');
  let selected: string | null = null, busy = false;
  const pick = createTaskBulkProjectPicker({
    search: opts.search, picker: { id: 'link-mail-project', label: 'Search projects', focusAttr: 'data-link-mail-project-focus' },
    choose: value => {
      selected = value?.id ?? null;
      submit.disabled = busy || selected === null;
      error.hidden = true;
    },
  });
  const submit = button(doc, 'Link conversation', () => { void link(); });
  submit.disabled = true;
  const link = async () => {
    if (busy || !selected || !ui.alive()) return;
    const id = selected;
    busy = true; error.hidden = true; status.hidden = false; status.textContent = 'Linking conversation…';
    ui.cancel.disabled = submit.disabled = true;
    try {
      const { entity } = await opts.get({ kind: 'project', id });
      if (!ui.alive()) return;
      if (entity?._kind !== 'project' || entity.id !== id || entity.deleted_at != null
        || entity.sync_state !== 'live' || entity.pending_write) throw new Error('This project is unavailable for linking. Choose a current project.');
      if (selected !== id) return;
      await opts.link({ ...addressOf(entity), email });
      if (ui.alive()) ui.close(entity.title.trim() || 'Untitled project');
    } catch (cause) {
      if (ui.alive()) { error.textContent = readError(cause); error.hidden = false; }
    } finally {
      busy = false;
      if (ui.alive()) {
        ui.cancel.disabled = false; submit.disabled = !selected; status.hidden = true;
      }
    }
  };
  search.innerHTML = pick.render(null);
  ui.body.append(search, status, error);
  ui.actions.append(submit);
  ui.show();
  if (ui.alive()) {
    pick.mount(search, null);
    search.querySelector<HTMLInputElement>('[data-ref-picker-input]')?.focus();
  }
  return ui.result.finally(pick.reset);
};

export const openProjectConversationsDialog = (
  doc: Document, project: ProjectIdentity,
  opts: {
    callers: ProjectConversationCallers;
    prepareOpen(email: ProjectConversationMailRef): Promise<CollectionRecord>;
    signal: AbortSignal;
  },
): Promise<ProjectConversationOpen | null> => {
  const address = addressOf(project);
  const ui = createFilePickerDialog<ProjectConversationOpen>(doc, 'Project conversations', opts.signal);
  const title = doc.createElement('p'); title.textContent = project.title;
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.hidden = true;
  const rows = doc.createElement('ul'); rows.setAttribute('aria-label', 'Linked conversations');
  rows.className = 'file-options';
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const entries = new Map<string, ProjectConversationLink>();
  let next: ProjectConversationCursor | undefined;
  let canEdit = false, busy = false;
  const more = button(doc, 'Load more conversations', () => { if (next) void load(next); });
  const refresh = button(doc, 'Refresh conversations', () => { void load(); });

  const update = () => {
    ui.body.setAttribute('aria-busy', String(busy));
    for (const control of rows.querySelectorAll<HTMLButtonElement>('button')) control.disabled = busy;
    refresh.disabled = more.disabled = busy;
    more.hidden = !next;
  };
  const work = async (message: string, run: () => Promise<void>, writing = false) => {
    if (!ui.alive() || busy) return;
    busy = true; ui.cancel.disabled = writing; error.hidden = true; status.textContent = message; update();
    try { await run(); }
    catch (cause) {
      if (ui.alive()) { status.textContent = ''; error.textContent = readError(cause); error.hidden = false; }
    } finally { busy = false; if (ui.alive()) { ui.cancel.disabled = false; update(); } }
  };
  const draw = () => {
    rows.replaceChildren(...[...entries.values()].map(entry => {
      const row = doc.createElement('li');
      const latest = entry.latest;
      const name = latest?.subject.trim() || (latest ? 'Untitled conversation' : 'Conversation unavailable');
      const heading = doc.createElement('strong'); heading.textContent = name;
      const metadata = doc.createElement('div');
      metadata.textContent = latest ? [entry.mailbox_slug, latest.sender_name || latest.from, date.format(latest.received_at),
        ...(latest.unread ? ['Unread'] : [])].filter(Boolean).join(' · ') : entry.mailbox_slug;
      row.append(heading, metadata);
      if (latest) {
        if (latest.snippet) {
          const excerpt = doc.createElement('div'); excerpt.textContent = latest.snippet; row.append(excerpt);
        }
        const open = button(doc, 'Open conversation', () => {
          void work('Opening conversation…', async () => {
            const record = await opts.prepareOpen(latest.email);
            if (ui.alive()) ui.close({ email: latest.email, record });
          });
        });
        open.setAttribute('aria-label', `Open conversation ${name}`);
        row.append(open);
      }
      if (canEdit) {
        const unlink = button(doc, 'Remove link', () => {
          void work('Removing link…', async () => {
            await opts.callers.unlink({ ...address, link_id: entry.link_id });
            if (!ui.alive()) return;
            entries.delete(entry.link_id); draw(); status.textContent = 'Conversation link removed.';
            refresh.disabled = false; refresh.focus();
          }, true);
        });
        unlink.setAttribute('aria-label', `Remove link to ${name}`);
        row.append(unlink);
      }
      return row;
    }));
    status.textContent = entries.size ? 'Showing conversations from synced mail.' : 'No conversations linked yet.';
    update();
  };
  const load = (before?: ProjectConversationCursor) => work('Loading conversations…', async () => {
    const page = await opts.callers.list({ ...address, ...(before ? { before } : {}) });
    if (!ui.alive()) return;
    if (!before) entries.clear();
    for (const entry of page.conversations) entries.set(entry.link_id, entry);
    canEdit = page.can_edit; next = page.next_cursor;
    draw();
  });

  ui.cancel.textContent = 'Close';
  ui.body.append(title, status, error, rows, more);
  ui.actions.append(refresh);
  ui.show();
  if (ui.alive()) { ui.cancel.focus(); void load(); }
  return ui.result;
};
