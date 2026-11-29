/** D-329 §3.4 — the `#contracts` panel for the write rules an AI's approvals teach.
 *
 *  Two lists, each shown only when it has something in it (no heading, no noise):
 *
 *  - **Suggestions.** A Tier-1 write the owner keeps approving — the same tool on the same
 *    kind of thing, asked by their own chats or by one AI app, on three occasions in 30
 *    days with no refusal. **Accept** opens the bounds (days, uses), both at most the
 *    ceilings and tighten-only; "Make the rule" mints it. **Dismiss** asks once more, since
 *    it is for good.
 *  - **Rules.** The live ones: what each lets happen, who asks, the uses left and until
 *    when. **End rule** asks once more, then revokes it; its key never suggests again.
 *
 *  D-335 slice F adds the passes for Browser Toolkit writes beside them, when the page is
 *  given their callers (`passes`):
 *
 *  - **Always allow in your browser?** A browser write the owner keeps approving — one
 *    recipe's writes on one site, asked by their chats or by one AI app, on three occasions
 *    in 30 days with no refusal — with the elements the approvals were for. **Always allow**
 *    asks once more, then mints the same pass as the ask's "Always allow": no end, no use
 *    limit. **Dismiss** asks once more; the ask itself still offers "Always allow".
 *  - **Passes**, among the things happening without asking: what each lets happen, who asks,
 *    for how long and how often it was used. **End pass** asks once more, then ends it.
 *
 *  D-341 slice B2 adds the triggers' pre-approvals there too (`triggers`): what a webhook, a
 *  schedule or an event trigger may make its recipe do without asking, its bounds, and why one
 *  covers nothing now (the recipe changed, or the trigger no longer runs it). **End it** asks once
 *  more, then ends it.
 *
 *  The rpc family is `collection.contract.*`, which MCP never reaches: an AI never sees its
 *  own suggestion. Spec: D-329 §3.4, D-335 §3.4. */

import {
  browserPassBrowserOfRow,
  describeBrowserPass,
  describeWriteRule,
  TRIGGER_PREAPPROVAL_TURN_OFF,
  describeTriggerPreapprovalReach,
  triggerPreapprovalAiNote,
  triggerPreapprovalTerms,
  triggerPreapprovalTurnOffConfirm,
  triggerPreapprovalWhen,
  WRITE_RULE_MAX_USES,
  WRITE_RULE_TTL_MS,
  type BrowserLoginRow,
  type BrowserPassRow,
  type BrowserPassSuggestionRow,
  type TriggerPreapprovalView,
  type WriteRuleKey,
  type WriteRulePrincipal,
  type WriteRuleRow,
  type WriteRuleSuggestionRow,
} from '@recued/contracts';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export type WriteRuleSuggestionsListCaller = () => Promise<{ suggestions: ReadonlyArray<WriteRuleSuggestionRow> }>;
export type WriteRuleAcceptCaller = (args: {
  key_hash: string;
  ttl_ms?: number;
  max_uses?: number;
}) => Promise<{ rule: WriteRuleRow; suggestion: WriteRuleSuggestionRow }>;
export type WriteRuleDismissCaller = (args: { key_hash: string }) => Promise<{ key_hash: string }>;
export type WriteRulesListCaller = () => Promise<{ rules: ReadonlyArray<WriteRuleRow> }>;
export type WriteRuleRevokeCaller = (args: { rule_id: string }) => Promise<{ rule: WriteRuleRow }>;

/** D-335 slice F — the passes for Browser Toolkit writes (`collection.contract.*BrowserPass*`). */
export interface BrowserPassesPanelCallers {
  readonly listSuggestions: () => Promise<{ suggestions: ReadonlyArray<BrowserPassSuggestionRow> }>;
  readonly accept: (args: { key_hash: string }) => Promise<{ pass: BrowserPassRow; suggestion: BrowserPassSuggestionRow }>;
  readonly dismiss: (args: { key_hash: string }) => Promise<{ key_hash: string }>;
  readonly listPasses: () => Promise<{ passes: ReadonlyArray<BrowserPassRow> }>;
  readonly revoke: (args: { pass_id: string }) => Promise<{ pass: BrowserPassRow }>;
}

