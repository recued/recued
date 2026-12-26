import type {
  CustomerJobsListResult, FileAttachmentSelection, MailDraft, MailDraftCreateRequest, MailMessageSnapshot,
  PurchaseRequest, PurchaseRequestChange, PurchaseRequestChangeResult, PurchaseRequestPage, PurchaseRequestRead,
  PurchaseTerms, QuoteCompletionDeliverableSelection,
} from '@recued/contracts';
import { customerDayText, exactAmountText } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog, openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import { mountMailCompose, type MailComposeDeps, type MailComposeMount } from '../mail/mail-compose-host.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import { serializeSourceRecordAddress } from '../shell/route.js';
import { openPurchaseComparisons, type PurchaseComparisonCallers } from './purchase-comparisons.js';
import { PURCHASE_REQUEST_STYLES } from './purchase-request-styles.js';

export interface PurchaseRequestCallers {
  list(input: PurchaseRequestRead): Promise<PurchaseRequestPage>;
  change(input: PurchaseRequestChange): Promise<PurchaseRequestChangeResult>;
  jobs(input: { limit: number; cursor?: string }): Promise<CustomerJobsListResult>;
  comparisons?: PurchaseComparisonCallers;
}
export interface PurchaseRequestOptions {
  document: Document;
  callers?: PurchaseRequestCallers;
  files?: ChatFileListCaller;
  preview?: FilePreviewCallers;
  mail?: MailComposeDeps;
  changed?(jobId: string): void;
}
type Job = { id: string; label: string };
type Quote = { filename: string; selection: QuoteCompletionDeliverableSelection };
type PurchaseView = 'board' | 'form' | 'detail';

export const purchaseState: Record<PurchaseRequest['state'], string> = {
  draft: 'Draft', waiting: 'Awaiting approval', expired: 'Review link unavailable',
  approved: 'Approved to order', declined: 'Declined', ordered: 'Ordered',
};

export const quoteFromSelection = (file: Pick<FileAttachmentSelection, 'file_id' | 'filename' | 'selection_revision'>): Quote => ({
  filename: file.filename, selection: { file_id: file.file_id, selection_revision: file.selection_revision },
});

