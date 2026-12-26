import type {
  Asset, AssetReadingCorrectionCommand as Save, AssetReadingCorrectionReview as Review,
  AssetReadingCorrectionReviewRequest, AssetReadingHistoryCursor as Cursor, AssetReadingHistoryEntry as Entry,
  AssetReadingHistoryPage as Page, AssetReadingHistoryRequest, AssetReadingTarget, YoursCommand, YoursCommandResult, YoursSnapshot,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { moveButton as button } from './asset-move-view.js';
import { readingTasks } from './asset-attribute-reading.js';
import { confirmedCorrection, type AssetRequests } from './asset-requests.js';
import { amount, currentValue, decision, equipment, outcomeSummary, plot, readingDetails, readingTime, type Evidence } from './asset-reading-view.js';
import { yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  asset: Asset;
  field: string;
  form: HTMLFormElement;
  page?: Page;
  calls: {
    list(input: AssetReadingHistoryRequest): Promise<Page>;
    review(input: AssetReadingCorrectionReviewRequest): Promise<Review>;
  };
  occurrences: YoursSnapshot['occurrences'];
  requests: AssetRequests;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<undefined>): Promise<void>;
  renderEvidence: Evidence;
  close(): void;
  active(): boolean;
}

const targetOf = (row: Entry): AssetReadingTarget => row.correction ? { correction_id: row.correction.id }
  : { as_of: row.reading.as_of, revision: row.revision };
const matches = (row: Entry, target: AssetReadingTarget) => 'correction_id' in target ? row.correction?.id === target.correction_id
  : !row.correction && row.reading.as_of === target.as_of && row.revision === target.revision;
