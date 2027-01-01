/** D-403 (D-403) — Settings ▸ Server ▸ Storage: what takes space on the owner's
 *  server, by kind, and the purge they run: *"manual for owner to take action"*.
 *
 *  - The database file, and the space free inside it that Recued fills before the file grows.
 *  - The disk: what is free and the floor Recued keeps, below which new mail and calendar copies wait
 *    for room (the owner's copies have no quota of their own). Near or at the floor, the kind that
 *    grew most in 30 days is named (slice 6), since that is where room is most likely found.
 *  - One row per kind: items, size where the server knows it, oldest item, added in 30 days.
 *  - A kind that can be purged offers **Delete older than…**: choose 3 months, 6 months, a year or a
 *    date, by the date the kind is purged by (a row's last save, a run's start, a reading's time);
 *    preview what goes (nothing is deleted yet); export first where the kind has an export (a Records
 *    kind's export is all its rows: `records.export` takes no date); then **Delete N items**, the
 *    button naming the count. The server binds the delete to the preview and refuses it if the count
 *    moved. A kind that can't be purged says why, in a word.
 *
 *  Built with DOM calls, not markup strings: every word on it is the server's or the owner's. */
import { scrollSettingsTarget } from './settings-scroll.js';
import {
  formatPressureBytes,
  parseRecordsStorageKind,
  type AuditExportPage,
  type AuditExportRequest,
  type RecordsPackRef,
  type StorageDiskInfo,
  type StorageKindHold,
  type StorageKindRow,
  type StorageKindsResponse,
  type StoragePurgePreview,
  type StoragePurgePreviewRequest,
  type StoragePurgeRunRequest,
  type StoragePurgeRunResult,
  type StorageKeepFromRequest,
  type StorageKeepFromResult,
} from '@recued/contracts';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const STORAGE_SPACE_HOST_ATTR = 'data-recued-storage-space-host';
/** Each control's stable hook, for tests and the browser checks. */
export const STORAGE_SPACE_ACTION_ATTR = 'data-recued-storage-action';

export interface MountStorageSpacePanelOptions {
  host: HTMLElement;
  /** `storage.kinds.read`. */
  readKinds: () => Promise<StorageKindsResponse>;
  /** `storage.purge.preview`. */
  preview: (args: StoragePurgePreviewRequest) => Promise<StoragePurgePreview>;
  /** `storage.purge.run`. */
  run: (args: StoragePurgeRunRequest) => Promise<StoragePurgeRunResult>;
  /** `storage.copies.keep_from`: "Fetch older again" on a mailbox or a calendar kept from a date. Absent ⇒ not offered. */
  keepFrom?: (args: StorageKeepFromRequest) => Promise<StorageKeepFromResult>;
  /** `records.export` as CSV, for "Export all rows first" on a Records kind: it takes no date, so it
   *  saves the whole kind. Absent ⇒ no export offered. */
  exportRecords?: (args: { owner: RecordsPackRef; entity: string; format: 'csv' }) => Promise<{ csv: string }>;
  /** `audit.export.page`, for "Export them first" on run history. Absent ⇒ no export offered. */
  exportRuns?: (args: AuditExportRequest) => Promise<AuditExportPage>;
  /** Saves a file; tests pass their own. */
  download?: (filename: string, text: string, type: string) => void;
  now?: () => number;
}

export interface StorageSpacePanelMount {
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  hasInFlightWork(): boolean;
  hasUnsavedChanges(): boolean;
  dispose(): void;
}

/** The disk line: plain while there is room, a warning near the floor and at it. An unmeasured disk
 *  is never low or full (the server reads it as open), so only the plain line can lack a figure. */
export const storageDiskWords = (room: StorageDiskInfo): string => {
  const free = room.free_bytes === undefined ? undefined : formatPressureBytes(room.free_bytes);
  const floor = formatPressureBytes(room.floor_bytes);
  const amounts = free === undefined ? `Recued keeps ${floor} in reserve.`
    : `${free} free · ${floor} reserve.`;
  if (room.level === 'full') {
    return `${amounts} New mail and calendar copies are waiting for space. Nothing has been deleted.`;
  }
  return `${amounts} New mail and calendar copies will pause when free space reaches the reserve.`;
};

/** D-403 slice 6 — near the floor or at it, the kind that grew most in 30 days; otherwise nothing. */
export const storageGrowingWords = (data: Pick<StorageKindsResponse, 'disk' | 'growing'>): string | undefined =>
  data.disk && data.disk.level !== 'ok' && data.growing
    ? `${data.growing.label} grew most in the last 30 days (+${formatPressureBytes(data.growing.added_bytes_30d)}).`
    : undefined;

const HOLD_WORDS: Record<StorageKindHold, string> = {
  yours: 'Yours, never deleted here',
  with_source: 'Goes when its source goes',
  resyncs: 'Would come back on the next sync',
  only_copy: 'The only copy: delete each where it is shown',
  from_folder: "Read from your folder: its next scan reads it again",
  not_yet: 'Not yet',
  once: 'Kept so nothing happens twice',
  visitor_record: 'Kept: each is a booking or the sealed record of what a visitor sent',
  history: 'Kept: your records\' history, which payments and refunds are checked against',
  import: 'Goes when the import ends, or when you cancel it on its recipe\'s page',
};

/** The date a kind is purged by, in the form's legend and the preview. */
const BY_WORDS: Record<NonNullable<StorageKindRow['purge']>['by'], string> = {
  saved: 'saved', started: 'started', taken: 'taken', received: 'received', ended: 'ended', active: 'last active', visited: 'visited',
};

/** D-403 slice 4 — what a mailbox purge leaves alone, said beside its preview. */
export const MAIL_COPIES_PURGE_NOTE = 'Your mailbox keeps the originals. Recued deletes its copies and stops syncing older mail.';
/** D-403 slice 4 — what a calendar purge leaves alone. */
export const CALENDAR_COPIES_PURGE_NOTE = 'Your calendar keeps the originals. Recued deletes its copies and stops syncing events that ended before this date.';

