import {
  assetReplacementEffects, isAssetReplacementCandidate,
  type Asset, type AssetReplacementItem, type AssetReplacementReceipt, type AssetReplacementReview,
  type AssetReplacementReviewRequest, type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { mountAssetPicker } from './asset-picker.js';
import type { AssetRequests } from './asset-requests.js';
import { bookingDays } from './asset-reservation-calendar.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Item = AssetReplacementItem;
type Branch = AssetReplacementReview['links'][number];
type Identity = AssetReplacementReceipt['asset'];
type Change = (command: YoursCommand) => Promise<YoursCommandResult>;
interface ReplacementEditor {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  snapshot: YoursSnapshot;
  requests: AssetRequests;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  review(input: AssetReplacementReviewRequest): Promise<AssetReplacementReview>;
  change: Change;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  changed(): void;
}

const detail = (asset: Identity) => asset.serial_number || `Record ${asset.id.slice(-8)}`;
export const replacementName = (asset: Identity) => `${asset.name} · ${detail(asset)}`;
const lending = (item: Item) => {
  const loan = item.loan;
  const lines: string[] = [];
  if (loan) lines.push(`On loan to ${loan.borrower.name ?? 'a former contact'} · ${loan.due_on ? 'Due ' + yoursCalendarDate(loan.due_on) : 'No due date'}`);
  else if (item.marked_lent) lines.push('Marked lent · No borrower recorded');
  for (const reservation of item.reservations ?? [])
    lines.push(`Reserved for ${reservation.borrower.name ?? 'a former contact'} · ${bookingDays(reservation)}`);
  for (const hold of item.kit_holds ?? []) lines.push(hold.kind === 'reservation'
    ? `Reserved with ${hold.kit_name} · ${bookingDays(hold)}` : `On loan with ${hold.kit_name}`);
  return lines;
};
const affected = (branch: Branch) => [...branch.retire, ...branch.cancel_or_transfer];
const hasHold = (item: Item) => !!(item.reservations?.length || item.kit_holds?.length);
const hasLending = (item: Item) => !!(item.loan || item.marked_lent || hasHold(item));
const isPart = (branch: Branch) => branch.retire.some(row => row.id === branch.item.id);

function list(host: HTMLElement, label: string, items: readonly Identity[], empty?: string) {
  if (!items.length && !empty) return;
  const row = node(host, 'div', 'replace-effect');
  node(row, 'dt', 'yours-muted', label);
  if (!items.length) node(row, 'dd', '', empty);
  for (const item of items) node(row, 'dd', '', replacementName(item));
}

export function renderReplacementReceipt(host: HTMLElement, receipt: AssetReplacementReceipt) {
  const details = node(host, 'details', 'replace-receipt');
  const summary = node(details, 'summary', '', 'Replacement details');
  summary.dataset.replacementReceipt = '';
  const facts = node(details, 'dl', '');
  list(facts, 'Replacement', [receipt.replacement]);
  list(facts, 'Moved', receipt.moved);
  list(facts, 'Retired', receipt.retired);
  list(facts, 'Lending kept open', receipt.lending_kept);
  list(facts, 'Reservations kept', receipt.reservations_kept);
  list(facts, 'Lending ended', receipt.lending_ended);
  list(facts, 'Cancel or transfer tasks', receipt.tasks);
}

export function mountReplacementEditor(options: ReplacementEditor) {
  const { form, actions, asset, snapshot, active, requests } = options;
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const choices = new Map<string, boolean>();
  let target: Asset | undefined;
  let review: AssetReplacementReview | undefined;
  let choosing = true;
  let reading = false;
  let failed = false;
  let generation = 0;
  let pending: string | undefined;
  let message = '';
  let acknowledged = false;

  form.dataset.yoursReplacement = '';
  const header = node(form, 'header', 'replace-heading');
  node(header, 'span', 'replace-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  heading.dataset.yoursReplacementHeading = '';
  header.append(heading);
  const description = node(header, 'p', 'yours-muted');
  description.textContent = 'Check both assets and decide what happens to each linked item.';
  const notice = node(form, 'div', 'replacement-alert');
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  const entry = node(form, 'div', 'replace-entry replace-card');
  const label = node(entry, 'p', 'replace-source', `Retiring · ${replacementName(asset)}`);
  const picker = mountAssetPicker(entry, {
    id: 'yours-replacement', label: 'Replacement asset', explicitChoice: true, parentForm: form,
    assets: [...snapshot.assets, ...snapshot.related_assets], classes: snapshot.classes, read: options.read,
    allowed: candidate => candidate.id !== asset.id && isAssetReplacementCandidate(candidate),
    onChange: (_selection, candidate) => {
      target = candidate;
      options.changed();
      message = '';
      updatePicker();
    },
    onInput: () => { options.changed(); updatePicker(); },
  });
  const input = entry.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
  const selected = node(entry, 'p', 'replace-selected');
  const pair = node(form, 'div', 'replace-card replace-pair');
  const grid = node(form, 'div', 'replace-grid');
  const decisions = node(grid, 'section', 'replace-card replace-items');
  const panel = node(grid, 'section', 'replace-card replace-review');
  panel.setAttribute('aria-label', 'Replacement effects');
  const title = node(panel, 'h3', '');
  const impact = node(panel, 'dl', '');
  const confirm = node(panel, 'label', 'replace-confirm');
  const checkbox = node(confirm, 'input', '');
  checkbox.type = 'checkbox';
  const confirmation = node(confirm, 'span', '');
  const help = node(panel, 'p', 'yours-muted');
  help.setAttribute('role', 'status');
  checkbox.onchange = () => { acknowledged = checkbox.checked; updateImpact(); };
  // Enter can choose a result, but only an explicit action can retire equipment.
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); });

  const focus = (control: HTMLElement) => {
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'start' });
  };
  const alert = (copy: string) => { notice.textContent = copy; notice.hidden = !copy; };
  const button = (host: HTMLElement, text: string, click: () => void) => {
    const control = node(host, 'button', '', text);
    control.type = 'button';
    control.onclick = click;
    return control;
  };
  const validTarget = () => target && picker.getValue()?.id === target.id && picker.getQuery() === target.name;
  function updatePicker() {
    if (!choosing) return;
    alert(message);
    label.textContent = `Retiring · ${replacementName(review?.asset ?? asset)}`;
    selected.textContent = target && validTarget() ? `Selected · ${replacementName(target)}` : 'Choose a saved asset to review the replacement.';
    submit.textContent = reading ? 'Reviewing…' : 'Review replacement';
    submit.disabled = reading || !validTarget();
    entry.inert = reading;
  }
  function choose() {
    generation++;
    choosing = true;
    reading = false;
    message = '';
    entry.hidden = false;
    pair.hidden = grid.hidden = true;
    entry.append(actions);
    updatePicker();
    focus(input);
  }
  const moves = () => new Set([...choices].filter(([,move]) => move).map(([id]) => id));
  function updateImpact() {
    if (!review || choosing) return;
    const undecided = review.links.filter(row => row.can_move && !choices.has(row.item.id));
    // An unanswered choice must not look like an instruction to retire a part.
    const decided = { ...review, links: review.links.filter(row => !row.can_move || choices.has(row.item.id)) };
    const { moved, carried, retired, tasks, ending, blocked, lendingKept, reservationsKept } = assetReplacementEffects(decided, moves());
    const count = decisions.querySelector<HTMLElement>('[data-replacement-count]');
    if (count) count.textContent = `${choices.size} of ${choices.size + undecided.length} decided`;
    title.textContent = pending ? 'Replacement unconfirmed' : 'After replacement';
    impact.replaceChildren();
    list(impact, `Move to ${replacementName(review.replacement)}`, moved, 'No items selected');
    list(impact, 'Move with their parent', carried);
    list(impact, 'Retire', retired);
    list(impact, 'Lending stays open', lendingKept);
    list(impact, 'Reservations stay with these items', reservationsKept);
    list(impact, 'Lending ends', ending);
    list(impact, 'Create a cancel or transfer task', tasks);
    if (tasks.length) node(impact.lastElementChild as HTMLElement, 'dd', 'yours-muted', 'These contracts stay active.');
    confirm.hidden = !!pending || !ending.length;
    confirmation.textContent = `I understand that retiring ${ending.map(replacementName).join(', ')} ends lending without recording a return.`;
    checkbox.checked = acknowledged;
    help.textContent = pending ? 'Check the original request before making another change.'
      : failed ? 'Refresh the review before continuing.'
      : blocked.length ? `${blocked.map(replacementName).join(', ')} must stay active. Move the affected parts or resolve their bookings or kit loans first.`
      : undecided.length ? `Choose what happens to ${undecided.length === 1 ? 'the last item' : 'the remaining ' + undecided.length + ' items'}.`
      : ending.length && !acknowledged ? 'Confirm the lending change before continuing.'
      : 'Review these changes before saving.';
    help.classList.toggle('replace-risk', !!blocked.length);
    submit.textContent = pending ? 'Check replacement' : 'Replace asset';
    submit.disabled = reading || (!pending && (failed || !!undecided.length || !!blocked.length || (!!ending.length && !acknowledged)));
    cancel.textContent = pending ? 'Leave' : 'Cancel';
  }

  function paint() {
    if (!review) return;
    entry.hidden = true;
    pair.hidden = grid.hidden = false;
    pair.replaceChildren();
    const identity = (kind: string, item: Item) => {
      const row = node(pair, 'div', 'replace-identity');
      node(row, 'p', 'replace-kind', kind);
      node(row, 'strong', '', item.name);
      node(row, 'span', 'replace-serial', detail(item));
      if (item.place) node(row, 'span', 'yours-muted', item.place);
      for (const line of lending(item)) node(row, 'p', 'replace-risk', line);
    };
    identity('Retiring', review.asset);
    node(pair, 'span', 'replace-arrow', '→').setAttribute('aria-hidden', 'true');
    identity('Replacement', review.replacement);
    if (!pending) button(pair, 'Change replacement', choose);
    decisions.replaceChildren();
    decisions.hidden = !!pending || !review.links.length;
    if (!decisions.hidden) {
      const bar = node(decisions, 'div', 'replace-line');
      node(bar, 'h3', '', 'Linked items');
      node(bar, 'span', 'replace-count').dataset.replacementCount = '';
      const safeParts = review.links.filter(row => row.can_move && isPart(row) && !affected(row).some(hasLending));
      if (safeParts.length > 3) button(decisions, 'Move remaining available parts', () => {
        for (const row of safeParts) if (!choices.has(row.item.id)) choices.set(row.item.id, true);
        options.changed(); paint(); focus(heading);
      });
      const priority = (row: Branch) => Number(affected(row).some(hasLending));
      for (const row of [...review.links].sort((a, b) => priority(b) - priority(a))) {
        const { item } = row;
        const section = node(decisions, 'div', 'replace-item');
        const line = node(section, 'div', 'replace-line');
        node(line, 'h4', '', item.name);
        node(line, 'span', 'replace-serial', detail(item));
        if (item.place) node(section, 'p', 'yours-muted', item.place);
        for (const child of affected(row)) {
          if (child.id !== item.id) node(section, 'p', 'yours-muted', `Includes ${replacementName(child)}`);
          for (const text of lending(child)) node(section, 'p', 'replace-risk', text);
        }
        const held = row.retire.some(hasHold);
        if (held && row.can_move) node(section, 'p', 'replace-risk', 'Move this item to keep the reservation or kit loan intact.');
        else if (!isPart(row)) node(section, 'p', 'yours-muted', 'Move this contract or create a task to cancel or transfer it.');
        else if (!affected(row).some(hasLending)) node(section, 'p', 'yours-muted', 'No open loans or upcoming reservations.');
        if (!row.can_move) {
          node(section, 'p', '', 'This item cannot move. Its outcome is shown in the review.');
          continue;
        }
        const controls = node(section, 'div', 'replace-choices');
        controls.setAttribute('role', 'group');
        controls.setAttribute('aria-label', replacementName(item));
        for (const move of [true, false]) {
          const action = move ? 'Move' : isPart(row) ? 'Retire' : 'Create task';
          const control = button(controls, action, () => {
            choices.set(item.id, move);
            acknowledged = false;
            options.changed();
            for (const other of controls.children) other.setAttribute('aria-pressed', String(other === control));
            updateImpact();
          });
          control.setAttribute('aria-label', action);
          control.setAttribute('aria-pressed', String(choices.get(item.id) === move));
          control.disabled = !move && held;
        }
      }
    }
    panel.append(actions);
    alert(message);
    updateImpact();
  }

  // Manual refresh, broadcasts and a rejected write all use the same review.
  // Keep an answer only while its entire branch still matches.
  async function load(selecting: boolean, feedback = '') {
    if (!target || pending || !active()) return;
    const request = ++generation;
    const chosen = target;
    reading = true;
    if (choosing) updatePicker();
    else updateImpact();
    try {
      const next = await options.review({ asset_id: asset.id, replacement_id: chosen.id });
      if (!active() || request !== generation) return;
      if (next.asset.created_at == null || next.links.some(row => !row.revision))
        throw new Error('Update the server before reviewing a replacement.');
      if (asset.id !== next.asset.id || asset.created_at !== next.asset.created_at ||
          chosen.id !== next.replacement.id || chosen.created_at !== next.replacement.created_at)
        throw new Error('The selected equipment is no longer available. Reopen the asset and choose again.');
      const previous = review;
      const changed = previous && previous.revision !== next.revision;
      const wasFailed = failed;
      failed = false;
      if (!selecting && !changed && !wasFailed && !feedback) return;
      const previousLinks = new Map(previous?.links.map(row => [row.item.id, row.revision]));
      const retained = next.links.filter(row => row.can_move && previousLinks.get(row.item.id) === row.revision);
      const retainedIds = new Set(retained.map(row => row.item.id));
      for (const id of choices.keys()) if (!retainedIds.has(id)) choices.delete(id);
      review = next;
      choosing = false;
      acknowledged = false;
      const changedIdentity = (before: Identity, after: Identity) => replacementName(before) !== replacementName(after)
        ? `${replacementName(before)} is now ${replacementName(after)}. Check the serial number.` : '';
      const identity = [changedIdentity(previous?.asset ?? asset, next.asset),
        changedIdentity(previous?.replacement.id === chosen.id ? previous.replacement : chosen, next.replacement)];
      const edited = changed ? next.links.filter(row => row.revision !== previousLinks.get(row.item.id)) : [];
      message = [...identity, feedback || (changed ? 'The replacement details changed.' : ''),
        edited.length ? `Review ${edited.map(row => replacementName(row.item)).join(', ')} again.` : ''].filter(Boolean).join(' ');
      paint();
      if (selecting || feedback) focus(message ? notice : heading);
    } catch (error) {
      if (!active() || request !== generation) return;
      failed = true;
      message = classifyRpcError(error).copy;
      alert(message);
      if (selecting || feedback) focus(notice);
    } finally {
      if (request === generation && active()) {
        reading = false;
        if (choosing) updatePicker();
        else updateImpact();
      }
    }
  }
  async function save() {
    if (reading || submit.disabled) return;
    if (choosing) {
      if (validTarget()) await load(true);
      return;
    }
    if (!review) return;
    if (pending) {
      const request = pending;
      await options.write(async () => {
        try {
          const result = await requests.check(options.change, request);
          if (result.replacement_resolution === 'saved') return result;
          pending = undefined;
        } catch {
          message = 'The replacement could not be checked. Try again when connected.';
        }
      });
      if (!active()) return;
      if (!pending) {
        paint();
        await load(false, 'Nothing was replaced. The original request was stopped. Review your choices before saving.');
        return;
      }
    } else {
      const request_id = `replacement:${globalThis.crypto.randomUUID()}`;
      const selected = moves();
      const command: YoursCommand = { action: 'asset.replace', request_id, expected_revision: review.revision,
        asset_id: asset.id, replacement_id: review.replacement.id, move_ids: [...selected],
        remain_ids: review.links.filter(row => row.can_move && !selected.has(row.item.id)).map(row => row.item.id),
        end_lending_ids: assetReplacementEffects(review, selected).ending.map(row => row.id) };
      let stale = false;
      await options.write(async () => {
        requests.remember(request_id);
        try {
          const result = await options.change(command);
          if (result.id !== asset.id) throw new Error('Missing replacement confirmation.');
          requests.forget(request_id);
          return result;
        } catch (cause) {
          const error = classifyRpcError(cause);
          if (error.connectionCaused || error.kind === 'cancelled' || error.code === 'unavailable' || !error.code) {
            pending = request_id;
            message = 'The server did not confirm this replacement. Checking confirms the saved changes or stops a request that has not arrived.';
          } else {
            requests.forget(request_id);
            stale = error.code === 'resource_changed';
            message = error.copy;
          }
        }
      });
      if (!active()) return;
      if (stale) return load(false, message);
    }
    paint();
    focus(notice);
  }

  pair.hidden = grid.hidden = true;
  entry.append(actions);
  updatePicker();
  return { save, picker, pending: () => !!pending, refresh: async () => {
    if (!choosing && !pending) await load(false);
  } };
}
