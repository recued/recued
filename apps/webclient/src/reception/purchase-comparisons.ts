import type {
  PurchaseComparison, PurchaseComparisonChange, PurchaseComparisonChangeResult, PurchaseComparisonPage,
  PurchaseComparisonRead, PurchaseComparisonTerms, PurchaseRequest, QuoteCompletionDeliverableSelection,
  SupplierQuote, SupplierQuoteTerms,
} from '@recued/contracts';
import { customerDayText, exactAmountText, localDayAsDateOnly } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog, openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeSourceRecordAddress } from '../shell/route.js';

export interface PurchaseComparisonCallers {
  list(input: PurchaseComparisonRead): Promise<PurchaseComparisonPage>;
  change(input: PurchaseComparisonChange): Promise<PurchaseComparisonChangeResult>;
}

type QuoteSource = { filename: string; selection?: QuoteCompletionDeliverableSelection; origin?: PurchaseRequest['origin'] };
type EmailQuote = QuoteSource & { supplier: string; supplier_email: string };
type View = 'list' | 'terms' | 'comparison' | 'offer' | 'choose';
type QuoteReturn = { id: string; action: 'edit-offer' | 'choose'; scrollTop: number };
const comparisonTitle = 'Compare supplier quotes';
const comparisonDesktop = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const offerDefaults = (emailQuote?: EmailQuote): SupplierQuoteTerms => ({
  supplier: emailQuote?.supplier ?? '', supplier_email: emailQuote?.supplier_email ?? '', quoted_total: '',
  freight: { kind: 'unknown' }, delivery_on: null, valid_through: null, scope: 'unconfirmed', quoted_scope: '',
});
const localDay = (at = Date.now()): string =>
  new Date(localDayAsDateOnly(at, Intl.DateTimeFormat().resolvedOptions().timeZone)).toISOString().slice(0, 10);
const field = (label: string, key: string, value: string, attributes = '') =>
  `<label>${label}<input name="${key}" value="${e(value)}" ${attributes}></label>`;
const option = (value: string, label: string, selected: string) =>
  `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;

export const openPurchaseComparisons = (opts: {
  document: Document; job: { id: string; label: string }; callers: PurchaseComparisonCallers;
  files?: ChatFileListCaller; preview?: FilePreviewCallers; emailQuote?: EmailQuote; signal: AbortSignal;
}): Promise<string | null> => {
  const { document: doc, job, callers } = opts;
  const ui = createFilePickerDialog<string>(doc, comparisonTitle, opts.signal);
  ui.cancel.textContent = 'Close';
  const dialog = ui.body.parentElement!;
  dialog.setAttribute('data-purchase-comparison', '');
  const desktop = doc.defaultView?.matchMedia?.(comparisonDesktop);
  const style = doc.createElement('style');
  style.textContent = `
