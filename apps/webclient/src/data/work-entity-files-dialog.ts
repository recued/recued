import type {
  FileAttachmentSelection, NoteFilesAddress, ProjectFilesAddress, WorkEntityFileAttachment, WorkEntityFileAttachRequest,
  WorkEntityFileCursor, WorkEntityFileDetachRequest, WorkEntityFilesListRequest, WorkEntityFilesPage,
} from '@recued/contracts';
import { renderActionIcon } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import {
  openFilePreview, renderFilePreviewBody, type FilePreviewCallers, type FilePreviewPosition, type FilePreviewTarget,
} from '../files/file-preview.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { createSavedFileBrowser, type SavedFileListCaller } from './saved-file-browser.js';
import { WORK_ENTITY_FILES_STYLES, WORK_ENTITY_FILES_WIDE } from './work-entity-files-styles.js';

export interface WorkEntityFilesCallers<Address> {
  list(args: Address & WorkEntityFilesListRequest): Promise<WorkEntityFilesPage>;
  attach(args: Address & WorkEntityFileAttachRequest): Promise<WorkEntityFileAttachment>;
  detach(args: Address & WorkEntityFileDetachRequest): Promise<{ removed: boolean }>;
}

export type ProjectFilesCallers = WorkEntityFilesCallers<ProjectFilesAddress>;
export type NoteFilesCallers = WorkEntityFilesCallers<NoteFilesAddress>;

export interface WorkEntityFilesOwner<Address> {
  kind: 'project' | 'note';
  title: string;
  address: Address;
}

