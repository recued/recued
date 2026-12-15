import type {
  YoursAssetLoanTransfer, YoursAssetLoanTransferReview, YoursAssetLoanTransferReviewRequest, YoursCommandResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { lendingDatesWords } from './asset-lending-block.js';
import { yoursCalendarDate } from './yours-dates.js';

export const openAssetLoanTransfer = (doc: Document, opts: {
  request: YoursAssetLoanTransferReviewRequest;
  review(input: YoursAssetLoanTransferReviewRequest): Promise<YoursAssetLoanTransferReview>;
  save(input: YoursAssetLoanTransfer): Promise<YoursCommandResult>;
  signal: AbortSignal;
}): Promise<YoursCommandResult | null> => {
  const ui = createFilePickerDialog<YoursCommandResult>(doc, 'Transfer loan', opts.signal);
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const element = doc.createElement(tag);
    if (text) element.textContent = text;
    return element;
  };
  const status = node('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  status.style.cssText = 'flex-basis:100%; margin:0;';
  const details = node('div');
  const action = node('button');
  action.type = 'button';
  ui.body.append(details);
  ui.actions.append(status, action);

  let busy: 'review' | 'save' | undefined;
  let review: YoursAssetLoanTransferReview | undefined;
  let request: YoursAssetLoanTransfer | undefined;
  const report = (message: string) => { status.textContent = message; status.hidden = !message; };
  const paint = () => {
    ui.cancel.disabled = busy === 'save';
    ui.cancel.textContent = request && !busy ? 'Close' : 'Cancel';
    action.disabled = !!busy || !!review?.unavailable;
    action.textContent = busy === 'review' ? 'Reviewing…' : busy === 'save' ? 'Transferring…'
      : request ? 'Retry transfer' : review ? 'Record transfer' : 'Review transfer';
  };
  const draw = (value: YoursAssetLoanTransferReview) => {
    const facts = node('dl');
    for (const [label, text] of [
      ['From', value.outgoing.borrower.name ?? 'A contact no longer on file'],
      ['To', value.reservation.borrower.name ?? 'A contact no longer on file'],
      ['Transfer date', yoursCalendarDate(value.today)],
      ['Due back', yoursCalendarDate(value.reservation.due_on)],
    ]) facts.append(node('dt', label), node('dd', text));
    details.replaceChildren(node('strong', value.asset_name), facts);
    if (value.blocks.length) {
      const list = node('ul');
      list.append(...value.blocks.map(block => node('li', [lendingDatesWords(block), block.reason].filter(Boolean).join(' · '))));
      details.append(node('h3', 'Blocked lending dates'), list);
    }
    report(value.unavailable ?? '');
  };
  const act = async () => {
    if (busy || !ui.alive() || review?.unavailable) return;
    busy = review ? 'save' : 'review';
    report(review ? 'Recording transfer…' : 'Checking the loan and reservation…');
    paint();
    try {
      if (review) {
        request ??= { ...opts.request, action: 'asset.reservation.transfer', review_revision: review.revision,
          request_id: `loan-transfer:${globalThis.crypto.randomUUID()}` };
        const result = await opts.save(request);
        if (ui.alive()) ui.close(result);
      } else {
        const value = await opts.review(opts.request);
        if (!ui.alive()) return;
        if (value.outgoing.id !== opts.request.loan_id || value.reservation.id !== opts.request.reservation_id
          || value.reservation.revision !== opts.request.expected_revision || !/^[a-f0-9]{64}$/u.test(value.revision)) {
          throw new Error('The server could not confirm this transfer.');
        }
        review = value;
        draw(value);
      }
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (failure.code === 'resource_changed') {
        request = undefined;
        review = undefined;
        details.replaceChildren();
      }
      report(request ? failure.copy + ' Retry to check whether the transfer was saved.' : failure.copy);
      status.focus();
    } finally { busy = undefined; if (ui.alive()) paint(); }
  };

  action.addEventListener('click', () => { void act(); });
  paint(); ui.show(); ui.cancel.focus({ preventScroll: true }); void act();
  return ui.result;
};