/** D-403 slice 4 — what a purge of received files deletes: only Recued's copy of each. */
export const FILES_COPIES_PURGE_NOTE = 'Recued deletes only its own copy of each: they came from an email, a chat app, a connected account, a watched folder or the web.';

/** What a copy's purge leaves alone, by its kind; none for the rest. */
const copiesPurgeNote = (kind: string): string | undefined =>
  kind.startsWith('mail:') ? MAIL_COPIES_PURGE_NOTE : kind.startsWith('calendar:') ? CALENDAR_COPIES_PURGE_NOTE
    : kind.startsWith('files:') ? FILES_COPIES_PURGE_NOTE : undefined;

/** Why the preview's items from before the date that stay, stay. */
const keptWords = (kind: string, kept: number, itemWord: string): string => kind === 'runs'
  ? `${itemWords(kept, itemWord)} will stay because you chose to keep ${kept === 1 ? 'it' : 'them'} in Logs.`
  : `${itemWords(kept, itemWord)} from before then ${kept === 1 ? 'stays' : 'stay'}: ${kind.startsWith('calendar:')
    ? `${kept === 1 ? 'it stands' : 'each stands'} for a whole series, which may still be running`
    : kind === 'webhook_deliveries'
      ? `${kept === 1 ? 'it still guards' : 'they still guard'} against a retry from the sender, something still waits on ${kept === 1 ? 'it' : 'them'}, or you chose to keep ${kept === 1 ? 'it' : 'them'}`
      : `something still uses ${kept === 1 ? 'it' : 'them'}`}.`;

/** The received files from before the date that stay because Recued holds their only copy (the owner,
 *  2026-11-27, choosing "Leave them out"). */
const onlyCopyWords = (n: number): string =>
  `${itemWords(n, 'files')} from before then that you uploaded, were sent through a drop link or a tool made ${n === 1 ? 'stays' : 'stay'}: `
  + `Recued holds ${n === 1 ? 'its' : 'their'} only copy. Delete ${n === 1 ? 'it' : 'each'} in Data → Files.`;

/** A mailbox's purge: the attachments that go with its messages, and those another use keeps. */
const attachmentWords = (attachments: NonNullable<StoragePurgePreview['attachments']>, messages: number): string => {
  const { items, bytes, kept } = attachments;
  const going = items > 0 && messages > 0 ? `This also removes ${itemWords(items, 'attachments')} unused elsewhere`
    + `${bytes ? `, about ${formatPressureBytes(bytes)}` : ''}.` : '';
  const staying = kept ? `Recued keeps ${itemWords(kept, 'attachments')} still in use.` : '';
  return [going, staying].filter(Boolean).join(' ');
};

/** What a preview found, in words: how many, from when to when, how much, what stays and why, and
 *  what the purge leaves alone. Nothing is deleted yet when this shows. */
export const storagePreviewWords = (row: Pick<StorageKindRow, 'kind' | 'item_words' | 'purge'>,
  preview: Pick<StoragePurgePreview, 'items' | 'bytes' | 'oldest_at' | 'newest_at' | 'kept' | 'only_copy' | 'attachments' | 'by'>): string => {
  const { items, bytes, oldest_at: oldest, newest_at: newest, kept, only_copy: onlyCopy } = preview;
  const attached = preview.attachments ? attachmentWords(preview.attachments, items) : '';
  // By one of a Records kind's own dates, in the pack's words: "36 rows by Day from …".
  const own = preview.by !== undefined ? row.purge?.dates?.find((date) => date.field === preview.by) : undefined;
  // "3 visits on Jun 15", not "3 visits visited": the noun says it.
  const by = own ? `by ${own.label}` : row.purge && row.purge.by !== 'visited' ? BY_WORDS[row.purge.by] : undefined;
  const note = copiesPurgeNote(row.kind);
  const range = oldest === undefined || newest === undefined ? '' : dateWords(oldest) === dateWords(newest)
    ? ` on ${dateWords(oldest)}` : ` from ${dateWords(oldest)} to ${dateWords(newest)}`;
  const found = items === 0 ? (row.kind === 'runs' && kept ? 'No runs are eligible for cleanup before that date.' : 'Nothing is older than that.')
    : `${itemWords(items, row.item_words)}${range && by ? ` ${by}` : ''}${range}`
    + `${bytes ? `, about ${formatPressureBytes(bytes)}` : ''}. Nothing is deleted yet.`;
  return found + (kept ? ` ${keptWords(row.kind, kept, row.item_words)}` : '') + (attached ? ` ${attached}` : '')
    + (onlyCopy ? ` ${onlyCopyWords(onlyCopy)}` : '') + (items > 0 && note ? ` ${note}` : '');
};

/** What a purge did, in words: how many went, with a mailbox's attachments, and the space it freed:
 *  inside the database file for rows, on the disk for a received file's bytes. */
export const storageReceiptWords = (row: Pick<StorageKindRow, 'kind' | 'item_words'>,
  result: Pick<StoragePurgeRunResult, 'deleted' | 'bytes_freed' | 'attachments' | 'kept'>): string => {
  const { deleted, bytes_freed: freed, attachments, kept } = result;
  const keptNote = kept ? ` ${itemWords(kept, row.item_words)} stayed because you chose to keep ${kept === 1 ? 'it' : 'them'} in Logs.` : '';
  if (deleted === 0) return 'Nothing was deleted.' + keptNote;
  const freedWhere = [
    ...(freed ? [`about ${formatPressureBytes(freed)} ${row.kind.startsWith('files:') ? 'on the disk' : 'inside the database file'}`] : []),
    ...(attachments?.bytes_freed ? [`about ${formatPressureBytes(attachments.bytes_freed)} on the disk`] : []),
  ];
  return `Deleted ${itemWords(deleted, row.item_words)}${attachments?.deleted ? ` and ${itemWords(attachments.deleted, 'attachments')}` : ''}.`
    + keptNote + (freedWhere.length ? ` That freed ${freedWhere.join(' and ')}.` : '');
};

