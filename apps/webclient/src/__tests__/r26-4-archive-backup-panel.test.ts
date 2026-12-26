/** R26.4 Delta 2b — Settings ▸ Backup & Recovery: full-data backup & restore.
 *
 *  Drives the `server.archive.*` flows over injected caller seams + a no-op
 *  poll scheduler (the loop is stepped manually with `tickPoll()`). Covers the
 *  async export → poll → path-shown path, the client-side BIP39 guard, the
 *  two-step destructive restore (dry-run preview → two-tap confirm → commit),
 *  wrong-key surfacing, and — critically — that the server-restart WS drop on a
 *  committing import is treated as "restarting; reconnecting…", never an error.
 *
 *  Fake DOM mirrors the Delta-1 recovery-panel test (`createElement` element
 *  tree + per-element listeners) with a `checked` field for the two checkboxes. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateRecoveryKey } from '@recued/crypto';
import { formatClientDateTime } from '@recued/ui-shared';
import type {
  ArchiveImportRebind,
  ArchiveJobStatus,
  ArchiveManifest,
  ArchiveRealmRelation,
} from '@recued/contracts';

import {
  ARCHIVE_BACKUP_PANEL_ATTR,
  ARCHIVE_BACKUP_PANEL_STYLES,
  ARCHIVE_BACKUP_KEY_SHOW_ATTR,
  ARCHIVE_BACKUP_VIEW_ATTR,
  ARCHIVE_BACKUP_START_BTN_ATTR,
  ARCHIVE_RESTORE_START_BTN_ATTR,
  ARCHIVE_BACKUP_MNEMONIC_ATTR,
  ARCHIVE_BACKUP_BLOBS_ATTR,
  ARCHIVE_BACKUP_PASSPORT_ATTR,
  ARCHIVE_BACKUP_RUN_BTN_ATTR,
  ARCHIVE_BACKUP_RECHECK_BTN_ATTR,
  ARCHIVE_BACKUP_PROGRESS_ATTR,
  ARCHIVE_BACKUP_PATH_OUT_ATTR,
  ARCHIVE_RESTORE_PATH_ATTR,
  ARCHIVE_RESTORE_MNEMONIC_ATTR,
  ARCHIVE_RESTORE_PREVIEW_BTN_ATTR,
  ARCHIVE_RESTORE_MANIFEST_ATTR,
  ARCHIVE_RESTORE_REALM_KEY_ATTR,
  ARCHIVE_RESTORE_ARM_ATTR,
  ARCHIVE_RESTORE_UNCOUNTED_ATTR,
  ARCHIVE_RESTORE_COMMIT_BTN_ATTR,
  ARCHIVE_RESTORE_COMMITTED_ATTR,
  ARCHIVE_RESTORE_SCHEMA_WARN_ATTR,
  ARCHIVE_PASSPORT_START_BTN_ATTR,
  ARCHIVE_PASSPORT_JSON_ATTR,
  ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR,
  ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR,
  ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR,
  ARCHIVE_BACKUP_ANOTHER_BTN_ATTR,
  ARCHIVE_BACKUP_CANCEL_BTN_ATTR,
  ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR,
  ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR,
  ARCHIVE_BACKUP_RESULT_ATTR,
  ARCHIVE_BACKUP_BUSY_ATTR,
  mountArchiveBackupPanel,
  type ArchiveExportCaller,
  type ArchiveImportCaller,
  type ArchivePassportExportCaller,
  type ArchivePassportDownloadFn,
  type ArchiveDownloadFn,
  type ArchiveUploadFn,
  type ArchiveUploadFile,
  type ArchivePollScheduler,
  type ArchiveRebindStashFn,
  type ArchiveStatusCaller,
} from '../settings/archive-backup-panel.js';
import { SECRET_STATE_ATTR, secretFieldCss } from '../shell/secret-on-screen.js';
import type { ArchiveImportReceiptController, ArchiveImportReceiptState } from '../settings/archive-import-receipt.js';
import { PASSPORT_RECOVERY_SUMMARY_ATTR } from '../settings/passport-recovery-summary.js';
import { BackupFormValidationError } from '../settings/backup-form-validation.js';

// ──────────────────────────────────────────────────────────────────
// Fake DOM (recovery-panel test shape + `checked`)
// ──────────────────────────────────────────────────────────────────

interface FakeElement {
  tagName: string;
  textContent: string;
  value: string;
  placeholder: string;
  className: string;
  checked: boolean;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  removeEventListener(name: string, fn: (ev: unknown) => void): void;
  querySelector(selector: string): FakeElement | null;
  focus(): void;
  click(): void;
  type: string;
}

const makeFakeElement = (
  tagName: string,
  onFocus?: (element: FakeElement) => void,
): FakeElement => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const children: FakeElement[] = [];
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    value: '',
    placeholder: '',
    className: '',
    checked: false,
    type: '',
    children,
    parent: null,
    attrs,
    listeners,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    appendChild: (next) => {
      children.push(next);
      next.parent = el;
      return next;
    },
    removeChild: (target) => {
      const idx = children.indexOf(target);
      if (idx < 0) throw new Error('removeChild: not a child');
      children.splice(idx, 1);
      target.parent = null;
      return target;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener: (name, fn) => {
      const arr = listeners.get(name) ?? [];
      arr.push(fn);
      listeners.set(name, arr);
    },
    removeEventListener: (name, fn) => {
      const arr = listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    querySelector: (selector) => {
      const match = /^\[([^\]=]+)\]$/.exec(selector);
      if (!match) return null;
      const attr = match[1]!;
      const visit = (root: FakeElement): FakeElement | null => {
        for (const child of root.children) {
          if (child.hasAttribute(attr)) return child;
          const nested = visit(child);
          if (nested) return nested;
        }
        return null;
      };
      return visit(el);
    },
    focus: () => onFocus?.(el),
    click: () => {
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
    },
  };
  return el;
};

interface FakeDocument {
  activeElement: FakeElement | null;
  createElement(tag: string): FakeElement;
}

const makeFakeDocument = (): FakeDocument => {
  const doc: FakeDocument = {
    activeElement: null,
    createElement: (tag) => makeFakeElement(tag, (element) => {
      doc.activeElement = element;
    }),
  };
  return doc;
};

const findByAttr = (root: FakeElement, attr: string): FakeElement | null => {
  if (root.hasAttribute(attr)) return root;
  for (const c of root.children) {
    const hit = findByAttr(c, attr);
    if (hit) return hit;
  }
  return null;
};

const textOf = (root: FakeElement): string => {
  let out = root.textContent ?? '';
  for (const c of root.children) out += textOf(c);
  return out;
};

// ──────────────────────────────────────────────────────────────────
// Setup
// ──────────────────────────────────────────────────────────────────

const KNOWN = generateRecoveryKey().mnemonic;
const DONE_PATH = '/data/exports/recued-2026-06-25.recued.archive';
const DOWNLOAD_HANDOFF_NOTE = 'Backup received. Check your browser’s downloads to confirm it was saved.';
afterEach(() => { vi.useRealTimers(); });

const noopScheduler: ArchivePollScheduler = {
  schedule: () => () => {},
};

interface SetupOptions {
  remoteTarget?: () => import('@recued/contracts').ArchiveRemoteTarget | undefined;
  importReceipt?: ArchiveImportReceiptController;
  runExport?: ArchiveExportCaller;
  runStatus?: ArchiveStatusCaller;
  runImport?: ArchiveImportCaller;
  runPassportExport?: ArchivePassportExportCaller;
  passportDownload?: ArchivePassportDownloadFn;
  archiveDownload?: ArchiveDownloadFn;
  archiveUpload?: ArchiveUploadFn;
  stashRebind?: ArchiveRebindStashFn;
  scheduler?: ArchivePollScheduler;
  resumeExportStart?: () => Promise<{ job_id: string }> | null;
  onExportSettled?: () => void;
}

const setupMount = (overrides: SetupOptions = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const exportLog: Array<{
    include_blobs?: boolean;
    include_passport?: boolean;
    recoveryKey: string;
  }> = [];
  const importLog: Array<{
    path: string;
    recoveryKey: string;
    currentRealmKey?: string;
    dry_run?: boolean;
  }> = [];
  const passportLog: Array<{ profile: string }> = [];
  const downloadLog: Array<{ filename: string; json: string }> = [];

  const defaultExport: ArchiveExportCaller = async (input) => {
    exportLog.push(input);
    return { job_id: 'job-1' };
  };
  const defaultStatus: ArchiveStatusCaller = async () => ({
    state: 'done',
    bytes_written: 2048,
    progress_pct: 100,
    path: DONE_PATH,
  });
  const defaultImport: ArchiveImportCaller = async (input) => {
    importLog.push(input);
    return {
      manifest: {
        format_version: 1,
        schema_version: 1,
        exported_at: '2026-06-25T12:00:00.000Z',
        record_count: 1243,
        tables: { mail: 800, calendar: 443 },
        includes_blobs: true,
        includes_passport: false,
      },
      restored_at: input.dry_run ? null : 1_750_000_000_000,
      realm: 'same',
    };
  };
  const defaultPassportExport: ArchivePassportExportCaller = async (input) => {
    passportLog.push({ profile: input.profile });
    return { passport: { profile: input.profile, signed: true } as never };
  };
  const defaultPassportDownload: ArchivePassportDownloadFn = (filename, json) => {
    downloadLog.push({ filename, json });
  };

  const mount = mountArchiveBackupPanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runExport: overrides.runExport ?? defaultExport,
    runStatus: overrides.runStatus ?? defaultStatus,
    runImport: overrides.runImport ?? defaultImport,
    ...(overrides.remoteTarget ? { remoteTarget: overrides.remoteTarget } : {}),
    ...(overrides.importReceipt === undefined ? {} : { importReceipt: overrides.importReceipt }),
    runPassportExport: overrides.runPassportExport ?? defaultPassportExport,
    passportDownload: overrides.passportDownload ?? defaultPassportDownload,
    ...(overrides.archiveDownload ? { archiveDownload: overrides.archiveDownload } : {}),
    ...(overrides.archiveUpload ? { archiveUpload: overrides.archiveUpload } : {}),
    ...(overrides.stashRebind ? { stashRebind: overrides.stashRebind } : {}),
    poll: overrides.scheduler ?? noopScheduler,
    ...(overrides.resumeExportStart !== undefined
      ? { resumeExportStart: overrides.resumeExportStart }
      : {}),
    ...(overrides.onExportSettled !== undefined
      ? { onExportSettled: overrides.onExportSettled }
      : {}),
  });
  return { host, doc, mount, exportLog, importLog, passportLog, downloadLog };
};

const rpcError = (code: string, message = code): Error =>
  Object.assign(new Error(message), { code });

it('receipt checks preserve the key field and keyboard focus, then detach on route disposal', () => {
  let state: ArchiveImportReceiptState | null = 'unknown'; const listeners = new Set<() => void>();
  const emit = (next: ArchiveImportReceiptState | null) => { state = next; for (const listener of listeners) listener(); };
  const controller: ArchiveImportReceiptController = {
    read: () => state, reviewOnBoot: false, wrapImport: call => call,
    refresh: () => emit('checking'), dismiss: () => emit(null),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; }, dispose() {},
  };
  const { mount, host, doc } = setupMount({ importReceipt: controller });
  const check = findByAttr(host, 'data-archive-import-check')!;
  check.focus(); check.click();
  expect(doc.activeElement).toBe(check); expect(check.hasAttribute('disabled')).toBe(false);
  expect(check.getAttribute('aria-disabled')).toBe('true');
  emit('unknown'); mount.clickRestore();
  const field = findByAttr(host, ARCHIVE_RESTORE_MNEMONIC_ATTR)!;
  field.value = KNOWN;
  for (const listener of field.listeners.get('input') ?? []) listener({ target: field });
  field.focus();
  emit('completed');
  expect(findByAttr(host, ARCHIVE_RESTORE_MNEMONIC_ATTR)).toBe(field);
  expect(field.value).toBe(KNOWN); expect(doc.activeElement).toBe(field);
  const clear = findByAttr(host, 'data-archive-import-dismiss')!; clear.focus(); emit('checking');
  expect(clear.hasAttribute('hidden')).toBe(false); expect(clear.getAttribute('aria-disabled')).toBe('true');
  clear.click(); expect(controller.read()).toBe('checking'); expect(doc.activeElement).toBe(clear);
  emit('completed'); clear.click();
  expect(doc.activeElement).toBe(field); expect(field.value).toBe(KNOWN);
  mount.dispose(); expect(listeners.size).toBe(0);
});

/** Drain the microtask + macrotask queues so an in-flight `clickCommit()` runs
 *  up to a parked `await` (used to observe state mid-commit). */
