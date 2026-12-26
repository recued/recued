import {
  customerDayText, customerMomentText, exactAmountText,
  type QuoteSignoffReceipt, type QuoteSignoffReceiptEntry, type QuoteSignoffState, type QuoteCompletionReceiptEntry,
} from '@recued/contracts';
import { restoreCustomerWorkspaceControl } from './customer-workspace-focus.js';
import { fileNameDay, fileNameOf } from '../shell/file-name.js';

const states: Record<QuoteSignoffState, string> = {
  draft: 'Draft', publishing: 'Publishing', waiting: 'Request not released', accepted: 'Reply processed',
  rejected: 'Reply processed', superseded: 'Superseded', cancelled: 'Cancelled', released: 'Work and invoice released',
};
/** The exact time, for the record at the end of a receipt. What a person reads first is `customerMomentText`. */
const stamp = (value: number): string => new Date(value).toISOString().replace('T', ' ').replace('.000Z', ' UTC').replace('Z', ' UTC');
const escape = (value: string): string => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const heading = (entry: QuoteSignoffReceiptEntry) => entry.revision === 0 ? 'Original offer' : `Added work ${entry.revision}`;
const offerHeading = (entry: QuoteSignoffReceiptEntry) => entry.offer_text_source === 'saved'
  ? 'Offered terms' : 'Offered terms (rebuilt from saved terms)';
const responseText = (entry: QuoteSignoffReceiptEntry, zone?: string): string => {
  const reply = entry.response;
  const label = reply.decision === 'accepted' ? 'Customer accepted' : reply.decision === 'declined' ? 'Customer declined'
    : reply.decision === 'not_recorded' ? 'No customer reply recorded' : 'Customer reply unavailable';
  return label + (reply.received_at === null ? '' : ` · received ${customerMomentText(reply.received_at, zone)}`)
    + (reply.recorded_at === null ? '' : ` · processed ${customerMomentText(reply.recorded_at, zone)}`);
};
const lines = (entry: QuoteSignoffReceiptEntry, zone?: string): string[] => [
  `${entry.business_name} · ${entry.customer}`,
  `Quote ${entry.quote_reference || entry.quote_label}`,
  `${states[entry.state]} · ${exactAmountText(entry.amount, entry.currency)} total`,
  `Net ${exactAmountText(entry.net, entry.currency)} · VAT included ${exactAmountText(entry.vat_amount, entry.currency)}`,
  `Prepared ${customerMomentText(entry.prepared_at, zone)} · link expires ${customerMomentText(entry.expires_at, zone)}`,
  responseText(entry, zone),
  entry.release === null ? 'Owner release not recorded'
    : entry.release.amount
      ? `Owner released work and deposit invoice ${entry.release.invoice_ref} for ${exactAmountText(entry.release.amount, entry.currency)} · ${customerMomentText(entry.release.recorded_at, zone)}`
      : `Owner released work and invoice ${entry.release.invoice_ref} · ${customerMomentText(entry.release.recorded_at, zone)}`,
  ...(entry.release === null ? [] : [`Invoice dated ${customerDayText(entry.release.issued_on)} · due ${customerDayText(entry.release.due_on)}`]),
];
const exactTimes = (response: { received_at: number | null; recorded_at: number | null }): string[] => [
  ...(response.received_at === null ? [] : [`Reply received: ${stamp(response.received_at)}`]),
  ...(response.recorded_at === null ? [] : [`Reply processed: ${stamp(response.recorded_at)}`]),
];
/** A receipt is proof, so it keeps every value to the second and every reference. They stand folded on the page and in small
 *  print at the end of the copy, which a fold would lose when it is printed. The quote's revision also counts changes the
 *  customer never saw, so it is not in the lines above (until 2026-12-25 a first quote read "revision 0"). */
const PROOF = 'Exact times and references';
const proof = (entry: QuoteSignoffReceiptEntry): string[] => [
  `Prepared: ${stamp(entry.prepared_at)}`, `Link expires: ${stamp(entry.expires_at)}`, ...exactTimes(entry.response),
  ...(entry.release === null ? [] : [`Released: ${stamp(entry.release.recorded_at)}`]),
  `Quote revision: ${entry.quote_revision}`, `Request reference: ${entry.signoff_id}`,
];