export interface WriteRulesPanelCallers {
  readonly listSuggestions: WriteRuleSuggestionsListCaller;
  readonly accept: WriteRuleAcceptCaller;
  readonly dismiss: WriteRuleDismissCaller;
  readonly listRules: WriteRulesListCaller;
  readonly revoke: WriteRuleRevokeCaller;
  /** Names an AI app's agreement by its contract id; absent or unknown ⇒ "an AI app". */
  readonly listContracts?: () => Promise<{ contracts: ReadonlyArray<{ contract_id: string; display_name: string }> }>;
  /** D-335 slice F — the passes for Browser Toolkit writes; absent ⇒ none are shown. */
  readonly passes?: BrowserPassesPanelCallers;
  /** D-335 slice Z — the logins remembered for browser steps; absent ⇒ none are shown. */
  readonly logins?: BrowserLoginsPanelCallers;
  /** D-341 slice B2 — the triggers' pre-approvals; absent ⇒ none are shown. */
  readonly triggers?: TriggerPreapprovalsPanelCallers;
}

/** D-341 slice B2 — the triggers' standing pre-approvals (`collection.contract.*TriggerPreapproval*`). */
export interface TriggerPreapprovalsPanelCallers {
  readonly list: () => Promise<{ preapprovals: ReadonlyArray<TriggerPreapprovalView> }>;
  readonly revoke: (args: { id: string }) => Promise<{ preapproval: TriggerPreapprovalView }>;
}

/** D-335 slice Z — the logins remembered for browser steps (`collection.contract.*BrowserLogin*`). */
export interface BrowserLoginsPanelCallers {
  readonly list: () => Promise<{ logins: ReadonlyArray<BrowserLoginRow> }>;
  /** D-402 slice H5 — the browser it was saved in, too: that browser's login, not another's. */
  readonly forget: (args: { browser: string; origin: string; field: string }) => Promise<{ forgotten: true }>;
}

export interface MountWriteRulesPanelOptions extends WriteRulesPanelCallers {
  readonly host: HTMLElement;
  readonly document?: Document;
  /** D-402 — live updates: a trigger's pre-approval granted, used or ended anywhere, or a caller's
   *  ended ("Stop allowing" ends that caller's passes and rules for the recipe with it), reads the
   *  lists again. */
  readonly subscribe?: BroadcastSubscriber['on'];
}

/** D-402 — what the panel reads again on. Pinned in `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` by its test. */
export const WRITE_RULES_PANEL_BROADCAST_KINDS = ['contract.preapproval_changed'] as const;
/** A burst of changes (a run's writes each spend a use) is read once. */
export const WRITE_RULES_LIVE_REFRESH_MS = 250;

export interface WriteRulesPanelMount {
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  hasInFlightWork(): boolean;
  dispose(): void;
}

export const WRITE_RULES_PANEL_HOST_ATTR = 'data-recued-write-rules-panel';
export const WRITE_RULES_SUGGESTION_ATTR = 'data-recued-write-rule-suggestion';
export const WRITE_RULES_RULE_ATTR = 'data-recued-write-rule';
export const WRITE_RULES_ACCEPT_ATTR = 'data-recued-write-rule-accept';
export const WRITE_RULES_DAYS_ATTR = 'data-recued-write-rule-days';
export const WRITE_RULES_USES_ATTR = 'data-recued-write-rule-uses';
export const WRITE_RULES_MINT_ATTR = 'data-recued-write-rule-mint';
export const WRITE_RULES_DISMISS_ATTR = 'data-recued-write-rule-dismiss';
export const WRITE_RULES_REVOKE_ATTR = 'data-recued-write-rule-revoke';
export const WRITE_RULES_CONFIRM_ATTR = 'data-recued-write-rule-confirm';
export const WRITE_RULES_CANCEL_ATTR = 'data-recued-write-rule-cancel';
export const WRITE_RULES_ERROR_ATTR = 'data-recued-write-rule-error';
export const BROWSER_PASS_SUGGESTION_ATTR = 'data-recued-browser-pass-suggestion';
export const BROWSER_PASS_ATTR = 'data-recued-browser-pass';
export const BROWSER_PASS_ALWAYS_ATTR = 'data-recued-browser-pass-always';
export const BROWSER_PASS_DISMISS_ATTR = 'data-recued-browser-pass-dismiss';
export const BROWSER_PASS_END_ATTR = 'data-recued-browser-pass-end';
export const BROWSER_LOGIN_ATTR = 'data-recued-browser-login';
export const BROWSER_LOGIN_FORGET_ATTR = 'data-recued-browser-login-forget';
export const TRIGGER_PREAPPROVAL_ATTR = 'data-recued-trigger-preapproval';
export const TRIGGER_PREAPPROVAL_END_ATTR = 'data-recued-trigger-preapproval-end';