const flush = (): Promise<void> =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

const statusSequence = (...items: ArchiveJobStatus[]): ArchiveStatusCaller => {
  let i = 0;
  return async () => items[Math.min(i++, items.length - 1)]!;
};

const previewOkManifest: ArchiveManifest = {
  format_version: 1,
  schema_version: 1,
  exported_at: '2026-06-25T12:00:00.000Z',
  record_count: 5,
  tables: { mail: 5 },
  includes_blobs: false,
  includes_passport: false,
};

/** Drive a restore to the armed commit with a dry-run that succeeds and a
 *  commit that throws `err`; returns the mount post-commit for assertions. */
const commitFailingWith = async (err: Error) => {
  const runImport: ArchiveImportCaller = async (input) => {
    if (input.dry_run) {
      return { manifest: previewOkManifest, restored_at: null, realm: 'same' };
    }
    throw err;
  };
  const { mount } = setupMount({ runImport });
  mount.clickRestore();
  mount.setRestorePath(DONE_PATH);
  mount.setRestoreMnemonic(KNOWN);
  await mount.clickPreview();
  expect(mount.getView()).toBe('restore-preview');
  mount.setArmed(true);
  await mount.clickCommit();
  return mount;
};

// ══════════════════════════════════════════════════════════════════
// Construction
// ══════════════════════════════════════════════════════════════════

