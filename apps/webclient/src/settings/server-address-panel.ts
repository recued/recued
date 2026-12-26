/** D-148 — Settings → Account & Servers: change a paired server's address.
 *
 *  The surface for "my server moved" — a new port behind existing web hosting,
 *  a LAN address becoming a public one, a handle replacing a bare IP. Until
 *  now the only way to follow a server that moved was to clear site data and
 *  pair again, which throws away the bearer, the roster and the history.
 *
 *  ── PROBE, THEN CONFIRM, THEN WRITE ─────────────────────────────────────
 *  Typing an address does nothing. Checking it asks the candidate to PROVE it
 *  holds this profile's pinned key (`auth/identity-probe.ts`), and only a
 *  proven candidate offers a Save. ⛔ Nothing is persisted before that: a
 *  half-applied edit would leave a profile pointing nowhere with a bearer
 *  bound to a server it can no longer reach — strictly worse than the state it
 *  was trying to repair.
 *
 *  🔑 SAVING IS SAFE BECAUSE OF WHAT THE PROBE PROVES, NOT BECAUSE OF WHERE
 *  THE USER IS CONNECTED. An earlier design also refused an edit made through
 *  the address being changed. That was the right rule for the SERVER-SIDE port
 *  change (which really does rebind the listener) and the wrong one here:
 *  `server_url` is browser-local, so moving it closes no socket — and the
 *  refusal blocked the exact migration this panel exists for.
 *
 *  ── One row at a time ───────────────────────────────────────────────────
 *  Only one profile is editable at a time. Two open editors would let a user
 *  probe address A and save it into row B, and the roster's duplicate-address
 *  refusal would be the only thing standing between them and two rows fighting
 *  over one bearer.
 */

import type { WebclientServerProfile } from '@recued/contracts';
import { renderActionLabel } from '@recued/ui-shared';

import {
  verifyRetargetCandidate,
  type RetargetDeps,
  type RetargetOutcome,
} from '../auth/retarget-server-url.js';
import { normaliseServerUrlToWs } from '../auth/pair-code-success.js';
import { createServerAddressSaves, type AddressSave, type ServerAddressSaves } from './server-address-saves.js';
import { serverMountIdentity } from '../auth/server-url-change-guard.js';

export const SERVER_ADDRESS_PANEL_ATTR = 'data-server-address-panel';
export const SERVER_ADDRESS_ROW_ATTR = 'data-server-address-row';
export const SERVER_ADDRESS_ROW_STATE_ATTR = 'data-server-address-row-state';
export const SERVER_ADDRESS_EDIT_BTN_ATTR = 'data-server-address-edit';
export const SERVER_ADDRESS_INPUT_ATTR = 'data-server-address-input';
export const SERVER_ADDRESS_CHECK_BTN_ATTR = 'data-server-address-check';
export const SERVER_ADDRESS_SAVE_BTN_ATTR = 'data-server-address-save';
export const SERVER_ADDRESS_CANCEL_BTN_ATTR = 'data-server-address-cancel';
export const SERVER_ADDRESS_STATUS_ATTR = 'data-server-address-status';

/** Only a verified draft can enable Save. */
export type ServerAddressRowState =
  | 'idle'
  | 'editing'
  | 'checking'
  | 'verified'
  | 'refused'
  | 'saving'
  | 'saved';

/** ⚠ Copy lives here, next to the outcome it explains, so a new outcome
 *  cannot ship with a message that silently describes a different one. */
