import { mountCustomerFinancialWorkspaceStyles } from './customer-financial-workspace-styles.js';
import { CUSTOMER_ACCOUNTS_STYLES } from './customer-accounts-styles.js';
import { accountStatementDocument } from './customer-financial-document.js';
import { focusCustomerWorkspace, restoreCustomerWorkspaceControl, trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { mountCustomerAccountContactDefaults, readCustomerAccountContactDefaults, type CustomerAccountContactDefaultsConn } from './customer-account-contact-defaults.js';
import { mountCustomerAccountPaymentReminders, type CustomerAccountPaymentReminderConn } from './customer-account-payment-reminders.js';
import { customerAccountStatementLines, CUSTOMER_ACCOUNT_MAX_JOBS, type Conn, type ServerRpcRegistry, type CustomerAccount,
  type CustomerAccountStatement, type CustomerJob } from '@recued/contracts';
import type { MailComposeDeps } from '../mail/mail-compose-host.js';
import { mountCustomerAccountPayments, type CustomerAccountPaymentsConn } from './customer-account-payments.js';
import { mountCustomerAccountWork } from './customer-account-work.js';
import type { QuoteSignoffPaymentOptions } from './quote-signoff-payment.js';
import { customerStatementHtml, mountCustomerStatementView } from './customer-statement-view.js';
import { receptionCustomerAccountWorkAddress, receptionSectionAddress } from './navigation.js';
import { addRecordCodes } from './customer-record-codes.js';
import { fileNameDay, fileNameOf } from '../shell/file-name.js';

export type CustomerAccountsConn = CustomerAccountContactDefaultsConn & CustomerAccountPaymentReminderConn & CustomerAccountPaymentsConn
  & Conn<Pick<ServerRpcRegistry, 'reception.accounts.list' | 'reception.accounts.get' | 'reception.accounts.save'
    | 'reception.accounts.statement' | 'reception.accounts.statement.draft' | 'reception.accounts.work' | 'reception.jobs.list'>>;

export const customerAccountStatementHtml = (statement: CustomerAccountStatement) =>
  customerStatementHtml('Customer account statement', customerAccountStatementLines(statement), accountStatementDocument(statement));

const directoryAddress = receptionSectionAddress('accounts').hash;
const sections = ['work', 'payments', 'statement'] as const;
type AccountSection = typeof sections[number];
type AccountView = AccountSection | 'edit' | 'contact' | 'saved';

type DirectoryPosition = {
  cursor?: string;
  previous: Array<string | undefined>;
  scrollTop: number;
  accountId?: string;
};

const readPosition = (history: History | undefined): DirectoryPosition | undefined => {
  const saved = history?.state?.recuedCustomerAccounts;
  if (!saved || (saved.cursor !== undefined && typeof saved.cursor !== 'string')
      || !Array.isArray(saved.previous) || !saved.previous.every((item: unknown) => item === undefined || typeof item === 'string')
      || !Number.isFinite(saved.scrollTop) || saved.scrollTop < 0
      || (saved.accountId !== undefined && typeof saved.accountId !== 'string')) return undefined;
  return saved;
};

/** The directory and the selected account share a mount so returning keeps the loaded page. */
export const mountCustomerAccountsPanel = (opts: {
  host: HTMLElement; document: Document; conn: CustomerAccountsConn; mail?: MailComposeDeps;
  payment?: QuoteSignoffPaymentOptions; onChanged?: () => void; canReviewEmail?: () => boolean;
  onStateChanged?: () => void; now?: () => number; routed?: boolean;
}) => {
  const { document: doc, conn } = opts;
  const window = doc.defaultView;
  const pane = () => opts.host.closest<HTMLElement>('[data-recued-webclient-content]');
  const focusOwner = trackCustomerWorkspaceFocus(doc);
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, host: HTMLElement) => {
    const node = doc.createElement(tag); node.textContent = text; host.appendChild(node); return node;
  };
  const button = (text: string, host: HTMLElement, click: () => void) => {
    const node = add('button', text, host); node.type = 'button'; node.addEventListener('click', click); return node;
  };
  const root = add('section', '', opts.host);
  root.hidden = true;
  root.setAttribute('data-customer-accounts', '');
  root.setAttribute('aria-label', 'Customer accounts');
  mountCustomerFinancialWorkspaceStyles(doc, root);
  add('style', CUSTOMER_ACCOUNTS_STYLES, root);

  const directory = add('section', '', root);
  directory.setAttribute('data-account-directory', '');
  const directoryHeader = add('header', '', directory);
  const directoryHeading = add('h2', 'Customer accounts', directoryHeader);
  directoryHeading.tabIndex = -1;
  const toolbar = add('div', '', directoryHeader);
  toolbar.setAttribute('data-account-actions', '');
  const fresh = button('New account', toolbar, () => {
    if (!canReplace()) return;
    rememberDirectory();
    void edit({ account_id: crypto.randomUUID(), revision: 0, customer: '', job_ids: [], created_at: 0, updated_at: 0 }, fresh);
  });
  fresh.setAttribute('aria-label', 'New customer account');
  fresh.setAttribute('data-new-account', '');
  const refresh = button('Refresh', toolbar, () => {
    if (canReplace()) void loadAccounts(cursor, previous, refresh);
  });
  refresh.setAttribute('aria-label', 'Refresh customer accounts');
  const close = button('Close customer accounts', toolbar, () => {
    if (!canReplace()) return;
    generation++;
    root.hidden = true;
    returnFocus?.();
  });
  const paging = add('div', '', directoryHeader);
  paging.setAttribute('data-account-paging', '');
  const status = add('p', '', paging);
  status.setAttribute('role', 'status');
  const newer = button('Previous', paging, () => {
    if (canReplace() && previous.length) void loadAccounts(previous.at(-1), previous.slice(0, -1), newer);
  });
  const older = button('More', paging, () => {
    if (canReplace() && next) void loadAccounts(next, [...previous, cursor], older);
  });
  newer.setAttribute('aria-label', 'Previous accounts');
  older.setAttribute('aria-label', 'More accounts');
  const list = add('div', '', directory);
  list.setAttribute('data-customer-account-list', '');

  const detail = add('section', '', root);
  detail.hidden = true;
  detail.setAttribute('data-account-detail', '');
  const back = add('a', 'Back to customer accounts', detail);
  back.href = directoryAddress;
  back.setAttribute('aria-label', 'Back to customer accounts');
  back.setAttribute('data-account-back', '');
  back.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!canReplace()) { event.preventDefault(); return; }
    if (!opts.routed || !accountId) { event.preventDefault(); showDirectory(); }
  });
  const context = add('header', '', detail);
  context.setAttribute('data-account-context', '');
  const identity = add('div', '', context);
  const accountHeading = add('h2', 'Customer account', identity);
  accountHeading.id = 'recued-customer-account-heading';
  accountHeading.tabIndex = -1;
  detail.setAttribute('aria-labelledby', accountHeading.id);
  const accountSummary = add('p', '', identity);
  const menu = add('details', '', context);
  menu.setAttribute('data-account-more', '');
  const menuToggle = add('summary', 'More', menu);
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    menuToggle.focus();
  });
  const accountActions = add('div', '', menu);
  const editAccount = button('Edit account and linked jobs', accountActions, () => {
    if (account) openEditor(account.account_id, editAccount);
  });
  const contactAccount = button('Edit contact defaults', accountActions, () => {
    if (account && canReplace()) openContact(account, view, contactAccount);
  });
  const feedback = add('p', '', detail);
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('data-account-feedback', '');
  const retryAccount = button('Retry loading account', detail, () => {
    if (accountId) openAccount(accountId);
  });
  retryAccount.hidden = true;

  const tabs = add('div', '', detail);
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Account sections');
  tabs.setAttribute('data-account-view-tabs', '');
  const views = {
    work: add('div', '', detail),
    payments: add('div', '', detail),
    statement: add('div', '', detail),
  };
  const tab = (id: AccountSection, label: string) => {
    const control = button(label, tabs, () => openSection(id));
    control.id = 'recued-account-tab-' + id;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-controls', 'recued-account-panel-' + id);
    const panel = views[id];
    panel.id = 'recued-account-panel-' + id;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', control.id);
    panel.setAttribute('data-account-pane', '');
    return control;
  };
  const tabButtons = { work: tab('work', 'Work'), payments: tab('payments', 'Payments'), statement: tab('statement', 'Statement') };
  tabs.addEventListener('keydown', event => {
    const available = sections.filter(id => !tabButtons[id].disabled);
    const index = available.findIndex(id => tabButtons[id] === event.target);
    if (index < 0) return;
    let target: AccountSection | undefined;
    if (event.key === 'ArrowLeft') target = available[(index + available.length - 1) % available.length];
    if (event.key === 'ArrowRight') target = available[(index + 1) % available.length];
    if (event.key === 'Home') target = available[0];
    if (event.key === 'End') target = available.at(-1);
    if (!target) return;
    event.preventDefault();
    openSection(target);
    tabButtons[target].focus();
  });
  const follow = opts.mail ? button('Payment follow-up', views.payments, () => {
    if (account && canReplace()) openFollowUp(account, follow);
  }) : null;
  const contactHost = add('div', '', detail);
  const reminderHost = add('div', '', detail);

  const savedAccount = add('section', '', detail);
  savedAccount.hidden = true;
  savedAccount.tabIndex = -1;
  savedAccount.setAttribute('aria-label', 'Saved customer account');
  savedAccount.className = 'financial-stack';
  const savedText = add('p', '', savedAccount);
  const savedReference = add('div', '', savedAccount);
  const editor = add('form', '', detail);
  editor.hidden = true;
  editor.setAttribute('aria-label', 'Edit customer account');
  const editHeading = add('h3', 'New customer account', editor);
  const nameLabel = add('label', 'Customer account name', editor);
  const name = add('input', '', nameLabel);
  name.required = true; name.maxLength = 200; name.name = 'customer_account_name';
  add('p', 'Choose the jobs that belong to this account. Removing a job preserves its invoices and history.', editor);
  const chosen = add('div', '', editor);
  chosen.className = 'financial-stack';
  chosen.setAttribute('aria-label', 'Selected account jobs');
  const finder = add('fieldset', '', editor);
  add('legend', 'Find jobs to link', finder);
  const searchLabel = add('label', 'Search jobs to link', finder);
  const search = add('input', '', searchLabel);
  search.type = 'search'; search.maxLength = 200;
  const find = button('Find customer jobs', finder, () => { if (!busy) { jobQuery = search.value.trim(); void loadJobs(); } });
  const candidates = add('div', '', finder);
  candidates.setAttribute('data-account-job-choices', '');
  const jobMore = button('More jobs to link', finder, () => { if (!busy && jobNext) void loadJobs(jobNext); });
  const confirmation = add('label', '', editor);
  confirmation.className = 'account-confirmation';
  const confirm = add('input', '', confirmation);
  confirm.type = 'checkbox';
  add('span', 'I confirm these jobs belong to this customer account.', confirmation);
  const editorActions = add('div', '', editor);
  editorActions.className = 'financial-actions';
  const save = add('button', 'Save customer account', editor);
  save.type = 'submit';
  editorActions.append(save);
  const discard = button('Discard account edits', editorActions, () => {
    if (busy) return;
    dirty = false;
    editing = null;
    if (!accountId && !lastSaved) { showDirectory(); return; }
    setView(lastSaved ? 'saved' : 'work');
    if (editSource === editAccount) menu.open = true;
    (editSource?.isConnected ? editSource : tabButtons.work).focus();
  });

  let disposed = false;
  let busy = false;
  let dirty = false;
  let generation = 0;
  let cursor: string | undefined;
  let next: string | undefined;
  let previous: Array<string | undefined> = [];
  let hasPage = false;
  let pageAccounts: CustomerAccount[] = [];
  let position = opts.routed ? readPosition(window?.history) : undefined;
  let accountId: string | undefined;
  let account: CustomerAccount | undefined;
  let accountRead = 0;
  let work: ReturnType<typeof mountCustomerAccountWork> | undefined;
  let view: AccountView = 'work';
  let savedSection: 'statement' | 'payments' | undefined;
  let returnFocus: (() => void) | undefined;
  let editSource: HTMLElement | undefined;
  let jobNext: string | undefined;
  let jobQuery = '';
  let selected = new Set<string>();
  let editing: CustomerAccount | null = null;
  let lastSaved: CustomerAccount | null = null;
  const knownJobs = new Map<string, CustomerJob>();
  let contacts: ReturnType<typeof mountCustomerAccountContactDefaults> | undefined;
  let reminders: ReturnType<typeof mountCustomerAccountPaymentReminders> | null = null;
  const refreshControls = () => { queueMicrotask(() => { if (!disposed) controls(); }); };
  const refreshPaymentControls = () => { queueMicrotask(() => { if (!disposed) { payments.updateControls(); controls(); } }); };
  const statement = mountCustomerStatementView<CustomerAccountStatement>({
    host: views.statement, document: doc, kind: 'account', mail: opts.mail, onStateChanged: refreshPaymentControls,
    canReviewEmail: () => contacts?.isOpen() !== true && !dirty && !reminders?.isOpen() && !reminders?.hasUnsavedChanges()
      && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork() && !payments.hasUnsavedChanges()
      && !payments.hasOpenEmail() && !payments.hasInFlightWork() && opts.canReviewEmail?.() !== false,
    read: id => conn('reception.accounts.statement', { account_id: id }),
    contactDefaults: copy => readCustomerAccountContactDefaults(conn, copy.account_id),
    prepare: (copy, sender, recipient) => conn('reception.accounts.statement.draft', {
      account_id: copy.account_id, expected_statement_hash: copy.statement_hash, sender_mail_instance: sender, recipient_email: recipient,
    }),
    validate: (copy, id) => copy.format === 'recued.customer-account-statement' && copy.version === 1 && copy.account_id === id
      && copy.jobs.length > 0 && copy.jobs.length <= CUSTOMER_ACCOUNT_MAX_JOBS && copy.balances.length > 0,
    documentModel: accountStatementDocument,
    lines: customerAccountStatementLines,
    heading: copy => 'Customer account statement — ' + copy.customer,
    fileName: copy => fileNameOf('account-statement', [copy.customer, fileNameDay(copy.captured_at)], 'html'),
  });
  const payments = mountCustomerAccountPayments({
    host: views.payments, document: doc, conn, payment: opts.payment, mail: opts.mail, onStateChanged: refreshControls,
    canReview: () => contacts?.isOpen() !== true && !dirty && !reminders?.isOpen() && !reminders?.hasUnsavedChanges()
      && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork() && !statement.hasUnsavedChanges()
      && !statement.hasOpenEmail() && !statement.hasInFlightWork() && opts.canReviewEmail?.() !== false,
    onChanged: () => opts.onChanged?.(),
  });
  const canUseReminder = () => contacts?.isOpen() !== true && !busy && !dirty && !statement.hasUnsavedChanges()
    && !statement.hasOpenEmail() && !statement.hasInFlightWork() && !payments.hasUnsavedChanges()
    && !payments.hasOpenEmail() && !payments.hasInFlightWork() && opts.canReviewEmail?.() !== false;
  const mountReminders = () => opts.mail ? mountCustomerAccountPaymentReminders({
    host: reminderHost, document: doc, conn, mail: opts.mail, now: opts.now, autoLoad: false,
    canChange: canUseReminder, canReviewEmail: canUseReminder, onChanged: () => opts.onChanged?.(),
    onStateChanged: refreshPaymentControls,
  }) : null;
  reminders = mountReminders();
  contacts = mountCustomerAccountContactDefaults({
    host: contactHost, document: doc, conn, mail: opts.mail, onStateChanged: refreshControls,
    canChange: () => !busy && !dirty && !reminders?.isOpen() && !reminders?.hasInFlightWork() && !reminders?.hasOpenEmail()
      && !statement.hasUnsavedChanges() && !statement.hasOpenEmail() && !statement.hasInFlightWork()
      && !payments.hasUnsavedChanges() && !payments.hasOpenEmail() && !payments.hasInFlightWork() && opts.canReviewEmail?.() !== false,
  });
  const viewSaved = button('View saved account statement', savedAccount, () => {
    if (!lastSaved || !canReplace()) return;
    savedSection = 'statement';
    controls();
    void statement.open(lastSaved.account_id, () => {
      savedSection = undefined;
      controls();
      if (!disposed) (view === 'edit' ? name : viewSaved).focus();
    });
  });
  const contactSaved = button('Edit saved account contact defaults', savedAccount, () => {
    if (lastSaved && canReplace()) openContact(lastSaved, 'saved', contactSaved);
  });
  const editSaved = button('Edit saved customer account', savedAccount, () => {
    if (lastSaved) openEditor(lastSaved.account_id, editSaved);
  });
  const paySaved = button('Open saved account payments', savedAccount, () => {
    if (!lastSaved || !canReplace()) return;
    savedSection = 'payments';
    controls();
    void payments.open(lastSaved.account_id, () => {
      savedSection = undefined;
      controls();
      if (!disposed) paySaved.focus();
    });
  });
  const followSaved = reminders ? button('Follow up on saved account payment', savedAccount, () => {
    if (lastSaved && canReplace()) openFollowUp(lastSaved, followSaved);
  }) : null;

  function inFlight() {
    return busy || contacts?.hasInFlightWork() === true || reminders?.hasInFlightWork() === true
      || statement.hasInFlightWork() || payments.hasInFlightWork();
  }
  function hasOpenEmail() {
    return contacts?.isOpen() === true || statement.hasOpenEmail() || payments.hasOpenEmail() || reminders?.hasOpenEmail() === true;
  }
  function hasUnsavedChanges() {
    return dirty || contacts?.hasUnsavedChanges() === true || statement.hasUnsavedChanges()
      || payments.hasUnsavedChanges() || reminders?.hasUnsavedChanges() === true;
  }
  function canReplace() {
    if (disposed || inFlight()) return false;
    if (hasUnsavedChanges() || hasOpenEmail() || reminders?.isOpen()) {
      feedback.textContent = contacts?.isOpen() === true ? 'Save or discard the contact edits, then close contact defaults before changing accounts.'
        : 'Save or discard account edits, and close the follow-up, payment or email before changing accounts.';
      return false;
    }
    return true;
  }
  const accountLinks = () => [...list.querySelectorAll<HTMLAnchorElement>('[data-account-open]')];
  const accountLink = (id: string | undefined) => accountLinks().find(link => link.dataset.accountOpen === id);
  function controls() {
    const working = inFlight() || contacts?.isOpen() === true;
    const editingAccount = view === 'edit';
    const showingSaved = view === 'saved';
    const expanded = !!accountId || editingAccount || showingSaved || view === 'contact';
    root.toggleAttribute('data-account-expanded', expanded);
    detail.hidden = !expanded;
    context.hidden = !accountId;
    menu.hidden = !account || editingAccount || showingSaved || view === 'contact';
    tabs.hidden = menu.hidden;
    accountHeading.textContent = account?.customer ?? 'Customer account';
    accountSummary.textContent = account ? jobCount(account) : '';
    editAccount.disabled = contactAccount.disabled = working;
    savedAccount.hidden = !showingSaved;
    editor.hidden = !editingAccount;
    contactHost.hidden = view !== 'contact';
    reminderHost.hidden = view !== 'payments' && (view !== 'saved' || !reminders?.isOpen());
    for (const id of sections) {
      const active = id === view;
      views[id].hidden = !(active && !tabs.hidden) && savedSection !== id;
      tabButtons[id].setAttribute('aria-selected', String(active));
      tabButtons[id].tabIndex = active ? 0 : -1;
    }
    tabButtons.statement.disabled = !account?.job_ids.length;
    if (follow) follow.disabled = working;
    contactSaved.disabled = editSaved.disabled = paySaved.disabled = working || !lastSaved;
    if (followSaved) followSaved.disabled = working || !lastSaved;
    viewSaved.disabled = working || !lastSaved?.job_ids.length;
    fresh.disabled = refresh.disabled = close.disabled = working;
    close.hidden = opts.routed === true || !returnFocus;
    newer.hidden = older.hidden = !previous.length && !next;
    newer.disabled = working || !previous.length;
    older.disabled = working || !next;
    for (const link of accountLinks()) {
      if (link.dataset.accountOpen === accountId) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      if (working) link.setAttribute('aria-disabled', 'true');
      else link.removeAttribute('aria-disabled');
    }
    const editorBlocked = busy || contacts?.isOpen() === true || reminders?.isOpen() === true
      || reminders?.hasOpenEmail() === true || reminders?.hasUnsavedChanges() === true;
    name.disabled = search.disabled = confirm.disabled = editorBlocked;
    find.disabled = discard.disabled = busy;
    jobMore.disabled = busy || !jobNext;
    save.disabled = editorBlocked || !dirty || !confirm.checked || statement.hasOpenEmail() || statement.hasInFlightWork();
    for (const check of candidates.querySelectorAll<HTMLInputElement>('input')) check.disabled = busy;
    for (const action of chosen.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy;
    opts.onStateChanged?.();
  }
  function setView(value: AccountView) {
    view = value;
    feedback.textContent = '';
    controls();
  }
  function openSection(id: AccountSection) {
    if (!account || tabButtons[id].disabled) return;
    menu.open = false;
    setView(id);
    if (id === 'work' && !work) work = mountCustomerAccountWork({
      host: views.work, conn, document: doc, accountId: account.account_id,
    });
    if (id === 'payments') {
      reminders?.update();
      payments.updateControls();
      if (!payments.isOpen()) void payments.open(account.account_id, () => {
        openSection('work');
        tabButtons.work.focus();
      }, false);
    }
    if (id === 'statement' && !statement.isOpen()) void statement.open(account.account_id, () => {
      openSection('work');
      tabButtons.work.focus();
    }, false);
  }
  function openContact(target: CustomerAccount, prior: AccountView, opener: HTMLButtonElement) {
    menu.open = false;
    setView('contact');
    void contacts?.open(target, () => {
      if (disposed) return;
      setView(prior);
      if (opener === contactAccount) menu.open = true;
      opener.focus();
    });
  }
  function openFollowUp(target: CustomerAccount, opener: HTMLButtonElement | null) {
    void reminders?.open(target, () => { if (!disposed) opener?.focus(); });
    controls();
  }
  const jobCount = (item: CustomerAccount) => item.job_ids.length + (item.job_ids.length === 1 ? ' linked job' : ' linked jobs');
  const scrollTop = () => pane()?.scrollTop ?? window?.scrollY ?? 0;
  const setScroll = (top: number) => {
    const scroller = pane();
    if (scroller) scroller.scrollTop = top;
    else window?.scrollTo(0, top);
  };
  function savePosition(address: string) {
    if (!opts.routed || !position || window?.location.hash !== address) return;
    try { window.history.replaceState({ ...window.history.state, recuedCustomerAccounts: position }, ''); }
    catch { /* The same mount still owns the loaded directory if History writes are restricted. */ }
  }
  function rememberDirectory(id?: string) {
    if (accountId || !detail.hidden) return;
    position = { cursor, previous: [...previous], scrollTop: scrollTop(), accountId: id };
    savePosition(directoryAddress);
  }
  function restoreDirectory(ownsFocus: () => boolean) {
    if (disposed || !detail.hidden || !ownsFocus()) return;
    const target = accountLink(position?.accountId) ?? directoryHeading;
    target.focus({ preventScroll: true });
    setScroll(position?.scrollTop ?? 0);
    savePosition(directoryAddress);
  }
  function resetSelection() {
    accountRead++;
    work?.dispose();
    work = undefined;
    statement.reset();
    payments.reset();
    if (reminders?.isOpen()) {
      reminders.dispose();
      reminders = mountReminders();
    }
    menu.open = false;
    account = undefined;
    accountId = undefined;
    lastSaved = null;
    savedSection = undefined;
    retryAccount.hidden = true;
  }
  function showDirectory() {
    if (opts.routed && window?.location.hash === directoryAddress) position = readPosition(window.history) ?? position;
    const ownsFocus = focusOwner.capture();
    resetSelection();
    editing = null;
    setView('work');
    if (!hasPage || cursor !== position?.cursor) {
      void loadAccounts(position?.cursor, position?.previous).then(() => restoreDirectory(ownsFocus));
    } else {
      window?.requestAnimationFrame(() => restoreDirectory(ownsFocus));
    }
  }
  function openAccount(id: string) {
    const ownsFocus = focusOwner.capture();
    const cached = pageAccounts.find(row => row.account_id === id);
    resetSelection();
    accountId = id;
    savePosition(receptionCustomerAccountWorkAddress(id).hash);
    setView('work');
    const current = accountRead;
    const show = (item: CustomerAccount) => {
      if (disposed || current !== accountRead) return;
      if (!item || item.account_id !== id) {
        failAccount('Could not load this account. Try again.');
        return;
      }
      account = item;
      openSection('work');
    };
    const failAccount = (message: string) => {
      if (disposed || current !== accountRead) return;
      feedback.textContent = message;
      retryAccount.hidden = false;
    };
    window?.requestAnimationFrame(() => {
      if (disposed || current !== accountRead || !ownsFocus()) return;
      detail.scrollIntoView({ block: 'start' });
      accountHeading.focus({ preventScroll: true });
    });
    if (cached) show(cached);
    else {
      feedback.textContent = 'Loading customer account…';
      void conn('reception.accounts.get', { account_id: id }).then(show).catch(error => failAccount(message(error)));
    }
  }

  const changed = () => { dirty = true; confirm.checked = false; controls(); };
  const renderSelection = () => {
    chosen.replaceChildren();
    add('p', selected.size + ' selected job' + (selected.size === 1 ? '' : 's') + ' (maximum 100).', chosen);
    for (const id of selected) {
      const job = knownJobs.get(id);
      const line = add('div', '', chosen);
      line.className = 'financial-actions';
      add('p', job ? [job.quote_label, job.customer, job.quote_reference ?? id].join(' · ') : 'Saved job ' + id, line);
      const remove = button('Remove job ' + (job?.quote_label ?? id), line, () => {
        selected.delete(id);
        changed();
        renderSelection();
        syncChoices();
        (chosen.querySelector<HTMLButtonElement>('button') ?? name).focus();
      });
      remove.setAttribute('data-account-remove-job', id);
      remove.disabled = busy;
    }
  };
  const syncChoices = () => {
    for (const input of candidates.querySelectorAll<HTMLInputElement>('input[data-account-job]'))
      input.checked = selected.has(input.getAttribute('data-account-job')!);
  };
  const message = (error: unknown) => error instanceof Error ? error.message : 'Customer accounts could not be loaded. Try again.';
  const loadJobs = async (desired?: string) => {
    if (disposed || busy || editor.hidden) return;
    const current = ++generation;
    busy = true;
    controls();
    try {
      const result = await conn('reception.jobs.list', {
        limit: 50, ...(jobQuery ? { search: jobQuery } : {}), ...(desired ? { cursor: desired } : {}),
      });
      if (disposed || generation !== current) return;
      candidates.replaceChildren();
      jobNext = result.next_cursor;
      for (const job of result.jobs) {
        knownJobs.set(job.job_id, job);
        if (!job.agreement) continue;
        const label = add('label', '', candidates);
        const check = add('input', '', label);
        check.type = 'checkbox';
        check.checked = selected.has(job.job_id);
        check.setAttribute('data-account-job', job.job_id);
        add('span', [job.quote_label, job.customer, job.quote_reference ?? job.job_id, job.currency].join(' · '), label);
        check.addEventListener('change', () => {
          if (check.checked && selected.size >= CUSTOMER_ACCOUNT_MAX_JOBS) {
            check.checked = false;
            feedback.textContent = 'Choose up to 100 customer jobs.';
            return;
          }
          if (check.checked) selected.add(job.job_id);
          else selected.delete(job.job_id);
          changed();
          renderSelection();
        });
      }
      renderSelection();
    } catch (error) {
      if (!disposed && generation === current) feedback.textContent = message(error);
    } finally {
      if (!disposed && generation === current) { busy = false; controls(); }
    }
  };
  const edit = async (target: CustomerAccount, source: HTMLElement, ownsFocus = focusOwner.capture()) => {
    editing = target;
    editSource = source;
    selected = new Set(target.job_ids);
    name.value = target.customer;
    dirty = false;
    confirm.checked = false;
    editHeading.textContent = target.revision ? 'Edit customer account — ' + target.customer : 'New customer account';
    search.value = '';
    jobQuery = '';
    jobNext = undefined;
    renderSelection();
    menu.open = false;
    setView('edit');
    await loadJobs();
    if (!disposed && view === 'edit' && !busy && ownsFocus()) {
      focusCustomerWorkspace(editor);
      name.focus({ preventScroll: true });
    }
  };
  const openEditor = (id: string, source: HTMLElement) => {
    if (!canReplace()) return;
    const ownsFocus = focusOwner.capture();
    busy = true;
    controls();
    const current = ++generation;
    void conn('reception.accounts.get', { account_id: id }).then(target => {
      if (!disposed && generation === current) { busy = false; void edit(target, source, ownsFocus); }
    }).catch(error => {
      if (!disposed && generation === current) { feedback.textContent = message(error); busy = false; controls(); }
    });
  };
  function renderAccounts() {
    list.replaceChildren();
    if (!pageAccounts.length) add('p', 'No customer accounts on this page.', list);
    for (const item of pageAccounts) {
      const card = add('article', '', list);
      card.dataset.accountId = item.account_id;
      const heading = add('h3', '', card);
      const link = add('a', item.customer, heading);
      link.href = receptionCustomerAccountWorkAddress(item.account_id).hash;
      link.dataset.accountOpen = item.account_id;
      link.setAttribute('aria-label', item.customer);
      const count = add('span', jobCount(item), link);
      count.setAttribute('data-account-job-count', '');
      count.id = 'recued-account-jobs-' + encodeURIComponent(item.account_id);
      link.setAttribute('aria-describedby', count.id);
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        if (!canReplace()) { event.preventDefault(); return; }
        if (accountId === item.account_id) { event.preventDefault(); accountHeading.focus(); return; }
        rememberDirectory(item.account_id);
        if (!opts.routed) { event.preventDefault(); openAccount(item.account_id); }
      });
    }
  }
  const loadAccounts = async (desired?: string, history: Array<string | undefined> = [], trigger?: HTMLButtonElement) => {
    if (disposed || busy) return;
    if (trigger) trigger.focus({ preventScroll: true });
    const ownsFocus = focusOwner.capture();
    const current = ++generation;
    busy = true;
    if (!hasPage) status.textContent = 'Loading customer accounts…';
    directory.setAttribute('aria-busy', 'true');
    controls();
    let paged = false;
    try {
      const result = await conn('reception.accounts.list', { limit: 25, ...(desired ? { cursor: desired } : {}) });
      if (disposed || generation !== current) return;
      paged = trigger === older || trigger === newer;
      hasPage = true;
      cursor = desired;
      previous = [...history];
      next = result.next_cursor;
      pageAccounts = result.accounts;
      account = pageAccounts.find(item => item.account_id === accountId) ?? account;
      renderAccounts();
      status.textContent = result.accounts.length + (result.accounts.length === 1 ? ' account' : ' accounts');
    } catch (error) {
      if (!disposed && generation === current) status.textContent = message(error) + (hasPage ? ' Previously loaded accounts remain visible.' : '');
    } finally {
      if (!disposed && generation === current) {
        busy = false;
        directory.removeAttribute('aria-busy');
        controls();
        if (paged && ownsFocus()) {
          if (detail.hidden) { setScroll(0); rememberDirectory(); }
          else directory.scrollTop = 0;
          (accountLinks()[0] ?? directoryHeading).focus({ preventScroll: true });
        } else if (trigger && ownsFocus()) restoreCustomerWorkspaceControl(doc, trigger, [refresh, directoryHeading]);
      }
    }
  };

  name.addEventListener('input', changed);
  confirm.addEventListener('change', controls);
  search.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); find.click(); } });
  editor.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || contacts?.isOpen() === true || reminders?.isOpen() || reminders?.hasUnsavedChanges()
        || !editing || !dirty || !confirm.checked || statement.hasOpenEmail() || statement.hasInFlightWork()) return;
    let ownsFocus = focusOwner.capture();
    const input = { account_id: editing.account_id, expected_revision: editing.revision, customer: name.value.trim(), job_ids: [...selected] };
    const current = ++generation;
    busy = true;
    controls();
    void conn('reception.accounts.save', input).then(saved => {
      if (disposed || generation !== current) return;
      editing = saved;
      lastSaved = saved;
      if (accountId === saved.account_id) account = saved;
      dirty = false;
      confirm.checked = false;
      savedText.textContent = 'Customer account saved: ' + saved.customer + '. ' + jobCount(saved) + '.';
      savedReference.replaceChildren(); addRecordCodes(doc, savedReference, [['Account', saved.account_id]]);
      busy = false;
      setView('saved');
      if (ownsFocus()) { savedAccount.focus(); ownsFocus = focusOwner.capture(); }
      void loadAccounts(cursor, previous).then(() => {
        if (!disposed && lastSaved?.account_id === saved.account_id && view === 'saved' && !inFlight() && ownsFocus())
          (saved.job_ids.length ? viewSaved : savedAccount).focus();
      });
    }).catch(error => {
      if (!disposed && generation === current) { feedback.textContent = message(error); busy = false; controls(); }
    });
  });
  const wide = window?.matchMedia?.('(min-width: 1100px) and (hover: hover) and (pointer: fine)');
  const fitFocus = () => {
    if (!wide?.matches && !detail.hidden && directory.contains(doc.activeElement)) accountHeading.focus();
  };
  wide?.addEventListener?.('change', fitFocus);
  controls();
  return {
    open: async (onClosed?: () => void, id?: string) => {
      if (!canReplace()) return;
      const ownsFocus = focusOwner.capture();
      returnFocus = onClosed;
      root.hidden = false;
      if (id) openAccount(id);
      await loadAccounts(position?.cursor ?? cursor, position?.previous ?? previous);
      if (!id) restoreDirectory(ownsFocus);
    },
    openAccount,
    showDirectory,
    update: () => { if (!root.hidden && (view === 'payments' || reminders?.isOpen())) reminders?.update(); },
    hasOpenEmail,
    hasUnsavedChanges,
    hasInFlightWork: inFlight,
    dispose: () => {
      disposed = true;
      generation++;
      accountRead++;
      wide?.removeEventListener?.('change', fitFocus);
      focusOwner.dispose();
      work?.dispose();
      contacts?.dispose();
      reminders?.dispose();
      statement.dispose();
      payments.dispose();
      root.remove();
    },
  };
};