const CHOICES = [
  { id: '3', label: '3 months ago', months: 3 },
  { id: '6', label: '6 months ago', months: 6 },
  { id: '12', label: 'A year ago', months: 12 },
  { id: 'date', label: 'A date' },
] as const;
type ChoiceId = (typeof CHOICES)[number]['id'];

interface PurgeForm {
  row: StorageKindRow;
  /** D-403 — `refetch`: move a mailbox's or a calendar's start date back ("Fetch older again"). */
  mode?: 'refetch';
  refetched?: StorageKeepFromResult;
  /** One of a Records kind's own dates to go by (`purge.dates[].field`); undefined ⇒ when each row was saved. */
  by?: string;
  choice: ChoiceId;
  date: string;
  busy: 'preview' | 'export' | 'run' | null;
  preview?: StoragePurgePreview;
  result?: StoragePurgeRunResult;
  error?: string;
  exported?: string;
  available: boolean;
  operation: number;
  dateError: boolean;
  unconfirmed: boolean;
  view?: PurgeView;
}

interface PurgeView {
  section: HTMLElement;
  holder: HTMLTableRowElement;
  heading: HTMLElement;
  legend: HTMLElement;
  fields: HTMLFieldSetElement;
  radios: HTMLInputElement[];
  /** The kind's own dates to go by, and when each row was saved; none when the kind has no date. */
  byFields?: HTMLFieldSetElement;
  byRadios: HTMLInputElement[];
  date: HTMLInputElement;
  dateError: HTMLElement;
  error: HTMLElement;
  unavailable: HTMLElement;
  progress: HTMLElement;
  preview: HTMLElement;
  exported: HTMLElement;
  receipt: HTMLElement;
  blocked: HTMLElement;
  actions: HTMLElement;
  /** The refetch form's words on what moving the date back does. */
  note?: HTMLElement;
}