export const retargetMessage = (outcome: RetargetOutcome): string => {
  switch (outcome.kind) {
    case 'saved':
      // ⚠ "will use", NOT "is using". The live socket is still on the OLD
      // address and nothing converges it: the server-switch convergence flow
      // keys on `activeProfileId` CHANGING, and a retarget moves the URL of the
      // SAME profile, so it closes immediately (`activeTarget === bootProfileId`).
      // Saying "saved" alone would leave someone who just moved a DEAD address
      // sitting on a silently broken tab with nothing telling them what to do.
      return `Saved. Reload this tab to start using ${outcome.server_url}.`;
    case 'invalid_address':
      return 'That does not look like a server address. It should start with https:// (or wss://).';
    case 'rejected_by_store':
      return 'Another server in this list already uses that address.';
    case 'sign_in_changed':
      return 'This server’s sign-in changed while you were editing, so nothing was saved. Try again.';
    case 'token_reseal_failed':
      // ⚠ Says what is still TRUE, because the useful fact is that nothing
      // broke — not the internal reason it stopped.
      return 'Could not move your saved credential, so nothing was changed. This browser still uses the old address.';
    case 'refused':
      switch (outcome.probe.kind) {
        case 'unreachable':
          return 'Nothing answered at that address. Check it is running and reachable from this browser.';
        case 'blocked_by_browser':
          // ⛔ NAMES THE BROWSER, NOT THE SERVER, and gives the two fixes that
          // are actually the owner's. Saying "can't reach your server" here
          // about a server that is running and one origin away is the exact
          // failure `net/insecure-origin.ts` was written to stop.
          return 'This page is secure, so your browser refuses to open a plain http:// address. The server may be running fine. Open it from its own address, or give it a certificate.';
        default:
          return 'Something answered, but it could not prove it is this server. Nothing was changed.';
      }
  }
};

export interface MountServerAddressPanelOptions {
  readonly host: { appendChild(el: never): unknown };
  readonly document?: Document;
  /** Boot identity stays with this tab even when another tab switches profiles. */
  readonly connectedProfile?: { id: string; serverUrl: string } | null;
  readonly saves?: ServerAddressSaves;
  /** The roster to render. */
  readonly listProfiles: () => Promise<ReadonlyArray<WebclientServerProfile>>;
  /** Everything `retargetServerUrl` needs. */
  readonly deps: RetargetDeps;
  /** Which profile this tab is CONNECTED through. Only that one needs the tab
   *  to reload; moving any other profile's address changes nothing live. */
  readonly activeProfileId?: () => Promise<string | null>;
  /** Converge the live tab onto a just-saved address.
   *
   *  ⛔ CALLED ONLY AFTER A SUCCESSFUL SAVE OF THE ACTIVE PROFILE, and the HOST
   *  decides what to do — the dirty-work policy lives where the work leases
   *  live, not in a settings panel. It reports back what it did so this panel
   *  can say something true:
   *    · `'reloading'` — the tab is going away; say nothing more.
   *    · `'deferred'`  — work would have been lost, so the user must choose.
   *
   *  ⚠ Optional, and its absence is a real configuration (a host with no reload
   *  seam), not an error: the saved message alone still tells the user what to
   *  do. */
  readonly onActiveAddressChanged?: () => 'reloading' | 'deferred';
}

export interface ServerAddressPanelMount {
  readonly ready: Promise<void>;
  dispose(): void;
  hasUnsavedChanges(): boolean;
  hasInFlightWork(): boolean;
  dismissReview(): void;
  /** Re-read saved profiles without dropping current editor state. */
  refresh(): Promise<void>;
  rowState(profile_id: string): ServerAddressRowState;
  statusText(profile_id: string): string;
  /** Test drivers. Each resolves once the work it starts has settled, so a
   *  test never needs to guess at a tick. */
  clickEdit(profile_id: string): void;
  typeAddress(profile_id: string, value: string): void;
  clickCheck(profile_id: string): Promise<void>;
  clickSave(profile_id: string): Promise<void>;
  clickCancel(profile_id: string): void;
}

interface RowModel {
  profile: WebclientServerProfile;
  state: ServerAddressRowState;
  draft: string | null;
  check: symbol | null;
  status: string;
}

