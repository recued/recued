import { createBackupDisclosure, revealBackupControl } from './backup-disclosure.js';
/** Settings ▸ Backup & Recovery — the unified Backup & Recovery surface
 *  (R26.4 Backup & Migration Unification, M1 slice 4).
 *
 *  This ONE panel collapses what used to be three sibling blocks (recovery-key
 *  re-verify · full-data archive · identity-passport export) into a single
 *  Export/Import surface, per the locked M1 design:
 *    - The recovery key is the IN-FLOW access gate — entering it during export
 *      / restore proves ownership (no standalone re-verify block; decision 3).
 *    - The identity passport rides INSIDE the archive as an opt-out toggle
 *      ("include identity passport", default-on; decision 1/2) — the import-
 *      paste migration flow is superseded by that embed.
 *    - A separate lightweight "Export identity passport only" action stays for
 *      support / audit JSON (decision 2).
 *
 *  Drives the LIVE `server.archive.*` rpc (export / status / import) +
 *  `passport.export`. The archive is encrypted under the realm's 24-word
 *  recovery key; that phrase is sent per-call (transient, never persisted — the
 *  server holds only the Master DEK, never the raw key, and derives the archive
 *  key from the mnemonic) and wiped from panel state the moment its rpc
 *  resolves.
 *
 *  Three flows under one block:
 *
 *    • Back up — collect the recovery key (+ "include files" + "include identity
 *      passport" toggles) → `server.archive.export` returns a `job_id` → poll
 *      `server.archive.status` on an interval, rendering a progress bar → on
 *      `done` show "<filename> · download by <date> · <size>" (the archive stays
 *      server-side; a browser download is a separate later milestone). A status
 *      poll that 404s (`archive_job_unknown` — the export expired / was GC'd) is
 *      surfaced as "no longer available", NOT a hard error. The poll loop
 *      cancels on dispose / leaving the flow.
 *
 *    • Restore (destructive) — a server-side `path` + the recovery key →
 *      `server.archive.import { dry_run: true }` FIRST (decrypts, validates the
 *      key, returns the `ArchiveManifest` + the `realm` relation for a preview)
 *      → a strong two-tap confirm (arm the checkbox, THEN the danger button) →
 *      `{ dry_run: false }`. The Q2 realm gate splits the preview: a `same`-realm
 *      archive (your own backup) needs the one key; a `cross`-realm archive (a
 *      foreign identity) ALSO requires this server's current realm key + warns
 *      that the restore gives this server a new identity (re-pair other devices).
 *
 *    • Export identity passport only — a lightweight `passport.export`
 *      (`support_redacted`) → signed JSON for copy / download (support / audit).
 *
 *  A committing import responds BEFORE drain, swap and restart. Its reply
 *  acknowledges acceptance; it cannot prove the later swap completed. If the
 *  request or reply is lost, the outcome stays unknown. The panel requires a
 *  new preview and confirmation before another import, and the owner checks
 *  the server first. A known pre-commit rejection leaves the old db intact.
 *
 *  Style: mirrors `backup-recovery-panel.ts` — a self-scoped `*_STYLES` sheet
 *  under `[data-recued-archive-backup-panel]`, shared `rx-btn` primitives,
 *  `createElement` + per-element listeners, a `getView()`/`dispose()` handle
 *  with test affordances. */