export const openWorkEntityFilesDialog = <Address>(
  doc: Document,
  owner: WorkEntityFilesOwner<Address>,
  opts: { callers: WorkEntityFilesCallers<Address>; preview: FilePreviewCallers; savedFiles?: SavedFileListCaller },
  signal: AbortSignal,
): Promise<void> => {
  const { kind, address } = owner;
  const ui = createFilePickerDialog<void>(doc, kind === 'project' ? 'Project files' : 'Note files', signal);
  ui.dialog.classList.add('work-files-dialog');
  const style = doc.createElement('style'); style.textContent = WORK_ENTITY_FILES_STYLES;
  const title = doc.createElement('p'); title.className = 'work-files-owner'; title.textContent = title.title = owner.title;
  ui.heading.before(style);
  ui.heading.after(title);
  ui.cancel.textContent = 'Close';
  ui.cancel.tabIndex = 0;

  const button = (label: string, click: () => void): HTMLButtonElement => {
    const control = doc.createElement('button');
    control.type = 'button'; control.textContent = label;
    control.tabIndex = 0;
    control.addEventListener('click', click);
    return control;
  };
  const message = (role: 'status' | 'alert') => {
    const element = doc.createElement('p');
    element.setAttribute('role', role);
    element.hidden = true;
    return element;
  };
  const setMessage = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text;
    element.hidden = !text;
  };
  const pane = (name: string, label: string) => {
    const section = doc.createElement('section');
    section.className = 'work-files-pane'; section.hidden = true;
    const header = doc.createElement('header');
    const heading = doc.createElement('h3'); heading.id = `work-files-${name}-heading`; heading.textContent = label;
    heading.tabIndex = -1;
    section.setAttribute('aria-labelledby', heading.id);
    const toolbar = doc.createElement('div'); toolbar.className = 'work-files-toolbar'; toolbar.append(heading);
    header.append(toolbar);
    const scroll = doc.createElement('div'); scroll.className = 'work-files-scroll';
    section.append(header, scroll);
    return { section, header, heading, toolbar, scroll, top: 0 };
  };

  const attached = pane('attached', 'Attached files');
  const browser = pane('saved', 'Saved files');
  const preview = pane('preview', 'File preview');
  preview.section.setAttribute('aria-label', 'File preview');
  preview.section.removeAttribute('aria-labelledby');
  preview.scroll.tabIndex = 0;
  preview.scroll.setAttribute('role', 'group');
  preview.scroll.setAttribute('aria-label', 'Preview content');
  const entries = new Map<string, WorkEntityFileAttachment>();
  const attachedOn = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const wide = doc.defaultView?.matchMedia(WORK_ENTITY_FILES_WIDE);
  let browsing = false;
  let canEdit = false;
  let loaded = false;
  let next: WorkEntityFileCursor | undefined;
  let activity: 'list' | 'attach' | 'remove' | undefined;
  let listError = '';
  let listFailure: { before?: WorkEntityFileCursor } | undefined;
  let writeError = '';
  let writeNotice = '';
  let chosen: FileAttachmentSelection | undefined;
  let staleFiles: readonly FileAttachmentSelection[] | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let displayedSaved: readonly FileAttachmentSelection[] | undefined;
  let activePreview: {
    origin: 'attached' | 'saved';
    rowId: string;
    target: FilePreviewTarget;
    opener: HTMLButtonElement;
    render?: AbortController;
    readPosition?: () => FilePreviewPosition;
  } | undefined;

  const attachedStatus = message('status');
  const attachedError = message('alert');
  const attachedRows = doc.createElement('ul');
  attachedRows.className = 'work-files-list';
  attachedRows.setAttribute('role', 'list'); attachedRows.setAttribute('aria-label', 'Attached files');
  const attachedMore = button('Load more files', () => { if (next) void loadAttachments(next, attachedMore); });
  const attachedRetry = button('Retry', () => { if (listFailure) void loadAttachments(listFailure.before, attachedRetry); });
  attached.toolbar.append(attachedMore, attachedRetry);
  attached.header.append(attachedStatus, attachedError);
  attached.scroll.append(attachedRows);

  const browserBack = button('Back to attachments', () => leaveBrowser());
  browser.toolbar.prepend(browserBack);
  const search = doc.createElement('input');
  search.type = 'search'; search.maxLength = 200; search.placeholder = 'Search file names'; search.setAttribute('aria-label', 'Search file names');
  const archived = doc.createElement('input'); archived.type = 'checkbox';
  const archivedLabel = doc.createElement('label'); archivedLabel.append(archived, 'Show archived files');
  const filters = doc.createElement('div'); filters.className = 'work-files-filters'; filters.append(search, archivedLabel);
  const savedStatus = message('status');
  const savedError = message('alert');
  const savedRows = doc.createElement('ul');
  savedRows.className = 'work-files-list';
  savedRows.setAttribute('role', 'list'); savedRows.setAttribute('aria-label', 'Saved files');
  const savedMore = button('Load more saved files', () => {
    if (activity || !confirmedSaved() || !saved.snapshot().canLoadMore || searchTimer !== undefined) return;
    savedMore.focus({ preventScroll: true });
    const { query, archived, files } = saved.snapshot();
    void saved.more().then(() => {
      const page = saved.snapshot();
      if (ui.alive() && !browser.section.hidden && page.query === query && page.archived === archived
        && page.files.length > files.length && (doc.activeElement === savedMore || doc.activeElement === doc.body)) {
        savedRows.children[files.length]?.querySelector<HTMLInputElement>('input')?.focus();
      }
    });
  });
  const savedRetry = button('Retry saved files', () => {
    if (activity || saved.snapshot().loading || searchTimer !== undefined) return;
    savedRetry.focus({ preventScroll: true });
    void saved.retry().then(() => {
      if (ui.alive() && savedRetry.hidden && !browser.section.hidden && doc.activeElement === doc.body) search.focus();
    });
  });
  browser.header.append(filters, savedStatus, savedError, savedRetry);
  browser.toolbar.append(savedMore);
  browser.scroll.append(savedRows);

  const previewBack = button('Back to attachments', () => closePreview());
  const fullSize = button('Open full size', () => {
    if (!activePreview || writing()) return;
    fullSize.focus({ preventScroll: true });
    void openFilePreview(doc, activePreview.target, opts.preview, ui.signal, activePreview.readPosition?.());
  });
  const previewStatus = message('status');
  const previewError = message('alert');
  const previewRetry = button('Retry preview', () => {
    if (!activePreview || writing()) return;
    preview.heading.focus({ preventScroll: true });
    loadPreview(activePreview);
  });
  const previewBody = doc.createElement('div'); previewBody.setAttribute('data-file-preview-body', '');
  preview.toolbar.prepend(previewBack); preview.toolbar.append(fullSize);
  preview.scroll.append(previewStatus, previewError, previewRetry, previewBody);
  ui.body.append(attached.section, browser.section, preview.section);

  const alerts = doc.createElement('div'); alerts.className = 'work-files-messages';
  const notice = message('status');
  const error = message('alert'); error.id = 'work-files-write-error';
  alerts.append(notice, error);
  const reload = button('Reload saved files', () => {
    if (activity || saved.snapshot().loading || searchTimer !== undefined) return;
    reload.focus({ preventScroll: true });
    runSearch(true);
  });
  reload.className = 'work-files-primary';
  const primary = button('Attach file', () => {
    if (activity || !canEdit || !opts.savedFiles || activePreview) return;
    if (browsing) { if (chosen && confirmedSaved() && !saved.snapshot().loading) void attach(); }
    else openBrowser();
  });
  primary.className = 'work-files-primary';
  ui.actions.append(alerts, reload, primary);
  const saved = createSavedFileBrowser(opts.savedFiles, () => { if (ui.alive()) renderSaved(); });

  function writing(): boolean { return activity === 'attach' || activity === 'remove'; }
  function confirmedSaved(): boolean {
    const state = saved.snapshot();
    return !!state.pages && !state.unsupported && state.query === search.value.trim() && state.archived === archived.checked
      && state.files !== staleFiles;
  }
  const clearChoice = () => {
    chosen = undefined;
    for (const radio of savedRows.querySelectorAll<HTMLInputElement>('input:checked')) radio.checked = false;
  };

  const setPaneVisible = (part: ReturnType<typeof pane>, visible: boolean) => {
    if (part.section.hidden === !visible) return;
    if (!part.section.hidden) part.top = part.scroll.scrollTop;
    part.section.hidden = !visible;
    if (visible) part.scroll.scrollTop = part.top;
  };
  const layout = () => {
    const detail = !!activePreview || browsing;
    const split = !!wide?.matches && detail;
    if (split) ui.body.setAttribute('data-split', '');
    setPaneVisible(attached, !!wide?.matches || !detail);
    setPaneVisible(browser, browsing && !activePreview);
    setPaneVisible(preview, !!activePreview);
    if (!split) ui.body.removeAttribute('data-split');
    update();
  };

  function update(): void {
    const savedState = saved.snapshot();
    const refreshing = savedState.loading || searchTimer !== undefined;
    const stale = staleFiles === savedState.files;
    attached.section.setAttribute('aria-busy', String(activity === 'list' || activity === 'remove'));
    browser.section.setAttribute('aria-busy', String(refreshing || activity === 'attach'));
    attachedMore.hidden = !next || !!listFailure;
    attachedRetry.hidden = !listFailure;
    attachedRows.hidden = entries.size === 0;
    for (const control of [attachedMore, attachedRetry]) control.setAttribute('aria-disabled', String(!!activity));
    setMessage(attachedStatus, activity === 'list' ? 'Loading attachments…'
      : loaded && !entries.size && !next ? `No files attached to this ${kind} yet.` : '');
    setMessage(attachedError, listError);
    setMessage(error, writeError);
    setMessage(notice, activity === 'remove' ? 'Removing attachment…' : writeNotice);
    alerts.hidden = error.hidden && notice.hidden;
    if (writeError) primary.setAttribute('aria-describedby', error.id);
    else primary.removeAttribute('aria-describedby');
    reload.setAttribute('aria-describedby', error.id);
    reload.hidden = !stale || !browsing || !!activePreview;
    reload.setAttribute('aria-disabled', String(!!activity || refreshing));
    primary.hidden = !canEdit || !opts.savedFiles || !!activePreview || !reload.hidden;
    primary.textContent = activity === 'attach' ? 'Attaching…' : browsing ? 'Attach selected file' : 'Attach file';
    primary.setAttribute('aria-disabled', String(!!activity || browsing && (!chosen || !confirmedSaved() || refreshing)));
    ui.cancel.disabled = writing();
    browserBack.disabled = previewBack.disabled = fullSize.disabled = writing();
    search.readOnly = writing();
    archived.disabled = writing();
    const hasResults = confirmedSaved();
    savedRows.hidden = !hasResults;
    savedMore.hidden = !hasResults || !savedState.cursor || !!savedState.error;
    savedMore.setAttribute('aria-disabled', String(!!activity || refreshing || !savedState.canLoadMore));
    savedRetry.hidden = !savedState.error || stale;
    savedRetry.setAttribute('aria-disabled', String(!!activity || refreshing));
    for (const control of savedRows.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) {
      control.disabled = !hasResults || refreshing || writing();
    }
    for (const control of attachedRows.querySelectorAll('button')) control.setAttribute('aria-disabled', String(writing()));
  }

  const attachmentControls = (link: string) => {
    const row = Array.from(attachedRows.children).find(child => (child as HTMLElement).dataset.linkId === link);
    return row?.querySelector<HTMLElement>('.work-files-name button, .work-files-name[tabindex]');
  };

  function renderAttached(): void {
    const top = attached.scroll.scrollTop;
    const rows = [...entries.values()].sort((a, b) => b.attached_at - a.attached_at || a.link_id.localeCompare(b.link_id)).map(entry => {
      const row = doc.createElement('li'); row.dataset.linkId = entry.link_id;
      const info = doc.createElement('div'); info.className = 'work-files-name';
      const name = doc.createElement('span'); name.textContent = name.title = entry.filename;
      const date = doc.createElement('small');
      const timing = `Attached ${attachedOn.format(entry.attached_at)}`;
      date.textContent = entry.file || entry.filename === 'Unavailable file' ? timing : `Original version unavailable · ${timing}`;
      if (entry.file) {
        const target = { ...entry.file, filename: entry.filename };
        const open = button('', () => { if (!writing()) openPreview('attached', entry.link_id, target, open); });
        open.setAttribute('aria-label', entry.filename);
        open.title = entry.filename;
        open.append(name, date);
        info.append(open);
      } else {
        info.tabIndex = -1;
        info.append(name, date);
      }
      row.append(info);
      if (canEdit) {
        const actions = doc.createElement('details'); actions.className = 'work-files-row-actions';
        actions.setAttribute('name', 'work-file-row-actions');
        const menu = doc.createElement('summary'); menu.tabIndex = 0;
        menu.setAttribute('aria-label', `Actions for ${entry.filename}`); menu.title = 'File actions';
        menu.innerHTML = renderActionIcon('more');
        menu.addEventListener('click', event => { if (writing()) event.preventDefault(); });
        const remove = button(`Remove from ${kind}`, () => { void detach(entry, remove); });
        remove.setAttribute('aria-label', `Remove ${entry.filename} from ${kind}`);
        actions.append(menu, remove); row.append(actions);
      }
      return row;
    });
    attachedRows.replaceChildren(...rows);
    if (!attached.section.hidden) attached.scroll.scrollTop = top;
  }

  function renderSaved(): void {
    const state = saved.snapshot();
    if (displayedSaved !== state.files) {
      displayedSaved = state.files;
      if (chosen && !state.files.some(file => file.file_id === chosen?.file_id && file.selection_revision === chosen.selection_revision)) chosen = undefined;
      savedRows.replaceChildren(...state.files.map(file => {
        const row = doc.createElement('li'); row.dataset.fileId = file.file_id;
        const label = doc.createElement('label'); label.className = 'work-files-saved-choice';
        const radio = doc.createElement('input'); radio.type = 'radio'; radio.name = 'work-files-saved-choice';
        radio.checked = file.file_id === chosen?.file_id && file.selection_revision === chosen.selection_revision;
        radio.addEventListener('change', () => {
          if (!radio.checked || !confirmedSaved() || writing()) return;
          chosen = file;
          writeError = '';
          update();
        });
        const info = doc.createElement('span'); info.className = 'work-files-name';
        const name = doc.createElement('span'); name.textContent = name.title = file.filename;
        info.append(name);
        if (file.size !== undefined) {
          const size = doc.createElement('small'); size.textContent = `${file.size.toLocaleString()} bytes`; info.append(size);
        }
        label.append(radio, info);
        const inspect = button('Preview', () => {
          if (confirmedSaved() && !writing()) {
            openPreview('saved', file.file_id, { record_id: file.file_id, selection_revision: file.selection_revision, filename: file.filename }, inspect);
          }
        });
        inspect.setAttribute('aria-label', `Preview ${file.filename}`);
        row.append(label, inspect);
        return row;
      }));
    }
    setMessage(savedStatus, state.loading || searchTimer !== undefined ? 'Loading saved files…'
      : confirmedSaved() && !state.files.length ? 'No matching saved files.' : '');
    setMessage(savedError, state.unsupported ? 'Update your Recued server to browse saved files.' : state.error ?? '');
    update();
  }

  function runSearch(fromReload = false): void {
    clearTimeout(searchTimer); searchTimer = undefined;
    clearChoice();
    browser.scroll.scrollTop = 0;
    const retainFocus = doc.activeElement === reload || doc.activeElement === savedRetry;
    void saved.search(search.value, archived.checked).then(() => {
      if (fromReload && retainFocus && ui.alive() && !browser.section.hidden
        && (doc.activeElement === reload || doc.activeElement === doc.body)) search.focus({ preventScroll: true });
    });
  }
  const queueSearch = () => {
    clearTimeout(searchTimer);
    saved.cancel();
    clearChoice();
    searchTimer = setTimeout(() => runSearch(), 150);
    renderSaved();
  };
  search.addEventListener('input', queueSearch);
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && !writing()) { event.preventDefault(); runSearch(); }
  });
  archived.addEventListener('change', () => runSearch());

  function openBrowser(): void {
    browsing = true;
    writeNotice = '';
    layout();
    search.focus({ preventScroll: true });
    if (!confirmedSaved()) runSearch();
  }

  function leaveBrowser(): void {
    if (writing()) return;
    browsing = false;
    clearTimeout(searchTimer); searchTimer = undefined;
    saved.cancel();
    clearChoice();
    writeError = '';
    layout();
    primary.focus({ preventScroll: true });
  }

  function loadPreview(selection: NonNullable<typeof activePreview>): void {
    selection.render?.abort();
    const render = new AbortController(); selection.render = render; selection.readPosition = undefined;
    const urls = new Set<string>();
    render.signal.addEventListener('abort', () => { for (const url of urls) URL.revokeObjectURL(url); }, { once: true });
    const current = () => ui.alive() && activePreview === selection && !render.signal.aborted;
    const failed = (cause: unknown) => {
      if (!current()) return;
      setMessage(previewStatus, '');
      setMessage(previewError, cause instanceof Error && cause.name === 'PasswordException'
        ? 'This PDF needs a password. Open it full size to download it.' : humanizeRpcError(cause));
      previewRetry.hidden = false;
    };
    previewRetry.hidden = true;
    previewBody.replaceChildren();
    setMessage(previewError, '');
    setMessage(previewStatus, 'Loading preview…');
    preview.scroll.scrollTop = 0;
    void renderFilePreviewBody({
      doc, body: previewBody, signal: render.signal, compact: true, isCurrent: current, onFailure: failed,
      status: text => { if (current()) setMessage(previewStatus, text); },
      onPosition: read => { if (current()) selection.readPosition = read; },
      urlFor: (bytes, mime) => {
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
        urls.add(url);
        return url;
      },
    }, selection.target, { preview: opts.preview.preview }).catch(failed);
  }

  function openPreview(origin: 'attached' | 'saved', rowId: string, target: FilePreviewTarget, opener: HTMLButtonElement): void {
    activePreview?.render?.abort();
    activePreview = { origin, rowId, target, opener };
    opener.focus({ preventScroll: true });
    preview.heading.textContent = preview.heading.title = target.filename ?? 'File preview';
    previewBack.textContent = origin === 'saved' ? 'Back to saved files' : 'Back to attachments';
    layout();
    preview.heading.focus({ preventScroll: true });
    loadPreview(activePreview);
  }

  function closePreview(): void {
    const selection = activePreview;
    if (!selection || writing()) return;
    selection.render?.abort();
    activePreview = undefined;
    previewBody.replaceChildren();
    if (selection.origin === 'attached' && !wide?.matches && browsing) {
      browsing = false;
      clearChoice();
    }
    layout();
    // The row can be rebuilt while a page of attachments or saved files is loading.
    const focus = selection.opener.isConnected ? selection.opener : selection.origin === 'saved'
      ? Array.from(savedRows.children).find(row => (row as HTMLElement).dataset.fileId === selection.rowId)
        ?.querySelector('button') ?? search
      : attachmentControls(selection.rowId) ?? attached.heading;
    focus.focus({ preventScroll: true });
  }

  async function loadAttachments(before?: WorkEntityFileCursor, from?: HTMLButtonElement): Promise<void> {
    if (activity || !ui.alive()) return;
    from?.focus({ preventScroll: true });
    activity = 'list'; listError = ''; update();
    let firstNew: string | undefined;
    try {
      const page = await opts.callers.list({ ...address, ...(before ? { before } : {}) });
      if (!ui.alive()) return;
      if (!before) entries.clear();
      firstNew = page.attachments.find(entry => !entries.has(entry.link_id))?.link_id;
      for (const entry of page.attachments) entries.set(entry.link_id, entry);
      next = page.next_cursor;
      canEdit = page.can_edit; loaded = true; listFailure = undefined;
      renderAttached();
    } catch (cause) {
      if (!ui.alive()) return;
      if (classifyRpcError(cause).code === 'unknown_method') {
        listError = `Update your Recued server to open ${kind} files.`;
        listFailure = undefined;
      } else {
        listError = humanizeRpcError(cause);
        listFailure = before ? { before } : {};
      }
    } finally {
      if (ui.alive()) {
        const returnFocus = from && doc.activeElement === from;
        activity = undefined; update();
        if (returnFocus) {
          if (listFailure) attachedRetry.focus({ preventScroll: true });
          else ((firstNew && attachmentControls(firstNew)) || (attachedMore.hidden ? attached.heading : attachedMore)).focus();
        }
      }
    }
  }

  async function attach(): Promise<void> {
    const file = chosen;
    if (!file || activity || !confirmedSaved() || saved.snapshot().loading) return;
    primary.focus({ preventScroll: true });
    activity = 'attach'; writeError = ''; writeNotice = ''; update();
    let entry: WorkEntityFileAttachment | undefined;
    try {
      entry = await opts.callers.attach({ ...address, file_id: file.file_id, selection_revision: file.selection_revision });
      if (!ui.alive()) return;
      entries.set(entry.link_id, entry);
      writeNotice = `File attached to ${kind}.`;
      renderAttached();
      browsing = false;
      clearChoice();
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      writeError = failure.copy;
      if (failure.code === 'resource_changed' || failure.code === 'file_not_found') {
        staleFiles = saved.snapshot().files;
        clearChoice();
      }
    } finally {
      if (ui.alive()) {
        activity = undefined; layout();
        if (entry) (attachmentControls(entry.link_id) ?? primary).focus();
        else (reload.hidden ? primary : reload).focus({ preventScroll: true });
      }
    }
  }

  async function detach(entry: WorkEntityFileAttachment, from: HTMLButtonElement): Promise<void> {
    if (activity || !canEdit) return;
    from.focus({ preventScroll: true });
    activity = 'remove'; writeError = ''; writeNotice = ''; update();
    const row = from.closest('li');
    const neighbor = ((row?.nextElementSibling ?? row?.previousElementSibling) as HTMLElement | null)?.dataset.linkId;
    let completed = false;
    try {
      await opts.callers.detach({ ...address, link_id: entry.link_id });
      if (!ui.alive()) return;
      entries.delete(entry.link_id);
      writeNotice = `Attachment removed from ${kind}.`;
      if (activePreview?.origin === 'attached' && activePreview.rowId === entry.link_id) {
        activePreview.render?.abort(); activePreview = undefined; previewBody.replaceChildren();
      }
      renderAttached();
      completed = true;
    } catch (cause) {
      if (ui.alive()) writeError = humanizeRpcError(cause);
    } finally {
      if (ui.alive()) {
        activity = undefined; layout();
        const focus = completed ? (neighbor && attachmentControls(neighbor)) || attached.heading : from;
        focus.focus({ preventScroll: true });
      }
    }
  }

  const back = (event: Event) => {
    if (writing()) return;
    const target = event.target as HTMLElement | null;
    const menu = target?.closest<HTMLDetailsElement>('details[open]');
    if (!menu && !activePreview && !browsing) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus({ preventScroll: true }); }
    else if (activePreview) closePreview();
    else leaveBrowser();
  };
  ui.dialog.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.isComposing) back(event); }, { capture: true });
  ui.dialog.addEventListener('cancel', back, { capture: true });
  const onBreakpointChange = () => {
    const focus = doc.activeElement;
    layout();
    if (focus && attached.section.hidden && attached.section.contains(focus)) {
      (activePreview ? preview.heading : search).focus({ preventScroll: true });
    }
  };
  wide?.addEventListener('change', onBreakpointChange);
  ui.signal.addEventListener('abort', () => {
    clearTimeout(searchTimer);
    saved.dispose();
    activePreview?.render?.abort();
    wide?.removeEventListener('change', onBreakpointChange);
  }, { once: true });

  layout();
  ui.show();
  ui.cancel.focus({ preventScroll: true });
  void loadAttachments();
  return ui.result.then(() => undefined);
};