const DAY_MS = 86_400_000;
const TTL_CEILING_DAYS = Math.floor(WRITE_RULE_TTL_MS / DAY_MS);

type Mode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'accepting'; readonly key_hash: string }
  | { readonly kind: 'dismissing'; readonly key_hash: string }
  | { readonly kind: 'revoking'; readonly rule_id: string }
  | { readonly kind: 'always'; readonly key_hash: string }
  | { readonly kind: 'pass-dismissing'; readonly key_hash: string }
  | { readonly kind: 'ending'; readonly pass_id: string }
  | { readonly kind: 'forgetting'; readonly login: string }
  | { readonly kind: 'ending-trigger'; readonly id: string };

/** Why a trigger's pre-approval covers nothing now, for the ones still listed. */
const TRIGGER_PREAPPROVAL_IDLE: Readonly<Record<string, string>> = {
  outdated: 'Not in use: the recipe changed since, or is gone.',
  detached: 'Not in use: its trigger no longer runs this recipe as it did.',
};
/** D-341 slice B3 — a scheduled prompt's: its "recipe" is its prompt. */
const PROMPT_PREAPPROVAL_IDLE: Readonly<Record<string, string>> = {
  outdated: 'Not in use: its prompt changed since.',
  detached: 'Not in use: the scheduled prompt is gone.',
};

/** "Once a run · used 4 times · until you end it", or why it covers nothing now. */
export const triggerPreapprovalLine = (row: TriggerPreapprovalView): string =>
  (row.trigger.kind === 'prompt_schedule' ? PROMPT_PREAPPROVAL_IDLE : TRIGGER_PREAPPROVAL_IDLE)[row.state]
    ?? triggerPreapprovalTerms(row);

const formatDate = (ms: number): string => (Number.isFinite(ms) ? new Date(ms).toLocaleDateString() : '—');
const formatTime = (ms: number): string => (Number.isFinite(ms)
  ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—');

/** What a rule lets happen, in a line: "Add a calendar event, on your Recued calendar". */
export const writeRuleTitle = (key: WriteRuleKey): string => {
  const { action, on } = describeWriteRule(key);
  return on === undefined ? action : `${action}, for ${on}`;
};

const whoAsks = (key: { readonly principal: WriteRulePrincipal }, names: ReadonlyMap<string, string>): string =>
  key.principal.kind === 'owner_chat'
    ? 'Asked by your chats'
    : `Asked by ${names.get(key.principal.contract_id) ?? 'an AI app'}`;

/** How long a pass lasts and how often it let a write through. */
const passTerms = (pass: BrowserPassRow): string => {
  const used = `used ${pass.uses} time${pass.uses === 1 ? '' : 's'}`;
  // D-402 (2026-11-23) — "Allow on <site> until this job ends": a session pass whose conversation is an AI app's job.
  if (pass.kind !== 'always' && pass.channel_session_id?.startsWith('job:') === true) {
    return `For one job of this app, until ${formatTime(pass.expires_at ?? Number.NaN)} at the latest; ${used}`;
  }
  return pass.kind === 'always'
    ? `Always, since ${formatDate(pass.created_at)}; ${used}`
    : `In one conversation, until ${formatTime(pass.expires_at ?? Number.NaN)}; ${used}`;
};

/** A whole number within [1, ceiling], or null: never clamped past what the owner typed. */
const parseBound = (raw: string, ceiling: number): number | null => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= ceiling ? n : null;
};

