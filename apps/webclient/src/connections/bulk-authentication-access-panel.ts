import { formatClientDateTime } from '@recued/ui-shared';
import { authenticationAccessRecheckResults, isAuthenticationRepairWorklist, type AuthenticationAccessChoice, type AuthenticationRepairCaller,
  type AuthenticationRepairGroup } from '@recued/contracts';
import type { ManagedOAuthCaller } from '../settings/managed-oauth-panel.js';
import { createFileDownloadPicker } from '../settings/file-download-picker.js';
import { appendAuthenticationAccessSummary, AUTHENTICATION_ACCESS_STYLES } from './authentication-access-panel.js';
import { BULK_ACCESS_ACCOUNT_LIMIT, BULK_ACCESS_TARGET_LIMIT, createBulkAuthenticationAccess, type BulkAuthenticationAccessRow } from './bulk-authentication-access.js';
import { connectionsVerifyAccessAddress } from './connections-navigation.js';
import { bulkAuthenticationAccessRechecks, bulkAuthenticationAccessRecheckSignature, type BulkAuthenticationAccessRecheck } from './bulk-authentication-access-rechecks.js';
import { createAuthenticationAccessRepairShortcuts } from './authentication-access-repair-shortcuts.js';
import { createAuthenticationAccessComparisons } from './authentication-access-comparison.js';

const accountStates: Record<BulkAuthenticationAccessRow['state'], string> = {
  preparing: 'Reading local review',
  ready: 'Ready to check',
  unavailable: 'Review unavailable',
  duplicate: 'Already included',
  queued: 'Waiting to start',
  starting: 'Starting check',
  checking: 'Reading saved progress',
  completed: 'Saved check finished',
  unconfirmed: 'Outcome unconfirmed',
  stopped: 'Not started',
};