describe('R26.4 Delta 2b — mountArchiveBackupPanel: construction', () => {
  const originalDoc = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDoc;
  });

  it('throws when no document is available', () => {
    const host = makeFakeElement('div');
    (globalThis as { document?: unknown }).document = undefined;
    expect(() =>
      mountArchiveBackupPanel({
        host: host as unknown as HTMLElement,
        runExport: async () => ({ job_id: 'x' }),
        runStatus: async () => ({ state: 'done', bytes_written: 0, progress_pct: 100 }),
        runImport: async () => ({
          manifest: {
            format_version: 1,
            schema_version: 1,
            exported_at: '',
            record_count: 0,
            tables: {},
            includes_blobs: false,
            includes_passport: false,
          },
          restored_at: null,
          realm: 'same',
        }),
      }),
    ).toThrow(/no document available/);
  });

  it('appends a wrapper at view="menu" with both Back up + Restore CTAs', () => {
    const { host, mount } = setupMount();
    const panel = findByAttr(host, ARCHIVE_BACKUP_PANEL_ATTR);
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute(ARCHIVE_BACKUP_VIEW_ATTR)).toBe('menu');
    expect(mount.getView()).toBe('menu');
    expect(findByAttr(host, ARCHIVE_BACKUP_START_BTN_ATTR)).not.toBeNull();
    expect(findByAttr(host, ARCHIVE_RESTORE_START_BTN_ATTR)).not.toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════
// Export
// ══════════════════════════════════════════════════════════════════

describe('R26.4 Delta 2b — export', () => {
  it('describes historical remote delivery when its local download has expired', async () => {
    const h = setupMount({ runStatus: async () => ({ state: 'done', bytes_written: 2048, progress_pct: 100,
      remote_backup_id: '12345678-1234-4234-8234-123456789abc' }), archiveDownload: () => () => {} });
    h.mount.clickBackup(); h.mount.setExportMnemonic(KNOWN); await h.mount.clickStartBackup();
    expect(findByAttr(h.host, ARCHIVE_BACKUP_PATH_OUT_ATTR)?.textContent).toContain('Remote delivery was verified');
    expect(findByAttr(h.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBeNull(); h.mount.dispose();
  });

  it('sends the selected remote destination only on an explicit valid export', async () => {
    const target = { operation_id: '12345678-1234-4234-8234-123456789abc', connection_name: 'safe', destination_id: 'a'.repeat(64), keep_last: 3 };
    const runExport = vi.fn<ArchiveExportCaller>(async () => ({ job_id: 'remote-job' }));
    const { mount } = setupMount({ remoteTarget: () => target, runExport });
    mount.clickBackup(); mount.setExportMnemonic(KNOWN); await mount.clickStartBackup();
    expect(runExport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recoveryKey: KNOWN, remote: target }));
    mount.dispose();
  });

  it('preserves the key form when its remote destination becomes stale', async () => {
    const h = setupMount({ remoteTarget: () => { throw new Error('Select the destination again.'); } });
    h.mount.clickBackup(); h.mount.setExportMnemonic(KNOWN);
    const field = findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)!; field.focus();
    await h.mount.clickStartBackup();
    expect(h.mount.getView()).toBe('export-entry'); expect(h.mount.getError()).toContain('Select the destination again');
    expect(findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)).toBe(field); expect(h.exportLog).toHaveLength(0);
    h.mount.dispose();
  });

  it('keeps field-level storage validation out of the general banner without repainting or dispatching the key form', async () => {
    const h = setupMount({ remoteTarget: () => { throw new BackupFormValidationError('Choose a whole number between 1 and 30 backups to keep.'); } });
    h.mount.clickBackup(); h.mount.setExportMnemonic(KNOWN); const field = findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)!; field.value = KNOWN;
    await h.mount.clickStartBackup();
    expect(h.mount.getView()).toBe('export-entry'); expect(h.mount.getError()).toBeNull(); expect(findByAttr(h.host, ARCHIVE_BACKUP_RESULT_ATTR)).toBeNull();
    expect(findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)).toBe(field); expect(field.value).toBe(KNOWN); expect(h.exportLog).toHaveLength(0); h.mount.dispose();
  });

  it('removes an earlier general target error when inline validation takes ownership', async () => {
    let handled = false;
    const h = setupMount({ remoteTarget: () => { if (!handled) throw new Error('Storage choices could not be read.'); throw new BackupFormValidationError('Choose the destination again.'); } });
    h.mount.clickBackup(); h.mount.setExportMnemonic(KNOWN); const field = findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)!; field.value = KNOWN;
    await h.mount.clickStartBackup(); expect(h.mount.getError()).toBe('Storage choices could not be read.'); handled = true;
    await h.mount.clickStartBackup(); expect(h.mount.getError()).toBeNull(); expect(findByAttr(h.host, ARCHIVE_BACKUP_RESULT_ATTR)).toBeNull();
    expect(findByAttr(h.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)).toBe(field); expect(field.value).toBe(KNOWN); expect(h.exportLog).toHaveLength(0); h.mount.dispose();
  });

  it('opens a staged remote copy for ordinary preview without importing it', async () => {
    const h = setupMount(); const staged = `recued-upload-${'a'.repeat(32)}.recued.archive`;
    expect(h.mount.openStagedRestore('../server.db')).toBe(false);
    expect(h.mount.openStagedRestore(staged)).toBe(true); expect(h.importLog).toHaveLength(0);
    expect(h.mount.getView()).toBe('restore-entry');
    h.mount.setRestoreMnemonic(KNOWN); await h.mount.clickPreview();
    expect(h.importLog).toEqual([expect.objectContaining({ path: staged, recoveryKey: KNOWN, dry_run: true })]);
    h.mount.dispose(); expect(h.mount.openStagedRestore(staged)).toBe(false);
  });

  it('Back up → entry reveals the mnemonic field + Start button', () => {
    const { host, mount } = setupMount();
    mount.clickBackup();
    expect(mount.getView()).toBe('export-entry');
    expect(findByAttr(host, ARCHIVE_BACKUP_RUN_BTN_ATTR)).not.toBeNull();
    const key = findByAttr(host, ARCHIVE_BACKUP_MNEMONIC_ATTR);
    expect(key?.parent?.tagName).toBe('LABEL');
    expect(textOf(key!.parent!)).toContain('24-word recovery key');
  });

  // Secret on screen: the typed key stays the box's value, but the box paints discs until Show.
  it('paints the recovery-key box as discs until Show, toggled in place by a button outside its label', () => {
    const { host, mount } = setupMount();
    mount.clickBackup();
    const key = findByAttr(host, ARCHIVE_BACKUP_MNEMONIC_ATTR)!;
    expect(key.getAttribute(SECRET_STATE_ATTR)).toBe('hidden');
    expect(ARCHIVE_BACKUP_PANEL_STYLES).toContain(secretFieldCss(`[${ARCHIVE_BACKUP_PANEL_ATTR}]`));
    const show = findByAttr(host, ARCHIVE_BACKUP_KEY_SHOW_ATTR)!;
    expect(show.getAttribute(ARCHIVE_BACKUP_KEY_SHOW_ATTR)).toBe(ARCHIVE_BACKUP_MNEMONIC_ATTR);
    // Inside the label, the button's words would join the box's accessible name.
    expect(show.parent?.tagName).not.toBe('LABEL');
    expect(textOf(show)).toBe('Show the key');

    show.click();
    expect(key.getAttribute(SECRET_STATE_ATTR)).toBe('shown');
    expect(textOf(show)).toBe('Hide the key');
    // Toggled in place, so the box and the focused button are the same elements.
    expect(findByAttr(host, ARCHIVE_BACKUP_MNEMONIC_ATTR)).toBe(key);
    expect(findByAttr(host, ARCHIVE_BACKUP_KEY_SHOW_ATTR)).toBe(show);
    show.click();
    expect(key.getAttribute(SECRET_STATE_ATTR)).toBe('hidden');
    expect(textOf(show)).toBe('Show the key');
    mount.dispose();
  });

  it('the restore form paints its recovery-key box as discs too', () => {
    const h = setupMount();
    expect(h.mount.openStagedRestore(`recued-upload-${'b'.repeat(32)}.recued.archive`)).toBe(true);
    expect(h.mount.getView()).toBe('restore-entry');
    expect(findByAttr(h.host, ARCHIVE_RESTORE_MNEMONIC_ATTR)?.getAttribute(SECRET_STATE_ATTR)).toBe('hidden');
    expect(findByAttr(h.host, ARCHIVE_BACKUP_KEY_SHOW_ATTR)?.getAttribute(ARCHIVE_BACKUP_KEY_SHOW_ATTR))
      .toBe(ARCHIVE_RESTORE_MNEMONIC_ATTR);
    h.mount.dispose();
  });

  it('keeps a keyboard-owned export on its progress and hands completion to Download', async () => {
    const runStatus = statusSequence(
      { state: 'running', bytes_written: 1024, progress_pct: 40 },
      {
        state: 'done',
        bytes_written: 4096,
        progress_pct: 100,
        path: DONE_PATH,
      },
    );
    const { host, doc, mount } = setupMount({
      runStatus,
      archiveDownload: () => () => {},
    });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    findByAttr(host, ARCHIVE_BACKUP_RUN_BTN_ATTR)?.focus();

    const start = mount.clickStartBackup();
    let progress = findByAttr(host, ARCHIVE_BACKUP_PROGRESS_ATTR);
    expect(mount.getView()).toBe('export-running');
    expect(progress?.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(progress);

    await start;
    progress = findByAttr(host, ARCHIVE_BACKUP_PROGRESS_ATTR);
    expect(mount.getProgress().pct).toBe(40);
    expect(doc.activeElement).toBe(progress);

    await mount.tickPoll();
    expect(mount.getView()).toBe('export-done');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR),
    );
  });

  it('a client-side-invalid phrase never reaches the server', async () => {
    const { mount, exportLog } = setupMount();
    mount.clickBackup();
    mount.setExportMnemonic('not a real recovery phrase just filler words');
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-entry');
    expect(mount.getError()).toMatch(/valid 24-word/);
    expect(exportLog).toHaveLength(0);
  });

  it('export → poll(running → done) renders progress then the written path', async () => {
    const runStatus = statusSequence(
      { state: 'running', bytes_written: 1024, progress_pct: 40 },
      { state: 'done', bytes_written: 4096, progress_pct: 100, path: DONE_PATH },
    );
    const { host, mount, exportLog } = setupMount({ runStatus });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    // First poll landed `running` → progress bar at 40%, still running.
    expect(mount.getView()).toBe('export-running');
    expect(mount.getProgress().pct).toBe(40);
    expect(findByAttr(host, ARCHIVE_BACKUP_PROGRESS_ATTR)?.getAttribute('data-pct')).toBe('40');
    // The key crossed the wire exactly once, blobs + passport default ON.
    expect(exportLog).toEqual([
      { recoveryKey: KNOWN, include_blobs: true, include_passport: true },
    ]);
    // Next poll lands `done`.
    await mount.tickPoll();
    expect(mount.getView()).toBe('export-done');
    expect(mount.getExportPath()).toBe(DONE_PATH);
    expect(textOf(host)).toContain(DONE_PATH);
    expect(findByAttr(host, ARCHIVE_BACKUP_PATH_OUT_ATTR)?.getAttribute('data-tone')).toBe('ok');
  });

  it('the include-files toggle is forwarded as include_blobs:false', async () => {
    const { mount, exportLog } = setupMount();
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    mount.setIncludeBlobs(false);
    await mount.clickStartBackup();
    expect(exportLog[0]?.include_blobs).toBe(false);
  });

  it('export-entry renders both the files + passport include toggles', () => {
    const { host, mount } = setupMount();
    mount.clickBackup();
    expect(findByAttr(host, ARCHIVE_BACKUP_BLOBS_ATTR)).not.toBeNull();
    expect(findByAttr(host, ARCHIVE_BACKUP_PASSPORT_ATTR)).not.toBeNull();
  });

  it('the include-passport toggle is forwarded as include_passport:false', async () => {
    const { mount, exportLog } = setupMount();
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    mount.setIncludePassport(false);
    await mount.clickStartBackup();
    expect(exportLog[0]?.include_passport).toBe(false);
  });

  it('export-done renders the filename, exact local deadline with zone, and size', async () => {
    const EXPIRES = Date.UTC(2026, 6, 2, 12, 0, 0); // 2026-07-02
    vi.useFakeTimers(); vi.setSystemTime(EXPIRES - 60_000);
    const runStatus = statusSequence({
      state: 'done',
      bytes_written: 5 * 1024 * 1024,
      progress_pct: 100,
      path: DONE_PATH,
      expires_at: EXPIRES,
    });
    const { host, mount } = setupMount({ runStatus });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-done');
    const headline = findByAttr(host, ARCHIVE_BACKUP_PATH_OUT_ATTR);
    const text = headline ? textOf(headline) : '';
    expect(text).toContain('recued-2026-06-25.recued.archive');
    expect(text).toContain(`download by ${formatClientDateTime(EXPIRES)}`);
    expect(text).toContain('5 MB');
    expect(mount.getExportExpiresAt()).toBe(EXPIRES);
    // The full server path stays visible (M1 is server-path only, no download).
    expect(textOf(host)).toContain(DONE_PATH);
    mount.dispose();
  });

  it('a status 404 (archive_job_unknown) is surfaced softly, not as an error', async () => {
    const runStatus: ArchiveStatusCaller = async () => {
      throw rpcError('archive_job_unknown', 'no such job');
    };
    const { host, mount } = setupMount({ runStatus });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-error');
    // Soft: NOT a hard error (getError only returns bad-tone lines).
    expect(mount.getError()).toBeNull();
    expect(textOf(host).toLowerCase()).toContain('is gone');
  });

  it('a status `error` state surfaces the message + moves to export-error', async () => {
    const runStatus = statusSequence({
      state: 'error',
      bytes_written: 0,
      progress_pct: 0,
      error: 'disk full',
    });
    const { mount } = setupMount({ runStatus });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-error');
    expect(mount.getError()).toContain('disk full');
  });

  it('a rejected export call surfaces an error', async () => {
    const runExport: ArchiveExportCaller = async () => {
      throw new Error('socket closed');
    };
    const { mount } = setupMount({ runExport });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-error');
    expect(mount.getError()).toContain('socket closed');
  });

  it('the poll loop schedules a follow-up while running and cancels on dispose', async () => {
    let scheduledCount = 0;
    let cancelCount = 0;
    const scheduler: ArchivePollScheduler = {
      schedule: () => {
        scheduledCount += 1;
        return () => {
          cancelCount += 1;
        };
      },
    };
    const runStatus = statusSequence({
      state: 'running',
      bytes_written: 10,
      progress_pct: 5,
    });
    const { mount } = setupMount({ runStatus, scheduler });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-running');
    expect(scheduledCount).toBe(1);
    mount.dispose();
    expect(cancelCount).toBe(1);
  });

  it('reattaches a remounted panel to the existing export job without starting another', async () => {
    const runExport = vi.fn<ArchiveExportCaller>();
    const runStatus = statusSequence(
      { state: 'running', bytes_written: 512, progress_pct: 25 },
      { state: 'done', bytes_written: 2048, progress_pct: 100, path: DONE_PATH },
    );
    const onExportSettled = vi.fn();
    const { mount } = setupMount({
      runExport,
      runStatus,
      resumeExportStart: () => Promise.resolve({ job_id: 'job-existing' }),
      onExportSettled,
    });

    expect(mount.getView()).toBe('export-running');
    await flush();
    expect(runExport).not.toHaveBeenCalled();
    expect(mount.getProgress()).toEqual({ pct: 25, bytes: 512 });

    await mount.tickPoll();
    expect(mount.getView()).toBe('export-done');
    expect(mount.getExportPath()).toBe(DONE_PATH);
    expect(onExportSettled).toHaveBeenCalledTimes(1);
  });

  it('keeps a resumed job recoverable after a transient status failure', async () => {
    let checks = 0;
    const runStatus: ArchiveStatusCaller = async () => {
      checks += 1;
      if (checks === 1) throw new Error('connection interrupted');
      return {
        state: 'done',
        bytes_written: 2048,
        progress_pct: 100,
        path: DONE_PATH,
      };
    };
    const onExportSettled = vi.fn();
    const { host, doc, mount } = setupMount({
      runStatus,
      resumeExportStart: () => Promise.resolve({ job_id: 'job-existing' }),
      onExportSettled,
    });
    await flush();

    expect(mount.getView()).toBe('export-error');
    expect(mount.getError()).toContain('connection interrupted');
    expect(onExportSettled).not.toHaveBeenCalled();
    findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)?.focus();
    findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)?.click();
    expect(mount.getView()).toBe('menu');
    expect(findByAttr(host, ARCHIVE_BACKUP_RECHECK_BTN_ATTR)?.textContent)
      .toBe('Continue active backup');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_BACKUP_RECHECK_BTN_ATTR),
    );
    findByAttr(host, ARCHIVE_BACKUP_RECHECK_BTN_ATTR)?.click();
    expect(mount.getView()).toBe('export-running');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_BACKUP_PROGRESS_ATTR),
    );
    await flush();

    expect(mount.getView()).toBe('export-done');
    expect(onExportSettled).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR),
    );
  });
});

// ══════════════════════════════════════════════════════════════════
// Restore — dry-run preview
// ══════════════════════════════════════════════════════════════════

