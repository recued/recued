import {
  isAssetDate, YOURS_LENDING_BLOCK_REASON_LIMIT, type Asset, type YoursAssetLendingBlock, type YoursAssetLendingBlockClear,
  type YoursAssetLendingBlockReview, type YoursAssetLendingBlockReviewRequest, type YoursAssetLendingBlockSave,
  type YoursAssetLendingDates, type YoursCommandResult,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { blockBookings, blockChanges, blockFacts, drawCalendar, lendingDatesWords } from './asset-block-view.js';
import { moveButton as button, moveTitle as title } from './asset-move-view.js';
import { confirmedBlock, type AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

export { lendingDatesWords };
export interface BlockContext {
  asset: Asset;
  today: string;
  block?: YoursAssetLendingBlock;
  clear: boolean;
  appointments: ReadonlyArray<{ title: string; dates: YoursAssetLendingDates }>;
  review(input: YoursAssetLendingBlockReviewRequest): Promise<YoursAssetLendingBlockReview>;
}

interface Options extends BlockContext {
  form: HTMLFormElement;
  rpc: Pick<YoursRouteOptions, 'change'>;
  requests: AssetRequests;
  active(): boolean;
  dirty(value: boolean): void;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

type Command = YoursAssetLendingBlockSave | YoursAssetLendingBlockClear;

function reviewChange(previous: YoursAssetLendingBlockReview, next: YoursAssetLendingBlockReview) {
  const other = next.other_blocks.find(block => !previous.other_blocks.some(old => old.id === block.id && old.revision === block.revision));
  if (other) return `${other.reason || 'Another block'} now covers ${lendingDatesWords(other)}. Check the updated pickup information.`;
  const bookings = new Map(previous.reservations.map(row => [row.id, row]));
  for (const row of next.reservations) {
    const before = bookings.get(row.id);
    const name = row.borrower.name || 'A borrower';
    if (!before) return `${name} has a new booking for ${row.asset.name}. Review the pickup details.`;
    if (before.asset.id !== row.asset.id)
      return `${name} moved from ${before.asset.name} to ${row.asset.name}. Check the booked equipment.`;
  }
  return 'Booking details changed. Check the updated pickup information.';
}

export function mountBlockEditor(options: Options) {
  const { form, asset, block, clear, appointments, active, requests, rpc } = options;
  const ref = { asset_id: asset.id, asset_created_at: asset.created_at };
  const initial = clear ? 'Review before clearing' : block ? 'Edit blocked dates' : 'Block lending dates';
  let today = options.today;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let confirming = clear;
  let saving = false;
  let preview: YoursAssetLendingBlockReview | undefined;
  let pending: Command | undefined;
  const heading = form.querySelector('h2')!;
  heading.textContent = initial;
  heading.tabIndex = -1;
  form.dataset.yoursBlock = '';
  const step = node(form, 'span', 'move-step', clear ? 'Clear block' : '1 of 2 · Dates');
  const facts = node(form, 'div', 'kit-panel move-facts');
  blockFacts(facts, asset, block);
  const status = node(form, 'div', 'kit-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const jump = button(form, '', () => reveal(impactTitle));
  jump.classList.add('block-jump');
  jump.hidden = true;
  const grid = node(form, 'div', 'kit-grid move-grid');
  const main = node(grid, 'div', 'kit-panel');
  title(main, 'Blocked dates');
  const fields = node(main, 'div', 'block-fields');
  const label = (text: string, wide = false) => {
    const row = node(fields, 'label', wide ? 'block-wide' : '');
    node(row, 'span', '', text);
    return row;
  };
  if (appointments.length && !clear) {
    const select = node(label('Use dates from a service appointment', true), 'select', '');
    node(select, 'option', '', 'Choose an appointment').value = '';
    appointments.forEach(({ title, dates }, index) => {
      node(select, 'option', '', `${title} · ${lendingDatesWords(dates)}`).value = String(index);
    });
    node(fields, 'small', 'block-wide yours-muted', 'Copies the dates once. Later appointment changes won’t move the block.');
    select.addEventListener('change', () => {
      const appointment = select.value && appointments[Number(select.value)];
      if (!appointment) return;
      select.value = '';
      from.value = appointment.dates.from_on < today ? today : appointment.dates.from_on;
      through.value = appointment.dates.through_on;
      edited();
    });
  }
  const from = node(label('First blocked day'), 'input', '');
  const through = node(label('Last blocked day'), 'input', '');
  from.type = through.type = 'date';
  from.value = block?.from_on ?? today;
  through.value = block?.through_on ?? today;
  const reason = node(label('Reason (optional)', true), 'input', '');
  reason.type = 'text';
  reason.maxLength = YOURS_LENDING_BLOCK_REASON_LIMIT;
  reason.value = block?.reason ?? '';
  node(fields, 'small', 'block-wide yours-muted', 'Both days included');
  const calendar = node(main, 'div', 'block-calendar');
  const changes = node(grid, 'div', 'kit-panel');
  const side = node(grid, 'section', 'kit-panel kit-side');
  side.setAttribute('aria-label', 'Affected bookings');
  title(side, 'Booking impact', 'task');
  const impactTitle = side.querySelector('h3')!;
  impactTitle.tabIndex = -1;
  const impact = node(side, 'div', 'block-impact');
  const actions = node(side, 'div', 'kit-actions');
  main.hidden = clear;
  changes.hidden = !clear;
  const reveal = (target: HTMLElement) => {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  };
  const valid = () => {
    from.min = block && block.from_on < today ? block.from_on : today;
    through.min = from.value < today ? today : from.value;
    const first = isAssetDate(from.value) && (from.value >= today || from.value === block?.from_on);
    const last = isAssetDate(through.value) && through.value >= through.min;
    from.setAttribute('aria-invalid', String(!first));
    through.setAttribute('aria-invalid', String(!last));
    return first && last;
  };
  const parameters = () => ({
    ...ref, from_on: from.value, through_on: through.value,
    ...(block && { block: { id: block.id, revision: block.revision } }),
    ...(reason.value.trim() && { reason: reason.value.trim() }),
  });
  const controls = () => {
    actions.replaceChildren();
    if (confirming) {
      if (preview) button(actions, clear ? 'Clear block' : 'Save blocked dates', () => { void save(); }, true);
      else button(actions, 'Try again', () => { void load(true); }, true);
      if (!clear) button(actions, 'Edit dates', () => { show(false); reveal(heading); });
    } else {
      button(actions, 'Review dates', () => { void load(true); }, true).disabled = !valid();
    }
    button(actions, 'Cancel', options.close);
  };
  const show = (confirm: boolean) => {
    confirming = confirm;
    heading.textContent = confirm && !clear ? 'Review blocked dates' : initial;
    step.textContent = clear ? 'Clear block' : confirm ? '2 of 2 · Review' : '1 of 2 · Dates';
    main.hidden = confirm;
    changes.hidden = !confirm;
    changes.replaceChildren();
    impact.replaceChildren();
    jump.hidden = true;
    if (preview) {
      blockFacts(facts, preview.asset, preview.before);
      if (confirm) blockChanges(changes, preview);
      else drawCalendar(calendar, preview);
      const highlights = blockBookings(impact, preview);
      jump.replaceChildren();
      for (const line of highlights) node(jump, 'span', '', line);
      jump.hidden = !highlights.length;
      if (confirm && preview.reservations.length)
        node(impact, 'p', 'kit-impact', 'Reservations stay in place. No pickups are moved or cancelled.');
    }
    controls();
  };

  const load = async (confirm: boolean, warning = '', background = false) => {
    if (pending || saving || !active() || !valid()) return;
    clearTimeout(timer);
    const request = ++generation;
    const input = parameters();
    if (!background) {
      status.textContent = warning || (confirm ? 'Checking bookings…' : '');
      if (confirm) {
        actions.replaceChildren();
        button(actions, 'Checking bookings…', () => {}, true).disabled = true;
        button(actions, 'Cancel', options.close);
      }
    }
    try {
      const data = await options.review(clear ? { ...input, clear: true } : input);
      if (!active() || request !== generation) return;
      if (data?.asset?.id !== asset.id || data.asset.created_at !== asset.created_at || !data.revision
        || data.before?.id !== block?.id || data.before?.revision !== block?.revision || !Array.isArray(data.other_blocks)
        || !Array.isArray(data.reservations) || (clear ? !!data.after : data.after?.from_on !== input.from_on || data.after.through_on !== input.through_on))
        throw new Error('Update the server and reopen this item to review the blocked dates.');
      if (background && preview?.revision === data.revision) return;
      const change = preview && preview.revision !== data.revision ? reviewChange(preview, data) : '';
      const previous = preview?.asset ?? asset;
      const corrected = previous.name !== data.asset.name || (previous.serial_number || undefined) !== data.asset.serial_number;
      today = data.today;
      preview = data;
      status.textContent = corrected
        ? `Equipment changed from ${previous.name}${previous.serial_number ? ' · ' + previous.serial_number : ''}. Check the current item before saving.`
        : change || warning;
      show(confirm);
      if (confirm && !background) reveal(status.textContent ? status : heading);
    } catch (error) {
      if (!active() || request !== generation) return;
      preview = undefined;
      calendar.replaceChildren();
      show(confirm);
      status.textContent = classifyRpcError(error).copy;
      if (!background && confirm) reveal(status);
    }
  };
  const edited = () => {
    if (pending || saving || confirming) return;
    options.dirty(true);
    generation++;
    clearTimeout(timer);
    preview = undefined;
    jump.hidden = true;
    calendar.replaceChildren();
    impact.replaceChildren();
    controls();
    status.textContent = '';
    if (!valid()) {
      status.textContent = 'Choose a valid first day and a last day on or after it. The block must include today or a future day.';
      return;
    }
    impact.textContent = 'Checking bookings…';
    timer = setTimeout(() => { void load(false); }, 220);
  };
  for (const input of [from, through, reason]) input.addEventListener('input', edited);
  const uncertain = (checking: boolean) => {
    step.hidden = grid.hidden = jump.hidden = true;
    heading.textContent = 'Lending dates unconfirmed';
    status.textContent = (checking ? 'Couldn’t check this change. ' : 'This request may still complete. ')
      + 'Checking shows the current block or stops the request if it hasn’t arrived yet.';
    const controls = node(status, 'div', 'move-recovery');
    button(controls, 'Check block', () => { void save(true); }, true);
    button(controls, 'Retry same request', () => { void save(); });
    button(controls, 'Leave and check later', options.close);
    options.dirty(false);
    reveal(heading);
  };
  const save = async (checking = false) => {
    if (!active() || saving || !preview || !confirming) return;
    const request_id = pending?.request_id ?? `block:${globalThis.crypto.randomUUID()}`;
    const review_revision = preview.revision;
    const command: Command = pending ?? (clear && block
      ? { action: 'asset.lending_block.clear', ...ref, block_id: block.id, expected_revision: block.revision, request_id, review_revision }
      : { action: 'asset.lending_block.save', ...parameters(), request_id, review_revision });
    generation++;
    saving = true;
    let warning = '';
    await options.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, request_id);
        requests.remember(request_id);
        const result = await rpc.change(command);
        const receipt = result.lending_block_resolution;
        if (!confirmedBlock(result, request_id, asset) || !receipt || receipt.state === 'stopped'
          || receipt.block_id !== (block?.id ?? request_id)) throw new Error('Lending dates unconfirmed.');
        if (active()) requests.forget(request_id);
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        if (!pending && ['resource_changed', 'conflict', 'bad_request'].includes(failure.code ?? '')) {
          requests.forget(request_id);
          warning = failure.copy;
        } else pending = command;
        return undefined;
      }
    });
    saving = false;
    if (!active()) return;
    if (pending) uncertain(checking);
    else if (warning) await load(true, warning);
  };
  controls();
  void load(clear);
  return { refresh: () => load(confirming, '', true), dispose: () => { generation++; clearTimeout(timer); } };
}
