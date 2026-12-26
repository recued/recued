/** D-269 step 1 — Settings → Server → Timezone.
 *
 *  The owner states where this SERVER lives relative to them. That is the one
 *  fact no clock can report, and every wall-clock surface resolves through it.
 *
 *  ⛔⛔ THE MODE IS THE CONTROL; THE ZONE IS ITS ARGUMENT. Reading the host
 *  clock was never wrong in itself — right for a laptop, a datacenter's on a
 *  VPS — and the defect was that the assumption could not be SAID. So the
 *  primary control here is the question "does this server travel with you?",
 *  and the zone picker is what `fixed` needs, not the headline.
 *
 *  ⛔ THE PICKER SHOWS THE IANA ID, BECAUSE IT *IS* THE VALUE (REV 7). A human
 *  reading `America/Los_Angeles` in a list does not conclude they live in Los
 *  Angeles; a MODEL handed the same string parrots it into location-flavoured
 *  answers, which is why the chat packet renders an offset and never this. The
 *  suppression belongs to the READER, not the value — and a common-name label
 *  ("Pacific Time") would be strictly worse here, because it maps to
 *  `America/Los_Angeles`, `America/Vancouver` AND `America/Tijuana` and so
 *  cannot round-trip to the single id being set.
 *
 *  ⚠ `resolved_zone` AND `host_zone` COME FROM THE SERVER AND CANNOT BE
 *  COMPUTED HERE. Under `follows_host` the resolved value IS the server's host
 *  reading; a browser asking `Intl` would get its OWN zone and believe it had
 *  the server's. Every clock this panel shows for the server comes off the wire.
 *
 *  Spec: internal design notes D-269 REV 3 / REV 4 / REV 5 / REV 7 / REV 9. */