const focus = (el: HTMLElement) => {
  if (!el.matches('button')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest' });
};

export function mountReadingHistory(options: Options) {
  const { form, calls, requests, asset, field, renderEvidence } = options;
  form.dataset.yoursReadingHistory = '';
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  heading.dataset.yoursFocus = 'reading-history-heading';
  const subject = { asset_id: asset.id, field };
  let page = options.page, before: Cursor | undefined;
  let pending = requests.read();
  let retry: Save | undefined;
  let result: YoursCommandResult | undefined;
  let review: Review | undefined;
  let error = '';
  let busy = false, disposed = false, changedSinceOpening = false;
  const active = () => !disposed && options.active();
  const list = (cursor?: Cursor) => calls.list({ ...subject, ...(cursor && { before: cursor }) });
  const readReview = async (target: AssetReadingTarget) => {
    const response = await calls.review({ ...subject, target });
    if (!response.asset || !response.impacts || !response.samples) throw new Error('Update your Recued server to review task changes.');
    if (response.asset.id !== asset.id || response.asset.created_at !== asset.created_at || !matches(response.entry, target))
      throw new Error('The item or reading has changed. Reopen its history.');
    return response;
  };
  const run = async (work: () => Promise<void>, destination: 'start' | 'selection' | 'review' | 'quiet' = 'start') => {
    if (busy || !active()) return;
    busy = true; error = '';
    form.setAttribute('aria-busy', 'true');
    try { await work(); }
    catch (cause) { error = classifyRpcError(cause).copy; }
    finally { busy = false; }
    if (!active()) return;
    form.setAttribute('aria-busy', 'false');
    paint(destination);
  };
  const show = (cursor?: Cursor) => run(async () => {
    const fresh = await list(cursor);
    page = fresh; before = cursor; review = undefined; result = undefined;
  });
  const choose = (entry: Entry) => run(async () => {
    review = undefined; result = undefined;
    const target = targetOf(entry);
    page = await list(before);
    review = await readReview(target);
  }, 'review');
  const back = () => {
    if (busy) return;
    const choice = review?.entry;
    review = undefined; error = '';
    paint('selection', choice);
  };
  const resolve = (command?: Save) => run(async () => {
    const id = command?.request_id ?? pending;
    if (!id) return;
    const uncertain = !!pending;
    await options.write(async () => {
      requests.remember(id);
      pending = id;
      retry = command ?? retry;
      try {
        const reply = command ? await options.change(command) : await requests.check(options.change, id);
        if (!confirmedCorrection(reply, id, asset, field)) throw new Error('The change could not be confirmed.');
        changedSinceOpening = true;
        requests.forget(id);
        pending = undefined; retry = undefined; review = undefined; result = reply;
        page = undefined;
        try { page = await list(before); }
        catch { error = 'Couldn’t reload the readings. Reload history to see the latest values.'; }
      } catch (cause) {
        const failure = classifyRpcError(cause);
        error = failure.copy;
        // Only a definite refusal of the first delivery can release an attempt.
        if (!uncertain && command && ['resource_changed', 'bad_request', 'not_found', 'forbidden'].includes(failure.code ?? '')) {
          pending = undefined; retry = undefined; requests.forget(id);
          const previous = review;
          review = undefined;
          if (failure.code === 'resource_changed') {
            page = undefined;
            try {
              page = await list(before);
              review = await readReview(command.target);
              const renamed = previous && (previous.asset.name !== review.asset.name || previous.asset.serial_number !== review.asset.serial_number);
              error = (renamed ? 'The equipment details changed.' : 'A reading, rule or task changed.')
                + ' Nothing was saved. Review the updated details before confirming again.';
            } catch { error = 'This reading changed. Nothing was saved. Choose a reading again.'; }
          }
        }
      }
      return undefined;
    });
  });
  const confirm = () => {
    if (!review || pending || busy) return;
    void resolve({ action: 'asset.reading.correct', ...subject, target: targetOf(review.entry),
      review_revision: review.revision, request_id: 'correction:' + globalThis.crypto.randomUUID() });
  };

  function paint(destination?: 'start' | 'selection' | 'review' | 'quiet', previous?: Entry) {
    form.replaceChildren(heading);
    button(form, pending ? 'Leave and check later' : 'Close', options.close);
    const bar = node(form, 'div', 'kit-bar rh-header');
    equipment(bar, review?.asset ?? page?.asset ?? asset);
    if (page) node(bar, 'span', 'yours-muted', 'Current reading · ' + (page.current ? amount(page.current) : 'None'));
    const notice = node(form, 'div', 'kit-status rh-notice');
    if (error) {
      notice.setAttribute('role', 'alert');
      node(notice, 'strong', '', error);
    }
    if (pending) {
      if (!error) notice.setAttribute('role', 'status');
      node(notice, 'h3', '', 'Change unconfirmed');
      node(notice, 'p', '', 'Checking shows what was saved and stops this request if it hasn’t arrived yet. Leaving alone won’t stop it.');
      const actions = node(notice, 'div', 'kit-bar');
      button(actions, 'Check correction', () => void resolve(), true);
      if (retry) button(actions, 'Retry same request', () => void resolve(retry));
    }
    const receipt = result?.reading_correction;
    if (result && receipt) {
      if (!error) notice.setAttribute('role', 'status');
      node(notice, 'strong', '', result.message);
      if (receipt.sample) node(notice, 'span', '', amount(receipt.sample) + ' · ' + readingTime(receipt.sample.as_of));
      if (!receipt.tasks_unconfirmed) node(notice, 'p', '', receipt.open_tasks.length
        ? 'Open in Due · ' + receipt.open_tasks.join(' · ') : 'No open tasks for this reading.');
      if (receipt.tasks_unconfirmed || receipt.open_tasks.length) node(notice, 'a', '', 'Open Due').href = '#yours/occurrences';
    }
    let returnTo: HTMLElement | undefined, changed: HTMLElement | undefined, panel: HTMLElement | undefined, jump: HTMLElement | undefined;
    if (!page) {
      button(notice, 'Reload history', () => void show(before));
    } else {
      if (review && !pending) {
        jump = button(form, outcomeSummary(review) + ' · Review change ↓', () => panel && focus(panel));
        jump.classList.add('rh-jump');
      }
      const grid = node(form, 'div', 'kit-grid rh-grid');
      const history = node(grid, 'section', 'kit-panel rh-history');
      const chart = node(history, 'div', 'rh-chart');
      const title = node(chart, 'div', 'kit-bar');
      node(title, 'h3', 'move-title', review ? pending ? 'Last review' : 'After this change' : 'Reading trend');
      node(title, 'span', 'rh-hint', review ? 'Latest readings' : before ? 'On this page' : 'Newest first');
      plot(chart, review?.samples ?? page.entries.filter(row => !row.correction).map(row => row.reading), review);
      node(history, 'h3', 'rh-section', 'Saved readings');
      const rows = node(history, 'ul', 'rh-rows');
      rows.setAttribute('aria-label', 'Saved readings');
      for (const entry of page.entries) {
        const item = node(rows, 'li', 'rh-row');
        const chosen = review && matches(entry, targetOf(review.entry));
        if (receipt?.sample && receipt.sample.as_of === entry.reading.as_of && receipt.sample.value === entry.reading.value
          && receipt.sample.unit === entry.reading.unit) changed = item;
        const details = node(item, 'div', 'rh-details');
        readingDetails(details, entry, renderEvidence);
        if (entry.correction) node(details, 'small', 'rh-time', 'Marked incorrect · ' + yoursDateTime(entry.correction.at));
        const actions = node(item, 'div', 'rh-actions');
        node(actions, 'span', 'rh-tag ' + (entry.current ? 'current' : entry.correction ? 'removed' : ''),
          entry.current ? 'Current' : entry.correction ? 'Excluded' : 'Earlier');
        if (!page.can_correct || pending) continue;
        const pick = button(actions, entry.correction ? 'Undo correction' : 'Mark incorrect', () => void choose(entry));
        pick.setAttribute('aria-pressed', String(!!chosen));
        if (chosen) item.dataset.selected = '';
        if (previous && matches(entry, targetOf(previous))) returnTo = pick;
      }
      if (changed && (before || page.entries.length > 3)) {
        const row = changed;
        button(notice, 'Show reading', () => focus(row));
      }
      if (!page.entries.length) node(history, 'p', 'yours-muted', 'No readings here.');
      const older = page.next_cursor;
      if (before || older) {
        const nav = node(history, 'div', 'kit-bar');
        if (before) button(nav, 'Newest readings', () => void show());
        if (older) button(nav, 'Older readings', () => void show(older));
      }
      panel = node(grid, 'section', 'kit-panel kit-side rh-panel');
      if (review) {
        decision(panel, review, renderEvidence);
        if (!pending) {
          const actions = node(panel, 'div', 'kit-actions');
          button(actions, review.entry.correction ? 'Restore reading' : 'Confirm correction', confirm, true);
          button(actions, 'Back to history', back);
        }
      } else {
        node(panel, 'h3', 'move-title', 'Current reading');
        currentValue(panel, 'Now', page.current);
        if (!changedSinceOpening && !pending) readingTasks(panel, asset, field, options.occurrences);
        node(panel, 'p', 'yours-muted', pending ? 'Check the previous change before making another correction.'
          : page.can_correct ? 'Choose a reading to see how marking it incorrect or restoring it would change your trend and tasks in Due. Nothing changes until you confirm.'
          : 'These readings are read-only.');
      }
    }
    if (!destination || destination === 'quiet') return;
    if (error || pending || receipt) {
      focus(notice);
      heading.scrollIntoView({ block: 'start' });
    } else if (destination === 'review' && panel) {
      const target = jump?.getClientRects().length ? jump : panel;
      focus(target);
      if (target === panel) heading.scrollIntoView({ block: 'start' });
    } else focus(returnTo ?? heading);
  }
  paint();
  return {
    refresh: async () => {
      if (review || pending || result || error || form.contains(form.ownerDocument.activeElement)) return;
      await run(async () => { page = await list(before); }, 'quiet');
    },
    dispose: () => { disposed = true; },
  };
}