export const mountWriteRulesPanel = (opts: MountWriteRulesPanelOptions): WriteRulesPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) throw new Error('mountWriteRulesPanel: no document available');
  const root = doc.createElement('div');
  root.setAttribute(WRITE_RULES_PANEL_HOST_ATTR, '');
  opts.host.appendChild(root);

  let suggestions: ReadonlyArray<WriteRuleSuggestionRow> = [];
  let rules: ReadonlyArray<WriteRuleRow> = [];
  let passSuggestions: ReadonlyArray<BrowserPassSuggestionRow> = [];
  let passes: ReadonlyArray<BrowserPassRow> = [];
  let logins: ReadonlyArray<BrowserLoginRow> = [];
  let triggerPreapprovals: ReadonlyArray<TriggerPreapprovalView> = [];
  let names: ReadonlyMap<string, string> = new Map();
  let listError: string | null = null;
  let actionError: { id: string; message: string } | null = null;
  let mode: Mode = { kind: 'idle' };
  let busy: string | null = null;
  let disposed = false;
  let generation = 0;
  let loading: Promise<void> = Promise.resolve();
  // D-402 — read again once for a burst. Not while an action runs (it reads again when it settles), nor
  // while the owner fills in a rule's bounds, which a repaint would reset: that read waits for Cancel.
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let liveWaiting = false;
  const stopListening = opts.subscribe === undefined ? [] : WRITE_RULES_PANEL_BROADCAST_KINDS.map((kind) =>
    opts.subscribe!(kind, (event) => {
      if (event.holder === 'caller' && event.change !== 'ended') return;
      if (disposed || liveTimer !== undefined) return;
      liveTimer = setTimeout(() => {
        liveTimer = undefined;
        if (disposed) return;
        if (busy !== null || mode.kind === 'accepting') { liveWaiting = true; return; }
        void refresh();
      }, WRITE_RULES_LIVE_REFRESH_MS);
    }));

  const el = (tag: string, className?: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (attr: string, className: string, label: string, onClick: () => void): HTMLElement => {
    const node = el('button', className, label) as HTMLButtonElement;
    node.type = 'button';
    node.setAttribute(attr, '');
    if (busy !== null) node.disabled = true;
    node.addEventListener('click', onClick);
    return node;
  };
  const errorLine = (id: string): HTMLElement | null => {
    if (actionError === null || actionError.id !== id) return null;
    const line = el('div', 'wr-error', actionError.message);
    line.setAttribute(WRITE_RULES_ERROR_ATTR, '');
    return line;
  };

  const act = async (id: string, run: () => Promise<unknown>): Promise<void> => {
    busy = id;
    actionError = null;
    render();
    try {
      await run();
      mode = { kind: 'idle' };
    } catch (error) {
      actionError = { id, message: humanizeRpcError(error) };
    } finally {
      busy = null;
    }
    if (!disposed) await refresh();
  };

  const renderSuggestion = (row: WriteRuleSuggestionRow): HTMLElement => {
    const card = el('div', 'wr-card');
    card.setAttribute(WRITE_RULES_SUGGESTION_ATTR, row.key_hash);
    const info = el('div', 'wr-card-info');
    info.appendChild(el('div', 'wr-card-heading', writeRuleTitle(row.key)));
    info.appendChild(el('div', 'wr-evidence', whoAsks(row.key, names)));
    const ev = row.evidence;
    info.appendChild(el('div', 'wr-evidence',
      `You said yes ${ev.approvals} time${ev.approvals === 1 ? '' : 's'}, on ${ev.occasions} different occasions`
      + (ev.first_at !== undefined && ev.last_at !== undefined
        ? `, ${formatDate(ev.first_at)} – ${formatDate(ev.last_at)}`
        : '')));
    card.appendChild(info);
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'accepting' && mode.key_hash === row.key_hash) {
      const days = el('input', 'wr-input') as HTMLInputElement;
      days.type = 'number';
      days.setAttribute(WRITE_RULES_DAYS_ATTR, '');
      days.setAttribute('min', '1');
      days.setAttribute('max', String(TTL_CEILING_DAYS));
      days.setAttribute('aria-label', 'Days the rule lasts');
      days.value = String(TTL_CEILING_DAYS);
      const uses = el('input', 'wr-input') as HTMLInputElement;
      uses.type = 'number';
      uses.setAttribute(WRITE_RULES_USES_ATTR, '');
      uses.setAttribute('min', '1');
      uses.setAttribute('max', String(WRITE_RULE_MAX_USES));
      uses.setAttribute('aria-label', 'Times it may run');
      uses.value = String(WRITE_RULE_MAX_USES);
      const daysLabel = el('label', 'wr-label', `Days (at most ${TTL_CEILING_DAYS})`);
      daysLabel.appendChild(days);
      const usesLabel = el('label', 'wr-label', `Times (at most ${WRITE_RULE_MAX_USES})`);
      usesLabel.appendChild(uses);
      actions.appendChild(daysLabel);
      actions.appendChild(usesLabel);
      actions.appendChild(button(WRITE_RULES_MINT_ATTR, 'wr-primary', 'Make the rule', () => {
        const d = parseBound(days.value, TTL_CEILING_DAYS);
        const u = parseBound(uses.value, WRITE_RULE_MAX_USES);
        if (d === null || u === null) {
          actionError = { id: row.key_hash, message: `Days must be 1 to ${TTL_CEILING_DAYS}, and times 1 to ${WRITE_RULE_MAX_USES}.` };
          render();
          return;
        }
        void act(row.key_hash, () => opts.accept({ key_hash: row.key_hash, ttl_ms: d * DAY_MS, max_uses: u }));
      }));
      actions.appendChild(button(WRITE_RULES_CANCEL_ATTR, 'wr-secondary', 'Cancel', () => {
        mode = { kind: 'idle' };
        render();
        // A change that came while the bounds were being filled in is read now.
        if (liveWaiting) void refresh();
      }));
    } else if (mode.kind === 'dismissing' && mode.key_hash === row.key_hash) {
      actions.appendChild(el('span', 'wr-confirm-prompt', 'Recued will not suggest this again.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', 'Dismiss for good', () => {
        void act(row.key_hash, () => opts.dismiss({ key_hash: row.key_hash }));
      }));
      actions.appendChild(button(WRITE_RULES_CANCEL_ATTR, 'wr-secondary', 'Cancel', () => { mode = { kind: 'idle' }; render(); }));
    } else {
      actions.appendChild(button(WRITE_RULES_ACCEPT_ATTR, 'wr-primary', busy === row.key_hash ? 'Working…' : 'Accept', () => {
        mode = { kind: 'accepting', key_hash: row.key_hash };
        actionError = null;
        render();
      }));
      actions.appendChild(button(WRITE_RULES_DISMISS_ATTR, 'wr-secondary', 'Dismiss', () => {
        mode = { kind: 'dismissing', key_hash: row.key_hash };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(row.key_hash);
    if (error !== null) card.appendChild(error);
    return card;
  };

  const renderRule = (rule: WriteRuleRow): HTMLElement => {
    const card = el('div', 'wr-card');
    card.setAttribute(WRITE_RULES_RULE_ATTR, rule.rule_id);
    const info = el('div', 'wr-card-info');
    info.appendChild(el('div', 'wr-card-heading', writeRuleTitle(rule.key)));
    info.appendChild(el('div', 'wr-evidence', whoAsks(rule.key, names)));
    info.appendChild(el('div', 'wr-evidence',
      `${rule.uses_remaining} of ${rule.max_uses} left, until ${formatDate(rule.expires_at)}`));
    card.appendChild(info);
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'revoking' && mode.rule_id === rule.rule_id) {
      actions.appendChild(el('span', 'wr-confirm-prompt', 'It asks again from now on, and Recued will not suggest it again.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', 'End it', () => {
        void act(rule.rule_id, () => opts.revoke({ rule_id: rule.rule_id }));
      }));
      actions.appendChild(button(WRITE_RULES_CANCEL_ATTR, 'wr-secondary', 'Cancel', () => { mode = { kind: 'idle' }; render(); }));
    } else {
      actions.appendChild(button(WRITE_RULES_REVOKE_ATTR, 'wr-secondary', busy === rule.rule_id ? 'Working…' : 'End rule', () => {
        mode = { kind: 'revoking', rule_id: rule.rule_id };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(rule.rule_id);
    if (error !== null) card.appendChild(error);
    return card;
  };

  const cancel = (): HTMLElement =>
    button(WRITE_RULES_CANCEL_ATTR, 'wr-secondary', 'Cancel', () => { mode = { kind: 'idle' }; render(); });

  const renderPassSuggestion = (row: BrowserPassSuggestionRow): HTMLElement => {
    const card = el('div', 'wr-card');
    card.setAttribute(BROWSER_PASS_SUGGESTION_ATTR, row.key_hash);
    const info = el('div', 'wr-card-info');
    // D-402 slice H4d — and, for a key that names its browser, which one.
    info.appendChild(el('div', 'wr-card-heading', describeBrowserPass(row.key, browserPassBrowserOfRow(row))));
    info.appendChild(el('div', 'wr-evidence', whoAsks(row.key, names)));
    info.appendChild(el('div', 'wr-evidence',
      `You said yes ${row.approvals} time${row.approvals === 1 ? '' : 's'}, on ${row.occasions} different occasions`));
    if (row.elements.length > 0) info.appendChild(el('div', 'wr-evidence', `For: ${row.elements.join(', ')}`));
    card.appendChild(info);
    const callers = opts.passes!;
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'always' && mode.key_hash === row.key_hash) {
      actions.appendChild(el('span', 'wr-confirm-prompt', 'It happens without asking until you end it here.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-primary', 'Always allow', () => {
        void act(row.key_hash, () => callers.accept({ key_hash: row.key_hash }));
      }));
      actions.appendChild(cancel());
    } else if (mode.kind === 'pass-dismissing' && mode.key_hash === row.key_hash) {
      actions.appendChild(el('span', 'wr-confirm-prompt', 'Recued will not suggest this again.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', 'Dismiss for good', () => {
        void act(row.key_hash, () => callers.dismiss({ key_hash: row.key_hash }));
      }));
      actions.appendChild(cancel());
    } else {
      actions.appendChild(button(BROWSER_PASS_ALWAYS_ATTR, 'wr-primary', busy === row.key_hash ? 'Working…' : 'Always allow', () => {
        mode = { kind: 'always', key_hash: row.key_hash };
        actionError = null;
        render();
      }));
      actions.appendChild(button(BROWSER_PASS_DISMISS_ATTR, 'wr-secondary', 'Dismiss', () => {
        mode = { kind: 'pass-dismissing', key_hash: row.key_hash };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(row.key_hash);
    if (error !== null) card.appendChild(error);
    return card;
  };

  const renderPass = (pass: BrowserPassRow): HTMLElement => {
    const card = el('div', 'wr-card');
    card.setAttribute(BROWSER_PASS_ATTR, pass.pass_id);
    const info = el('div', 'wr-card-info');
    info.appendChild(el('div', 'wr-card-heading', describeBrowserPass(pass.key, browserPassBrowserOfRow(pass))));
    info.appendChild(el('div', 'wr-evidence', whoAsks(pass.key, names)));
    info.appendChild(el('div', 'wr-evidence', passTerms(pass)));
    card.appendChild(info);
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'ending' && mode.pass_id === pass.pass_id) {
      actions.appendChild(el('span', 'wr-confirm-prompt', pass.kind === 'always'
        ? 'It asks again from now on, and Recued will not suggest it again.'
        : 'It asks again from now on.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', 'End it', () => {
        void act(pass.pass_id, () => opts.passes!.revoke({ pass_id: pass.pass_id }));
      }));
      actions.appendChild(cancel());
    } else {
      actions.appendChild(button(BROWSER_PASS_END_ATTR, 'wr-secondary', busy === pass.pass_id ? 'Working…' : 'End pass', () => {
        mode = { kind: 'ending', pass_id: pass.pass_id };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(pass.pass_id);
    if (error !== null) card.appendChild(error);
    return card;
  };

  /** D-341 slice B2 — a trigger's pre-approval: what its recipe may do without asking, when its
   *  trigger runs it, and what is left of it. */
  const renderTriggerPreapproval = (row: TriggerPreapprovalView): HTMLElement => {
    const card = el('div', 'wr-card');
    card.setAttribute(TRIGGER_PREAPPROVAL_ATTR, row.id);
    const info = el('div', 'wr-card-info');
    info.appendChild(el('div', 'wr-card-heading', row.write_labels.join('; ')));
    info.appendChild(el('div', 'wr-evidence', `${row.recipe_name}, ${triggerPreapprovalWhen(row.trigger.kind, 'it')}`));
    // D-409 slice 4 — whom they reach; absent from a server before it.
    const reach = describeTriggerPreapprovalReach(row.reach, row.trigger.kind);
    if (reach !== undefined) info.appendChild(el('div', 'wr-evidence', reach));
    // `?? []`: a server from before ruling 8 sends no `ai_steps`.
    if ((row.ai_steps ?? []).length > 0) info.appendChild(el('div', 'wr-evidence', triggerPreapprovalAiNote(row.writes)));
    info.appendChild(el('div', 'wr-evidence', triggerPreapprovalLine(row)));
    card.appendChild(info);
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'ending-trigger' && mode.id === row.id) {
      actions.appendChild(el('span', 'wr-confirm-prompt', triggerPreapprovalTurnOffConfirm(row.trigger.kind)));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', TRIGGER_PREAPPROVAL_TURN_OFF, () => {
        void act(row.id, () => opts.triggers!.revoke({ id: row.id }));
      }));
      actions.appendChild(cancel());
    } else {
      actions.appendChild(button(TRIGGER_PREAPPROVAL_END_ATTR, 'wr-secondary', busy === row.id ? 'Working…' : TRIGGER_PREAPPROVAL_TURN_OFF, () => {
        mode = { kind: 'ending-trigger', id: row.id };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(row.id);
    if (error !== null) card.appendChild(error);
    return card;
  };

  /** D-335 slice Z — a login remembered for a browser step: what it is for, never the secret. */
  const renderLogin = (login: BrowserLoginRow): HTMLElement => {
    // D-402 slice H5 (ruling 3) — kept per browser: two accounts on one site in two browsers are two rows.
    const id = `${login.browser}|${login.origin}|${login.field}`;
    const card = el('div', 'wr-card');
    card.setAttribute(BROWSER_LOGIN_ATTR, id);
    const info = el('div', 'wr-card-info');
    info.appendChild(el('div', 'wr-card-heading', `Your ${login.kind} for ${login.site}`
      + `, in ${login.browser_name !== undefined ? `“${login.browser_name}”` : 'a browser'}`));
    info.appendChild(el('div', 'wr-evidence', `For the field “${login.label}”; saved ${formatDate(login.saved_at)}`
      + (login.used_at !== undefined ? `, last typed ${formatDate(login.used_at)}` : ', not typed since')));
    card.appendChild(info);
    const actions = el('div', 'wr-actions');
    if (mode.kind === 'forgetting' && mode.login === id) {
      actions.appendChild(el('span', 'wr-confirm-prompt', 'The next step that needs it asks you for it again.'));
      actions.appendChild(button(WRITE_RULES_CONFIRM_ATTR, 'wr-danger', 'Forget it', () => {
        void act(id, () => opts.logins!.forget({ browser: login.browser, origin: login.origin, field: login.field }));
      }));
      actions.appendChild(cancel());
    } else {
      actions.appendChild(button(BROWSER_LOGIN_FORGET_ATTR, 'wr-secondary', busy === id ? 'Working…' : 'Forget', () => {
        mode = { kind: 'forgetting', login: id };
        actionError = null;
        render();
      }));
    }
    card.appendChild(actions);
    const error = errorLine(id);
    if (error !== null) card.appendChild(error);
    return card;
  };

  function render(): void {
    if (disposed) return;
    while (root.firstChild) root.removeChild(root.firstChild);
    if (listError !== null) {
      const line = el('div', 'wr-error', `Recued could not load the write rules: ${listError}`);
      line.setAttribute(WRITE_RULES_ERROR_ATTR, '');
      root.appendChild(line);
    }
    if (suggestions.length > 0) {
      root.appendChild(el('h2', 'wr-heading', 'Let these happen without asking?'));
      root.appendChild(el('p', 'wr-copy',
        'You keep saying yes to these when an AI asks. Accept one and Recued makes a rule: it runs without asking, '
        + `for up to ${TTL_CEILING_DAYS} days and ${WRITE_RULE_MAX_USES} times, and you can end it here at any time. `
        + 'Dismiss one and Recued will not suggest it again.'));
      for (const row of suggestions) root.appendChild(renderSuggestion(row));
    }
    if (passSuggestions.length > 0) {
      root.appendChild(el('h2', 'wr-heading', 'Always allow in your browser?'));
      root.appendChild(el('p', 'wr-copy',
        'You keep saying yes when an AI acts on these sites in your browser, signed in as you. Always allow one '
        + 'and it happens there without asking, until you end it here. Dismiss one and Recued will not suggest '
        + 'it again; its ask still offers “Always allow”.'));
      for (const row of passSuggestions) root.appendChild(renderPassSuggestion(row));
    }
    if (rules.length > 0 || passes.length > 0 || triggerPreapprovals.length > 0) {
      root.appendChild(el('h2', 'wr-heading', 'Happening without asking'));
      for (const rule of rules) root.appendChild(renderRule(rule));
      for (const pass of passes) root.appendChild(renderPass(pass));
      for (const row of triggerPreapprovals) root.appendChild(renderTriggerPreapproval(row));
    }
    if (logins.length > 0) {
      root.appendChild(el('h2', 'wr-heading', 'Remembered for your browser'));
      root.appendChild(el('p', 'wr-copy',
        'Recued types these into their own field on their own site when a step in your browser needs them, and '
        + 'nowhere else. No AI sees them. Forget one and the next step that needs it asks you again.'));
      for (const login of logins) root.appendChild(renderLogin(login));
    }
  }

  const loadNames = async (): Promise<ReadonlyMap<string, string>> => {
    if (opts.listContracts === undefined) return new Map();
    try {
      const { contracts } = await opts.listContracts();
      return new Map(contracts.map((c) => [c.contract_id, c.display_name]));
    } catch {
      return new Map();
    }
  };

  const refresh = (): Promise<void> => {
    const mine = (generation += 1);
    liveWaiting = false;
    loading = (async () => {
      try {
        const none = Promise.resolve(undefined);
        // A server from before browser passes (26.11.3 and older) has no methods for them: its
        // write rules are listed all the same, with no passes beside them.
        const noPasses = (error: unknown): undefined => {
          const { code } = classifyRpcError(error);
          if (code === 'unknown_method' || code === 'not_configured') return undefined;
          throw error;
        };
        const [listed, live, named, passListed, passLive, remembered, preapproved] = await Promise.all([
          opts.listSuggestions(), opts.listRules(), loadNames(),
          opts.passes?.listSuggestions().catch(noPasses) ?? none, opts.passes?.listPasses().catch(noPasses) ?? none,
          // A server from before remembered logins has no method for them, as for passes.
          opts.logins?.list().catch(noPasses) ?? none,
          // Nor one from before triggers' pre-approvals (26.11.8 and older).
          opts.triggers?.list().catch(noPasses) ?? none,
        ]);
        if (disposed || mine !== generation) return;
        suggestions = listed.suggestions;
        rules = live.rules;
        names = named;
        passSuggestions = passListed?.suggestions ?? [];
        passes = passLive?.passes ?? [];
        logins = remembered?.logins ?? [];
        // Ended, used up and revoked ones are gone from the owner's view; one that covers nothing
        // now for another reason stays, saying why, until it is ended.
        triggerPreapprovals = (preapproved?.preapprovals ?? [])
          .filter((row) => row.state === 'live' || row.state === 'outdated' || row.state === 'detached');
        listError = null;
      } catch (error) {
        if (disposed || mine !== generation) return;
        listError = humanizeRpcError(error);
      }
      render();
    })();
    return loading;
  };

  render();
  void refresh();

  return {
    refresh,
    whenLoaded: () => loading,
    hasInFlightWork: () => busy !== null,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const stop of stopListening.splice(0)) stop();
      if (liveTimer !== undefined) clearTimeout(liveTimer);
      liveTimer = undefined;
      try { opts.host.removeChild(root); } catch { /* a detached host */ }
    },
  };
};

/** The rule cards' CSS, scoped to a panel's host attribute. Shared with D-348's chains panel
 *  (`chain-rules-panel.ts`), so a request's rule reads as a write rule does. */
export const ruleCardStyles = (host: string): string => `
[${host}] .wr-heading { margin: 0; font-size: 15px; font-weight: 650; }
[${host}] .wr-copy { margin: 6px 0 0; font-size: 13px; color: var(--muted); line-height: 1.45; }
[${host}] .wr-error { font-size: 13px; color: var(--fail); padding: 6px 2px; flex-basis: 100%; }
[${host}] .wr-card {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin: 8px 0;
}
[${host}] .wr-card-info { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
[${host}] .wr-card-heading { font-size: 14px; font-weight: 600; }
[${host}] .wr-evidence { font-size: 12px; color: var(--muted); }
[${host}] .wr-actions { display: flex; align-items: flex-end; gap: 8px; flex-wrap: wrap; }
[${host}] .wr-label { display: flex; flex-direction: column; gap: 2px; font-size: 11px; color: var(--muted); }
[${host}] .wr-input {
  width: 90px; font-size: 13px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--surface); color: var(--fg);
}
[${host}] .wr-confirm-prompt { font-size: 12px; color: var(--fail); }
[${host}] .wr-primary,
[${host}] .wr-secondary,
[${host}] .wr-danger {
  font-size: 13px; padding: 4px 12px; border-radius: 6px; background: var(--surface); cursor: pointer; white-space: nowrap;
  min-height: 32px;
}
[${host}] .wr-primary { border: 1px solid var(--accent); color: var(--accent); }
[${host}] .wr-secondary { border: 1px solid var(--border); color: var(--fg); }
[${host}] .wr-danger { border: 1px solid var(--fail); color: var(--fail); }
[${host}] button[disabled] { opacity: 0.6; cursor: default; }
`;

/** Self-scoped CSS, joined into the contracts route's one `<style>` bundle. */
export const WRITE_RULES_PANEL_STYLES = ruleCardStyles(WRITE_RULES_PANEL_HOST_ATTR);