dialog[data-chat-file-picker][data-purchase-comparison] { width:min(820px,calc(100vw - 24px)); }
[data-purchase-comparison] label { display:grid; gap:4px; }
[data-purchase-comparison] input, [data-purchase-comparison] textarea {
  min-width:0; padding:8px; border:1px solid var(--border,#888); border-radius:6px;
  background:var(--surface,#fff); color:var(--fg,#222); font:inherit; box-sizing:border-box;
}
[data-purchase-comparison] fieldset { min-width:0; padding:0; margin:0; border:0; }
[data-purchase-comparison] ul { padding:0; list-style:none; }
[data-purchase-comparison] h3 { margin:0 0 8px; }
[data-purchase-comparison] h4 { margin:0 0 8px; }
.purchase-offers { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr)); gap:12px; }
.purchase-offers > li { border:1px solid var(--border,#888); border-radius:8px; padding:12px; }
.purchase-offers dl { display:grid; grid-template-columns:minmax(5rem,auto) 1fr; gap:4px 10px; }
.purchase-offers dd { margin:0; }
.purchase-offer-warning { color:var(--fg,#222); font-weight:600; }
.purchase-comparison-offers, .purchase-choice, .purchase-choice-summary { display:contents; }
.purchase-quote-table { width:100%; table-layout:fixed; border-spacing:0; margin-block:12px 0; }
.purchase-quote-table th, .purchase-quote-table td {
  box-sizing:border-box; padding:8px 10px; text-align:start; vertical-align:top; border-block-end:1px solid var(--border);
}
.purchase-quote-table th[scope=col] { position:sticky; inset-block-start:0; z-index:1; background:var(--surface); }
.purchase-quote-table th[scope=col]:nth-child(1) { width:18%; }
.purchase-quote-table th[scope=col]:nth-child(2) { width:15%; }
.purchase-quote-table th[scope=col]:nth-child(3) { width:14%; }
.purchase-quote-table th[scope=col]:nth-child(4) { width:23%; }
.purchase-quote-table th[scope=col]:nth-child(5) { width:12%; }
.purchase-quote-table th[scope=col]:nth-child(6) { width:18%; }
.purchase-quote-table th[scope=row] { font-weight:400; }
.purchase-quote-table small { display:block; margin-block-start:2px; color:var(--fg-muted); }
.purchase-quote-table details { margin-block-start:4px; }
.purchase-quote-table summary { width:fit-content; cursor:pointer; color:var(--accent); }
.purchase-quote-table :is(button, summary, a) { scroll-margin-block-start:3rem; }
.purchase-quote-actions { display:flex; flex-wrap:wrap; align-items:flex-start; gap:4px; }
.purchase-quote-table .purchase-quote-actions button { margin:0; padding-inline:9px; }
.purchase-quote-table [data-quote-action=choose]:not(:disabled) {
  background:var(--accent); border-color:var(--accent); color:var(--on-accent);
}
@media ${comparisonDesktop} {
  dialog[data-chat-file-picker][data-purchase-comparison]:is([data-purchase-comparison-view=comparison], [data-purchase-comparison-view=choose]) {
    width:min(72rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px);
  }
  .purchase-choice { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); align-items:start; gap:20px; margin-block:12px 2px; }
  .purchase-choice-summary { display:block; padding:12px 16px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); }
  .purchase-choice-summary p { margin:0; }
  .purchase-choice-summary p + p { margin-block-start:8px; }
  [data-purchase-comparison] .purchase-choice fieldset.file-options { margin:0; }
  [data-purchase-comparison] .purchase-choice label { display:grid; gap:4px; }
  .purchase-choice :is(input, textarea) { width:100%; }
  .purchase-choice textarea { resize:vertical; }
  [data-purchase-comparison-view=choose] .file-picker-actions button[type=submit]:not(:disabled) {
    background:var(--accent); border-color:var(--accent); color:var(--on-accent);
  }
}
`;
  dialog.prepend(style);
  const footer = doc.createElement('div');
  footer.style.display = 'contents';
  ui.actions.append(footer);
  const formId = 'purchase-comparison-' + crypto.randomUUID();
  const comparisons = new Map<string, PurchaseComparison>();
  let mode: View = 'list';
  let selected: PurchaseComparison | undefined;
  let after: string | undefined;
  let emailQuote = opts.emailQuote;
  let comparisonId = '';
  let editTerms: PurchaseComparisonTerms = { description: '', currency: '', needed_on: '' };
  let editOffer: SupplierQuoteTerms = offerDefaults();
  let offerId = '';
  let source: QuoteSource | undefined;
  let approver = '';
  let reason = '';
  let busy = false;
  let error = '';
  let stale = false;
  let listLoaded = false;
  let quoteReturn: QuoteReturn | undefined;
  const openSources = new Set<string>();

  const button = (action: string, label: string, id?: string, disabled = false, ariaLabel?: string) =>
    `<button type="button" data-quote-action="${action}"${id ? ` data-id="${e(id)}"` : ''}
      ${ariaLabel ? ` aria-label="${e(ariaLabel)}"` : ''}${disabled || busy ? ' disabled' : ''}>${label}</button>`;
  const submit = (label: string, disabled = false) =>
    `<button type="submit" form="${formId}"${disabled || busy ? ' disabled' : ''}>${label}</button>`;
  const form = (markup: string) =>
    `<form id="${formId}"><fieldset class="file-options"${busy ? ' disabled' : ''}>${markup}</fieldset></form>`;
  const canChoose = (offer: SupplierQuote, comparison: PurchaseComparison) =>
    comparison.offers.length > 1 && offer.quote_available && offer.delivered_total !== null && offer.scope !== 'unconfirmed';
  const open = (next: View) => {
    quoteReturn = desktop?.matches && mode === 'comparison' && (next === 'choose' || next === 'offer')
      && selected?.offers.some(offer => offer.id === offerId)
      ? { id: offerId, action: next === 'choose' ? 'choose' : 'edit-offer', scrollTop: ui.body.scrollTop }
      : undefined;
    mode = next;
    ui.body.scrollTop = 0;
    error = '';
    stale = false;
  };

  const startTerms = (comparison?: PurchaseComparison) => {
    selected = comparison;
    comparisonId = comparison?.id ?? 'pcmp_' + crypto.randomUUID();
    editTerms = comparison ? { ...comparison.terms } : { description: '', currency: '', needed_on: '' };
    open('terms');
  };
  const startOffer = (offer?: SupplierQuote) => {
    offerId = offer?.id ?? crypto.randomUUID();
    editOffer = offer ? { ...offer } : offerDefaults(emailQuote);
    source = offer ? { filename: offer.quote.filename, origin: offer.origin } : emailQuote;
    open('offer');
  };
  const shownComparison = (comparison: PurchaseComparison, useEmail = false) => {
    comparisons.set(comparison.id, comparison);
    if (selected?.id !== comparison.id) openSources.clear();
    selected = comparison;
    if (useEmail && emailQuote && !comparison.decision) startOffer();
    else open('comparison');
  };
  const quoteFacts = (offer: SupplierQuote, comparison: PurchaseComparison) => {
    const { currency, needed_on } = comparison.terms;
    const late = !!offer.delivery_on && offer.delivery_on > needed_on;
    const expired = !!offer.valid_through && offer.valid_through < localDay(comparison.decision?.recorded_at);
    const freight = offer.freight.kind === 'extra' ? ` · Freight ${e(exactAmountText(offer.freight.amount, currency))}`
      : offer.freight.kind === 'included' ? ' · Freight included or none' : ' · Freight unconfirmed';
    return {
      late, expired,
      total: offer.delivered_total === null ? 'Unknown' : e(exactAmountText(offer.delivered_total, currency)),
      quoted: e(exactAmountText(offer.quoted_total, currency)) + freight,
      arrival: e(customerDayText(offer.delivery_on ?? 'Unconfirmed')) + (late ? ' <span class="purchase-offer-warning">· After needed-by date</span>' : ''),
      validity: e(customerDayText(offer.valid_through ?? 'Unconfirmed')) + (expired ? ' <span class="purchase-offer-warning">· Expired</span>' : ''),
      scope: offer.scope === 'matches' ? 'Matches purchase scope'
        : offer.scope === 'different' ? `<strong>Different scope</strong> · ${e(offer.quoted_scope)}` : 'Unconfirmed',
      source: e(offer.quote.filename) + (offer.quote_available
        ? ` · ${e(formatClientDateTime(offer.quote.version_saved_at))}` : ' · Unavailable'),
    };
  };
  const sourceEmail = (offer: SupplierQuote) => offer.origin
    ? `<p><a href="${e(serializeSourceRecordAddress({ tab: 'mail', collectionSlug: offer.origin.slug, recordId: offer.origin.record_id }))}">Original supplier email</a></p>`
    : '';
  const offerActions = (offer: SupplierQuote, comparison: PurchaseComparison) => {
    if (comparison.decision) return '';
    const edit = button('edit-offer', 'Edit quote', offer.id, false, 'Edit quote from ' + offer.supplier);
    const use = button('choose', 'Use quote', offer.id, !canChoose(offer, comparison), 'Use quote from ' + offer.supplier);
    return desktop?.matches ? use + edit : edit + use;
  };
  const offerCard = (offer: SupplierQuote, comparison: PurchaseComparison): string => {
    const facts = quoteFacts(offer, comparison);
    const selectedOffer = comparison.decision?.offer_id === offer.id;
    return `<li data-purchase-offer-id="${e(offer.id)}">
      <h4>${e(offer.supplier)}${selectedOffer ? ' · Selected' : ''}</h4>
      <dl>
        <dt>Delivered total</dt><dd>${facts.total}</dd>
        <dt>Quoted total</dt><dd>${facts.quoted}</dd>
        <dt>Promised arrival</dt><dd>${facts.arrival}</dd>
        <dt>Valid through</dt><dd>${facts.validity}</dd>
        <dt>Scope</dt><dd>${facts.scope}</dd>
        <dt>Saved quote</dt><dd>${facts.source}</dd>
      </dl>
      ${sourceEmail(offer)}
      ${offerActions(offer, comparison)}
    </li>`;
  };
  const offerTable = (comparison: PurchaseComparison): string => `
    <table class="purchase-quote-table" aria-label="Supplier quotes">
      <thead><tr><th scope="col">Supplier</th><th scope="col">Delivered total</th><th scope="col">Promised arrival</th>
        <th scope="col">Scope</th><th scope="col">Valid through</th>${comparison.decision ? '' : '<th scope="col">Actions</th>'}</tr></thead>
      <tbody>${comparison.offers.map(offer => {
        const facts = quoteFacts(offer, comparison);
        const chosen = comparison.decision?.offer_id === offer.id;
        return `<tr data-purchase-offer-id="${e(offer.id)}">
          <th scope="row"><strong>${e(offer.supplier)}</strong>${chosen ? '<small>Selected</small>' : ''}
            <details data-quote-source="${e(offer.id)}"${openSources.has(offer.id) ? ' open' : ''}>
              <summary>Quote source${offer.quote_available ? '' : ' unavailable'}</summary>
              <small>${facts.source}</small>${sourceEmail(offer)}
            </details>
          </th>
          <td><strong>${facts.total}</strong><small>Quoted ${facts.quoted}</small></td>
          <td>${facts.arrival}</td><td>${facts.scope}</td><td>${facts.validity}</td>
          ${comparison.decision ? '' : `<td><div class="purchase-quote-actions">${offerActions(offer, comparison)}</div></td>`}
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  const renderOffers = (comparison: PurchaseComparison) => desktop?.matches ? offerTable(comparison)
    : `<ul class="purchase-offers" aria-label="Supplier quotes">${comparison.offers.map(offer => offerCard(offer, comparison)).join('')}</ul>`;
  const findOfferRow = (id: string) => [...ui.body.querySelectorAll<HTMLElement>('[data-purchase-offer-id]')]
    .find(row => row.dataset.purchaseOfferId === id);
  const focusQuote = (control?: HTMLElement | null) => {
    const target = control ?? ui.body.querySelector<HTMLElement>('h3');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  };
  const syncOffers = () => {
    const host = ui.body.querySelector('.purchase-comparison-offers');
    if (!selected || !host) return;
    const active = doc.activeElement;
    const id = active && host.contains(active)
      ? active.closest<HTMLElement>('[data-purchase-offer-id]')?.dataset.purchaseOfferId : undefined;
    const action = active?.getAttribute('data-quote-action');
    const scroll = ui.body.scrollTop;
    host.innerHTML = renderOffers(selected);
    ui.body.scrollTop = scroll;
    if (id) focusQuote(findOfferRow(id)?.querySelector<HTMLElement>(action
      ? `[data-quote-action="${action}"]:not(:disabled)` : 'summary, a, [data-quote-action=edit-offer]:not(:disabled)'));
  };
  const paint = (focus?: string) => {
    if (!ui.alive()) return;
    dialog.dataset.purchaseComparisonView = mode;
    const scroll = ui.body.scrollTop;
    const status = error ? `<p role="alert" tabindex="-1">${e(error)}</p>`
      : busy ? '<p role="status">Working…</p>' : '';
    let body = '';
    let actions = '';
    if (mode === 'list') {
      body = `<h3 tabindex="-1">${e(job.label)}</h3>
        ${emailQuote ? `<p>${emailQuote.origin ? 'Quote from Mail' : 'Selected quote'} · ${e(emailQuote.filename)}</p>` : ''}
        ${listLoaded && !comparisons.size ? '<p>No quote comparisons yet.</p>' : ''}
        <ul>${[...comparisons.values()].map(comparison => `<li><strong>${e(comparison.terms.description)}</strong>
          <span> · ${comparison.offers.length} ${comparison.offers.length === 1 ? 'quote' : 'quotes'}</span>
          ${comparison.decision ? '<span> · Purchase request created</span>' : ''}
          ${button('open', 'View comparison', comparison.id, false, 'View comparison for ' + comparison.terms.description)}</li>`).join('')}</ul>
        ${after ? button('more', 'Load more comparisons') : ''}${error && !listLoaded ? button('list', 'Retry') : ''}`;
      actions = button('new', 'New comparison');
    } else if (mode === 'terms') {
      body = `<h3 tabindex="-1">${selected ? 'Edit purchase scope' : 'New comparison'}</h3>` + form(`
        <label>Purchase scope<textarea name="description" required rows="3" maxlength="340">${e(editTerms.description)}</textarea></label>
        ${field('Currency code', 'currency', editTerms.currency, 'required maxlength="3" pattern="[A-Za-z]{3}"' + (selected?.offers.length ? ' readonly' : ''))}
        ${field('Needed by', 'needed_on', editTerms.needed_on, 'required type="date"')}`);
      actions = button('back', 'Back') + submit('Save comparison');
    } else if (mode === 'comparison' && selected) {
      const comparison = selected;
      body = `<h3 tabindex="-1">${e(comparison.terms.description)}</h3>
        <p>Needed by ${e(customerDayText(comparison.terms.needed_on))} · ${e(comparison.terms.currency)}</p>
        ${comparison.decision ? `<p><strong>Purchase request created</strong>${comparison.decision.reason
          ? ' · ' + e(comparison.decision.reason) : ''}</p>` : ''}
        ${comparison.offers.length ? `<div class="purchase-comparison-offers">${renderOffers(comparison)}</div>`
          : '<p>Add quotes for the same purchase scope to compare the delivered cost and promised arrival.</p>'}
        ${comparison.offers.length === 1 ? '<p>Add a second quote to compare.</p>' : ''}`;
      actions = button('list', 'All comparisons') + (comparison.decision
        ? button('request', 'View purchase request', comparison.decision.request_id)
        : button('edit-terms', 'Edit scope') + button('add-offer', 'Add quote'));
    } else if (mode === 'offer' && selected) {
      const freight = editOffer.freight;
      const edit = selected.offers.some(offer => offer.id === offerId);
      body = `<h3 tabindex="-1">${edit ? 'Edit supplier quote' : 'Add supplier quote'}</h3>` + form(`
        ${field('Supplier', 'supplier', editOffer.supplier, 'required maxlength="100"')}
        ${field('Supplier email', 'supplier_email', editOffer.supplier_email, 'required type="email" maxlength="254"')}
        ${field('Quoted total (' + e(selected.terms.currency) + ')', 'quoted_total', editOffer.quoted_total, 'required inputmode="decimal" maxlength="14"')}
        <label>Freight<select name="freight">
          ${option('unknown', 'Unconfirmed', freight.kind)}
          ${option('included', 'Included or none', freight.kind)}
          ${option('extra', 'Quoted separately', freight.kind)}
        </select></label>
        <div data-extra-freight${freight.kind === 'extra' ? '' : ' hidden'}>${field('Extra freight', 'freight_amount',
          freight.kind === 'extra' ? freight.amount : '', 'inputmode="decimal" maxlength="14"' + (freight.kind === 'extra' ? ' required' : ' disabled'))}</div>
        ${field('Promised arrival', 'delivery_on', editOffer.delivery_on ?? '', 'type="date"')}
        ${field('Valid through', 'valid_through', editOffer.valid_through ?? '', 'type="date"')}
        <label>Quoted scope<select name="scope">
          ${option('unconfirmed', 'Unconfirmed', editOffer.scope)}
          ${option('matches', 'Matches purchase scope', editOffer.scope)}
          ${option('different', 'Different scope', editOffer.scope)}
        </select></label>
        <label data-different-scope${editOffer.scope === 'different' ? '' : ' hidden'}>What did the supplier quote?
          <textarea name="quoted_scope" maxlength="340" rows="3"${editOffer.scope === 'different' ? ' required' : ' disabled'}>${e(editOffer.quoted_scope)}</textarea></label>
        <div><strong>Saved quote</strong> · ${e(source?.filename ?? 'Choose a file')}
          ${opts.files ? button('file', source ? 'Change saved quote' : 'Choose from Files') : ''}</div>`);
      actions = button('back', 'Back') + (edit ? button('remove', 'Remove quote') : '') + submit('Save quote', !source);
    } else if (mode === 'choose' && selected) {
      const offer = selected.offers.find(item => item.id === offerId)!;
      const facts = quoteFacts(offer, selected);
      body = `<h3 tabindex="-1">Use quote from ${e(offer.supplier)}</h3>
        <div class="purchase-choice"><div class="purchase-choice-summary">
          <p>${facts.total} · ${e(offer.quote.filename)}</p>
          <p>Promised arrival ${e(customerDayText(offer.delivery_on ?? 'unconfirmed'))} · Needed by ${e(customerDayText(selected.terms.needed_on))}
            ${facts.late ? '<strong class="purchase-offer-warning">· After needed-by date</strong>' : ''}</p>
          ${facts.expired ? `<p><strong class="purchase-offer-warning">Expired</strong> · Valid through ${e(customerDayText(offer.valid_through!))}</p>` : ''}
          ${offer.scope === 'different' ? `<p>${facts.scope}</p>` : ''}
        </div>` + form(`
        ${field('Approver email', 'approver_email', approver, 'required type="email" maxlength="254"')}
        <label>Reason for choosing<textarea name="reason" maxlength="500" rows="3">${e(reason)}</textarea></label>`) + '</div>';
      actions = button('back', 'Back') + submit('Create purchase draft');
    }
    if (stale && selected) body = button('refresh', 'Refresh comparison') + body;
    ui.body.innerHTML = status + body;
    footer.innerHTML = actions;
    ui.body.scrollTop = scroll;
    if (focus) (ui.body.querySelector<HTMLElement>(focus) ?? footer.querySelector<HTMLElement>(focus) ?? ui.cancel).focus();
  };
  const captureForm = () => {
    const currentForm = ui.body.querySelector('form');
    if (!currentForm) return;
    const data = new FormData(currentForm);
    const value = (name: string) => String(data.get(name) ?? '');
    if (mode === 'terms') {
      editTerms = { description: value('description'), currency: value('currency'), needed_on: value('needed_on') };
    } else if (mode === 'offer') {
      const kind = value('freight');
      const scope = value('scope');
      editOffer = {
        supplier: value('supplier'), supplier_email: value('supplier_email'), quoted_total: value('quoted_total'),
        freight: kind === 'extra' ? { kind, amount: value('freight_amount') } : kind === 'included' ? { kind } : { kind: 'unknown' },
        delivery_on: value('delivery_on') || null, valid_through: value('valid_through') || null,
        scope: scope === 'matches' || scope === 'different' ? scope : 'unconfirmed', quoted_scope: value('quoted_scope'),
      };
    } else if (mode === 'choose') {
      approver = value('approver_email');
      reason = value('reason');
    }
  };
  const run = async (work: () => Promise<void>, writing = false, focus = 'h3') => {
    if (!ui.alive() || busy) return;
    captureForm();
    error = '';
    stale = false;
    busy = true;
    ui.cancel.disabled = writing;
    paint();
    try { await work(); }
    catch (cause) {
      if (ui.alive()) {
        const failure = classifyRpcError(cause);
        stale = failure.code === 'purchase_comparison_changed';
        error = failure.code === 'unknown_method' ? 'Update the Recued server to compare supplier quotes.' : humanizeRpcError(cause);
      }
    } finally {
      busy = false;
      ui.cancel.disabled = false;
      paint(error ? '[role="alert"]' : focus);
    }
  };
  const read = async (cursor?: string) => {
    const page = await callers.list({ job_id: job.id, ...(cursor && { after: cursor }) });
    if (!ui.alive()) return;
    if (!cursor) comparisons.clear();
    for (const comparison of page.comparisons) comparisons.set(comparison.id, comparison);
    listLoaded = true;
    after = page.next;
  };
  const save = async (input: PurchaseComparisonChange) => {
    const result = await callers.change(input);
    if (!ui.alive()) return;
    if (input.action === 'save_offer') emailQuote = undefined;
    if (result.request) ui.close(result.request.id);
    else shownComparison(result.comparison, input.action === 'create');
  };
  const handleClick = (event: MouseEvent) => {
    if (busy) return;
    const pressed = (event.target as Element).closest<HTMLButtonElement>('[data-quote-action]');
    const id = pressed?.dataset.id;
    const comparison = selected;
    const offer = comparison?.offers.find(item => item.id === id);
    const expected = comparison && { id: comparison.id, revision: comparison.revision };
    switch (pressed?.dataset.quoteAction) {
      case 'list': open('list'); void run(() => read()); return;
      case 'more': void run(() => read(after)); return;
      case 'new': startTerms(); break;
      case 'open': {
        const row = id && comparisons.get(id);
        if (row) shownComparison(row, true);
        break;
      }
      case 'edit-terms': if (comparison) startTerms(comparison); break;
      case 'add-offer': startOffer(); break;
      case 'edit-offer': if (offer) startOffer(offer); break;
      case 'choose':
        if (comparison && offer && canChoose(offer, comparison)) {
          offerId = offer.id;
          approver = reason = '';
          open('choose');
        }
        break;
      case 'request': if (id) ui.close(id); return;
      case 'back': {
        const previous = quoteReturn;
        open(comparison ? 'comparison' : 'list');
        if (!previous) break;
        paint();
        ui.body.scrollTop = previous.scrollTop;
        focusQuote(findOfferRow(previous.id)?.querySelector<HTMLElement>(`[data-quote-action="${previous.action}"]:not(:disabled)`));
        return;
      }
      case 'refresh':
        if (comparison) void run(async () => {
          const page = await callers.list({ job_id: job.id, comparison_id: comparison.id });
          if (ui.alive() && page.comparisons[0]) shownComparison(page.comparisons[0]);
        });
        return;
      case 'remove':
        if (expected) void run(() => save({ action: 'remove_offer', ...expected, offer_id: offerId }), true);
        return;
      case 'file':
        if (opts.files) void run(async () => {
          const chosen = (await openExistingFilePicker(doc, opts.files!, [], ui.signal, undefined, opts.preview,
            { single: true, title: 'Choose the supplier quote' }))?.[0];
          if (ui.alive() && chosen) source = { filename: chosen.filename, selection: { file_id: chosen.file_id, selection_revision: chosen.selection_revision } };
        }, false, '[data-quote-action="file"]');
        return;
      default: if ((event.target as Element).closest('a')) ui.close(); return;
    }
    paint('h3');
  };
  ui.body.addEventListener('click', handleClick);
  footer.addEventListener('click', handleClick);
  ui.body.addEventListener('toggle', event => {
    const details = event.target as HTMLDetailsElement;
    const id = details.dataset.quoteSource;
    if (!id) return;
    if (details.open) openSources.add(id);
    else openSources.delete(id);
  }, true);
  desktop?.addEventListener('change', syncOffers);
  ui.signal.addEventListener('abort', () => desktop?.removeEventListener('change', syncOffers), { once: true });
  ui.body.addEventListener('change', event => {
    const target = event.target as HTMLSelectElement;
    const toggle = (selector: string, enabled: boolean) => {
      const group = ui.body.querySelector<HTMLElement>(selector);
      const input = group?.querySelector<HTMLInputElement>('input,textarea');
      if (group && input) {
        group.hidden = !enabled;
        input.disabled = !enabled;
        input.required = enabled;
      }
    };
    if (target.name === 'freight') toggle('[data-extra-freight]', target.value === 'extra');
    if (target.name === 'scope') toggle('[data-different-scope]', target.value === 'different');
  });
  ui.body.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const expected = selected && { id: selected.id, revision: selected.revision };
    if (mode === 'terms') {
      void run(() => save(expected ? { action: 'revise', ...expected, terms: editTerms }
        : { action: 'create', job_id: job.id, id: comparisonId, terms: editTerms }), true);
    } else if (mode === 'offer' && expected && source) {
      const quote = source.selection;
      const origin = source.origin;
      void run(() => save({ action: 'save_offer', ...expected, offer_id: offerId, terms: editOffer,
        ...(quote && { quote, ...(origin && { origin }) }) }), true);
    } else if (mode === 'choose' && expected) {
      void run(() => save({ action: 'choose', ...expected, offer_id: offerId, approver_email: approver, reason }), true);
    }
  });
  ui.show();
  void run(() => read());
  return ui.result;
};
