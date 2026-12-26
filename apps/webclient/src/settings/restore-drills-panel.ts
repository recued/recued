import { ARCHIVE_RESTORE_DRILL_ISSUE_TEXT, type ArchiveRemoteBackup, type ArchiveRestoreDrill } from '@recued/contracts';
import { formatClientDateTime, renderActionLabel, formatExactDateTime } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { createBackupFormValidation } from './backup-form-validation.js';
import { createBackupStatusRefresh, type BackupStatusRefreshOutcome } from './backup-status-refresh.js';

export interface RestoreDrillsPorts {
  list(): Promise<{ drills: ArchiveRestoreDrill[] }>;
  start(input: { operation_id: string; backup_operation_id: string; recoveryKey: string }): Promise<ArchiveRestoreDrill>;
  cancel(input: { operation_id: string }): Promise<ArchiveRestoreDrill>;
  cleanup(input: { operation_id: string }): Promise<ArchiveRestoreDrill>;
}
const ACTIVE = new Set(['retrieving', 'restoring', 'checking', 'cleaning']);
type FeedbackKind = 'action' | 'selection' | 'words';
const sameArchive = (first: ArchiveRemoteBackup | undefined, second: ArchiveRemoteBackup): boolean => first?.operation_id === second.operation_id
  && first.destination.destination_id === second.destination.destination_id && first.object_key === second.object_key
  && first.sha256 !== undefined && first.sha256 === second.sha256 && first.bytes !== undefined && first.bytes === second.bytes;