export const createBulkAuthenticationAccessPanel = (deps: { document: Document; read: AuthenticationRepairCaller;
  call: ManagedOAuthCaller; updated?(): void }) => {
  const doc = deps.document; let host: HTMLElement | null = null; let open = false; let disposed = false; let loading = false;
  let epoch = 0; let pending = Promise.resolve(); let groups: AuthenticationRepairGroup[] = []; let unavailable: string[] = []; let error = ''; let query = '';
  let rechecking = false; let rechecks: BulkAuthenticationAccessRecheck[] = []; let observedAt: number | undefined;
  let returnFocus: (() => void) | undefined; const selected = new Set<string>(); const choices = new Map<string, AuthenticationAccessChoice>();
  let expandedAccount: string | null | undefined;
  let fileTarget: string | undefined;
  const pickerHost = doc.createElement('div');
  const batch = createBulkAuthenticationAccess({ call: deps.call, changed: () => render(), ...(deps.updated ? { updated: deps.updated } : {}) });
  const picker = createFileDownloadPicker({ document: doc, call: deps.call, mode: 'saved', changed: () => render() });
  const repairs = createAuthenticationAccessRepairShortcuts({ document: doc, call: deps.call, host: () => host,
    active: () => open && !disposed && !loading && !comparisons.busy() && ['finished', 'stopped'].includes(batch.phase()), changed: () => render() });
  const comparisons = createAuthenticationAccessComparisons({ document: doc, call: deps.call, host: () => host,
    active: () => open && !disposed && !loading && !repairs.busy() && ['finished', 'stopped'].includes(batch.phase()), changed: () => render() });
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag); if (text !== undefined) n.textContent = text; return n;
  };
  const live = (n: HTMLElement, gen: number): boolean => !disposed && open && gen === epoch && host?.contains(n) === true;
  const sectionFocused = (): boolean => !!doc.activeElement && doc.activeElement === host?.querySelector('[data-bulk-access]');
  const button = (label: string, action: string, fn: () => void, disabled = false): HTMLButtonElement => {
    const b = node('button', label); b.type = 'button'; b.disabled = disabled || (repairs.busy() || comparisons.busy()) && action !== 'close'; b.setAttribute('data-bulk-access-action', action);
    const gen = epoch; b.addEventListener('click', () => { if (live(b, gen) && !b.disabled) fn(); }); return b;
  };
  const close = (): void => { open = false; loading = false; fileTarget = undefined; epoch++; repairs.reset(); comparisons.reset(); picker.cancel(); batch.reset(); choices.clear(); selected.clear(); render(); returnFocus?.(); };
  const acceptList = (value: unknown): void => {
    if (!isAuthenticationRepairWorklist(value)) throw new Error('Invalid account list');
    const nextGroups = structuredClone(value.groups.filter(g => g.kind === 'account' && g.targets.some(t => t.kind !== 'oauth_apps')));
    const candidates = rechecking ? bulkAuthenticationAccessRechecks(value) : undefined;
    observedAt = value.observed_at; groups = nextGroups; rechecks = candidates?.checks ?? [];
    unavailable = [...value.unavailable, ...(candidates?.unavailable ?? [])];
    for (const id of selected) if (!(rechecking ? rechecks : groups).some(g => g.id === id)) selected.delete(id);
  };
  const load = (): Promise<void> => {
    if (disposed || !open || loading) return pending;
    expandedAccount = undefined;
    fileTarget = undefined;
    const focusAtStart = doc.activeElement; const gen = ++epoch; repairs.reset(); comparisons.reset(); picker.cancel(); batch.reset(); choices.clear(); groups = []; rechecks = []; observedAt = undefined; unavailable = []; error = ''; loading = true; render();
    pending = (async () => {
      try {
        const value = await deps.read(); if (disposed || !open || gen !== epoch) return;
        acceptList(value);
      } catch { if (!disposed && open && gen === epoch) { selected.clear(); error = 'Saved accounts could not be read. Refresh or unlock Recued, then try again.'; } }
      finally { if (!disposed && open && gen === epoch) { loading = false; render(doc.activeElement === focusAtStart || doc.activeElement === doc.body || sectionFocused() ? 'search' : undefined); } }
    })(); return pending;
  };
  const review = (): void => {
    if (disposed || loading || batch.phase() !== 'idle' || !selected.size) return;
    const gen = epoch; const focusAtStart = doc.activeElement; choices.clear();
    const focusAfterReview = (): void => {
      if (!disposed && open && gen === epoch && (doc.activeElement === focusAtStart || doc.activeElement === doc.body || sectionFocused())) {
        render(batch.phase() === 'review' ? 'summary' : selected.size ? 'review' : 'search');
      }
    };
    if (!rechecking) { void batch.prepare(groups.filter(g => selected.has(g.id))).then(focusAfterReview); return; }
    const chosen = rechecks.filter(c => selected.has(c.id)); loading = true; error = ''; render();
    pending = (async () => {
      try {
        const value = await deps.read(); if (disposed || !open || gen !== epoch) return;
        acceptList(value);
        const current = rechecks.filter(c => selected.has(c.id));
        if (chosen.some(before => !current.some(after => after.id === before.id && bulkAuthenticationAccessRecheckSignature(after) === bulkAuthenticationAccessRecheckSignature(before)))) {
          error = 'Saved results changed. Review the updated selections, then choose Review selected reads again.'; return;
        }
        loading = false; await batch.prepareRechecks(current);
      } catch { if (!disposed && open && gen === epoch) error = 'Saved results could not be refreshed. Retry the review or unlock Recued before continuing.'; }
      finally { if (!disposed && open && gen === epoch) { loading = false; render(); focusAfterReview(); } }
    })();
  };
  const renderAccountPicker = (section: HTMLElement, unit: string): void => {
    for (const message of unavailable) section.appendChild(node('p', message));
    if (rechecking && observedAt !== undefined) section.appendChild(node('p', 'Local results read: ' + formatClientDateTime(observedAt) + '. Refresh to include checks completed since then.'));
    const listTools = node('div');
    listTools.className = 'bulk-access-list-tools';
    listTools.appendChild(button(rechecking ? 'Show all saved accounts' : 'Recheck failed or unconfirmed reads', 'mode', () => {
      rechecking = !rechecking; selected.clear(); query = ''; void load();
    }, loading));
    listTools.appendChild(button(rechecking ? 'Refresh saved checks' : 'Refresh accounts', 'load', () => { void load(); }, loading));
    section.appendChild(listTools);
    section.appendChild(node('p', 'Select up to ' + BULK_ACCESS_ACCOUNT_LIMIT + ' ' + unit + 's and ' + BULK_ACCESS_TARGET_LIMIT + ' resources. '
      + (rechecking ? 'Resources whose reads all passed are excluded. Unperformed writes are ignored. A saved check can cover several resources or accounts.' : 'This list includes accounts without recorded problems.')));
    const accounts = rechecking ? rechecks : groups;
    if (!loading && !accounts.length && !error) section.appendChild(node('p', rechecking ? 'No retained failed or unconfirmed reads are available to review. Show all saved accounts to check other resources.' : 'No saved accounts are available to review.'));
    const label = node('label', rechecking ? 'Find an account or saved check' : 'Find an account'); const search = node('input'); search.type = 'search'; search.id = 'bulk-access-search'; label.htmlFor = search.id;
    search.value = query; search.maxLength = 200; search.disabled = loading; search.setAttribute('data-bulk-access-action', 'search');
    const gen = epoch;
    search.addEventListener('input', () => { if (live(search, gen)) { query = search.value; render('search'); } });
    const searchField = node('div');
    searchField.className = 'bulk-access-search';
    searchField.appendChild(label);
    searchField.appendChild(search);
    section.appendChild(searchField);
    const list = node('ul');
    list.className = 'bulk-access-picks';
    list.setAttribute('role', 'list');
    const filtered = accounts.filter(g => (g.label + ' ' + g.connection_names.join(' ') + ('account_labels' in g ? ' ' + g.account_labels.join(' ') : '')).toLowerCase().includes(query.trim().toLowerCase()));
    for (const group of filtered) {
      const li = node('li'); const choice = node('label'); const input = node('input'); input.type = 'checkbox'; input.checked = selected.has(group.id);
      input.disabled = loading || !input.checked && selected.size >= BULK_ACCESS_ACCOUNT_LIMIT;
      input.setAttribute('data-bulk-access-account', group.id); input.setAttribute('data-bulk-access-action', 'select-' + group.id);
      input.addEventListener('change', () => { if (!live(input, gen) || loading || input.disabled) return;
        if (input.checked && selected.size < BULK_ACCESS_ACCOUNT_LIMIT) selected.add(group.id); else selected.delete(group.id); render('select-' + group.id);
      });
      const identity = node('span');
      const name = node('span', group.label);
      name.className = 'bulk-access-account-name';
      const meta = node('span', 'evidence' in group ? group.evidence.length + ' non-passing read resource' + (group.evidence.length === 1 ? '' : 's') + ' · Finished ' + formatClientDateTime(group.evidence[0]!.finished_at!)
        : group.authentication === 'direct_oauth' ? 'Recued direct OAuth' : group.authentication === 'broker' ? 'Broker sign-in' : 'Saved authentication');
      meta.className = 'bulk-access-account-meta';
      identity.appendChild(name);
      identity.appendChild(meta);
      choice.appendChild(input);
      choice.appendChild(identity);
      li.appendChild(choice);
      list.appendChild(li);
    }
    if (!filtered.length && accounts.length) section.appendChild(node('p', 'No ' + unit + 's match this search.'));
    section.appendChild(list);
  };
  const renderQueue = (
    state: ReturnType<typeof batch.snapshot>,
    expandedSources: ReadonlySet<string | null>,
    choosingFile: boolean,
  ): HTMLUListElement => {
    const canReviewOutcomes = (state.phase === 'finished' || state.phase === 'stopped') && !state.issued;
    const queue = node('ul');
    queue.className = 'bulk-access-queue';
    queue.setAttribute('role', 'list');
    queue.setAttribute('style', '--bulk-access-row-count: ' + state.rows.length);
    if (expandedAccount === undefined && state.phase === 'review') {
      expandedAccount = state.rows.find(row => row.state === 'ready')?.id ?? state.rows[0]?.id;
    }
    const activeId = expandedAccount === undefined ? state.rows[0]?.id : expandedAccount;
    type Detail = { control: HTMLButtonElement; article: HTMLElement };
    let activeDetail: Detail | undefined;
    const showDetail = ({ control, article }: Detail, visible: boolean): void => {
      control.setAttribute('aria-expanded', String(visible));
      article.hidden = !visible;
    };
    for (const row of state.rows) {
      const item = node('li');
      item.setAttribute('role', 'listitem');
      const article = node('article');
      article.className = 'bulk-access-detail';
      article.id = 'bulk-access-details-' + row.id;
      article.setAttribute('data-bulk-access-row', row.id);
      const control = button('', 'details-' + row.id, () => {
        const wasExpanded = !article.hidden;
        const restoreFocus = activeDetail?.article.contains(doc.activeElement);
        if (activeDetail) showDetail(activeDetail, false);
        expandedAccount = wasExpanded ? null : row.id;
        activeDetail = wasExpanded ? undefined : { control, article };
        if (activeDetail) showDetail(activeDetail, true);
        if (restoreFocus) control.focus({ preventScroll: true });
      }, choosingFile);
      control.className = 'bulk-access-account-toggle';
      control.setAttribute('aria-controls', article.id);
      const name = node('span', row.label);
      name.className = 'bulk-access-account-name';
      const rowStatus = accountStates[row.state];
      const meta = node('span', row.state === 'ready'
        ? rowStatus + ' · ' + row.target_ids.length + (row.target_ids.length === 1 ? ' resource' : ' resources')
        : rowStatus);
      meta.className = 'bulk-access-account-meta';
      control.appendChild(name);
      control.appendChild(meta);
      const detail = { control, article };
      showDetail(detail, row.id === activeId);
      if (row.id === activeId) activeDetail = detail;
      item.appendChild(control);
      name.id = article.id + '-label';
      article.setAttribute('aria-labelledby', name.id);
      const heading = node('h4', row.label);
      heading.className = 'bulk-access-detail-heading';
      const detailState = node('p', rowStatus);
      detailState.className = 'bulk-access-detail-state';
      article.appendChild(heading);
      article.appendChild(detailState);
      if (row.message) article.appendChild(node('p', row.message));
      if (row.source) { const original = node('details'); original.setAttribute('data-bulk-access-source', row.id); original.open = expandedSources.has(row.id);
        const summary = node('summary', 'Earlier saved check'); summary.setAttribute('data-bulk-access-action', 'source-' + row.id); original.appendChild(summary);
        appendAuthenticationAccessSummary(doc, original, row.source); article.appendChild(original);
        article.appendChild(node('p', 'Only the listed non-passing read resources are selected for this recheck. Earlier passes remain in their original receipt. File download checks may repeat metadata reads.'));
      }
      if (row.preview?.targets_truncated || row.preview && !row.preview.usage_available) article.appendChild(node('p', 'Some resources or affected uses are missing. This check covers only the listed resources.'));
      if (row.result) {
        appendAuthenticationAccessSummary(doc, article, row.result, canReviewOutcomes ? repairs.append : undefined);
        if (canReviewOutcomes) comparisons.append(article, row.result);
      }
      else for (const target of row.preview?.targets.filter(t => row.target_ids.includes(t.id)) ?? []) {
        article.appendChild(node('h5', target.label));
        const editable = state.phase === 'review' && row.state === 'ready';
        if (target.check === 'api_read') {
          const label = node('label', 'Read-only API resource URL'); const input = node('input'); input.type = 'url'; input.maxLength = 4096;
          input.id = 'bulk-access-url-' + target.id; label.htmlFor = input.id; input.value = choices.get(target.id)?.url ?? ''; input.disabled = !editable || choosingFile;
          input.setAttribute('data-bulk-access-url', target.id); input.setAttribute('data-bulk-access-action', 'url-' + target.id); const gen = epoch;
          input.addEventListener('input', () => { if (live(input, gen) && !input.disabled && batch.phase() === 'review') choices.set(target.id, { target_id: target.id, url: input.value }); });
          article.appendChild(label); article.appendChild(input); article.appendChild(node('p', 'Choose a protected resource within ' + target.base_url + '. A Google Sheets link is accepted. Leave blank to keep this read unconfirmed.'));
        } else if (target.check === 'file_metadata' && target.file_connection) {
          article.appendChild(node('p', choices.get(target.id)?.file_id ? 'A file is selected for download/export verification (up to 10 MiB).' : 'File metadata will be checked. Choose a file to check its download or export.'));
          article.appendChild(button(choices.get(target.id)?.file_id ? 'Change selected file' : 'Choose a file', 'file-' + target.id, () => {
            const gen = epoch; const connection = target.file_connection!;
            fileTarget = target.id;
            void picker.choose(connection.name, connection.updated_at, () => !disposed && open && gen === epoch && batch.phase() === 'review').then(choice => {
              if (!disposed && open && gen === epoch && batch.phase() === 'review') {
                fileTarget = undefined;
                if (choice) choices.set(target.id, { target_id: target.id, ...(choice.fileId ? { file_id: choice.fileId } : {}) });
                render('file-' + target.id);
              }
            });
          }, !editable || choosingFile));
          if (target.id === fileTarget) article.appendChild(pickerHost);
        } else article.appendChild(node('p', target.check === 'collection_read' ? 'Check the saved account and its selected folders or calendars.' : target.check === 'file_metadata'
          ? 'Check file metadata. A download choice is unavailable for this source.' : 'A supported read check is unavailable; this result will stay unconfirmed.'));
      }
      if (row.preview?.uses.length) { const details = node('details'); details.appendChild(node('summary', 'Affected uses (' + row.preview.uses.length + ')'));
        for (const use of row.preview.uses) details.appendChild(node('p', use.label)); details.appendChild(node('p', 'These workflows are not run by access verification.')); article.appendChild(details); }
      const separate = node('a', rechecking ? 'Review this saved check separately' : 'Review this account separately'); separate.href = connectionsVerifyAccessAddress(row.selection).hash;
      separate.setAttribute('href', separate.href);
      article.appendChild(separate);
      item.appendChild(article);
      queue.appendChild(item);
    }
    return queue;
  };
  const render = (focus?: string): void => {
    if (!host || disposed) return;
    repairs.beginRender(); comparisons.beginRender();
    const ownedFocus = host.contains(doc.activeElement);
    const restore = focus ?? (ownedFocus ? doc.activeElement?.getAttribute('data-bulk-access-action') ?? undefined : undefined);
    const expandedSources = new Set(Array.from(host.querySelectorAll<HTMLDetailsElement>('[data-bulk-access-source]')).filter(n => n.open).map(n => n.getAttribute('data-bulk-access-source')));
    while (host.firstChild) host.removeChild(host.firstChild);
    if (!open) return;
    const state = batch.snapshot(); const title = rechecking ? 'Recheck saved reads' : 'Verify multiple accounts'; const unit = rechecking ? 'saved check' : 'account';
    const section = node('section'); section.className = 'authentication-access bulk-authentication-access';
    section.setAttribute('aria-label', title); section.setAttribute('data-bulk-access', state.phase); section.setAttribute('data-bulk-access-mode', rechecking ? 'rechecks' : 'accounts'); section.tabIndex = -1;
    section.setAttribute('aria-busy', String(loading || state.phase === 'preparing' || state.issued));
    const header = node('header');
    header.className = 'bulk-access-header';
    header.appendChild(node('h3', title));
    const history = node('a', 'Incident history');
    history.href = '#connections/others/incident-history';
    history.setAttribute('href', history.href);
    header.appendChild(history);
    section.appendChild(header);
    if (state.phase === 'idle') section.appendChild(node('p', rechecking
      ? 'Choose saved reads to review again with current authentication. Earlier results stay in history.'
      : 'Choose saved accounts across your OAuth apps to verify their read access.'));

    const bar = node('div');
    bar.className = 'bulk-access-bar';
    const statusAndActions = node('div');
    statusAndActions.className = 'bulk-access-status-actions';
    const progress = node('p');
    progress.setAttribute('role', 'status');
    progress.setAttribute('data-bulk-access-action', 'summary');
    progress.tabIndex = -1;
    const actions = node('div');
    actions.className = 'bulk-access-actions';
    statusAndActions.appendChild(progress);
    statusAndActions.appendChild(actions);
    const appendPrimary = (control: HTMLButtonElement): void => {
      control.className = 'reconnect-worklist-primary';
      actions.appendChild(control);
    };
    if (error || state.error) {
      const alert = node('p', error || state.error);
      alert.setAttribute('role', 'alert');
      bar.appendChild(alert);
    }
    const choosingFile = picker.active();
    if (state.phase === 'idle') {
      renderAccountPicker(section, unit);
      progress.textContent = loading ? 'Reading saved accounts…' : selected.size + ' selected.';
      appendPrimary(button(rechecking ? 'Review selected reads' : 'Review selected accounts', 'review', review, loading || !selected.size));
    } else {
      const ready = state.rows.filter(row => row.state === 'ready');
      const completed = state.rows.filter(row => row.state === 'completed').length;
      const queued = state.rows.filter(row => row.state === 'queued').length;
      const running = state.phase === 'running';
      const checking = state.rows.filter(row => row.state === 'starting' || row.state === 'checking').length;
      const paused = state.phase === 'paused';
      const hasOutcomes = state.phase === 'finished' || state.phase === 'stopped';
      progress.textContent = state.phase === 'preparing' ? 'Preparing local resource reviews…'
        : state.phase === 'review' ? ready.length + ' ' + unit + (ready.length === 1 ? ' ready, ' : 's ready, ')
          + ready.reduce((n, row) => n + row.target_ids.length, 0) + ' unique resources.'
          : running ? checking + ' checking · ' + queued + ' waiting · ' + completed + ' finished'
            : paused ? queued + ' waiting · ' + completed + ' finished'
            : completed + ' saved ' + (completed === 1 ? 'check' : 'checks') + ' finished.';
      if (state.phase === 'review') {
        const unavailable = state.rows.length - ready.length;
        section.appendChild(node('p', 'Run contacts vendors using the saved authentication.'
          + (unavailable ? ' ' + unavailable + (unavailable === 1 ? ' selection will be skipped.' : ' selections will be skipped.') : '')));
      }
      if (paused) {
        const alert = node('p', 'The queue is paused because a saved outcome could not be confirmed.');
        alert.setAttribute('role', 'alert');
        bar.appendChild(alert);
      }
      if (state.phase === 'stopped') {
        section.appendChild(node('p', 'Unstarted checks were stopped. Started jobs keep running on the server and stay in connection history.'));
      }

      if (state.phase === 'review') {
        appendPrimary(button('Run checks for ' + ready.length + ' ' + unit + (ready.length === 1 ? '' : 's'), 'run', () => {
          void batch.start([...choices.values()]);
        }, !ready.length || choosingFile));
      }
      if (paused) appendPrimary(button('Recover saved outcome and continue', 'recover', () => { void batch.recover(); }, state.issued));
      if (running || paused) {
        const stop = button('Stop remaining checks', 'stop', () => batch.stop());
        if (running) appendPrimary(stop);
        else actions.appendChild(stop);
        section.appendChild(node('p', 'A failed read continues to the next account. Finish or stop the queue to open authentication settings from its results.'));
      }
      if (hasOutcomes) {
        const outcomeTools = node('div');
        outcomeTools.className = 'bulk-access-list-tools';
        outcomeTools.appendChild(button('Refresh saved outcomes', 'status', () => { comparisons.reset(); void batch.refresh(); }, state.issued));
        if (state.rows.some(row => row.result && authenticationAccessRecheckResults(row.result).length)) {
          outcomeTools.appendChild(button('Review failed or unconfirmed reads', 'recheck-results', () => {
            const ids = state.rows.flatMap(row => row.result && authenticationAccessRecheckResults(row.result).length ? [row.result.id] : []);
            rechecking = true; selected.clear(); ids.forEach(id => selected.add(id)); query = ''; void load();
          }, state.issued));
        }
        section.appendChild(outcomeTools);
      }
      section.appendChild(renderQueue(state, expandedSources, choosingFile));
      if (!running && state.phase !== 'preparing') {
        actions.appendChild(button(state.phase === 'review' ? 'Change accounts' : 'Review accounts again', 'again', () => { void load(); }, state.issued || choosingFile));
      }
    }
    if (state.phase === 'review') {
      const note = node('p', 'Read checks cover the selected resources. Writes, workflows and sync need their own checks. Recorded incidents stay in history.');
      note.className = 'bulk-access-scope';
      section.appendChild(note);
    }
    actions.appendChild(button('Close', 'close', close, state.phase === 'running'));
    bar.appendChild(statusAndActions);
    section.appendChild(bar);
    section.addEventListener('focusin', event => {
      const target = event.target as HTMLElement;
      if (target === section || bar.contains(target)) return;
      // Native focus scrolling can leave a field underneath the sticky action bar.
      doc.defaultView?.requestAnimationFrame(() => {
        if (!section.isConnected || doc.activeElement !== target) return;
        const field = target.getBoundingClientRect();
        const actions = bar.getBoundingClientRect();
        if (field.bottom > actions.top && field.top < actions.bottom) {
          target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
      });
    });
    host.appendChild(section);
    // The picker restores focus while rendering, so mount after connecting its resource detail.
    picker.mount(section.contains(pickerHost) ? pickerHost : null);
    if (!picker.active()) {
      const destination = restore ? host.querySelector<HTMLElement>('[data-bulk-access-action="' + restore + '"]') : null;
      if (destination && !('disabled' in destination && destination.disabled === true)) {
        if (focus === 'summary') section.scrollIntoView?.({ block: 'start', behavior: 'instant' });
        destination.focus({ preventScroll: focus === 'summary' });
      } else if (ownedFocus || focus) section.focus({ preventScroll: true });
    }
  };
  return {
    mount(element: HTMLElement): void { if (host !== element) { host = element; render(); } },
    open(onClose?: () => void): Promise<void> { if (disposed || open) return pending; open = true; rechecking = false; returnFocus = onClose; selected.clear(); query = ''; return load(); },
    hasDraft: (): boolean => open && (selected.size > 0 && batch.phase() === 'idle' || ['preparing', 'review', 'paused'].includes(batch.phase())),
    busy: (): boolean => open && batch.phase() === 'running',
    whenLoaded: async (): Promise<void> => { await pending; await batch.whenLoaded(); await repairs.whenLoaded(); await comparisons.whenLoaded(); },
    dispose(): void { disposed = true; open = false; epoch++; repairs.dispose(); comparisons.dispose(); picker.dispose(); batch.dispose(); host = null; },
  };
};
export const BULK_AUTHENTICATION_ACCESS_STYLES = AUTHENTICATION_ACCESS_STYLES + `
.bulk-authentication-access {
  container: bulk-access / inline-size;
  background: var(--surface);
  --bulk-access-bar-clearance: 104px;
}
.bulk-authentication-access :is(.bulk-access-header, .bulk-access-status-actions, .bulk-access-actions, .bulk-access-list-tools) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.bulk-authentication-access :is(.bulk-access-header, .bulk-access-status-actions) { justify-content: space-between; }
.bulk-authentication-access .bulk-access-header { margin-bottom: 8px; }
.bulk-authentication-access .bulk-access-header > h3 {
  margin: 0;
  font-size: 16px;
}
.bulk-authentication-access .bulk-access-header a { padding: 8px 0; font-size: 12px; }
.bulk-authentication-access .bulk-access-list-tools { margin-bottom: 12px; }
.bulk-authentication-access :is(.bulk-access-actions, .bulk-access-list-tools) > button { margin: 0; }
.bulk-authentication-access .bulk-access-search { max-width: 32rem; margin-bottom: 10px; }
.bulk-authentication-access .bulk-access-search input { width: 100%; }
.bulk-authentication-access :is(.bulk-access-picks, .bulk-access-queue) { list-style: none; padding: 0; margin: 0; }
.bulk-authentication-access .bulk-access-picks > li { border-top: 1px solid var(--border); }
.bulk-authentication-access .bulk-access-picks label:has(> input) {
  margin: 0;
  padding: 10px 6px;
}
.bulk-authentication-access .bulk-access-account-name { display: block; font-weight: 630; }
.bulk-authentication-access .bulk-access-account-meta {
  display: block;
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 500;
}
.bulk-authentication-access .bulk-access-queue > li { min-width: 0; }
.bulk-authentication-access .bulk-access-account-toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 10px;
  width: 100%;
  margin: 0 0 6px;
  padding: 9px 12px;
  text-align: start;
  overflow-wrap: anywhere;
}
.bulk-authentication-access .bulk-access-account-toggle .bulk-access-account-meta { grid-column: 1; }
.bulk-authentication-access .bulk-access-account-toggle::after {
  content: '';
  grid-column: 2;
  grid-row: 1 / 3;
  justify-self: end;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg);
}
.bulk-authentication-access .bulk-access-account-toggle[aria-expanded="true"] {
  background: var(--accent-weak, var(--surface-sunk));
  border-color: var(--accent);
}
.bulk-authentication-access .bulk-access-account-toggle[aria-expanded="true"]::after { transform: rotate(225deg); }
.bulk-authentication-access .bulk-access-detail {
  min-width: 0;
  margin: 0 0 8px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
}
.bulk-authentication-access .bulk-access-detail[hidden],
.bulk-authentication-access .bulk-access-detail > :is(.bulk-access-detail-heading, .bulk-access-detail-state) { display: none; }
.bulk-authentication-access > .bulk-access-scope {
  margin: 12px 0;
  color: var(--fg-muted);
  font-size: 12px;
}
.bulk-authentication-access .bulk-access-bar {
  position: sticky;
  z-index: 2;
  inset-block-end: 0;
  margin-top: 12px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  box-shadow: var(--shadow-sm, none);
}
.reconnect-worklist .bulk-authentication-access .bulk-access-bar p { margin: 0; font-size: 13px; }
.reconnect-worklist .bulk-authentication-access .bulk-access-bar [role=alert] { margin-bottom: 8px; }
.bulk-authentication-access .bulk-access-bar [role=status] { font-weight: 630; }
.bulk-authentication-access :is(button, input, summary, a) { scroll-margin-block-end: var(--bulk-access-bar-clearance); }
.bulk-authentication-access .bulk-access-bar button { scroll-margin-block-end: 4px; }
@media (hover: hover) and (pointer: fine) {
  @container bulk-access (min-width: 45rem) {
    .bulk-authentication-access .bulk-access-queue {
      display: grid;
      grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
      grid-template-rows: repeat(var(--bulk-access-row-count), min-content) 1fr;
      column-gap: 16px;
      align-items: start;
    }
    .bulk-authentication-access .bulk-access-queue > li { display: contents; }
    .bulk-authentication-access .bulk-access-account-toggle { grid-column: 1; }
    .bulk-authentication-access .bulk-access-account-toggle::after { transform: rotate(-45deg); }
    .bulk-authentication-access .bulk-access-account-toggle[aria-expanded="true"]::after { transform: rotate(135deg); }
    .bulk-authentication-access .bulk-access-detail > :is(.bulk-access-detail-heading, .bulk-access-detail-state) { display: block; }
    .bulk-authentication-access .bulk-access-detail:not([hidden]) {
      position: sticky;
      inset-block-start: 8px;
      grid-column: 2;
      grid-row: 1 / -1;
    }
  }
}
@media (max-width: 640px), (pointer: coarse) {
  .bulk-authentication-access { --bulk-access-bar-clearance: 160px; }
  .bulk-authentication-access .bulk-access-status-actions { align-items: start; }
  .bulk-authentication-access .bulk-access-actions > button { min-height: 44px; }
}
`;