describe('R26.4 Delta 2b — restore preview', () => {
  it('Preview calls dry_run:true and renders the manifest', async () => {
    const { host, mount, importLog } = setupMount();
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-preview');
    expect(importLog).toEqual([
      { path: DONE_PATH, recoveryKey: KNOWN, dry_run: true },
    ]);
    const manifest = findByAttr(host, ARCHIVE_RESTORE_MANIFEST_ATTR);
    expect(manifest).not.toBeNull();
    const text = textOf(host);
    expect(text).toContain('1,243 records');
    expect(text).toContain(formatClientDateTime('2026-06-25T12:00:00.000Z'));
    expect(text).not.toContain('2026-06-25T12:00:00.000Z');
    expect(text).toContain('Includes files: yes');
    expect(mount.getManifest()?.record_count).toBe(1243);
  });

  it('keeps a keyboard-owned preview on its busy status and hands off to the arm control', async () => {
    const { host, doc, mount } = setupMount();
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    findByAttr(host, ARCHIVE_RESTORE_PREVIEW_BTN_ATTR)?.focus();

    const preview = mount.clickPreview();
    const busy = findByAttr(host, ARCHIVE_BACKUP_BUSY_ATTR);
    expect(mount.getView()).toBe('restore-busy');
    expect(busy?.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(busy);

    await preview;
    expect(mount.getView()).toBe('restore-preview');
    expect(doc.activeElement).toBe(findByAttr(host, ARCHIVE_RESTORE_ARM_ATTR));
  });

  it('the preview surfaces whether the archive embeds an identity passport', async () => {
    const runImport: ArchiveImportCaller = async (input) => ({
      manifest: { ...previewOkManifest, includes_passport: true },
      restored_at: input.dry_run ? null : 1,
      realm: 'same',
    });
    const { host, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(textOf(host)).toContain('Includes identity passport: yes');
  });

  it('calls the record count a MINIMUM when tables could not be counted', async () => {
    // The number is a floor whenever the server reports `uncounted_tables`,
    // and this preview is where an operator decides to commit a restore.
    const runImport: ArchiveImportCaller = async (input) => ({
      manifest: { ...previewOkManifest, uncounted_tables: ['data_file', 'data_link'] },
      restored_at: input.dry_run ? null : 1,
      realm: 'same',
    });
    const { host, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();

    const text = textOf(host);
    expect(text).toContain('at least 5 records');
    expect(findByAttr(host, ARCHIVE_RESTORE_UNCOUNTED_ATTR)).not.toBeNull();
    expect(text).toContain('2 tables could not be counted');
    expect(text).toContain('data_file, data_link');
    // Says what it does NOT mean — the restore copies what is there either way.
    expect(text).toContain('restore itself is unaffected');
  });

  it('makes no minimum claim on an ordinary archive', async () => {
    // Both directions, over the SAME fixture as the test above so the pair
    // differs in exactly one field: a caveat that shows up everywhere stops
    // being read.
    const runImport: ArchiveImportCaller = async (input) => ({
      manifest: previewOkManifest,
      restored_at: input.dry_run ? null : 1,
      realm: 'same',
    });
    const { host, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();

    const text = textOf(host);
    expect(text).toContain('5 records');
    expect(text).not.toContain('at least');
    expect(text).not.toContain('could not be counted');
    expect(findByAttr(host, ARCHIVE_RESTORE_UNCOUNTED_ATTR)).toBeNull();
  });

  it('a missing path never reaches the server', async () => {
    const { mount, importLog } = setupMount();
    mount.clickRestore();
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.getError()).toMatch(/path to the backup file/);
    expect(importLog).toHaveLength(0);
  });

  it('labels the restore path and archive recovery key independently', () => {
    const { host, mount } = setupMount();
    mount.clickRestore();
    const path = findByAttr(host, ARCHIVE_RESTORE_PATH_ATTR);
    const key = findByAttr(host, ARCHIVE_RESTORE_MNEMONIC_ATTR);
    expect(path?.parent?.tagName).toBe('LABEL');
    expect(textOf(path!.parent!)).toContain('where to find one already on your server');
    expect(key?.parent?.tagName).toBe('LABEL');
    expect(textOf(key!.parent!)).toContain('Recovery key for this backup');
  });

  it('a client-side-invalid phrase never reaches the server', async () => {
    const { mount, importLog } = setupMount();
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic('filler words that are not a real phrase at all');
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.getError()).toMatch(/valid 24-word/);
    expect(importLog).toHaveLength(0);
  });

  it('a wrong key (ARCHIVE_INVALID_SIGNATURE) returns to entry as "doesn\'t match"', async () => {
    const runImport: ArchiveImportCaller = async () => {
      throw new Error(
        'ARCHIVE_INVALID_SIGNATURE: HMAC trailer mismatch — archive tampered or wrong recovery key',
      );
    };
    const { host, doc, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    findByAttr(host, ARCHIVE_RESTORE_PREVIEW_BTN_ATTR)?.focus();
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.getError()).toMatch(/do not match/);
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_MNEMONIC_ATTR),
    );
  });

  it('a server-side bad_request (malformed key) shows the invalid-key copy, not the mismatch copy', async () => {
    // A key that passes the client BIP39 guard but the server rejects as
    // malformed comes back as `bad_request` — distinct from a valid-but-wrong
    // key (`ARCHIVE_INVALID_SIGNATURE`). It must surface the invalid copy.
    const runImport: ArchiveImportCaller = async () => {
      throw rpcError(
        'bad_request',
        'recoveryKey is not a valid 24-word recovery phrase',
      );
    };
    const { mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.getError()).toMatch(/valid 24-word/);
    expect(mount.getError()).not.toMatch(/do not match/);
  });

  // M5 S3.0 — a backup whose db schema is newer than this server: the preview
  // must BLOCK confirm (upgrade message, no arm, no commit button).
  it('a schema_compat archive_too_new preview blocks confirm (upgrade message, no commit)', async () => {
    const runImport: ArchiveImportCaller = async (input) => ({
      manifest: previewOkManifest,
      restored_at: input.dry_run ? null : 1,
      realm: 'same',
      schema_compat: { status: 'archive_too_new', server_schema_version: 2 },
    });
    const { host, doc, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    findByAttr(host, ARCHIVE_RESTORE_PREVIEW_BTN_ATTR)?.focus();
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-preview');
    expect(findByAttr(host, ARCHIVE_RESTORE_SCHEMA_WARN_ATTR)).not.toBeNull();
    expect(textOf(host).toLowerCase()).toContain('upgrade this server');
    // No path to a destructive commit: neither the arm toggle nor the commit
    // button is rendered.
    expect(findByAttr(host, ARCHIVE_RESTORE_ARM_ATTR)).toBeNull();
    expect(findByAttr(host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)).toBeNull();
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR),
    );
  });

  it('a schema_compat ok preview renders the normal confirm path (no upgrade block)', async () => {
    const runImport: ArchiveImportCaller = async (input) => ({
      manifest: previewOkManifest,
      restored_at: input.dry_run ? null : 1,
      realm: 'same',
      schema_compat: { status: 'ok', server_schema_version: 2 },
    });
    const { host, mount } = setupMount({ runImport });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-preview');
    expect(findByAttr(host, ARCHIVE_RESTORE_SCHEMA_WARN_ATTR)).toBeNull();
    expect(findByAttr(host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)).not.toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════
// Restore — two-tap confirm + commit
// ══════════════════════════════════════════════════════════════════

describe('R26.4 Delta 2b — restore commit', () => {
  const toPreview = async (over: SetupOptions = {}) => {
    const ctx = setupMount(over);
    ctx.mount.clickRestore();
    ctx.mount.setRestorePath(DONE_PATH);
    ctx.mount.setRestoreMnemonic(KNOWN);
    await ctx.mount.clickPreview();
    expect(ctx.mount.getView()).toBe('restore-preview');
    return ctx;
  };

  it('cannot commit without arming the confirm (two-tap gate)', async () => {
    const { mount, importLog } = await toPreview();
    // Commit while NOT armed — no destructive call, still on preview.
    await mount.clickCommit();
    expect(mount.getView()).toBe('restore-preview');
    // Only the dry_run call so far — no destructive commit.
    expect(importLog.filter((c) => c.dry_run === false)).toHaveLength(0);
  });

  it('the commit button is disabled until the arm checkbox is ticked', async () => {
    const { host, doc, mount } = await toPreview();
    expect(findByAttr(host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)?.hasAttribute('disabled')).toBe(true);
    findByAttr(host, ARCHIVE_RESTORE_ARM_ATTR)?.focus();
    mount.setArmed(true);
    expect(findByAttr(host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)?.hasAttribute('disabled')).toBe(false);
    expect(doc.activeElement).toBe(findByAttr(host, ARCHIVE_RESTORE_ARM_ATTR));
  });

  it('armed commit calls dry_run:false and shows the restarting state', async () => {
    const { host, doc, mount, importLog } = await toPreview();
    mount.setArmed(true);
    findByAttr(host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)?.focus();
    const commit = mount.clickCommit();
    const busy = findByAttr(host, ARCHIVE_BACKUP_BUSY_ATTR);
    expect(mount.getView()).toBe('restore-busy');
    expect(textOf(host)).toContain('Putting the backup back…');
    expect(doc.activeElement).toBe(busy);

    await commit;
    expect(mount.getView()).toBe('restore-committed');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_COMMITTED_ATTR),
    );
    expect(importLog).toEqual([
      { path: DONE_PATH, recoveryKey: KNOWN, dry_run: true },
      { path: DONE_PATH, recoveryKey: KNOWN, dry_run: false },
    ]);
  });

  it('shows accepted and reconnecting copy without claiming the later swap completed', async () => {
    const { host, mount } = await toPreview();
    mount.setArmed(true);
    await mount.clickCommit();
    expect(textOf(host).toLowerCase()).toContain('restarting');
    expect(textOf(host).toLowerCase()).toContain('reconnecting');
    expect(textOf(host).toLowerCase()).toContain('accepted');
    expect(textOf(host)).not.toContain('Done.');
  });

  // A lost request and a lost reply are indistinguishable to this caller.
  it.each([
    'transport',
    'transport_disposed',
    'timeout',
    'webclient_reauth_required',
    'connection_lost',
  ])('a %s rejection on commit leaves the outcome unknown', async (code) => {
    const mount = await commitFailingWith(rpcError(code, `${code} drop`));
    expect(mount.getView()).toBe('restore-error');
    expect(mount.getError()).toBeNull(); // unknown, not a known failed import
  });

  it('an uncertain commit clears keys and requires a new preview before any further import', async () => {
    const calls: boolean[] = [];
    const ctx = await toPreview({ runImport: async input => {
      calls.push(input.dry_run === true);
      if (!input.dry_run) throw rpcError('connection_lost', 'unknown outcome');
      return { manifest: previewOkManifest, restored_at: null, realm: 'same' };
    } });
    findByAttr(ctx.host, ARCHIVE_RESTORE_COMMIT_BTN_ATTR)?.focus();
    ctx.mount.setArmed(true);
    await ctx.mount.clickCommit();
    expect(ctx.mount.getView()).toBe('restore-error');
    expect(textOf(ctx.host)).toContain('could not confirm');
    expect(textOf(ctx.host)).toContain('Check the server before trying again');
    expect(textOf(ctx.host)).not.toContain(KNOWN);
    expect(ctx.doc.activeElement).toBe(findByAttr(ctx.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR));
    await ctx.mount.clickCommit();
    expect(calls).toEqual([true, false]);
  });

  // A genuine pre-commit rejection leaves the old db fully intact → it must be
  // surfaced as a failure, NOT swallowed as "committed".
  it.each(['internal', 'bad_request', 'aborted', 'server_offline', 'server_unresponsive'])(
    'a %s rejection on commit surfaces an error (db intact)',
    async (code) => {
      const mount = await commitFailingWith(rpcError(code, `${code}: boom`));
      expect(mount.getView()).toBe('restore-error');
      expect(mount.getError()).toContain('boom');
    },
  );

  // A wrong key that somehow reaches commit (e.g. key changed after preview)
  // still maps to the dedicated "doesn't match" copy, not a generic failure.
  it('a wrong-key (ARCHIVE_INVALID_SIGNATURE) rejection on commit shows the mismatch copy', async () => {
    const mount = await commitFailingWith(
      new Error('ARCHIVE_INVALID_SIGNATURE: AEAD tag mismatch'),
    );
    expect(mount.getView()).toBe('restore-error');
    expect(mount.getError()).toMatch(/do not match/);
  });

  // M5 S3.0 backstop — if a too-new archive somehow reaches commit (preview
  // normally blocks it), the server's `archive_schema_too_new` 409 maps to the
  // upgrade-server copy, not a generic failure.
  it('an archive_schema_too_new rejection on commit shows the upgrade-server copy', async () => {
    const mount = await commitFailingWith(rpcError('archive_schema_too_new', 'schema too new'));
    expect(mount.getView()).toBe('restore-error');
    expect(mount.getError()?.toLowerCase()).toContain('upgrade this server');
  });
});

// ══════════════════════════════════════════════════════════════════
// Restore — M5 S2b rebind stash (driving-client bearer-handoff)
// ══════════════════════════════════════════════════════════════════

describe('R26.4 M5 S2b — restore: rebind bearer stash', () => {
  const REBIND: ArchiveImportRebind = {
    token_id: 'tok-rebind',
    bearer: 'fresh-rebind-bearer',
    instance_id: 'inst-driving',
  };

  /** Drive a restore to an armed commit whose `dry_run:false` resolves with
   *  `commit`. Optionally wire a `stashRebind` seam. Returns the mount. */
  const commitResolvingWith = async (
    commit: {
      manifest: ArchiveManifest;
      restored_at: number | null;
      realm: ArchiveRealmRelation;
      rebind?: ArchiveImportRebind;
    },
    stashRebind?: ArchiveRebindStashFn,
  ) => {
    const runImport: ArchiveImportCaller = async (input) =>
      input.dry_run
        ? { manifest: previewOkManifest, restored_at: null, realm: 'same' }
        : commit;
    const ctx = setupMount({
      runImport,
      ...(stashRebind ? { stashRebind } : {}),
    });
    ctx.mount.clickRestore();
    ctx.mount.setRestorePath(DONE_PATH);
    ctx.mount.setRestoreMnemonic(KNOWN);
    await ctx.mount.clickPreview();
    expect(ctx.mount.getView()).toBe('restore-preview');
    ctx.mount.setArmed(true);
    await ctx.mount.clickCommit();
    return ctx.mount;
  };

  const okCommit = (rebind?: ArchiveImportRebind) => ({
    manifest: previewOkManifest,
    restored_at: 1_750_000_000_000,
    realm: 'same' as ArchiveRealmRelation,
    ...(rebind ? { rebind } : {}),
  });

  it('a committing restore with a rebind stashes the new bearer, then shows restarting', async () => {
    const stashed: ArchiveImportRebind[] = [];
    const stashRebind: ArchiveRebindStashFn = async (r) => {
      stashed.push(r);
    };
    const mount = await commitResolvingWith(okCommit(REBIND), stashRebind);
    expect(stashed).toEqual([REBIND]);
    expect(mount.getView()).toBe('restore-committed');
    expect(mount.getError()).toBeNull();
  });

  it('the committed view waits for the stash to RESOLVE (the bearer write is awaited, not fire-and-forget)', async () => {
    // A controlled deferred: the stash parks until the test releases it. If the
    // panel regressed from `await stashRebind(...)` to fire-and-forget, the view
    // would flip to restore-committed BEFORE the release and the mid-flight
    // assertion below would fail. (A stash that only does synchronous work can't
    // distinguish the two — an async body runs synchronously up to its first
    // await either way — so this test deliberately PARKS on an await.)
    let releaseStash: (() => void) | undefined;
    const stashGate = new Promise<void>((resolve) => {
      releaseStash = resolve;
    });
    let stashStarted = false;
    const stashRebind: ArchiveRebindStashFn = async () => {
      stashStarted = true;
      await stashGate;
    };
    const runImport: ArchiveImportCaller = async (input) =>
      input.dry_run
        ? { manifest: previewOkManifest, restored_at: null, realm: 'same' }
        : okCommit(REBIND);
    const { mount } = setupMount({ runImport, stashRebind });
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    mount.setArmed(true);
    // Start the commit but DON'T await it — the stash parks mid-flight.
    const commitDone = mount.clickCommit();
    await flush();
    // The stash is in-flight (awaited); the committed view must NOT have flipped.
    expect(stashStarted).toBe(true);
    expect(mount.getView()).toBe('restore-busy');
    // Release the parked stash; only now does the commit finish + the view flip.
    releaseStash?.();
    await commitDone;
    expect(mount.getView()).toBe('restore-committed');
  });

  it('a commit WITHOUT a rebind (server resolved no driving identity) never calls the stash', async () => {
    const stashed: ArchiveImportRebind[] = [];
    const stashRebind: ArchiveRebindStashFn = async (r) => {
      stashed.push(r);
    };
    const mount = await commitResolvingWith(okCommit(/* no rebind */), stashRebind);
    expect(stashed).toHaveLength(0);
    expect(mount.getView()).toBe('restore-committed');
    expect(mount.getError()).toBeNull();
  });

  it('a rebind with NO stash seam wired does not crash — still commits', async () => {
    const mount = await commitResolvingWith(okCommit(REBIND) /* stashRebind omitted */);
    expect(mount.getView()).toBe('restore-committed');
    expect(mount.getError()).toBeNull();
  });

  it('a throwing stash is swallowed (best-effort) — still restore-committed, never an error', async () => {
    const stashRebind: ArchiveRebindStashFn = async () => {
      throw new Error('idb-write-blew-up mid-stash');
    };
    const mount = await commitResolvingWith(okCommit(REBIND), stashRebind);
    expect(mount.getView()).toBe('restore-committed');
    expect(mount.getError()).toBeNull();
  });

  it('a transport-drop commit never calls the stash and cannot claim success', async () => {
    const stashed: ArchiveImportRebind[] = [];
    const stashRebind: ArchiveRebindStashFn = async (r) => {
      stashed.push(r);
    };
    const runImport: ArchiveImportCaller = async (input) => {
      if (input.dry_run) {
        return { manifest: previewOkManifest, restored_at: null, realm: 'same' };
      }
      throw rpcError('transport', 'transport drop racing the drain');
    };
    const ctx = setupMount({ runImport, stashRebind });
    ctx.mount.clickRestore();
    ctx.mount.setRestorePath(DONE_PATH);
    ctx.mount.setRestoreMnemonic(KNOWN);
    await ctx.mount.clickPreview();
    ctx.mount.setArmed(true);
    await ctx.mount.clickCommit();
    expect(stashed).toHaveLength(0);
    expect(ctx.mount.getView()).toBe('restore-error');
    expect(textOf(ctx.host)).toContain('could not confirm');
  });
});

// ══════════════════════════════════════════════════════════════════
// Restore — Q2 cross-realm gate
// ══════════════════════════════════════════════════════════════════

describe('R26.4 M1 — restore: Q2 cross-realm gate', () => {
  type ImportCall = { dry_run?: boolean; currentRealmKey?: string };
  /** A dry-run that reports `cross`; a commit that demands `currentRealmKey`.
   *  Records every call into `calls` (the override bypasses setupMount's own
   *  importLog, so capture locally). */
  const crossImport =
    (calls: ImportCall[]): ArchiveImportCaller =>
    async (input) => {
      calls.push({ dry_run: input.dry_run, currentRealmKey: input.currentRealmKey });
      if (!input.dry_run && input.currentRealmKey === undefined) {
        throw rpcError('archive_realm_mismatch', 'need current realm key');
      }
      return {
        manifest: { ...previewOkManifest, includes_passport: true },
        restored_at: input.dry_run ? null : 1,
        realm: 'cross',
      };
    };

  const toCrossPreview = async (runImport: ArchiveImportCaller) => {
    const ctx = setupMount({ runImport });
    ctx.mount.clickRestore();
    ctx.mount.setRestorePath(DONE_PATH);
    ctx.mount.setRestoreMnemonic(KNOWN);
    await ctx.mount.clickPreview();
    return ctx;
  };

  it('a same-realm preview does NOT reveal the current-realm key field', async () => {
    const { host, mount } = setupMount();
    mount.clickRestore();
    mount.setRestorePath(DONE_PATH);
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getRestoreRealm()).toBe('same');
    expect(findByAttr(host, ARCHIVE_RESTORE_REALM_KEY_ATTR)).toBeNull();
  });

  it('a cross-realm preview reveals the current-realm key field + re-pair warning', async () => {
    const { host, mount } = await toCrossPreview(crossImport([]));
    expect(mount.getView()).toBe('restore-preview');
    expect(mount.getRestoreRealm()).toBe('cross');
    const realmKey = findByAttr(host, ARCHIVE_RESTORE_REALM_KEY_ATTR);
    expect(realmKey?.parent?.tagName).toBe('LABEL');
    expect(textOf(realmKey!.parent!)).toContain('current recovery key');
    expect(textOf(host).toLowerCase()).toContain('pair again');
  });

  it('a cross-realm commit WITHOUT a valid current-realm key shows a hint, no swap', async () => {
    const calls: ImportCall[] = [];
    const { mount } = await toCrossPreview(crossImport(calls));
    mount.setArmed(true);
    await mount.clickCommit(); // no realm key entered
    expect(mount.getView()).toBe('restore-preview');
    expect(mount.getError()).toMatch(/valid 24-word/);
    // The destructive commit never reached the server — only the dry-run did.
    expect(calls.filter((c) => c.dry_run === false)).toHaveLength(0);
  });

  it('a cross-realm commit WITH the current-realm key forwards it + restarts', async () => {
    const REALM = generateRecoveryKey().mnemonic;
    const calls: ImportCall[] = [];
    const { mount } = await toCrossPreview(crossImport(calls));
    mount.setArmed(true);
    mount.setRestoreCurrentRealmKey(REALM);
    await mount.clickCommit();
    expect(mount.getView()).toBe('restore-committed');
    const commit = calls.find((c) => c.dry_run === false);
    expect(commit?.currentRealmKey).toBe(REALM);
  });

  it('an archive_realm_mismatch rejection surfaces the realm-key hint (db intact)', async () => {
    const runImport: ArchiveImportCaller = async (input) => {
      if (!input.dry_run) throw rpcError('archive_realm_mismatch', '403');
      return { manifest: previewOkManifest, restored_at: null, realm: 'cross' };
    };
    const REALM = generateRecoveryKey().mnemonic;
    const { mount } = await toCrossPreview(runImport);
    mount.setArmed(true);
    mount.setRestoreCurrentRealmKey(REALM);
    await mount.clickCommit();
    expect(mount.getView()).toBe('restore-error');
    expect(mount.getError()).toMatch(/current 24 words/);
  });
});