import { mountTimezonePicker, TIMEZONE_PICKER_STYLES, type TimezonePicker } from '../timezone-picker.js';
import {
  renderActionLabel,
  twoClockPreview,
  type TwoClockView,
} from '@recued/ui-shared';
import {
  canonicalizeIanaZone,
  isValidIanaZone,
  resolveQuietHoursOccurrence,
  resolveServerTimeZone,
  type QuietHoursPolicy,
  type ServerTimeZoneGetResponse,
  type ServerTimeZoneMode,
  type ServerTimeZoneSetRequest,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { noTimeZoneSaved } from '../shell/timezone-offer.js';
import { TIMEZONE_WORKSPACE_STYLES } from './timezone-workspace-styles.js';

export const SERVER_TZ_PANEL_ATTR = 'data-recued-server-timezone-panel';
export const SERVER_TZ_STATE_ATTR = 'data-recued-server-timezone-state';
export const SERVER_TZ_MODE_ATTR = 'data-recued-server-timezone-mode';
export const SERVER_TZ_ZONE_INPUT_ATTR = 'data-recued-server-timezone-zone';
export const SERVER_TZ_SAVE_ATTR = 'data-recued-server-timezone-save';
export const SERVER_TZ_ERROR_ATTR = 'data-recued-server-timezone-error';
export const SERVER_TZ_RETRY_ATTR = 'data-recued-server-timezone-retry';
export const SERVER_TZ_CHECK_ATTR = 'data-recued-server-timezone-check';
export const SERVER_TZ_LOADING_ATTR = 'data-recued-server-timezone-loading';
export const SERVER_TZ_CLOCK_ROW_ATTR = 'data-recued-server-timezone-clock';
export const SERVER_TZ_CLOCK_ROLE_ATTR = 'data-recued-server-timezone-clock-role';
const SERVER_TZ_SAVING_ATTR = 'data-recued-server-timezone-saving';
const SERVER_TZ_CHECKING_ATTR = 'data-recued-server-timezone-checking';

export type ServerTimeZoneGetCaller = (previewZone?: string) => Promise<ServerTimeZoneGetResponse>;
export type ServerTimeZoneSetCaller = (
  args: ServerTimeZoneSetRequest,
) => Promise<ServerTimeZoneGetResponse>;

export type ServerTimeZonePanelState = 'loading' | 'ready' | 'error';

export interface MountServerTimeZonePanelOptions {
  host: HTMLElement;
  document?: Document;
  runGet: ServerTimeZoneGetCaller;
  runSet: ServerTimeZoneSetCaller;
  quietPolicy?: () => QuietHoursPolicy | null;
  onClockRead?: (clock: ServerTimeZoneGetResponse, changed: boolean) => void;
  /** Test seams — pinned so assertions do not depend on the runner's clock,
   *  locale or zone. */
  now?: () => number;
  clientZone?: string;
  locale?: string;
}

export interface ServerTimeZonePanelMount {
  getState(): ServerTimeZonePanelState;
  /** The rendered two-clock rows. ⚠ ONE row when the clocks agree — the
   *  collapse is the design, not an empty state. */
  getClocks(): TwoClockView | null;
  getMode(): ServerTimeZoneMode | null;
  getError(): string | null;
  /** True while a save is in flight. */
  isSaving(): boolean;
  /** Active drafts or saves whose outcome is still unknown. */
  hasUnsavedChanges(): boolean;
  /** Refreshes the saved clock unless a pending save owns the result.
   *  Concurrent initial reads share the pending request. */
  refresh(): Promise<void>;
  refreshPreview(): void;
  followsHost(): boolean;
  dispose(): void;
}

const checkedSnapshot = (next: ServerTimeZoneGetResponse): ServerTimeZoneGetResponse => {
  const setting = next?.setting;
  if (!setting || (setting.mode !== 'fixed' && setting.mode !== 'follows_host')
    // Stored zones can outlive the timezone database that accepted them. Keep
    // their raw value editable; the server supplies the resolved fallback clock.
    || (setting.zone !== null && typeof setting.zone !== 'string')
    || !Number.isFinite(setting.updated_at) || setting.updated_at < 0
    || !isValidIanaZone(next.resolved_zone) || typeof next.host_zone !== 'string') {
    throw new Error('Recued could not confirm the server timezone. Try again.');
  }
  return next;
};

export const mountServerTimeZonePanel = (
  opts: MountServerTimeZonePanelOptions,
): ServerTimeZonePanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountServerTimeZonePanel: no document available — pass `opts.document`',
    );
  }
  const now = opts.now ?? ((): number => Date.now());

  let state: ServerTimeZonePanelState = 'loading';
  let snapshot: ServerTimeZoneGetResponse | null = null;
  let error: string | null = null;
  let saving = false;
  let checking = false;
  let disposed = false;
  /** The mode the owner has selected but not yet saved. Held separately from
   *  the snapshot so the zone field can appear the instant they pick `fixed`,
   *  before any write. */
  let draftMode: ServerTimeZoneMode | null = null;
  let draftZone: string | null = null;
  let unconfirmedSave = false;
  let clocks: TwoClockView | null = null;
  let zonePicker: TimezonePicker | undefined;
  let loadGeneration = 0;
  let initialRead: Promise<void> | null = null;
  type FocusKey = 'zone' | 'save' | 'fixed' | 'follows_host' | 'saving' | 'retry' | 'loading' | 'check' | 'checking';
  const focusKey = (node: Element | null | undefined): FocusKey | null => {
    if (!node || !opts.host.contains(node)) return null;
    const mode = node?.getAttribute?.(SERVER_TZ_MODE_ATTR);
    if (mode === 'fixed' || mode === 'follows_host') return mode;
    if (node?.getAttribute?.(SERVER_TZ_ZONE_INPUT_ATTR) != null) return 'zone';
    if (node?.getAttribute?.(SERVER_TZ_SAVE_ATTR) != null) return 'save';
    if (node?.getAttribute?.(SERVER_TZ_SAVING_ATTR) != null) return 'saving';
    if (node?.getAttribute?.(SERVER_TZ_RETRY_ATTR) != null) return 'retry';
    if (node?.getAttribute?.(SERVER_TZ_LOADING_ATTR) != null) return 'loading';
    if (node?.getAttribute?.(SERVER_TZ_CHECK_ATTR) != null) return 'check';
    if (node?.getAttribute?.(SERVER_TZ_CHECKING_ATTR) != null) return 'checking';
    return null;
  };
  const selectionOf = (node: Element | null | undefined) => {
    if (focusKey(node) !== 'zone') return null;
    const input = node as HTMLInputElement;
    return { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
  };
  let saveFocus: FocusKey | null = null;
  let saveSelection: ReturnType<typeof selectionOf> = null;

  const el = (tag: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const currentMode = (): ServerTimeZoneMode | null =>
    draftMode ?? snapshot?.setting.mode ?? null;
  const zoneText = (): string => draftZone ?? snapshot?.setting.zone ?? '';
  const matchesSavedSetting = (): boolean => snapshot !== null
    && currentMode() === snapshot.setting.mode
    && (currentMode() !== 'fixed' || zoneText().trim() === (snapshot.setting.zone ?? ''));
  const retireRestoredDraft = (): void => {
    if (unconfirmedSave || !matchesSavedSetting()) return;
    draftMode = null;
    // A successful follows-host choice keeps the inactive fixed-zone draft.
    if (snapshot?.setting.mode === 'fixed') draftZone = null;
  };

  const focusReadRecovery = (node: HTMLElement | undefined): void => {
    node?.focus?.({ preventScroll: true });
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const clockHost = el('div');
  clockHost.className = 'server-timezone-current';
  const proposal = el('div');
  proposal.className = 'server-timezone-proposal';
  proposal.setAttribute('role', 'status');
  proposal.setAttribute('aria-atomic', 'true');

  const preview = (serverZone: string, at: number) => twoClockPreview({
    serverZone, at,
    ...(opts.clientZone === undefined ? {} : { clientZone: opts.clientZone }),
    ...(opts.locale === undefined ? {} : { locale: opts.locale }),
  });

  const noSetting = ({ setting }: ServerTimeZoneGetResponse): boolean => noTimeZoneSaved(setting);

  const renderClocks = (): void => {
    clockHost.innerHTML = '';
    if (!snapshot) { clocks = null; return; }
    clocks = preview(snapshot.resolved_zone, now());
    const { setting, resolved_zone } = snapshot;
    const label = noSetting(snapshot) ? `No timezone saved. Using the host clock (${resolved_zone}).`
      : setting.mode === 'follows_host' ? `Following this machine — currently ${resolved_zone}.`
      : `Saved as ${setting.zone}.`;
    for (const row of clocks.rows) {
      const line = el('p');
      line.setAttribute(SERVER_TZ_CLOCK_ROW_ATTR, '');
      line.setAttribute(SERVER_TZ_CLOCK_ROLE_ATTR, row.role);
      if (row.role === 'authoritative') {
        line.appendChild(el('strong', `${row.label}: ${row.text}`));
        if (setting.mode === 'fixed' && setting.zone && setting.zone !== resolved_zone) {
          line.appendChild(el('span', ` · Using ${row.zone} instead`));
        }
        line.appendChild(el('span', label));
      } else {
        line.textContent = `${row.label}: ${row.text} · ${row.zone}`;
      }
      clockHost.appendChild(line);
    }
  };

  const quietImpact = (zone: string, at: number): string | null => {
    const policy = opts.quietPolicy?.();
    if (!policy) return null;
    if (!policy.enabled) return 'Quiet hours are off.';
    const window = resolveQuietHoursOccurrence(policy, zone, at);
    if (!window) return 'The quiet hours window is empty.';
    const scope = policy.applies_to.includes('notification')
      ? policy.applies_to.includes('approval') ? 'reminders and approvals' : 'reminders'
      : 'approvals';
    const format = new Intl.DateTimeFormat(opts.locale, {
      timeZone: opts.clientZone, weekday: 'short', hour: 'numeric', minute: '2-digit',
    });
    const here = format.format(window.active ? window.end : window.start);
    return window.active
      ? `Quiet hours would hold ${scope} until ${here} your time.`
      : `Quiet hours would start holding ${scope} at ${here} your time.`;
  };

  // IANA region IDs round-trip verbatim. For abbreviations the server's
  // timezone database decides which zone would actually be stored.
  type Lookup = { raw: string; zone?: string | null; failed?: boolean };
  let lookup: Lookup | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelLookup = (): void => {
    clearTimeout(timer);
    lookup = undefined;
  };
  const resolveTarget = (): string | null => {
    const raw = zoneText().trim();
    if (lookup && (lookup.raw !== raw || currentMode() !== 'fixed' || !snapshot?.supports_timezone_compare)) cancelLookup();
    if (!snapshot) return null;
    if (currentMode() === 'follows_host') return resolveServerTimeZone(null, snapshot.host_zone);
    if (!raw) return null;
    const local = canonicalizeIanaZone(raw);
    if (!snapshot.supports_timezone_compare || (raw.includes('/') && local) || raw === 'UTC' || matchesSavedSetting()) return local;
    if (!/^[A-Za-z0-9._+/-]{1,100}$/.test(raw)) return null;
    if (!lookup) {
      const pending: Lookup = { raw };
      lookup = pending;
      timer = setTimeout(async () => {
        try {
          const result = await opts.runGet(raw);
          pending.zone = result.canonical_zone ?? null;
        } catch {
          pending.failed = true;
        }
        // A preview must never advance the saved revision or replace a newer draft.
        if (pending === lookup && !disposed) updateDraft();
      }, 160);
    }
    return lookup.zone ?? null;
  };

  // Updating the DOM subtree on every input event splits native typing undo
  // groups in Chromium. Keep the text nodes and the editor connected.
  const proposedClock = el('strong', ' ');
  const impactText = el('p', ' ');
  const retryPreview = doc.createElement('button');
  retryPreview.type = 'button';
  retryPreview.textContent = 'Retry preview';
  retryPreview.addEventListener('click', () => {
    cancelLookup();
    updateDraft();
    editorControls.get('zone')?.focus?.();
    zonePicker?.close();
  });
  proposal.appendChild(proposedClock);
  proposal.appendChild(impactText);
  proposal.appendChild(retryPreview);
  const setCopy = (node: HTMLElement, copy: string): void => {
    if (node.firstChild?.nodeType === 3) node.firstChild.nodeValue = copy;
    else node.textContent = copy;
    node.hidden = !copy;
  };
  const updateDraft = (): void => {
    if (!snapshot || disposed) return;
    const target = resolveTarget();
    const change = !matchesSavedSetting();
    const alreadySaved = currentMode() === 'fixed' && snapshot.setting.mode === 'fixed'
      && target !== null && target === snapshot.setting.zone;
    const btn = editorControls.get('save') as HTMLButtonElement | undefined;
    if (btn) btn.disabled = saving || unconfirmedSave || checking || !change || alreadySaved
      || (currentMode() === 'fixed' && !zoneText().trim())
      || (!target && !!snapshot.supports_timezone_compare);
    proposal.hidden = !change;
    if (!change) return;
    retryPreview.hidden = !lookup?.failed;
    if (target && !isValidIanaZone(target)) {
      setCopy(proposedClock, `After Save · ${target}`);
      setCopy(impactText, 'Local time is unavailable in this browser.');
      return;
    }
    if (!target) {
      setCopy(proposedClock, '');
      setCopy(impactText, lookup?.failed ? 'Could not check that timezone with the server.'
        : lookup && lookup.zone === undefined ? 'Checking timezone…'
        : 'Choose a city or enter a timezone ID such as Asia/Tokyo.');
      return;
    }
    const at = now();
    const row = preview(target, at).rows[0]!;
    const kind = currentMode() === 'follows_host' ? 'Follow host' : 'Fixed';
    const prefix = snapshot.supports_timezone_compare ? 'After Save' : 'Browser estimate';
    setCopy(proposedClock, alreadySaved ? `Already saved as ${target}.` : `${prefix} · ${kind} · ${target}`);
    setCopy(impactText, alreadySaved ? '' : [row.text, quietImpact(target, at)].filter(Boolean).join(' · '));
  };

  let attempt: { mode: ServerTimeZoneMode; raw: string; target: string | null } | null = null;
  let conflict = false;
  const accept = (next: ServerTimeZoneGetResponse, confirmed = false): void => {
    const prior = snapshot;
    const recovered = attempt && attempt.mode === currentMode() && attempt.raw === zoneText()
      && next.setting?.mode === attempt.mode && attempt.target === next.resolved_zone;
    snapshot = checkedSnapshot(next);
    const changed = prior !== null && (prior.resolved_zone !== next.resolved_zone
      || prior.setting.mode !== next.setting.mode || noSetting(prior) !== noSetting(next)
      || prior.setting.zone !== next.setting.zone || prior.setting.updated_at !== next.setting.updated_at);
    // Retire an applied alias only if the same draft is still on screen.
    if (confirmed || recovered) {
      draftMode = null;
      if (next.setting.mode === 'fixed') draftZone = null;
      cancelLookup();
    }
    attempt = null;
    unconfirmedSave = false;
    retireRestoredDraft();
    state = 'ready';
    opts.onClockRead?.(next, changed || confirmed);
  };

  const save = async (): Promise<void> => {
    const mode = currentMode();
    if (!snapshot || !mode || saving || disposed || checking || unconfirmedSave || matchesSavedSetting()) return;
    const target = resolveTarget();
    if (snapshot.supports_timezone_compare && !target) return;
    const raw = zoneText();
    const args: ServerTimeZoneSetRequest = {
      mode, ...(mode === 'fixed' ? { zone: raw.trim() } : {}),
      ...(snapshot.supports_timezone_compare && target ? {
        expected: { setting: noSetting(snapshot) ? null : snapshot.setting, resolved_zone: target },
      } : {}),
    };
    attempt = { mode, raw, target };
    unconfirmedSave = true;
    conflict = false;
    loadGeneration += 1;
    saveFocus = focusKey(doc.activeElement);
    saveSelection = selectionOf(doc.activeElement);
    saving = true;
    error = null;
    render();
    try {
      const next = checkedSnapshot(await opts.runSet(args));
      if (disposed) return;
      if (next.setting.mode !== mode || (args.expected && next.resolved_zone !== target)) {
        throw new Error('The reply did not confirm the proposed timezone.');
      }
      accept(next, true);
    } catch (err) {
      if (disposed) return;
      const { code } = classifyRpcError(err);
      if (code === 'conflict') {
        conflict = true;
        cancelLookup();
        attempt = null;
      } else if (code === 'bad_request' || code === 'forbidden') {
        attempt = null;
        unconfirmedSave = false;
      }
      error = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
      if (!disposed) {
        render();
        if (conflict) void refresh(true);
      }
      saveFocus = null;
      saveSelection = null;
    }
  };

  // Reads update clocks and feedback. Keeping the editor connected preserves native
  // undo history and active composition while its saved clock is checked.
  const feedbackHost = el('div');
  feedbackHost.className = 'server-timezone-feedback';
  let renderedMode: ServerTimeZoneMode | null = null;
  let editorControls = new Map<FocusKey, HTMLElement>();

  const render = (preserveEditor = false): void => {
    if (disposed) return;
    const held = focusKey(doc.activeElement);
    const selection = held === 'saving' ? saveSelection : selectionOf(doc.activeElement)
      ?? selectionOf(opts.host.querySelector?.(`[${SERVER_TZ_ZONE_INPUT_ATTR}]`));
    const mode = currentMode();
    const keepEditor = preserveEditor && snapshot !== null && feedbackHost.isConnected === true && renderedMode === mode;
    const controls = keepEditor ? new Map(editorControls) : new Map<FocusKey, HTMLElement>();
    opts.host.setAttribute(SERVER_TZ_PANEL_ATTR, '');
    opts.host.setAttribute(SERVER_TZ_STATE_ATTR, state);
    if (!keepEditor) {
      // ⚠ `innerHTML = ''`, NOT `replaceChildren()`. Every other settings panel
      // clears this way, and the webclient's test fakes implement exactly the
      // surface those panels use — a panel reaching for a newer DOM method makes
      // every fake in the tree grow a method to accommodate one file. Found by
      // the composition-root test, not by this panel's own: its fake had
      // `replaceChildren` because I wrote both.
      zonePicker?.dispose(); zonePicker = undefined;
      opts.host.innerHTML = '';

      opts.host.appendChild(el('h3', 'Timezone'));

      if (state === 'loading') {
        const status = el('p', 'Loading timezone…');
        status.setAttribute(SERVER_TZ_LOADING_ATTR, '');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-atomic', 'true');
        status.setAttribute('tabindex', '-1');
        opts.host.appendChild(status);
        if (held === 'retry' || held === 'loading') focusReadRecovery(status);
        return;
      }

      if (state === 'error' && snapshot === null) {
        const p = el('p', error ?? 'Could not read the server timezone.');
        p.setAttribute(SERVER_TZ_ERROR_ATTR, '');
        p.setAttribute('role', 'alert');
        opts.host.appendChild(p);
        const retry = doc.createElement('button');
        retry.type = 'button';
        retry.innerHTML = renderActionLabel('refresh', 'Retry loading timezone');
        retry.setAttribute(SERVER_TZ_RETRY_ATTR, '');
        retry.addEventListener('click', () => {
          if (snapshot === null && state === 'error') void refresh();
        });
        opts.host.appendChild(retry);
        if (held === 'retry' || held === 'loading') focusReadRecovery(retry);
        return;
      }

      opts.host.appendChild(clockHost);
      const choices = el('fieldset');
      choices.appendChild(el('legend', 'Does this server travel with you?'));
      for (const [value, label] of [
        ['follows_host', 'Yes — it runs on a machine I carry'],
        ['fixed', 'No — it stays in one place'],
      ] as const) {
        const wrap = el('label');
        const input = doc.createElement('input');
        input.type = 'radio';
        input.name = 'recued-server-timezone-mode';
        input.value = value;
        input.checked = mode === value;
        input.disabled = saving;
        input.setAttribute(SERVER_TZ_MODE_ATTR, value);
        controls.set(value, input);
        input.addEventListener('change', () => {
          if (saving || disposed) return;
          draftMode = value;
          retireRestoredDraft();
          render();
          if (value === 'fixed') editorControls.get('zone')?.focus?.({ preventScroll: true });
        });
        wrap.appendChild(input);
        wrap.appendChild(el('span', label));
        choices.appendChild(wrap);
      }
      opts.host.appendChild(choices);
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.innerHTML = renderActionLabel('save', saving ? 'Saving…' : 'Save');
      btn.setAttribute(SERVER_TZ_SAVE_ATTR, '');
      controls.set('save', btn);
      const submit = (): void => { if (!btn.disabled) void save(); };
      btn.addEventListener('click', submit);

      if (mode === 'fixed') {
        const field = el('div');
        field.className = 'server-timezone-editor';
        const label = el('label');
        label.className = 'server-timezone-field';
        label.appendChild(el('span', 'Server timezone'));
        const input = doc.createElement('input');
        input.type = 'text';
        input.placeholder = 'America/Los_Angeles';
        input.value = draftZone ?? snapshot?.setting.zone ?? '';
        input.disabled = saving;
        input.setAttribute(SERVER_TZ_ZONE_INPUT_ATTR, '');
        input.setAttribute('aria-label', 'Server timezone');
        input.addEventListener('input', () => {
          if (saving || disposed) return;
          draftZone = input.value;
          draftMode = 'fixed';
          retireRestoredDraft();
          updateDraft();
        });
        controls.set('zone', input);
        label.appendChild(input);
        field.appendChild(label);

        input.addEventListener('keydown', event => {
          if (event.key === 'Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); submit(); }
        });
        opts.host.appendChild(field);
        zonePicker = mountTimezonePicker({ document: doc, host: label, input, label: 'Server timezone', now, locale: opts.locale,
          retained: [snapshot?.setting.zone, snapshot?.host_zone, snapshot?.resolved_zone].filter((value): value is string => typeof value === 'string') });
        const help = el('p', 'Search by city or timezone ID. Daylight saving is automatic.');
        help.className = 'server-timezone-help';
        field.appendChild(help);
      }

      opts.host.appendChild(proposal);
      opts.host.appendChild(btn);
      editorControls = new Map(controls);
      renderedMode = mode;
      opts.host.appendChild(feedbackHost);
    } else {
      const input = controls.get('zone') as HTMLInputElement | undefined;
      const value = draftZone ?? snapshot?.setting.zone ?? '';
      if (input && input.value !== value) input.value = value;
    }
    feedbackHost.innerHTML = '';

    if (snapshot && !snapshot.supports_timezone_compare) {
      feedbackHost.appendChild(el('p', 'Older server. Save can overwrite changes from another tab. Check the saved zone after saving.'));
    }
    if (conflict && !unconfirmedSave && !matchesSavedSetting()) {
      const note = el('p', `The server clock changed. The saved clock is now ${snapshot?.resolved_zone}. Review your draft before saving again.`);
      note.setAttribute('role', 'alert');
      feedbackHost.appendChild(note);
      const discard = doc.createElement('button');
      discard.type = 'button';
      discard.textContent = 'Use saved timezone';
      discard.addEventListener('click', () => {
        if (disposed || saving || checking || unconfirmedSave) return;
        draftMode = null;
        draftZone = null;
        conflict = false;
        error = null;
        render();
        (editorControls.get('zone') ?? editorControls.get('follows_host'))?.focus?.();
        zonePicker?.close();
      });
      feedbackHost.appendChild(discard);
    }
    if (error !== null) {
      const p = el('p', error);
      p.setAttribute(SERVER_TZ_ERROR_ATTR, '');
      p.setAttribute('role', 'alert');
      feedbackHost.appendChild(p);
    }
    if (unconfirmedSave && !saving) {
      if (!checking) feedbackHost.appendChild(el('p', conflict
        ? 'The server clock changed. Check the saved timezone before trying again.'
        : 'The save could not be confirmed. Check the saved timezone before trying again.'));
      const check = doc.createElement('button');
      check.type = 'button';
      check.innerHTML = renderActionLabel('refresh', 'Check saved timezone');
      check.disabled = checking;
      check.setAttribute(SERVER_TZ_CHECK_ATTR, '');
      check.addEventListener('click', () => { void refresh(true); });
      controls.set('check', check);
      feedbackHost.appendChild(check);
    }
    if (checking) {
      const status = el('p', 'Checking saved timezone…');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-atomic', 'true');
      status.setAttribute('tabindex', '-1');
      status.setAttribute(SERVER_TZ_CHECKING_ATTR, '');
      controls.set('checking', status);
      feedbackHost.appendChild(status);
    }
    if (saving) {
      const status = el('p', 'Saving timezone…');
      status.setAttribute('role', 'status');
      status.setAttribute('tabindex', '-1');
      status.setAttribute(SERVER_TZ_SAVING_ATTR, '');
      controls.set('saving', status);
      feedbackHost.appendChild(status);
    }

    if (snapshot) {
      zonePicker?.retain([snapshot.setting.zone, snapshot.host_zone, snapshot.resolved_zone].filter((value): value is string => typeof value === 'string'));
      renderClocks();
      updateDraft();
    }
    // Save and recovery statuses carry focus until their action finishes.
    // Preserve a live editor and outside focus when a read settles.
    const recovering = held === 'loading' || held === 'retry';
    const editor: FocusKey = mode === 'fixed' ? 'zone' : 'follows_host';
    const afterCheck = (key: FocusKey | null): FocusKey | null =>
      key === 'save' && (controls.get('save') as HTMLButtonElement)?.disabled ? unconfirmedSave ? 'check' : editor
      : key === 'check' || key === 'checking' ? unconfirmedSave ? 'check' : editor : key;
    const wanted = recovering ? editor
      : saving && held !== null ? 'saving'
      : checking && (held === 'check' || held === 'checking') ? 'checking'
      : held === 'saving' ? afterCheck(saveFocus) : afterCheck(held);
    if (wanted !== null) {
      if (recovering) focusReadRecovery(controls.get(wanted));
      else if (doc.activeElement !== controls.get(wanted)) controls.get(wanted)?.focus?.({ preventScroll: true });
    }
    if (wanted === 'zone' && held !== 'zone') zonePicker?.close();
    const zone = controls.get('zone') as HTMLInputElement | undefined;
    if (selection && zone && (zone.selectionStart !== selection.start || zone.selectionEnd !== selection.end
      || zone.selectionDirection !== selection.direction)) {
      zone.setSelectionRange?.(
        selection.start ?? 0, selection.end ?? 0, selection.direction ?? undefined,
      );
    }
  };

  const refresh = (checkSaved = false): Promise<void> => {
    if (disposed || saving) return Promise.resolve();
    if (checkSaved && (!unconfirmedSave || snapshot === null || checking)) return Promise.resolve();
    if (snapshot === null && initialRead !== null) return initialRead;
    const generation = ++loadGeneration;
    const initial = snapshot === null;
    if (checkSaved) {
      checking = true;
      error = null;
      render(true);
    }
    if (initial) {
      state = 'loading';
      error = null;
      render(true);
    }
    const read = (async () => {
      try {
        const next = await opts.runGet();
        if (disposed || generation !== loadGeneration) return;
        accept(next);
        error = null;
      } catch (err) {
        if (disposed || generation !== loadGeneration) return;
        state = 'error';
        error = err instanceof Error ? err.message : String(err);
      }
      // Only the latest read can retire its indicator. A newer save or a
      // disposed panel has already invalidated this read above.
      checking = false;
      render(true);
    })();
    if (!initial) return read;
    const pending = read.finally(() => { if (initialRead === pending) initialRead = null; });
    initialRead = pending;
    return pending;
  };

  render();
  void refresh();
  // Settings can stay open across a quiet-hours boundary. Only update the
  // visible clock and proposal, without resetting the editable controls.
  const ticker = doc.defaultView?.setInterval?.(() => {
    if (disposed || !snapshot || !opts.host.getClientRects?.().length) return;
    renderClocks();
    updateDraft();
  }, 30_000);

  return {
    getState: () => state,
    getClocks: () => clocks,
    getMode: () => currentMode(),
    getError: () => error,
    isSaving: () => !disposed && saving,
    hasUnsavedChanges: () => !disposed && (unconfirmedSave || (snapshot !== null && !matchesSavedSetting()
      && !(currentMode() === 'fixed' && snapshot.setting.mode === 'fixed' && lookup?.zone
        && lookup.zone === snapshot.setting.zone && lookup.raw === zoneText().trim()))),
    refresh,
    refreshPreview: updateDraft,
    followsHost: () => snapshot?.setting.mode === 'follows_host',
    dispose: () => {
      if (ticker !== undefined) doc.defaultView?.clearInterval?.(ticker);
      cancelLookup();
      zonePicker?.dispose();
      zonePicker = undefined;
      disposed = true;
      checking = false;
      loadGeneration += 1;
      initialRead = null;
    },
  };
};

export const SERVER_TIMEZONE_PANEL_STYLES = `${TIMEZONE_PICKER_STYLES}
${TIMEZONE_WORKSPACE_STYLES}`;
