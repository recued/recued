import type { AssetContentsCheck, AssetContentsCheckRequest, AssetContentsFinding, AssetContentsReview, YoursAssetDamageReport, YoursCommandResult, YoursKitReturnReview } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { lendingDatesWords } from './asset-lending-block.js';
import { createDamageFields, type RepairPhotoPicker } from './asset-repair-hold.js';
import { yoursCalendarDate, yoursDateTime } from './yours-dates.js';

export const contentsOutcomeLabel = {
  found: 'Found',
  missing: 'Missing',
  on_loan: 'On loan',
} satisfies Record<AssetContentsCheck['parts'][number]['outcome'], string>;

export const contentsFindings = (doc: Document, check: AssetContentsCheck): HTMLUListElement => {
  const list = doc.createElement('ul');
  for (const part of check.parts) {
    const row = doc.createElement('li');
    row.textContent = `${part.name} · ${contentsOutcomeLabel[part.outcome]}`;
    list.append(row);
  }
  return list;
};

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

export const openAssetContentsCheck = (doc: Document, options: {
  asset: { id: string; name: string };
  review: AssetContentsReview;
  returning?: YoursKitReturnReview;
  signal: AbortSignal;
  reload: () => Promise<{ name: string; review?: AssetContentsReview; returning?: YoursKitReturnReview } | undefined>;
  repairPhotos?: RepairPhotoPicker;
  save: (input: AssetContentsCheckRequest, returning?: YoursKitReturnReview, repair?: YoursAssetDamageReport) => Promise<YoursCommandResult>;
}): Promise<YoursCommandResult | null> => {
  const loanId = options.returning?.loan_id;
  let returning = options.returning;
  const ui = createFilePickerDialog<YoursCommandResult>(doc, loanId ? 'Return kit' : 'Check contents', options.signal);
  const kitName = doc.createElement('strong');
  kitName.textContent = options.asset.name;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const parts = doc.createElement('div');
  parts.className = 'file-options';
  const bookings = doc.createElement('section');
  bookings.setAttribute('aria-label', 'Affected reservations');
  bookings.hidden = true;
  const action = doc.createElement('button');
  action.type = 'button';
  let review: AssetContentsReview | undefined = options.review;
  let busy = false;
  let needsRefresh = false;
  let pendingCheck: AssetContentsCheckRequest | undefined;
  let pendingRepair: YoursAssetDamageReport | undefined;
  const findings = new Map<string, AssetContentsFinding>();
  const damage = options.returning?.repair_targets === undefined ? undefined : createDamageFields(doc, {
    choosePart: true, targets: [], files: options.repairPhotos, signal: options.signal, changed: () => paintControls(),
  });
  const damageReport = damage ? doc.createElement('details') : undefined;
  if (damageReport && damage) {
    const summary = doc.createElement('summary');
    summary.textContent = 'Report damage';
    damageReport.append(summary, damage.fields);
    damageReport.addEventListener('toggle', () => paintControls());
  }
  const refreshDamageTargets = () => {
    if (!damageReport || !damage) return;
    const targets = returning?.repair_targets ?? [];
    damageReport.hidden = targets.length === 0;
    if (!targets.length) damageReport.open = false;
    damage.setTargets(targets.filter(part => part.id === options.asset.id || findings.get(part.id) === 'found'));
  };

  const hasMissing = () => [...findings.values()].includes('missing');
  const renderBookings = () => {
    bookings.hidden = !returning || !hasMissing();
    bookings.replaceChildren();
    if (bookings.hidden || !returning) return;
    const heading = doc.createElement('h3');
    heading.textContent = 'Affected reservations';
    const list = doc.createElement('ul');
    for (const reservation of returning.reservations) {
      const row = doc.createElement('li');
      const dates = lendingDatesWords({ from_on: reservation.pickup_on, through_on: reservation.due_on });
      row.textContent = `Reserved for ${reservation.borrower.name ?? 'a contact no longer on file'} · ${dates}`;
      list.append(row);
    }
    const empty = doc.createElement('p');
    empty.textContent = 'No upcoming reservations.';
    const consequence = doc.createElement('p');
    consequence.textContent = returning.lending_paused
      ? 'Lending is paused.'
      : 'Returning this kit with missing parts pauses lending until you verify its contents and resume.';
    bookings.append(heading, returning.reservations.length ? list : empty, consequence);
  };

  const paintControls = (): void => {
    const label = loanId
      ? (damageReport?.open || hasMissing() && !returning?.lending_paused ? 'Return and pause lending' : 'Record return')
      : 'Save check';
    action.textContent = busy ? (needsRefresh ? 'Refreshing…' : 'Saving…')
      : needsRefresh ? (loanId ? 'Refresh return' : 'Refresh parts') : pendingCheck ? 'Retry save' : label;
    action.disabled = busy || (!needsRefresh && (!review || review.parts.some(part => !part.loan && !findings.has(part.id))
      || !!damageReport?.open && !pendingCheck && !damage?.read()));
    ui.cancel.disabled = busy;
    const locked = busy || needsRefresh || pendingCheck !== undefined;
    for (const fieldset of parts.querySelectorAll('fieldset')) fieldset.disabled = locked;
    if (damage) damage.fields.disabled = locked;
  };
  const renderParts = (): void => {
    parts.replaceChildren();
    findings.clear();
    refreshDamageTargets();
    renderBookings();
    if (!review) {
      status.textContent = loanId ? 'This loan is no longer available for a return check.' : 'This kit has no parts available to check.';
      return;
    }
    status.textContent = !review.parts.length ? 'There are no parts on the kit’s current list. Save the check to confirm.'
      : review.parts.some(part => !part.loan) ? 'Mark each available part as Found or Missing.' : '';
    for (const [index, part] of review.parts.entries()) {
      if (part.loan) {
        const row = doc.createElement('div');
        const name = doc.createElement('strong');
        name.textContent = part.name;
        row.append(name, part.loan.due_on ? ` · On loan, due back ${yoursCalendarDate(part.loan.due_on)}` : ' · On loan');
        parts.append(row);
        continue;
      }
      const fieldset = doc.createElement('fieldset');
      const legend = doc.createElement('legend');
      legend.textContent = part.name;
      const choices = doc.createElement('div');
      choices.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px 18px';
      for (const outcome of ['found', 'missing'] as const) {
        const label = doc.createElement('label');
        const radio = doc.createElement('input');
        radio.type = 'radio';
        radio.name = `contents-part-${index}`;
        radio.value = outcome;
        radio.addEventListener('change', () => {
          findings.set(part.id, outcome);
          refreshDamageTargets();
          renderBookings();
          paintControls();
        });
        label.append(radio, contentsOutcomeLabel[outcome]);
        choices.append(label);
      }
      fieldset.append(legend, choices);
      parts.append(fieldset);
    }
  };

  const performAction = async (): Promise<void> => {
    if (action.disabled) return;
    busy = true;
    status.textContent = needsRefresh ? 'Refreshing kit parts…' : loanId ? 'Saving return…' : 'Saving contents check…';
    status.focus();
    paintControls();
    try {
      if (needsRefresh) {
        const latest = await options.reload();
        if (!ui.alive()) return;
        kitName.textContent = latest?.name ?? options.asset.name;
        returning = latest?.returning?.loan_id === loanId ? latest?.returning : undefined;
        review = loanId ? returning?.contents : latest?.review;
        needsRefresh = false;
        renderParts();
      } else if (review) {
        // A transport failure can lose the acknowledgment after the write. Resend
        // the same observation and identifier so the server can return its receipt.
        if (!pendingCheck) {
          const request_id = globalThis.crypto.randomUUID();
          const report = damageReport?.open ? damage?.read() : undefined;
          pendingCheck = { asset_id: options.asset.id, request_id, expected_revision: review.revision,
            findings: [...findings].map(([part_id, outcome]) => ({ part_id, outcome })) };
          pendingRepair = report ? { ...report, request_id } : undefined;
        }
        const saved = await options.save(pendingCheck, returning, pendingRepair);
        if (ui.alive()) ui.close(saved);
      }
    } catch (error) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(error);
      if (failure.code === 'resource_changed') needsRefresh = true;
      if (!failure.connectionCaused && failure.code !== null) {
        pendingCheck = undefined;
        pendingRepair = undefined;
      }
      status.textContent = failure.copy;
    } finally {
      busy = false;
      if (ui.alive()) paintControls();
    }
  };

  action.addEventListener('click', () => { void performAction(); });
  ui.body.append(kitName, status, parts, bookings);
  if (damageReport) ui.body.append(damageReport);
  renderParts();
  paintControls();
  ui.actions.append(action);
  ui.show();
  if (ui.alive()) ui.cancel.focus();
  return ui.result;
};
