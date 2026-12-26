import type {
  Asset, AssetCheckIdentity, AssetContentsFinding, AssetContentsReview, YoursAssetLoan, YoursCommand, YoursCommandResult,
  YoursKitReturnReview, AssetContentsCheck,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { contentsFindings, contentsOutcomeLabel, equipmentName, equipmentTag, returnSummary } from './asset-contents-review.js';
import { createDamageFields, type RepairPhotoPicker } from './asset-repair-hold.js';
import type { AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { returnDateWords, yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

export const openReturnContentsCheck = async (doc: Document, options: {
  signal: AbortSignal;
  read: () => Promise<AssetContentsCheck | undefined>;
}): Promise<void> => {
  const ui = createFilePickerDialog<never>(doc, 'Return contents check', options.signal);
  ui.cancel.textContent = 'Close';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Loading contents check…';
  ui.body.append(status);
  ui.show();
  if (!ui.alive()) return;
  try {
    const check = await options.read();
    if (!ui.alive()) return;
    if (!check) {
      status.textContent = 'This contents check is no longer available.';
      return;
    }
    const time = doc.createElement('time');
    time.textContent = yoursDateTime(check.checked_at);
    time.dateTime = new Date(check.checked_at).toISOString();
    ui.body.replaceChildren(time, contentsFindings(doc, check));
  } catch (cause) {
    if (ui.alive()) status.textContent = classifyRpcError(cause).copy;
  }
};

type Submit = Extract<YoursCommand, { action: 'asset.check_contents' | 'asset.return_with_check' }>;
type Report = { target: AssetCheckIdentity; input: ReturnType<typeof createDamageFields> };
interface Options {
  form: HTMLFormElement;
  asset: Asset;
  review: AssetContentsReview;
  returning?: YoursKitReturnReview;
  loan?: YoursAssetLoan;
  /** The server's own day. */
  today?: string;
  repairPhotos?: RepairPhotoPicker;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  dirty(value: boolean): void;
  close(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

const sameItem = (a: AssetCheckIdentity | undefined, b: AssetCheckIdentity) =>
  a?.id === b.id && a.created_at === b.created_at && a.name === b.name && a.serial_number === b.serial_number;
const button = (host: HTMLElement, text: string, run: () => void) => {
  const control = node(host, 'button', 'yours-quiet', text);
  control.type = 'button';
  control.addEventListener('click', run);
  return control;
};
const reveal = (item: HTMLElement) => {
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: 'nearest' });
};

export function mountAssetContentsCheck(options: Options) {
  const { form, asset, requests, rpc, active } = options;
  const doc = form.ownerDocument;
  const abort = new AbortController();
  const loanId = options.returning?.loan_id;
  let { review, returning, loan } = options;
  let report: Report | undefined;
  let confirming = false;
  let stale = false;
  let saving = false;
  let reading = false;
  let pending: Submit | undefined;
  const findings = new Map<string, AssetContentsFinding>();
  form.dataset.yoursContents = '';
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  const notice = node(form, 'div', 'kit-notice');
  const status = node(notice, 'p', 'kit-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const grid = node(form, 'div', 'kit-grid');
  const main = node(grid, 'div', 'kit-panel');
  const side = node(grid, 'div', 'kit-panel kit-side');
  const summary = node(side, 'div', 'kit-summary');
  const actions = node(side, 'div', 'kit-actions');
  const submit = node(actions, 'button', 'yours-primary');
  submit.type = 'submit';
  const edit = button(actions, 'Edit findings', () => { confirming = false; draw(); reveal(heading); });
  const retry = button(actions, 'Retry save', () => { void save(true); });
  const leave = button(actions, 'Cancel', () => {
    if (saving) return;
    if (!pending && (report || findings.size) && !doc.defaultView?.confirm('Discard these unsaved changes?')) return;
    options.close();
  });
  let progress: HTMLElement;
  let warning: HTMLElement | undefined;
  const choices = new Map<string, HTMLButtonElement>();
  const currentTarget = () => returning?.repair_targets?.find(item => item.id === report?.target.id);
  const problem = () => {
    if (!report) return '';
    const target = report.target;
    if (!sameItem(currentTarget(), target))
      return 'This item changed or is no longer eligible. Remove the original report before choosing an item again.';
    if (target.id === asset.id || findings.get(target.id) === 'found') return '';
    return findings.has(target.id) ? 'Mark this item Found or remove its damage report.'
      : 'Check this item again. The damage report stays with the original item.';
  };
  const update = () => {
    const count = review.parts.filter(part => !part.loan).length;
    progress.textContent = `${findings.size} of ${count} checked`;
    for (const [id, pick] of choices) pick.hidden = !!report || id !== asset.id && findings.get(id) !== 'found';
    const conflict = problem();
    if (warning && warning.textContent !== conflict) warning.textContent = conflict;
    summary.replaceChildren();
    const label = returnSummary(summary, review, findings, returning, conflict ? undefined : report?.target);
    submit.textContent = pending ? (loanId ? 'Check return' : 'Check save')
      : stale ? (loanId ? 'Refresh return' : 'Refresh parts') : confirming ? label : loanId ? 'Review return' : 'Review check';
    submit.disabled = saving || reading || (!pending && !stale && (findings.size !== count || !!conflict || !!report && !report.input.read()));
    edit.hidden = !confirming || !!pending || stale;
    retry.hidden = !pending;
    leave.textContent = pending ? 'Leave and check later' : 'Cancel';
    const host = pending || stale ? notice : side;
    if (actions.parentElement !== host) host.append(actions);
    options.dirty(!pending && (!!report || !!findings.size));
  };

  const draw = () => {
    heading.textContent = confirming ? (loanId ? 'Review return' : 'Review check') : loanId ? 'Return kit' : 'Check contents';
    const kit = review.kit!;
    const items = [kit, ...review.parts];
    main.replaceChildren();
    choices.clear();
    warning = undefined;
    const label = (host: HTMLElement, item: typeof items[number]) => {
      const name = node(host, 'div', 'kit-name');
      node(name, 'strong', '', item.name);
      const tag = equipmentTag(item, items);
      if (tag) node(name, 'code', '', tag);
    };
    const damage = (host: HTMLElement, id: string) => {
      const target = returning?.repair_targets?.find(item => item.id === id);
      if (target && !confirming && !report) {
        const choose = button(host, id === asset.id ? 'Report kit damage' : 'Report damage', () => {
          if (report || stale || saving) return;
          const { id, created_at, name, serial_number } = target;
          const identity = { id, created_at, name, serial_number };
          report = { target: identity, input: createDamageFields(doc, {
            target: identity, files: options.repairPhotos, signal: abort.signal, changed: update,
          }) };
          draw();
          reveal(report.input.description);
        });
        choices.set(id, choose);
      }
      if (report?.target.id !== id) return;
      const { input, target: original } = report;
      const section = node(host, 'div', 'kit-report');
      const title = node(section, 'div', 'kit-bar');
      node(title, 'strong', '', `Damage · ${equipmentName(original, items)}`);
      if (confirming) {
        node(section, 'p', 'kit-note', input.description.value.trim());
        if (input.photo) node(section, 'p', 'yours-muted', `Photo · ${input.photo.filename}`);
        return;
      }
      button(title, 'Remove report', () => {
        report = undefined;
        draw();
        reveal(choices.get(id) ?? heading);
      });
      warning = node(section, 'p', 'kit-warning');
      warning.setAttribute('role', 'status');
      section.append(input.fields);
      node(section, 'span', 'yours-muted', 'One report per return. Remove it to choose another item.');
    };
    const identity = node(main, 'div', 'kit-identity');
    node(identity, 'span', 'kit-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 23 });
    const details = node(identity, 'div', 'kit-details');
    label(details, kit);
    node(details, 'p', 'yours-muted', loan && loanId
      ? `Lent to ${loan.borrower.name ?? 'a contact no longer on file'} · ${loan.due_on ? returnDateWords(loan.due_on, options.today) : 'No due date'}`
      : 'Contents check only');
    damage(identity, asset.id);
    const bar = node(main, 'div', 'kit-bar');
    node(bar, 'h3', '', 'Kit contents');
    progress = node(bar, 'span', 'yours-muted');
    progress.setAttribute('role', 'status');
    if (!review.parts.length) node(main, 'p', 'yours-muted', 'There are no parts on the current list. Save to confirm the empty kit.');
    for (const [index, part] of review.parts.entries()) {
      const row = node(main, 'div', 'kit-part');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', equipmentName(part, items));
      const line = node(row, 'div', 'kit-bar');
      label(line, part);
      if (part.loan) {
        node(line, 'span', 'yours-muted', part.loan.due_on
          ? `On loan, ${returnDateWords(part.loan.due_on, options.today).replace(/^[DO]/u, (first) => first.toLowerCase())}` : 'On loan');
      } else if (confirming) {
        node(line, 'strong', '', contentsOutcomeLabel[findings.get(part.id)!]);
      } else {
        const radios = node(line, 'div', 'kit-options');
        for (const value of ['found', 'missing'] as const) {
          const choice = node(radios, 'label', '');
          const radio = node(choice, 'input', '');
          radio.type = 'radio';
          radio.name = `kit-part-${index}`;
          radio.value = value;
          radio.checked = findings.get(part.id) === value;
          radio.addEventListener('change', () => { findings.set(part.id, value); update(); });
          choice.append(contentsOutcomeLabel[value]);
        }
      }
      damage(row, part.id);
    }
    // Removed parts keep their old report visible until the owner explicitly discards it.
    const originalId = report?.target.id;
    if (originalId && !items.some(item => item.id === originalId)) damage(main, originalId);
    main.inert = stale;
    update();
  };

  const validKit = (value?: AssetContentsReview) =>
    value?.kit?.id === asset.id && value.kit.created_at === asset.created_at;
  const refresh = async (explicit = false) => {
    if (!active() || saving || pending || reading || (stale && !explicit)) return;
    reading = true;
    submit.disabled = true;
    if (explicit) status.textContent = 'Refreshing the kit…';
    try {
      const latest = await rpc.read({ asset_id: asset.id, mark_shown: false });
      if (!active()) return;
      const loans = latest.asset_loans;
      const nextReturn = loanId && loans?.asset_id === asset.id && loans.current?.id === loanId
        && loans.return_review?.loan_id === loanId ? loans.return_review : undefined;
      const next = loanId ? nextReturn?.contents : latest.asset_contents_checks?.review;
      if (!next || !validKit(next)) {
        stale = true;
        main.inert = true;
        status.textContent = loanId ? 'This loan is no longer available for a return check. Go back to the kit.'
          : 'This contents check is no longer available. Go back to the kit.';
      } else if (!explicit) {
        if (next.revision === review.revision && nextReturn?.revision === returning?.revision) return;
        stale = true;
        main.inert = true;
        status.textContent = 'The kit, loan or reservations changed. Refresh before continuing.';
      } else {
        review = next;
        returning = nextReturn;
        loan = loans?.current ?? undefined;
        stale = confirming = false;
        findings.clear();
        status.textContent = 'Updated. Check the parts again.' + (report ? ' Your report is still attached to the original item.' : '');
        draw();
      }
    } catch (error) {
      if (!active()) return;
      status.textContent = classifyRpcError(error).copy;
    } finally {
      reading = false;
      if (active()) {
        update();
        if (explicit) reveal(status);
      }
    }
  };

  const build = (): Submit => {
    const request_id = globalThis.crypto.randomUUID();
    const answers = [...findings].map(([part_id, outcome]) => ({ part_id, outcome }));
    if (!returning) return { action: 'asset.check_contents', asset_id: asset.id, request_id,
      expected_revision: review.revision, findings: answers };
    const repair = report?.input.read();
    return { action: 'asset.return_with_check', id: asset.id, loan_id: returning.loan_id,
      review_revision: returning.revision, request_id, findings: answers,
      ...(report && repair && { reviewed_repair: report.target, repair: { ...repair, request_id } }) };
  };

  const save = async (retrying = false) => {
    if (!active() || saving || reading || grid.hidden || submit.disabled) return;
    if (stale) return refresh(true);
    if (!confirming) {
      confirming = true;
      status.textContent = '';
      draw();
      reveal(heading);
      return;
    }
    saving = true;
    const checking = !!pending && !retrying;
    const command = pending ?? build();
    await options.write(async () => {
      try {
        if (checking) return await requests.check(rpc.change, command.request_id);
        requests.remember(command.request_id);
        const result = await rpc.change(command);
        const receipt = result.contents_resolution;
        if (result.id !== asset.id || receipt?.status !== 'saved' || receipt.check?.id !== command.request_id
          || !sameItem(receipt.check.kit, review.kit!) || receipt.check.returned?.loan_id !== loanId
          || (report ? !sameItem(receipt.check.returned?.repair, report.target) : !!receipt.check.returned?.repair))
          throw new Error('Unconfirmed contents check.');
        if (active()) requests.forget(command.request_id);
        return result;
      } catch (error) {
        if (!active()) return;
        const failure = classifyRpcError(error);
        // After a lost reply, even a rejected retry cannot establish what happened to the first delivery.
        if (!pending && ['resource_changed', 'conflict', 'bad_request', 'file_selection_changed'].includes(failure.code ?? '')) {
          requests.forget(command.request_id);
          stale = failure.code === 'resource_changed' || failure.code === 'conflict';
          confirming = false;
          status.textContent = failure.copy;
        } else {
          pending = command;
          status.textContent = (checking ? 'Couldn’t check this save. ' : 'Save unconfirmed. ')
            + 'Checking finds the original receipt or stops the request if it hasn’t arrived yet.';
        }
        return undefined;
      }
    });
    saving = false;
    if (active()) { draw(); reveal(status); }
  };

  if (validKit(review)) draw();
  else {
    grid.hidden = true;
    status.textContent = 'Update the server and reload to check this kit.';
    button(form, 'Back to kit', options.close);
  }
  return { save, refresh: () => validKit(review) ? refresh() : Promise.resolve(), dispose: () => abort.abort() };
}
