import type {
  LocalChangeSetInspection,
  LocalChangeSetRunUndoPrepare,
  LocalChangeSetRunUndoStatus,
} from '@recued/contracts';
import { localChangesHref } from '../approvals/local-change-sets-route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface RunRecordsUndoCallers {
  status(args: { run_id: string }): Promise<LocalChangeSetRunUndoStatus>;
  prepare(args: LocalChangeSetRunUndoPrepare): Promise<LocalChangeSetInspection>;
  openReview(hash: string): void;
}

/** The run header opens a review. The existing review route owns decisions. */
export const runRecordsUndoControl = (
  doc: Document, runId: string, callers: RunRecordsUndoCallers, isCurrent: () => boolean,
): HTMLElement => {
  const host = doc.createElement('div');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'logs-button';
  button.textContent = 'Review Records undo';
  let requestId: string | undefined;
  let preparing = false;
  button.addEventListener('click', async () => {
    if (!isCurrent() || preparing) return;
    preparing = true;
    requestId ??= crypto.randomUUID();
    error.hidden = true;
    button.textContent = 'Preparing undo review…';
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');
    try {
      const review = await callers.prepare({ run_id: runId, request_id: requestId });
      if (!isCurrent()) return;
      if (review.source_run_id !== runId || !review.change_set_id) {
        throw new Error('The server returned a different undo review.');
      }
      callers.openReview(localChangesHref(review.change_set_id));
    } catch (cause) {
      if (isCurrent()) {
        error.textContent = humanizeRpcError(cause);
        error.hidden = false;
      }
    } finally {
      preparing = false;
      button.textContent = 'Review Records undo';
      button.removeAttribute('aria-disabled');
      button.removeAttribute('aria-busy');
    }
  });
  void callers.status({ run_id: runId }).then(status => {
    if (!isCurrent() || !status) return;
    if ('change_set_id' in status) {
      const link = doc.createElement('a');
      link.className = 'logs-button';
      link.href = localChangesHref(status.change_set_id);
      link.textContent = 'View Records undo';
      host.appendChild(link);
    } else {
      host.append(button, error);
    }
  }).catch(() => { /* A server without this review leaves the run detail usable. */ });
  return host;
};
