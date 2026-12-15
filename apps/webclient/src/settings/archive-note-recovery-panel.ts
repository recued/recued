import {
  formatPressureBytes,
  type ArchiveFileRecoveryEntry,
  type ArchiveFileRecoveryPage,
  type ArchiveNoteRecoveryEntry,
  type ArchiveNoteRecoveryPage,
  type ArchiveNoteRecoveryPreview,
  type ArchiveNoteRecoverySession,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';

export interface ArchiveNoteRecoveryPorts {
  open(input: { path: string; recoveryKey: string; include_files?: true }): Promise<ArchiveNoteRecoverySession>;
  search(input: { session_id: string; query: string; offset: number }): Promise<ArchiveNoteRecoveryPage>;
  preview(input: { session_id: string; note_id: string }): Promise<ArchiveNoteRecoveryPreview>;
  recover(input: { session_id: string; note_id: string }): Promise<{ note_id: string }>;
  close(input: { session_id: string }): Promise<unknown>;
  files?: {
    search(input: { session_id: string; query: string; offset: number }): Promise<ArchiveFileRecoveryPage>;
    recover(input: { session_id: string; version_id: string }): Promise<{ file_id: string }>;
  };
}

const titleOf = (note: ArchiveNoteRecoveryEntry): string => note.title?.trim() || 'Untitled note';
const savedDate = (date: number): string => formatClientDateTime(date, { includeSeconds: false });
const fileDetails = (file: ArchiveFileRecoveryEntry): string =>
  `${file.earlier_version ? 'Earlier version · ' : ''}Saved ${savedDate(file.saved_at)} · ${formatPressureBytes(file.size_bytes)}`;
type RecoveryKind = 'note' | 'file';
type Result = { kind: 'note'; item: ArchiveNoteRecoveryEntry } | { kind: 'file'; item: ArchiveFileRecoveryEntry };
type Selection = ({ kind: 'note'; item: ArchiveNoteRecoveryPreview } | { kind: 'file'; item: ArchiveFileRecoveryEntry }) & { index: number };

export const createArchiveNoteRecoveryPanel = (options: {
  document: Document;
  ports: ArchiveNoteRecoveryPorts;
  session: ArchiveNoteRecoverySession;
  onBack(): void;
  onDone(): void;
}) => {
  const { document: doc, ports, session: { session_id, backup_at } } = options;
  const filePorts = options.session.files_available ? ports.files : undefined;
  const element = doc.createElement('div');
  element.setAttribute('data-archive-note-recovery', '');
  const heading = doc.createElement('h3');
  heading.textContent = filePorts ? 'Recover one item' : 'Recover a note';
  heading.tabIndex = -1;
  const date = doc.createElement('p');
  date.textContent = `Backup from ${formatClientDateTime(backup_at, { includeSeconds: false })}`;
  const status = doc.createElement('div');
  status.setAttribute('role', 'status');
  const body = doc.createElement('div');
  element.append(heading, date, status, body);

  let kind: RecoveryKind = 'note';
  let query = '';
  let appliedQuery = '';
  let results: Result[] = [];
  let next: number | null = null;
  let selected: Selection | undefined;
  let fileContentsAvailable = true;
  let recovered: string | undefined;
  let busy = false;
  let disposed = false;
  let error = '';
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    void ports.close({ session_id }).catch(() => { /* the server expires the preview */ });
  };

  const paragraph = (text: string, role?: 'status' | 'alert'): HTMLParagraphElement => {
    const node = doc.createElement('p');
    node.textContent = text;
    if (role) node.setAttribute('role', role);
    return node;
  };

  const button = (label: string, action: (() => void) | null, primary = false): HTMLButtonElement => {
    const node = doc.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.className = `rx-btn rx-btn-${primary ? 'primary' : 'secondary'} rx-btn-sm`;
    node.setAttribute('aria-disabled', String(busy));
    if (action) node.addEventListener('click', () => { if (!disposed && !busy) action(); });
    return node;
  };

  const actions = (...controls: HTMLElement[]): HTMLDivElement => {
    const row = doc.createElement('div');
    row.className = 'archive-backup-actions';
    row.append(...controls);
    return row;
  };

  const focus = (selector: string): void => { body.querySelector<HTMLElement>(selector)?.focus(); };

  const perform = async (message: string, action: () => Promise<void>, focusAfter: () => string): Promise<void> => {
    if (disposed || busy) return;
    busy = true;
    error = '';
    status.textContent = message;
    body.setAttribute('aria-busy', 'true');
    for (const control of body.querySelectorAll('button')) control.setAttribute('aria-disabled', 'true');
    try {
      await action();
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'The backup request failed. Try again.';
    } finally {
      busy = false;
      if (!disposed) {
        const hasFocus = element.contains(doc.activeElement);
        status.textContent = '';
        render();
        if (hasFocus) focus(focusAfter());
      }
    }
  };

  const search = (offset: number): Promise<void> => perform(kind === 'file' ? 'Searching backup files…' : 'Searching backup notes…', async () => {
    if (offset === 0) {
      appliedQuery = query.trim();
      results = [];
      next = null;
    }
    const request = { session_id, query: appliedQuery, offset };
    if (kind === 'file' && filePorts) {
      const page = await filePorts.search(request);
      fileContentsAvailable = page.includes_file_contents;
      results.push(...page.files.map(item => ({ kind: 'file' as const, item })));
      next = page.next_offset;
    } else {
      const page = await ports.search(request);
      results.push(...page.notes.map(item => ({ kind: 'note' as const, item })));
      next = page.next_offset;
    }
  }, () => offset > 0 && results[offset] ? `[data-recovery-result="${offset}"]`
    : fileContentsAvailable || kind === 'note' ? 'input[type=search]' : '[aria-pressed="true"]');

  const render = (): void => {
    body.replaceChildren();
    body.setAttribute('aria-busy', String(busy));
    if (error) body.append(paragraph(error, 'alert'));

    if (recovered) {
      const link = doc.createElement('a');
      link.href = kind === 'file' ? serializeShellRoute('data', 'files', 'record', 'received', recovered)
        : serializeShellRoute('data', 'note', recovered);
      link.textContent = kind === 'file' ? 'Open recovered file' : 'Open recovered note';
      body.append(paragraph(kind === 'file' ? 'Recovered as a new file.' : 'Recovered as a new note.', 'status'),
        actions(link, button('Done', options.onDone)));
      return;
    }

    if (selected) {
      const selection = selected;
      const title = doc.createElement('h4');
      title.textContent = selection.kind === 'note' ? titleOf(selection.item) : selection.item.filename;
      title.tabIndex = -1;
      body.append(title);
      if (selection.kind === 'note') {
        const text = doc.createElement('pre');
        text.textContent = selection.item.body;
        text.tabIndex = 0;
        text.setAttribute('aria-label', 'Saved note text');
        body.append(paragraph(`Saved ${savedDate(selection.item.updated_at)}`), text);
        if (selection.item.truncated) body.append(paragraph('This preview shows the beginning of the note. Recovery copies the full text.'));
      } else {
        body.append(paragraph(fileDetails(selection.item)));
      }
      const recover = button(selection.kind === 'file' ? 'Recover as new file' : 'Recover as new note', () => {
        void perform(selection.kind === 'file' ? 'Verifying and recovering the file…' : 'Recovering the note…', async () => {
          if (selection.kind === 'file' && filePorts) {
            recovered = (await filePorts.recover({ session_id, version_id: selection.item.version_id })).file_id;
          } else if (selection.kind === 'note') {
            recovered = (await ports.recover({ session_id, note_id: selection.item.note_id })).note_id;
          }
          close();
        }, () => recovered ? 'a' : '[data-recovery-confirm]');
      }, true);
      recover.setAttribute('data-recovery-confirm', '');
      body.append(actions(recover, button('Back to results', () => {
        selected = undefined;
        error = '';
        render();
        focus(`[data-recovery-result="${selection.index}"]`);
      })));
      return;
    }

    if (filePorts) {
      const switchKind = (choice: RecoveryKind, label: string): HTMLButtonElement => {
        const control = button(label, () => {
          if (choice === kind) return;
          kind = choice; query = ''; fileContentsAvailable = true;
          void search(0);
        });
        control.setAttribute('aria-pressed', String(choice === kind));
        return control;
      };
      const modes = actions(switchKind('note', 'Notes'), switchKind('file', 'Files'));
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', 'Item to recover');
      body.append(modes);
    }
    const back = button('Back to backup', options.onBack);
    if (kind === 'file' && !fileContentsAvailable) {
      body.append(paragraph('This backup has no stored file contents.', 'status'), actions(back));
      return;
    }
    const form = doc.createElement('form');
    const label = doc.createElement('label');
    label.textContent = kind === 'file' ? 'Search by filename' : 'Search notes by title';
    label.className = 'archive-backup-field';
    const input = doc.createElement('input');
    input.type = 'search';
    input.value = query;
    input.maxLength = 500;
    input.addEventListener('input', () => { query = input.value; });
    label.append(input);
    const submit = button('Search', null, true);
    submit.type = 'submit';
    form.addEventListener('submit', event => { event.preventDefault(); void search(0); });
    form.append(label, actions(submit));
    body.append(form);
    if (results.length) {
      const list = doc.createElement('ul');
      results.forEach((entry, index) => {
        const item = doc.createElement('li');
        const preview = button(entry.kind === 'note' ? titleOf(entry.item) : entry.item.filename, () => {
          if (entry.kind === 'file') {
            selected = { ...entry, index }; error = '';
            render(); focus('h4');
          } else {
            void perform('Opening the saved note…', async () => {
              selected = { kind: 'note', item: await ports.preview({ session_id, note_id: entry.item.note_id }), index };
            }, () => selected ? 'h4' : `[data-recovery-result="${index}"]`);
          }
        });
        preview.setAttribute('data-recovery-result', String(index));
        item.append(preview, paragraph(entry.kind === 'file' ? fileDetails(entry.item) : `Saved ${savedDate(entry.item.updated_at)}`));
        list.append(item);
      });
      body.append(list);
    } else if (!busy && !error) {
      const empty = kind === 'file'
        ? appliedQuery ? 'No saved files match this name.' : 'This backup has no saved files available to recover.'
        : appliedQuery ? 'No notes match this title.' : 'This backup has no notes available to recover.';
      body.append(paragraph(empty, 'status'));
    }
    body.append(next === null ? actions(back) : actions(button(kind === 'file' ? 'Load more files' : 'Load more notes',
      () => { if (next !== null) void search(next); }), back));
  };

  render();
  void search(0);
  return {
    element,
    focus: () => heading.focus(),
    dispose() {
      disposed = true;
      results = [];
      selected = undefined;
      body.replaceChildren();
      close();
    },
  };
};