// ══════════════════════════════════════════════════════════════════
// Passport-only export (support / audit JSON)
// ══════════════════════════════════════════════════════════════════

describe('R26.4 M1 — passport-only export', () => {
  it('renders the same exported snapshot that is downloaded, without extra calls, and clears it on navigation', async () => {
    const passport = { profile: 'support_redacted', exported_at: 1_700_000_000_000, recovery: { backup_status: 'configured', backup_evidence: {
      monitoring: 'active', backup_state: 'current', recovery_test_state: 'due', integrity: { monitoring: 'active', state: 'partial' },
      watchdog: { configured: true, enabled: true, state: 'acknowledged', drill: { phase: 'completed', current_configuration: false, owner_reported_alert: true, resumption_ping_acknowledged: true } },
    } } };
    const runPassportExport = vi.fn<ArchivePassportExportCaller>(async () => ({ passport: passport as never }));
    const h = setupMount({ runPassportExport }); await h.mount.clickPassportExport();
    const json = JSON.stringify(passport, null, 2), summary = findByAttr(h.host, PASSPORT_RECOVERY_SUMMARY_ATTR)!;
    expect(textOf(summary)).toContain('States recorded in this exported file'); expect(textOf(summary)).toContain('Recovery test overdue');
    expect(textOf(summary)).toContain('Earlier monitor setup'); expect(textOf(summary)).toContain('not independently verified');
    passport.recovery.backup_evidence.backup_state = 'due';
    expect(textOf(summary)).toContain('Within its age limit at export'); expect(h.mount.getPassportJson()).toBe(json);
    h.mount.clickPassportDownload(); expect(h.downloadLog[0]!.json).toBe(json); expect(runPassportExport).toHaveBeenCalledExactlyOnceWith({ profile: 'support_redacted' });
    expect(h.exportLog).toHaveLength(0); expect(h.importLog).toHaveLength(0);
    h.mount.clickCancel(); expect(findByAttr(h.host, PASSPORT_RECOVERY_SUMMARY_ATTR)).toBeNull(); expect(h.mount.getPassportJson()).toBeNull();
    runPassportExport.mockRejectedValueOnce(new Error('fixture failure')); await h.mount.clickPassportExport();
    expect(findByAttr(h.host, PASSPORT_RECOVERY_SUMMARY_ATTR)).toBeNull(); expect(h.mount.getPassportJson()).toBeNull();
  });

  it('fences a late export after cancel and a newer export, and wipes the snapshot on disposal', async () => {
    let reply = (_: Awaited<ReturnType<ArchivePassportExportCaller>>) => {};
    const runPassportExport = vi.fn<ArchivePassportExportCaller>().mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
      .mockResolvedValueOnce({ passport: { profile: 'support_redacted', recovery: { backup_status: 'overdue' } } as never });
    const h = setupMount({ runPassportExport }), first = h.mount.clickPassportExport(); h.mount.clickCancel();
    await h.mount.clickPassportExport(); const current = h.mount.getPassportJson();
    reply({ passport: { profile: 'support_redacted', recovery: { backup_status: 'configured' } } as never }); await first;
    expect(h.mount.getPassportJson()).toBe(current); expect(textOf(h.host)).toContain('Backup overdue at export');
    h.mount.dispose(); expect(h.mount.getPassportJson()).toBeNull();
  });

  it('rejects a response with an unexpected export profile instead of offering it as a support download', async () => {
    const h = setupMount({ runPassportExport: async () => ({ passport: { profile: 'migration_full', private_detail: 'private-value' } as never }) });
    await h.mount.clickPassportExport(); expect(h.mount.getView()).toBe('passport-error'); expect(h.mount.getPassportJson()).toBeNull();
    expect(findByAttr(h.host, ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR)).toBeNull(); expect(textOf(h.host)).not.toContain('private-value');
  });

  it('the menu shows the Export-identity-passport action when wired', () => {
    const { host } = setupMount();
    expect(findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR)).not.toBeNull();
  });

  it('the passport action is hidden when no passport caller is wired', () => {
    const host = makeFakeElement('div');
    const doc = makeFakeDocument();
    mountArchiveBackupPanel({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      runExport: async () => ({ job_id: 'x' }),
      runStatus: async () => ({ state: 'done', bytes_written: 0, progress_pct: 100 }),
      runImport: async () => ({
        manifest: {
          format_version: 1,
          schema_version: 1,
          exported_at: '',
          record_count: 0,
          tables: {},
          includes_blobs: false,
          includes_passport: false,
        },
        restored_at: null,
        realm: 'same',
      }),
      poll: noopScheduler,
      // runPassportExport deliberately omitted
    });
    expect(findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR)).toBeNull();
  });

  it('Export identity passport → signed JSON + a wired download seam', async () => {
    const { host, doc, mount, passportLog, downloadLog } = setupMount();
    findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR)?.focus();
    const pending = mount.clickPassportExport();
    expect(mount.getView()).toBe('passport-exporting');
    expect(doc.activeElement).toBe(findByAttr(host, ARCHIVE_BACKUP_BUSY_ATTR));

    await pending;
    expect(mount.getView()).toBe('passport-done');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR),
    );
    // Only the lightweight support/audit profile is driven.
    expect(passportLog).toEqual([{ profile: 'support_redacted' }]);
    const ta = findByAttr(host, ARCHIVE_PASSPORT_JSON_ATTR);
    expect(ta?.value ?? '').toContain('support_redacted');
    expect(ta?.parent?.tagName).toBe('LABEL');
    expect(textOf(ta!.parent!)).toContain('This server’s identity, as a file');
    expect(mount.getPassportJson()).toContain('support_redacted');
    expect(findByAttr(host, ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR)).not.toBeNull();
    mount.clickPassportDownload();
    expect(downloadLog).toHaveLength(1);
    expect(downloadLog[0]?.filename).toMatch(/\.json$/);
    expect(downloadLog[0]?.json).toContain('support_redacted');

    const back = findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!;
    back.focus();
    back.click();
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR),
    );
  });

  it('a failed passport export surfaces an error', async () => {
    const runPassportExport: ArchivePassportExportCaller = async () => {
      throw new Error('sign failed');
    };
    const { host, doc, mount } = setupMount({ runPassportExport });
    findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR)?.focus();
    await mount.clickPassportExport();
    expect(mount.getView()).toBe('passport-error');
    expect(mount.getError()).toContain('sign failed');
    const back = findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!;
    expect(doc.activeElement).toBe(back);
    back.click();
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_PASSPORT_START_BTN_ATTR),
    );
  });
});