export const createPurchaseRequestDialog = (opts: PurchaseRequestOptions) => {
  let live: { close(): void; valid(): boolean } | undefined;
  let mailHost: HTMLElement | undefined;
  let compose: MailComposeMount | undefined;
  let disposed = false;

  return {
    open(input: { job?: Job; origin?: MailMessageSnapshot; quoteChoices?: Quote[]; current?: () => boolean }) {
      const callers = opts.callers;
      if (disposed || live || !callers || input.current?.() === false) return;
      if (compose?.hasUnsavedChanges() || compose?.hasInFlightWork()) return;
      const doc = opts.document;
      const ui = createFilePickerDialog<void>(doc, 'Purchase requests');
      ui.dialog.classList.add('purchase-requests-dialog');
      const style = doc.createElement('style');
      style.textContent = PURCHASE_REQUEST_STYLES;
      ui.dialog.append(style);
      ui.body.innerHTML = `
        <section class="purchase-request-queue" aria-label="Purchase request queue">
          <header class="purchase-request-header"></header>
          <div class="purchase-request-scroll" data-purchase-queue-scroll></div>
        </section>
        <section class="purchase-request-detail" aria-label="Selected purchase request">
          <header class="purchase-request-context"></header>
          <div class="purchase-request-scroll" data-purchase-detail-scroll></div>
        </section>
        <section class="purchase-request-form purchase-request-scroll" aria-label="Purchase request form"></section>`;
      const get = (selector: string) => ui.body.querySelector<HTMLElement>(selector)!;
      const queue = get('.purchase-request-queue');
      const queueHeader = get('.purchase-request-header');
      const queueScroll = get('[data-purchase-queue-scroll]');
      const detail = get('.purchase-request-detail');
      const context = get('.purchase-request-context');
      const detailScroll = get('[data-purchase-detail-scroll]');
      const form = get('.purchase-request-form');
      const detailScroller = () => doc.defaultView?.getComputedStyle(detail).overflowY === 'auto' ? detail : detailScroll;
      ui.cancel.textContent = 'Close';
      const footer = doc.createElement('div');
      footer.style.display = 'contents';
      ui.actions.append(footer);
      let busy = false;
      const visit = { close: () => ui.close(), valid: () => input.current?.() !== false };
      live = visit;
      const current = () => ui.alive() && live === visit && !disposed && input.current?.() !== false;
      let mode: PurchaseView = input.job ? 'board' : 'form';
      let feedbackView: PurchaseView = mode;
      let job = input.job;
      const jobs = new Map<string, Job>();
      let jobsAfter: string | undefined;
      let requestsAfter: string | undefined;
      let comparisonsSupported = false;
      let queueReady = false;
      let queuePosition = 0;
      let requests = new Map<string, PurchaseRequest>();
      let selected: PurchaseRequest | undefined;
      let editTerms: PurchaseTerms;
      let quote: Quote | undefined;
      let creationKey = crypto.randomUUID();
      let link: string | undefined;
      /** The review link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`). */
      let linkShown = false;
      let draftAccount = '';
      let supplierReference = '';
      let emailKind: 'review' | 'order' | undefined;
      let accounts: Array<{ slug: string; label: string }> = [];
      let error = '';
      let note = '';

      const resetRequestActions = () => {
        link = emailKind = undefined;
        supplierReference = draftAccount = '';
      };
      const showRequest = (request: PurchaseRequest) => {
        if (selected?.id !== request.id || mode !== 'detail') {
          resetRequestActions();
          detailScroller().scrollTop = 0;
        }
        selected = request;
        mode = 'detail';
      };
      const startForm = (row?: PurchaseRequest) => {
        selected = row;
        resetRequestActions();
        creationKey = crypto.randomUUID();
        const from = input.origin?.from ?? '';
        const address = /<([^<>]+)>\s*$/u.exec(from)?.[1] ?? from;
        editTerms = row ? {
          supplier: row.supplier, supplier_email: row.supplier_email, approver_email: row.approver_email,
          description: row.description, amount: row.amount, currency: row.currency, needed_on: row.needed_on,
        } : {
          supplier: from.includes('<') ? from.slice(0, from.lastIndexOf('<')).trim().slice(0, 100) : '',
          supplier_email: address.includes('@') ? address.trim() : '', approver_email: '',
          description: input.origin?.subject.slice(0, 340) ?? '', amount: '', currency: '', needed_on: '',
        };
        quote = row ? { filename: row.quote.filename, selection: { file_id: row.quote.file_id,
          version_key: row.quote.version_key, content_hash: row.quote.content_hash } } : input.quoteChoices?.[0];
        form.scrollTop = 0;
        mode = 'form';
      };
      if (mode === 'form') startForm();

      const button = (action: string, label: string, id?: string, disabled = busy) =>
        `<button type="button" data-purchase-action="${action}"${id ? ` data-purchase-id="${e(id)}"` : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
      const field = (label: string, key: keyof PurchaseTerms, max: number, type = 'text') =>
        `<label>${label}<input required name="${key}" type="${type}" maxlength="${max}" value="${e(editTerms[key])}"${busy ? ' disabled' : ''}></label>`;
      const feedback = (view: PurchaseView) => feedbackView === view && (busy || error || note) ? `
        <div class="purchase-request-feedback">
          ${error ? `<p role="alert" tabindex="-1">${e(error)}</p>` : ''}
          ${busy ? '<p role="status">Working…</p>' : ''}
          ${note ? `<p role="status">${e(note)}</p>` : ''}
        </div>` : '';
      const rowControl = (id: string) => `[data-purchase-action="select"][data-purchase-id="${CSS.escape(id)}"]`;

      const paintForm = () => {
        const scroll = form.scrollTop;
        form.innerHTML = `${feedback('form')}<h3 tabindex="-1" data-purchase-form-heading>${selected ? 'Revise purchase request' : 'New purchase request'}</h3>
          ${input.job || selected ? `<p class="purchase-request-muted">${e(job?.label ?? selected?.job_label ?? '')}</p>`
            : `<label>Job<select data-purchase-job required${busy ? ' disabled' : ''}><option value="">Choose a job</option>
              ${[...jobs.values()].map(item => `<option value="${e(item.id)}"${job?.id === item.id ? ' selected' : ''}>${e(item.label)}</option>`).join('')}</select></label>
              ${jobsAfter ? button('jobs-more', 'Load more jobs') : !jobs.size && error ? button('jobs-retry', 'Retry jobs') : ''}`}
          <div class="purchase-request-form-grid">
            ${field('Supplier', 'supplier', 100)}
            ${field('Supplier email', 'supplier_email', 254, 'email')}
            ${field('Approver email', 'approver_email', 254, 'email')}
            <label class="purchase-request-description">What are you buying?<textarea required maxlength="340"
              name="description" rows="3"${busy ? ' disabled' : ''}>${e(editTerms.description)}</textarea></label>
          </div>
          <div class="purchase-request-terms">
            ${field('Total', 'amount', 14)}
            ${field('Currency code', 'currency', 3)}
            ${field('Needed by', 'needed_on', 10, 'date')}
          </div>
          <div class="purchase-request-output">
            ${input.quoteChoices?.length && !selected ? `<label>Quote from this email<select data-purchase-attachment${busy ? ' disabled' : ''}>
              <option value="">Choose an attachment</option>
              ${input.quoteChoices.map((item, index) => `<option value="${index}"${item === quote ? ' selected' : ''}>${e(item.filename)}</option>`).join('')}</select></label>` : ''}
            <p>${quote ? `Supplier quote · ${e(quote.filename)}` : 'Choose the saved quote the approver should review.'}</p>
            <div class="purchase-request-controls">
              ${opts.files ? button('file', quote ? 'Change quote from Files' : 'Choose quote from Files') : ''}
              ${input.origin && !selected && job && quote && comparisonsSupported ? button('compare', 'Add quote to comparison') : ''}
            </div>
          </div>`;
        footer.innerHTML = (selected || input.job ? button('back', 'Back') : '')
          + button('save', 'Save request', undefined, busy || !quote || !job);
        form.scrollTop = scroll;
      };

      const paintQueue = () => {
        queueHeader.innerHTML = `<h3 tabindex="-1" data-purchase-queue-heading>${e(job?.label ?? '')}</h3>
          <div class="purchase-request-controls">
            ${button('new', 'New purchase request')}${button('refresh-board', 'Refresh')}
            ${comparisonsSupported ? button('compare', 'Compare supplier quotes') : ''}
          </div>${feedback('board')}`;
        queueScroll.innerHTML = requests.size ? `<ul class="purchase-request-list" role="list" aria-label="Purchase requests">
          ${[...requests.values()].map(row => `<li><button type="button" data-purchase-action="select" data-purchase-id="${e(row.id)}"
            ${row.id === selected?.id ? 'aria-current="true"' : ''}${busy ? ' disabled' : ''}>
            <strong>${e(row.supplier)}</strong>
            <span class="purchase-request-row-terms"><strong>${e(exactAmountText(row.amount, row.currency))}</strong><small>${purchaseState[row.state]}</small></span>
          </button></li>`).join('')}</ul>
          ${requestsAfter ? `<div class="purchase-request-tail">${button('more', 'Load more')}</div>` : ''}`
          : !busy && !error ? '<p class="purchase-request-tail">This job has no purchase requests.</p>' : '';
        queueScroll.scrollTop = queuePosition;
      };

      const paintDetail = (row: PurchaseRequest | undefined) => {
        if (!row) {
          context.innerHTML = '';
          detailScroll.innerHTML = '<p>Select a purchase request.</p>';
          return;
        }
        const scroll = detailScroller().scrollTop;
        const reviewable = row.state !== 'approved' && row.state !== 'ordered' && row.quote_available && !link;
        const draftable = row.state === 'approved' && row.quote_available && opts.mail?.drafts && emailKind !== 'order';
        context.innerHTML = `${button('back', 'All requests')}
          <h3 tabindex="-1" data-purchase-detail-heading>${e(row.supplier)} · ${e(exactAmountText(row.amount, row.currency))}</h3>
          <p><strong>${purchaseState[row.state]}</strong> · ${e(row.job_label)}</p>
          <div class="purchase-request-controls">
            ${reviewable ? button('review', row.review ? 'Replace review link' : 'Create review link') : ''}
            ${draftable ? button('order-email', row.order ? 'Open order draft' : 'Draft purchase order') : ''}
            ${button('refresh', 'Refresh status')}
          </div>${feedback('detail')}`;
        detailScroll.innerHTML = `
          ${link ? `<div class="purchase-request-output">
            <div class="purchase-request-output-row">
              <label>Private review link <input readonly data-purchase-url value="${e(secretLinkText(link, linkShown))}" ${SECRET_STATE_ATTR}="${secretState(linkShown)}"></label>
              ${button('copy', 'Copy review link')}${button('show-link', secretToggleLabel(linkShown, 'the link'))}
            </div>
            ${opts.mail?.drafts ? `<div class="purchase-request-controls">${button('review-email', 'Draft approval email')}</div>` : ''}
          </div>` : ''}
          ${emailKind ? `<div class="purchase-request-output">
            <div class="purchase-request-output-row">
              <label>Mail account<select data-purchase-account${busy ? ' disabled' : ''}><option value="">Choose a Mail account</option>
                ${accounts.map(account => `<option value="${e(account.slug)}"${account.slug === draftAccount ? ' selected' : ''}>${e(account.label)}</option>`).join('')}</select></label>
              ${button('open-email', 'Open email draft', undefined, busy || !draftAccount)}
            </div>
            <p class="purchase-request-muted">To ${e(emailKind === 'order' ? row.supplier_email : row.approver_email)}</p>
          </div>` : ''}
          ${row.order?.delivery_pending ? '<p>Check the order email’s delivery in Mail before changing the request.</p>' : ''}
          <p>${e(row.description)}</p>
          ${row.origin ? `<p><a href="${e(serializeSourceRecordAddress({ tab: 'mail', collectionSlug: row.origin.slug, recordId: row.origin.record_id }))}">Original supplier email</a></p>` : ''}
          <dl>
            <div><dt>Supplier email</dt><dd>${e(row.supplier_email)}</dd></div>
            <div><dt>Approver</dt><dd>${e(row.approver_email)}</dd></div>
            <div><dt>Needed by</dt><dd>${e(customerDayText(row.needed_on))}</dd></div>
            <div><dt>Supplier quote</dt><dd>${e(row.quote.filename)}${row.quote_available ? '' : ' · Unavailable'}</dd></div>
            ${row.order ? `<div><dt>Purchase order</dt><dd>${e(row.order.number)}${row.order.reference ? ' · ' + e(row.order.reference) : ''}</dd></div>` : ''}
          </dl>
          ${row.review?.decided_at ? `<p class="purchase-request-muted">Decision recorded ${e(formatClientDateTime(row.review.decided_at))}.</p>` : ''}
          ${row.state === 'approved' && !row.order?.delivery_pending ? `<div class="purchase-request-output">
            <div class="purchase-request-output-row">
              <label>Supplier order reference <input data-purchase-reference maxlength="120" value="${e(supplierReference)}"${busy ? ' disabled' : ''}></label>
              ${button('record', 'Mark ordered', undefined, busy || !supplierReference.trim())}
            </div>
          </div>` : ''}
          ${row.state !== 'ordered' && !row.order?.delivery_pending ? `<div class="purchase-request-controls">${button('edit', 'Edit request')}</div>` : ''}`;
        const linkField = detailScroll.querySelector<HTMLInputElement>('[data-purchase-url]');
        if (linkField && link) paintSecretLink(linkField, link, linkShown);
        detailScroller().scrollTop = scroll;
      };

      const paint = (focus?: string, fallback?: string) => {
        if (!current()) return;
        // Hidden queues report a zero scroll offset. Keep the position from the last visible render.
        if (queueScroll.clientHeight) queuePosition = queueScroll.scrollTop;
        const hasQueue = queueReady && requests.size > 0;
        ui.dialog.dataset.purchaseView = mode;
        ui.dialog.toggleAttribute('data-purchase-queue-available', mode !== 'form' && hasQueue);
        queue.hidden = mode === 'form' || mode === 'detail' && !hasQueue;
        detail.hidden = mode === 'form' || mode === 'board' && !hasQueue;
        form.hidden = mode !== 'form';
        if (mode === 'form') {
          paintForm();
        } else {
          form.replaceChildren();
          footer.innerHTML = '';
          paintQueue();
          paintDetail(mode === 'detail' ? selected : undefined);
        }
        if (focus) {
          const visible = (selector: string) => [...ui.dialog.querySelectorAll<HTMLElement>(selector)]
            .find(element => element.getClientRects().length && !element.matches(':disabled'));
          const control = visible(focus) ?? (fallback ? visible(fallback) : undefined) ?? ui.cancel;
          control.focus({ preventScroll: true });
          control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      };

      const run = async (work: () => Promise<void>, options: {
        focus?: string; fallback?: string; write?: boolean; view?: PurchaseView;
      } = {}) => {
        if (!current() || busy) return;
        busy = true;
        ui.cancel.disabled = options.write === true;
        feedbackView = options.view ?? mode;
        error = note = '';
        paint();
        try { await work(); }
        catch (cause) { if (current()) error = humanizeRpcError(cause); }
        finally { busy = false; ui.cancel.disabled = false; paint(error ? '[role="alert"]' : options.focus, options.fallback); }
      };

      const loadJobs = async (cursor?: string) => {
        const page = await callers.jobs({ limit: 50, ...(cursor ? { cursor } : {}) });
        if (!current()) return;
        for (const row of page.jobs) if (row.archive?.archived_at == null) jobs.set(row.job_id, { id: row.job_id, label: row.quote_label + ' · ' + row.customer });
        jobsAfter = page.next_cursor ?? undefined;
      };
      const read = async (after?: string, retainCount = 0) => {
        const target = job;
        if (!target) return;
        const currentRequest = mode === 'detail' ? selected : undefined;
        const nextRequests = after ? new Map(requests) : new Map<string, PurchaseRequest>();
        let page = await callers.list({ job_id: target.id, ...(after ? { after } : {}), ...(callers.comparisons && { compare: true }) });
        if (!current()) return;
        const canCompare = page.comparisons_supported === true && !!callers.comparisons;
        for (const row of page.requests) nextRequests.set(row.id, row);
        // Read the same window of requests before replacing it, including any pages the user loaded.
        while (page.next && (nextRequests.size < retainCount || (currentRequest && !nextRequests.has(currentRequest.id)))) {
          page = await callers.list({ job_id: target.id, after: page.next });
          if (!current()) return;
          for (const row of page.requests) nextRequests.set(row.id, row);
        }
        requests = nextRequests;
        requestsAfter = page.next;
        comparisonsSupported = canCompare;
        queueReady = true;
        if (currentRequest) {
          selected = requests.get(currentRequest.id);
          if (selected?.review?.endpoint_id !== currentRequest.review?.endpoint_id || selected?.state !== 'waiting') {
            link = undefined;
            if (emailKind === 'review') emailKind = undefined;
          }
          if (emailKind === 'order' && selected?.state !== 'approved') emailKind = undefined;
          if (!selected) {
            resetRequestActions();
            mode = 'board';
            feedbackView = 'board';
          }
        }
      };
      const save = async (request: PurchaseRequestChange) => {
        const result = await callers.change(request);
        if (!current()) return;
        const changedReview = result.request.review?.endpoint_id !== selected?.review?.endpoint_id;
        showRequest(result.request);
        if (changedReview) { link = result.share_url_once; linkShown = false; }
        if (emailKind === 'order' && result.request.state !== 'approved') emailKind = undefined;
        requests.set(result.request.id, result.request);
        job ??= { id: result.request.job_id, label: result.request.job_label };
        opts.changed?.(job.id);
        return result;
      };
      const prepareEmail = async (kind: 'review' | 'order') => {
        const mail = await opts.mail!.listMailInstances();
        if (!current()) return;
        accounts = mail.instances.filter(account => account.send_capable)
          .map(account => ({ slug: account.slug, label: account.account_email || account.slug }));
        if (!accounts.length) {
          note = 'Connect a Mail account that can send to open this email draft.';
          return;
        }
        draftAccount = accounts.find(account => account.slug === selected?.order?.sender)?.slug
          ?? accounts.find(account => account.slug === input.origin?.slug)?.slug
          ?? (accounts.length === 1 ? accounts[0]!.slug : '');
        emailKind = kind;
        detailScroller().scrollTop = 0;
      };
      const openEmail = async (row: PurchaseRequest) => {
        const mail = opts.mail;
        if (!mail?.drafts || !draftAccount) return;
        let prepared: MailDraftCreateRequest | undefined;
        if (emailKind === 'order') {
          const result = await save({ action: 'draft_order', id: row.id, revision: row.revision, sender: draftAccount });
          prepared = result?.mail_draft;
        } else if (link && row.review) {
          prepared = { idempotency_key: `purchase-review:${row.review.endpoint_id}`,
            content: { sender_mail_instance: draftAccount, to: [row.approver_email], body_format: 'text',
              subject: 'Purchase approval requested for ' + row.job_label,
              body: `Please review the ${exactAmountText(row.amount, row.currency)} purchase from ${row.supplier} for ${row.job_label}.\n\n${link}\n\nThank you.` } };
        }
        if (!current() || !prepared) return;
        let saved: MailDraft;
        try {
          saved = await mail.drafts.create(prepared);
        } catch (cause) {
          if (emailKind !== 'order' || !current() || classifyRpcError(cause).code !== 'mail_draft_not_found') throw cause;
          const result = await save({ action: 'draft_order', id: row.id, revision: row.revision,
            sender: draftAccount, replace_draft: prepared.idempotency_key });
          if (!current() || !result?.mail_draft) return;
          saved = await mail.drafts.create(result.mail_draft);
        }
        if (!current()) return;
        if (!compose) {
          mailHost = doc.createElement('div');
          doc.body.append(mailHost);
          compose = mountMailCompose(mailHost, mail);
        }
        if (!await compose.openSaved(saved.draft_id, current)) throw new Error('The draft is saved in Mail. Open it from Saved drafts.');
        if (current()) {
          live = undefined;
          ui.close();
          mailHost?.querySelector<HTMLElement>('input[name="subject"]')?.focus();
        }
      };

      ui.body.addEventListener('input', event => {
        const input = event.target as HTMLInputElement | HTMLTextAreaElement;
        if (mode === 'form' && ['supplier','supplier_email','approver_email','description','amount','currency','needed_on'].includes(input.name)) {
          editTerms[input.name as keyof PurchaseTerms] = input.value;
        }
        if (input.hasAttribute('data-purchase-reference')) {
          supplierReference = input.value;
          const record = ui.body.querySelector<HTMLButtonElement>('[data-purchase-action="record"]');
          if (record) record.disabled = busy || !supplierReference.trim();
        }
      });
      ui.body.addEventListener('change', event => {
        const select = event.target as HTMLSelectElement;
        if (select.hasAttribute('data-purchase-job')) {
          job = jobs.get(select.value);
          comparisonsSupported = false;
          queueReady = false;
          requests.clear();
          requestsAfter = undefined;
          queuePosition = 0;
          if (job && callers.comparisons) void run(() => read(), { focus: '[data-purchase-job]' });
          else paint('[data-purchase-job]');
        }
        if (select.hasAttribute('data-purchase-account')) { draftAccount = select.value; paint('[data-purchase-account]'); }
        if (select.hasAttribute('data-purchase-attachment') && select.value) {
          quote = input.quoteChoices?.[Number(select.value)]; paint('[data-purchase-attachment]');
        }
      });

      const compare = () => {
        const target = job;
        const feature = callers.comparisons;
        if (!target || !feature || !comparisonsSupported) return;
        const mail = mode === 'form' ? input.origin : undefined;
        const origin = mail && quote && input.quoteChoices?.includes(quote)
          ? { slug: mail.slug, record_id: mail.record_id } : undefined;
        const emailQuote = mail && quote ? { ...quote, origin, supplier: editTerms.supplier, supplier_email: editTerms.supplier_email } : undefined;
        void openPurchaseComparisons({ document: doc, job: target, callers: feature, signal: ui.signal,
          files: opts.files, preview: opts.preview, emailQuote }).then(id => {
          if (!id || !current()) return;
          void run(async () => {
            const { requests: rows } = await callers.list({ job_id: target.id, request_id: id });
            if (!current()) return;
            const request = rows.find(row => row.id === id);
            if (!request) throw new Error('The purchase request is unavailable. Refresh this job’s purchases.');
            requests.set(id, request);
            showRequest(request);
            opts.changed?.(target.id);
          }, { focus: '[data-purchase-detail-heading]' });
        });
      };
      const action = (event: MouseEvent) => {
        if (!current() || busy) return;
        const pressed = (event.target as Element).closest<HTMLButtonElement>('[data-purchase-action]');
        const row = selected;
        switch (pressed?.dataset.purchaseAction) {
          case 'new':
            startForm();
            error = note = '';
            paint('[data-purchase-form-heading]');
            break;
          case 'compare': compare(); break;
          case 'jobs-more': void run(() => loadJobs(jobsAfter), { focus: '[data-purchase-job]' }); break;
          case 'jobs-retry': void run(() => loadJobs(), { focus: '[data-purchase-job]' }); break;
          case 'more': {
            const next = requestsAfter;
            if (next) void run(() => read(next), {
              focus: `.purchase-request-list > li:nth-child(${requests.size + 1}) button`,
              fallback: '[data-purchase-queue-heading]', view: 'board',
            });
            break;
          }
          case 'select': {
            const request = requests.get(pressed.dataset.purchaseId!);
            if (request) {
              if (selected?.id !== request.id && feedbackView === 'detail') error = note = '';
              showRequest(request);
              paint('[data-purchase-detail-heading]');
            }
            break;
          }
          case 'back': {
            const id = selected?.id;
            resetRequestActions();
            selected = undefined;
            mode = 'board';
            void run(() => read(undefined, requests.size), {
              focus: id ? rowControl(id) : '[data-purchase-queue-heading]',
              fallback: '[data-purchase-queue-heading]', view: 'board',
            });
            break;
          }
          case 'file':
            if (opts.files) void run(async () => {
              const chosen = (await openExistingFilePicker(doc, opts.files!, [], ui.signal, undefined, opts.preview,
                { single: true, title: 'Choose the supplier quote' }))?.[0];
              if (current() && chosen) quote = quoteFromSelection(chosen);
            }, { focus: '[data-purchase-action="file"]' });
            break;
          case 'edit':
            if (row) {
              startForm(row);
              error = note = '';
              paint('[data-purchase-form-heading]');
            }
            break;
          case 'save':
            if (job && quote && [...form.querySelectorAll<HTMLInputElement>('input[required],textarea[required],select[required]')].every(field => field.reportValidity())) {
              const terms = { ...editTerms, quote: quote.selection };
              const request: PurchaseRequestChange = row ? { action: 'revise', id: row.id, revision: row.revision, terms }
                : { action: 'create', key: creationKey, job_id: job.id, terms,
                  ...(input.origin ? { origin: { slug: input.origin.slug, record_id: input.origin.record_id } } : {}) };
              void run(async () => { await save(request); }, { focus: '[data-purchase-detail-heading]', write: true });
            }
            break;
          case 'refresh-board':
            void run(() => read(undefined, requests.size), { focus: '[data-purchase-action="refresh-board"]', view: 'board' });
            break;
          case 'refresh':
            void run(() => read(undefined, requests.size), {
              focus: '[data-purchase-detail-heading]', fallback: '[data-purchase-queue-heading]',
            });
            break;
          case 'review':
            if (row) void run(async () => {
              await save({ action: 'review', id: row.id, revision: row.revision, endpoint_id: row.review?.endpoint_id ?? null });
              detailScroller().scrollTop = 0;
            }, { focus: '[data-purchase-action="copy"]', fallback: '[data-purchase-detail-heading]', write: true });
            break;
          case 'show-link':
            if (!link) break;
            linkShown = !linkShown;
            paint('[data-purchase-action="show-link"]');
            break;
          case 'copy': {
            if (!link) break;
            const url = ui.body.querySelector<HTMLInputElement>('[data-purchase-url]');
            void doc.defaultView?.navigator.clipboard?.writeText(link).catch(() => { url?.focus(); url?.select(); });
            if (!doc.defaultView?.navigator.clipboard) { url?.focus(); url?.select(); }
            break;
          }
          case 'order-email':
          case 'review-email':
            void run(() => prepareEmail(pressed.dataset.purchaseAction === 'order-email' ? 'order' : 'review'),
              { focus: '[data-purchase-account]', fallback: '[data-purchase-detail-heading]' });
            break;
          case 'open-email':
            if (row) void run(() => openEmail(row), { focus: '[data-purchase-detail-heading]', write: true });
            break;
          case 'record':
            if (row && supplierReference.trim()) void run(async () => {
              await save({ action: 'record_ordered', id: row.id, revision: row.revision, reference: supplierReference });
            }, { focus: '[data-purchase-detail-heading]', write: true });
            break;
        }
      };
      ui.body.addEventListener('click', action);
      footer.addEventListener('click', action);
      ui.body.addEventListener('click', event => {
        if ((event.target as Element).closest('a') && !busy) { live = undefined; ui.close(); }
      });
      void ui.result.then(() => { if (live === visit) live = undefined; });
      ui.show();
      void run(() => input.job ? read() : loadJobs(), {
        focus: input.job ? '[data-purchase-queue-heading]' : '[data-purchase-form-heading]',
      });
    },
    sync() { if (live && !live.valid()) live.close(); },
    hasInFlightWork: () => !!live || !!compose?.hasInFlightWork(),
    hasUnsavedChanges: () => compose?.hasUnsavedChanges() === true,
    dispose() {
      disposed = true;
      live?.close();
      live = undefined;
      compose?.destroy();
      mailHost?.remove();
    },
  };
};