const STATE: Record<ArchiveRestoreDrill['state'], string> = {
  retrieving: 'Reading the remote copy', restoring: 'Restoring a temporary realm', checking: 'Checking the database and blobs',
  cleaning: 'Removing the temporary realm', succeeded: 'Recovery check passed', failed: 'Recovery check failed',
};
export const mountRestoreDrills = (options: { host: HTMLElement; document: Document; ports: RestoreDrillsPorts; pollMs?: number; now?: () => number; onAttentionChange?: (attention: boolean, target?: HTMLElement) => void }) => {
  const { host, document: doc, ports } = options;
  let disposed = false, starting = false, loading = false, running = false, queued = false, historyReady = false;
  let pendingControl = false, refreshPending = false, version = 0;
  let readFailed = false;
  let rejectedWords = false, wordEditVersion = 0;
  let feedbackKind: FeedbackKind = 'selection';
  const validation = createBackupFormValidation(doc, 'drill');
  let chosen: ArchiveRemoteBackup | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const node = doc.createElement(tag); if (text !== undefined) node.textContent = text; return node;
  };
  host.setAttribute('data-restore-drills', '');
  host.appendChild(make('style', '[data-restore-drills] li{overflow-wrap:anywhere}'));
  host.appendChild(make('h3', 'Test recovery'));
  host.appendChild(make('p', 'Open “Details and checks” on a saved verified copy and choose “Test recovery”. Recued restores it in a private temporary folder, checks the database and its blob files, then removes that folder. Your server keeps running. The test saves a receipt, not your recovery key.'));
  const selected = make('p', 'No backup selected.'); selected.setAttribute('data-drill-selected', ''); host.appendChild(selected);
  selected.setAttribute('role', 'status'); selected.setAttribute('tabindex', '-1');
  const renderSelection = (): void => {
    if (!chosen) return;
    const text = `${chosen.destination.connection_name} · ${formatClientDateTime(chosen.created_at)} · Backup ${chosen.operation_id} · SHA-256 ${chosen.sha256}`;
    if (selected.textContent !== text) selected.textContent = text;
  };
  const form = make('form'), label = make('label', 'Recovery key for the backup to test '), words = make('input');
  form.setAttribute('data-drill-form', '');
  words.type = 'password'; words.autocomplete = 'off'; words.spellcheck = false; words.setAttribute('autocapitalize', 'none');
  words.setAttribute('data-drill-words', ''); label.appendChild(words); form.appendChild(label);
  validation.field(words, form, 'words', () => rejectedWords ? 'Use all 24 words of this backup’s recovery key.'
    : words.value.trim() === '' ? 'Enter the backup’s 24-word recovery key.' : undefined);
  const start = make('button'); start.type = 'submit'; start.className = 'rx-btn rx-btn-secondary';
  start.innerHTML = renderActionLabel('play', 'Run recovery test');
  start.setAttribute('data-drill-start', ''); form.appendChild(start); host.appendChild(form);
  const feedback = make('p'); feedback.setAttribute('role', 'status'); feedback.setAttribute('data-drill-feedback', ''); host.appendChild(feedback);
  const setFeedback = (message: string, kind: FeedbackKind = 'action'): void => { feedbackKind = kind; feedback.textContent = message; };
  words.addEventListener('input', () => {
    if (disposed) return;
    wordEditVersion++; rejectedWords = false;
    if (feedbackKind === 'words') setFeedback('');
    validation.refresh();
  });
  const refreshButton = make('button', 'Refresh recovery receipts'); refreshButton.type = 'button'; refreshButton.className = 'rx-btn rx-btn-secondary';
  refreshButton.setAttribute('data-drill-refresh', '');
  host.appendChild(refreshButton);
  const renderRefreshButton = (): void => {
    const pending = !disposed && (refreshPending || starting || pendingControl || loading || queued);
    refreshButton.setAttribute('aria-disabled', String(disposed || pending));
    refreshButton.setAttribute('aria-busy', String(pending));
    refreshButton.setAttribute('aria-label', 'Refresh recovery receipts');
    refreshButton.innerHTML = renderActionLabel('refresh', pending ? starting || pendingControl ? 'Waiting to refresh recovery receipts…' : 'Refreshing recovery receipts…' : 'Refresh recovery receipts');
  };
  const refreshStatus = createBackupStatusRefresh({ host, document: doc, prefix: 'drill',
    ...(options.now ? { now: options.now } : {}),
    onPendingChange: pending => { refreshPending = pending; renderRefreshButton(); },
  });
  host.appendChild(make('p', 'Refreshing receipts reads saved results. It does not run a recovery test.'));
  const empty = make('p', 'No recovery receipts yet.'); empty.setAttribute('data-drill-empty', ''); empty.hidden = true; host.appendChild(empty);
  const history = make('ul'); history.setAttribute('data-drill-history', ''); host.appendChild(history);
  const rows = new Map<string, { node: HTMLLIElement; summary: HTMLSpanElement; cancel: HTMLButtonElement; cleanup: HTMLButtonElement; receipt: ArchiveRestoreDrill }>();
  const buttonState = (button: HTMLButtonElement, hidden: boolean, disabled: boolean): void => {
    if ((hidden || disabled) && doc.activeElement === button) refreshButton.focus();
    button.hidden = hidden; button.disabled = disabled;
  };
  const render = (): void => {
    const receipts = [...rows.values()].map(row => row.receipt);
    const latest = receipts.reduce<ArchiveRestoreDrill | undefined>((a, b) => !a || b.started_at > a.started_at ? b : a, undefined);
    const problem = receipts.find(receipt => receipt.cleanup_pending)
      ?? (latest?.state === 'failed' && latest.issue !== 'cancelled' ? latest : undefined);
    if (!disposed) options.onAttentionChange?.(readFailed || !!problem,
      readFailed || !problem ? undefined : rows.get(problem.operation_id)?.node);
    renderRefreshButton();
    empty.hidden = !historyReady || rows.size !== 0;
    start.disabled = disposed || starting || pendingControl || loading || !historyReady || running || chosen === undefined;
    words.disabled = starting || chosen === undefined;
    for (const row of rows.values()) {
      const receipt = row.receipt, c = receipt.checks;
      row.summary.title = formatExactDateTime(receipt.started_at);
      row.summary.textContent = `${formatClientDateTime(receipt.started_at)} · Backup ${receipt.backup_operation_id} · ${receipt.issue === 'cancelled' ? 'Recovery test cancelled' : STATE[receipt.state]}`
        + (receipt.cancel_requested_at !== undefined && ACTIVE.has(receipt.state) ? ' · Cancellation requested; waiting for the test and cleanup to stop' : '')
        + (c ? ` · Database, foreign keys, and local boot key passed · ${c.referenced_blobs} referenced blobs (${c.blob_bytes} bytes) passed · Temporary realm removed` : '')
        + (receipt.issue ? ` · ${ARCHIVE_RESTORE_DRILL_ISSUE_TEXT[receipt.issue]}` : '')
        + (receipt.cleanup_pending ? ' · Temporary files remain. Retry cleanup when any old worker has stopped.' : '')
        + (receipt.cleanup_completed_at !== undefined ? ' · Temporary files removed on a later cleanup attempt. The test remains failed.' : '')
        + ` · Archive SHA-256 ${receipt.archive_sha256} `;
      const disabled = disposed || starting || pendingControl || !historyReady;
      buttonState(row.cancel, !ACTIVE.has(receipt.state), disabled || receipt.cancel_requested_at !== undefined);
      buttonState(row.cleanup, !receipt.cleanup_pending, disabled);
    }
  };
  const waitForAction = (): void => {
    historyReady = false; version++; queued = true;
    if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
    refreshStatus.waitForAction();
  };
  const control = async (receipt: ArchiveRestoreDrill, action: 'cancel' | 'cleanup'): Promise<void> => {
    if (disposed || starting || pendingControl || !historyReady) return;
    if (action === 'cancel' ? !ACTIVE.has(receipt.state) || receipt.cancel_requested_at !== undefined : !receipt.cleanup_pending) return;
    pendingControl = true; waitForAction(); render();
    setFeedback(action === 'cancel' ? 'Requesting cancellation…' : 'Retrying cleanup…');
    try {
      const result = await ports[action]({ operation_id: receipt.operation_id }); if (disposed) return;
      if (result.operation_id !== receipt.operation_id || result.backup_operation_id !== receipt.backup_operation_id
        || result.archive_sha256 !== receipt.archive_sha256 || result.archive_bytes !== receipt.archive_bytes || result.destination_id !== receipt.destination_id) throw new Error('Unexpected recovery receipt');
      const row = rows.get(receipt.operation_id); if (row) row.receipt = result;
      setFeedback(action === 'cancel' ? ACTIVE.has(result.state)
        ? 'Cancellation requested. Check the receipt for the final result and cleanup.'
        : 'This test has ended. Check its saved result below.'
        : result.cleanup_pending ? 'Cleanup is still pending. Wait for any old worker to stop, then retry cleanup.'
        : 'Temporary files are gone. The saved test result has not changed.');
    } catch (error) {
      if (disposed) return;
      const code = classifyRpcError(error).code;
      setFeedback(code === 'archive_export_in_progress' ? 'Wait for the current backup, recovery test, or restore to finish.'
        : code === 'conflict' ? 'The server refused this action. Refresh receipts and check for maintenance or a test still running.'
        : 'This action could not be confirmed. Refresh recovery receipts before trying it again.');
    } finally {
      pendingControl = false; version++;
      if (!disposed) { render(); void refresh(); }
    }
  };
  const schedule = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    if (!disposed) timer = setTimeout(() => { timer = undefined; void refresh(); }, options.pollMs ?? 5000);
  };
  const refresh = async (): Promise<void> => {
    if (disposed) return;
    if (starting || pendingControl) { queued = true; refreshStatus.waitForAction(); return; }
    if (loading) { queued = true; return; }
    const readVersion = version; loading = true; queued = false;
    let outcome: BackupStatusRefreshOutcome = 'superseded'; refreshStatus.start(); render();
    try {
      const result = await ports.list(); if (disposed) return;
      if (readVersion !== version) { queued = true; return; }
      historyReady = true; readFailed = false;
      running = result.drills.some(row => ACTIVE.has(row.state) || row.cleanup_pending);
      const wanted = new Set(result.drills.map(row => row.operation_id));
      for (const [id, row] of rows) if (!wanted.has(id)) {
        if (row.node.contains(doc.activeElement)) refreshButton.focus();
        history.removeChild(row.node); rows.delete(id);
      }
      for (const receipt of result.drills) {
        let row = rows.get(receipt.operation_id);
        if (!row) {
          const node = make('li'), summary = make('span'), cancel = make('button'), cleanup = make('button');
          cancel.innerHTML = renderActionLabel('close', 'Cancel test');
          cleanup.innerHTML = renderActionLabel('refresh', 'Retry cleanup');
          node.setAttribute('data-drill-id', receipt.operation_id);
          for (const [button, action] of [[cancel, 'cancel'], [cleanup, 'cleanup']] as const) {
            button.type = 'button'; button.className = 'rx-btn rx-btn-secondary'; button.setAttribute(`data-drill-${action}`, receipt.operation_id);
            button.addEventListener('click', () => { const current = rows.get(receipt.operation_id); if (current) void control(current.receipt, action); });
          }
          node.appendChild(summary); node.appendChild(cancel); node.appendChild(cleanup);
          row = { node, summary, cancel, cleanup, receipt }; rows.set(receipt.operation_id, row); history.appendChild(node);
        } else row.receipt = receipt;
      }
      outcome = 'success';
    } catch {
      if (!disposed) {
        if (readVersion !== version) queued = true;
        else { historyReady = false; readFailed = true; outcome = 'failure'; }
      }
    }
    finally {
      loading = false;
      if (!disposed) {
        if (readVersion !== version) refreshStatus.waitForAction();
        else refreshStatus.finish(outcome);
        render();
        if (!starting && !pendingControl) { if (queued) void refresh(); else schedule(); }
      }
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (disposed || starting || pendingControl || loading || !historyReady || running || !chosen) return;
    const recoveryKey = words.value.trim();
    if (!recoveryKey) words.value = '';
    if (!validation.validate()) return;
    validation.reset(); rejectedWords = false;
    const backup = chosen, operation_id = globalThis.crypto.randomUUID();
    const submittedVersion = wordEditVersion, focusOwner = doc.activeElement;
    const ownedFocus = focusOwner === words || focusOwner === start;
    let focusRejectedWords = false;
    words.value = '';
    starting = true; waitForAction(); render(); setFeedback('Starting the recovery test…');
    void (async () => {
      try {
        const receipt = await ports.start({ operation_id, backup_operation_id: backup.operation_id, recoveryKey });
        if (disposed) return;
        if (receipt.operation_id !== operation_id || receipt.backup_operation_id !== backup.operation_id
          || receipt.archive_sha256 !== backup.sha256 || receipt.destination_id !== backup.destination.destination_id) throw new Error('Unexpected recovery receipt');
        running = ACTIVE.has(receipt.state); setFeedback('The server is running the test. Its receipt will appear below. You can leave this page.');
      } catch (error) {
        if (disposed) return;
        const code = classifyRpcError(error).code;
        if (code === 'invalid_args') {
          if (!sameArchive(chosen, backup)) setFeedback('The recovery test request was rejected. Choose a verified backup before trying again.');
          else if (wordEditVersion === submittedVersion) {
            rejectedWords = true; validation.validate({ focus: false }); focusRejectedWords = ownedFocus;
            setFeedback('The recovery test request was rejected. Check the recovery key.', 'words');
          } else setFeedback('The submitted recovery key was rejected. Your newer entry has not been sent.');
        } else setFeedback(code === 'archive_export_in_progress' ? 'Wait for the current backup, recovery test, or restore to finish.'
          : code === 'conflict' ? 'The server refused this request. Refresh receipts and check for pending cleanup or maintenance.'
          : code === 'not_configured' ? 'Recovery tests or their history are unavailable. Check the server before trying again.'
          : 'The test request could not be confirmed. Check recovery receipts before trying again.');
      } finally {
        starting = false; version++;
        if (!disposed) {
          render();
          if (focusRejectedWords && wordEditVersion === submittedVersion && (doc.activeElement === focusOwner || doc.activeElement === doc.body)) words.focus();
          void refresh();
        }
      }
    })();
  });
  refreshButton.addEventListener('click', () => { if (!disposed && !refreshPending && !starting && !pendingControl && !loading) void refresh(); });
  render(); void refresh();
  return {
    choose(backup: ArchiveRemoteBackup, reveal?: () => void): boolean {
      if (disposed || starting || backup.state !== 'verified') return false;
      const same = sameArchive(chosen, backup);
      chosen = structuredClone(backup);
      if (!same) { words.value = ''; wordEditVersion++; rejectedWords = false; validation.reset(); }
      renderSelection();
      if (!same) setFeedback('Enter the recovery key for the selected backup, then run the test.', 'selection');
      render(); reveal?.(); words.focus(); return true;
    },
    /** Reconcile only confirmed remote receipts, independently of recovery-test outcomes. */
    backups(receipts: ArchiveRemoteBackup[]): void {
      if (disposed || !chosen) return;
      const id = chosen.operation_id, current = receipts.find(row => row.operation_id === id);
      if (current?.state === 'verified' && sameArchive(chosen, current)) {
        chosen = structuredClone(current); renderSelection(); return;
      }
      const focused = doc.activeElement === words || doc.activeElement === start;
      chosen = undefined; words.value = ''; wordEditVersion++; rejectedWords = false; validation.reset();
      if (feedbackKind !== 'action') setFeedback('');
      selected.textContent = current === undefined
        ? 'This backup is no longer in the current history. Choose a verified backup from Saved copies.'
        : current.state !== 'verified' ? 'This backup is no longer verified. Choose a verified backup from Saved copies.'
        : 'This backup’s details changed. Choose it again in Saved copies before entering its recovery key.';
      render(); if (focused) selected.focus();
    },
    refresh,
    dispose(): void { disposed = true; validation.dispose(); refreshStatus.dispose(); render(); words.value = ''; words.disabled = true; if (timer !== undefined) clearTimeout(timer); },
  };
};
