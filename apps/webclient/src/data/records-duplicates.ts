import { formatClientDateTime } from '@recued/ui-shared';
import type {
  RecordsDuplicateList, RecordsDuplicateListRequest, RecordsDuplicateMergeRequest, RecordsDuplicateReceipt,
  RecordsDuplicateReview, RecordsDuplicateReviewRequest, RecordsDuplicateScope, RecordsDuplicateUndoRequest,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export const RECORDS_DUPLICATES_OPEN_ACTION = 'records-review-duplicates';
const reviewWorkspace = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
export interface RecordsDuplicateCallers {
  list(input: RecordsDuplicateListRequest): Promise<RecordsDuplicateList>;
  review(input: RecordsDuplicateReviewRequest): Promise<RecordsDuplicateReview>;
  merge(input: RecordsDuplicateMergeRequest): Promise<RecordsDuplicateReceipt>;
  undo(input: RecordsDuplicateUndoRequest): Promise<RecordsDuplicateReceipt>;
}

export const openRecordsDuplicates = (doc: Document, scope: RecordsDuplicateScope, callers: RecordsDuplicateCallers, signal: AbortSignal) => {
  const ui = createFilePickerDialog<never>(doc, 'Review duplicates', signal);
  const dialog = ui.body.parentElement!;
  const desktop = doc.defaultView?.matchMedia?.(reviewWorkspace);
  const style = doc.createElement('style');
  style.textContent = `
    .records-duplicate-column-name { display:none; }
    @media ${reviewWorkspace} {
      dialog[data-chat-file-picker][data-records-duplicate-review] {
        width:min(72rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px);
      }
      [data-records-duplicate-review] > .file-picker-body {
        display:grid; grid-template-columns:minmax(0,2fr) minmax(17rem,1fr); gap:20px; align-items:start;
      }
      [data-records-duplicate-review] .records-duplicate-keeper {
        display:grid; grid-template-columns:max-content minmax(0,1fr); align-items:center;
      }
      .records-duplicate-fields { border-spacing:0; }
      .records-duplicate-fields :is(th,td) { padding:8px; vertical-align:top; border-block-end:1px solid var(--border); }
      .records-duplicate-fields th { text-align:start; }
      .records-duplicate-fields th:first-child { width:17%; }
      .records-duplicate-fields label { margin-block-start:4px; }
      .records-duplicate-column-name { display:block; font-weight:400; color:var(--fg-muted); }
      .records-duplicate-link-effects { list-style:none; padding:0; }
      .records-duplicate-link-effects li { padding-block:4px; border-block-end:1px solid var(--border); }
      .records-duplicate-single-blocker { display:none; }
      .records-duplicate-impact {
        position:sticky; inset-block-start:0; display:grid; gap:12px; align-self:start;
        min-width:0; padding:14px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
      }
      .records-duplicate-summary { display:grid; gap:8px; justify-items:start; min-width:0; }
      .records-duplicate-impact :is(h3,p,dl,dd,[role=status]) { margin:0; }
      .records-duplicate-direction { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:4px 12px; }
      .records-duplicate-direction dt { font-weight:600; }
      .records-duplicate-blocker { color:var(--danger); }
      .records-duplicate-impact button { margin:0; justify-self:start; }
      .records-duplicate-impact > button:not(:disabled) { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
    }
  `;
  dialog.prepend(style);
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, label?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (label !== undefined) element.textContent = label;
    return element;
  };
  const button = (label: string, action: () => void) => {
    const element = node('button', label);
    element.type = 'button';
    element.addEventListener('click', action);
    return element;
  };
  const status = node('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const content = node('div');
  content.style.minWidth = '0';
  const impact = node('aside');
  impact.className = 'records-duplicate-impact';
  impact.setAttribute('aria-label', 'Merge summary');
  impact.hidden = true;
  const summary = node('div');
  summary.className = 'records-duplicate-summary';
  impact.append(summary);
  ui.body.append(status, content, impact);
  const back = button('Back to matches', () => goBack());
  const merge = button('Merge records', () => { void save(); });
  ui.actions.append(back, merge);

  let results: RecordsDuplicateList | undefined;
  let matchedField: string | undefined;
  let field = '';
  let pair: RecordsDuplicateList['pairs'][number] | undefined;
  let keeperIndex = 0;
  let review: RecordsDuplicateReview | undefined;
  let reviewInput: RecordsDuplicateReviewRequest | undefined;
  const picks = new Set<string>();
  let pendingRequest: RecordsDuplicateMergeRequest | undefined;
  let busy: 'read' | 'write' | undefined;
  let attempted = false;
  let historyOpen = false;
  let matchesScrollTop = 0;
  const matchButtons = new Map<RecordsDuplicateList['pairs'][number], HTMLButtonElement>();

  const report = (message: string, focus = false) => {
    status.textContent = message;
    status.hidden = message === '';
    if (focus && message) status.focus();
  };
  const preferences = new Map<HTMLElement, boolean>();
  const paint = () => {
    for (const control of content.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,button,select')) {
      control.disabled = !!busy || !!pendingRequest || preferences.get(control) === true;
    }
    back.hidden = !pair;
    back.disabled = !!busy || !!pendingRequest;
    merge.hidden = !pair;
    merge.disabled = !!busy || !review || review.blockers.length > 0;
    merge.textContent = busy === 'write' ? 'Saving…' : pendingRequest ? 'Retry merge' : 'Merge records';
    ui.cancel.disabled = busy === 'write';
    ui.cancel.textContent = pair && !pendingRequest ? 'Cancel' : 'Close';
  };
  const tableLabel = (row: { id: string; label: string }) => row.label === row.id ? row.id : `${row.label} · ${row.id}`;

  const syncWorkspace = () => {
    const desktopReview = desktop?.matches && !!pair;
    const active = doc.activeElement;
    const focused = active === merge ? merge : active === status ? status : undefined;
    impact.hidden = !desktopReview;
    if (desktopReview) {
      if (merge.parentElement !== impact) impact.append(merge);
      if (status.parentElement !== impact) impact.insertBefore(status, merge);
    } else {
      if (merge.parentElement !== ui.actions) ui.actions.insertBefore(merge, ui.cancel);
      if (status.parentElement !== ui.body) ui.body.prepend(status);
    }
    if (focused && focused !== doc.activeElement) focused.focus();
  };

  const render = () => {
    dialog.toggleAttribute('data-records-duplicate-review', !!pair);
    preferences.clear();
    matchButtons.clear();
    content.replaceChildren();
    summary.replaceChildren();
    if (!pair) {
      const form = node('form');
      const label = node('label', 'Match field');
      const select = node('select');
      for (const item of results?.fields ?? []) {
        const choice = node('option', item.label);
        choice.value = item.key;
        select.append(choice);
      }
      select.value = field;
      select.addEventListener('change', () => { field = select.value; });
      const find = node('button', 'Find duplicates');
      find.type = 'submit';
      form.append(label, find);
      label.append(select);
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (field) void load(field);
      });
      preferences.set(find, !results?.fields.length);
      content.append(form);
      if (matchedField && results) {
        if (!results.pairs.length) content.append(node('p', 'No records share an exact nonblank value in this field.'));
        const candidates = node('ul');
        for (const candidate of results.pairs) {
          const item = node('li');
          const reviewButton = button('Review pair', () => {
            matchesScrollTop = ui.body.scrollTop;
            pair = candidate;
            keeperIndex = 0;
            void openPair();
          });
          matchButtons.set(candidate, reviewButton);
          item.append(node('strong', candidate.match), node('p', candidate.rows.map(tableLabel).join(' / ')), reviewButton);
          candidates.append(item);
        }
        if (candidates.childElementCount) content.append(candidates);
        if (results.next_pair_offset !== undefined) {
          content.append(button('More matching records', () => { void load(matchedField, results?.next_pair_offset); }));
        }
      }
      if (results?.history.length) {
        const history = node('details');
        history.open = historyOpen;
        history.addEventListener('toggle', () => { historyOpen = history.open; });
        history.append(node('summary', 'Recent merges'));
        const list = node('ul');
        for (const receipt of results.history) {
          const row = node('li');
          const date = formatClientDateTime(receipt.merged_at);
          row.append(node('strong', `Merged into ${receipt.kept_label ?? receipt.kept_id}`),
            node('p', `${date} · Merged record ${receipt.removed_id}`));
          if (receipt.undone_at !== undefined) row.append(node('p', 'Undone'));
          else {
            row.append(node('p', `Undo available until ${new Date(receipt.expires_at).toLocaleDateString()} if the reviewed records and links still match.`),
              button('Undo merge', () => { void undo(receipt); }));
          }
          list.append(row);
        }
        history.append(list);
        if (results.next_history_offset !== undefined) {
          history.append(button('Earlier merges', () => { void load(matchedField, undefined, results?.next_history_offset); }));
        }
        content.append(history);
      }
    } else {
      const label = node('label', 'Record to keep');
      label.className = 'records-duplicate-keeper';
      const select = node('select');
      pair.rows.forEach((row, index) => {
        const choice = node('option', tableLabel(row));
        choice.value = String(index);
        select.append(choice);
      });
      select.value = String(keeperIndex);
      select.addEventListener('change', () => { keeperIndex = Number(select.value); void openPair(); });
      label.append(select);
      content.append(node('p', `Exact match · ${pair.match}`), label);
      const direction = node('dl');
      direction.className = 'records-duplicate-direction';
      direction.append(node('dt', 'Keep'), node('dd', tableLabel(review?.keeper ?? pair.rows[keeperIndex]!)),
        node('dt', 'Remove'), node('dd', tableLabel(review?.duplicate ?? pair.rows[1 - keeperIndex]!)));
      summary.append(direction);
      if (!review && !busy) content.append(button('Refresh review', () => { void openPair(); }));
      if (review) {
        const heading = node('h3', 'Choose values to keep');
        heading.tabIndex = -1;
        content.append(heading);
        if (!review.fields.length) content.append(node('p', 'The displayed fields already match.'));
        else {
          const comparison = node('table');
          comparison.className = 'records-duplicate-fields';
          comparison.style.cssText = 'width:100%;table-layout:fixed;text-align:left;overflow-wrap:anywhere;';
          const head = comparison.createTHead().insertRow();
          for (const [title, name] of [['Field'], ['Record to keep', tableLabel(review.keeper)], ['Duplicate', tableLabel(review.duplicate)]]) {
            const column = node('th', title);
            column.scope = 'col';
            if (name) {
              const secondary = node('span', name);
              secondary.className = 'records-duplicate-column-name';
              column.append(secondary);
            }
            head.append(column);
          }
          const body = comparison.createTBody();
          for (const field of review.fields) {
            const row = body.insertRow();
            const heading = node('th', field.label);
            heading.scope = 'row';
            row.append(heading);
            const left = row.insertCell(), right = row.insertCell();
            left.style.whiteSpace = right.style.whiteSpace = 'pre-wrap';
            left.textContent = field.keeper ?? 'Empty';
            right.append(doc.createTextNode(field.duplicate ?? 'Empty'));
            if (field.can_take_duplicate) {
              const use = node('label', 'Use duplicate value');
              const checkbox = node('input');
              checkbox.type = 'checkbox';
              checkbox.setAttribute('aria-label', `Use duplicate value for ${field.label}`);
              checkbox.checked = picks.has(field.key);
              checkbox.addEventListener('change', () => {
                if (checkbox.checked) picks.add(field.key);
                else picks.delete(field.key);
              });
              use.prepend(checkbox);
              right.append(use);
            }
          }
          content.append(comparison);
        }
        const linkHeading = node('h3', 'Linked records');
        linkHeading.tabIndex = -1;
        content.append(linkHeading);
        const effects = { move: 0, combine: 0, between_duplicates: 0 };
        if (!review.links.length) content.append(node('p', 'No links need to move.'));
        else {
          const list = node('ul');
          list.className = 'records-duplicate-link-effects';
          for (const link of review.links) {
            effects[link.disposition]++;
            const effect = link.disposition === 'move' ? 'Move to the record you keep'
              : link.disposition === 'combine' ? 'Use the existing link to the kept record' : 'Remove the link between the duplicates';
            list.append(node('li', [link.label, link.pack_slug ?? link.entity, link.field, effect].filter(Boolean).join(' · ')));
          }
          content.append(list);
        }
        const linkCounts = [
          effects.move && `${effects.move} to move`,
          effects.combine && `${effects.combine} to combine`,
          effects.between_duplicates && `${effects.between_duplicates} to remove`,
        ].filter(Boolean).join(' · ');
        summary.append(node('h3', 'Link changes'), node('p', linkCounts || 'No links need to move.'));
        if (linkCounts) summary.append(button('View linked records', () => linkHeading.focus()));
        if (review.blockers.length) {
          const blockers = node('div');
          if (review.blockers.length === 1) blockers.className = 'records-duplicate-single-blocker';
          const heading = node('h3', 'Merge blocked');
          heading.tabIndex = -1;
          const list = node('ul');
          for (const reason of review.blockers) list.append(node('li', reason));
          blockers.append(heading, list);
          content.append(blockers);
          const blocked = node('strong', 'Merge blocked');
          blocked.className = 'records-duplicate-blocker';
          summary.append(blocked, node('p', review.blockers[0]));
          if (review.blockers.length > 1) summary.append(button('View all blockers', () => heading.focus()));
        }
      }
    }
    syncWorkspace();
    paint();
  };

  const run = async (kind: 'read' | 'write', message: string, operation: () => Promise<void>): Promise<void> => {
    if (busy || !ui.alive()) return;
    busy = kind;
    report(message);
    paint();
    try { await operation(); }
    catch (error) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(error);
      if (pendingRequest && (failure.code?.startsWith('records_') || failure.code === 'resource_changed'
        || failure.code === 'bad_request' || failure.code === 'unauthorized')) {
        pendingRequest = undefined;
        review = undefined;
      }
      report(pendingRequest ? `${failure.copy} Retry to check whether the merge was saved.` : failure.copy, true);
    } finally {
      busy = undefined;
      if (ui.alive()) render();
    }
  };
  const fetchList = async (key?: string, pairOffset?: number, historyOffset?: number) => {
    const page = await callers.list({ ...scope, ...(key ? { match_field: key } : {}), pair_offset: pairOffset, history_offset: historyOffset });
    if (!ui.alive()) return;
    results = {
      ...page,
      pairs: pairOffset ? [...(results?.pairs ?? []), ...page.pairs] : historyOffset ? (results?.pairs ?? []) : page.pairs,
      next_pair_offset: historyOffset ? results?.next_pair_offset : page.next_pair_offset,
      history: historyOffset ? [...(results?.history ?? []), ...page.history] : page.history,
    };
    matchedField = key;
    if (!field) field = page.fields[0]?.key ?? '';
  };
  const load = (key?: string, pairOffset?: number, historyOffset?: number) =>
    run('read', 'Checking records…', async () => { await fetchList(key, pairOffset, historyOffset); report(''); });
  const goBack = () => {
    if (busy || pendingRequest || !pair) return;
    const previous = pair;
    pair = undefined;
    review = reviewInput = undefined;
    picks.clear();
    report('');
    render();
    ui.body.scrollTop = matchesScrollTop;
    const opener = matchButtons.get(previous);
    opener?.focus({ preventScroll: true });
    opener?.scrollIntoView({ block: 'nearest' });
  };
  const openPair = async () => {
    if (busy || pendingRequest || !pair || !matchedField) return;
    const selectedPair = pair;
    const input = { ...scope, match_field: matchedField, keeper: selectedPair.rows[keeperIndex]!,
      duplicate: selectedPair.rows[1 - keeperIndex]! };
    review = undefined;
    picks.clear();
    render();
    await run('read', 'Reading both records and their links…', async () => {
      const found = await callers.review(input);
      if (!ui.alive()) return;
      if (found.keeper.id !== input.keeper.id || found.keeper.incarnation !== input.keeper.incarnation
        || found.duplicate.id !== input.duplicate.id || found.duplicate.incarnation !== input.duplicate.incarnation) {
        throw new Error('Recued could not verify the two reviewed rows.');
      }
      review = found;
      reviewInput = input;
      report('');
    });
    if (review && ui.alive()) content.querySelector<HTMLElement>('h3')?.focus();
  };
  const save = async () => {
    if (busy || merge.disabled || !review || !reviewInput) return;
    pendingRequest ??= { ...reviewInput, review_revision: review.revision, request_id: globalThis.crypto.randomUUID(), take_fields: [...picks] };
    const request = pendingRequest;
    await run('write', 'Merging the reviewed records…', async () => {
      attempted = true;
      const result = await callers.merge(request);
      if (!ui.alive()) return;
      if (result.receipt_id !== request.request_id || result.kept_id !== request.keeper.id || result.removed_id !== request.duplicate.id) {
        throw new Error('Recued could not confirm the saved merge.');
      }
      pendingRequest = undefined;
      pair = undefined;
      review = reviewInput = undefined;
      picks.clear();
      historyOpen = true;
      await fetchList(matchedField);
      report('Merge recorded. You can undo it in Recent merges.', true);
    });
  };
  const undo = (receipt: RecordsDuplicateReceipt) => run('write', 'Undoing the merge…', async () => {
    attempted = true;
    const result = await callers.undo({ ...scope, receipt_id: receipt.receipt_id });
    if (!ui.alive()) return;
    if (result.receipt_id !== receipt.receipt_id || result.undone_at === undefined) throw new Error('Recued could not confirm the undo.');
    historyOpen = true;
    await fetchList(matchedField);
    report('Both records and their original links were restored.', true);
  });

  desktop?.addEventListener('change', syncWorkspace);
  ui.signal.addEventListener('abort', () => desktop?.removeEventListener('change', syncWorkspace), { once: true });
  ui.show();
  if (ui.alive()) { render(); ui.cancel.focus(); void load(); }
  return { pending: () => busy === 'write', result: ui.result.then(() => attempted) };
};
