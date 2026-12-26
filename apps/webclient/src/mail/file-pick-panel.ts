import {
  MAIL_COMPOSE_MAX_ATTACHMENTS, type FileAttachmentSelection, type MailComposeAttachment,
  type MailConversationAttachment, type MailConversationAttachmentsRequest, type MailConversationAttachmentsResult,
  type MailConversationAttachmentSelection, type MailConversationCursor, type MailConversationScope, type MailMessageRef,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { fileRefOptionsFromMirrorResults } from '../recipes/file-ref-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { MailComposeDeps } from './mail-compose-host.js';

type MirrorFileSearchCaller = (args: { kind: 'files'; query: string; limit: number }) => Promise<{ results?: ReadonlyArray<unknown> }>;
type ConversationFilesCaller = (args: MailConversationAttachmentsRequest) => Promise<MailConversationAttachmentsResult>;
type Choice = { saved: MailComposeAttachment } | { message: MailConversationAttachmentSelection };

const composeAttachment = (file: FileAttachmentSelection): MailComposeAttachment => ({
  id: file.file_id, filename: file.filename, mime_type: file.mime_type, size_bytes: file.size,
});

export const createMailComposeFileDeps = (
  doc: Document, search: MirrorFileSearchCaller,
  conversationFiles: ConversationFilesCaller,
  getFile: (record_id: string) => Promise<FileAttachmentSelection>,
): Pick<MailComposeDeps, 'pickFiles' | 'getFiles'> => {
  const list = async (): Promise<MailComposeAttachment[]> => {
    const results = await search({ kind: 'files', query: '', limit: 50 });
    return fileRefOptionsFromMirrorResults(results.results ?? []).map(file => ({ id: file.id, filename: file.label }));
  };
  return {
    async getFiles(ids) {
      const inventory = await list().catch(() => []);
      const found = inventory.filter(file => ids.includes(file.id));
      const missing = ids.filter(id => !found.some(file => file.id === id));
      // Retained versions are absent from the library index. Look them up
      // by their exact IDs after resolving familiar library files.
      const results = await Promise.allSettled(missing.map(id => getFile(id)));
      return [...found, ...results.flatMap((result, index) =>
        result.status === 'fulfilled' && result.value?.file_id === missing[index] ? [composeAttachment(result.value)] : [])];
    },
    pickFiles: (attached, signal, anchor) =>
      openFilePickPanel(doc, list, attached, signal, anchor && { anchor, call: conversationFiles }),
  };
};

const openFilePickPanel = async (
  doc: Document,
  listFiles: () => Promise<MailComposeAttachment[]>,
  alreadyAttached: readonly string[],
  signal?: AbortSignal,
  conversation?: { anchor: MailMessageRef; call: ConversationFilesCaller },
): Promise<readonly MailComposeAttachment[]> => {
  const ui = createFilePickerDialog<MailComposeAttachment[]>(doc, 'Attach files', signal);
  const select = doc.createElement('select'); select.setAttribute('aria-label', 'File source');
  select.add(new Option('Saved files', 'saved'));
  if (conversation) select.add(new Option('This conversation', 'conversation'));
  select.hidden = !conversation;

  const feedback = doc.createElement('p'); feedback.setAttribute('role', 'status'); feedback.tabIndex = -1;
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.hidden = true;
  const rows = doc.createElement('div'); rows.className = 'file-options';
  const count = doc.createElement('p'); count.setAttribute('aria-live', 'polite');
  const button = (label: string): HTMLButtonElement => {
    const control = doc.createElement('button'); control.type = 'button'; control.textContent = label; return control;
  };
  const more = button('Load earlier attachments'), retry = button('Retry'), attach = button('Attach');
  ui.body.append(select, feedback, error, rows, more, retry, count);

  const attached = new Set(alreadyAttached);
  const selections = new Map<string, Choice>();
  const threadRows = new Map<string, MailConversationAttachment>();
  let saved: MailComposeAttachment[] | undefined;
  let scope: MailConversationScope | undefined, cursor: MailConversationCursor | undefined;
  let savedLoading = false, threadLoading = false, incomplete = false, submitting = false;
  let savedError = '', threadError = '', attachError = '';
  const showingThread = (): boolean => select.value === 'conversation';
  const controls = (): void => {
    const atLimit = attached.size + selections.size >= MAIL_COMPOSE_MAX_ATTACHMENTS;
    attach.disabled = submitting || !selections.size;
    attach.textContent = submitting ? 'Attaching…' : 'Attach';
    select.disabled = submitting;
    more.disabled = retry.disabled = submitting || (showingThread() ? threadLoading : savedLoading);
    count.textContent = selections.size
      ? selections.size + ' selected' : atLimit ? 'This email already has the maximum number of attachments.' : '';
    count.hidden = !count.textContent;
    for (const input of rows.querySelectorAll('input')) {
      if (input.value) input.checked = selections.has(input.value);
      input.disabled = submitting || !input.value || atLimit && !selections.has(input.value);
    }
  };
  const option = (filename: string, description: string, id?: string, choice?: Choice, reason?: string): void => {
    const label = doc.createElement('label');
    const input = doc.createElement('input'); input.type = 'checkbox';
    input.value = choice && id ? id : '';
    input.checked = !!id && (attached.has(id) || selections.has(id));
    input.addEventListener('change', () => {
      if (!id || !choice) return;
      if (input.checked) selections.set(id, choice); else selections.delete(id);
      attachError = '';
      const visibleError = showingThread() ? threadError : savedError;
      error.textContent = visibleError; error.hidden = !visibleError;
      controls();
    });
    const text = doc.createElement('span'); text.textContent = filename;
    if (description || reason) {
      const detail = doc.createElement('small'); detail.style.display = 'block';
      detail.textContent = [description, reason].filter(Boolean).join(' · '); text.append(detail);
    }
    label.append(input, text); rows.append(label);
  };
  const paint = (): void => {
    if (!ui.alive()) return;
    rows.replaceChildren();
    const thread = showingThread();
    if (thread) {
      for (const item of threadRows.values()) {
        const { version_id, file_id, content_hash, selection_revision, record_id } = item;
        const already = !!version_id && attached.has(version_id);
        const choice = !already && version_id && content_hash && selection_revision
          ? { message: { record_id, file_id, content_hash, selection_revision } } : undefined;
        const description = (item.from || 'Unknown sender') + ' · ' + formatClientDateTime(item.received_at, { includeSeconds: false });
        option(item.filename, description, version_id, choice, already ? 'Already attached' : item.unavailable_reason);
      }
      feedback.textContent = threadLoading ? 'Checking saved attachments…' : threadError ? ''
        : threadRows.size ? incomplete ? 'Some attachments could not be listed.' : ''
          : incomplete ? 'Some saved attachments are unavailable.'
            : cursor ? 'No saved attachments in these messages.' : 'No saved attachments found in this conversation.';
    } else {
      const available = saved?.filter(file => !attached.has(file.id));
      for (const file of available ?? []) option(file.filename, '', file.id, { saved: file });
      feedback.textContent = savedLoading ? 'Loading saved files…'
        : !saved || available?.length ? '' : saved.length ? 'These saved files are already attached.' : 'No saved files found.';
    }
    feedback.hidden = !feedback.textContent;
    error.textContent = attachError || (thread ? threadError : savedError); error.hidden = !error.textContent;
    retry.hidden = thread ? !threadError && !attachError : !savedError;
    more.hidden = !thread || !cursor || !!threadError;
    controls();
  };

  const loadSaved = async (): Promise<void> => {
    savedLoading = true; savedError = ''; paint();
    try { saved = await listFiles(); }
    catch (err) { savedError = humanizeRpcError(err); }
    finally { savedLoading = false; if (!showingThread()) paint(); }
  };
  const loadThread = async (before?: MailConversationCursor): Promise<void> => {
    if (!conversation || threadLoading) return;
    threadLoading = true; threadError = ''; paint();
    try {
      const anchor = scope ? { ...conversation.anchor, conversation: scope } : conversation.anchor;
      const result = await conversation.call({ action: 'list', anchor, ...(before ? { before } : {}) });
      if (!ui.alive()) return;
      if (result.action !== 'list') throw new Error('The conversation attachments could not be confirmed.');
      if (!before) { threadRows.clear(); incomplete = false; }
      scope = result.scope; cursor = result.next_before;
      incomplete ||= result.incomplete;
      for (const item of result.items) threadRows.set(JSON.stringify([item.record_id, item.file_id]), item);
    } catch (err) { threadError = humanizeRpcError(err); }
    finally { threadLoading = false; if (showingThread()) paint(); }
  };
  select.addEventListener('change', () => {
    if (showingThread() && !scope && !threadLoading && !threadError) void loadThread();
    else if (!showingThread() && !saved && !savedLoading && !savedError) void loadSaved();
    else paint();
  });
  more.addEventListener('click', () => {
    if (!cursor) return;
    void loadThread(cursor).then(() => {
      if (ui.alive() && showingThread() && !cursor) (rows.querySelector<HTMLInputElement>('input:enabled') ?? select).focus();
    });
  });
  retry.addEventListener('click', () => {
    if (!showingThread()) { void loadSaved(); return; }
    if (attachError) {
      for (const [id, choice] of selections) if ('message' in choice) selections.delete(id);
      attachError = '';
      void loadThread();
    } else void loadThread(scope ? cursor : undefined);
  });
  attach.addEventListener('click', async () => {
    const picked = [...selections];
    const files = picked.flatMap(([, choice]) => 'saved' in choice ? [choice.saved] : []);
    const fromThread = picked.flatMap(([id, choice]) => 'message' in choice ? [{ id, selection: choice.message }] : []);
    if (!fromThread.length) { ui.close(files); return; }
    if (!conversation || !scope) return;
    submitting = true; attachError = ''; paint();
    try {
      const result = await conversation.call({ action: 'retain', anchor: { ...conversation.anchor, conversation: scope },
        selections: fromThread.map(row => row.selection) });
      if (!ui.alive()) return;
      if (result.action !== 'retain' || result.files.length !== fromThread.length
        || result.files.some((file, index) => file.file_id !== fromThread[index].id)) {
        throw new Error('The selected attachment versions could not be confirmed.');
      }
      ui.close([...files, ...result.files.map(composeAttachment)]);
    } catch (err) {
      attachError = humanizeRpcError(err);
      select.value = 'conversation';
    } finally { submitting = false; paint(); }
  });

  ui.show();
  ui.actions.append(attach);
  if (ui.alive()) void loadSaved();
  return await ui.result ?? [];
};