import { isValidRecoveryKey } from '@recued/crypto';
import { formatClientDateTime, counted } from '@recued/ui-shared';
import { buildPassportRecoverySummary, renderPassportRecoverySummary, PASSPORT_RECOVERY_SUMMARY_STYLES, type PassportRecoverySummary } from './passport-recovery-summary.js';
import { mountArchiveImportReceipt, type ArchiveImportReceiptController } from './archive-import-receipt.js';
import type { RestoreReadinessOptions } from './post-restore-readiness.js';
import { BackupFormValidationError } from './backup-form-validation.js';
import { SECRET_STATE_ATTR, secretFieldCss, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import { createArchiveNoteRecoveryPanel, type ArchiveNoteRecoveryPorts } from './archive-note-recovery-panel.js';
import type {
  ArchiveImportRebind,
  ArchiveJobStatus,
  ArchiveManifest,
  ArchiveRealmRelation,
  ArchiveSchemaCompat,
  ServerPassportExportOptions,
  ServerPassportProjection,
} from '@recued/contracts';

// ════════════════════════════════════════════════════════════════
// Element attrs — stable for DOM tests + host introspection
// ════════════════════════════════════════════════════════════════

export const ARCHIVE_BACKUP_PANEL_ATTR = 'data-recued-archive-backup-panel';
export const ARCHIVE_BACKUP_VIEW_ATTR = 'data-recued-archive-backup-view';
// Menu
export const ARCHIVE_BACKUP_START_BTN_ATTR =
  'data-recued-archive-backup-start';
export const ARCHIVE_RESTORE_START_BTN_ATTR =
  'data-recued-archive-restore-start';
const ARCHIVE_NOTE_RECOVERY_START_ATTR = 'data-archive-note-recovery-start';
const ARCHIVE_NOTE_RECOVERY_OPEN_ATTR = 'data-archive-note-recovery-open';
// Export
export const ARCHIVE_BACKUP_MNEMONIC_ATTR =
  'data-recued-archive-backup-mnemonic';
/** On each recovery-key box's Show button; its value names the box's own attribute. The boxes
 *  paint discs until Show (`../shell/secret-on-screen.ts`), and every draw starts covered. */
export const ARCHIVE_BACKUP_KEY_SHOW_ATTR = 'data-recued-archive-backup-key-show';
export const ARCHIVE_BACKUP_BLOBS_ATTR = 'data-recued-archive-backup-blobs';
export const ARCHIVE_BACKUP_PASSPORT_ATTR =
  'data-recued-archive-backup-passport';
export const ARCHIVE_BACKUP_RUN_BTN_ATTR = 'data-recued-archive-backup-run';
export const ARCHIVE_BACKUP_RECHECK_BTN_ATTR =
  'data-recued-archive-backup-recheck';
export const ARCHIVE_BACKUP_PROGRESS_ATTR =
  'data-recued-archive-backup-progress';
export const ARCHIVE_BACKUP_PATH_OUT_ATTR = 'data-recued-archive-backup-path';
// Restore
export const ARCHIVE_RESTORE_PATH_ATTR = 'data-recued-archive-restore-path';
export const ARCHIVE_RESTORE_MNEMONIC_ATTR =
  'data-recued-archive-restore-mnemonic';
export const ARCHIVE_RESTORE_PREVIEW_BTN_ATTR =
  'data-recued-archive-restore-preview';
export const ARCHIVE_RESTORE_MANIFEST_ATTR =
  'data-recued-archive-restore-manifest';
export const ARCHIVE_RESTORE_ARM_ATTR = 'data-recued-archive-restore-arm';
/** The preview's "some tables could not be counted" note — present ONLY when
 *  the server reported `uncounted_tables`, so `record_count` is a floor. */
export const ARCHIVE_RESTORE_UNCOUNTED_ATTR =
  'data-recued-archive-restore-uncounted';
/** M5 S3.0 — the "this backup needs a newer server" block shown in the restore
 *  preview when `schema_compat.status === 'archive_too_new'` (no arm/commit). */
export const ARCHIVE_RESTORE_SCHEMA_WARN_ATTR =
  'data-recued-archive-restore-schema-warn';
// Q2 cross-realm — the current server's recovery key, required to authorize a
// destructive swap of a FOREIGN archive (different identity).
export const ARCHIVE_RESTORE_REALM_KEY_ATTR =
  'data-recued-archive-restore-realm-key';
export const ARCHIVE_RESTORE_COMMIT_BTN_ATTR =
  'data-recued-archive-restore-commit';
export const ARCHIVE_RESTORE_COMMITTED_ATTR =
  'data-recued-archive-restore-committed';
// M4b.2 — restore-via-upload (no-SSH migrate): a file picker on restore-entry +
// a progress bar on the upload view.
export const ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR =
  'data-recued-archive-restore-upload';
export const ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR =
  'data-recued-archive-restore-upload-progress';
// Passport-only export (support / audit JSON)
export const ARCHIVE_PASSPORT_START_BTN_ATTR =
  'data-recued-archive-passport-start';
export const ARCHIVE_PASSPORT_JSON_ATTR = 'data-recued-archive-passport-json';
export const ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR =
  'data-recued-archive-passport-download';
export const ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR =
  'data-recued-archive-backup-download';
export const ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR =
  'data-recued-archive-backup-download-progress';
export const ARCHIVE_BACKUP_ANOTHER_BTN_ATTR =
  'data-recued-archive-backup-another';
// Shared
export const ARCHIVE_BACKUP_CANCEL_BTN_ATTR =
  'data-recued-archive-backup-cancel';
export const ARCHIVE_BACKUP_RESULT_ATTR = 'data-recued-archive-backup-result';
export const ARCHIVE_BACKUP_BUSY_ATTR = 'data-recued-archive-backup-busy';

// ════════════════════════════════════════════════════════════════
// Caller seams + handle
// ════════════════════════════════════════════════════════════════

/** `server.archive.export` — starts an async export, returns a `job_id`.
 *  `include_passport` (default-on server-side) embeds the signed identity
 *  passport (`passport.json`) inside the archive; only an explicit `false`
 *  opts out. */
export type ArchiveExportCaller = (input: {
  include_blobs?: boolean;
  include_passport?: boolean;
  recoveryKey: string;
  remote?: import('@recued/contracts').ArchiveRemoteTarget;
}) => Promise<{ job_id: string }>;

/** `server.archive.status` — polls an in-flight / completed export. */
export type ArchiveStatusCaller = (input: {
  job_id: string;
}) => Promise<ArchiveJobStatus>;

/** `server.archive.import` — `dry_run: true` previews + validates the key +
 *  reports the `realm` relation; `dry_run: false` commits (and restarts the
 *  server). `currentRealmKey` authorizes a destructive swap of a `cross`-realm
 *  archive (a foreign identity) — the Q2 ownership gate; omit it for `same`. */
export type ArchiveImportCaller = (input: {
  operation_id?: string;
  path: string;
  recoveryKey: string;
  currentRealmKey?: string;
  force?: boolean;
  dry_run?: boolean;
}) => Promise<{
  manifest: ArchiveManifest;
  operation_id?: string;
  restored_at: number | null;
  realm: ArchiveRealmRelation;
  /** M5 S2b — present only on a COMMITTING import (`dry_run: false`) when the
   *  server resolved THIS driving client's identity: a fresh bearer minted
   *  into the restored db (the swap wiped the old bearer row). The panel hands
   *  it to `stashRebind` so the post-restart reconnect re-pairs seamlessly.
   *  Absent ⇒ the client re-pairs the old way. */
  rebind?: ArchiveImportRebind;
  /** M5 S3.0 — db-schema compatibility verdict, present on `dry_run` so the
   *  preview can warn + block confirm when the backup needs a newer server. */
  schema_compat?: ArchiveSchemaCompat;
}>;

/** M5 S2b — stash the rebind bearer a committing import returns. The panel
 *  can't reach the token / local stores (same decoupling as the upload /
 *  download seams), so the host injects this: it re-wraps `<token_id>.<bearer>`
 *  under the same AES-GCM envelope the bootstrap reads + overwrites the
 *  `webclient_token` field IN PLACE (server identity unchanged — only the
 *  bearer row rotated). Best-effort by contract: it resolves whether or not
 *  the stash lands (a failure degrades to the pre-S2b re-pair on reconnect), so
 *  the panel never blocks the "restarting" view on it. When omitted (host
 *  didn't wire it) the panel simply skips the stash. */
export type ArchiveRebindStashFn = (rebind: ArchiveImportRebind) => Promise<void>;

/** `passport.export` — signs + audits a passport projection server-side and
 *  returns it. The unified surface drives ONLY the `support_redacted` profile
 *  (a lightweight standalone support / audit JSON); the migration profile is
 *  superseded by the in-archive passport embed. */
export type ArchivePassportExportCaller = (
  input: ServerPassportExportOptions,
) => Promise<{ passport: ServerPassportProjection }>;

/** Browser-download seam — defaults to an anchor + object-URL click; tests
 *  inject a spy + assert the filename / payload. Mirrors the retired passport
 *  panel's `PassportDownloadFn`. */
export type ArchivePassportDownloadFn = (filename: string, json: string) => void;

/** Browser archive-download seam (M4). Opens the dedicated binary `/ws/download`
 *  socket, streams the named export off the server, assembles a Blob, and
 *  triggers a browser save. Injected by the host because it needs the token
 *  store + WebSocket the panel can't reach; when omitted the Download button is
 *  hidden and the export stays server-path-only. Returns a cancel fn (called on
 *  dispose / when leaving the view). Tests inject a fake to drive onDone /
 *  onError without a real socket. */
export type ArchiveDownloadFn = (req: {
  /** The export file basename to fetch (confined server-side to `exports/`). */
  name: string;
  /** Zero once the socket is ready, then cumulative received bytes. Progress
   *  is advisory; completion is reported separately. */
  onProgress?: (received: number) => void;
  onError: (message: string) => void;
  /** All bytes passed the terminal size check and the browser save was
   *  requested. The browser does not report whether the user saved the file. */
  onDone: () => void;
}) => () => void;

/** A sliceable byte source the upload reads — a browser `File` satisfies it
 *  structurally (`slice` returns a `Blob` whose `arrayBuffer()` reads the
 *  range). Kept minimal + local so the panel's seam stays self-describing (the
 *  driver in `archive-upload.ts` maps it onto the shared upload engine's
 *  `UploadFile`). */
export interface ArchiveUploadFile {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly lastModified: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/** Browser archive-UPLOAD seam (M4b.2 — the no-SSH migrate path). Chunks the
 *  chosen `.recued.archive` over the dedicated binary `/ws/archive-upload`
 *  socket and stages it server-side; the resolved `staged_name` is fed into the
 *  EXISTING restore import flow (it becomes the `path` the dry-run + commit
 *  use). Injected by the host because it needs the token store + WebSocket the
 *  panel can't reach; when omitted the file-picker is hidden and restore stays
 *  server-path-only. Returns a cancel fn (called on cancel / dispose / leaving
 *  the upload view). Tests inject a fake to drive onProgress / onDone / onError
 *  without a real socket. */
export type ArchiveUploadFn = (req: {
  /** The picked backup file. */
  file: ArchiveUploadFile;
  /** Byte progress ticks (sent / total) while chunking + finalizing. */
  onProgress: (sent: number, total: number) => void;
  onError: (message: string) => void;
  /** The server staged the archive under `exports/<staged_name>`; pass it as
   *  the import `path`. */
  onDone: (result: { staged_name: string; size_bytes: number }) => void;
}) => () => void;

/** A cancellable deferred-execution seam for the status poll loop. The
 *  production default is a `setTimeout` wrapper; tests inject a no-op so the
 *  loop never self-advances and is stepped manually via `tickPoll()`. */
export interface ArchivePollScheduler {
  schedule(fn: () => void, ms: number): () => void;
}

export type ArchiveBackupView =
  | 'menu'
  | 'export-entry'
  | 'export-running'
  | 'export-done'
  | 'export-error'
  | 'restore-entry'
  | 'restore-uploading'
  | 'restore-busy'
  | 'restore-preview'
  | 'restore-notes'
  | 'restore-committed'
  | 'restore-error'
  // Passport-only export (support / audit JSON).
  | 'passport-exporting'
  | 'passport-done'
  | 'passport-error';

export interface MountArchiveBackupPanelOptions {
  importReceipt?: ArchiveImportReceiptController;
  restoreReadiness?: RestoreReadinessOptions;
  checklist?: HTMLElement;
  /** The destination remains owned by the remote panel across every repaint. */
  manualStorage?: HTMLDetailsElement;
  /** Host element the panel renders into. */
  host: HTMLElement;
  /** DOM document seam. Defaults to `globalThis.document`. */
  document?: Document;
  /** `server.archive.export` caller seam. */
  runExport: ArchiveExportCaller;
  /** `server.archive.status` caller seam. */
  runStatus: ArchiveStatusCaller;
  /** `server.archive.import` caller seam. */
  runImport: ArchiveImportCaller;
  noteRecovery?: ArchiveNoteRecoveryPorts;
  /** `passport.export` caller seam. When omitted the "Export identity passport
   *  only" action is not rendered (the archive backup / restore flows still
   *  work). */
  runPassportExport?: ArchivePassportExportCaller;
  /** M5 S2b — stash the rebind bearer a committing restore returns so the
   *  post-restart reconnect re-pairs seamlessly. When omitted the panel skips
   *  the stash (the client re-pairs the old way). See `ArchiveRebindStashFn`. */
  stashRebind?: ArchiveRebindStashFn;
  /** Override the passport-JSON download mechanism (tests). */
  passportDownload?: ArchivePassportDownloadFn;
  /** Browser archive-download seam (M4). When provided, the export-done view
   *  shows a Download button that pulls the archive over `/ws/download`; omitted
   *  ⇒ the view is server-path-only. */
  archiveDownload?: ArchiveDownloadFn;
  /** Browser archive-UPLOAD seam (M4b.2). When provided, restore-entry shows a
   *  file picker that uploads a `.recued.archive` over `/ws/archive-upload` and
   *  feeds the staged path into the import flow; omitted ⇒ restore is
   *  server-path-only. */
  archiveUpload?: ArchiveUploadFn;
  /** Poll scheduler. Defaults to a `setTimeout` wrapper. */
  poll?: ArchivePollScheduler;
  /** Status poll interval (ms). Defaults to 1500. */
  pollIntervalMs?: number;
  /** Boot-owned export start to reattach after an ordinary route change. The
   * promise contains only the server job id; recovery-key material is never
   * copied into continuity state. */
  resumeExportStart?: () => Promise<{ job_id: string }> | null;
  /** Release the boot-scoped work lease once the server reports a terminal
   * outcome (including an expired/unknown job). */
  onExportSettled?: (jobId?: string) => void;
  /** Snapshot of the visible storage choice, only after a new owner action. */
  remoteTarget?: () => import('@recued/contracts').ArchiveRemoteTarget | undefined;
}

export interface ArchiveBackupPanelMount {
  /** Current view — primary surface for tests + host introspection. */
  getView(): ArchiveBackupView;
  /** Last error message, or null. */
  getError(): string | null;
  /** Last dry-run manifest, or null. */
  getManifest(): ArchiveManifest | null;
  /** Latest export progress snapshot. */
  getProgress(): { pct: number; bytes: number };
  /** Completed export path, or null. */
  getExportPath(): string | null;
  /** Completed export expiry (unix-ms), or null. */
  getExportExpiresAt(): number | null;
  /** Last dry-run realm relation, or null. */
  getRestoreRealm(): ArchiveRealmRelation | null;
  /** Last exported passport JSON, or null. */
  getPassportJson(): string | null;
  /** Tear down the panel DOM + listeners + poll loop. Idempotent. */
  dispose(): void;
  // Export affordances
  clickBackup(): void;
  setExportMnemonic(value: string): void;
  setIncludeBlobs(value: boolean): void;
  setIncludePassport(value: boolean): void;
  clickStartBackup(): Promise<void>;
  /** Run one status poll cycle (tests step the loop with this). */
  tickPoll(): Promise<void>;
  // Restore affordances
  clickRestore(): void;
  setRestorePath(value: string): void;
  /** Open a staged remote copy for ordinary key entry and read-only preview. */
  openStagedRestore(stagedName: string, reveal?: () => void): boolean;
  setRestoreMnemonic(value: string): void;
  setRestoreCurrentRealmKey(value: string): void;
  /** M4b.2 — drive a restore-via-upload of the picked file (the file <input>
   *  change handler calls this; tests pass a fake file). No-op when the upload
   *  seam isn't wired or an upload is already in flight. */
  chooseRestoreFile(file: ArchiveUploadFile): void;
  /** M4b.2 — true while a restore upload is streaming. */
  isUploading(): boolean;
  /** M4b.2 — latest restore-upload progress snapshot. */
  getUploadProgress(): { sent: number; total: number };
  clickPreview(): Promise<void>;
  setArmed(value: boolean): void;
  clickCommit(): Promise<void>;
  // Passport-only export affordances
  clickPassportExport(): Promise<void>;
  clickPassportDownload(): void;
  // M4 browser download of the completed export.
  clickDownload(): void;
  isDownloading(): boolean;
  // Shared
  clickCancel(): void;
}

// ════════════════════════════════════════════════════════════════
// Copy
// ════════════════════════════════════════════════════════════════

const COPY = {
  menu_body:
    'Keep your 24-word recovery key separate from your encrypted backup. You’ll need it to restore.',
  backup_cta: 'Back up all my data',
  restore_cta: 'Restore from a backup',
  passport_only_cta: 'Save just this server’s identity',
  passport_sharing: 'This support file also shares backup, recovery test, S3 scan, and monitor states. It says whether you reported a drill alert and whether a fresh ping was acknowledged. It hides monitor URLs, storage names, receipt IDs, and evidence times.',

  // Export
  export_body:
    'Type your 24 words to lock the backup. They go only to your server, and are never kept here.',
  export_key_label: '24-word recovery key',
  include_blobs_label: 'Include files and big records',
  include_passport_label: 'Include this server’s identity, so you can move to a new server',
  run_backup_cta: 'Start backup',
  export_running: 'Backing up your data…',
  export_done_prefix: 'Backup ready:',
  export_remote_done_without_download: 'Remote delivery was verified. Review Saved copies for its current status.',
  export_done_download_by: 'download by',
  export_download_expired: 'This server’s download copy expired:',
  export_download_continuing: 'The download already in progress will continue.',
  export_expired:
    'That backup is gone. It ran out, or it was tidied away. Make a new one.',
  download_cta: 'Download to this device',
  download_pending: 'Downloading…',
  download_connecting: 'Connecting…',
  download_confirming: 'Waiting for confirmation…',
  download_expired: 'Download expired',
  download_done: 'Backup received. Check your browser’s downloads to confirm it was saved.',
  download_failed: 'Download failed:',
  another_backup_cta: 'Make another backup',

  // Restore
  restore_body:
    'This REPLACES everything on this server with what is inside the backup. Upload a backup file from this device, or say where one already is on your server. Type your 24 words. Then look at what will happen before you say yes.',
  restore_upload_label: 'Upload a backup file from this device',
  restore_path_label: 'Or where to find one already on your server',
  restore_key_label: 'Recovery key for this backup',
  restore_path_placeholder: 'exports/recued-2026-06-25.recued.archive',
  restore_uploading: 'Uploading your backup…',
  restore_upload_done_prefix: 'Uploaded',
  restore_upload_done_suffix:
    '— enter your recovery key (if you haven’t) and Preview.',
  restore_upload_failed: 'Upload failed:',
  preview_cta: 'Preview backup',
  restore_preview_busy: 'Reading the backup…',
  restore_commit_busy: 'Putting the backup back…',
  restore_arm_label:
    'I understand this REPLACES everything on this server.',
  restore_arm_label_cross:
    'I understand this REPLACES everything on this server, and gives the server a new identity.',
  restore_arm_confirm: 'Yes, replace everything.',
  restore_arm_confirm_cross: 'Yes, replace everything and its identity.',
  commit_cta: 'Put it back, and replace everything',
  restore_committed:
    'The server accepted the backup and is restarting to load it. Reconnecting…',
  restore_uncertain:
    'Recued could not confirm whether your backup was put back. It may already have completed. Check the server before trying again. Reload this page if you need to reconnect.',
  // Q2 cross-realm
  cross_realm_warning:
    'This backup belongs to a different server. Putting it back gives this server that identity. Your other paired devices would all have to pair again. Type THIS server’s current 24 words to allow it.',
  realm_key_label: 'This server’s current recovery key',
  realm_mismatch:
    "Those are not this server’s current 24 words, so Recued cannot allow this. Check what you wrote down and try again.",

  // Passport-only export
  passport_busy: 'Saving this server’s identity…',
  passport_done: 'Saved. Use it for support or checking.',
  passport_json_label: 'This server’s identity, as a file',
  passport_download_cta: 'Download .json',
  passport_failed: 'Recued could not save it.',

  // Shared
  mnemonic_placeholder: 'word1 word2 word3 … word24',
  cancel_cta: 'Cancel',
  back_cta: 'Back',

  // Results / errors
  invalid_key:
    "That doesn't look like a valid 24-word recovery key. Check for typos or missing words.",
  invalid_realm_key:
    "That doesn't look like a valid 24-word recovery key for this server. Check for typos or missing words.",
  missing_path: 'Enter the path to the backup file on your server.',
  key_mismatch:
    "Those words do not match this backup. Check what you wrote down and try again.",
  export_failed: 'The backup failed.',
  export_recheck_cta: 'Check backup again',
  export_resume_body:
    'A backup still needs this server. Check that job before starting another backup or restore.',
  export_resume_cta: 'Continue active backup',
  preview_failed: 'Could not read the backup.',
  restore_failed: 'The restore failed.',
  // M5 S3.0 — the backup's db schema is newer than this server understands.
  // There is no downgrade path, so block the restore + tell the user to upgrade.
  schema_too_new:
    'This backup was made by a newer version of Recued than this server runs. Upgrade this server, then restore.',
} as const;

// ════════════════════════════════════════════════════════════════
// Styles (self-scoped under the panel attr; joined into the route bundle)
// ════════════════════════════════════════════════════════════════

export const ARCHIVE_BACKUP_PANEL_STYLES = `
${PASSPORT_RECOVERY_SUMMARY_STYLES}
[data-archive-note-recovery] ul {
  list-style: none;
  padding: 0;
}
[data-archive-note-recovery] li button {
  max-width: 100%;
  overflow-wrap: anywhere;
  text-align: start;
}
[data-archive-note-recovery] :is(h4, pre) {
  overflow-wrap: anywhere;
}
[data-archive-note-recovery] pre {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 10px;
  max-height: min(40vh, 24rem);
  overflow: auto;
  white-space: pre-wrap;
}
[${ARCHIVE_BACKUP_ANOTHER_BTN_ATTR}][hidden] { display: none !important; }
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 560px;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-body {
  margin: 0;
  color: var(--muted, var(--fg-muted));
  font-size: 13px;
  line-height: 1.5;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 76px;
  resize: vertical;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.5;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] :is(input[type="text"], input[type="search"]) {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] input[type="file"] {
  width: 100%;
  box-sizing: border-box;
  font-size: 12px;
  color: var(--fg);
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] textarea:focus,
[${ARCHIVE_BACKUP_PANEL_ATTR}] input[type="text"]:focus {
  outline: none;
  border-color: var(--accent);
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg);
}
${secretFieldCss(`[${ARCHIVE_BACKUP_PANEL_ATTR}]`)}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-secret-field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-secret-field > .archive-backup-field {
  align-self: stretch;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--fg);
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-actions {
  display: flex;
  gap: 8px;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-progress {
  height: 8px;
  width: 100%;
  border-radius: 4px;
  background: var(--surface-sunken, var(--surface));
  border: 1px solid var(--border);
  overflow: hidden;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-progress-fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.2s ease;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-manifest {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  font-size: 13px;
  line-height: 1.6;
  color: var(--fg);
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-manifest-warning {
  margin: 6px 0 0;
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.45;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-result {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-result[data-tone="ok"] {
  color: var(--success, var(--accent));
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-result[data-tone="bad"] {
  color: var(--danger);
}
[${ARCHIVE_BACKUP_PANEL_ATTR}] .archive-backup-result[data-tone="neutral"] {
  color: var(--muted, var(--fg-muted));
}
`;

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

const normalizeRecoveryKey = (s: string): string =>
  s.trim().replace(/\s+/g, ' ').toLowerCase();

const errorCodeOf = (err: unknown): string | null => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** The realm-recovery-key derivation throws `ARCHIVE_INVALID_SIGNATURE` (AEAD
 *  tag / HMAC mismatch) for a valid-shape-but-WRONG key; the WS dispatcher maps
 *  the plain Error to wire code `internal`, so the marker lives in the message,
 *  not the code. */
const isWrongKeyError = (err: unknown): boolean =>
  /ARCHIVE_INVALID_SIGNATURE/.test(messageOf(err));

/** A lost request and a lost reply have the same client-side failure. Neither
 *  proves that the destructive restore was accepted or completed. */
const isRestoreOutcomeUnknown = (err: unknown): boolean => {
  const code = errorCodeOf(err);
  return (
    code === 'transport' ||
    code === 'transport_disposed' ||
    code === 'connection_lost' ||
    code === 'timeout' ||
    code === 'webclient_reauth_required'
  );
};

/** A status poll for an export that has expired / been GC'd off disk 404s with
 *  `archive_job_unknown`. The export is simply no longer available — surface it
 *  softly (a neutral message + Back), NOT a red failure. */
const isJobUnknownError = (err: unknown): boolean =>
  errorCodeOf(err) === 'archive_job_unknown';

/** The Q2 realm gate: committing a cross-realm restore without (or with a wrong)
 *  `currentRealmKey` rejects with `archive_realm_mismatch` (403). */
const isRealmMismatchError = (err: unknown): boolean =>
  errorCodeOf(err) === 'archive_realm_mismatch';

/** M5 S3.0 — the server-side backstop: committing a newer-schema archive onto
 *  this (older) server rejects with `archive_schema_too_new` (409). The preview
 *  normally blocks confirm first; this covers a commit that slips through. */
const isSchemaTooNewError = (err: unknown): boolean =>
  errorCodeOf(err) === 'archive_schema_too_new';

const formatBytes = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
};

const clampPct = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
};

