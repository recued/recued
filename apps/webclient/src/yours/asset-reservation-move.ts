import type {
  YoursAssetReservation, YoursAssetReservationMove, YoursCommandResult, YoursKitReservationPart, YoursMoveDestination,
  YoursReservationMoveReview,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { moveButton, moveChanges, moveDecision, moveOption, moveSummary, moveTag, moveTitle } from './asset-move-view.js';
import { confirmedMove, type AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  form: HTMLFormElement;
  source: YoursKitReservationPart;
  reservation: YoursAssetReservation;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  dirty(value: boolean): void;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountAssetReservationMove(options: Options) {
  const { form, source, reservation, requests, active, rpc } = options;
  const ref = { id: source.id, asset_created_at: source.created_at, reservation_id: reservation.id, expected_revision: reservation.revision };
  let review: YoursReservationMoveReview | undefined;
  let selected: YoursMoveDestination | undefined;
  let action: YoursAssetReservationMove['parts_action'];
  let pending: YoursAssetReservationMove | undefined;
  let saving = false;
  let reading = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let offset = 0;
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  form.dataset.yoursMove = '';
  const step = node(form, 'span', 'move-step', '1 of 2');
  const status = node(form, 'div', 'kit-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const summary = node(form, 'div', 'kit-panel move-facts');
  const grid = node(form, 'div', 'kit-grid move-grid');
  const main = node(grid, 'div', 'kit-panel');
  const bar = node(main, 'div', 'kit-bar');
  moveTitle(bar, 'Destination');
  const count = node(bar, 'span', 'yours-muted');
  count.setAttribute('aria-live', 'polite');
  const search = node(main, 'input', '');
  search.type = 'search';
  search.maxLength = 256;
  search.placeholder = 'Name or serial';
  search.setAttribute('aria-label', 'Search by name or serial');
  search.autocomplete = 'off';
  const results = node(main, 'div', 'move-list');
  results.setAttribute('role', 'radiogroup');
  results.setAttribute('aria-label', 'Destination');
  const pager = node(main, 'div', 'kit-bar');
  const change = moveButton(main, 'Change destination', () => {
    clearChoice();
    search.focus();
  });
  change.classList.add('move-change-destination');
  node(main, 'p', 'yours-muted move-hint', 'Availability covers the reserved dates. Search also finds kits by their parts.');
  const changes = node(grid, 'div', 'kit-panel');
  const side = node(grid, 'div', 'kit-panel kit-side');
  const reveal = (target: HTMLElement) => {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  };
  const setStep = (confirm: boolean) => {
    heading.textContent = confirm ? 'Review move' : 'Move reservation';
    step.textContent = confirm ? '2 of 2' : '1 of 2';
    main.hidden = confirm;
    changes.hidden = !confirm;
    changes.replaceChildren();
    side.replaceChildren();
  };
  const confirm = () => {
    if (!review || !selected || !action || saving || pending) return;
    status.replaceChildren();
    setStep(true);
    moveChanges(changes, side, review, selected, action === 'replace');
    const buttons = node(side, 'div', 'kit-actions');
    moveButton(buttons, `Move to ${moveTag(selected.asset)}`, () => { void save(); }, true);
    moveButton(buttons, 'Edit selection', () => { decide(); reveal(heading); });
    moveButton(buttons, 'Cancel', options.close);
    reveal(heading);
  };
  const decide = () => {
    setStep(false);
    if (review) moveDecision(side, review, selected, action, value => {
      action = value;
      next.disabled = false;
    });
    const buttons = node(side, 'div', 'kit-actions');
    const next = moveButton(buttons, 'Review move', confirm, true);
    next.disabled = !selected || !action;
    moveButton(buttons, 'Cancel', options.close);
  };
  const clearChoice = () => {
    selected = undefined;
    action = undefined;
    options.dirty(false);
    for (const control of results.querySelectorAll<HTMLInputElement>('input:checked')) control.checked = false;
    decide();
  };
  const showResults = (data: YoursReservationMoveReview) => {
    review = data;
    summary.hidden = false;
    moveSummary(summary, data);
    count.textContent = data.total === data.choices.length
      ? `${data.total} ${data.total === 1 ? 'match' : 'matches'}`
      : `${offset + 1}–${offset + data.choices.length} of ${data.total}`;
    if (!data.choices.length) node(results, 'p', 'yours-muted', 'No matching destinations. Try another name or serial.');
    for (const choice of data.choices) moveOption(results, choice, data.keep_issue, () => {
      selected = choice;
      action = data.reservation.included_parts?.length ? undefined : 'none';
      options.dirty(true);
      status.replaceChildren();
      decide();
    });
    if (offset) moveButton(pager, 'Previous', () => { void load(Math.max(0, offset - 24)); reveal(search); });
    const end = offset + data.choices.length;
    if (end < data.total) moveButton(pager, 'Next', () => { void load(end); reveal(search); });
    decide();
  };
  const load = async (start = 0, warning = '', refresh = false): Promise<void> => {
    clearTimeout(timer);
    if (pending || saving) return;
    const generation = ++reading;
    offset = start;
    if (!refresh) {
      status.textContent = warning;
      results.replaceChildren();
      pager.replaceChildren();
      count.textContent = 'Checking…';
      clearChoice();
    }
    try {
      const data = (await rpc.read({ asset_id: source.id, mark_shown: false,
        reservation_move: { ...ref, search: search.value.trim(), offset } })).reservation_move;
      if (!active() || generation !== reading) return;
      if (data?.reservation?.id !== reservation.id || data.source?.id !== source.id
        || data.source.created_at !== source.created_at || data.reservation.revision !== reservation.revision)
        throw new Error('Reload to review the current reservation with an updated server.');
      if (refresh) {
        // Background reads must leave the selection and focus alone while the reviewed facts still match.
        if (selected && data.choices.some(item => item.revision === selected?.revision)) return;
        if (selected) status.textContent = 'The equipment or availability changed. Choose the destination again.';
        else if (review && JSON.stringify(review) === JSON.stringify(data)) return;
        results.replaceChildren();
        pager.replaceChildren();
        clearChoice();
      }
      if (offset && !data.choices.length) return load(0, status.textContent ?? '');
      showResults(data);
    } catch (error) {
      if (!active() || generation !== reading) return;
      results.replaceChildren();
      pager.replaceChildren();
      count.textContent = '';
      status.textContent = classifyRpcError(error).copy;
      summary.hidden = true;
      review = undefined;
      clearChoice();
      moveButton(results, 'Try again', () => { void load(); });
    }
  };
  search.addEventListener('input', () => {
    reading++;
    clearTimeout(timer);
    results.replaceChildren();
    pager.replaceChildren();
    count.textContent = 'Searching…';
    clearChoice();
    timer = setTimeout(() => { void load(); }, 180);
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); void load(); }
  });

  const uncertain = (checking: boolean) => {
    heading.textContent = 'Move unconfirmed';
    status.textContent = (checking ? 'Couldn’t check this move. ' : 'The move may have been saved. ')
      + 'Checking shows the current reservation or stops this request if it hasn’t arrived yet.';
    step.hidden = true;
    const actions = node(status, 'div', 'move-recovery');
    moveButton(actions, 'Check move', () => { void save(true); }, true);
    moveButton(actions, 'Retry move', () => { void save(); });
    moveButton(actions, 'Leave and check later', options.close);
    grid.hidden = true;
    options.dirty(false);
    reveal(heading);
  };
  const save = async (checking = false) => {
    if (!active() || saving || !selected || !action) return;
    const command: YoursAssetReservationMove = pending ?? {
      action: 'asset.reservation.move', ...ref, request_id: `move:${globalThis.crypto.randomUUID()}`,
      target_asset_id: selected.asset.id, target_asset_created_at: selected.asset.created_at,
      parts_action: action, review_revision: selected.revision,
    };
    reading++;
    saving = true;
    let warning = '';
    await options.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, command.request_id);
        requests.remember(command.request_id);
        const result = await rpc.change(command);
        const outcome = result.reservation_move_resolution;
        if (!confirmedMove(result, command.request_id) || !outcome || outcome.state === 'stopped'
          || outcome.destination.id !== command.target_asset_id || outcome.destination.created_at !== command.target_asset_created_at
          || ('reservation' in outcome && outcome.reservation.id !== command.reservation_id))
          throw new Error('Move unconfirmed.');
        if (active()) requests.forget(command.request_id);
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        // A rejected retry says nothing about the first delivery. Keep its reference until checked.
        if (!pending && ['resource_changed', 'conflict', 'bad_request'].includes(failure.code ?? '')) {
          requests.forget(command.request_id);
          warning = failure.copy;
        } else pending = command;
        return undefined;
      }
    });
    saving = false;
    if (!active()) return;
    if (pending) uncertain(checking);
    else if (warning) {
      await load(0, warning);
      if (active()) reveal(status);
    }
  };
  summary.hidden = true;
  void load();
  return { refresh: () => load(offset, '', true), dispose: () => { reading++; clearTimeout(timer); } };
}