// ══════════════════════════════════════════════════════════════════
// Navigation + lifecycle
// ══════════════════════════════════════════════════════════════════

describe('R26.4 Delta 2b — navigation + lifecycle', () => {
  it('Cancel from export-entry returns to the menu', () => {
    const { mount } = setupMount();
    mount.clickBackup();
    expect(mount.getView()).toBe('export-entry');
    mount.clickCancel();
    expect(mount.getView()).toBe('menu');
  });

  it('re-entering export after a run starts with an empty mnemonic field', async () => {
    const { host, mount } = setupMount();
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-done');
    mount.clickCancel();
    expect(mount.getView()).toBe('menu');
    mount.clickBackup();
    const field = findByAttr(host, ARCHIVE_BACKUP_MNEMONIC_ATTR);
    expect(field?.value ?? '').toBe('');
  });

  it('cancelling out of a running export cancels the pending poll timer', async () => {
    let cancelCount = 0;
    const scheduler: ArchivePollScheduler = {
      schedule: () => () => {
        cancelCount += 1;
      },
    };
    const runStatus = statusSequence({
      state: 'running',
      bytes_written: 10,
      progress_pct: 5,
    });
    const { mount } = setupMount({ runStatus, scheduler });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-running');
    // Leaving the running view (NOT via dispose) must cancel the scheduled poll.
    mount.clickCancel();
    expect(mount.getView()).toBe('menu');
    expect(cancelCount).toBe(1);
  });

  it('a running → done transition cancels the pending poll timer', async () => {
    let cancelCount = 0;
    const scheduler: ArchivePollScheduler = {
      schedule: () => () => {
        cancelCount += 1;
      },
    };
    const runStatus = statusSequence(
      { state: 'running', bytes_written: 10, progress_pct: 5 },
      { state: 'done', bytes_written: 20, progress_pct: 100, path: DONE_PATH },
    );
    const { mount } = setupMount({ runStatus, scheduler });
    mount.clickBackup();
    mount.setExportMnemonic(KNOWN);
    await mount.clickStartBackup();
    expect(mount.getView()).toBe('export-running');
    await mount.tickPoll();
    expect(mount.getView()).toBe('export-done');
    expect(cancelCount).toBe(1);
  });

  it('dispose detaches the wrapper from the host', () => {
    const { host, mount } = setupMount();
    expect(findByAttr(host, ARCHIVE_BACKUP_PANEL_ATTR)).not.toBeNull();
    mount.dispose();
    expect(findByAttr(host, ARCHIVE_BACKUP_PANEL_ATTR)).toBeNull();
  });

  it('no stale result line leaks after dispose', () => {
    const { host, mount } = setupMount();
    mount.dispose();
    expect(findByAttr(host, ARCHIVE_BACKUP_RESULT_ATTR)).toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// M4 — browser download (export-done)
// ──────────────────────────────────────────────────────────────────

describe('M4 browser download', () => {
  /** A capturing archive-download seam — records each call so the test can
   *  drive onDone / onError, mirroring how the real socket would resolve. */
  const captureDownload = () => {
    const calls: Array<Parameters<ArchiveDownloadFn>[0]> = [];
    const fn: ArchiveDownloadFn = (req) => {
      calls.push(req);
      return () => {};
    };
    return { calls, fn };
  };

  const driveToExportDone = async (
    s: ReturnType<typeof setupMount>,
  ): Promise<void> => {
    s.mount.clickBackup();
    s.mount.setExportMnemonic(KNOWN);
    await s.mount.clickStartBackup();
    if (s.mount.getView() === 'export-running') await s.mount.tickPoll();
    expect(s.mount.getView()).toBe('export-done');
  };

  it('distinguishes connecting from received bytes and updates progress without replacing focused controls', async () => {
    const dl = captureDownload(); const s = setupMount({ archiveDownload: dl.fn,
      runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 4096, progress_pct: 100 }) });
    await driveToExportDone(s); const button = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; button.focus(); button.click();
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)?.textContent).toBe('Connecting…');
    const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!;
    const pending = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!;
    dl.calls[0]!.onProgress?.(0); expect(pending.textContent).toBe('Downloading…');
    dl.calls[0]!.onProgress?.(2048); expect(textOf(progress)).toContain('2 KB of 4 KB received · 50%');
    expect(progress.getAttribute('aria-valuenow')).toBe('50'); expect(s.doc.activeElement).toBe(pending);
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)).toBe(progress);
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBe(pending);
    dl.calls[0]!.onProgress?.(4096); expect(textOf(progress)).toContain('Waiting for confirmation…'); expect(s.mount.isDownloading()).toBe(true);
    expect(textOf(s.host)).not.toContain(DOWNLOAD_HANDOFF_NOTE); dl.calls[0]!.onDone();
    expect(textOf(s.host)).toContain(DOWNLOAD_HANDOFF_NOTE);
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)?.hasAttribute('hidden')).toBe(true); s.mount.dispose();
  });

  it.each([0, NaN, Infinity, 4096.5])('shows received bytes without a percentage for an unknown or invalid export size (%s)', async total => {
    const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn,
      runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: total, progress_pct: 100 }) });
    await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(2048);
    const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!;
    expect(textOf(progress)).toBe('2 KB received'); expect(progress.getAttribute('aria-valuenow')).toBeNull();
    expect(s.mount.isDownloading()).toBe(true); s.mount.dispose();
  });

  it('drops the percentage if incoming bytes contradict the export size hint', async () => {
    const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn,
      runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 1024, progress_pct: 100 }) });
    await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(1024);
    const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!;
    expect(progress.getAttribute('aria-valuenow')).toBe('100'); dl.calls[0]!.onProgress?.(2048);
    expect(textOf(progress)).toBe('2 KB received'); expect(progress.getAttribute('aria-valuenow')).toBeNull();
    expect(textOf(s.host)).not.toContain(DOWNLOAD_HANDOFF_NOTE); s.mount.dispose();
  });

  it('does not round incomplete bytes to 100 percent or accept invalid or decreasing progress', async () => {
    const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn,
      runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 4096, progress_pct: 100 }) });
    await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(4095);
    const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!;
    expect(progress.getAttribute('aria-valuenow')).toBe('99'); const before = textOf(progress);
    for (const invalid of [-1, 0, 2048, NaN, Infinity, 4095.5]) dl.calls[0]!.onProgress?.(invalid);
    expect(textOf(progress)).toBe(before); expect(textOf(progress)).not.toContain('Waiting for confirmation'); s.mount.dispose();
  });

  it.each(['back', 'dispose'] as const)('ignores all late callbacks after %s', async action => {
    const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn });
    await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(1024);
    if (action === 'back') findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!.click(); else s.mount.dispose();
    const before = textOf(s.host);
    dl.calls[0]!.onProgress?.(2048); dl.calls[0]!.onDone(); dl.calls[0]!.onError('late error');
    expect(textOf(s.host)).toBe(before); expect(s.mount.isDownloading()).toBe(false);
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)).toBeNull(); s.mount.dispose();
  });

  it('starts a retry from connecting and keeps old callbacks from changing its progress or outcome', async () => {
    const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn });
    await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(1024); dl.calls[0]!.onError('fixture failure');
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)?.hasAttribute('hidden')).toBe(true);
    s.mount.clickDownload(); const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!;
    expect(textOf(progress)).toBe('Connecting…'); expect(textOf(s.host)).not.toContain('fixture failure');
    dl.calls[1]!.onProgress?.(0); dl.calls[1]!.onProgress?.(512); const before = textOf(s.host);
    dl.calls[0]!.onProgress?.(2048); dl.calls[0]!.onDone(); dl.calls[0]!.onError('late error');
    expect(textOf(s.host)).toBe(before); expect(s.mount.isDownloading()).toBe(true); dl.calls[1]!.onDone();
    expect(s.mount.isDownloading()).toBe(false); expect(textOf(s.host)).toContain(DOWNLOAD_HANDOFF_NOTE); s.mount.dispose();
  });

  it('keeps progress, focus, and the original expiry deadline while bytes arrive', async () => {
    vi.useFakeTimers();
    try {
      const dl = captureDownload(), s = setupMount({ archiveDownload: dl.fn,
        runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 4096, progress_pct: 100, expires_at: Date.now() + 60_000 }) });
      await driveToExportDone(s); s.mount.clickDownload(); dl.calls[0]!.onProgress?.(0);
      const progress = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)!, back = findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!;
      back.focus(); await vi.advanceTimersByTimeAsync(45_000); dl.calls[0]!.onProgress?.(2048); await vi.advanceTimersByTimeAsync(15_000);
      expect(textOf(s.host)).toContain('copy expired'); expect(textOf(progress)).toContain('50%'); expect(s.doc.activeElement).toBe(back);
      expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR)).toBe(progress); expect(s.mount.isDownloading()).toBe(true);
      dl.calls[0]!.onProgress?.(4096); expect(s.doc.activeElement).toBe(back); dl.calls[0]!.onDone(); s.mount.dispose();
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  describe('completed export download expiry', () => {
    afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

    it('retires a ready download at its deadline without another request or replacing its focused button', async () => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000, dl = captureDownload();
      const runStatus = vi.fn<ArchiveStatusCaller>(async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }));
      const s = setupMount({ runStatus, archiveDownload: dl.fn }); await driveToExportDone(s);
      const button = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; button.focus();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(findByAttr(s.host, ARCHIVE_BACKUP_PATH_OUT_ATTR)?.textContent).toContain('copy expired');
      expect(button.getAttribute('aria-disabled')).toBe('true'); expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBe(button);
      expect(s.doc.activeElement).toBe(button); expect(dl.calls).toHaveLength(0); expect(runStatus).toHaveBeenCalledOnce();
      s.mount.dispose();
    });

    it('rechecks the deadline before a stale Download activation in a suspended tab', async () => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000, dl = captureDownload();
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }) });
      await driveToExportDone(s); const button = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; button.focus();
      vi.setSystemTime(expires); button.click(); s.mount.clickDownload();
      expect(dl.calls).toHaveLength(0); expect(button.getAttribute('aria-disabled')).toBe('true'); expect(s.doc.activeElement).toBe(button);
      expect(findByAttr(s.host, ARCHIVE_BACKUP_PATH_OUT_ATTR)?.textContent).toContain('copy expired'); s.mount.dispose();
    });

    it.each([-1, 0])('opens fresh key entry, without another export or download, for a copy expiring %sms from now', async offset => {
      vi.useFakeTimers(); const dl = captureDownload(), expires = Date.now() + offset;
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }) });
      await driveToExportDone(s); const old = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!;
      expect(old.getAttribute('aria-disabled')).toBe('true'); expect(vi.getTimerCount()).toBe(0);
      const another = findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)!; expect(another.hasAttribute('hidden')).toBe(false); another.click();
      const words = findByAttr(s.host, ARCHIVE_BACKUP_MNEMONIC_ATTR)!;
      expect(s.mount.getView()).toBe('export-entry'); expect(words.value).toBe(''); expect(s.doc.activeElement).toBe(words);
      old.click(); s.mount.clickDownload(); expect(dl.calls).toHaveLength(0); expect(s.exportLog).toHaveLength(1); expect(s.importLog).toHaveLength(0); s.mount.dispose();
    });

    it.each(['done', 'error'] as const)('lets a download already in progress report %s after expiry without cancellation or a duplicate request', async outcome => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000, dl = captureDownload(), cancel = vi.fn();
      const runStatus = vi.fn<ArchiveStatusCaller>(async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }));
      const s = setupMount({ runStatus, archiveDownload: req => { dl.fn(req); return cancel; } }); await driveToExportDone(s);
      findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!.focus(); s.mount.clickDownload();
      dl.calls[0]!.onProgress?.(0);
      const pending = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; await vi.advanceTimersByTimeAsync(60_000);
      expect(pending.textContent).toBe('Downloading…'); expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBe(pending); expect(s.doc.activeElement).toBe(pending);
      expect(textOf(s.host)).toContain('download already in progress will continue'); expect(cancel).not.toHaveBeenCalled();
      const another = findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)!; expect(another.getAttribute('aria-disabled')).toBe('true'); another.click(); pending.click();
      expect(s.mount.getView()).toBe('export-done'); expect(dl.calls).toHaveLength(1);
      if (outcome === 'done') dl.calls[0]!.onDone(); else dl.calls[0]!.onError('fixture connection closed');
      expect(s.mount.isDownloading()).toBe(false); expect(textOf(s.host)).toContain(outcome === 'done' ? DOWNLOAD_HANDOFF_NOTE : 'Download failed: fixture connection closed');
      const expired = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; expect(expired.textContent).toBe('Download expired'); expect(expired.getAttribute('aria-busy')).toBe('false');
      expect(expired.getAttribute('aria-disabled')).toBe('true'); expect(s.doc.activeElement).toBe(expired); expired.click(); expect(dl.calls).toHaveLength(1);
      expect(cancel).not.toHaveBeenCalled(); expect(runStatus).toHaveBeenCalledOnce(); expect(s.exportLog).toHaveLength(1); s.mount.dispose();
    });

    it('keeps the original deadline and completed-download feedback through failure, retry, and completion renders', async () => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000, dl = captureDownload();
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }) });
      await driveToExportDone(s); await vi.advanceTimersByTimeAsync(15_000); s.mount.clickDownload();
      await vi.advanceTimersByTimeAsync(15_000); dl.calls[0]!.onError('fixture retry'); s.mount.clickDownload(); expect(dl.calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(15_000); dl.calls[1]!.onDone(); const button = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; button.focus();
      await vi.advanceTimersByTimeAsync(15_000); expect(s.mount.getExportExpiresAt()).toBe(expires); expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(textOf(s.host)).toContain(DOWNLOAD_HANDOFF_NOTE); expect(s.doc.activeElement).toBe(button); expect(vi.getTimerCount()).toBe(0); s.mount.dispose();
    });

    it.each(['back', 'outside'] as const)('preserves %s focus when the download expires', async target => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000;
      const s = setupMount({ archiveDownload: captureDownload().fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }) });
      await driveToExportDone(s); const focused = target === 'back' ? findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)! : s.doc.createElement('button'); focused.focus();
      await vi.advanceTimersByTimeAsync(60_000); expect(s.doc.activeElement).toBe(focused); expect(findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)?.hasAttribute('hidden')).toBe(false); s.mount.dispose();
    });

    it.each(['back', 'dispose'] as const)('cancels the deadline timer and ignores an old download control after %s', async action => {
      vi.useFakeTimers(); const expires = Date.now() + 60_000, dl = captureDownload();
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: expires }) });
      await driveToExportDone(s); const old = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!; expect(vi.getTimerCount()).toBe(1);
      if (action === 'back') s.mount.clickCancel(); else s.mount.dispose();
      const before = textOf(s.host); await vi.advanceTimersByTimeAsync(60_000); old.click(); s.mount.clickDownload();
      expect(textOf(s.host)).toBe(before); expect(dl.calls).toHaveLength(0); expect(vi.getTimerCount()).toBe(0); s.mount.dispose();
    });

    it.each([undefined, NaN, Infinity, 1e20])('keeps legacy download availability when the deadline is %s', async expires_at => {
      vi.useFakeTimers(); const dl = captureDownload();
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at }) });
      await driveToExportDone(s); expect(s.mount.getExportExpiresAt()).toBeNull(); expect(vi.getTimerCount()).toBe(0);
      expect(findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)?.hasAttribute('hidden')).toBe(true); s.mount.clickDownload(); expect(dl.calls).toHaveLength(1); s.mount.dispose();
    });

    it('keeps historical remote delivery separate when there is no local download copy', async () => {
      vi.useFakeTimers(); const dl = captureDownload();
      const s = setupMount({ archiveDownload: dl.fn, runStatus: async () => ({ state: 'done', remote_backup_id: '12345678-1234-4234-8234-123456789abc', bytes_written: 2048, progress_pct: 100, expires_at: Date.now() - 1 }) });
      await driveToExportDone(s); expect(textOf(s.host)).toContain('Remote delivery was verified'); expect(textOf(s.host)).not.toContain('copy expired');
      expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBeNull(); expect(findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)?.hasAttribute('hidden')).toBe(true);
      expect(vi.getTimerCount()).toBe(0); s.mount.clickDownload(); expect(dl.calls).toHaveLength(0); s.mount.dispose();
    });

    it('retires an expired server-path-only copy and offers fresh key entry', async () => {
      vi.useFakeTimers(); const s = setupMount({ runStatus: async () => ({ state: 'done', path: DONE_PATH, bytes_written: 2048, progress_pct: 100, expires_at: Date.now() - 1 }) });
      await driveToExportDone(s); expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBeNull(); expect(textOf(s.host)).toContain('copy expired');
      findByAttr(s.host, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR)!.click(); expect(s.mount.getView()).toBe('export-entry'); expect(s.exportLog).toHaveLength(1); s.mount.dispose();
    });
  });

  it('shows a Download button on export-done + streams on click → browser save handoff note', async () => {
    const dl = captureDownload();
    const s = setupMount({ archiveDownload: dl.fn });
    await driveToExportDone(s);

    const btn = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR);
    expect(btn).not.toBeNull();

    btn!.focus();
    btn!.click();
    expect(s.mount.isDownloading()).toBe(true);
    expect(dl.calls).toHaveLength(1);
    const pending = findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR);
    expect(pending?.hasAttribute('disabled')).toBe(false);
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(s.doc.activeElement).toBe(pending);
    // The name is the basename of the completed export path (DONE_PATH).
    expect(dl.calls[0].name).toBe('recued-2026-06-25.recued.archive');

    dl.calls[0].onDone();
    expect(s.mount.isDownloading()).toBe(false);
    expect(textOf(s.host)).toContain(DOWNLOAD_HANDOFF_NOTE);
    expect(s.doc.activeElement).toBe(
      findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR),
    );
  });

  it('surfaces a download failure note', async () => {
    const dl = captureDownload();
    const s = setupMount({ archiveDownload: dl.fn });
    await driveToExportDone(s);
    findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!.click();
    findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!.focus();
    dl.calls[0].onError('the server is gone');
    expect(s.mount.isDownloading()).toBe(false);
    expect(textOf(s.host)).toContain('Download failed: the server is gone');
    expect(s.doc.activeElement).toBe(
      findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR),
    );
  });

  it('hides the Download button when no seam is wired (server-path only)', async () => {
    const s = setupMount(); // no archiveDownload
    await driveToExportDone(s);
    expect(findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)).toBeNull();
  });

  it('is re-entrancy guarded — a second click while downloading does not re-invoke', async () => {
    const dl = captureDownload();
    const s = setupMount({ archiveDownload: dl.fn });
    await driveToExportDone(s);
    findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!.click();
    // Re-render relabels the focusable owner to "Connecting…"; clicking again
    // is a no-op because the guard lives in startDownload, not the DOM.
    findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!.click();
    expect(dl.calls).toHaveLength(1);
    expect(textOf(s.host)).toContain('Connecting…');
  });

  it('cancels an in-flight download when leaving the view', async () => {
    let cancelled = 0;
    const fn: ArchiveDownloadFn = () => () => { cancelled += 1; };
    const s = setupMount({ archiveDownload: fn });
    await driveToExportDone(s);
    findByAttr(s.host, ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR)!.click();
    expect(s.mount.isDownloading()).toBe(true);
    const back = findByAttr(s.host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!;
    back.focus();
    back.click();
    expect(cancelled).toBe(1);
    expect(s.mount.isDownloading()).toBe(false);
    expect(s.doc.activeElement).toBe(
      findByAttr(s.host, ARCHIVE_BACKUP_START_BTN_ATTR),
    );
  });
});