const completionLines = (entry: QuoteCompletionReceiptEntry, zone?: string): string[] => [
  `${entry.business_name} · ${entry.customer}`,
  `Prepared ${customerMomentText(entry.created_at, zone)} · link expires ${customerMomentText(entry.expires_at, zone)}`,
  (entry.response.decision === 'accepted' ? 'Customer accepted completion'
    : entry.response.decision === 'corrections_requested' ? 'Customer requested corrections'
      : entry.response.decision === 'unavailable' ? 'Customer completion reply unavailable' : 'No customer completion reply recorded')
    + (entry.response.received_at === null ? '' : ` · received ${customerMomentText(entry.response.received_at, zone)}`)
    + (entry.response.recorded_at === null ? '' : ` · processed ${customerMomentText(entry.response.recorded_at, zone)}`),
  entry.owner_action === null ? 'Owner completion action not recorded'
    : `Owner ${entry.owner_action.action === 'close' ? 'closed' : 'reopened'} work · ${customerMomentText(entry.owner_action.recorded_at, zone)}`,
  ...(entry.state === 'cancelled' ? ['Completion request cancelled'] : entry.state === 'superseded' ? ['Completion request replaced or changed'] : []),
  ...(entry.deliverables ?? []).map(file => `Deliverable offered · ${file.filename} · version saved ${customerMomentText(file.version_saved_at, zone)}`),
];
const completionProof = (entry: QuoteCompletionReceiptEntry): string[] => [
  `Prepared: ${stamp(entry.created_at)}`, `Link expires: ${stamp(entry.expires_at)}`, ...exactTimes(entry.response),
  ...(entry.owner_action === null ? [] : [`Work ${entry.owner_action.action === 'close' ? 'closed' : 'reopened'}: ${stamp(entry.owner_action.recorded_at)}`]),
  ...(entry.deliverables ?? []).map(file => `${file.filename}: version saved ${stamp(file.version_saved_at)}, SHA-256 ${file.content_hash}`),
  `Completion reference: ${entry.completion_id}`,
];

/** Static offline document. All saved text is escaped, with no scripts, links,
 * external resources or raw server objects embedded into the customer copy. */
