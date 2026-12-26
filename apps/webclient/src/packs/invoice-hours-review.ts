import {
  DAY_MS, RECORDS_MAX_PAGE_SIZE, localDayAsDateOnly,
  type InvoiceHoursApplyRequest, type InvoiceHoursApplyResult, type InvoiceHoursEngagementPage,
  type InvoiceHoursRange, type InvoiceHoursReview, type InvoiceHoursReviewRequest, type InvoiceHoursRow,
  type UnbilledEngagement,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { PACK_REVIEW_MEDIA } from './pack-detail-styles.js';

const dateValue = (day: number) => new Date(day).toISOString().slice(0, 10);
/** The overview and the review form end on the same local calendar day.
 * Only date strings cross the wire. The overview has no lower bound. */
export function invoiceHoursDefaultDates() {
  const today = localDayAsDateOnly(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  return { from: dateValue(today - 29 * DAY_MS), through: dateValue(today) };
}
export const invoiceHoursMoney = (cents: number, currency: string) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(cents / 100);
export const invoiceHoursQuantity = (minutes: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(minutes / 60);
const rate = (amount: number, currency: string) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency, currencyDisplay: 'code', maximumFractionDigits: 12,
}).format(amount);

export function openInvoiceHoursReview(doc: Document, opts: {
  engagements: (input: { cursor?: string }) => Promise<InvoiceHoursEngagementPage>;
  review: (input: InvoiceHoursReviewRequest) => Promise<InvoiceHoursReview>;
  apply: (input: InvoiceHoursApplyRequest) => Promise<InvoiceHoursApplyResult>;
  initial?: UnbilledEngagement;
  onApplied?: () => void;
  pendingHref: string;
  signal: AbortSignal;
}): Promise<'legacy' | 'recipe' | null> {
  const ui = createFilePickerDialog<'legacy' | 'recipe'>(doc, 'Review hours before billing', opts.signal);
  const body = ui.body;
  const dialog = body.parentElement!;
  dialog.setAttribute('data-invoice-hours-review', '');
  const desktop = doc.defaultView?.matchMedia?.(PACK_REVIEW_MEDIA);
  const style = doc.createElement('style');
  style.textContent = `
    [data-invoice-hours-review] form { display:grid; gap:8px; }
    [data-invoice-hours-review] fieldset { margin:0; padding:0; border:0; min-width:0; display:grid; gap:8px; }
    [data-invoice-hours-review] select, [data-invoice-hours-review] input[type=date] {
      min-width:0; font:inherit; border:1px solid var(--border,#888); border-radius:6px;
      padding:6px; background:var(--surface,#fff); color:var(--fg,#222);
    }
    [data-invoice-hours-review] table { width:100%; border-collapse:collapse; text-align:left; }
    [data-invoice-hours-review] td, [data-invoice-hours-review] th { padding:6px 4px; border-bottom:1px solid var(--border,#888); }
    [data-invoice-hours-review] td { vertical-align:top; overflow-wrap:anywhere; }
    [data-invoice-hours-review] th:nth-child(n+3), [data-invoice-hours-review] td:nth-child(n+3) { text-align:right; }
    [data-invoice-hours-review] small { display:block; }
    .invoice-hours-feedback, .invoice-hours-worklist { display:contents; }
    [data-invoice-hours-review] .invoice-hours-selected { flex-basis:100%; text-align:right; margin:0; }
    [data-invoice-hours-review] .file-picker-actions .invoice-hours-feedback { display:grid; flex-basis:100%; gap:6px; }
    [data-invoice-hours-review] :is(.file-picker-actions,.invoice-hours-summary) .invoice-hours-feedback:not(:has(> :not([hidden]):not(:empty))) { display:none; }
    [data-invoice-hours-review] .invoice-hours-feedback [role=alert] { color:var(--danger); }
    [data-invoice-hours-review] :is(.file-picker-actions,.invoice-hours-summary) .invoice-hours-feedback > p { margin:0; }
    [data-invoice-hours-review] :is(.file-picker-actions,.invoice-hours-summary) .invoice-hours-feedback > p:empty { display:none; }

    @media ${PACK_REVIEW_MEDIA} {
      dialog[data-chat-file-picker][data-invoice-hours-review] { width:min(72rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px); }
      dialog[data-invoice-hours-review] > form { flex:none; margin-block-end:12px; }
      [data-invoice-hours-review] fieldset {
        grid-template-columns:minmax(0,1fr) minmax(8rem,10rem) minmax(8rem,10rem) auto auto;
        gap:8px 12px; align-items:end;
      }
      [data-invoice-hours-review] fieldset label { display:grid; gap:4px; min-width:0; }
      [data-invoice-hours-review] fieldset :is(select,input,button) { box-sizing:border-box; width:100%; min-height:40px; margin:0; }
      [data-invoice-hours-review] fieldset select { appearance:none; padding-inline-end:28px; }
      [data-invoice-hours-review] fieldset label:has(>select) { position:relative; }
      [data-invoice-hours-review] fieldset label:has(>select)::after {
        content:""; position:absolute; inset-inline-end:13px; inset-block-end:18px; width:7px; height:7px;
        border:solid currentColor; border-width:0 1px 1px 0; transform:rotate(45deg); pointer-events:none;
      }
      [data-invoice-hours-review] .invoice-hours-more-engagements { grid-column:1; grid-row:2; width:fit-content; }
      [data-invoice-hours-review][data-hours-reviewed] > .file-picker-body:not([hidden]) {
        display:grid; grid-template-columns:minmax(0,1fr) minmax(16rem,28%); align-items:start; gap:16px 20px;
      }
      [data-invoice-hours-review] .invoice-hours-worklist { display:block; min-width:0; }
      [data-invoice-hours-review] table { border-collapse:separate; border-spacing:0; }
      [data-invoice-hours-review] th { position:sticky; inset-block-start:0; z-index:1; background:var(--surface); white-space:nowrap; }
      [data-invoice-hours-review] :is(th,td) { padding:7px 8px; }
      [data-invoice-hours-review] td:nth-child(n+3) { white-space:nowrap; font-variant-numeric:tabular-nums; }
      [data-invoice-hours-review] tbody input { scroll-margin-block-start:3rem; }
      [data-invoice-hours-review] .invoice-hours-summary {
        display:grid; gap:12px; min-width:0; position:sticky; inset-block-start:0; align-self:start;
        padding:14px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
      }
      [data-invoice-hours-review] .invoice-hours-summary :is(h3,dl,dd) { margin:0; }
      [data-invoice-hours-review] .invoice-hours-summary dl { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:6px 12px; }
      [data-invoice-hours-review] .invoice-hours-summary dt { font-weight:600; }
      [data-invoice-hours-review] .invoice-hours-summary .invoice-hours-selected {
        text-align:start; font-weight:600; padding-block-start:12px; border-block-start:1px solid var(--border);
      }
      [data-invoice-hours-review] .invoice-hours-summary button { margin:0; justify-self:start; }
      [data-invoice-hours-review] .invoice-hours-summary > button:not(:disabled) { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
    }
  `;
  dialog.prepend(style);
  const form = doc.createElement('form');
  const fields = doc.createElement('fieldset');
  const engagement = doc.createElement('select');
  const placeholder = doc.createElement('option');
  placeholder.value = ''; placeholder.textContent = 'Choose an engagement'; engagement.append(placeholder);
  engagement.required = true;
  const labeled = (label: string, control: HTMLElement) => {
    const wrap = doc.createElement('label');
    wrap.append(label, control);
    fields.append(wrap);
  };
  labeled('Engagement', engagement);
  const button = (label: string) => {
    const element = doc.createElement('button');
    element.type = 'button'; element.textContent = label;
    return element;
  };
  const moreEngagements = button('Load more engagements');
  moreEngagements.className = 'invoice-hours-more-engagements';
  moreEngagements.hidden = true;
  fields.append(moreEngagements);
  const defaults = invoiceHoursDefaultDates();
  const date = (label: string, value: string) => {
    const input = doc.createElement('input');
    input.type = 'date'; input.value = value; input.required = true;
    labeled(label, input);
    return input;
  };
  const from = date('From', defaults.from);
  const through = date('Through', defaults.through);
  const reviewButton = button('Review hours');
  reviewButton.type = 'submit';
  const recipeOptions = button('Use recipe options');
  recipeOptions.addEventListener('click', () => ui.close('recipe'));
  fields.append(reviewButton, recipeOptions);
  form.append(fields);
  const engagementSummary = doc.createElement('p');
  engagementSummary.hidden = true;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
  const feedback = doc.createElement('div');
  feedback.className = 'invoice-hours-feedback';
  feedback.append(status, error);
  const table = doc.createElement('table');
  table.setAttribute('aria-label', 'Unbilled hours'); table.hidden = true;
  table.innerHTML = '<thead><tr><th scope="col">Select</th><th scope="col">Work</th><th scope="col">Hours</th><th scope="col">Amount</th></tr></thead>';
  const rows = doc.createElement('tbody'); table.append(rows);
  const moreHours = button('Load more hours'); moreHours.hidden = true;
  const worklist = doc.createElement('div');
  worklist.className = 'invoice-hours-worklist';
  worklist.append(table, moreHours);
  const billing = doc.createElement('aside');
  billing.className = 'invoice-hours-summary';
  billing.setAttribute('aria-label', 'Billing summary');
  billing.hidden = true;
  const billingHeading = doc.createElement('h3');
  billingHeading.textContent = 'Billing summary';
  const billingDetails = doc.createElement('dl');
  const billingValue = (label: string) => {
    const name = doc.createElement('dt'); name.textContent = label;
    const value = doc.createElement('dd');
    billingDetails.append(name, value);
    return value;
  };
  const billedClient = billingValue('Client');
  const billedPeriod = billingValue('Period');
  const billedRate = billingValue('Rate');
  billing.append(billingHeading, billingDetails);
  const selectedTotal = doc.createElement('p');
  selectedTotal.setAttribute('aria-live', 'polite'); selectedTotal.hidden = true;
  selectedTotal.className = 'invoice-hours-selected';
  const apply = button('Create pending items'); apply.disabled = true;
  body.append(form, engagementSummary, feedback, worklist, billing);
  ui.actions.append(selectedTotal, apply);

  let busy = false;
  let saving = false;
  let finished = false;
  let actionFeedback = false;
  let pickerPending = !!opts.initial;
  let engagementCursor: string | undefined;
  let hoursCursor: string | undefined;
  let active: { range: InvoiceHoursRange; engagement: InvoiceHoursReview['engagement'] } | null = null;
  let submissionId: string | undefined;
  const selected = new Map<string, InvoiceHoursRow>();
  const checkboxes = new Map<string, HTMLInputElement>();
  const showProblem = (copy: string) => { error.textContent = copy; error.hidden = false; };

  const syncWorkspace = () => {
    const wide = desktop?.matches === true;
    const reviewed = wide && active !== null;
    const current = doc.activeElement;
    const focused = [engagement, from, through, reviewButton, recipeOptions, moreEngagements, apply, error]
      .find(control => control === current);
    const formHost = wide ? dialog : body;
    if (form.parentElement !== formHost) formHost.insertBefore(form, wide ? body : engagementSummary);
    const actionHost = reviewed ? billing : ui.actions;
    if (apply.parentElement !== actionHost) actionHost.insertBefore(apply, reviewed ? null : ui.cancel);
    if (selectedTotal.parentElement !== actionHost) actionHost.insertBefore(selectedTotal, apply);
    const feedbackHost = reviewed ? billing : actionFeedback ? ui.actions : body;
    if (feedback.parentElement !== feedbackHost) {
      feedbackHost.insertBefore(feedback, reviewed ? apply : actionFeedback ? selectedTotal : worklist);
    }
    billing.hidden = !reviewed;
    engagementSummary.hidden = reviewed || !active;
    dialog.toggleAttribute('data-hours-reviewed', reviewed);
    if (focused && focused !== doc.activeElement) focused.focus();
  };

  const sync = () => {
    fields.disabled = busy || finished;
    reviewButton.disabled = !engagement.value;
    ui.cancel.disabled = saving;
    moreEngagements.hidden = !pickerPending && !engagementCursor;
    moreHours.hidden = !hoursCursor;
    moreHours.disabled = busy || finished;
    apply.disabled = busy || !selected.size || finished;
    for (const [id, checkbox] of checkboxes) {
      checkbox.disabled = busy || finished || (selected.size >= RECORDS_MAX_PAGE_SIZE && !selected.has(id));
    }
    const currency = active?.engagement.currency;
    const total = [...selected.values()].reduce((sum, row) => sum + row.amount_cents, 0);
    selectedTotal.hidden = !currency || finished;
    if (currency) {
      selectedTotal.textContent = `${selected.size} selected · ${invoiceHoursMoney(total, currency)}`
        + (selected.size === RECORDS_MAX_PAGE_SIZE ? ' · Selection limit reached' : '');
    }
    syncWorkspace();
  };
  const clearReview = () => {
    active = null; hoursCursor = undefined; submissionId = undefined;
    selected.clear(); checkboxes.clear(); rows.replaceChildren();
    table.hidden = true; engagementSummary.hidden = true;
    status.textContent = '';
  };
  const appendRow = (row: InvoiceHoursRow, currency: string) => {
    if (checkboxes.has(row.id)) return undefined;
    const tr = doc.createElement('tr');
    const choice = tr.insertCell();
    const checked = doc.createElement('input'); checked.type = 'checkbox';
    checked.setAttribute('aria-label', 'Select ' + (row.description || row.task || 'hours') + ' on ' + row.worked_on);
    checkboxes.set(row.id, checked);
    checked.addEventListener('change', () => {
      if (checked.checked) selected.set(row.id, row);
      else selected.delete(row.id);
      submissionId = undefined;
      sync();
    });
    choice.append(checked);
    const work = tr.insertCell();
    work.textContent = row.task || row.description || 'Logged time';
    const details = doc.createElement('small');
    details.textContent = [row.worked_on, row.task ? row.description : ''].filter(Boolean).join(' · ');
    work.append(details);
    tr.insertCell().textContent = invoiceHoursQuantity(row.minutes);
    tr.insertCell().textContent = invoiceHoursMoney(row.amount_cents, currency);
    rows.append(tr);
    return checked;
  };

  const loadEngagements = async (cursor?: string) => {
    if (busy) return;
    actionFeedback = false;
    busy = true; sync(); error.hidden = true;
    status.textContent = 'Loading engagements…';
    try {
      const page = await opts.engagements(cursor ? { cursor } : {});
      if (!ui.alive()) return;
      pickerPending = false;
      engagementCursor = page.next_cursor;
      for (const item of page.engagements) {
        if (Array.from(engagement.options).some(option => option.value === item.id)) continue;
        const option = doc.createElement('option');
        option.value = item.id; option.textContent = item.label + ' · ' + item.client; engagement.append(option);
      }
      status.textContent = engagement.options.length > 1 ? ''
        : engagementCursor ? 'Load more engagements to continue.' : 'Set an hourly rate on a Billable Hours engagement to get started.';
    } catch (cause) {
      if (!ui.alive()) return;
      const problem = classifyRpcError(cause);
      if (problem.code === 'unknown_method') { ui.close('legacy'); return; }
      showProblem(problem.copy);
      status.textContent = '';
      if (engagement.options.length === 1 && !cursor) {
        const retry = button('Retry loading engagements');
        retry.addEventListener('click', () => { retry.remove(); void loadEngagements(); });
        error.append(' ', retry);
      }
    } finally { busy = false; if (ui.alive()) sync(); }
  };

  const loadHours = async (cursor?: string) => {
    if (busy || finished) return;
    const prior = active;
    const range = cursor && prior ? prior.range
      : { engagement_id: engagement.value, from: from.value, through: through.value };
    if (!range.engagement_id || !range.from || !range.through || range.from > range.through) {
      showProblem('Choose an engagement and a start date on or before the end date.');
      return;
    }
    actionFeedback = false;
    if (!cursor) clearReview();
    busy = true; error.hidden = true; sync();
    status.textContent = 'Reading unbilled hours…';
    let nextFocus: HTMLElement = reviewButton;
    try {
      const page = await opts.review({ ...range, ...(cursor ? { cursor } : {}) });
      if (!ui.alive()) return;
      if (cursor && prior?.engagement.revision !== page.engagement.revision) {
        clearReview();
        showProblem('The engagement changed. Review the hours again.');
        return;
      }
      active = { range, engagement: page.engagement };
      hoursCursor = page.next_cursor;
      const chosen = page.engagement;
      const option = engagement.selectedOptions[0];
      if (option) option.textContent = chosen.label + ' · ' + chosen.client;
      const hourly = rate(chosen.rate_per_hour, chosen.currency) + ' per hour';
      engagementSummary.textContent = [chosen.client, chosen.client_contact,
        hourly].filter(Boolean).join(' · ');
      billedClient.textContent = [chosen.client, chosen.client_contact].filter(Boolean).join(' · ');
      billedPeriod.textContent = range.from + ' to ' + range.through;
      billedRate.textContent = hourly;
      const added = page.entries.map(row => appendRow(row, chosen.currency));
      table.hidden = !checkboxes.size;
      status.textContent = checkboxes.size ? '' : hoursCursor ? 'Load more hours to continue.' : 'There are no unbilled hours in these dates.';
      nextFocus = added.find(input => input !== undefined) ?? (hoursCursor ? moreHours : reviewButton);
    } catch (cause) {
      if (ui.alive()) { status.textContent = ''; showProblem(classifyRpcError(cause).copy); }
    } finally {
      busy = false;
      if (ui.alive()) { sync(); nextFocus.focus(); }
    }
  };

  const save = async () => {
    if (busy || finished || !active || !selected.size) return;
    const { range, engagement: reviewedEngagement } = active;
    submissionId ??= crypto.randomUUID();
    const input = { ...range, engagement_revision: reviewedEngagement.revision,
      entries: [...selected.values()].map(({ id, revision }) => ({ id, revision })), request_id: submissionId };
    actionFeedback = true;
    busy = true; saving = true; error.hidden = true; sync();
    status.textContent = 'Creating pending items…';
    try {
      const result = await opts.apply(input);
      if (!ui.alive()) return;
      finished = true;
      actionFeedback = false;
      clearReview();
      form.hidden = true; apply.hidden = true;
      const count = result.items.length;
      status.textContent = `Created ${count} pending ${count === 1 ? 'item' : 'items'} for ${invoiceHoursMoney(result.total_cents, result.currency)}.`;
      const pending = doc.createElement('a');
      pending.textContent = 'View pending items'; pending.href = opts.pendingHref;
      body.append(pending);
      pending.addEventListener('click', () => ui.close());
      ui.cancel.textContent = 'Done';
      pending.focus();
      opts.onApplied?.();
    } catch (cause) {
      if (!ui.alive()) return;
      const problem = classifyRpcError(cause);
      status.textContent = '';
      if (problem.code === 'resource_changed' || problem.code === 'records_conflict') clearReview();
      showProblem(problem.copy);
    } finally {
      busy = false; saving = false;
      if (ui.alive()) {
        sync();
        if (!finished && !error.hidden) (active ? error : reviewButton).focus();
      }
    }
  };

  form.addEventListener('input', () => {
    actionFeedback = false;
    clearReview(); error.hidden = true; sync();
  });
  form.addEventListener('submit', event => { event.preventDefault(); void loadHours(); });
  moreEngagements.addEventListener('click', () => { void loadEngagements(engagementCursor); });
  moreHours.addEventListener('click', () => { if (hoursCursor) void loadHours(hoursCursor); });
  apply.addEventListener('click', () => { void save(); });
  desktop?.addEventListener('change', syncWorkspace);
  ui.signal.addEventListener('abort', () => desktop?.removeEventListener('change', syncWorkspace), { once: true });
  ui.show();
  if (ui.alive() && opts.initial) {
    // The engagement may be beyond the first picker page. Open its live
    // review directly, keeping every row unselected until the owner checks it.
    const initial = opts.initial;
    const option = doc.createElement('option');
    option.value = initial.engagement_id; option.textContent = initial.label + ' · ' + initial.client;
    engagement.append(option); engagement.value = initial.engagement_id;
    from.value = initial.from; through.value = initial.through;
    void loadHours();
  } else if (ui.alive()) void loadEngagements();
  return ui.result;
}
