import { assetDocumentDetails, type Asset, type FileAttachmentSelection, type Link, type YoursCommandResult } from '@recued/contracts';
import { openFilePreview } from '../files/file-preview.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { documentFacts, type DocumentEditor } from './asset-document-editor.js';
import { yoursActions, yoursNode as add } from './yours-view.js';

type Match = { file: FileAttachmentSelection; previous?: FileAttachmentSelection };
export interface FilePageState {
  selected?: string;
  browsing?: boolean;
  query: string;
  matches?: Match[];
  cursor?: string;
}
interface FilePageOptions {
  rpc: Pick<YoursRouteOptions, 'files' | 'links' | 'change' | 'prepareFileUpload'>;
  signal: AbortSignal;
  state: FilePageState;
  metadata(id: string, retry?: boolean): Promise<FileAttachmentSelection>;
  typing(): void;
  retry(): Promise<void>;
  edit(value: DocumentEditor): void;
  write(fn: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  done(id?: string): void;
  error(value: unknown): void;
}

const describe = ({ size, mime_type, version_saved_at }: FileAttachmentSelection) => {
  const bytes = size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
  const saved = version_saved_at ? ' · Saved ' + new Date(version_saved_at).toLocaleDateString(undefined,
    { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  return mime_type + ' · ' + bytes + saved;
};
const reveal = (target: HTMLElement, area = target) => {
  target.focus({ preventScroll: true });
  area.scrollIntoView({ block: 'nearest' });
};
const button = (parent: HTMLElement, label: string, action: () => void, style = '') => {
  const node = add(parent, 'button', style, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
};

export function mountAssetFiles(host: HTMLElement, asset: Asset, links: Link[] | undefined, options: FilePageOptions) {
  const { rpc, state, signal } = options;
  const workspace = add(host, 'section', 'yours-asset-files');
  const header = add(workspace, 'div', 'yours-file-header');
  const heading = add(header, 'h3', '', 'Attached files');
  heading.tabIndex = -1;
  heading.dataset.yoursFocus = 'asset-files';
  if (!links) {
    const failure = add(workspace, 'div', 'yours-file-notice');
    add(failure, 'p', '', 'Couldn’t load the attachments for this asset.').setAttribute('role', 'alert');
    button(failure, 'Retry attachment list', () => void options.retry().catch(options.error));
    return;
  }
  const attached = links.filter(link => link.role === 'attachment' && link.to_collection === 'file');
  add(heading, 'span', 'yours-file-count', String(attached.length));
  const library = rpc.files;
  const layout = add(workspace, 'div', 'yours-file-layout');
  const list = add(layout, 'div', 'yours-file-list');
  const panel = add(layout, 'section', 'yours-file-panel');
  panel.dataset.yoursFilePanel = '';
  const items = new Map<string, { select: HTMLButtonElement; file?: FileAttachmentSelection }>();
  const preview = (file: FileAttachmentSelection) => {
    void openFilePreview(host.ownerDocument, { record_id: file.file_id, filename: file.filename,
      selection_revision: file.selection_revision }, library!, signal).catch(options.error);
  };
  let updatePanel: (() => void) | undefined;
  let pick: HTMLButtonElement | undefined;
  const show = (link: Link, focus = true) => {
    state.selected = link._id; state.browsing = false;
    if (pick) pick.textContent = state.matches ? 'Continue search' : 'Attach a file';
    panel.replaceChildren();
    panel.hidden = false;
    panel.removeAttribute('data-yours-file-picker');
    const item = items.get(link._id)!;
    for (const entry of items.values()) entry.select.setAttribute('aria-pressed', String(entry === item));
    const facts = assetDocumentDetails(asset, link.to_id);
    const top = add(panel, 'div', 'yours-file-header');
    const title = add(top, 'strong', 'yours-file-name');
    title.tabIndex = -1;
    button(top, 'Back to list', () => reveal(item.select), 'yours-file-back');
    const meta = add(panel, 'p', 'yours-file-meta');
    documentFacts(panel, facts);
    const actions = yoursActions(panel);
    const open = (remove: boolean) => options.edit({ type: 'document', asset, file: link, filename: title.textContent!,
      remove, last: attached.filter(other => other.to_id === link.to_id).length === 1 });
    const view = library && button(actions, 'Preview file', () => { if (item.file) preview(item.file); }, 'yours-primary');
    button(actions, 'Edit details', () => open(false));
    button(actions, 'Remove attachment', () => open(true), 'yours-danger');
    add(panel, 'p', 'yours-file-meta', 'This attachment follows updates to the file in Files.');
    updatePanel = () => {
      title.textContent = item.file?.filename ?? facts.purpose ?? 'Attached file';
      meta.textContent = item.file ? describe(item.file) : '';
      meta.hidden = !item.file;
      if (view) view.hidden = !item.file;
    };
    updatePanel();
    if (focus) {
      title.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
    }
  };

  // Names and saved dates arrive in separate replies. On narrow screens each
  // earlier row can grow by several lines after focus returned from a save.
  const focusedSelection = () => {
    const select = state.selected && items.get(state.selected)?.select;
    if (!select || select !== host.ownerDocument.activeElement) return;
    const rect = select.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < host.ownerDocument.documentElement.clientHeight) return select;
  };
  for (const link of attached) {
    const row = add(list, 'article', 'yours-file-row');
    row.dataset.yoursDocument = link._id;
    const select = button(add(row, 'h3', ''), 'Attached file', () => show(link));
    select.dataset.yoursFocus = 'file:' + link._id;
    const item: { select: HTMLButtonElement; file?: FileAttachmentSelection } = { select };
    items.set(link._id, item);
    const facts = assetDocumentDetails(asset, link.to_id);
    const summary = [facts.purpose, facts.revision].filter(Boolean).join(' · ');
    if (summary) add(row, 'p', 'yours-file-summary', summary);
    if (!library) continue;
    const meta = add(row, 'div', 'yours-file-meta');
    const load = async (retry = false) => {
      meta.textContent = 'Loading file details…';
      try {
        const file = await options.metadata(link.to_id, retry);
        if (!row.isConnected || signal.aborted) return;
        const focused = focusedSelection();
        item.file = file;
        select.textContent = file.filename;
        meta.textContent = describe(file);
        if (!state.browsing && state.selected === link._id) updatePanel?.();
        focused?.scrollIntoView({ block: 'nearest' });
      } catch {
        if (!row.isConnected || signal.aborted) return;
        const focused = focusedSelection();
        meta.replaceChildren();
        add(meta, 'p', '', 'File details unavailable.');
        button(meta, 'Retry file details', () => { select.focus(); void load(true); });
        focused?.scrollIntoView({ block: 'nearest' });
      }
    };
    void load();
  }
  const chosen = attached.find(row => row._id === state.selected) ?? attached[0];
  if (!chosen) add(list, 'p', 'yours-empty', 'No attached files.');
  if (!library) {
    if (chosen) show(chosen, false);
    else panel.hidden = true;
    return;
  }
  const browse = (focus: boolean) => {
    for (const entry of items.values()) entry.select.setAttribute('aria-pressed', 'false');
    state.browsing = true;
    if (pick) pick.textContent = 'Back to attachment';
    panel.replaceChildren();
    panel.dataset.yoursFilePicker = '';
    mountLibrary(panel, asset, attached, library, options, preview, show, focus);
  };
  if (chosen) {
    pick = button(header, 'Attach a file', () => {
      if (state.browsing) show(attached.find(link => link._id === state.selected) ?? chosen);
      else browse(true);
    }, 'yours-primary');
  }
  if (!chosen || state.browsing) browse(false);
  else show(chosen, false);
}

function mountLibrary(panel: HTMLElement, asset: Asset, attached: Link[], library: NonNullable<YoursRouteOptions['files']>,
  options: FilePageOptions, preview: (file: FileAttachmentSelection) => void, show: (link: Link) => void, focus: boolean) {
  const { rpc, state } = options;
  const search = add(panel, 'form', 'yours-file-search');
  const query = add(add(search, 'label', '', 'Find a file to attach'), 'input', '');
  query.name = 'file-search';
  query.type = 'search'; query.maxLength = 200;
  query.value = state.query;
  query.dataset.yoursFocus = 'file-search';
  const submit = add(search, 'button', 'yours-primary', 'Browse files');
  submit.type = 'submit';
  const upload = add(search, 'a', '', 'Upload a file');
  upload.href = '#data/files';
  upload.addEventListener('click', event => {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      rpc.prepareFileUpload?.({ id: asset.id, name: asset.name });
    }
  });
  add(panel, 'p', 'yours-file-meta', 'Attachments follow updates to the original file in Files.');
  const status = add(panel, 'p', 'yours-file-meta');
  status.setAttribute('role', 'status');
  const results = add(panel, 'div', 'yours-file-results');
  let request = 0;
  const active = () => results.isConnected && !options.signal.aborted;
  const attach = (match: Match, row: HTMLElement) => options.write(async () => {
    request++; status.textContent = '';
    const { file } = match;
    try {
      const result = await rpc.change({ action: 'file.attach', asset_id: asset.id, record_id: file.file_id,
        selection_revision: file.selection_revision });
      if (!active()) return;
      options.done(result.id);
      return result;
    } catch (error) {
      if (!active()) return;
      const links = await rpc.links?.(asset.id).catch(() => undefined);
      if (!active()) return;
      const existing = links?.find(link => link.role === 'attachment' && link.to_collection === 'file' && link.to_id === file.file_id);
      if (existing) {
        options.done(existing._id);
        return { message: 'This file is already attached.' };
      }
      const latest = await options.metadata(file.file_id, true).catch(() => undefined);
      if (!active() || !row.isConnected) return;
      if (!latest || latest.selection_revision === file.selection_revision) throw error;
      match.previous = file; match.file = latest;
      renderMatch(row, match);
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'start' });
    }
  });
  const renderMatch = (row: HTMLElement, match: Match) => {
    row.replaceChildren();
    const { file, previous } = match;
    const existing = attached.find(link => link.to_id === file.file_id);
    if (previous && !existing) {
      const notice = add(row, 'div', 'yours-file-notice');
      add(notice, 'strong', '', 'This file changed');
      add(notice, 'p', '', 'Previously selected · ' + previous.filename + ' · ' + describe(previous));
      add(notice, 'p', '', 'Check the latest version below or choose another file.');
    }
    const description = add(row, 'div', 'yours-file-description');
    add(description, 'h3', '', file.filename);
    add(description, 'p', 'yours-file-meta', describe(file));
    const actions = yoursActions(row);
    if (existing) {
      add(description, 'strong', 'yours-file-attached', 'Already attached');
      return button(actions, 'View attachment', () => show(existing));
    }
    const view = button(actions, previous ? 'Preview latest version' : 'Preview', () => preview(file));
    button(actions, previous ? 'Attach latest version' : 'Attach', () => void attach(match, row), 'yours-primary');
    return view;
  };
  const renderPage = (matches: Match[], more?: HTMLButtonElement) => {
    const moveFocus = more && more === panel.ownerDocument.activeElement;
    if (more) more.remove();
    else results.replaceChildren();
    let first: HTMLButtonElement | undefined;
    for (const match of matches) {
      const action = renderMatch(add(results, 'article', 'yours-file-result'), match);
      first ??= action;
    }
    const next = state.cursor ? button(results, 'More files', () => void browse(next)) : undefined;
    status.textContent = state.matches?.length ? '' : 'No matching files.';
    if (moveFocus) reveal(first ?? next ?? submit);
  };
  const browse = async (more?: HTMLButtonElement) => {
    const version = ++request;
    const current = () => active() && request === version;
    status.textContent = 'Looking for files…';
    try {
      const result = await library.list({ query: state.query, limit: 50, ...(more ? { cursor: state.cursor } : {}) });
      if (!current()) return;
      const page = result.files.map(file => ({ file }));
      state.matches = more ? [...(state.matches ?? []), ...page] : page;
      state.cursor = result.next_cursor;
      renderPage(page, more);
    } catch {
      if (current()) status.textContent = 'Couldn’t load these files. Try again.';
    }
  };
  query.addEventListener('input', () => {
    request++; options.typing(); state.query = query.value; state.matches = undefined; state.cursor = undefined;
    status.textContent = ''; results.replaceChildren();
  });
  search.addEventListener('submit', event => { event.preventDefault(); void browse(); });
  if (state.matches) renderPage(state.matches);
  if (focus) reveal(query, search);
}
