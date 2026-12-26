import {
  CUSTOMER_ACCOUNT_PAYMENT_CORRECTION_RECIPE,
  CUSTOMER_ACCOUNT_PAYMENT_MAX_ALLOCATIONS,
  RpcError,
  customerMomentText,
  exactAmountText,
  type Conn,
  type CustomerAccountPaymentCorrectionPreview,
  type CustomerAccountPaymentCorrectionRecord,
  type CustomerAccountPaymentReceipt,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { correctionElements, renderAccountPaymentCorrectionReview } from './customer-account-payment-correction-review.js';
import { ACCOUNT_PAYMENT_CORRECTION_STYLES } from './customer-account-payment-correction-styles.js';
import { setCustomerReviewLink } from './customer-review-link.js';
import { addRecordCodes } from './customer-record-codes.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import type { QuoteSignoffPaymentOptions } from './quote-signoff-payment.js';

export type CustomerAccountPaymentCorrectionsConn = Conn<Pick<ServerRpcRegistry,
  'reception.accounts.payment.receipt' | 'reception.accounts.payment.correction.prepare' | 'reception.accounts.payment.correction.history'
>>;

const STALE_CORRECTION = 'customer_account_correction_stale';
const STALE_PAYMENT_ERRORS = new Set([STALE_CORRECTION, 'customer_account_payment_stale', 'customer_correction_stale']);
const STALE_MESSAGE = 'The payment or invoice entries changed. Reload the payment to reset the amounts and keep your reason.';

export const mountCustomerAccountPaymentCorrections = (opts: {
  document: Document;
  host: HTMLElement;
  conn: CustomerAccountPaymentCorrectionsConn;
  payment?: QuoteSignoffPaymentOptions;
  canReview: () => boolean;
  onChanged: () => void;
  onStateChanged: () => void;
}) => {
  const { document: doc, conn } = opts;
  const add = correctionElements(doc);
  const focusOwner = trackCustomerWorkspaceFocus(doc);
  const root = add(opts.host, 'section');
  root.hidden = true;
  root.setAttribute('data-account-payment-corrections', '');
  root.setAttribute('aria-label', 'Account payment correction');
  add(root, 'style', ACCOUNT_PAYMENT_CORRECTION_STYLES);

  const button = (host: HTMLElement, label: string, click: () => void) => {
    const node = add(host, 'button', label);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  };
  const feedback = (host: HTMLElement) => {
    const node = add(host, 'p');
    node.setAttribute('data-account-correction-feedback', '');
    node.setAttribute('role', 'status');
    node.tabIndex = -1;
    return node;
  };
  const showFeedback = (node: HTMLElement, text: string, error = false) => {
    node.toggleAttribute('data-account-correction-error', error);
    node.textContent = text;
  };
  const focusHeading = (node: HTMLElement, top = node) => {
    node.focus({ preventScroll: true });
    top.scrollIntoView({ block: 'start' });
  };

  const header = add(root, 'header');
  header.className = 'account-correction-header';
  const heading = add(header, 'h4', 'Correct account payment');
  heading.tabIndex = -1;
  const headerActions = add(header, 'div');
  headerActions.className = 'financial-actions';
  const refresh = button(headerActions, 'Refresh account correction', () => {
    if (!dirty && !busy && !queued && !historyBusy) void load();
  });
  const close = button(headerActions, 'Close account payment correction', () => {
    if (reset()) returnFocus?.();
  });

  const form = add(root, 'form');
  form.className = 'account-correction-edit';
  form.setAttribute('aria-label', 'Correct customer account payment');
  const editLayout = add(form, 'div');
  editLayout.className = 'account-correction-layout';
  const entry = add(editLayout, 'div');
  entry.className = 'account-correction-entry';
  const actionField = add(entry, 'div');
  actionField.className = 'financial-field';
  const actionLabel = add(actionField, 'label', 'Account correction action');
  const mode = add(actionField, 'select');
  mode.id = 'recued-account-payment-correction-action';
  actionLabel.htmlFor = mode.id;
  for (const [value, text] of [['correct', 'Correct payment and allocations'], ['void', 'Void all active allocations']] as const) {
    add(mode, 'option', text).value = value;
  }
  const fields = add(entry, 'div');
  fields.className = 'financial-fields';
  const input = (label: string, name: string, type = 'text', maxLength = 512) => {
    const node = add(add(fields, 'label', label), 'input');
    node.name = name;
    node.type = type;
    node.maxLength = maxLength;
    return node;
  };
  const amount = input('Correct account payment total', 'account_correction_amount', 'text', 24);
  amount.inputMode = 'decimal';
  const received = input('Correct account received date', 'account_correction_date', 'date');
  const method = input('Correct account payment method', 'account_correction_method');
  const reference = input('Correct account payment reference', 'account_correction_reference');
  const reason = add(add(entry, 'label', 'Reason for account payment correction'), 'textarea');
  reason.required = true;
  reason.maxLength = 1000;
  const editStatus = feedback(entry);
  const editActions = add(entry, 'div');
  editActions.className = 'financial-actions';
  const prepare = add(editActions, 'button', 'Preview account payment correction');
  prepare.type = 'submit';
  prepare.setAttribute('data-account-correction-primary', '');
  const reloadEdit = button(editActions, 'Reload current payment', () => reloadCurrentPayment());

  const allocationsPanel = add(editLayout, 'div');
  allocationsPanel.className = 'account-correction-allocations';
  add(allocationsPanel, 'h5', 'Invoice allocations');
  add(allocationsPanel, 'p', 'Enter 0 to remove an allocation. Removed entries cannot be restored.');
  const choices = add(allocationsPanel, 'div');
  choices.setAttribute('data-account-correction-allocations', '');

  const reviewView = add(root, 'section');
  reviewView.hidden = true;
  reviewView.className = 'account-correction-review';
  reviewView.setAttribute('aria-label', 'Payment correction review');
  const reviewHeading = add(reviewView, 'h5', 'Review payment correction');
  reviewHeading.tabIndex = -1;
  const reviewLayout = add(reviewView, 'div');
  reviewLayout.className = 'account-correction-layout';
  const totals = add(reviewLayout, 'div');
  totals.className = 'account-correction-totals';
  const decision = add(reviewLayout, 'div');
  decision.className = 'account-correction-actions';
  const reviewStatus = feedback(decision);
  const reviewActions = add(decision, 'div');
  reviewActions.className = 'financial-actions account-correction-controls';
  const review = button(reviewActions, 'Review account payment correction', () => { void submitReview(); });
  review.setAttribute('data-account-correction-primary', '');
  const reloadReview = button(reviewActions, 'Reload current payment', () => reloadCurrentPayment());
  const back = button(reviewActions, 'Back to Edit', () => {
    if (busy || queued) return;
    prepared = null;
    showFeedback(editStatus, stale ? STALE_MESSAGE : '', stale);
    controls();
    focusHeading(heading);
  });
  const runs = add(reviewActions, 'a', 'Review correction in Logs');
  runs.hidden = true;
  const evidence = add(reviewLayout, 'div');
  evidence.className = 'account-correction-evidence';
  evidence.setAttribute('data-account-correction-preview', '');

  const historyPanel = add(root, 'div');
  historyPanel.className = 'account-correction-history';
  const historyHeader = add(historyPanel, 'div');
  historyHeader.className = 'account-correction-history-header';
  add(historyHeader, 'h5', 'Account payment correction history');
  const historyRefresh = button(historyHeader, 'Refresh account correction history', () => { void loadHistory(cursor, [...previous]); });
  const historyStatus = add(historyPanel, 'p');
  historyStatus.setAttribute('role', 'status');
  const history = add(historyPanel, 'div');
  history.setAttribute('data-account-correction-history', '');
  const paging = add(historyPanel, 'div');
  paging.className = 'financial-actions';
  const newer = button(paging, 'Newer account corrections', () => {
    if (previous.length) void loadHistory(previous.at(-1), previous.slice(0, -1));
  });
  const older = button(paging, 'Older account corrections', () => {
    if (next) void loadHistory(next, [...previous, cursor]);
  });

  let disposed = false;
  let busy = false;
  let historyBusy = false;
  let dirty = false;
  let queued = false;
  let stale = false;
  let generation = 0;
  let historyGeneration = 0;
  let paymentId = '';
  let copy: CustomerAccountPaymentReceipt | null = null;
  let prepared: CustomerAccountPaymentCorrectionPreview | null = null;
  let requestKey = crypto.randomUUID();
  let returnFocus: (() => void) | undefined;
  let cursor: string | undefined;
  let next: string | undefined;
  let previous: Array<string | undefined> = [];
  const allocations = new Map<string, HTMLInputElement>();
  const message = (error: unknown) => error instanceof Error ? error.message : 'The account payment correction could not be loaded. Try again.';

  const controls = () => {
    form.hidden = prepared !== null;
    reviewView.hidden = prepared === null;
    const locked = busy || queued || !copy;
    const replaceAllocations = mode.value !== 'void';
    mode.disabled = reason.disabled = locked;
    fields.hidden = !replaceAllocations;
    allocationsPanel.hidden = !replaceAllocations || !copy;
    for (const field of [amount, received, method, reference, ...allocations.values()]) {
      field.disabled = locked || !replaceAllocations;
    }
    amount.required = received.required = replaceAllocations;
    prepare.disabled = locked || stale || !opts.payment || !allocations.size;
    review.hidden = queued;
    review.disabled = busy || queued || stale || !prepared || !opts.payment;
    back.hidden = queued;
    back.disabled = busy || queued;
    reloadEdit.hidden = reloadReview.hidden = !stale;
    reloadEdit.disabled = reloadReview.disabled = busy || queued;
    close.disabled = busy || historyBusy;
    refresh.hidden = prepared !== null || stale;
    refresh.disabled = busy || dirty || queued || historyBusy;
    historyRefresh.disabled = busy || historyBusy;
    newer.disabled = historyRefresh.disabled || !previous.length;
    older.disabled = historyRefresh.disabled || !next;
    opts.onStateChanged();
  };

  const reset = () => {
    if (disposed || busy || historyBusy) return false;
    generation++;
    historyGeneration++;
    root.hidden = true;
    copy = prepared = null;
    stale = dirty = queued = false;
    paymentId = '';
    form.reset();
    allocations.clear();
    choices.replaceChildren();
    totals.replaceChildren();
    evidence.replaceChildren();
    history.replaceChildren();
    setCustomerReviewLink(doc, runs, undefined, '#reception/accounts');
    controls();
    return true;
  };

  const renderHistory = (entry: CustomerAccountPaymentCorrectionRecord) => {
    const card = add(history, 'article');
    card.setAttribute('data-account-correction-id', entry.correction_id);
    const money = (amount: string) => exactAmountText(amount, entry.currency);
    const state = entry.applied_at === null ? 'Correction prepared for the payment of' : entry.action === 'void' ? 'Voided account payment of' : 'Corrected account payment of';
    add(card, 'h6', `${state} ${money(entry.before_amount)}`);
    add(card, 'p', `${money(entry.before_amount)} → ${money(entry.after_amount)}. ${entry.applied_at === null ? 'Prepared only.' : 'Applied ' + customerMomentText(entry.applied_at, opts.payment?.serverTimeZone?.()) + '.'}`);
    add(card, 'p', `Reason: ${entry.reason}`);
    for (const allocation of entry.allocations) {
      add(card, 'p', `${allocation.invoice_ref}: ${money(allocation.before.amount)} → ${allocation.after ? money(allocation.after.amount) : 'removed'}. Outstanding ${money(allocation.before_balance.outstanding)} → ${money(allocation.after_balance.outstanding)}.`);
    }
    addRecordCodes(doc, card, [['Correction', entry.correction_id], ['Prepared in app', entry.prepared_by], ['Reviewed run', entry.run_id], ['Approved by', entry.actor]]);
  };

  const loadHistory = async (desired?: string, prior: Array<string | undefined> = []) => {
    if (disposed || !paymentId || historyBusy) return;
    const id = paymentId, current = ++historyGeneration;
    historyBusy = true;
    historyStatus.textContent = 'Loading correction history…';
    controls();
    try {
      const result = await conn('reception.accounts.payment.correction.history', {
        account_payment_id: id, limit: 25, ...(desired ? { cursor: desired } : {}),
      });
      if (disposed || current !== historyGeneration || id !== paymentId) return;
      if (result.corrections.some(entry => entry.account_payment_id !== id)) throw new Error('Correction history does not match this payment.');
      cursor = desired;
      previous = prior;
      next = result.next_cursor;
      history.replaceChildren();
      result.corrections.forEach(renderHistory);
      historyStatus.textContent = result.corrections.length ? `Correction history page ${prior.length + 1}.` : 'No account payment corrections recorded.';
    } catch (error) {
      if (!disposed && current === historyGeneration) historyStatus.textContent = message(error);
    } finally {
      if (!disposed && current === historyGeneration) {
        historyBusy = false;
        controls();
      }
    }
  };

  const readReceipt = async (id: string) => {
    const receipt = await conn('reception.accounts.payment.receipt', { account_payment_id: id });
    if (receipt.payment.account_payment_id !== id || receipt.payment.applied_at === null
      || !/^[a-f0-9]{64}$/.test(receipt.statement_hash) || receipt.format !== 'recued.customer-account-payment-receipt'
      || receipt.version !== 1 || !receipt.allocations.length || receipt.allocations.length > CUSTOMER_ACCOUNT_PAYMENT_MAX_ALLOCATIONS) {
      throw new Error('The receipt does not match this recorded payment.');
    }
    return receipt;
  };

  const load = async (keepReason = false) => {
    if (disposed || busy || !paymentId) return;
    const id = paymentId, current = ++generation;
    const draftReason = keepReason ? reason.value : '';
    busy = true;
    copy = prepared = null;
    queued = false;
    dirty = !!draftReason;
    requestKey = crypto.randomUUID();
    form.reset();
    reason.value = draftReason;
    choices.replaceChildren();
    allocations.clear();
    totals.replaceChildren();
    evidence.replaceChildren();
    setCustomerReviewLink(doc, runs, undefined, '#reception/accounts');
    showFeedback(editStatus, 'Loading the current payment receipt…');
    controls();
    if (keepReason) focusHeading(heading);
    const historyLoad = loadHistory();

    try {
      const receipt = await readReceipt(id);
      if (disposed || current !== generation) return;
      copy = receipt;
      stale = false;
      heading.textContent = `Correct account payment — ${receipt.payment.customer}`;
      amount.value = receipt.current_allocated;
      const common = receipt.allocations.find(allocation => allocation.current_payment)?.current_payment;
      received.value = common?.received_on ?? '';
      method.value = common?.method ?? '';
      reference.value = common?.reference ?? '';

      for (const allocation of receipt.allocations) {
        const { current_payment: existing, invoice_ref: invoiceRef } = allocation;
        if (!existing) {
          add(choices, 'p', `${invoiceRef} · Removed`);
          continue;
        }
        const label = add(choices, 'label');
        const facts = add(label, 'span');
        facts.className = 'account-correction-allocation-facts';
        add(facts, 'strong', invoiceRef);
        const balance = add(facts, 'span', `Allocated ${exactAmountText(existing.amount, receipt.payment.currency)} · Outstanding ${exactAmountText(allocation.current_outstanding, receipt.payment.currency)}`);
        balance.className = 'account-correction-current';
        balance.id = `recued-correction-balance-${allocation.payment_id}`;
        const field = add(label, 'input');
        field.setAttribute('aria-label', `${invoiceRef} · Correct allocation`);
        field.setAttribute('aria-describedby', balance.id);
        field.setAttribute('data-account-correction-payment', allocation.payment_id);
        field.inputMode = 'decimal';
        field.value = existing.amount;
        field.required = true;
        field.maxLength = 24;
        allocations.set(allocation.payment_id, field);
      }
      showFeedback(editStatus, !allocations.size ? 'All entries have been removed. The receipt and correction history are available.'
        : keepReason ? 'Payment refreshed. Check the current amounts and preview again.' : '');
    } catch (error) {
      if (!disposed && current === generation) showFeedback(editStatus, message(error), true);
    } finally {
      await historyLoad;
      if (!disposed && current === generation) {
        busy = false;
        controls();
      }
    }
  };

  const reloadCurrentPayment = () => {
    if (stale && !busy && !queued) void load(true);
  };
  const showFailure = (status: HTMLElement, error: unknown) => {
    if (error instanceof RpcError && STALE_PAYMENT_ERRORS.has(error.code)) stale = true;
    showFeedback(status, stale ? STALE_MESSAGE : message(error), true);
  };

  const submitReview = async () => {
    if (disposed || busy || queued || stale || !copy || !prepared || !opts.payment || !opts.canReview()) return;
    const snapshot = copy, target = prepared, current = ++generation;
    const ownsFocus = focusOwner.capture();
    let focusTarget: HTMLElement = reviewStatus;
    busy = true;
    showFeedback(reviewStatus, 'Checking the payment and opening owner approval…');
    controls();

    try {
      const inventory = await opts.payment.listRecipes();
      if (disposed || current !== generation) return;
      const matches = inventory.recipes.filter(entry => entry.recipe_id === CUSTOMER_ACCOUNT_PAYMENT_CORRECTION_RECIPE
        && entry.recipe.recipe_id === CUSTOMER_ACCOUNT_PAYMENT_CORRECTION_RECIPE && entry.version >= 1
        && entry.recipe.version === entry.version && entry.recipe.metadata?.recipe_bundle === 'recued-core/reception-approval');
      if (matches.length !== 1) throw new Error('Install or update Reception — Approval from Packs before reviewing account payment corrections.');

      const fresh = await readReceipt(snapshot.payment.account_payment_id);
      if (disposed || current !== generation) return;
      if (fresh.statement_hash !== snapshot.statement_hash || fresh.payment.account_id !== snapshot.payment.account_id) {
        throw new RpcError(STALE_CORRECTION, STALE_MESSAGE);
      }
      const result = await opts.payment.execute({ recipe_id: CUSTOMER_ACCOUNT_PAYMENT_CORRECTION_RECIPE, config: { ...target.review } });
      if (disposed || current !== generation) return;

      if (result.awaiting_approval === true) {
        queued = true;
        dirty = false;
        setCustomerReviewLink(doc, runs, result.run_id, '#reception/accounts');
        showFeedback(reviewStatus, 'Account payment correction is waiting for your approval in Logs.');
        if (!runs.hidden) focusTarget = runs;
      } else if (result.success === true && result.run_terminated === undefined) {
        const saved = await conn('reception.accounts.payment.correction.history', { account_payment_id: paymentId, limit: 100 });
        if (disposed || current !== generation) return;
        if (!saved.corrections.some(entry => entry.correction_id === target.correction.correction_id && entry.applied_at !== null)) {
          throw new Error('The correction is unconfirmed. Check Logs before trying again.');
        }
        queued = true;
        dirty = false;
        showFeedback(reviewStatus, 'Account payment correction applied. View the updated receipt in payment history.');
        opts.onChanged();
      } else {
        throw new Error('The correction was not confirmed. Check Logs before trying again.');
      }
      await loadHistory();
    } catch (error) {
      if (!disposed && current === generation) {
        showFailure(reviewStatus, error);
        if (stale) focusTarget = reloadReview;
      }
    } finally {
      if (!disposed && current === generation) {
        busy = false;
        controls();
        if (ownsFocus()) focusTarget.focus();
      }
    }
  };

  const changeDraft = () => {
    if (busy || queued || form.hidden) return;
    dirty = true;
    requestKey = crypto.randomUUID();
    if (!stale) showFeedback(editStatus, '');
    controls();
  };
  form.addEventListener('input', event => {
    if (event.target !== mode) changeDraft();
  });
  mode.addEventListener('change', changeDraft);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (disposed || busy || queued || stale || form.hidden || !copy || !allocations.size || !opts.payment || !opts.canReview()) return;
    const snapshot = copy, current = ++generation;
    const ownsFocus = focusOwner.capture();
    const voidPayment = mode.value === 'void';
    busy = true;
    showFeedback(editStatus, 'Preparing the correction preview…');
    controls();
    try {
      const preview = await conn('reception.accounts.payment.correction.prepare', {
        request_key: requestKey,
        account_payment_id: snapshot.payment.account_payment_id,
        expected_receipt_hash: snapshot.statement_hash,
        action: voidPayment ? 'void' : 'correct',
        reason: reason.value,
        ...(voidPayment ? {} : {
          amount: amount.value.trim(),
          received_on: received.value,
          method: method.value,
          reference: reference.value,
          allocations: [...allocations].map(([id, field]) => ({ payment_id: id, amount: field.value.trim() })),
        }),
      });
      if (disposed || current !== generation) return;
      if (preview.correction.account_payment_id !== paymentId || preview.correction.account_id !== snapshot.payment.account_id
        || preview.review.correction_id !== preview.correction.correction_id || !/^[a-f0-9]{64}$/.test(preview.review.expected_plan_hash)) {
        throw new Error('The correction preview does not match this payment.');
      }
      renderAccountPaymentCorrectionReview(doc, totals, evidence, preview);
      prepared = preview;
      queued = preview.correction.applied_at !== null;
      dirty = !queued;
      showFeedback(reviewStatus, queued ? 'This correction is already applied. Refresh its receipt.'
        : voidPayment ? 'Approval will remove all active allocations.' : 'Review the changes before requesting owner approval.');
      void loadHistory();
      if (queued) opts.onChanged();
    } catch (error) {
      if (!disposed && current === generation) showFailure(editStatus, error);
    } finally {
      if (!disposed && current === generation) {
        busy = false;
        controls();
        if (ownsFocus()) {
          if (prepared) focusHeading(reviewHeading, heading);
          else (stale ? reloadEdit : editStatus).focus();
        }
      }
    }
  });

  return {
    async open(id: string, onClosed: () => void) {
      if (disposed || busy || !root.hidden || !opts.canReview()) return;
      paymentId = id;
      returnFocus = onClosed;
      root.hidden = false;
      heading.textContent = 'Correct account payment';
      focusHeading(heading);
      cursor = next = undefined;
      previous = [];
      history.replaceChildren();
      await load();
    },
    reset,
    isOpen: () => !root.hidden,
    hasUnsavedChanges: () => dirty,
    hasInFlightWork: () => busy || historyBusy,
    dispose() {
      disposed = true;
      generation++;
      historyGeneration++;
      focusOwner.dispose();
      root.remove();
    },
  };
};