export const mountServerAddressPanel = (
  opts: MountServerAddressPanelOptions,
): ServerAddressPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountServerAddressPanel: no document available — pass `opts.document` for non-browser environments',
    );
  }

  const wrapper = doc.createElement('div');
  wrapper.setAttribute(SERVER_ADDRESS_PANEL_ATTR, '');
  (opts.host as { appendChild(el: unknown): unknown }).appendChild(wrapper);

  const saves = opts.saves ?? createServerAddressSaves();
  let rows: RowModel[] = [];
  let disposed = false;
  let reading = false, readError = false, readSettled = false;
  let pendingRead: Promise<void> | undefined;
  const roster = doc.createElement('div'); roster.setAttribute('data-server-address-roster', '');
  const rosterStatus = doc.createElement('p'); rosterStatus.setAttribute('data-server-address-roster-status', '');
  const retry = doc.createElement('button'); retry.type = 'button'; retry.className = 'rx-btn rx-btn-secondary';
  retry.setAttribute('data-server-address-roster-retry', '');
  retry.addEventListener('click', () => { void refresh(); });
  roster.appendChild(rosterStatus); roster.appendChild(retry); wrapper.appendChild(roster);
  const rowHost = doc.createElement('div'); rowHost.className = 'server-address-rows'; wrapper.appendChild(rowHost);
  type FocusKind = 'edit' | 'input' | 'check' | 'save' | 'cancel' | 'status';
  let controls: Array<{ id: string; kind: FocusKind; node: HTMLElement }> = [];

  const rowFor = (id: string): RowModel | undefined => rows.find((r) => r.profile.id === id);

  const hasDraft = (row: RowModel): boolean =>
    row.state !== 'saving' && row.draft !== null && row.draft !== row.profile.server_url;

  const render = (revealId?: string): void => {
    if (disposed) return;
    const owner = controls.find(control => control.node === doc.activeElement);
    const input = owner?.kind === 'input' ? owner.node as HTMLInputElement : null;
    const selection = input ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection } : null;
    controls = [];
    while (rowHost.firstChild) rowHost.removeChild(rowHost.firstChild);
    let ownedRow: HTMLElement | undefined;
    let ownedReview: HTMLElement | undefined;
    for (const [index, row] of rows.entries()) {
      const remember = (kind: FocusKind, node: HTMLElement): void => { controls.push({ id: row.profile.id, kind, node }); };
      const el = doc.createElement('div');
      el.setAttribute(SERVER_ADDRESS_ROW_ATTR, row.profile.id);
      el.setAttribute(SERVER_ADDRESS_ROW_STATE_ATTR, row.state);

      const id = row.profile.id;
      const connected = id === opts.connectedProfile?.id;
      const editing = row.state !== 'idle' && row.state !== 'saved';
      const busy = row.state === 'checking' || row.state === 'saving';
      const nameId = `server-address-name-${index}`;
      const statusId = `server-address-status-${index}`;
      el.setAttribute('role', 'group');
      el.setAttribute('aria-labelledby', nameId);
      if (connected) el.setAttribute('data-server-address-connected', '');

      const heading = doc.createElement('div');
      heading.className = 'server-address-heading';
      const name = doc.createElement('h3');
      name.id = nameId;
      name.textContent = row.profile.label;
      heading.appendChild(name);
      if (connected) {
        const badge = doc.createElement('span');
        badge.className = 'server-address-badge';
        badge.textContent = 'This tab';
        heading.appendChild(badge);
      }
      el.appendChild(heading);

      const current = doc.createElement('p');
      current.className = 'server-address-current';
      const inUse = connected ? opts.connectedProfile?.serverUrl : undefined;
      const needsReload = inUse !== undefined
        && normaliseServerUrlToWs(inUse) !== normaliseServerUrlToWs(row.profile.server_url);
      if (needsReload) {
        const liveCaption = doc.createElement('span');
        liveCaption.textContent = 'In use by this tab';
        const liveAddress = doc.createElement('code');
        liveAddress.textContent = inUse;
        current.appendChild(liveCaption);
        current.appendChild(liveAddress);
      }
      if (editing || needsReload) {
        const caption = doc.createElement('span');
        caption.textContent = 'Saved address';
        current.appendChild(caption);
      }
      const address = doc.createElement('code');
      address.className = 'server-address-url';
      address.textContent = row.profile.server_url;
      current.appendChild(address);
      el.appendChild(current);

      // Keep the outcome before the action it enables in both reading and
      // keyboard order. A long URL can be wider than the editable field.
      const review = doc.createElement('div');
      review.className = 'server-address-review';
      if (editing) {
        const field = doc.createElement('label');
        field.className = 'server-address-field';
        const fieldLabel = doc.createElement('span');
        fieldLabel.textContent = 'New server address';
        field.appendChild(fieldLabel);
        const input = doc.createElement('input');
        input.setAttribute(SERVER_ADDRESS_INPUT_ATTR, '');
        input.setAttribute('type', 'text');
        input.setAttribute('inputmode', 'url');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('autocapitalize', 'none');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('aria-describedby', statusId);
        input.value = row.draft ?? '';
        input.disabled = busy;
        input.addEventListener('input', () => changeDraft(id, input.value));
        remember('input', input);
        field.appendChild(input);
        review.appendChild(field);
      }

      const status = doc.createElement('p');
      status.id = statusId;
      status.setAttribute(SERVER_ADDRESS_STATUS_ATTR, '');
      status.setAttribute('role', 'status');
      status.setAttribute('tabindex', '-1');
      status.textContent = row.status || (needsReload && !editing ? 'Reload this tab to use the saved address.' : '');
      if (row.state === 'verified' && row.draft !== null) {
        const destination = doc.createElement('code');
        destination.textContent = normaliseServerUrlToWs(row.draft);
        status.appendChild(destination);
      }
      remember('status', status);
      review.appendChild(status);

      const actions = doc.createElement('div');
      actions.className = 'server-address-actions';
      if (!editing) {
        const edit = doc.createElement('button');
        const label = hasDraft(row) ? 'Resume edit' : 'Change address';
        edit.type = 'button';
        edit.className = 'rx-btn rx-btn-secondary';
        edit.setAttribute(SERVER_ADDRESS_EDIT_BTN_ATTR, '');
        edit.setAttribute('aria-label', `${label} for ${row.profile.label}`);
        edit.innerHTML = renderActionLabel('rename', label);
        edit.addEventListener('click', (event) => {
          // Safari leaves pointer-activated buttons unfocused. Only a real
          // interaction should move focus from elsewhere into this editor.
          if (event.isTrusted) edit.focus({ preventScroll: true });
          beginEdit(id);
        });
        remember('edit', edit);
        actions.appendChild(edit);
      } else {
        const showSave = row.state === 'verified' || row.state === 'saving';
        const primary = doc.createElement('button');
        primary.type = 'button';
        primary.className = 'rx-btn rx-btn-primary';
        primary.setAttribute(showSave ? SERVER_ADDRESS_SAVE_BTN_ATTR : SERVER_ADDRESS_CHECK_BTN_ATTR, '');
        primary.setAttribute('aria-describedby', statusId);
        primary.innerHTML = showSave ? renderActionLabel('save', 'Save') : renderActionLabel('check', 'Check address');
        primary.disabled = busy;
        primary.addEventListener('click', event => {
          if (event.isTrusted) primary.focus({ preventScroll: true });
          if (showSave) void save_(id);
          else void check_(id);
        });
        remember(showSave ? 'save' : 'check', primary);
        actions.appendChild(primary);

        const cancel = doc.createElement('button');
        cancel.type = 'button';
        cancel.className = 'rx-btn rx-btn-secondary';
        cancel.setAttribute(SERVER_ADDRESS_CANCEL_BTN_ATTR, '');
        cancel.innerHTML = renderActionLabel('close', 'Cancel');
        cancel.disabled = row.state === 'saving';
        cancel.addEventListener('click', event => {
          if (event.isTrusted) cancel.focus({ preventScroll: true });
          cancel_(id);
        });
        remember('cancel', cancel);
        actions.appendChild(cancel);
      }
      review.appendChild(actions);
      el.appendChild(review);
      rowHost.appendChild(el);
      if (owner?.id === id) {
        ownedRow = el;
        ownedReview = review;
      }
    }
    if (!owner) return;
    const row = rowFor(owner.id);
    const fallback: FocusKind = row?.state === 'checking' || row?.state === 'saving' ? 'status'
      : row?.state === 'verified' ? 'save'
        : row?.state === 'editing' || row?.state === 'refused' ? 'input' : 'edit';
    const available = (control: typeof controls[number]): boolean =>
      control.id === owner.id && (control.node as HTMLButtonElement | HTMLInputElement).disabled !== true;
    // The live owner is captured on every repaint. Moving elsewhere while a
    // check waits retires its focus; disabled controls use the pending status.
    const target = controls.find(control => available(control) && owner.kind !== 'status' && control.kind === owner.kind)
      ?? controls.find(control => available(control) && control.kind === fallback);
    target?.node.focus?.({ preventScroll: true });
    if (target?.kind === 'input' && selection?.start != null && selection.end != null) {
      (target.node as HTMLInputElement).setSelectionRange?.(selection.start, selection.end, selection.direction ?? undefined);
    }
    if (target && owner.id === revealId) {
      // Prefer the whole comparison. On very short screens prioritize the
      // decision, then the focused control if even the decision cannot fit.
      const nearest = { block: 'nearest', inline: 'nearest' } as const;
      ownedRow?.scrollIntoView?.(nearest);
      ownedReview?.scrollIntoView?.(nearest);
      target.node.scrollIntoView?.(nearest);
    }
  };

  const clearReview = (row: RowModel): void => {
    row.check = null;
    row.state = 'editing';
    row.status = '';
  };

  const beginEdit = (id: string): void => {
    const row = rowFor(id);
    if (disposed || !row || (row.state !== 'idle' && row.state !== 'saved')) return;
    for (const other of rows) {
      if (other.state === 'saving' || other.state === 'idle' || other.state === 'saved') continue;
      // Keep only the text. A resumed draft always needs its own fresh check.
      if (!hasDraft(other)) other.draft = null;
      clearReview(other);
      other.state = 'idle';
    }
    row.draft ??= row.profile.server_url;
    clearReview(row);
    render(id);
  };

  const changeDraft = (id: string, value: string): void => {
    const row = rowFor(id);
    if (disposed || !row || row.state === 'saving' || row.state === 'idle' || row.state === 'saved') return;
    row.draft = value;
    if (row.state === 'editing') return;
    clearReview(row);
    render();
  };

  const cancel_ = (id: string): void => {
    const row = rowFor(id);
    if (disposed || !row || row.state === 'saving') return;
    clearReview(row);
    row.state = 'idle';
    row.draft = null;
    render(id);
  };

  /** ⚠ CHECK DOES NOT WRITE. It probes and reports; Save is a separate act,
   *  which is what makes "probe and confirm" two decisions rather than one. */
  const check_ = async (id: string): Promise<void> => {
    const row = rowFor(id);
    if (disposed || !row || row.draft === null || (row.state !== 'editing' && row.state !== 'refused')) return;
    const draft = row.draft;
    // ⚠ NO PARSE GUARD HERE. An earlier version rejected an unparseable
    // address before probing; mutation testing showed removing it reds
    // nothing, because `probeServerIdentity` already refuses to contact an
    // address it cannot parse and `decideServerUrlChange` already returns
    // `invalid_address`. Two definitions of "is this an address" would be one
    // too many, and the redundant one reads as load-bearing.
    // ⛔ THE LOCAL REFUSAL COMES FIRST. The roster rejects an address another
    // profile already holds, but only at WRITE time — so without this, Check
    // said "proved it is this server, Save to use it" and Save then answered
    // "another server already uses that address". The panel promised and then
    // refused. It has the roster in hand; it can answer that here.
    // ⚠ MOUNT identity, not listener identity: behind a reverse proxy two
    // servers share host and port and differ only by prefix, so comparing
    // listeners would refuse a legitimate second server.
    const candidate = serverMountIdentity(draft);
    const clash = rows.some(
      (other) => other.profile.id !== id && serverMountIdentity(other.profile.server_url) === candidate,
    );
    if (candidate !== null && clash) {
      row.state = 'refused';
      row.status = retargetMessage({ kind: 'rejected_by_store' });
      render(id);
      return;
    }

    // An address can be checked again even before its cancelled request
    // returns. Comparing the draft alone cannot distinguish those attempts.
    const attempt = Symbol();
    row.check = attempt;
    row.state = 'checking';
    row.status = 'Checking…';
    render(id);

    // ⚠ VERIFY, NOT RETARGET. Checking must not touch the bearer — see
    // `verifyRetargetCandidate`.
    const outcome = await verifyRetargetCandidate(row.profile, draft, {
      ...(opts.deps.fetch ? { fetch: opts.deps.fetch } : {}),
    });
    const live = rowFor(id);
    if (disposed || live?.check !== attempt || live.draft !== draft) return;
    live.check = null;
    if (outcome.kind === 'verified') {
      live.state = 'verified';
      live.status = opts.connectedProfile == null
        ? 'Server verified. You may need to reload after saving.'
        : id === opts.connectedProfile.id
          ? 'Server verified. Saving may reload this tab.'
          : 'Server verified. This address applies next time you connect.';
    } else {
      live.state = 'refused';
      live.status = retargetMessage(outcome);
    }
    render(id);
  };

  // Do not reload after leaving and returning. An observer can show the
  // result, but only the original Save can initiate a reload in this tab.
  const convergeIfActive = async (id: string, server_url: string): Promise<void> => {
    if (!opts.activeProfileId) return;
    let active: string | null;
    try {
      active = await opts.activeProfileId();
    } catch {
      return;
    }
    const live = rowFor(id);
    if (disposed || live?.state !== 'saved' || live.profile.server_url !== server_url) return;
    if (active === null || (opts.connectedProfile && active !== opts.connectedProfile.id)) return;
    if (active !== id) {
      if (live.status === nextConnection) return;
      live.status = nextConnection;
      render(id);
    } else if (opts.onActiveAddressChanged?.() === 'deferred') {
      live.status = `Saved. This tab is still using the old address — reload when you are ready to switch to ${server_url}.`;
      render(id);
    }
  };

  const nextConnection = 'Saved. The new address will be used next time you connect to this server.';
  const followSave = async (id: string, save: AddressSave, initiatedHere: boolean): Promise<void> => {
    const outcome = await save.result;
    const live = rowFor(id);
    if (disposed || live?.state !== 'saving') return;
    if (outcome.kind === 'saved') {
      live.state = 'saved';
      live.profile = { ...live.profile, server_url: outcome.server_url };
      live.draft = null;
      live.status = opts.connectedProfile && opts.connectedProfile.id !== id
        ? nextConnection : retargetMessage(outcome);
      render(id);
      if (initiatedHere) await convergeIfActive(id, outcome.server_url);
      return;
    }
    live.status = outcome.kind === 'unconfirmed'
      ? 'Could not confirm the save. Reopen Servers to check the saved address.'
      : retargetMessage(outcome);
    // A different editor may have opened while this write was pending.
    const elsewhere = rows.some(r => r !== live && r.state !== 'idle' && r.state !== 'saving' && r.state !== 'saved');
    live.state = elsewhere ? 'idle' : 'refused';
    render(id);
  };

  const save_ = async (id: string): Promise<void> => {
    const row = rowFor(id);
    if (disposed || row?.state !== 'verified' || row.draft === null) return;
    row.state = 'saving';
    row.status = 'Saving…';
    const save = saves.start(row.profile, row.draft, opts.deps);
    render(id);
    await followSave(id, save, true);
  };

  const renderRoster = (): void => {
    const owned = doc.activeElement === retry;
    const state = reading ? 'loading' : readError ? 'error' : rows.length === 0 ? 'empty' : 'ready';
    wrapper.setAttribute('data-server-address-roster-state', state);
    roster.hidden = state === 'ready';
    rosterStatus.setAttribute('role', readError && !reading ? 'alert' : 'status');
    rosterStatus.textContent = reading ? 'Reading saved servers…' : readError
      ? 'This browser could not read its saved servers. Try again.' : 'No saved servers in this browser.';
    retry.hidden = reading && !readSettled;
    retry.setAttribute('aria-disabled', String(reading)); retry.setAttribute('aria-busy', String(reading));
    retry.innerHTML = renderActionLabel('refresh', reading ? 'Retrying…' : readError ? 'Try again' : 'Check again');
    // Only the current recovery owner follows a successful read into a row.
    // Moving elsewhere while it waits retires that request for focus.
    if (owned && state === 'ready') controls.find(control => control.kind === 'edit')?.node.focus?.();
  };

  const refresh = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (pendingRead) return pendingRead;
    // Snapshot before reading. A pending write may finish after the store
    // took its snapshot but before the roster is rendered on a new mount.
    const joining = new Map(saves.pending);
    reading = true; renderRoster();
    // Schedule the read after assigning its shared promise, including callers
    // that throw synchronously. Mount and a concurrent retry join one read.
    pendingRead = Promise.resolve().then(async () => {
      try {
        const profiles = await opts.listProfiles();
        if (disposed) return;
        rows = profiles.map((profile): RowModel => {
          const existing = rowFor(profile.id);
          if (existing) {
            const previous = existing.profile;
            if (existing.state === 'saving') return existing;
            if (previous.server_url === profile.server_url
                && previous.server_public_key === profile.server_public_key
                && previous.webclient_token?.token_id === profile.webclient_token?.token_id) {
              return { ...existing, profile };
            }
            // A changed profile requires a fresh review. Preserve user text.
            if (hasDraft(existing)) {
              return { profile, draft: existing.draft, state: existing.state === 'idle' ? 'idle' : 'editing',
                check: null, status: 'Server details changed. Check the address again.' };
            }
          }
          const save = joining.get(profile.id);
          if (save) {
            void followSave(profile.id, save, false);
            return { profile, state: 'saving', draft: save.address, check: null, status: 'Saving…' };
          }
          return { profile, state: 'idle', draft: null, check: null, status: '' };
        });
        const connected = rows.findIndex(row => row.profile.id === opts.connectedProfile?.id);
        if (connected > 0) rows.unshift(...rows.splice(connected, 1));
        readError = false;
      } catch {
        if (!disposed) readError = true;
      } finally {
        reading = false; readSettled = true; pendingRead = undefined;
        if (!disposed) { render(); renderRoster(); }
      }
    });
    return pendingRead;
  };

  return {
    ready: refresh(),
    dispose() {
      disposed = true;
      controls = [];
      wrapper.remove();
    },
    refresh,
    hasUnsavedChanges: () => !disposed && rows.some(hasDraft),
    hasInFlightWork: () => !disposed && saves.pending.size > 0,
    dismissReview() {
      const reviewed = rows.find(row => row.state === 'verified' || row.state === 'checking');
      if (!reviewed) return;
      clearReview(reviewed);
      render();
    },
    rowState: (id) => rowFor(id)?.state ?? 'idle',
    statusText: (id) => rowFor(id)?.status ?? '',
    clickEdit: beginEdit,
    typeAddress: changeDraft,
    clickCheck: check_,
    clickSave: save_,
    clickCancel: cancel_,
  };
};
