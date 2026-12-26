import type {
  Asset, YoursAssetLendingPauseReview, YoursAssetLendingPauseReviewRequest, YoursAssetLendingPauseSave, YoursCommandResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { equipmentList } from './asset-contents-review.js';
import { lendingDatesWords } from './asset-lending-block.js';
import { returnDateWords } from './yours-dates.js';

export const openAssetLendingPause = (doc: Document, opts: {
  asset: Pick<Asset, 'id' | 'created_at' | 'name'>;
  checkId: string;
  /** The server's own day. */
  today?: string;
  review(input: YoursAssetLendingPauseReviewRequest): Promise<YoursAssetLendingPauseReview>;
  save(input: YoursAssetLendingPauseSave): Promise<YoursCommandResult>;
  signal: AbortSignal;
}): Promise<YoursCommandResult | null> => {
  const ui = createFilePickerDialog<YoursCommandResult>(doc, 'Pause lending', opts.signal);
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, content?: string) => {
    const element = doc.createElement(tag);
    if (content) element.textContent = content;
    return element;
  };
  const status = node('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const details = node('div');
  const action = node('button');
  action.type = 'button';
  const request = { asset_id: opts.asset.id, asset_created_at: opts.asset.created_at, check_id: opts.checkId };
  let pending: 'review' | 'save' | undefined;
  let confirmed: YoursAssetLendingPauseSave | undefined;
  let retry = false;
  const paint = () => {
    ui.cancel.disabled = pending === 'save';
    action.disabled = pending !== undefined;
    action.textContent = pending === 'review' ? 'Reviewing…' : pending === 'save' ? 'Pausing…'
      : confirmed ? (retry ? 'Retry pause' : 'Pause lending') : 'Review bookings';
  };
  const list = (entries: string[]) => {
    const labels = node('ul');
    labels.append(...entries.map(entry => node('li', entry)));
    return labels;
  };
  const drawReview = (review: YoursAssetLendingPauseReview) => {
    const bookings = review.reservations.map(reservation =>
      `Reserved for ${reservation.borrower.name ?? 'a contact no longer on file'} · ${lendingDatesWords({
        from_on: reservation.pickup_on, through_on: reservation.due_on,
      })}`);
    if (review.loan) {
      const { borrower, due_on } = review.loan;
      bookings.unshift(`On loan to ${borrower.name ?? 'a contact no longer on file'}${due_on ? ` · ${returnDateWords(due_on, opts.today)}` : ''}`);
    }
    const heading = node('h3', 'Missing parts');
    heading.tabIndex = -1;
    details.replaceChildren(heading, list(equipmentList(review.missing_parts)), node('h3', 'Affected bookings'),
      bookings.length ? list(bookings) : node('p', 'No open loan or upcoming reservations.'),
      node('p', 'New loans, reservations, and checkouts will be paused until you check the kit and resume lending.'));
    heading.focus();
  };
  const act = async () => {
    if (pending || !ui.alive()) return;
    pending = confirmed ? 'save' : 'review';
    status.textContent = confirmed ? 'Pausing lending…' : 'Checking for affected bookings…';
    if (confirmed) status.focus();
    paint();
    try {
      if (confirmed) {
        const result = await opts.save(confirmed);
        if (ui.alive()) ui.close(result);
      } else {
        const review = await opts.review(request);
        if (!ui.alive()) return;
        confirmed = { ...request, action: 'asset.lending.pause', review_revision: review.revision,
          request_id: `lending-pause:${globalThis.crypto.randomUUID()}` };
        drawReview(review);
      }
      status.textContent = '';
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (failure.code === 'resource_changed') {
        confirmed = undefined;
        details.replaceChildren();
      }
      retry = failure.connectionCaused;
      status.textContent = failure.copy;
      status.focus();
    } finally {
      pending = undefined;
      if (ui.alive()) paint();
    }
  };
  action.addEventListener('click', () => { void act(); });
  ui.body.append(node('strong', opts.asset.name), status, details);
  ui.actions.append(action);
  ui.show();
  void act();
  return ui.result;
};