// ──────────────────────────────────────────────────────────────────
// M4b.2 — restore via browser upload (the no-SSH migrate path)
// ──────────────────────────────────────────────────────────────────

describe('M4b.2 restore upload', () => {
  /** A capturing archive-upload seam — records each call so the test drives
   *  onProgress / onDone / onError, mirroring how the real socket would. */
  const captureUpload = () => {
    const calls: Array<{
      file: ArchiveUploadFile;
      onProgress: (sent: number, total: number) => void;
      onDone: (r: { staged_name: string; size_bytes: number }) => void;
      onError: (m: string) => void;
    }> = [];
    let cancelled = 0;
    const fn: ArchiveUploadFn = (req) => {
      calls.push(req);
      return () => {
        cancelled += 1;
      };
    };
    return { calls, fn, cancelled: () => cancelled };
  };

  const fakeFile = (
    name = 'my-backup.recued.archive',
    size = 2048,
  ): ArchiveUploadFile => ({
    name,
    size,
    type: '',
    lastModified: 0,
    slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
  });

  it('shows the file picker on restore-entry only when the seam is wired', () => {
    const wired = setupMount({ archiveUpload: captureUpload().fn });
    wired.mount.clickRestore();
    const picker = findByAttr(wired.host, ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR);
    expect(picker?.parent?.tagName).toBe('LABEL');
    expect(textOf(picker!.parent!)).toContain('Upload a backup file');

    const bare = setupMount(); // no archiveUpload
    bare.mount.clickRestore();
    expect(findByAttr(bare.host, ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR)).toBeNull();
  });

  it('the file input change handler starts the upload with the picked file', () => {
    const up = captureUpload();
    const { host, doc, mount } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    const input = findByAttr(host, ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR)!;
    input.focus();
    // Stub the browser FileList the change handler reads.
    (input as unknown as { files: ArchiveUploadFile[] }).files = [fakeFile()];
    for (const fn of input.listeners.get('change') ?? []) fn({ target: input });
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].file.name).toBe('my-backup.recued.archive');
    expect(mount.getView()).toBe('restore-uploading');
    const progress = findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR);
    expect(progress?.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(progress);
  });

  it('uploads, renders progress, then feeds the staged name into Preview', async () => {
    const up = captureUpload();
    const { host, doc, mount, importLog } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.chooseRestoreFile(fakeFile());
    expect(mount.getView()).toBe('restore-uploading');
    expect(mount.isUploading()).toBe(true);
    expect(up.calls).toHaveLength(1);

    // A progress tick repaints the bar at the right percentage.
    findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR)?.focus();
    up.calls[0].onProgress(1024, 2048);
    expect(mount.getUploadProgress()).toEqual({ sent: 1024, total: 2048 });
    expect(
      findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR)?.getAttribute('data-pct'),
    ).toBe('50');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR),
    );

    // Done → drop back to entry, capture the staged name + a friendly note.
    up.calls[0].onDone({
      staged_name: 'recued-upload-abc.recued.archive',
      size_bytes: 2048,
    });
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.isUploading()).toBe(false);
    expect(textOf(host)).toContain('Uploaded my-backup.recued.archive');
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_MNEMONIC_ATTR),
    );

    // The staged basename now drives the EXISTING import flow as the path.
    mount.setRestoreMnemonic(KNOWN);
    await mount.clickPreview();
    expect(mount.getView()).toBe('restore-preview');
    expect(importLog).toEqual([
      {
        path: 'recued-upload-abc.recued.archive',
        recoveryKey: KNOWN,
        dry_run: true,
      },
    ]);
  });

  it('preserves a pre-typed recovery key across the upload', async () => {
    const up = captureUpload();
    const { host, doc, mount, importLog } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.setRestoreMnemonic(KNOWN); // key entered BEFORE picking the file
    mount.chooseRestoreFile(fakeFile());
    findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR)?.focus();
    up.calls[0].onDone({ staged_name: 'recued-upload-xy.recued.archive', size_bytes: 1 });
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_PREVIEW_BTN_ATTR),
    );
    // No re-typing needed — Preview works straight away.
    await mount.clickPreview();
    expect(importLog[0]).toEqual({
      path: 'recued-upload-xy.recued.archive',
      recoveryKey: KNOWN,
      dry_run: true,
    });
  });

  it('surfaces an upload failure note and returns to entry', () => {
    const up = captureUpload();
    const { host, doc, mount } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.chooseRestoreFile(fakeFile());
    findByAttr(host, ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR)?.focus();
    up.calls[0].onError('the connection was lost.');
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.getError()).toContain('Upload failed: the connection was lost.');
    expect(mount.isUploading()).toBe(false);
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR),
    );
  });

  it('the upload-view Cancel button aborts the seam and returns to entry', () => {
    const up = captureUpload();
    const { host, doc, mount } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.chooseRestoreFile(fakeFile());
    const cancel = findByAttr(host, ARCHIVE_BACKUP_CANCEL_BTN_ATTR)!;
    cancel.focus();
    cancel.click();
    expect(up.cancelled()).toBe(1);
    expect(mount.getView()).toBe('restore-entry');
    expect(mount.isUploading()).toBe(false);
    expect(doc.activeElement).toBe(
      findByAttr(host, ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR),
    );
  });

  it('ignores a second file choice while an upload is already in flight', () => {
    const up = captureUpload();
    const { mount } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.chooseRestoreFile(fakeFile());
    mount.chooseRestoreFile(fakeFile('other.recued.archive'));
    expect(up.calls).toHaveLength(1);
  });

  it('dispose cancels an in-flight upload', () => {
    const up = captureUpload();
    const { mount } = setupMount({ archiveUpload: up.fn });
    mount.clickRestore();
    mount.chooseRestoreFile(fakeFile());
    mount.dispose();
    expect(up.cancelled()).toBe(1);
  });
});