export const signoffReceiptHtml = (receipt: QuoteSignoffReceipt, zone?: string): string => {
  const exact = (rows: string[]) => `<h3>${PROOF}</h3><div class="exact">${rows.map(row => `<p>${escape(row)}</p>`).join('')}</div>`;
  const sections = receipt.requests.map(entry => `<section><h2>${escape(heading(entry))}</h2>
    ${lines(entry, zone).map(line => `<p>${escape(line)}</p>`).join('\n')}
    <h3>${offerHeading(entry)}</h3><pre>${escape(entry.customer_preview)}</pre>${exact(proof(entry))}</section>`).join('\n');
  const completions = (receipt.completions ?? []).map(entry => `<section><h2>Delivery completion</h2>
    ${completionLines(entry, zone).map(line => `<p>${escape(line)}</p>`).join('\n')}
    <h3>Completion offered to the customer</h3><pre>${escape(entry.customer_preview)}</pre>${exact(completionProof(entry))}</section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Customer sign-off receipt</title>
<style>
  body { font:16px/1.5 system-ui,sans-serif; color:#17212b; background:white; max-width:850px; margin:32px auto; padding:0 24px; }
  h1,h2,h3 { line-height:1.2; } p { margin:8px 0; overflow-wrap:anywhere; }
  section { border-top:1px solid #bbb; padding:20px 0; }
  pre { font:inherit; white-space:pre-wrap; overflow-wrap:anywhere; }
  .exact { font-size:12px; color:#4a5561; } .exact p { margin:2px 0; }
  @media print { body { margin:0; padding:0; } h2,h3 { break-after:avoid; } }
</style></head><body><h1>Customer sign-off receipt</h1>
<p>As of ${escape(customerMomentText(receipt.captured_at, zone))}.</p>
<p>Customer replies and owner releases are recorded separately.</p>
${sections}${completions}<div class="exact"><p>Receipt captured: ${escape(stamp(receipt.captured_at))}</p></div></body></html>`;
};

export const downloadReceiptHtml = (doc: Document, host: HTMLElement, filename: string, html: string): void => {
  const view = doc.defaultView;
  if (!view || typeof view.URL?.createObjectURL !== 'function') throw new Error('Downloads are unavailable in this browser.');
  const url = view.URL.createObjectURL(new view.Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = doc.createElement('a');
  try {
    link.href = url; link.download = filename; link.hidden = true; host.appendChild(link); link.click();
  } finally { link.remove(); view.setTimeout(() => view.URL.revokeObjectURL(url), 1_000); }
};

type ReceiptFold = 'terms' | 'proof';
/** One request or delivery on the page: its lines, the terms offered, and the exact values folded. */
export const signoffReceiptArticle = (doc: Document, entry: QuoteSignoffReceiptEntry | QuoteCompletionReceiptEntry,
  zone: string | undefined, open: (fold: ReceiptFold, id: string) => boolean): HTMLElement => {
  const article = doc.createElement('article');
  const add = (tag: string, text: string, host: HTMLElement = article) => {
    const node = doc.createElement(tag); node.textContent = text; host.appendChild(node); return node;
  };
  const fold = (kind: ReceiptFold, id: string, title: string) => {
    const details = doc.createElement('details'); details.setAttribute(`data-signoff-receipt-${kind}`, id);
    details.open = open(kind, id); article.appendChild(details); add('summary', title, details); return details;
  };
  if ('completion_id' in entry) {
    add('h3', 'Delivery completion'); completionLines(entry, zone).forEach(line => add('p', line));
    add('pre', entry.customer_preview);
    const exact = fold('proof', entry.completion_id, PROOF); completionProof(entry).forEach(line => add('p', line, exact));
    return article;
  }
  add('h3', heading(entry)); lines(entry, zone).forEach(line => add('p', line));
  add('pre', entry.customer_preview, fold('terms', entry.signoff_id, offerHeading(entry)));
  const exact = fold('proof', entry.signoff_id, PROOF); proof(entry).forEach(line => add('p', line, exact));
  return article;
};

export const mountQuoteSignoffReceipt = (opts: {
  document: Document; host: HTMLElement;
  read: (id: string) => Promise<QuoteSignoffReceipt>;
  returnFocus: (id: string) => void;
  /** The zone the server tells its times in; without it, this browser's. */
  timeZone?: () => string | undefined;
}) => {
  const doc = opts.document;
  const root = doc.createElement('section'); root.hidden = true;
  root.setAttribute('data-signoff-receipt', ''); root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Sign-off receipt'); root.tabIndex = -1; opts.host.appendChild(root);
  const add = (tag: string, text: string, host: HTMLElement = root) => {
    const node = doc.createElement(tag); node.textContent = text; host.appendChild(node); return node;
  };
  add('h2', 'Customer sign-off receipt');
  const message = add('p', ''); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
  const actions = doc.createElement('div'); actions.className = 'signoff-actions'; root.appendChild(actions);
  const button = (label: string) => {
    const node = doc.createElement('button'); node.type = 'button'; node.textContent = label; actions.appendChild(node); return node;
  };
  const print = button('Print / save PDF'); const download = button('Download receipt');
  const refresh = button('Refresh receipt'); const close = button('Close receipt');
  const content = doc.createElement('div'); content.setAttribute('data-signoff-receipt-requests', ''); root.appendChild(content);
  let receipt: QuoteSignoffReceipt | null = null; let selected = ''; let generation = 0; let disposed = false;
  let interaction = 0;
  const interacted = () => { interaction++; };
  doc.addEventListener?.('pointerdown',interacted,true); doc.addEventListener?.('keydown',interacted,true); doc.addEventListener?.('focusin',interacted,true);
  let printFrame: HTMLIFrameElement | null = null; let printTimer: ReturnType<typeof setTimeout> | undefined;
  const clearPrint = () => { if (printTimer !== undefined) clearTimeout(printTimer); printTimer = undefined; printFrame?.remove(); printFrame = null; };
  const enabled = () => { download.disabled = receipt === null; print.disabled = receipt === null || printFrame !== null; };
  const finishPrint = (frame: HTMLIFrameElement) => {
    if (disposed || printFrame !== frame) return;
    const restore = doc.activeElement === frame || doc.activeElement === doc.body;
    clearPrint(); enabled();
    if (restore && root.isConnected && !root.hidden) print.focus({ preventScroll: true });
  };
  const open = async (id: string, sourceControl?: HTMLButtonElement) => {
    if (disposed) return;
    const previousActive = doc.activeElement;
    const refreshInteraction = interaction;
    const retained = selected === id ? receipt : null;
    const current = ++generation; selected = id; clearPrint();
    if (!retained) { receipt = null; content.replaceChildren(); }
    enabled(); root.hidden = false;
    message.textContent = retained ? `Refreshing receipt. Showing it as of ${customerMomentText(retained.captured_at, opts.timeZone?.())}.` : 'Loading receipt…';
    refresh.disabled = true; if (!sourceControl) root.focus();
    try {
      const result = await opts.read(id);
      if (disposed || current !== generation) return;
      if (result.format !== 'recued.customer-signoff-receipt' || (result.version !== 1 && result.version !== 2)) {
        throw new Error('This receipt format is not supported. Update Recued and try again.');
      }
      if (result.selected_signoff_id !== id || result.requests.at(-1)?.signoff_id !== id || result.requests.length === 0) {
        throw new Error('This receipt does not match the selected request.');
      }
      if (result.version === 2 && (!Array.isArray(result.completions) || result.completions.length === 0)
        || result.version === 1 && result.completions?.length
        || result.completions?.some(entry => entry.root_signoff_id !== result.root_signoff_id
          || !result.requests.some(request => request.signoff_id === entry.signoff_id))) {
        throw new Error('The completion receipt does not match the selected agreement.');
      }
      // Format before enabling either action, so invalid timestamps cannot produce a partial export.
      signoffReceiptHtml(result);
      // A refresh keeps what was open and where the focus was. The terms stand open at first, the exact values folded.
      const folds = () => [...content.querySelectorAll<HTMLDetailsElement>('[data-signoff-receipt-terms],[data-signoff-receipt-proof]')];
      const nameOf = (node: HTMLDetailsElement) => node.hasAttribute('data-signoff-receipt-terms')
        ? `terms ${node.getAttribute('data-signoff-receipt-terms')}` : `proof ${node.getAttribute('data-signoff-receipt-proof')}`;
      const expanded = new Map(retained ? folds().map(node => [nameOf(node),node.open] as const) : []);
      const focused = folds().find(node => node.querySelector('summary') === doc.activeElement);const focusedName = focused && nameOf(focused);
      content.replaceChildren(...[...result.requests,...result.completions ?? []].map(entry =>
        signoffReceiptArticle(doc,entry,opts.timeZone?.(),(kind,id) => expanded.get(`${kind} ${id}`) ?? kind === 'terms')));
      receipt = result;
      if (focusedName) folds().find(node => nameOf(node) === focusedName)?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      message.textContent = `As of ${customerMomentText(result.captured_at, opts.timeZone?.())}. Customer replies and owner releases are recorded separately.`;
    } catch (error) {
      if (!disposed && current === generation) {
        const reason = error instanceof Error ? error.message : 'Could not load this receipt. Try again.';
        message.textContent = retained ? `${reason} Showing it as of ${customerMomentText(retained.captured_at, opts.timeZone?.())}. Refresh to check for updates.` : reason;
      }
    } finally { if (!disposed && current === generation) {
      refresh.disabled = false; enabled();
      if (!root.hidden && refreshInteraction === interaction) restoreCustomerWorkspaceControl(doc,sourceControl ?? null,[],previousActive);
    } }
  };
  const closeReceipt = () => {
    generation++; receipt = null; clearPrint(); root.hidden = true; content.replaceChildren(); enabled(); opts.returnFocus(selected);
  };
  close.addEventListener('click', closeReceipt);
  root.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeReceipt(); } });
  refresh.addEventListener('click', () => { if (!disposed && !refresh.disabled) void open(selected,refresh); });
  download.addEventListener('click', () => {
    if (!receipt || disposed) return;
    const saved = receipt;
    try { downloadReceiptHtml(doc, root, fileNameOf('signoff', [saved.requests.find((entry) => entry.signoff_id === saved.selected_signoff_id)?.quote_label,
      saved.requests[0]?.customer, fileNameDay(saved.captured_at, opts.timeZone?.())], 'html'), signoffReceiptHtml(saved, opts.timeZone?.())); }
    catch (error) { message.textContent = error instanceof Error ? error.message : 'Could not download the receipt.'; }
  });
  print.addEventListener('click', () => {
    if (!receipt || disposed || printFrame) return;
    const frame = doc.createElement('iframe'); printFrame = frame; enabled();
    frame.setAttribute('data-signoff-receipt-print', ''); frame.title = 'Receipt print view';
    frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;bottom:0;left:0;';
    frame.addEventListener('load', () => {
      if (disposed || printFrame !== frame) return;
      const view = frame.contentWindow;
      if (!view) { finishPrint(frame); message.textContent = 'Printing is unavailable in this browser.'; return; }
      if (printTimer !== undefined) clearTimeout(printTimer);
      printTimer = undefined;
      view.addEventListener('afterprint', () => finishPrint(frame), { once: true });
      try { view.focus(); view.print(); }
      catch { finishPrint(frame); message.textContent = 'Could not print. Download the receipt and print it from your browser.'; }
    });
    printTimer = setTimeout(() => { if (printFrame === frame) { finishPrint(frame); message.textContent = 'The print view could not load. Try again.'; } }, 10_000);
    frame.srcdoc = signoffReceiptHtml(receipt, opts.timeZone?.()); root.appendChild(frame);
  });
  enabled();
  return { open, dispose: () => {
    disposed = true; generation++; clearPrint(); receipt = null;
    doc.removeEventListener?.('pointerdown',interacted,true); doc.removeEventListener?.('keydown',interacted,true); doc.removeEventListener?.('focusin',interacted,true); root.remove();
  } };
};