/** Last path segment of a server-side archive path → the bare filename. */
const basename = (path: string): string => {
  const segs = path.split('/').filter((s) => s.length > 0);
  return segs[segs.length - 1] ?? path;
};

const defaultScheduler: ArchivePollScheduler = {
  schedule(fn, ms) {
    const handle = setTimeout(fn, ms);
    return () => clearTimeout(handle);
  },
};

/** Default passport-JSON download — an anchor + object-URL click. No-op in
 *  non-browser / test environments (no `URL.createObjectURL`); tests inject a
 *  spy via `opts.passportDownload`. Mirrors the retired passport panel. */
const defaultPassportDownload =
  (doc: Document): ArchivePassportDownloadFn =>
  (filename, json) => {
    const url = (globalThis as { URL?: typeof URL }).URL;
    const blobCtor = (globalThis as { Blob?: typeof Blob }).Blob;
    if (!url?.createObjectURL || !blobCtor) return; // non-browser / test
    const href = url.createObjectURL(
      new blobCtor([json], { type: 'application/json' }),
    );
    const a = doc.createElement('a');
    a.setAttribute('href', href);
    a.setAttribute('download', filename);
    a.click();
    url.revokeObjectURL?.(href);
  };

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const mountArchiveBackupPanel = (
  opts: MountArchiveBackupPanelOptions,
): ArchiveBackupPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountArchiveBackupPanel: no document available — pass `opts.document` for non-browser environments',
    );
  }
  const scheduler = opts.poll ?? defaultScheduler;
  const pollIntervalMs = opts.pollIntervalMs ?? 1500;
  const passportDownload =
    opts.passportDownload ?? defaultPassportDownload(doc);
  const currentResumeExportStart = (): Promise<{ job_id: string }> | null => {
    try {
      return opts.resumeExportStart?.() ?? null;
    } catch {
      return null;
    }
  };
  const initialResumeExportStart = currentResumeExportStart();

  // ── State ──────────────────────────────────────────────────────
  let view: ArchiveBackupView = initialResumeExportStart === null
    ? 'menu'
    : 'export-running';
  let disposed = false;
  let resultLine: string | null = null;
  let resultTone: 'ok' | 'bad' | 'neutral' = 'neutral';

  // Export
  let exportMnemonic = '';
  let includeBlobs = true;
  let includePassport = true;
  let exportJobId: string | null = null;
  let exportProgress = { pct: 0, bytes: 0 };
  let exportPath: string | null = null;
  let exportRemoteDeliveryVerified = false;
  let exportExpiresAt: number | null = null;
  let pollCancel: (() => void) | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let paintExportDone: (() => void) | undefined;
  // M4 browser download (export-done view).
  let downloading = false;
  let downloadReceived: number | null = null;
  let downloadGeneration = 0;
  let downloadCancel: (() => void) | null = null;
  let downloadNote: { tone: 'ok' | 'bad'; text: string } | null = null;

  // Restore
  let restorePath = '';
  let restoreMnemonic = '';
  let restoreCurrentRealmKey = '';
  let restoreManifest: ArchiveManifest | null = null;
  let restoreRealm: ArchiveRealmRelation | null = null;
  let restoreSchemaCompat: ArchiveSchemaCompat | null = null;
  let restoreArmed = false;
  let restoreBusyText: string = COPY.restore_preview_busy;
  let noteRecoveryOnly = false;
  let noteRecoveryPanel: ReturnType<typeof createArchiveNoteRecoveryPanel> | undefined;
  // M4b.2 restore-via-upload.
  let restoreUploadProgress = { sent: 0, total: 0 };
  let restoreUploadCancel: (() => void) | null = null;
  let restoreUploadLabel = '';

  // Passport-only export
  let passportJson: string | null = null;
  let passportSummary: PassportRecoverySummary | null = null, passportGeneration = 0;

  // ── Wrapper ────────────────────────────────────────────────────
  const wrapper = doc.createElement('div');
  wrapper.setAttribute(ARCHIVE_BACKUP_PANEL_ATTR, '');
  wrapper.setAttribute(ARCHIVE_BACKUP_VIEW_ATTR, view);
  opts.host.appendChild(wrapper);
  const receiptHost = doc.createElement('aside'); receiptHost.setAttribute('hidden', ''); wrapper.appendChild(receiptHost);
  const detachReceipt = opts.importReceipt === undefined ? () => undefined
    : mountArchiveImportReceipt({ host: receiptHost, document: doc, controller: opts.importReceipt,
      ...(opts.restoreReadiness === undefined ? {} : { readiness: opts.restoreReadiness }),
      ...(opts.checklist ? { checklist: opts.checklist } : {}),
      onDismissFocus: () => {
        for (const attr of [ARCHIVE_RESTORE_START_BTN_ATTR, ARCHIVE_RESTORE_MNEMONIC_ATTR,
          ARCHIVE_BACKUP_MNEMONIC_ATTR, ARCHIVE_RESTORE_ARM_ATTR, ARCHIVE_BACKUP_CANCEL_BTN_ATTR]) {
          const target = flowHost.querySelector<HTMLElement>(`[${attr}]`);
          if (target) { target.focus(); return; }
        }
      },
    });
  const flowHost = doc.createElement('div'); wrapper.appendChild(flowHost);

  const cancelPoll = (): void => {
    if (pollCancel) {
      pollCancel();
      pollCancel = null;
    }
  };

  const cancelExportExpiry = (): void => {
    if (expiryTimer !== undefined) { clearTimeout(expiryTimer); expiryTimer = undefined; }
  };
  const exportDownloadExpired = (): boolean => !!exportPath && exportExpiresAt !== null && Date.now() >= exportExpiresAt;
  const scheduleExportExpiry = (): void => {
    cancelExportExpiry();
    if (disposed || view !== 'export-done' || !exportPath || exportExpiresAt === null || exportDownloadExpired()) return;
    expiryTimer = setTimeout(() => {
      expiryTimer = undefined;
      if (disposed || view !== 'export-done') return;
      paintExportDone?.(); scheduleExportExpiry();
    }, Math.min(2_147_483_647, Math.max(0, exportExpiresAt - Date.now())));
  };

  const notifyExportSettled = (): void => {
    try {
      opts.onExportSettled?.(exportJobId ?? undefined);
    } catch {
      /* continuity cleanup is best-effort and must not mask the job outcome */
    }
  };

  const cancelDownload = (): void => {
    downloadGeneration++;
    downloading = false;
    downloadReceived = null;
    const cancel = downloadCancel;
    downloadCancel = null;
    cancel?.();
  };

  // M4b.2 — abort an in-flight restore upload (reaps the server scratch via the
  // seam's cancel fn). Idempotent.
  const cancelUpload = (): void => {
    if (restoreUploadCancel) {
      restoreUploadCancel();
      restoreUploadCancel = null;
    }
  };

  const controlHasFocus = (attr: string): boolean => {
    const active = (doc as Document & { activeElement?: Element | null })
      .activeElement;
    return active?.hasAttribute?.(attr) === true;
  };

  const focusControl = (attr: string): void => {
    const target = wrapper.querySelector?.(
      `[${attr}]`,
    ) as HTMLElement | null | undefined;
    if (target) revealBackupControl(target);
    target?.focus?.();
  };

  // M4 — kick off a browser download of the completed export over `/ws/download`.
  // Re-entrancy-guarded (one in-flight); resolves to a `download_done` / failure
  // note that the export-done view renders.
  const currentDownloadFocusAttr = (): string | undefined => [
    ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR,
  ].find(controlHasFocus);

  const startDownload = (): void => {
    const fn = opts.archiveDownload;
    if (disposed || view !== 'export-done' || !fn || !exportPath || downloading) return;
    // A suspended tab may not have painted its expiry timer yet.
    if (exportDownloadExpired()) { paintExportDone?.(); cancelExportExpiry(); return; }
    const returnFromDownload = controlHasFocus(ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR);
    const generation = ++downloadGeneration;
    const isCurrent = (): boolean => !disposed && view === 'export-done' && downloading && generation === downloadGeneration;
    downloading = true;
    downloadReceived = null;
    downloadNote = null;
    render();
    if (returnFromDownload) focusControl(ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR);
    const cancel = fn({
      name: basename(exportPath),
      onProgress: (received) => {
        if (!isCurrent() || !Number.isSafeInteger(received) || received < (downloadReceived ?? 0) || received === downloadReceived) return;
        downloadReceived = received;
        paintExportDone?.();
      },
      onError: (message) => {
        if (!isCurrent()) return;
        downloadCancel = null;
        downloading = false;
        downloadNote = { tone: 'bad', text: [COPY.download_failed, message].join(' ') };
        if (!disposed) {
          const returnToAction = currentDownloadFocusAttr();
          render();
          if (returnToAction !== undefined) focusControl(returnToAction);
        }
      },
      onDone: () => {
        if (!isCurrent()) return;
        downloadCancel = null;
        downloading = false;
        downloadNote = { tone: 'ok', text: COPY.download_done };
        if (!disposed) {
          const returnToAction = currentDownloadFocusAttr();
          render();
          if (returnToAction !== undefined) focusControl(returnToAction);
        }
      },
    });
    if (isCurrent()) downloadCancel = cancel;
    else cancel();
  };

  // M4b.2 — upload a picked backup file over `/ws/archive-upload`, then feed the
  // server-staged path into the EXISTING restore flow (it fills `restorePath`,
  // so the user's next Preview / commit resolves the staged archive). The upload
  // itself needs no recovery key — only the later import does — so this never
  // gates on the mnemonic. Re-entrancy-guarded (one upload at a time).
  const currentUploadFocusAttr = (): string | undefined =>
    controlHasFocus(ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR)
      ? ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR
      : controlHasFocus(ARCHIVE_BACKUP_CANCEL_BTN_ATTR)
        ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR
        : undefined;

  const startUpload = (file: ArchiveUploadFile): void => {
    const fn = opts.archiveUpload;
    if (!fn || restoreUploadCancel !== null) return;
    const returnFromPicker = controlHasFocus(ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR);
    clearResult();
    restoreUploadProgress = { sent: 0, total: file.size };
    restoreUploadLabel = file.name;
    setView(
      'restore-uploading',
      returnFromPicker ? ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR : undefined,
    );
    restoreUploadCancel = fn({
      file,
      onProgress: (sent, total) => {
        restoreUploadProgress = { sent, total };
        if (!disposed && view === 'restore-uploading') {
          const returnToUpload = currentUploadFocusAttr();
          render();
          if (returnToUpload !== undefined) focusControl(returnToUpload);
        }
      },
      onError: (message) => {
        restoreUploadCancel = null;
        if (disposed) return;
        const returnFromUpload = currentUploadFocusAttr();
        resultLine = [COPY.restore_upload_failed, message].join(' ');
        resultTone = 'bad';
        setView(
          'restore-entry',
          returnFromUpload ? ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR : undefined,
        );
      },
      onDone: (result) => {
        restoreUploadCancel = null;
        if (disposed) return;
        const returnFromUpload = currentUploadFocusAttr();
        // The staged basename becomes the import path; surface a friendly note
        // referencing the user's original filename, then drop back to entry so
        // they can enter the key (if needed) and Preview.
        restorePath = result.staged_name;
        resultLine = [
          COPY.restore_upload_done_prefix,
          restoreUploadLabel,
          noteRecoveryOnly ? '— enter your recovery key and choose Find items.' : COPY.restore_upload_done_suffix,
        ].join(' ');
        resultTone = 'neutral';
        setView(
          'restore-entry',
          returnFromUpload
            ? isValidRecoveryKey(normalizeRecoveryKey(restoreMnemonic))
              ? (noteRecoveryOnly ? ARCHIVE_NOTE_RECOVERY_OPEN_ATTR : ARCHIVE_RESTORE_PREVIEW_BTN_ATTR)
              : ARCHIVE_RESTORE_MNEMONIC_ATTR
            : undefined,
        );
      },
    });
  };

  const setView = (
    next: ArchiveBackupView,
    focusAfterRenderAttr?: string,
  ): void => {
    if (disposed) return;
    // Leaving the running view always stops the poll loop.
    if (view === 'export-running' && next !== 'export-running') cancelPoll();
    // Leaving export-done cancels any in-flight download + clears its note.
    if (view === 'export-done' && next !== 'export-done') {
      cancelDownload();
      downloadNote = null;
    }
    // Leaving the upload view stops any in-flight upload (a no-op once the seam
    // already settled it via onDone / onError, which null the cancel handle).
    if (view === 'restore-uploading' && next !== 'restore-uploading') {
      cancelUpload();
    }
    if (view === 'restore-notes' && next !== 'restore-notes') {
      noteRecoveryPanel?.dispose();
      noteRecoveryPanel = undefined;
    }
    view = next;
    wrapper.setAttribute(ARCHIVE_BACKUP_VIEW_ATTR, view);
    render();
    if (focusAfterRenderAttr !== undefined) {
      focusControl(focusAfterRenderAttr);
    }
  };

  const clearResult = (): void => {
    resultLine = null;
    resultTone = 'neutral';
  };

  /** Reset every transient flow field + wipe all mnemonics. */
  const resetFlowState = (): void => {
    clearResult();
    cancelExportExpiry();
    cancelDownload();
    downloadNote = null;
    exportMnemonic = '';
    includeBlobs = true;
    includePassport = true;
    exportJobId = null;
    exportProgress = { pct: 0, bytes: 0 };
    exportPath = null;
    exportRemoteDeliveryVerified = false;
    exportExpiresAt = null;
    restorePath = '';
    restoreMnemonic = '';
    restoreCurrentRealmKey = '';
    restoreManifest = null;
    restoreRealm = null;
    restoreSchemaCompat = null;
    restoreArmed = false;
    noteRecoveryOnly = false;
    restoreBusyText = COPY.restore_preview_busy;
    cancelUpload();
    restoreUploadProgress = { sent: 0, total: 0 };
    restoreUploadLabel = '';
    passportJson = null;
    passportSummary = null; passportGeneration++;
  };

  // ── Export ─────────────────────────────────────────────────────
  const exportErrorActionAttr = (): string =>
    exportJobId !== null && currentResumeExportStart() !== null
      ? ARCHIVE_BACKUP_RECHECK_BTN_ATTR
      : ARCHIVE_BACKUP_CANCEL_BTN_ATTR;

  const runPollCycle = async (): Promise<void> => {
    if (disposed || exportJobId === null || view !== 'export-running') return;
    let status: ArchiveJobStatus;
    try {
      status = await opts.runStatus({ job_id: exportJobId });
    } catch (err) {
      if (disposed || view !== 'export-running') return;
      // A 404 (`archive_job_unknown`) means the export expired / was GC'd off
      // disk — it's gone, not failed. Surface it softly (neutral, not red).
      if (isJobUnknownError(err)) {
        resultLine = COPY.export_expired;
        resultTone = 'neutral';
        notifyExportSettled();
      } else {
        resultLine = `${COPY.export_failed} ${messageOf(err)}`;
        resultTone = 'bad';
      }
      const returnFromProgress = controlHasFocus(ARCHIVE_BACKUP_PROGRESS_ATTR);
      setView(
        'export-error',
        returnFromProgress ? exportErrorActionAttr() : undefined,
      );
      return;
    }
    if (disposed || view !== 'export-running') return;
    exportProgress = {
      pct: clampPct(status.progress_pct),
      bytes: Math.max(0, status.bytes_written),
    };
    if (status.state === 'done') {
      exportPath = status.path ?? '';
      exportRemoteDeliveryVerified = status.remote_backup_id !== undefined;
      exportExpiresAt =
        typeof status.expires_at === 'number' && Number.isFinite(new Date(status.expires_at).getTime()) ? status.expires_at : null;
      notifyExportSettled();
      const returnFromProgress = controlHasFocus(ARCHIVE_BACKUP_PROGRESS_ATTR);
      setView(
        'export-done',
        returnFromProgress
          ? opts.archiveDownload && exportPath
            ? ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR
            : ARCHIVE_BACKUP_CANCEL_BTN_ATTR
          : undefined,
      );
      return;
    }
    if (status.state === 'error') {
      resultLine = status.error
        ? `${COPY.export_failed} ${status.error}`
        : COPY.export_failed;
      resultTone = 'bad';
      notifyExportSettled();
      const returnFromProgress = controlHasFocus(ARCHIVE_BACKUP_PROGRESS_ATTR);
      setView(
        'export-error',
        returnFromProgress ? exportErrorActionAttr() : undefined,
      );
      return;
    }
    // running — re-render the bar + schedule the next cycle.
    const returnToProgress = controlHasFocus(ARCHIVE_BACKUP_PROGRESS_ATTR);
    render();
    if (returnToProgress) focusControl(ARCHIVE_BACKUP_PROGRESS_ATTR);
    cancelPoll();
    pollCancel = scheduler.schedule(() => void runPollCycle(), pollIntervalMs);
  };

  const startExport = async (): Promise<void> => {
    if (disposed || view !== 'export-entry') return;
    const returnFromRun = controlHasFocus(ARCHIVE_BACKUP_RUN_BTN_ATTR);
    const key = normalizeRecoveryKey(exportMnemonic);
    if (!isValidRecoveryKey(key)) {
      resultLine = COPY.invalid_key;
      resultTone = 'bad';
      render();
      if (returnFromRun) focusControl(ARCHIVE_BACKUP_MNEMONIC_ATTR);
      return;
    }
    let remote: import('@recued/contracts').ArchiveRemoteTarget | undefined;
    try { remote = opts.remoteTarget?.(); }
    catch (error) {
      if (error instanceof BackupFormValidationError) {
        clearResult(); wrapper.querySelector(`[${ARCHIVE_BACKUP_RESULT_ATTR}]`)?.remove(); return;
      }
      resultLine = messageOf(error); resultTone = 'bad';
      const existing = wrapper.querySelector(`[${ARCHIVE_BACKUP_RESULT_ATTR}]`);
      if (existing) { existing.textContent = resultLine; existing.setAttribute('data-tone', resultTone); }
      else { const result = makeResultLine(); if (result) wrapper.appendChild(result); }
      return;
    }
    clearResult();
    exportProgress = { pct: 0, bytes: 0 };
    setView(
      'export-running',
      returnFromRun ? ARCHIVE_BACKUP_PROGRESS_ATTR : undefined,
    );
    let jobId: string;
    try {
      const res = await opts.runExport({
        recoveryKey: key,
        include_blobs: includeBlobs,
        include_passport: includePassport,
        ...(remote === undefined ? {} : { remote }),
      });
      jobId = res.job_id;
    } catch (err) {
      // The key has done its job — don't keep it in memory.
      exportMnemonic = '';
      if (disposed) return;
      notifyExportSettled();
      resultLine = isWrongKeyError(err)
        ? COPY.key_mismatch
        : `${COPY.export_failed} ${messageOf(err)}`;
      resultTone = 'bad';
      const returnFromProgress = controlHasFocus(ARCHIVE_BACKUP_PROGRESS_ATTR);
      setView(
        'export-error',
        returnFromProgress ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
      );
      return;
    }
    // Export is running server-side; the key is no longer needed.
    exportMnemonic = '';
    if (disposed) return;
    exportJobId = jobId;
    await runPollCycle();
  };

  // ── Restore ────────────────────────────────────────────────────
  const readBackupEntry = (focusOnError: boolean): { path: string; recoveryKey: string } | undefined => {
    const path = restorePath.trim();
    const key = normalizeRecoveryKey(restoreMnemonic);
    if (path === '') {
      resultLine = COPY.missing_path;
      resultTone = 'bad';
      render();
      if (focusOnError) focusControl(ARCHIVE_RESTORE_PATH_ATTR);
      return;
    }
    if (!isValidRecoveryKey(key)) {
      resultLine = COPY.invalid_key;
      resultTone = 'bad';
      render();
      if (focusOnError) focusControl(ARCHIVE_RESTORE_MNEMONIC_ATTR);
      return;
    }
    return { path, recoveryKey: key };
  };

  const startPreview = async (): Promise<void> => {
    if (disposed || view !== 'restore-entry') return;
    const returnFromPreview = controlHasFocus(ARCHIVE_RESTORE_PREVIEW_BTN_ATTR);
    const entry = readBackupEntry(returnFromPreview);
    if (!entry) return;
    clearResult();
    restoreBusyText = COPY.restore_preview_busy;
    setView(
      'restore-busy',
      returnFromPreview ? ARCHIVE_BACKUP_BUSY_ATTR : undefined,
    );
    try {
      const res = await opts.runImport({ ...entry, dry_run: true });
      if (disposed) return;
      restoreManifest = res.manifest;
      restoreRealm = res.realm;
      restoreSchemaCompat = res.schema_compat ?? null;
      restoreCurrentRealmKey = '';
      restoreArmed = false;
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView(
        'restore-preview',
        returnFromBusy
          ? restoreSchemaCompat?.status === 'archive_too_new'
            ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR
            : ARCHIVE_RESTORE_ARM_ATTR
          : undefined,
      );
    } catch (err) {
      if (disposed) return;
      // dry_run failures are recoverable — return to entry with an inline
      // hint so the user can fix the key / path and retry. The key is wiped
      // (a wrong key must be re-typed).
      restoreMnemonic = '';
      const wrongKey = isWrongKeyError(err);
      const keyFailure = wrongKey || errorCodeOf(err) === 'bad_request';
      if (wrongKey) resultLine = COPY.key_mismatch;
      else if (keyFailure) resultLine = COPY.invalid_key;
      else resultLine = `${COPY.preview_failed} ${messageOf(err)}`;
      resultTone = 'bad';
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView(
        'restore-entry',
        returnFromBusy
          ? keyFailure
            ? ARCHIVE_RESTORE_MNEMONIC_ATTR
            : ARCHIVE_RESTORE_PATH_ATTR
          : undefined,
      );
    }
  };

  const openNoteRecovery = async (): Promise<void> => {
    const ports = opts.noteRecovery;
    if (disposed || view !== 'restore-entry' || !ports) return;
    const entry = readBackupEntry(controlHasFocus(ARCHIVE_NOTE_RECOVERY_OPEN_ATTR));
    if (!entry) return;
    noteRecoveryOnly = true;
    restoreMnemonic = '';
    clearResult();
    restoreBusyText = 'Opening the backup for item recovery…';
    setView('restore-busy', ARCHIVE_BACKUP_BUSY_ATTR);
    try {
      const session = await ports.open({ ...entry, ...(ports.files ? { include_files: true as const } : {}) });
      if (disposed) {
        await ports.close({ session_id: session.session_id }).catch(() => { /* the server expires the preview */ });
        return;
      }
      noteRecoveryPanel = createArchiveNoteRecoveryPanel({
        document: doc, ports, session,
        onBack: () => setView('restore-entry', ARCHIVE_RESTORE_MNEMONIC_ATTR),
        onDone: () => {
          resetFlowState();
          setView('menu', ARCHIVE_NOTE_RECOVERY_START_ATTR);
        },
      });
      const focused = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView('restore-notes');
      if (focused) noteRecoveryPanel.focus();
    } catch (error) {
      if (disposed) return;
      resultLine = messageOf(error);
      resultTone = 'bad';
      setView('restore-entry', controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR) ? ARCHIVE_RESTORE_MNEMONIC_ATTR : undefined);
    }
  };

  /** A `cross`-realm archive belongs to a different identity — the destructive
   *  swap must additionally prove ownership of THIS server's realm. */
  const isCrossRealm = (): boolean => restoreRealm === 'cross';

  const setRestoreArmed = (next: boolean): void => {
    const returnToArm = controlHasFocus(ARCHIVE_RESTORE_ARM_ATTR);
    restoreArmed = next;
    render();
    if (returnToArm) focusControl(ARCHIVE_RESTORE_ARM_ATTR);
  };

  const commitRestore = async (): Promise<void> => {
    if (disposed || view !== 'restore-preview' || !restoreArmed) return;
    const returnFromCommit = controlHasFocus(ARCHIVE_RESTORE_COMMIT_BTN_ATTR);
    const path = restorePath.trim();
    const key = normalizeRecoveryKey(restoreMnemonic);
    const cross = isCrossRealm();
    const realmKey = cross ? normalizeRecoveryKey(restoreCurrentRealmKey) : '';
    // Q2: a cross-realm swap needs a valid current-realm key. Validated inline
    // (NOT via a live re-render of the textarea, which would blur it while the
    // user types) — surface a hint + stay on the preview if it's missing/bad.
    if (cross && !isValidRecoveryKey(realmKey)) {
      resultLine = COPY.invalid_realm_key;
      resultTone = 'bad';
      render();
      if (returnFromCommit) focusControl(ARCHIVE_RESTORE_REALM_KEY_ATTR);
      return;
    }
    clearResult();
    restoreBusyText = COPY.restore_commit_busy;
    setView(
      'restore-busy',
      returnFromCommit ? ARCHIVE_BACKUP_BUSY_ATTR : undefined,
    );
    try {
      const result = await opts.runImport({
        path,
        recoveryKey: key,
        dry_run: false,
        // Q2: only a cross-realm swap needs to authorize against this server's
        // current realm; a same-realm restore sends just the one key.
        ...(cross ? { currentRealmKey: realmKey } : {}),
      });
      // M5 S2b — the committing import resolved BEFORE the drain closed the WS
      // (the server sends the response, then defers the restart). It carries a
      // `rebind`: a fresh bearer the server minted into the restored db for
      // THIS driving client, since the db swap wiped its old bearer row. Stash
      // it NOW (a local IDB write, independent of the WS) so the global
      // reconnect's next upgrade presents the new bearer + re-pairs seamlessly.
      // Best-effort: a missing rebind (server couldn't resolve a driving
      // identity) OR a failed stash degrades to the pre-S2b re-pair — never
      // block the committed view on it, and never let it reach the outer catch
      // (which would misread it as the restart transport-drop).
      if (result.rebind !== undefined && opts.stashRebind !== undefined) {
        try {
          await opts.stashRebind(result.rebind);
        } catch {
          // The stash seam is documented best-effort; swallow so a stash
          // throw can't masquerade as the commit's transport-drop below.
        }
      }
      restoreMnemonic = '';
      restoreCurrentRealmKey = '';
      if (disposed) return;
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView(
        'restore-committed',
        returnFromBusy ? ARCHIVE_RESTORE_COMMITTED_ATTR : undefined,
      );
    } catch (err) {
      restoreMnemonic = '';
      restoreCurrentRealmKey = '';
      if (disposed) return;
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      if (isRestoreOutcomeUnknown(err)) {
        resultLine = COPY.restore_uncertain;
        resultTone = 'neutral';
        setView(
          'restore-error',
          returnFromBusy ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
        );
        return;
      }
      // Q2 pre-commit rejection: the current-realm key was absent/wrong, so the
      // server refused to swap a foreign archive. The old db is fully intact.
      if (isRealmMismatchError(err)) {
        resultLine = COPY.realm_mismatch;
        resultTone = 'bad';
        setView(
          'restore-error',
          returnFromBusy ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
        );
        return;
      }
      // M5 S3.0 backstop: the server refused a newer-schema archive (the preview
      // normally blocks this first). The old db is intact — surface the upgrade
      // message rather than a generic failure.
      if (isSchemaTooNewError(err)) {
        resultLine = COPY.schema_too_new;
        resultTone = 'bad';
        setView(
          'restore-error',
          returnFromBusy ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
        );
        return;
      }
      // A genuine pre-commit rejection (wrong archive key / bad path) — the old
      // db is intact. Surface it.
      resultLine = isWrongKeyError(err)
        ? COPY.key_mismatch
        : `${COPY.restore_failed} ${messageOf(err)}`;
      resultTone = 'bad';
      setView(
        'restore-error',
        returnFromBusy ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
      );
    }
  };

  // ── Passport-only export (support / audit JSON) ────────────────
  const startPassportExport = async (): Promise<void> => {
    if (disposed || opts.runPassportExport === undefined) return;
    // Only reachable from the menu — guard against double-fire mid-flight.
    if (view === 'passport-exporting') return;
    const returnFromStart = controlHasFocus(ARCHIVE_PASSPORT_START_BTN_ATTR);
    clearResult();
    passportJson = null;
    passportSummary = null; const ownGeneration = ++passportGeneration;
    setView(
      'passport-exporting',
      returnFromStart ? ARCHIVE_BACKUP_BUSY_ATTR : undefined,
    );
    try {
      const res = await opts.runPassportExport({ profile: 'support_redacted' });
      if (disposed || passportGeneration !== ownGeneration) return;
      const json = JSON.stringify(res.passport, null, 2), snapshot: unknown = JSON.parse(json);
      if (!snapshot || typeof snapshot !== 'object' || !('profile' in snapshot) || snapshot.profile !== 'support_redacted') throw new Error('The server did not return a support Passport. Export again before sharing.');
      passportJson = json;
      passportSummary = buildPassportRecoverySummary(snapshot);
      resultLine = COPY.passport_done;
      resultTone = 'ok';
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView(
        'passport-done',
        returnFromBusy ? ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR : undefined,
      );
    } catch (err) {
      if (disposed || passportGeneration !== ownGeneration) return;
      resultLine = `${COPY.passport_failed} ${messageOf(err)}`;
      resultTone = 'bad';
      const returnFromBusy = controlHasFocus(ARCHIVE_BACKUP_BUSY_ATTR);
      setView(
        'passport-error',
        returnFromBusy ? ARCHIVE_BACKUP_CANCEL_BTN_ATTR : undefined,
      );
    }
  };

  const triggerPassportDownload = (): void => {
    if (disposed || passportJson === null) return;
    passportDownload('recued-passport-support_redacted.json', passportJson);
  };

  // ── Render ─────────────────────────────────────────────────────
  const clearChildren = (): void => {
    cancelExportExpiry(); paintExportDone = undefined;
    while (flowHost.firstChild) flowHost.removeChild(flowHost.firstChild);
  };

  const makeButton = (
    label: string,
    attr: string,
    variant: 'primary' | 'secondary' | 'danger',
    onClick: () => void,
    enabled = true,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.setAttribute(attr, '');
    btn.type = 'button';
    btn.textContent = label;
    btn.className = `rx-btn rx-btn-${variant} rx-btn-sm`;
    if (!enabled) {
      btn.setAttribute('disabled', '');
      (btn as { disabled?: boolean }).disabled = true;
    }
    btn.addEventListener('click', onClick);
    return btn;
  };

  /** A `<label><input type=checkbox> … </label>` toggle row. */
  const makeToggle = (
    attr: string,
    checked: boolean,
    label: string,
    onChange: (next: boolean) => void,
  ): HTMLLabelElement => {
    const toggle = doc.createElement('label');
    toggle.className = 'archive-backup-toggle';
    const box = doc.createElement('input');
    box.setAttribute(attr, '');
    box.type = 'checkbox';
    (box as { checked?: boolean }).checked = checked;
    if (checked) box.setAttribute('checked', '');
    box.addEventListener('change', () => {
      onChange(!!(box as { checked?: boolean }).checked);
    });
    toggle.appendChild(box);
    const span = doc.createElement('span');
    span.textContent = label;
    toggle.appendChild(span);
    return toggle;
  };

  const makeBody = (text: string): HTMLParagraphElement => {
    const p = doc.createElement('p');
    p.className = 'archive-backup-body';
    p.textContent = text;
    return p;
  };

  const makeMnemonicField = (
    attr: string,
    value: string,
    onInput: (v: string) => void,
  ): HTMLTextAreaElement => {
    const textarea = doc.createElement('textarea');
    textarea.setAttribute(attr, '');
    textarea.setAttribute('autocomplete', 'off');
    textarea.setAttribute('spellcheck', 'false');
    textarea.setAttribute('rows', '3');
    textarea.setAttribute(SECRET_STATE_ATTR, secretState(false));
    textarea.placeholder = COPY.mnemonic_placeholder;
    textarea.value = value;
    textarea.addEventListener('input', () => {
      onInput(textarea.value ?? '');
      if (resultLine !== null) {
        clearResult();
        const stale = wrapper.querySelector?.(`[${ARCHIVE_BACKUP_RESULT_ATTR}]`);
        stale?.parentNode?.removeChild(stale);
      }
    });
    return textarea;
  };

  /** A recovery-key box under its label, and its Show button outside the label (inside, the
   *  button's words would join the box's accessible name). */
  const makeMnemonicEntry = (
    labelText: string,
    attr: string,
    value: string,
    onInput: (v: string) => void,
  ): HTMLDivElement => {
    const textarea = makeMnemonicField(attr, value, onInput);
    const entry = doc.createElement('div');
    entry.className = 'archive-backup-secret-field';
    entry.appendChild(makeField(labelText, textarea));
    const toggle = makeButton(secretToggleLabel(false, 'the key'), ARCHIVE_BACKUP_KEY_SHOW_ATTR, 'secondary', () => {
      const shown = textarea.getAttribute(SECRET_STATE_ATTR) !== 'shown';
      textarea.setAttribute(SECRET_STATE_ATTR, secretState(shown));
      toggle.textContent = secretToggleLabel(shown, 'the key');
    });
    toggle.setAttribute(ARCHIVE_BACKUP_KEY_SHOW_ATTR, attr);
    entry.appendChild(toggle);
    return entry;
  };

  /** A visible label wrapping its control so the field keeps a stable
   * accessible name instead of falling back to placeholder or browser copy. */
  const makeField = (
    labelText: string,
    control: HTMLElement,
  ): HTMLLabelElement => {
    const field = doc.createElement('label');
    field.className = 'archive-backup-field';
    const label = doc.createElement('span');
    label.className = 'archive-backup-field-label';
    label.textContent = labelText;
    field.appendChild(label);
    field.appendChild(control);
    return field;
  };

  const makeResultLine = (): HTMLParagraphElement | null => {
    if (resultLine === null) return null;
    const p = doc.createElement('p');
    p.setAttribute(ARCHIVE_BACKUP_RESULT_ATTR, '');
    p.setAttribute('data-tone', resultTone);
    p.setAttribute('role', 'status');
    p.className = 'archive-backup-result';
    p.textContent = resultLine;
    return p;
  };

  const renderMenu = (block: HTMLElement): void => {
    block.appendChild(makeBody(COPY.menu_body));
    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    if (exportJobId !== null && currentResumeExportStart() !== null) {
      block.appendChild(makeBody(COPY.export_resume_body));
      actions.appendChild(
        makeButton(
          COPY.export_resume_cta,
          ARCHIVE_BACKUP_RECHECK_BTN_ATTR,
          'primary',
          () => {
            const returnFromRecheck = controlHasFocus(
              ARCHIVE_BACKUP_RECHECK_BTN_ATTR,
            );
            clearResult();
            setView(
              'export-running',
              returnFromRecheck ? ARCHIVE_BACKUP_PROGRESS_ATTR : undefined,
            );
            void runPollCycle();
          },
        ),
      );
      block.appendChild(actions);
      return;
    }
    actions.appendChild(
      makeButton(
        COPY.backup_cta,
        ARCHIVE_BACKUP_START_BTN_ATTR,
        'primary',
        () => {
          resetFlowState();
          setView('export-entry', ARCHIVE_BACKUP_MNEMONIC_ATTR);
          if (opts.manualStorage) flowHost.scrollIntoView?.({ block: 'center' });
        },
      ),
    );
    actions.appendChild(
      makeButton(
        COPY.restore_cta,
        ARCHIVE_RESTORE_START_BTN_ATTR,
        'secondary',
        () => {
          resetFlowState();
          setView(
            'restore-entry',
            opts.archiveUpload
              ? ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR
              : ARCHIVE_RESTORE_PATH_ATTR,
          );
        },
      ),
    );
    if (opts.noteRecovery) actions.appendChild(makeButton(
      'Recover one item', ARCHIVE_NOTE_RECOVERY_START_ATTR, 'secondary', () => {
        resetFlowState();
        noteRecoveryOnly = true;
        setView('restore-entry', opts.archiveUpload ? ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR : ARCHIVE_RESTORE_PATH_ATTR);
      },
    ));
    block.appendChild(actions);

    if (opts.manualStorage) block.appendChild(opts.manualStorage);

    // Separate lightweight action — a standalone identity-passport export for
    // support / audit. The migration use is covered by the in-archive embed, so
    // this drives only the no-confirm `support_redacted` profile. Gated on the
    // caller so the archive flows still work when it isn't wired.
    if (opts.runPassportExport !== undefined) {
      const identity = createBackupDisclosure(doc, 'identity', 'Identity and support export');
      identity.body.appendChild(makeBody(COPY.passport_sharing));
      const passportActions = doc.createElement('div');
      passportActions.className = 'archive-backup-actions';
      passportActions.appendChild(
        makeButton(
          COPY.passport_only_cta,
          ARCHIVE_PASSPORT_START_BTN_ATTR,
          'secondary',
          () => {
            void startPassportExport();
          },
        ),
      );
      identity.body.appendChild(passportActions);
      block.appendChild(identity.element);
    }
  };

  const renderExportEntry = (block: HTMLElement): void => {
    block.appendChild(makeBody(COPY.export_body));
    block.appendChild(makeMnemonicEntry(
      COPY.export_key_label,
      ARCHIVE_BACKUP_MNEMONIC_ATTR,
      exportMnemonic,
      (v) => {
        exportMnemonic = v;
      },
    ));

    if (opts.manualStorage) block.appendChild(opts.manualStorage);
    block.appendChild(
      makeToggle(
        ARCHIVE_BACKUP_BLOBS_ATTR,
        includeBlobs,
        COPY.include_blobs_label,
        (next) => {
          includeBlobs = next;
        },
      ),
    );
    block.appendChild(
      makeToggle(
        ARCHIVE_BACKUP_PASSPORT_ATTR,
        includePassport,
        COPY.include_passport_label,
        (next) => {
          includePassport = next;
        },
      ),
    );

    const result = makeResultLine();
    if (result) block.appendChild(result);

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    actions.appendChild(
      makeButton(COPY.run_backup_cta, ARCHIVE_BACKUP_RUN_BTN_ATTR, 'primary', () => {
        void startExport();
      }),
    );
    actions.appendChild(
      makeButton(COPY.cancel_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        resetFlowState();
        setView('menu', ARCHIVE_BACKUP_START_BTN_ATTR);
      }),
    );
    block.appendChild(actions);
  };

  const renderExportRunning = (block: HTMLElement): void => {
    const status = doc.createElement('p');
    status.className = 'archive-backup-body';
    status.setAttribute('role', 'status');
    status.textContent = `${COPY.export_running} ${exportProgress.pct}% · ${formatBytes(
      exportProgress.bytes,
    )} written`;
    block.appendChild(status);

    const bar = doc.createElement('div');
    bar.setAttribute(ARCHIVE_BACKUP_PROGRESS_ATTR, '');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('data-pct', String(exportProgress.pct));
    bar.setAttribute('aria-valuenow', String(exportProgress.pct));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', COPY.export_running);
    bar.setAttribute('tabindex', '-1');
    bar.className = 'archive-backup-progress';
    const fill = doc.createElement('div');
    fill.className = 'archive-backup-progress-fill';
    fill.setAttribute('style', `width:${exportProgress.pct}%`);
    bar.appendChild(fill);
    block.appendChild(bar);
  };

  const renderExportDone = (block: HTMLElement): void => {
    const done = doc.createElement('p');
    done.setAttribute(ARCHIVE_BACKUP_PATH_OUT_ATTR, '');
    done.setAttribute('role', 'status');
    done.className = 'archive-backup-result';
    block.appendChild(done);

    // The archive also stays on the server — surface the full path so an
    // operator can locate / fetch it there; the Download button below is the
    // no-SSH path for everyone else (M4).
    if (exportPath) {
      const pathLine = doc.createElement('p');
      pathLine.className = 'archive-backup-body';
      pathLine.textContent = exportPath;
      block.appendChild(pathLine);
    }

    // Browser-download result / failure note.
    if (downloadNote) {
      const note = doc.createElement('p');
      note.className = 'archive-backup-result';
      note.setAttribute('data-tone', downloadNote.tone);
      note.setAttribute('role', 'status');
      note.textContent = downloadNote.text;
      block.appendChild(note);
    }

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    // Download to this device — only when the host wired the seam + a file
    // exists. Keep the RPC owner focusable while the explicit re-entrancy guard
    // blocks duplicate activation.
    const download = opts.archiveDownload && exportPath
      ? makeButton(
        COPY.download_cta,
        ARCHIVE_BACKUP_DOWNLOAD_BTN_ATTR,
        'primary',
        () => startDownload(),
      ) : undefined;
    const progress = download ? doc.createElement('div') : undefined;
    const progressText = doc.createElement('p');
    progressText.className = 'archive-backup-body';
    const bar = doc.createElement('div');
    bar.className = 'archive-backup-progress';
    const fill = doc.createElement('div');
    fill.className = 'archive-backup-progress-fill';
    bar.appendChild(fill);
    if (progress) {
      progress.setAttribute(ARCHIVE_BACKUP_DOWNLOAD_PROGRESS_ATTR, '');
      progress.setAttribute('role', 'progressbar');
      progress.setAttribute('aria-label', 'Backup download');
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute('aria-valuemax', '100');
      progress.appendChild(progressText);
      progress.appendChild(bar);
      block.appendChild(progress);
    }
    if (download) actions.appendChild(download);
    const another = makeButton(COPY.another_backup_cta, ARCHIVE_BACKUP_ANOTHER_BTN_ATTR, 'primary', () => {
      if (disposed || view !== 'export-done' || downloading || !exportDownloadExpired()) return;
      resetFlowState(); setView('export-entry', ARCHIVE_BACKUP_MNEMONIC_ATTR);
    });
    actions.appendChild(another);
    actions.appendChild(
      makeButton(COPY.back_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        const returnFromBack = controlHasFocus(ARCHIVE_BACKUP_CANCEL_BTN_ATTR);
        resetFlowState();
        setView(
          'menu',
          returnFromBack ? ARCHIVE_BACKUP_START_BTN_ATTR : undefined,
        );
      }),
    );
    block.appendChild(actions);
    // Paint expiry and received bytes in place, preserving focus and nodes.
    // Avoid rewriting unchanged live-region text on every incoming chunk.
    paintExportDone = () => {
      const expired = exportDownloadExpired(), parts = [exportPath ? basename(exportPath) : ''];
      if (exportExpiresAt !== null) parts.push(`${expired ? 'expired at' : COPY.export_done_download_by} ${formatClientDateTime(exportExpiresAt)}`);
      parts.push(formatBytes(exportProgress.bytes));
      done.setAttribute('data-tone', expired ? 'neutral' : 'ok');
      const headline = exportRemoteDeliveryVerified && !exportPath ? COPY.export_remote_done_without_download
        : `${expired ? COPY.export_download_expired : COPY.export_done_prefix} ${parts.join(' · ')}${expired && downloading ? ` ${COPY.export_download_continuing}` : ''}`;
      if (done.textContent !== headline) done.textContent = headline;
      if (download) {
        const label = downloading ? downloadReceived === null ? COPY.download_connecting : COPY.download_pending : expired ? COPY.download_expired : COPY.download_cta;
        if (download.textContent !== label) download.textContent = label;
        download.setAttribute('aria-disabled', String(downloading || expired));
        download.setAttribute('aria-busy', String(downloading));
      }
      if (progress) {
        if (downloading) progress.removeAttribute('hidden'); else progress.setAttribute('hidden', '');
        // The export size is a hint, not a completion signal. If it is unknown
        // or contradicted by incoming bytes, show the received count alone.
        const total = exportProgress.bytes;
        const known = downloadReceived !== null && Number.isSafeInteger(total) && total > 0 && downloadReceived <= total;
        const pct = known ? Math.floor(downloadReceived! / total * 100) : undefined;
        const text = downloadReceived === null ? COPY.download_connecting
          : known ? `${formatBytes(downloadReceived)} of ${formatBytes(total)} received · ${pct}%${downloadReceived === total ? ` · ${COPY.download_confirming}` : ''}`
          : `${formatBytes(downloadReceived)} received`;
        progressText.textContent = text;
        progress.setAttribute('aria-valuetext', text);
        if (pct === undefined) { progress.removeAttribute('aria-valuenow'); bar.setAttribute('hidden', ''); }
        else { progress.setAttribute('aria-valuenow', String(pct)); bar.removeAttribute('hidden'); }
        fill.setAttribute('style', `width:${pct ?? 0}%`);
      }
      if (expired) another.removeAttribute('hidden'); else another.setAttribute('hidden', '');
      another.setAttribute('aria-disabled', String(downloading));
    };
    paintExportDone(); scheduleExportExpiry();
  };

  const renderRestoreEntry = (block: HTMLElement): void => {
    block.appendChild(makeBody(noteRecoveryOnly
      ? 'Choose a backup and enter its recovery key to find a saved item.'
      : opts.noteRecovery ? 'Choose a backup and enter its recovery key.' : COPY.restore_body));

    // M4b.2 — the no-SSH path: upload a backup file from this device. Only when
    // the host wired the upload seam; otherwise restore stays server-path-only.
    if (opts.archiveUpload) {
      const fileInput = doc.createElement('input');
      fileInput.setAttribute(ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR, '');
      fileInput.type = 'file';
      fileInput.setAttribute('accept', '.recued.archive,.archive');
      fileInput.addEventListener('change', () => {
        const picked = (fileInput as unknown as { files?: ArrayLike<ArchiveUploadFile> | null })
          .files;
        const file = picked && picked.length > 0 ? picked[0] : null;
        if (file) startUpload(file);
      });
      block.appendChild(makeField(COPY.restore_upload_label, fileInput));
    }

    const pathInput = doc.createElement('input');
    pathInput.setAttribute(ARCHIVE_RESTORE_PATH_ATTR, '');
    pathInput.type = 'text';
    pathInput.setAttribute('autocomplete', 'off');
    pathInput.setAttribute('spellcheck', 'false');
    pathInput.placeholder = COPY.restore_path_placeholder;
    pathInput.value = restorePath;
    pathInput.addEventListener('input', () => {
      restorePath = pathInput.value ?? '';
    });
    block.appendChild(makeField(COPY.restore_path_label, pathInput));

    block.appendChild(makeMnemonicEntry(
      COPY.restore_key_label,
      ARCHIVE_RESTORE_MNEMONIC_ATTR,
      restoreMnemonic,
      (v) => {
        restoreMnemonic = v;
      },
    ));

    const result = makeResultLine();
    if (result) block.appendChild(result);

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    if (!noteRecoveryOnly) actions.appendChild(
      makeButton(COPY.preview_cta, ARCHIVE_RESTORE_PREVIEW_BTN_ATTR, 'primary', () => {
        void startPreview();
      }),
    );
    if (opts.noteRecovery) actions.appendChild(makeButton(
      noteRecoveryOnly ? 'Find items' : 'Recover one item',
      ARCHIVE_NOTE_RECOVERY_OPEN_ATTR,
      noteRecoveryOnly ? 'primary' : 'secondary',
      () => { void openNoteRecovery(); },
    ));
    actions.appendChild(
      makeButton(COPY.cancel_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        const previous = noteRecoveryOnly ? ARCHIVE_NOTE_RECOVERY_START_ATTR : ARCHIVE_RESTORE_START_BTN_ATTR;
        resetFlowState();
        setView('menu', previous);
      }),
    );
    block.appendChild(actions);
  };

  const renderRestoreUploading = (block: HTMLElement): void => {
    const pct = clampPct(
      restoreUploadProgress.total > 0
        ? (restoreUploadProgress.sent / restoreUploadProgress.total) * 100
        : 0,
    );
    const status = doc.createElement('p');
    status.className = 'archive-backup-body';
    status.setAttribute('role', 'status');
    status.textContent = `${COPY.restore_uploading} ${pct}% · ${formatBytes(
      restoreUploadProgress.sent,
    )} sent`;
    block.appendChild(status);

    const bar = doc.createElement('div');
    bar.setAttribute(ARCHIVE_RESTORE_UPLOAD_PROGRESS_ATTR, '');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('data-pct', String(pct));
    bar.setAttribute('aria-valuenow', String(pct));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', COPY.restore_uploading);
    bar.setAttribute('tabindex', '-1');
    bar.className = 'archive-backup-progress';
    const fill = doc.createElement('div');
    fill.className = 'archive-backup-progress-fill';
    fill.setAttribute('style', `width:${pct}%`);
    bar.appendChild(fill);
    block.appendChild(bar);

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    actions.appendChild(
      makeButton(COPY.cancel_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        // Abort the upload + drop back to entry (key + path preserved).
        const returnFromCancel = controlHasFocus(ARCHIVE_BACKUP_CANCEL_BTN_ATTR);
        cancelUpload();
        setView(
          'restore-entry',
          returnFromCancel ? ARCHIVE_RESTORE_UPLOAD_INPUT_ATTR : undefined,
        );
      }),
    );
    block.appendChild(actions);
  };

  const renderRestorePreview = (block: HTMLElement): void => {
    const manifest = restoreManifest;
    const cross = isCrossRealm();
    const summary = doc.createElement('div');
    summary.setAttribute(ARCHIVE_RESTORE_MANIFEST_ATTR, '');
    summary.className = 'archive-backup-manifest';
    if (manifest) {
      const records = doc.createElement('div');
      // ⚠ "at least" when the server told us it couldn't count everything:
      // `record_count` is then a floor, and this line is read at the moment
      // someone decides to restore. Absent field ⇒ the server does not report
      // it, so the wording stays as it was rather than claiming completeness
      // it cannot know.
      const uncounted = manifest.uncounted_tables ?? [];
      const exportedAt = formatClientDateTime(manifest.exported_at, {
        invalidText: manifest.exported_at,
      });
      records.textContent = uncounted.length > 0
        ? `at least ${counted(manifest.record_count, 'record')} from ${exportedAt}`
        : `${counted(manifest.record_count, 'record')} from ${exportedAt}`;
      summary.appendChild(records);
      if (uncounted.length > 0) {
        const note = doc.createElement('div');
        note.setAttribute(ARCHIVE_RESTORE_UNCOUNTED_ATTR, '');
        note.className = 'archive-backup-manifest-warning';
        note.textContent =
          `${uncounted.length} table${uncounted.length === 1 ? '' : 's'} could not be counted `
          + `(${uncounted.join(', ')}), so the total above is a minimum. The restore itself is `
          + 'unaffected — this is the preview’s count, not the archive’s contents.';
        summary.appendChild(note);
      }
      const files = doc.createElement('div');
      files.textContent = `Includes files: ${manifest.includes_blobs ? 'yes' : 'no'}`;
      summary.appendChild(files);
      const passport = doc.createElement('div');
      passport.textContent = `Includes identity passport: ${manifest.includes_passport ? 'yes' : 'no'}`;
      summary.appendChild(passport);
      const fmt = doc.createElement('div');
      fmt.textContent = `Archive format v${manifest.format_version}`;
      summary.appendChild(fmt);
    }
    block.appendChild(summary);

    // M5 S3.0 — the backup's db schema is newer than this server understands.
    // There's no downgrade path, so BLOCK the restore: show an upgrade message +
    // a Cancel-only action (no arm, no commit). The server independently refuses
    // a non-forced commit, but we stop the user before the destructive confirm.
    if (restoreSchemaCompat?.status === 'archive_too_new') {
      const swarn = doc.createElement('p');
      swarn.className = 'archive-backup-result';
      swarn.setAttribute('data-tone', 'bad');
      swarn.setAttribute('role', 'status');
      swarn.setAttribute(ARCHIVE_RESTORE_SCHEMA_WARN_ATTR, '');
      swarn.textContent =
        `${COPY.schema_too_new} (this server: schema v${restoreSchemaCompat.server_schema_version})`;
      block.appendChild(swarn);

      const actions = doc.createElement('div');
      actions.className = 'archive-backup-actions';
      actions.appendChild(
        makeButton(COPY.cancel_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
          resetFlowState();
          setView('menu');
        }),
      );
      block.appendChild(actions);
      return;
    }

    // Q2 cross-realm: this archive belongs to a DIFFERENT identity than this
    // server. Warn that the restore re-identifies the server (re-pair other
    // devices) + take THIS server's current recovery key to authorize it.
    if (cross) {
      const xwarn = doc.createElement('p');
      xwarn.className = 'archive-backup-result';
      xwarn.setAttribute('data-tone', 'bad');
      xwarn.setAttribute('role', 'status');
      xwarn.textContent = COPY.cross_realm_warning;
      block.appendChild(xwarn);

      block.appendChild(makeMnemonicEntry(
        COPY.realm_key_label,
        ARCHIVE_RESTORE_REALM_KEY_ATTR,
        restoreCurrentRealmKey,
        (v) => {
          restoreCurrentRealmKey = v;
        },
      ));
    }

    const warn = doc.createElement('p');
    warn.className = 'archive-backup-result';
    warn.setAttribute('data-tone', 'bad');
    warn.textContent = cross ? COPY.restore_arm_label_cross : COPY.restore_arm_label;
    block.appendChild(warn);

    block.appendChild(
      makeToggle(
        ARCHIVE_RESTORE_ARM_ATTR,
        restoreArmed,
        cross ? COPY.restore_arm_confirm_cross : COPY.restore_arm_confirm,
        (next) => {
          setRestoreArmed(next);
        },
      ),
    );

    // Inline hint (e.g. a missing/invalid current-realm key on a cross-realm
    // commit attempt) renders below the arm, above the actions.
    const result = makeResultLine();
    if (result) block.appendChild(result);

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    actions.appendChild(
      makeButton(
        COPY.commit_cta,
        ARCHIVE_RESTORE_COMMIT_BTN_ATTR,
        'danger',
        () => {
          void commitRestore();
        },
        restoreArmed,
      ),
    );
    actions.appendChild(
      makeButton(COPY.cancel_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        resetFlowState();
        setView('menu');
      }),
    );
    block.appendChild(actions);
  };

  const renderBusy = (block: HTMLElement, text: string): void => {
    const busy = doc.createElement('p');
    busy.setAttribute(ARCHIVE_BACKUP_BUSY_ATTR, '');
    busy.className = 'archive-backup-body';
    busy.setAttribute('role', 'status');
    busy.setAttribute('tabindex', '-1');
    busy.textContent = text;
    block.appendChild(busy);
  };

  const renderCommitted = (block: HTMLElement): void => {
    const msg = doc.createElement('p');
    msg.setAttribute(ARCHIVE_RESTORE_COMMITTED_ATTR, '');
    msg.className = 'archive-backup-result';
    msg.setAttribute('data-tone', 'neutral');
    msg.setAttribute('role', 'status');
    msg.setAttribute('tabindex', '-1');
    msg.textContent = COPY.restore_committed;
    block.appendChild(msg);
  };

  const renderError = (block: HTMLElement): void => {
    const result = makeResultLine();
    if (result) block.appendChild(result);
    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    if (
      view === 'export-error'
      && exportJobId !== null
      && currentResumeExportStart() !== null
    ) {
      actions.appendChild(
        makeButton(
          COPY.export_recheck_cta,
          ARCHIVE_BACKUP_RECHECK_BTN_ATTR,
          'primary',
          () => {
            const returnFromRecheck = controlHasFocus(
              ARCHIVE_BACKUP_RECHECK_BTN_ATTR,
            );
            clearResult();
            setView(
              'export-running',
              returnFromRecheck ? ARCHIVE_BACKUP_PROGRESS_ATTR : undefined,
            );
            void runPollCycle();
          },
        ),
      );
    }
    actions.appendChild(
      makeButton(COPY.back_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        const returnFromBack = controlHasFocus(ARCHIVE_BACKUP_CANCEL_BTN_ATTR);
        const exportStillActive = view === 'export-error'
          && exportJobId !== null
          && currentResumeExportStart() !== null;
        const returnTarget = view === 'passport-error'
          ? ARCHIVE_PASSPORT_START_BTN_ATTR
          : view === 'restore-error'
            ? ARCHIVE_RESTORE_START_BTN_ATTR
            : exportStillActive
              ? ARCHIVE_BACKUP_RECHECK_BTN_ATTR
              : ARCHIVE_BACKUP_START_BTN_ATTR;
        if (exportStillActive) clearResult();
        else resetFlowState();
        setView('menu', returnFromBack ? returnTarget : undefined);
      }),
    );
    block.appendChild(actions);
  };

  const renderPassportDone = (block: HTMLElement): void => {
    const result = makeResultLine();
    if (result) block.appendChild(result);
    if (passportSummary) block.appendChild(renderPassportRecoverySummary(doc, passportSummary));

    const ta = doc.createElement('textarea');
    ta.setAttribute(ARCHIVE_PASSPORT_JSON_ATTR, '');
    ta.setAttribute('readonly', '');
    ta.setAttribute('spellcheck', 'false');
    ta.value = passportJson ?? '';
    block.appendChild(makeField(COPY.passport_json_label, ta));

    const actions = doc.createElement('div');
    actions.className = 'archive-backup-actions';
    actions.appendChild(
      makeButton(
        COPY.passport_download_cta,
        ARCHIVE_PASSPORT_DOWNLOAD_BTN_ATTR,
        'primary',
        () => {
          triggerPassportDownload();
        },
      ),
    );
    actions.appendChild(
      makeButton(COPY.back_cta, ARCHIVE_BACKUP_CANCEL_BTN_ATTR, 'secondary', () => {
        const returnFromBack = controlHasFocus(ARCHIVE_BACKUP_CANCEL_BTN_ATTR);
        resetFlowState();
        setView(
          'menu',
          returnFromBack ? ARCHIVE_PASSPORT_START_BTN_ATTR : undefined,
        );
      }),
    );
    block.appendChild(actions);
  };

  const render = (): void => {
    if (disposed) return;
    clearChildren();

    const block = doc.createElement('div');
    block.className = 'archive-backup-block';

    switch (view) {
      case 'menu':
        renderMenu(block);
        break;
      case 'export-entry':
        renderExportEntry(block);
        break;
      case 'export-running':
        renderExportRunning(block);
        break;
      case 'export-done':
        renderExportDone(block);
        break;
      case 'export-error':
        renderError(block);
        break;
      case 'restore-entry':
        renderRestoreEntry(block);
        break;
      case 'restore-uploading':
        renderRestoreUploading(block);
        break;
      case 'restore-busy':
        renderBusy(block, restoreBusyText);
        break;
      case 'restore-preview':
        renderRestorePreview(block);
        break;
      case 'restore-notes':
        if (noteRecoveryPanel) block.appendChild(noteRecoveryPanel.element);
        break;
      case 'restore-committed':
        renderCommitted(block);
        break;
      case 'restore-error':
        renderError(block);
        break;
      case 'passport-exporting':
        renderBusy(block, COPY.passport_busy);
        break;
      case 'passport-done':
        renderPassportDone(block);
        break;
      case 'passport-error':
        renderError(block);
        break;
    }

    flowHost.appendChild(block);
  };

  render();

  if (initialResumeExportStart !== null) {
    void initialResumeExportStart.then(
      ({ job_id }) => {
        if (disposed || view !== 'export-running') return;
        exportJobId = job_id;
        void runPollCycle();
      },
      (err: unknown) => {
        if (disposed || view !== 'export-running') return;
        notifyExportSettled();
        resultLine = `${COPY.export_failed} ${messageOf(err)}`;
        resultTone = 'bad';
        setView('export-error');
      },
    );
  }

  return {
    getView: () => view,
    getError: () => (resultTone === 'bad' ? resultLine : null),
    getManifest: () => restoreManifest,
    getProgress: () => ({ ...exportProgress }),
    getExportPath: () => exportPath,
    getExportExpiresAt: () => exportExpiresAt,
    getRestoreRealm: () => restoreRealm,
    getPassportJson: () => passportJson,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      passportGeneration++; passportJson = null; passportSummary = null;
      detachReceipt();
      cancelPoll();
      cancelDownload();
      cancelUpload();
      noteRecoveryPanel?.dispose();
      exportMnemonic = '';
      restoreMnemonic = '';
      restoreCurrentRealmKey = '';
      clearChildren();
      wrapper.remove();
    },
    clickBackup: () => {
      if (disposed || view !== 'menu') return;
      resetFlowState();
      setView('export-entry');
    },
    setExportMnemonic: (value: string) => {
      if (disposed) return;
      exportMnemonic = value;
    },
    setIncludeBlobs: (value: boolean) => {
      if (disposed) return;
      includeBlobs = value;
    },
    setIncludePassport: (value: boolean) => {
      if (disposed) return;
      includePassport = value;
    },
    clickStartBackup: async () => {
      await startExport();
    },
    tickPoll: async () => {
      await runPollCycle();
    },
    clickRestore: () => {
      if (disposed || view !== 'menu') return;
      resetFlowState();
      setView('restore-entry');
    },
    setRestorePath: (value: string) => {
      if (disposed) return;
      restorePath = value;
    },
    openStagedRestore: (stagedName: string, reveal?: () => void) => {
      if (disposed || !/^recued-upload-[0-9a-f]{32}\.recued\.archive$/u.test(stagedName)
        || ['export-running', 'restore-busy', 'restore-committed', 'restore-notes', 'passport-exporting'].includes(view)
        || restoreUploadCancel !== null || downloading) return false;
      // An explicit handoff from Saved copies must not silently replace
      // an unfinished form in a different tab.
      if (reveal && (view === 'export-entry' || view === 'restore-entry' || view === 'restore-preview')) return false;
      reveal?.();
      resetFlowState(); restorePath = stagedName;
      setView('restore-entry', ARCHIVE_RESTORE_MNEMONIC_ATTR); return true;
    },
    setRestoreMnemonic: (value: string) => {
      if (disposed) return;
      restoreMnemonic = value;
    },
    setRestoreCurrentRealmKey: (value: string) => {
      if (disposed) return;
      restoreCurrentRealmKey = value;
    },
    chooseRestoreFile: (file: ArchiveUploadFile) => {
      if (disposed || view !== 'restore-entry') return;
      startUpload(file);
    },
    isUploading: () => restoreUploadCancel !== null,
    getUploadProgress: () => ({ ...restoreUploadProgress }),
    clickPreview: async () => {
      await startPreview();
    },
    setArmed: (value: boolean) => {
      if (disposed) return;
      if (view === 'restore-preview') setRestoreArmed(value);
      else restoreArmed = value;
    },
    clickCommit: async () => {
      await commitRestore();
    },
    clickPassportExport: async () => {
      await startPassportExport();
    },
    clickPassportDownload: () => {
      triggerPassportDownload();
    },
    clickDownload: () => {
      if (disposed || view !== 'export-done') return;
      startDownload();
    },
    isDownloading: () => downloading,
    clickCancel: () => {
      if (disposed) return;
      cancelPoll();
      resetFlowState();
      setView('menu');
    },
  };
};