const count = (n: number): string => n.toLocaleString('en-US');
const itemWords = (n: number, words: string): string => `${count(n)} ${n === 1 ? words.replace(/s$/u, '') : words}`;
const dateWords = (at: number): string => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const isoDay = (at: number): string => {
  const d = new Date(at);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The cutoff a choice means: midnight, that many calendar months back, or the chosen day's midnight. */
export const storagePurgeCutoff = (choice: ChoiceId, date: string, now: number): number | undefined => {
  if (choice === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return undefined;
    const at = new Date(`${date}T00:00:00`).getTime();
    return Number.isFinite(at) ? at : undefined;
  }
  const months = CHOICES.find((option) => option.id === choice)!;
  const at = new Date(now);
  at.setHours(0, 0, 0, 0);
  at.setMonth(at.getMonth() - ('months' in months ? months.months : 0));
  return at.getTime();
};

export const mountStorageSpacePanel = (opts: MountStorageSpacePanelOptions): StorageSpacePanelMount => {
  const doc = opts.host.ownerDocument;
  const now = opts.now ?? Date.now;
  let data: StorageKindsResponse | undefined;
  let loadError: string | undefined;
  let form: PurgeForm | undefined;
  let disposed = false;
  let generation = 0;
  let reading: { generation: number; promise: Promise<void> } | undefined;
  let pending: Promise<void> = Promise.resolve();
  opts.host.setAttribute(STORAGE_SPACE_HOST_ATTR, '');

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = value;
      else node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  };
  const action = (name: string, label: string, onClick: () => void, extra: Record<string, string> = {}): HTMLButtonElement => {
    const button = el('button', { type: 'button', class: 'storage-space-btn', [STORAGE_SPACE_ACTION_ATTR]: name,
      'data-focus-key': `${name}:${extra['data-kind'] ?? ''}`, ...extra }, label);
    button.addEventListener('click', () => {
      if (!disposed && !button.disabled && opts.host.contains(button) && !button.closest('[hidden]')) onClick();
    });
    return button;
  };
  const focus = (node: HTMLElement, reveal = true): void => {
    node.focus({ preventScroll: true });
    if (reveal) scrollSettingsTarget(node, 'nearest');
  };
  const visible = (node: HTMLElement): boolean => {
    const rect = node.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < (doc.defaultView?.innerHeight ?? 0);
  };
  const findFocus = (key: string): HTMLElement | undefined =>
    [...opts.host.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node => node.getAttribute('data-focus-key') === key);
  const text = (node: HTMLElement, value: string): void => { if (node.textContent !== value) node.textContent = value; };
  const download = opts.download ?? ((filename: string, body: string, type: string) => {
    const view = doc.defaultView;
    if (!view || typeof view.URL?.createObjectURL !== 'function') throw new Error('You cannot download files here.');
    const url = view.URL.createObjectURL(new view.Blob([body], { type }));
    const link = el('a', { href: url, download: filename });
    link.hidden = true;
    (doc.body ?? opts.host).append(link);
    try { link.click(); } finally { link.remove(); view.URL.revokeObjectURL(url); }
  });

  const heading = el('h2', { tabindex: '-1', 'data-focus-key': 'heading', text: 'What takes space' });
  const readStatus = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', class: 'storage-space-progress', 'data-focus-key': 'loading' });
  const readError = el('p', { role: 'alert', class: 'storage-space-error' });
  const retry = action('retry', 'Try again', () => { void load(true); });
  const readFeedback = el('div', { class: 'storage-space-read-feedback' }, readStatus, readError, retry);
  const diskTitle = el('strong');
  const diskStatus = el('p');
  const disk = el('div', { class: 'storage-space-disk', 'data-recued-storage-disk': '' }, diskTitle, diskStatus);
  const fileSize = el('strong');
  const reusable = el('p');
  const database = el('div', { class: 'storage-space-database', 'data-recued-storage-database': '' }, fileSize, reusable);
  const growth = el('span');
  const jump = action('show', 'Show in list', () => {
    const target = data?.growing && rows.get(data.growing.kind);
    if (!target || !data?.kinds.some(row => row.kind === target.row.kind)) return;
    if (target.node.hidden) { filter.value = ''; filterRows(); }
    // Review the data first. The shortcut never opens a destructive action.
    focus(target.title, false);
    scrollSettingsTarget(target.node, 'center');
  });
  const growing = el('div', { class: 'storage-space-growing', 'data-recued-storage-growing': '' }, growth, jump);
  const overview = el('div', { class: 'storage-space-overview' }, disk, database, growing);
  const filter = el('input', { type: 'search', 'aria-label': 'Filter stored data', placeholder: 'Filter data' });
  const countLabel = el('span', { role: 'status', 'aria-atomic': 'true' });
  const clear = action('clear', 'Clear', () => { filter.value = ''; filterRows(); focus(filter); });
  const tools = el('div', { class: 'storage-space-tools' }, filter, clear, countLabel);
  const empty = el('p', { class: 'storage-space-note', text: 'No stored kinds to show.' });
  const body = el('tbody', { role: 'rowgroup' });
  const table = el('table', { class: 'storage-space-table', role: 'table', 'aria-label': 'What takes space' },
    el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' },
      ...['Kind', 'Items', 'Size', 'Oldest', 'Last 30 days', 'Actions'].map((value, index) =>
        el('th', { scope: 'col', role: 'columnheader' }, el('span', { class: index === 5 ? 'storage-space-sr-only' : '', text: value }))))), body);
  const root = el('section', { class: 'storage-space', 'aria-label': 'What takes space', 'data-recued-storage-space': '' },
    heading, readFeedback, overview, tools, empty, table);
  opts.host.replaceChildren(root);

  interface RowView { node: HTMLTableRowElement; title: HTMLElement; values: HTMLElement[]; actions: HTMLElement; row: StorageKindRow }
  const rows = new Map<string, RowView>();
  const filterRows = (): void => {
    const terms = filter.value.trim().toLowerCase().split(/\s+/u);
    const total = data?.kinds.length ?? 0;
    let shown = 0;
    let pinned = false;
    for (const { row, node } of rows.values()) {
      const search = `${row.label} ${row.item_words} ${row.group}`.toLowerCase();
      // Keep the native editor attached even if a refresh retires its row.
      // Only current inventory contributes to the count.
      const editing = form?.row.kind === row.kind;
      const current = !editing || data?.kinds.some(entry => entry.kind === row.kind);
      const matches = current && terms.every(term => search.includes(term));
      node.hidden = !matches && !editing;
      if (editing && !matches) pinned = true;
      if (matches) shown++;
    }
    tools.hidden = total === 0 && !form;
    clear.hidden = !filter.value;
    table.hidden = !shown && !form;
    empty.hidden = !data || !table.hidden;
    text(empty, total ? 'No matching data. Try another name or clear the filter.' : 'No stored kinds to show.');
    text(countLabel, (filter.value ? `${shown} of ${total}` : `${total} data ${total === 1 ? 'type' : 'types'}`)
      + (pinned ? ' · Open review kept in view' : ''));
  };
  filter.addEventListener('input', filterRows);
  const canExport = (row: StorageKindRow): boolean =>
    (row.purge?.export === 'records' && parseRecordsStorageKind(row.kind) !== undefined && opts.exportRecords !== undefined)
    || (row.kind === 'runs' && row.purge?.export === 'runs' && opts.exportRuns !== undefined);
  const patchRow = (row: StorageKindRow): RowView => {
    let view = rows.get(row.kind);
    if (!view) {
      const title = el('th', { scope: 'row', role: 'rowheader', tabindex: '-1' });
      const values = ['Items', 'Size', 'Oldest', 'Last 30 days'].map(label => el('span', { class: 'storage-space-cell-value', 'data-label': label }));
      const actions = el('td', { class: 'storage-space-action', role: 'cell' });
      const node = el('tr', { role: 'row', 'data-recued-storage-kind': row.kind }, title,
        ...values.map(value => el('td', { role: 'cell' }, el('span', { class: 'storage-space-cell-label', 'aria-hidden': 'true', text: value.dataset.label! }), value)), actions);
      view = { node, title, values, actions, row }; rows.set(row.kind, view);
    }
    view.row = row;
    // A mailbox whose copies a purge took says from when it keeps them.
    text(view.title, row.kept_from === undefined ? row.label : `${row.label} (kept from ${dateWords(row.kept_from)})`);
    [row.items === undefined ? '—' : itemWords(row.items, row.item_words),
      row.bytes === undefined ? '—' : formatPressureBytes(row.bytes),
      row.oldest_at === undefined ? '—' : dateWords(row.oldest_at),
      row.added_30d === undefined ? '—' : `+${count(row.added_30d)}`
        + (row.added_bytes_30d ? ` (${formatPressureBytes(row.added_bytes_30d)})` : '')].forEach((value, index) => text(view!.values[index]!, value));
    const refetchable = row.refetch !== undefined && row.kept_from !== undefined && opts.keepFrom !== undefined;
    if (row.purge || refetchable) {
      const find = (name: string) => view!.actions.querySelector<HTMLButtonElement>(`[${STORAGE_SPACE_ACTION_ATTR}="${name}"]`);
      const wanted = [
        ...(row.purge ? [find('open') ?? action('open', 'Delete older than…', () => openForm(view!.row), { 'data-kind': row.kind })] : []),
        // D-403 — a mailbox or a calendar kept from a date can fetch its older copies again.
        ...(refetchable ? [find('refetch') ?? action('refetch', 'Fetch older again…', () => openRefetch(view!.row), { 'data-kind': row.kind })] : []),
      ];
      if (wanted.some((button, index) => view!.actions.children[index] !== button) || view.actions.children.length !== wanted.length) {
        view.actions.replaceChildren(...wanted);
      }
      for (const button of wanted) {
        button.disabled = form?.busy != null;
        button.setAttribute('aria-label', button.getAttribute(STORAGE_SPACE_ACTION_ATTR) === 'refetch'
          ? `Fetch ${row.label} from an earlier date` : `Delete ${row.label} older than a date`);
      }
    } else text(view.actions, row.hold ? HOLD_WORDS[row.hold] : '');
    return view;
  };

  const patchInventory = (): void => {
    overview.hidden = !data;
    if (!data) { filterRows(); return; }
    const { file_bytes, free_bytes } = data.database;
    text(fileSize, `Database file · ${formatPressureBytes(file_bytes)}`);
    text(reusable, free_bytes > 0
      ? `${formatPressureBytes(free_bytes)} inside the file can be reused before it grows.`
      : 'No unused space inside the file.');
    const room = data.disk;
    disk.hidden = !room;
    if (room) {
      disk.dataset.level = room.level;
      text(diskTitle, room.level === 'full' ? 'Disk reserve reached' : room.level === 'low' ? 'Low disk space' : 'Disk space');
      if (room.level === 'ok') disk.removeAttribute('role'); else disk.setAttribute('role', 'alert');
      text(diskStatus, storageDiskWords(room));
    }
    const grew = storageGrowingWords(data);
    growing.hidden = grew === undefined;
    if (grew !== undefined) {
      text(growth, grew);
      jump.hidden = !data.kinds.some(row => row.kind === data?.growing?.kind);
      jump.setAttribute('aria-label', `Show ${data.growing?.label} in list`);
    }
    const current = new Set(data.kinds.map(row => row.kind));
    for (const [kind, view] of rows) {
      if (!current.has(kind) && kind !== form?.row.kind) { view.node.remove(); rows.delete(kind); }
    }
    // Keep the active form and its native editor connected, even if a read changes row order.
    for (const row of data.kinds) {
      const view = patchRow(row);
      if (!view.node.isConnected || !form) body.append(view.node);
    }
    filterRows();
    if (form) {
      const row = data.kinds.find(row => row.kind === form!.row.kind);
      form.available = form.mode === 'refetch' ? !!row?.refetch || !!form.refetched : !!row?.purge;
      if (row?.purge?.by !== form.row.purge?.by && !form.busy) form.preview = undefined;
      if (row) form.row = row;
      if (!form.available && !form.busy) form.preview = undefined;
    }
  };

  /** D-403 — "Fetch older again": the start date moves back, and the copies from then on come again. */
  const patchRefetch = (open: PurgeForm): void => {
    const view = open.view!;
    const keptFrom = open.row.kept_from;
    text(view.heading, `Fetch ${open.row.label} from an earlier date`);
    text(view.note!, keptFrom === undefined ? '' : `Recued keeps them from ${dateWords(keptFrom)}. From the date you choose, it fetches the `
      + `${open.row.item_words} again, as its first sync did. They come back as copies: no automation runs for them, and nobody is answered.`);
    view.note!.hidden = !!open.refetched;
    view.fields.hidden = !!open.refetched;
    view.fields.disabled = open.busy !== null || !open.available;
    view.date.disabled = false;
    view.date.setAttribute('aria-invalid', String(open.dateError));
    view.dateError.hidden = !open.dateError;
    text(view.error, open.error ?? ''); view.error.hidden = !open.error;
    view.unavailable.hidden = open.available || !!open.refetched;
    text(view.progress, 'Moving the start date back…');
    view.progress.hidden = !open.busy;
    view.preview.hidden = true; view.exported.hidden = true; view.blocked.hidden = true;
    view.receipt.hidden = !open.refetched;
    if (open.refetched) text(view.receipt, `Recued is fetching the ${open.row.item_words} from ${dateWords(open.refetched.from)} again. `
      + 'This can take a while; the row says from when it keeps them.');
    const buttons: HTMLButtonElement[] = [];
    if (!open.refetched && open.available) {
      const from = storagePurgeCutoff('date', open.date, now());
      const fetch = action('refetch-run', from === undefined ? 'Fetch them again' : `Fetch from ${dateWords(from)}`, () => { void doRefetch(open); });
      fetch.disabled = open.busy !== null; buttons.push(fetch);
    }
    const cancel = action(open.refetched ? 'close' : 'cancel', open.refetched ? 'Done' : 'Cancel', () => closeForm(open));
    cancel.disabled = open.busy !== null; buttons.push(cancel);
    view.actions.replaceChildren(...buttons);
  };

  const patchForm = (open: PurgeForm): void => {
    if (open.mode === 'refetch') { patchRefetch(open); return; }
    const view = open.view!;
    const active = doc.activeElement as HTMLElement | null;
    const key = active && view.section.contains(active) ? active.getAttribute('data-focus-key') : null;
    text(view.heading, open.preview && open.row.purge
      ? `${open.row.label} · before ${dateWords(open.preview.before)}`
      : open.result ? open.row.label : `Delete ${open.row.label} older than…`);
    const by = open.by !== undefined ? undefined : open.row.purge ? BY_WORDS[open.row.purge.by] : undefined;
    text(view.legend, open.by !== undefined ? 'Before' : by ? `${by[0]!.toUpperCase()}${by.slice(1)} before` : 'Older than');
    view.fields.hidden = !!open.result;
    view.fields.disabled = open.busy !== null || !open.available;
    for (const input of view.radios) if (input.checked !== (input.value === open.choice)) input.checked = input.value === open.choice;
    if (view.byFields) { view.byFields.hidden = !!open.result; view.byFields.disabled = open.busy !== null || !open.available; }
    for (const input of view.byRadios) if (input.checked !== (input.value === (open.by ?? ''))) input.checked = input.value === (open.by ?? '');
    view.date.disabled = open.choice !== 'date';
    view.date.parentElement!.hidden = open.choice !== 'date';
    view.date.setAttribute('aria-invalid', String(open.dateError));
    view.dateError.hidden = !open.dateError;
    text(view.error, open.error ?? ''); view.error.hidden = !open.error;
    view.unavailable.hidden = open.available || !!open.result;
    text(view.progress, open.busy === 'preview' ? 'Counting older items…' : open.busy === 'export' ? 'Preparing your export…' : 'Deleting the previewed items…');
    view.progress.hidden = !open.busy;
    view.preview.hidden = !open.preview || !!open.result;
    if (open.preview) text(view.preview, storagePreviewWords(open.row, open.preview));
    text(view.exported, open.exported ? `Saved ${open.exported}.` : ''); view.exported.hidden = !open.exported || !!open.result;
    view.receipt.hidden = !open.result;
    view.blocked.hidden = !open.result?.blocked;
    if (open.result) {
      const { blocked } = open.result;
      text(view.receipt, storageReceiptWords(open.row, open.result));
      text(view.blocked, open.row.kind === 'conversations'
        ? `${itemWords(blocked, open.row.item_words)} stayed: ${blocked === 1 ? 'it was' : 'they were'} used again while the purge ran.`
        : `${itemWords(blocked, open.row.item_words)} stayed: other records point at them.`);
    }
    const buttons: HTMLButtonElement[] = [];
    if (!open.result && open.available) {
      const preview = open.preview;
      if (!preview) buttons.push(action('preview', 'Preview', () => { void doPreview(open); }));
      else if (preview.items > 0) {
        if (canExport(open.row)) buttons.push(action('export', open.row.purge?.export === 'records' ? 'Export all rows first' : 'Export them first', () => { void doExport(open, preview); }));
        const run = action('run', `Delete ${itemWords(preview.items, open.row.item_words)}`, () => { void doRun(open, preview); });
        run.classList.add('storage-space-btn--danger'); buttons.push(run);
      }
      for (const button of buttons) button.disabled = open.busy !== null;
    }
    const cancel = action(open.result ? 'close' : 'cancel', open.result ? 'Done' : 'Cancel', () => closeForm(open));
    cancel.disabled = open.busy === 'run'; buttons.push(cancel);
    view.actions.replaceChildren(...buttons);
    // Read refreshes can replace buttons, but never the date input or the focused radio.
    if (key && active && !active.isConnected) { const target = findFocus(key); if (target) focus(target, false); }
    else if (active && view.fields.contains(active) && !open.available && !open.busy) focus(view.unavailable);
  };
  const patch = (): void => {
    if (disposed) return;
    readStatus.hidden = !reading;
    text(readStatus, data ? 'Updating space measurements…' : 'Measuring…');
    readError.hidden = !loadError || !!reading; text(readError, loadError ?? '');
    retry.hidden = !loadError || !!reading;
    readFeedback.hidden = !reading && !loadError;
    patchInventory();
    if (form) patchForm(form);
  };

  // Revealing the heading alone can strand every date choice below the viewport.
  const revealEditor = (view: PurgeView): void => {
    focus(view.heading, false);
    scrollSettingsTarget(view.section);
  };
  const openForm = (row: StorageKindRow): void => {
    if (form?.busy || !row.purge) return;
    form?.view?.holder.remove();
    const open: PurgeForm = { row, choice: '6', date: isoDay(now() - 30 * 86_400_000), busy: null,
      available: true, operation: 0, dateError: false, unconfirmed: false };
    form = open;
    const formHeading = el('h3', { tabindex: '-1', 'data-focus-key': 'purge-heading' });
    const legend = el('legend');
    const fields = el('fieldset', { class: 'storage-space-choices' }, legend);
    // D-403 Q5 — a Records kind's own dates: a backfill saves months of readings on one day, so the owner
    // can go by the date each row is for instead of when it was saved.
    const dates = row.purge.dates ?? [];
    const byRadios = dates.length === 0 ? [] : [{ field: '', label: 'When each row was saved' }, ...dates].map(option => {
      const input = el('input', { type: 'radio', name: 'storage-purge-by', value: option.field, 'data-focus-key': `by:${option.field}` });
      input.addEventListener('change', () => {
        if (disposed || form !== open || open.busy || !input.checked) return;
        open.by = option.field || undefined; open.preview = undefined; open.error = undefined; open.exported = undefined;
        patchForm(open);
      });
      return input;
    });
    const byFields = dates.length === 0 ? undefined : el('fieldset', { class: 'storage-space-choices' }, el('legend', { text: 'Go by' }),
      el('div', { class: 'storage-space-choice-grid' }, ...byRadios.map((input, index) => el('label', { class: 'storage-space-choice' }, input,
        el('span', { text: index === 0 ? 'When each row was saved' : dates[index - 1]!.label })))));
    const radios = CHOICES.map(option => {
      const input = el('input', { type: 'radio', name: 'storage-purge-older-than', value: option.id, 'data-focus-key': `choice:${option.id}` });
      input.addEventListener('change', () => {
        if (disposed || form !== open || open.busy || !input.checked) return;
        open.choice = option.id; open.preview = undefined; open.error = undefined; open.exported = undefined; open.dateError = false;
        patchForm(open);
      });
      return input;
    });
    const choices = el('div', { class: 'storage-space-choice-grid' }, ...radios.map((input, index) =>
      el('label', { class: 'storage-space-choice' }, input, el('span', { text: CHOICES[index]!.label }))));
    const date = el('input', { type: 'date', 'aria-label': 'The date', max: isoDay(now() - 86_400_000), value: open.date, 'data-focus-key': 'date' });
    const dateError = el('span', { id: 'storage-space-date-error', class: 'storage-space-error', text: 'Choose a date.' });
    const onDate = (): void => {
      if (disposed || form !== open || open.busy || open.choice !== 'date') return;
      open.date = date.value; open.preview = undefined; open.error = undefined; open.exported = undefined; open.dateError = false;
      patchForm(open);
    };
    date.addEventListener('input', onDate); date.addEventListener('change', onDate);
    date.setAttribute('aria-describedby', 'storage-space-date-error');
    fields.append(choices, el('label', { class: 'storage-space-date' }, el('span', { text: 'The date' }), date, dateError));
    const error = el('p', { role: 'alert', class: 'storage-space-error' });
    const unavailable = el('p', { class: 'storage-space-note', role: 'status', tabindex: '-1', 'data-focus-key': 'unavailable',
      text: 'This kind is no longer available for deletion. Your choices are kept here.' });
    const progress = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', 'data-focus-key': 'progress', class: 'storage-space-progress' });
    const preview = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', 'data-focus-key': 'preview', class: 'storage-space-preview' });
    const exported = el('p', { class: 'storage-space-note' });
    const receipt = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', 'data-focus-key': 'receipt', class: 'storage-space-receipt' });
    const blocked = el('p', { class: 'storage-space-note' });
    const actions = el('div', { class: 'storage-space-actions' });
    const section = el('section', { class: 'storage-space-purge', 'aria-label': `Delete ${row.label} older than a date`, 'data-recued-storage-purge': row.kind },
      formHeading, ...(byFields ? [byFields] : []), fields, unavailable, error, progress, preview, exported, receipt, blocked, actions);
    const holder = el('tr', { class: 'storage-space-purge-row', role: 'row' }, el('td', { colspan: '6', role: 'cell' }, section));
    open.view = { section, holder, heading: formHeading, legend, fields, radios, ...(byFields ? { byFields } : {}), byRadios, date, dateError, error, unavailable, progress, preview, exported, receipt, blocked, actions };
    rows.get(row.kind)!.node.after(holder);
    patch(); revealEditor(open.view);
  };
  const openRefetch = (row: StorageKindRow): void => {
    if (form?.busy || row.kept_from === undefined || !row.refetch || !opts.keepFrom) return;
    form?.view?.holder.remove();
    const latest = row.kept_from - 86_400_000;
    const earliest = row.refetch.earliest_at;
    // A year before the date it keeps from, or as far as the mailbox lists.
    const proposed = Math.max(row.kept_from - 365 * 86_400_000, earliest ?? 0);
    const open: PurgeForm = { row, mode: 'refetch', choice: 'date', date: isoDay(Math.min(proposed, latest)), busy: null,
      available: true, operation: 0, dateError: false, unconfirmed: false };
    form = open;
    const formHeading = el('h3', { tabindex: '-1', 'data-focus-key': 'purge-heading' });
    const note = el('p', { class: 'storage-space-note' });
    const legend = el('legend', { text: 'Keep them from' });
    const fields = el('fieldset', { class: 'storage-space-choices' }, legend);
    const date = el('input', { type: 'date', 'aria-label': 'The date', max: isoDay(latest), value: open.date, 'data-focus-key': 'date',
      ...(earliest !== undefined ? { min: isoDay(earliest) } : {}) });
    const dateError = el('span', { id: 'storage-space-refetch-date-error', class: 'storage-space-error',
      text: `Choose a date before ${dateWords(row.kept_from)}${earliest !== undefined ? `, from ${dateWords(earliest)} on` : ''}.` });
    const onDate = (): void => {
      if (disposed || form !== open || open.busy) return;
      open.date = date.value; open.error = undefined; open.dateError = false;
      patchForm(open);
    };
    date.addEventListener('input', onDate); date.addEventListener('change', onDate);
    date.setAttribute('aria-describedby', 'storage-space-refetch-date-error');
    fields.append(el('label', { class: 'storage-space-date' }, el('span', { text: 'The date' }), date, dateError));
    const error = el('p', { role: 'alert', class: 'storage-space-error' });
    const unavailable = el('p', { class: 'storage-space-note', role: 'status', tabindex: '-1', 'data-focus-key': 'unavailable',
      text: 'This can no longer fetch older copies. Your choice is kept here.' });
    const progress = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', 'data-focus-key': 'progress', class: 'storage-space-progress' });
    const preview = el('p', { class: 'storage-space-preview' });
    const exported = el('p', { class: 'storage-space-note' });
    const receipt = el('p', { role: 'status', 'aria-atomic': 'true', tabindex: '-1', 'data-focus-key': 'receipt', class: 'storage-space-receipt' });
    const blocked = el('p', { class: 'storage-space-note' });
    const actions = el('div', { class: 'storage-space-actions' });
    const section = el('section', { class: 'storage-space-purge', 'aria-label': `Fetch ${row.label} from an earlier date`, 'data-recued-storage-refetch': row.kind },
      formHeading, note, fields, unavailable, error, progress, receipt, actions);
    const holder = el('tr', { class: 'storage-space-purge-row', role: 'row' }, el('td', { colspan: '6', role: 'cell' }, section));
    open.view = { section, holder, heading: formHeading, legend, fields, radios: [], byRadios: [], date, dateError, error, unavailable,
      progress, preview, exported, receipt, blocked, actions, note };
    rows.get(row.kind)!.node.after(holder);
    patch(); revealEditor(open.view);
  };
  const doRefetch = async (open: PurgeForm): Promise<void> => {
    if (disposed || form !== open || open.busy || !open.available || !opts.keepFrom || open.row.kept_from === undefined) return;
    const from = storagePurgeCutoff('date', open.date, now());
    const earliest = open.row.refetch?.earliest_at;
    // The picker's own bounds, as days: before the day it keeps from, and no earlier than the window.
    if (from === undefined || open.date > isoDay(open.row.kept_from - 86_400_000) || (earliest !== undefined && open.date < isoDay(earliest))) {
      open.dateError = true; patchForm(open); focus(open.view!.date); return;
    }
    generation++; reading = undefined;
    const operation = begin(open, 'run');
    try {
      const result = await opts.keepFrom({ kind: open.row.kind, from });
      if (!owns(open, operation)) return;
      settle(open, () => { open.refetched = result; }, () => open.view!.receipt);
      void load();
    } catch (error) {
      if (!owns(open, operation)) return;
      settle(open, () => { open.error = humanizeRpcError(error); }, () => open.view!.actions.querySelector('button')!);
    }
  };
  const closeForm = (open: PurgeForm): void => {
    if (disposed || form !== open || open.busy === 'run') return;
    open.operation++; open.view!.holder.remove(); form = undefined; patch();
    const row = rows.get(open.row.kind);
    const actionName = open.mode === 'refetch' ? 'refetch' : 'open';
    const trigger = row?.actions.querySelector<HTMLElement>(`[${STORAGE_SPACE_ACTION_ATTR}="${actionName}"]`);
    focus(row?.node.hidden ? filter : trigger ?? heading);
  };
  const owns = (open: PurgeForm, operation: number): boolean => !disposed && form === open && open.operation === operation;
  const begin = (open: PurgeForm, busy: NonNullable<PurgeForm['busy']>): number => {
    open.busy = busy; open.error = undefined; const operation = ++open.operation;
    patch(); focus(open.view!.progress); return operation;
  };
  const settle = (open: PurgeForm, update: () => void, target: () => HTMLElement): void => {
    const progress = open.view!.progress;
    const owner = doc.activeElement === progress;
    const reveal = visible(progress);
    update(); open.busy = null; patch();
    if (owner) {
      const next = target();
      focus(next.closest('[hidden]') ? (open.view!.unavailable.hidden ? open.view!.heading : open.view!.unavailable) : next, reveal);
    }
  };
  const doPreview = async (open: PurgeForm): Promise<void> => {
    if (disposed || form !== open || open.busy || !open.available) return;
    const before = storagePurgeCutoff(open.choice, open.date, now());
    if (before === undefined) {
      open.dateError = true; patchForm(open); focus(open.view!.date); return;
    }
    const operation = begin(open, 'preview');
    try {
      const preview = await opts.preview({ kind: open.row.kind, before, ...(open.by !== undefined ? { by: open.by } : {}) });
      if (!owns(open, operation)) return;
      settle(open, () => { open.preview = preview; open.unconfirmed = false; }, () => open.view!.preview);
    } catch (error) {
      if (!owns(open, operation)) return;
      settle(open, () => { open.error = humanizeRpcError(error); }, () => open.view!.actions.querySelector('button')!);
    }
  };
  const doExport = async (open: PurgeForm, preview: StoragePurgePreview): Promise<void> => {
    if (disposed || form !== open || open.busy || open.preview !== preview || !canExport(open.row)) return;
    const operation = begin(open, 'export');
    try {
      let filename: string, content: string, type: string;
      const pack = parseRecordsStorageKind(open.row.kind);
      if (open.row.purge?.export === 'records' && pack && opts.exportRecords) {
        const exported = await opts.exportRecords({ owner: { publisher: pack.publisher, pack_slug: pack.pack_slug }, entity: pack.kind, format: 'csv' });
        if (!owns(open, operation)) return;
        filename = `${pack.pack_slug}-${pack.kind}-${isoDay(now())}.csv`; content = exported.csv; type = 'text/csv';
      } else if (open.row.kind === 'runs' && opts.exportRuns) {
        const parts: string[] = [], cursors = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await opts.exportRuns({ until: preview.before, format: 'jsonl', ...(cursor ? { cursor } : {}) });
          if (!owns(open, operation)) return;
          parts.push(page.body); cursor = page.next_cursor;
          if (cursor) {
            if (cursors.has(cursor)) throw new Error('The export repeated a page. Try exporting again.');
            cursors.add(cursor);
          }
        } while (cursor);
        filename = `run-history-before-${isoDay(preview.before)}.jsonl`; content = parts.join(''); type = 'application/x-ndjson';
      } else throw new Error('Export is no longer available for this kind.');
      if (!owns(open, operation)) return;
      download(filename, content, type);
      settle(open, () => { open.exported = filename; }, () => findFocus('run:') ?? open.view!.preview);
    } catch (error) {
      if (!owns(open, operation)) return;
      settle(open, () => { open.error = humanizeRpcError(error); }, () => findFocus('export:') ?? open.view!.preview);
    }
  };
  const doRun = async (open: PurgeForm, preview: StoragePurgePreview): Promise<void> => {
    if (disposed || form !== open || open.busy || open.preview !== preview || !open.available) return;
    // A read started before the delete cannot overwrite its refreshed inventory.
    generation++; reading = undefined;
    const operation = begin(open, 'run');
    try {
      const result = await opts.run({ kind: open.row.kind, before: preview.before, token: preview.token,
        ...(preview.by !== undefined ? { by: preview.by } : {}) });
      if (!owns(open, operation)) return;
      settle(open, () => { open.result = result; open.preview = undefined; open.unconfirmed = false; }, () => open.view!.receipt);
      void load();
    } catch (error) {
      if (!owns(open, operation)) return;
      settle(open, () => { open.preview = undefined; open.unconfirmed = true;
        open.error = `${humanizeRpcError(error)} Preview again to check what remains.`; }, () => open.view!.actions.querySelector('button')!);
    }
  };
  const load = (fromRetry = false): Promise<void> => {
    if (disposed || form?.busy === 'run') return Promise.resolve();
    if (reading) return reading.promise;
    const job = { generation: ++generation, promise: Promise.resolve() };
    reading = job; patch();
    if (fromRetry) focus(readStatus);
    job.promise = (async () => {
      try {
        const result = await opts.readKinds();
        if (disposed || job.generation !== generation) return;
        data = result; loadError = undefined;
      } catch (error) {
        if (disposed || job.generation !== generation) return;
        loadError = humanizeRpcError(error);
      } finally {
        if (!disposed && job.generation === generation) {
          const owner = doc.activeElement === readStatus, reveal = visible(readStatus);
          reading = undefined; patch();
          if (owner) focus(loadError ? retry : heading, reveal);
        }
      }
    })();
    pending = job.promise;
    return pending;
  };
  void load();
  return {
    refresh: () => load(), whenLoaded: () => pending,
    hasInFlightWork: () => !disposed && (form?.busy === 'export' || form?.busy === 'run'),
    hasUnsavedChanges: () => !disposed && !!form && form.mode !== 'refetch' && !form.result && (form.unconfirmed || form.choice !== '6'),
    dispose: () => { disposed = true; generation++; if (form) form.operation++; form = undefined; opts.host.replaceChildren(); },
  };
};

export { STORAGE_SPACE_PANEL_STYLES } from './storage-space-workspace-styles.js';
